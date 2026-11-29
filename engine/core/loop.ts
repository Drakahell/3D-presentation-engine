/** requestAnimationFrame loop. dt is in seconds, capped at 50 ms. Returns stop(). */
export function startLoop(frame: (dt: number, now: number) => void): () => void {
  let raf = 0;
  let last = -1;
  let stopped = false;
  const tick = (now: number) => {
    if (stopped) return;
    raf = requestAnimationFrame(tick);
    const dt = last < 0 ? 0 : Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    frame(dt, now / 1000);
  };
  raf = requestAnimationFrame(tick);
  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
  };
}
