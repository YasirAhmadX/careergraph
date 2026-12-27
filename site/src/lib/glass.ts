/**
 * Bends what lies behind a glass element near its rim, as a thick piece of glass does.
 * Only Chromium browsers can use an SVG filter on a backdrop. The others keep the blur and the highlights from the CSS.
 */
const RIM = 22; // how far the bend reaches inwards, in pixels
const PULL = 34; // the largest shift, in pixels
const SVG = "http://www.w3.org/2000/svg";
let count = 0;

const canBend = () =>
  "userAgentData" in navigator && CSS.supports("backdrop-filter", "url(#a) blur(1px)") && !matchMedia("(prefers-reduced-transparency: reduce)").matches;

/** A picture that says for every pixel how far to look sideways (red) and up or down (green). Grey means straight ahead. */
export function lens(width: number, height: number, corner: number): Uint8ClampedArray<ArrayBuffer> {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const round = Math.min(corner, width / 2, height / 2);
  const rim = Math.min(RIM, width / 2, height / 2);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      // The way from this pixel to the nearest point of the rounded edge.
      const [px, py] = [x + 0.5 - width / 2, y + 0.5 - height / 2];
      const [qx, qy] = [Math.abs(px) - (width / 2 - round), Math.abs(py) - (height / 2 - round)];
      const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const inside = round - out - Math.min(Math.max(qx, qy), 0);
      const [nx, ny] = out > 0 ? [Math.max(qx, 0) / out, Math.max(qy, 0) / out] : qx > qy ? [1, 0] : [0, 1];
      const bend = Math.max(0, 1 - Math.max(0, inside) / rim) ** 2;
      pixels[i] = 128 - Math.sign(px) * nx * bend * 127;
      pixels[i + 1] = 128 - Math.sign(py) * ny * bend * 127;
      pixels[i + 2] = 128;
      pixels[i + 3] = 255;
    }
  }
  return pixels;
}

/** Turns an element with a glass background into a lens. Returns a function that undoes it. */
export function bend(element: HTMLElement): () => void {
  if (!canBend()) return () => undefined;
  const id = `lens-${++count}`;
  const make = (name: string, values: Record<string, string>) => {
    const part = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(values)) part.setAttribute(key, value);
    return part;
  };
  const svg = make("svg", { width: "0", height: "0", "aria-hidden": "true", style: "position:absolute" });
  const filter = make("filter", { id, x: "0", y: "0", filterUnits: "userSpaceOnUse", primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" });
  const image = make("feImage", { x: "0", y: "0", preserveAspectRatio: "none", result: "lens" });
  filter.append(image, make("feDisplacementMap", { in: "SourceGraphic", in2: "lens", scale: String(PULL * 2), xChannelSelector: "R", yChannelSelector: "G" }));
  svg.append(filter);
  document.body.append(svg);
  const canvas = document.createElement("canvas");
  const pen = canvas.getContext("2d");
  let size = "";
  const fit = () => {
    const [width, height] = [Math.round(element.offsetWidth), Math.round(element.offsetHeight)];
    if (!pen || !width || !height || size === `${width} ${height}`) return;
    size = `${width} ${height}`;
    canvas.width = width;
    canvas.height = height;
    pen.putImageData(new ImageData(lens(width, height, parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0), width, height), 0, 0);
    for (const part of [filter, image]) {
      part.setAttribute("width", String(width));
      part.setAttribute("height", String(height));
    }
    image.setAttribute("href", canvas.toDataURL());
    element.style.setProperty("--bend", `url(#${id})`);
  };
  const watch = new ResizeObserver(fit);
  watch.observe(element);
  fit();
  return () => {
    watch.disconnect();
    svg.remove();
    element.style.removeProperty("--bend");
  };
}
