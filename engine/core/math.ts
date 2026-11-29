// Small numeric toolkit shared by engine and decks.

export const clamp = (x: number, a = 0, b = 1): number => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** 0..1 position of x between a and b, clamped. */
export const remap = (x: number, a: number, b: number): number => (a === b ? (x >= b ? 1 : 0) : clamp((x - a) / (b - a)));
export const smoothstep = (a: number, b: number, x: number): number => {
  const t = remap(x, a, b);
  return t * t * (3 - 2 * t);
};

export type Ease = (t: number) => number;

const c = (t: number) => clamp(t);

/** Easing curves; every one maps 0 -> 0 and 1 -> 1 and clamps its input. */
export const ease = {
  linear: (t: number) => c(t),
  in2: (t: number) => c(t) ** 2,
  out2: (t: number) => 1 - (1 - c(t)) ** 2,
  io2: (t: number) => ((t = c(t)), t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
  in3: (t: number) => c(t) ** 3,
  out3: (t: number) => 1 - (1 - c(t)) ** 3,
  io3: (t: number) => ((t = c(t)), t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
  in4: (t: number) => c(t) ** 4,
  out4: (t: number) => 1 - (1 - c(t)) ** 4,
  io4: (t: number) => ((t = c(t)), t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2),
  inExpo: (t: number) => ((t = c(t)), t === 0 ? 0 : 2 ** (10 * t - 10)),
  outExpo: (t: number) => ((t = c(t)), t === 1 ? 1 : 1 - 2 ** (-10 * t)),
  ioExpo: (t: number) =>
    ((t = c(t)), t === 0 ? 0 : t === 1 ? 1 : t < 0.5 ? 2 ** (20 * t - 10) / 2 : (2 - 2 ** (-20 * t + 10)) / 2),
  outBack: (t: number, s = 1.70158) => ((t = c(t) - 1), 1 + (s + 1) * t ** 3 + s * t * t),
  inBack: (t: number, s = 1.70158) => ((t = c(t)), (s + 1) * t ** 3 - s * t * t),
  smooth: (t: number) => ((t = c(t)), t * t * (3 - 2 * t)),
  smoother: (t: number) => ((t = c(t)), t * t * t * (t * (t * 6 - 15) + 10)),
  /** Damped oscillation settling at 1; `bounces` full swings, `damp` decay. */
  spring: (t: number, bounces = 1.5, damp = 6) =>
    ((t = c(t)), t >= 1 ? 1 : 1 - Math.exp(-damp * t) * Math.cos(Math.PI * 2 * bounces * t)),
};

/** Deterministic PRNG (mulberry32) returning floats in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a 32-bit string hash, used to derive per-scene seeds. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
