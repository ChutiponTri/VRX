/** True if a circle on screen would sit under one of the on-screen panels ([data-hud]). */
export function isUnderHud(x: number, y: number, radius: number): boolean {
  return Array.from(document.querySelectorAll("[data-hud]")).some((el) => {
    const r = el.getBoundingClientRect();
    return (
      r.width > 0 &&
      x + radius > r.left && x - radius < r.right &&
      y + radius > r.top && y - radius < r.bottom
    );
  });
}
