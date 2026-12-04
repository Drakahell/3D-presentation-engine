// DSP toolkit for procedural sounds. Pure code (no DOM, no Web Audio), so it
// runs in the synth worker and gives the same samples for the same seed in
// every browser. Everything is per-sample and allocation-free in the loop:
// create the objects before it, call `next` / `run` inside it.
//
//   osc      Osc (sine/tri/saw/square/pulse, band-limited by polyBLEP)
//   noise    white(rng), Pink, Brown
//   filters  Svf (state-variable: low/band/high/notch), OnePole
//   shape    env.*, ramp, soft, fold
//   space    Delay, reverb (Freeverb-style, in place)
//   spectra  fft, padsynth (FFT-synthesised, perfectly loopable textures)

/** Sample rate every sound is rendered at (Web Audio resamples to the device). */
export const SR = 48000;
export const TAU = Math.PI * 2;

/** Decibels -> linear gain. */
export const db = (d: number): number => 10 ** (d / 20);
/** MIDI note -> Hz. */
export const mtof = (m: number): number => 440 * 2 ** ((m - 69) / 12);
/** Cents -> frequency ratio. */
export const cents = (c: number): number => 2 ** (c / 1200);

// ---------- oscillators ----------

export type Wave = 'sine' | 'tri' | 'saw' | 'square' | 'pulse';

function blep(t: number, dt: number): number {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}

/** Phase-accumulator oscillator; `next(hz)` returns one sample in -1..1. */
export class Osc {
  constructor(
    public wave: Wave = 'sine',
    /** Start phase 0..1. */
    public phase = 0,
    /** Pulse width 0..1 ('pulse'; 'square' is 0.5). */
    public width = 0.5,
    public sr = SR,
  ) {}

  next(hz: number): number {
    const t = this.phase;
    const dt = Math.min(0.5, Math.abs(hz) / this.sr);
    let v: number;
    switch (this.wave) {
      case 'sine':
        v = Math.sin(TAU * t);
        break;
      case 'tri':
        v = 1 - 4 * Math.abs(t - 0.5);
        break;
      case 'saw':
        v = 2 * t - 1 - blep(t, dt);
        break;
      default: {
        const w = this.wave === 'square' ? 0.5 : this.width;
        v = (t < w ? 1 : -1) + blep(t, dt) - blep((t + 1 - w) % 1, dt);
      }
    }
    this.phase = t + hz / this.sr;
    this.phase -= Math.floor(this.phase);
    return v;
  }
}

// ---------- noise ----------

/** White noise in -1..1 from a seeded stream. */
export const white = (r: () => number) => (): number => r() * 2 - 1;

/** Pink (-3 dB/oct) noise from white input (Paul Kellet's filter). */
export class Pink {
  private b0 = 0;
  private b1 = 0;
  private b2 = 0;
  private b3 = 0;
  private b4 = 0;
  private b5 = 0;
  private b6 = 0;
  next(w: number): number {
    this.b0 = 0.99886 * this.b0 + w * 0.0555179;
    this.b1 = 0.99332 * this.b1 + w * 0.0750759;
    this.b2 = 0.969 * this.b2 + w * 0.153852;
    this.b3 = 0.8665 * this.b3 + w * 0.3104856;
    this.b4 = 0.55 * this.b4 + w * 0.5329522;
    this.b5 = -0.7616 * this.b5 - w * 0.016898;
    const v = this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + w * 0.5362;
    this.b6 = w * 0.115926;
    return v * 0.11;
  }
}

/** Brown (-6 dB/oct) noise from white input. */
export class Brown {
  private y = 0;
  next(w: number): number {
    this.y = (this.y + 0.02 * w) / 1.02;
    return this.y * 3.5;
  }
}

// ---------- filters ----------

/**
 * State-variable filter (Simper/Cytomic, trapezoidal): stable under fast
 * modulation. `set` the cutoff (Hz) and resonance, then `run(x)`: returns the
 * low-pass and leaves `low`, `band`, `high` and `notch` for the same sample.
 */
export class Svf {
  low = 0;
  band = 0;
  high = 0;
  notch = 0;
  private ic1 = 0;
  private ic2 = 0;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  private k = 0;

  constructor(
    cutoff = 1000,
    q = 0.707,
    private readonly sr = SR,
  ) {
    this.set(cutoff, q);
  }

  set(cutoff: number, q = 0.707): this {
    const g = Math.tan((Math.PI * Math.min(Math.max(cutoff, 5), this.sr * 0.49)) / this.sr);
    this.k = 1 / Math.max(0.05, q);
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
    return this;
  }

  run(x: number): number {
    const v3 = x - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    this.low = v2;
    this.band = v1;
    this.high = x - this.k * v1 - v2;
    this.notch = this.low + this.high;
    return v2;
  }
}

/** One-pole smoother / filter: `lp(x)` low-passes, `hp(x)` high-passes. */
export class OnePole {
  private y = 0;
  private c = 0;
  constructor(
    cutoff = 1000,
    private readonly sr = SR,
  ) {
    this.set(cutoff);
  }
  set(cutoff: number): this {
    this.c = 1 - Math.exp((-TAU * Math.max(0, cutoff)) / this.sr);
    return this;
  }
  lp(x: number): number {
    return (this.y += (x - this.y) * this.c);
  }
  hp(x: number): number {
    return x - this.lp(x);
  }
}

// ---------- envelopes and shaping ----------

export const env = {
  /** exp(-t / tau) after t = 0, 0 before. */
  decay: (t: number, tau: number): number => (t < 0 ? 0 : Math.exp(-t / tau)),
  /** Smooth attack over `a` seconds, then exponential decay with time constant `tau`. */
  hit(t: number, a: number, tau: number): number {
    if (t < 0) return 0;
    if (t < a) {
      const s = Math.sin(((t / a) * Math.PI) / 2);
      return s * s;
    }
    return Math.exp(-(t - a) / tau);
  },
  /** Attack, decay to `s`, sustain until `len`, release `r` (seconds). */
  adsr(t: number, len: number, a: number, d: number, s: number, r: number): number {
    if (t < 0) return 0;
    let v: number;
    if (t < a) v = t / a;
    else if (t < a + d) v = 1 - ((t - a) / d) * (1 - s);
    else v = s;
    if (t > len) v *= Math.max(0, 1 - (t - len) / r);
    return v;
  },
  /** Raised-cosine window: 0 at t = 0 and t = len, 1 in the middle. */
  window: (t: number, len: number): number => (t < 0 || t > len ? 0 : 0.5 - 0.5 * Math.cos((TAU * t) / len)),
};

/** Piecewise-linear curve through [time, value] points (sorted by time). */
export function ramp(t: number, pts: readonly (readonly [number, number])[]): number {
  if (t <= pts[0]![0]) return pts[0]![1];
  for (let i = 1; i < pts.length; i++) {
    const [t1, v1] = pts[i]!;
    if (t <= t1) {
      const [t0, v0] = pts[i - 1]!;
      return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0 || 1);
    }
  }
  return pts[pts.length - 1]![1];
}

/** Soft clip (rational tanh approximation), unity slope at 0. */
export function soft(x: number): number {
  if (x < -3) return -1;
  if (x > 3) return 1;
  const x2 = x * x;
  return (x * (27 + x2)) / (27 + 9 * x2);
}

/** Wavefolder: reflects the signal back inside -1..1. */
export function fold(x: number): number {
  x = (x + 1) * 0.25;
  x -= Math.floor(x);
  return 1 - 4 * Math.abs(x - 0.5);
}

/** Equal-power pan gains for p in -1 (left) .. 1 (right). */
export function pan(p: number): [number, number] {
  const a = ((Math.max(-1, Math.min(1, p)) + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
}

// ---------- time and space ----------

/** Fractional delay line (linear interpolation). */
export class Delay {
  private readonly buf: Float32Array;
  private i = 0;
  constructor(maxSeconds: number, sr = SR) {
    this.buf = new Float32Array(Math.max(2, Math.ceil(maxSeconds * sr) + 2));
  }
  /** Sample written `samples` ago. */
  read(samples: number): number {
    const n = this.buf.length;
    const d = Math.min(Math.max(samples, 0), n - 2);
    const p = this.i - d;
    const i0 = Math.floor(p);
    const f = p - i0;
    const a = this.buf[((i0 % n) + n) % n]!;
    const b = this.buf[(((i0 + 1) % n) + n) % n]!;
    return a + (b - a) * f;
  }
  write(x: number): void {
    this.i = (this.i + 1) % this.buf.length;
    this.buf[this.i] = x;
  }
}

export interface ReverbOptions {
  /** Room size 0..1 (comb feedback; default 0.8). */
  size?: number;
  /** High-frequency damping 0..1 (default 0.3). */
  damp?: number;
  /** Wet level (default 0.3); the dry signal stays at 1 - mix * dry. */
  mix?: number;
  /** How much the dry signal is reduced as mix grows (default 0.5). */
  dry?: number;
  /** Stereo width of the tail 0..1 (default 1). */
  width?: number;
  /** Seconds of pre-delay (default 0). */
  pre?: number;
}

const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASSES = [556, 441, 341, 225];
const SPREAD = 23;

/** Freeverb-style stereo reverb, applied in place to l / r. */
export function reverb(l: Float32Array, r: Float32Array, o: ReverbOptions = {}, sr = SR): void {
  const size = 0.7 + 0.28 * (o.size ?? 0.8);
  const damp = (o.damp ?? 0.3) * 0.4;
  const mix = o.mix ?? 0.3;
  const dry = 1 - mix * (o.dry ?? 0.5);
  const width = o.width ?? 1;
  const w1 = mix * (width / 2 + 0.5);
  const w2 = mix * ((1 - width) / 2);
  const scale = sr / 44100;
  const make = (len: number) => ({ buf: new Float32Array(Math.max(1, Math.round(len * scale))), i: 0, store: 0 });
  const side = (spread: number) => ({
    combs: COMBS.map((c) => make(c + spread)),
    alls: ALLPASSES.map((a) => make(a + spread)),
  });
  const L = side(0);
  const R = side(SPREAD);
  const pre = new Delay(Math.max(0.001, o.pre ?? 0), sr);
  const preN = (o.pre ?? 0) * sr;
  const process = (s: ReturnType<typeof side>, x: number) => {
    let out = 0;
    for (const c of s.combs) {
      const y = c.buf[c.i]!;
      c.store = y * (1 - damp) + c.store * damp;
      c.buf[c.i] = x + c.store * size;
      c.i = c.i + 1 === c.buf.length ? 0 : c.i + 1;
      out += y;
    }
    for (const a of s.alls) {
      const b = a.buf[a.i]!;
      a.buf[a.i] = out + b * 0.5;
      a.i = a.i + 1 === a.buf.length ? 0 : a.i + 1;
      out = b - out;
    }
    return out;
  };
  for (let i = 0; i < l.length; i++) {
    const inL = l[i]!;
    const inR = r[i]!;
    pre.write((inL + inR) * 0.015);
    const x = preN > 0 ? pre.read(preN) : (inL + inR) * 0.015;
    const yl = process(L, x);
    const yr = process(R, x);
    l[i] = inL * dry + yl * w1 + yr * w2;
    r[i] = inR * dry + yr * w1 + yl * w2;
  }
}

// ---------- spectra ----------

/** In-place radix-2 complex FFT; `inverse` scales by 1/n. Length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  if (n & (n - 1)) throw new Error('fft length must be a power of two');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]!;
      re[i] = re[j]!;
      re[j] = t;
      t = im[i]!;
      im[i] = im[j]!;
      im[j] = t;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (sign * TAU) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const xr = re[b]! * cr - im[b]! * ci;
        const xi = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a]! += xr;
        im[a]! += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i]! /= n;
      im[i]! /= n;
    }
  }
}

export interface PadOptions {
  /** Output length in samples, a power of two (2^18 ≈ 5.5 s at 48 kHz). The result loops seamlessly. */
  n: number;
  /** Base frequency, Hz. */
  f0: number;
  /** Partials: [frequency ratio to f0, amplitude]. */
  partials: readonly (readonly [number, number])[];
  /** Bandwidth of each partial in cents (default 40): wider = more chorus-like and diffuse. */
  bw?: number;
  /** How bandwidth grows with the partial's frequency (default 1: proportional). */
  bwScale?: number;
  /** Random stream for the phases (different streams per channel give stereo width). */
  r: () => number;
  sr?: number;
}

/**
 * PADsynth: builds a spectrum of Gaussian-widened partials with random phases
 * and inverse-FFTs it. The output is periodic over its whole length (a perfect
 * loop) and normalised to peak 1.
 */
export function padsynth(o: PadOptions): Float32Array {
  const { n, f0, r } = o;
  const sr = o.sr ?? SR;
  const bw = o.bw ?? 40;
  const bwScale = o.bwScale ?? 1;
  const half = n >> 1;
  const amp = new Float64Array(half);
  for (const [ratio, a] of o.partials) {
    if (a <= 0) continue;
    const f = f0 * ratio;
    if (f >= sr / 2) continue;
    const bwHz = (cents(bw) - 1) * f0 * ratio ** bwScale;
    const sigma = Math.max(bwHz / 2, sr / n); // at least one bin wide
    const centre = (f / sr) * n;
    const spread = (sigma / sr) * n;
    const lo = Math.max(1, Math.floor(centre - spread * 4));
    const hi = Math.min(half - 1, Math.ceil(centre + spread * 4));
    const norm = a / spread;
    for (let i = lo; i <= hi; i++) {
      const x = (i - centre) / spread;
      amp[i]! += norm * Math.exp(-x * x);
    }
  }
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 1; i < half; i++) {
    const ph = r() * TAU;
    const a = amp[i]!;
    re[i] = a * Math.cos(ph);
    im[i] = a * Math.sin(ph);
    // Hermitian mirror -> real output
    re[n - i] = re[i]!;
    im[n - i] = -im[i]!;
  }
  fft(re, im, true);
  const out = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(re[i]!));
  const k = peak > 0 ? 1 / peak : 0;
  for (let i = 0; i < n; i++) out[i] = re[i]! * k;
  return out;
}

// ---------- loops (score layers) ----------

/**
 * Add a note to a loop: `fn(t)` (seconds since the note's start, returns a
 * sample) is written from `t0` for `len` seconds, panned, and whatever runs
 * past the end of the loop wraps to its start, so a decay that crosses the
 * loop point rings on seamlessly (render with `tail: 0`).
 */
export function addNote(
  o: { readonly n: number; readonly sr: number; readonly l: Float32Array; readonly r: Float32Array },
  t0: number,
  len: number,
  fn: (t: number) => number,
  p = 0,
): void {
  const [gl, gr] = pan(p);
  const s0 = Math.round(t0 * o.sr);
  const m = Math.min(o.n, Math.round(len * o.sr));
  for (let j = 0; j < m; j++) {
    const x = fn(j / o.sr);
    const i = (((s0 + j) % o.n) + o.n) % o.n;
    o.l[i]! += x * gl;
    o.r[i]! += x * gr;
  }
}

/**
 * Run an effect with memory (reverb, delay, filters) over a loop seamlessly:
 * `fx` gets the loop twice in a row, and the second copy — whose start has
 * heard the end of the first — becomes the loop.
 */
export function loopFx(l: Float32Array, r: Float32Array, fx: (l: Float32Array, r: Float32Array) => void): void {
  const n = l.length;
  const L = new Float32Array(n * 2);
  const R = new Float32Array(n * 2);
  L.set(l);
  L.set(l, n);
  R.set(r);
  R.set(r, n);
  fx(L, R);
  l.set(L.subarray(n));
  r.set(R.subarray(n));
}
