// Temporal accumulation: TAA for worlds and temporal upscaling for expensive
// full-screen passes (raymarching).
//
// Each frame renders one set of samples, shifted by a known sub-pixel jitter
// (and, for a pass at 1/n of the resolution, by a cell inside each n x n
// block of output pixels), and a resolve pass folds them into a history at
// full resolution (shaders/post/temporal.glsl). A pass at n = 2 costs a
// quarter of the pixels; every output pixel gets an exact sample of its own
// every fourth frame.
//
// Determinism. A live history depends on what was shown before, which a frame
// address cannot reproduce. Captures therefore converge: `debug.capture()`
// renders the same instant N times with the jitter sequence restarted, and
// every history is the plain mean of its N samples (no reprojection, no
// clipping, no cap). The result is the supersampled frame, the same on every
// run and from any seek order; N comes from the passes that ran (`need`).
//
// History is valid only for the frame right after the one that wrote it: a
// scene that was parked, a seek, a jump (`cut()`) or a resize starts it over.
import { Matrix4, Vector2, type Texture } from 'three';
import type { Gfx, Pass, RenderTarget } from './gfx';
import temporalFrag from './shaders/post/temporal.glsl';

export interface TemporalOptions {
  /** Fraction of the output resolution per axis that is rendered each frame: 1, 1/2, 1/3, 1/4 (default 1/2). */
  scale?: number;
  /**
   * Clip the history to the current samples' neighbourhood, in standard
   * deviations (default 1.25; 0 = never clip: fine for slow, smooth motion,
   * ghosts on fast changes). Live only.
   */
  clamp?: number;
  /** Live history length in samples per pixel (default 8). Longer = smoother, slower to react. */
  frames?: number;
  /**
   * Held shots (passes with reprojection: world.pass, TAA): where the history did
   * not move, clip this many times wider and blend in linear light, so highlights
   * thinner than a pixel keep their energy (default 1 = off). What changes on its
   * own under a still camera ghosts more: e.g. 6 for static scenery.
   */
  still?: number;
}

/** Frame counter, jitter sequence and capture mode shared by every temporal user of a gfx. */
export interface TemporalClock {
  /** Frames presented so far (gfx.endFrame). */
  readonly frame: number;
  /** Bumped by cut(): every history starts over at its next use. */
  readonly epoch: number;
  /** Captures: histories average subframes exactly (see the file comment). */
  readonly converging: boolean;
  /** Subframe of the capture in progress (0 starts every history over). */
  readonly sub: number;
  /** Position in the jitter sequence this frame. */
  readonly index: number;
  /** Test override of every temporal pass's scale (null = their own). */
  scaleOverride: number | null;
  /** Discontinuity (seek, jump): histories start over. */
  cut(): void;
  /** A temporal user ran this frame; it needs `frames` subframes to converge. */
  need(frames: number): void;
  /** Most subframes asked for since beginConverge / the last frame. */
  readonly needed: number;
  /** Jitter of this frame for a pass at 1/n: `cell` (0..n-1 per axis) and sub-pixel `h` (-0.5..0.5), output pixels. */
  jitter(n: number, out?: { cell: Vector2; h: Vector2 }): { cell: Vector2; h: Vector2 };
  /** Capture mode on: subframe `sub` (0, 1, …). */
  beginConverge(sub: number): void;
  endConverge(): void;
  /** gfx.endFrame. */
  advance(): void;
}

/** Radical inverse in base b of i (Halton). */
export function halton(i: number, b: number): number {
  let f = 1;
  let r = 0;
  while (i > 0) {
    f /= b;
    r += f * (i % b);
    i = Math.floor(i / b);
  }
  return r;
}

/** Sub-pixel jitter period (Halton 2,3), cells visited first. */
const SUB = 16;

export function createTemporalClock(): TemporalClock {
  let frame = 0;
  let epoch = 0;
  let converging = false;
  let sub = 0;
  let needed = 0;
  const clock: TemporalClock = {
    get frame() {
      return frame;
    },
    get epoch() {
      return epoch;
    },
    get converging() {
      return converging;
    },
    get sub() {
      return sub;
    },
    get index() {
      return converging ? sub : frame;
    },
    get needed() {
      return needed;
    },
    scaleOverride: null,
    cut() {
      epoch++;
    },
    need(n) {
      needed = Math.max(needed, n);
    },
    jitter(n, out = { cell: new Vector2(), h: new Vector2() }) {
      const i = clock.index;
      const cells = n * n;
      const c = i % cells;
      // a Latin square over the block: rows and columns are all visited in the first n frames
      const cx = c % n;
      const cy = (Math.floor(c / n) + c) % n;
      out.cell.set(cx, cy);
      const m = (Math.floor(i / cells) % SUB) + 1;
      out.h.set(halton(m, 2) - 0.5, halton(m, 3) - 0.5);
      return out;
    },
    beginConverge(s) {
      converging = true;
      sub = s;
      if (s === 0) needed = 0;
    },
    endConverge() {
      converging = false;
      sub = 0;
    },
    advance() {
      frame++;
      if (!converging) needed = 0;
    },
  };
  return clock;
}

/** Subframes a capture renders for a user at 1/n: every pixel hit 8 times at n = 1, 4 times at n = 2, at least once beyond. */
export function convergeFrames(n: number): number {
  return Math.min(SUB, Math.max(n * n, n === 1 ? 8 : n * n * 4));
}

export interface ResolveInput {
  /** This frame's samples (1/n of the output size per axis, rounded up). */
  samples: Texture;
  n: number;
  /** Cell + 0.5 + sub-pixel offset of this frame's samples, output pixels. */
  jit: Vector2;
  /** Reproject with depth (output size) and clip(now) -> clip(last frame); live only. */
  depth?: Texture | null;
  reproj?: Matrix4 | null;
  clamp: number;
  frames: number;
  /** TemporalOptions.still (default 1). */
  still?: number;
}

/**
 * A history pair (two persistent half-float targets at the render size, owned
 * by `owner` so they park with it) and the resolve pass.
 */
export interface History {
  /** Fold `input` into the history; returns the target holding the result (valid until the next resolve). */
  resolve(input: ResolveInput): RenderTarget;
  dispose(): void;
}

export function createHistory(gfx: Gfx, owner: Gfx, label: string): History {
  const clock = gfx.temporal;
  let a: RenderTarget | null = null;
  let b: RenderTarget | null = null;
  let lastFrame = -2;
  let lastEpoch = -1;
  let lastW = 0;
  let lastH = 0;
  const passes = new Map<boolean, Pass>();
  const passFor = (reproject: boolean): Pass => {
    let p = passes.get(reproject);
    if (!p) {
      p = gfx.pass(
        temporalFrag,
        {
          tCur: null,
          tHist: null,
          tDepth: null,
          uN: 1,
          uJit: new Vector2(),
          uReset: 1,
          uConverge: 0,
          uMaxW: 8,
          uClamp: 1.25,
          uStill: 1,
          uReproj: new Matrix4(),
        },
        { label, defines: reproject ? { REPROJECT: 1 } : {} },
      );
      passes.set(reproject, p);
    }
    return p;
  };
  // both variants now: warm-up compiles them (a reprojecting one is used live only)
  passFor(false);
  passFor(true);
  return {
    resolve(inp) {
      if (!a || !b) {
        a = owner.target({ type: 'half', label: `${label} history` });
        b = owner.target({ type: 'half', label: `${label} history` });
      }
      const w = a.width;
      const h = a.height;
      const valid =
        clock.converging
          ? clock.sub > 0 && lastFrame === clock.frame - 1
          : lastFrame === clock.frame - 1 && lastEpoch === clock.epoch && w === lastW && h === lastH;
      lastFrame = clock.frame;
      lastEpoch = clock.epoch;
      lastW = w;
      lastH = h;
      const reproject = !clock.converging && !!inp.depth && !!inp.reproj;
      const p = passFor(reproject);
      const u = p.uniforms;
      u.tCur!.value = inp.samples;
      u.tHist!.value = valid ? a.texture : null;
      u.uN!.value = inp.n;
      (u.uJit!.value as Vector2).copy(inp.jit);
      u.uReset!.value = valid ? 0 : 1;
      u.uConverge!.value = clock.converging ? 1 : 0;
      u.uMaxW!.value = Math.max(1, inp.frames);
      u.uClamp!.value = inp.clamp;
      u.uStill!.value = Math.max(1, inp.still ?? 1);
      if (reproject) {
        u.tDepth!.value = inp.depth!;
        (u.uReproj!.value as Matrix4).copy(inp.reproj!);
      }
      if (!valid) u.tHist!.value = inp.samples; // bound but unused (uReset)
      p.render(b);
      const t = a;
      a = b;
      b = t;
      clock.need(convergeFrames(inp.n));
      return a;
    },
    dispose() {
      for (const p of passes.values()) p.dispose();
      passes.clear();
      if (a) owner.free(a);
      if (b) owner.free(b);
      a = b = null;
    },
  };
}
