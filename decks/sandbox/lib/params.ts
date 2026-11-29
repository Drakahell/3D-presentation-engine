// URL switches for testing the sandbox.
const q = new URLSearchParams(location.search);

/** `?load=3` multiplies the raymarch steps of the heavy scenes (stress test for dynamic resolution). */
export const LOAD = Math.max(0.25, Math.min(6, Number(q.get('load')) || 1));
