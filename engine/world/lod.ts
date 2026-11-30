// LOD selection by screen size, without history.
//
// A level is chosen from the instance's projected radius in pixels
// (radius * pixelsPerUnit / distance). Around every threshold there is a fade
// band: inside it the instance is drawn by both neighbouring levels with a
// complementary dither (shaderlib/instance-fade.glsl), so a level change is a
// short cross-fade instead of a pop. The choice is a pure function of the
// camera — no hysteresis state — so seeking to a frame always gives the same
// picture; the band does the job hysteresis would (no flicker at a threshold).
//
// Thresholds t_0 > t_1 > …: level i is drawn while px >= t_i * w (fully) and,
// fading out, down to t_i / w; level i + 1 fades in over the same band. The
// fade grows linearly in pixels across the band.
//
// The decision is split: the CPU proves, per chunk, which instances surely sit
// in one level (instances.ts); the rest are sent to each level they might be
// in, marked DECIDE, and the vertex shader applies the rule above
// (shaderlib/instance.glsl) — the per-instance work runs on the GPU.

/** Fade value steps (7 bits in the instance reference; 127 is reserved). */
export const FADE_STEPS = 127;
/** Fade field value of "decide in the vertex shader" (and, after the decision, "culled"). */
export const DECIDE = 127;
/** Thresholds a set may have (shader uniform arrays). */
export const MAX_BANDS = 8;
export const FADE_SHIFT = 24;
export const COARSE_BIT = 0x80000000;
export const ID_MASK = 0xffffff;

export interface LodBands {
  /** Thresholds in pixels, decreasing: threshold j separates level j and j + 1 (the last may be "hidden"). */
  readonly below: Float64Array;
  /** Band edges (pixels): level j is pure while px >= hi[j]; level j + 1 is pure while px <= lo[j]. */
  readonly hi: Float64Array;
  readonly lo: Float64Array;
  /** FADE_STEPS / (hi - lo): fade step per pixel into the band. */
  readonly steps: Float64Array;
  /** 1 + fade: the band spans threshold / w .. threshold * w. */
  readonly w: number;
}

export function lodBands(below: readonly number[], fade: number): LodBands {
  const w = 1 + Math.max(0, fade);
  if (below.length > MAX_BANDS) throw new Error(`at most ${MAX_BANDS} LOD thresholds (levels + hide)`);
  for (let i = 1; i < below.length; i++) {
    // bands must not overlap: an instance is in at most one band
    if (!(below[i]! * w < below[i - 1]! / w)) {
      throw new Error(`LOD thresholds must decrease by more than ${(w * w).toFixed(2)}x (fade ${fade}): ${below.join(', ')}`);
    }
  }
  const hi = Float64Array.from(below, (t) => t * w);
  const lo = Float64Array.from(below, (t) => t / w);
  const steps = Float64Array.from(below, (_, j) => (hi[j]! > lo[j]! ? FADE_STEPS / (hi[j]! - lo[j]!) : 0));
  return { below: Float64Array.from(below), hi, lo, steps, w };
}

/**
 * Levels an instance may be in when its projected radius lies in [pxMin, pxMax]:
 * finest | coarsest << 8 (coarsest = thresholds count: hidden when that is past the last level).
 */
export function levelRange(b: LodBands, pxMin: number, pxMax: number): number {
  const { hi, lo } = b;
  const T = hi.length;
  let fine = 0;
  while (fine < T && pxMax <= lo[fine]!) fine++; // pxMax past band `fine`: coarser
  let coarse = fine;
  while (coarse < T && pxMin < hi[coarse]!) coarse++; // pxMin reaches into band `coarse`: the level after it too
  return fine | (coarse << 8);
}
