// Procedural sound definitions and their renderer. A deck writes its sounds
// as code (a SoundLib) and serves them from a worker (engine/audio/worker.ts):
// buffers are computed off the main thread while the deck loads, the same
// seed always gives the same samples.
//
//   export const sounds = defineSounds({
//     ping: { dur: 1.2, variants: 4, render(o, r, v) { ... write o.l / o.r ... } },
//     drone: { dur: 8, loop: true, render(o, r) { ... } },
//   });
//
// Decks import this module (and dsp) as `@engine/audio/synth`; it has no
// DOM or Web Audio dependency.
import { rng } from '../core/math';
import { SR } from './dsp';

export * from './dsp';

export type Bus = 'sfx' | 'bed' | 'music';

/** What `render` writes into. Both channels exist (mono sounds: write `l`, `r` is ignored). */
export interface SynthOut {
  readonly sr: number;
  /** Samples to write (loop sounds: `dur` + `tail`). */
  readonly n: number;
  /** Seconds that `n` covers. */
  readonly dur: number;
  readonly l: Float32Array;
  readonly r: Float32Array;
}

export interface SoundDef {
  /** Seconds rendered; for a loop, the loop length. */
  dur: number;
  /** A seamless loop (beds): rendered `dur + tail`, the tail crossfaded into the start. */
  loop?: boolean;
  /** Loop: seconds crossfaded into the start (default 1; 0 = `render` is already periodic over `dur`). */
  tail?: number;
  /** Default bus: 'bed' for loops, else 'sfx'. */
  bus?: Bus;
  /** Volume group inside its bus (`deck.audio.level(group, v)`); none: straight into the bus. */
  group?: string;
  /** Linear gain applied when played (default 1). */
  gain?: number;
  /** Seconds of the sound's hit; transitions land it at their `at` (default 0). */
  mark?: number;
  /** Seconds of the sound that matches a whole transition when stretched (default `dur`). */
  span?: number;
  /** Takes rendered with different seeds; a play picks one, never the same twice in a row (default 1). */
  variants?: number;
  /** One channel (played centred). */
  mono?: boolean;
  /** Fill `o.l` / `o.r`. `r` is this take's random stream, `variant` its index. */
  render(o: SynthOut, r: () => number, variant: number): void;
}

export type SoundLib = Record<string, SoundDef>;

/** Seconds of `n` bars at `bpm` with `meter` beats a bar: the length of a score layer (see ScoreDef). */
export const bars = (n: number, bpm: number, meter = 4): number => (n * meter * 60) / bpm;

/** The tempo at which `n` bars last exactly `samples` samples (PADsynth layers are periodic over a power of two). */
export const bpmFor = (samples: number, n: number, meter = 4, sr = SR): number => (n * meter * 60 * sr) / samples;

/** Identity helper that types a sound library. */
export const defineSounds = <T extends SoundLib>(lib: T): T => lib;

/** What the deck learns about a sound before its buffers exist. */
export interface SoundMeta {
  name: string;
  /** Seconds of the final buffer. */
  dur: number;
  loop: boolean;
  bus: Bus;
  group?: string;
  gain: number;
  mark: number;
  span: number;
  variants: number;
}

export function soundMeta(name: string, d: SoundDef): SoundMeta {
  return {
    name,
    dur: d.dur,
    loop: d.loop === true,
    bus: d.bus ?? (d.loop ? 'bed' : 'sfx'),
    ...(d.group ? { group: d.group } : {}),
    gain: d.gain ?? 1,
    mark: d.mark ?? 0,
    span: d.span ?? d.dur,
    variants: Math.max(1, Math.floor(d.variants ?? 1)),
  };
}

export interface Rendered {
  l: Float32Array;
  /** null for mono sounds. */
  r: Float32Array | null;
  /** FNV-1a over the sample bits: equal hashes = identical audio. */
  hash: number;
  /** Milliseconds the render took. */
  ms: number;
}

/** Seed of one take: from the deck seed, the sound's name and the variant. */
export function soundSeed(seed: number, name: string, variant: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  const s = `${name}#${variant}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function hashSamples(...chans: Float32Array[]): number {
  let h = 0x811c9dc5;
  for (const c of chans) {
    const u = new Uint32Array(c.buffer, c.byteOffset, c.length);
    for (let i = 0; i < u.length; i++) {
      h ^= u[i]!;
      h = Math.imul(h, 0x01000193);
    }
  }
  return h >>> 0;
}

const EDGE = 0.004; // seconds of fade at the end of one-shots (no click)

/** Render one take of `name`: loops crossfaded; one-shots DC-blocked and faded at the end; non-finite samples zeroed. */
export function renderSound(lib: SoundLib, name: string, variant: number, seed: number): Rendered {
  const def = lib[name];
  if (!def) throw new Error(`unknown sound "${name}"`);
  const t0 = performance.now();
  const sr = SR;
  const len = Math.max(1, Math.round(def.dur * sr));
  const tailN = def.loop ? Math.round(Math.max(0, def.tail ?? 1) * sr) : 0;
  const n = len + tailN;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  def.render({ sr, n, dur: n / sr, l, r }, rng(seed), variant);

  const chans = def.mono ? [l] : [l, r];
  let bad = false;
  for (const c of chans) {
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(c[i]!)) {
        c[i] = 0;
        bad = true;
      }
    }
  }
  if (bad) console.warn(`[audio] sound "${name}" wrote non-finite samples (zeroed)`);

  const out = chans.map((c) => {
    if (def.loop) {
      // the tail continues past the loop point: fade it out over the start while the start fades in
      const x = tailN > 0 ? c.slice(0, len) : c;
      for (let i = 0; i < tailN && i < len; i++) {
        const u = (i + 0.5) / tailN;
        x[i] = c[i]! * Math.sin((u * Math.PI) / 2) + c[len + i]! * Math.cos((u * Math.PI) / 2);
      }
      return x;
    }
    // DC blocker (10 Hz high-pass): asymmetric shaping leaves an offset that would thump at the start
    let x1 = 0;
    let y1 = 0;
    const R = 1 - (2 * Math.PI * 10) / sr;
    for (let i = 0; i < n; i++) {
      const x = c[i]!;
      y1 = x - x1 + R * y1;
      x1 = x;
      c[i] = y1;
    }
    const e = Math.min(n, Math.round(EDGE * sr));
    for (let i = 0; i < e; i++) c[n - 1 - i]! *= i / e;
    return c;
  });
  return { l: out[0]!, r: out[1] ?? null, hash: hashSamples(...out), ms: performance.now() - t0 };
}
