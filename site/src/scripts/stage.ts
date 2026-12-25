/** The robot's gaze and the colours behind the page. */
addEventListener("pointermove", (event) => {
  for (const robot of document.querySelectorAll<SVGElement>("[data-robot]")) {
    const box = robot.getBoundingClientRect();
    const dx = event.clientX - (box.left + box.width / 2);
    const dy = event.clientY - (box.top + box.height / 2);
    const far = Math.hypot(dx, dy) || 1;
    const reach = Math.min(1, far / 260);
    robot.style.setProperty("--look-x", `${(dx / far) * reach * 10}px`);
    robot.style.setProperty("--look-y", `${(dy / far) * reach * 8}px`);
  }
}, { passive: true });

const canvas = document.querySelector<HTMLCanvasElement>("canvas[data-fluid]");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
if (canvas && !calm) {
  // Load after the page is usable, since this is decoration.
  const start = () => void import("../lib/fluid").then(({ startFluid }) => startFluid(canvas));
  "requestIdleCallback" in window ? requestIdleCallback(start) : setTimeout(start, 200);
}
