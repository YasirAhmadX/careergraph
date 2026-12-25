/** The avatar's gaze and the colours behind the page. */
addEventListener("pointermove", (event) => {
  for (const avatar of document.querySelectorAll<HTMLElement | SVGElement>("[data-gaze]")) {
    const box = avatar.getBoundingClientRect();
    const dx = event.clientX - (box.left + box.width / 2);
    const dy = event.clientY - (box.top + box.height / 2);
    const far = Math.hypot(dx, dy) || 1;
    const reach = Math.min(1, far / 260);
    avatar.style.setProperty("--look-x", `${(dx / far) * reach * 10}px`);
    avatar.style.setProperty("--look-y", `${(dy / far) * reach * 8}px`);
    avatar.style.setProperty("--turn", `${(dx / far) * reach * 11}deg`);
    avatar.style.setProperty("--tilt", `${(dy / far) * reach * -11}deg`);
  }
}, { passive: true });

const canvas = document.querySelector<HTMLCanvasElement>("canvas[data-fluid]");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
if (canvas && !calm) {
  // Load after the page is usable, since this is decoration.
  const start = () => void import("../lib/fluid").then(({ startFluid }) => startFluid(canvas));
  "requestIdleCallback" in window ? requestIdleCallback(start) : setTimeout(start, 200);
}
