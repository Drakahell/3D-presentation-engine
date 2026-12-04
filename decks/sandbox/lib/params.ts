// URL switches for testing the sandbox.
const q = new URLSearchParams(location.search);

/** `?load=3` multiplies the raymarch steps of the heavy scenes (stress test for dynamic resolution). */
export const LOAD = Math.max(0.25, Math.min(6, Number(q.get('load')) || 1));

/**
 * The load now: `?load=` at start; `sandboxLoad(n)` in the console (or tools/quality-test.mjs)
 * changes it while the deck runs — the adaptive-quality stand (stage 17).
 */
export const load = { value: LOAD };
(globalThis as { sandboxLoad?: (n: number) => number }).sandboxLoad = (n) => (load.value = Math.max(0.25, Math.min(64, n)));
