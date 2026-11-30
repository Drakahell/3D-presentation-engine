// Quality: dynamic resolution with hysteresis.
//
// The tier belongs to what is on screen: each scene gets the best tier its own
// cost fits (`enter`), a transition the tier the two scenes fit together
// (`expect`), so one heavy scene no longer lowers the whole deck. A scene may
// also set a floor (SceneDef.quality.tier): the best tier it is ever shown at.
//
// Tiers go from full resolution down to the lowest scale; past it the tiers
// lower `s.quality` instead (scenes cut raymarch steps, particles, taps).
//
// Inputs per frame: the real frame interval (rAF) and, when the browser has
// EXT_disjoint_timer_query_webgl2, the measured GPU time of the frame.
//   down: fast — a window (~0.5 s) with many late frames, or GPU time over budget;
//         with a GPU time we jump straight to the tier that fits.
//   up:   slow — only after a calm period, never during a transition; with a GPU
//         time only if the next tier fits with margin, otherwise a probe whose
//         failure doubles the wait for that tier (up to 30 s).
//
// Frame-rate caps (a 30 Hz projector, a browser power saver, a throttled page)
// make every frame "late" although the GPU is idle. With a GPU timer the GPU
// time decides. Without one, every step down taken on late frames is checked:
// vsync hides small gains (21 ms and 29 ms both show as 33 ms at 60 Hz), so a
// step without gain is followed by up to VERIFY_STEPS more; if none of them makes
// frames faster, all are undone and the observed interval becomes the cap
// (late = slower than the cap) until frames get faster again.

export interface QualityTier {
  /** Render scale (fraction of the canvas resolution). */
  scale: number;
  /** Detail hint for scenes, `s.quality`. */
  detail: number;
}

export interface QualityOptions {
  /** Adapt at runtime (default true). false = stay on the initial tier. */
  auto?: boolean;
  /** Frame rate to hold (default 60). */
  fps?: number;
  /** Tiers from best to worst (default 1 .. 0.5 scale, then detail 0.75, 0.5). */
  tiers?: QualityTier[];
  /** Start tier index, or 'measure' to pick it from the warm-up timing (default). */
  initial?: number | 'measure';
}

export interface QualityInfo {
  tier: number;
  scale: number;
  detail: number;
  /** Smoothed frame interval and GPU time in ms (gpu: null without a timer). */
  frameMs: number;
  gpuMs: number | null;
  /** Detected frame-rate cap in ms (0 = none). */
  capMs: number;
  /** Best tier allowed for what is on screen (a scene's floor; 0 = none). */
  floor: number;
}

export const DEFAULT_TIERS: QualityTier[] = [
  { scale: 1, detail: 1 },
  { scale: 0.85, detail: 1 },
  { scale: 0.72, detail: 1 },
  { scale: 0.6, detail: 1 },
  { scale: 0.5, detail: 1 },
  { scale: 0.5, detail: 0.75 },
  { scale: 0.5, detail: 0.5 },
];

const WINDOW = 0.5; // seconds per decision window
const LATE = 1.2; // a frame is late above budget x LATE (vsync quantises intervals; this is jitter room)
const LATE_SHARE = 0.25; // share of late frames that triggers a step down
const COOLDOWN = 0.75; // seconds to ignore after a change (target reallocation hitch)
const CALM = 3; // seconds without trouble before trying a better tier
const MAX_BACKOFF = 30;
const GPU_FIT = 0.85; // a tier fits when predicted GPU time <= budget x this
const GPU_UP = 0.65; // ... and we go up only with this much margin
const NO_GAIN = 0.9; // a step down that leaves the median interval above this share did not help
const VERIFY_STEPS = 3; // extra steps tried before a missing gain is blamed on a frame-rate cap
const CAP_RELEASE = 0.85; // frames this much faster than the cap end it
/** Part of a frame's GPU time that does not shrink with resolution (present, text, timer slack), ms. */
const FIXED_MS = 1.5;
const MAX_WINDOW_FRAMES = 256;

/** Relative cost of a detail level (pixels are not all the work). */
const detailCost = (d: number) => 0.4 + 0.6 * d;

export class Quality {
  readonly tiers: QualityTier[];
  readonly auto: boolean;
  readonly budget: number; // ms
  tier = 0;
  /** Measure but never change the tier (a pinned tier, or auto: false). */
  pinned = false;
  frameMs: number;
  gpuMs: number | null = null;
  /** Detected frame-rate cap, ms (0 = none). */
  capMs = 0;
  /** Best tier allowed for what is on screen; runtime steps up stop here. */
  floor = 0;

  private winT = 0;
  private winLate = 0;
  private winGpu = 0;
  private winGpuN = 0;
  private readonly winIv = new Float64Array(MAX_WINDOW_FRAMES);
  private readonly sortBuf = new Float64Array(MAX_WINDOW_FRAMES);
  private winN = 0;
  private calm = 0;
  private cooldown = 0;
  /** Seconds of calm needed before probing each tier again. */
  private readonly wait: number[];
  /** Tier we went up to without proof (no GPU timer), and how long ago. */
  private probe: { tier: number; age: number } | null = null;
  /** A step down on late frames (no GPU time) waiting to be proven useful. */
  private verify: { from: number; median: number; steps: number } | null = null;

  constructor(opts: QualityOptions = {}) {
    this.tiers = opts.tiers?.length ? opts.tiers : DEFAULT_TIERS;
    this.auto = opts.auto ?? true;
    this.budget = 1000 / (opts.fps ?? 60);
    this.frameMs = this.budget;
    this.wait = this.tiers.map(() => CALM);
    this.pinned = !this.auto;
    if (typeof opts.initial === 'number') this.tier = Math.max(0, Math.min(this.tiers.length - 1, opts.initial));
  }

  get current(): QualityTier {
    return this.tiers[this.tier]!;
  }

  /** True right after a tier change, while timings still mix the old and new tier. */
  get settling(): boolean {
    return this.cooldown > 0;
  }

  info(): QualityInfo {
    const c = this.current;
    return { tier: this.tier, scale: c.scale, detail: c.detail, frameMs: this.frameMs, gpuMs: this.gpuMs, capMs: this.capMs, floor: this.floor };
  }

  /**
   * Tier for a load that costs `fullMs` at scale 1, full detail: the best one
   * that fits the budget, never better than `floor`. `fullMs` 0 = unknown: null.
   */
  plan(fullMs: number, floor = 0): number | null {
    if (fullMs <= 0) return null;
    let t = 0;
    while (t < this.tiers.length - 1 && cost(fullMs, this.tiers[t]!) > this.budget * GPU_FIT) t++;
    return Math.max(t, this.clamp(floor));
  }

  /**
   * One scene is on screen alone now (start, end of a transition, a jump): go to
   * its tier straight away, up or down. `fullMs` is its cost at scale 1, full
   * detail (0 = unknown: only the floor is applied). `atLeast`: a tier the scene
   * was seen to need when on screen before (frames, no GPU timer): start no
   * better than it; unlike the floor, runtime steps up from it. Returns true
   * when the tier changed.
   */
  enter(fullMs: number, floor = 0, atLeast = 0): boolean {
    this.floor = this.clamp(floor);
    if (this.pinned) return false;
    const t = Math.max(this.plan(fullMs, this.floor) ?? Math.max(this.tier, this.floor), this.clamp(atLeast));
    this.probe = null;
    this.verify = null;
    return this.set(t);
  }

  /**
   * Upcoming load known in advance (a transition renders two scenes): `fullMs` is
   * the expected GPU time at scale 1, full detail; `floor` the stricter floor of
   * the two. Steps down now if the current tier would not fit, instead of
   * waiting for late frames. Never steps up.
   */
  expect(fullMs: number, floor = this.floor): boolean {
    this.floor = this.clamp(floor);
    if (this.pinned) return false;
    const t = Math.max(this.tier, this.plan(fullMs, this.floor) ?? this.floor);
    return this.set(t);
  }

  /** Full-resolution, full-detail equivalent of `ms` measured at the current tier. */
  normalise(ms: number): number {
    const fixed = Math.min(ms, FIXED_MS);
    return fixed + (ms - fixed) / (cost(1 + FIXED_MS, this.current) - FIXED_MS);
  }

  /** Pin a tier (tests, dev tools); null resumes automatic choice (unless auto is off). */
  pin(tier: number | null): void {
    this.pinned = tier !== null || !this.auto;
    if (tier !== null) this.set(tier);
  }

  /** Feed a GPU time measurement (ms) for a frame rendered at the current tier. */
  gpu(ms: number): void {
    if (this.cooldown > 0) return; // may belong to the previous tier
    this.winGpu += ms;
    this.winGpuN++;
  }

  /**
   * Feed one frame. `interval` is the real time since the previous frame (s).
   * Returns true when the tier changed.
   */
  frame(interval: number, transitioning: boolean): boolean {
    // Tab switches, breakpoints, a long GC: not the renderer's fault.
    if (interval <= 0 || interval > 0.25) {
      this.resetWindow();
      return false;
    }
    const ms = interval * 1000;
    this.frameMs += (ms - this.frameMs) * 0.1;
    if (this.cooldown > 0) {
      this.cooldown -= interval;
      return false;
    }
    this.winT += interval;
    if (this.winN < MAX_WINDOW_FRAMES) this.winIv[this.winN++] = ms;
    if (ms > Math.max(this.budget, this.capMs) * LATE) this.winLate++;
    if (this.probe) this.probe.age += interval;
    if (this.winT < WINDOW) return false;

    const late = this.winLate / Math.max(1, this.winN);
    const median = this.median();
    const gpu = this.winGpuN ? this.winGpu / this.winGpuN : null;
    if (gpu !== null) this.gpuMs = gpu;
    const window = this.winT;
    this.resetWindow();
    if (this.pinned) return false;

    // A cap that frames now beat is gone.
    if (this.capMs > 0 && median < this.capMs * CAP_RELEASE) this.capMs = 0;

    // Did the last step down (taken on late frames alone) make frames faster?
    if (this.verify) {
      const v = this.verify;
      this.verify = null;
      if (gpu === null && median >= v.median * NO_GAIN) {
        if (v.steps < VERIFY_STEPS && this.tier < this.tiers.length - 1) {
          // Maybe the gain is still below one vsync interval: go one further.
          this.set(this.tier + 1);
          this.verify = { from: v.from, median: v.median, steps: v.steps + 1 };
          return true;
        }
        this.capMs = Math.max(this.capMs, median);
        return this.set(v.from);
      }
    }

    const overGpu = gpu !== null && gpu > this.budget * GPU_FIT;
    // Late frames with a GPU that is mostly idle are CPU-bound: fewer pixels would not help.
    const cpuBound = gpu !== null && gpu < this.budget * 0.6;
    if (((late >= LATE_SHARE && !cpuBound) || overGpu) && this.tier < this.tiers.length - 1) {
      let next = this.tier + 1;
      if (gpu !== null && overGpu) next = Math.max(next, this.fit(gpu, this.current.scale, GPU_FIT));
      if (this.probe && this.probe.tier === this.tier && this.probe.age < 2) {
        // The probe failed: wait longer before trying this tier again.
        this.wait[this.tier] = Math.min(MAX_BACKOFF, this.wait[this.tier]! * 2);
      }
      this.probe = null;
      const from = this.tier;
      const changed = this.set(next);
      if (changed && gpu === null) this.verify = { from, median, steps: 1 };
      return changed;
    }

    // With a GPU timer the GPU time decides; late frames with an idle GPU come from
    // elsewhere (CPU, a frame-rate cap) and must not pin us to a bad tier.
    if (gpu === null ? late > 0.05 : overGpu) {
      this.calm = 0;
      return false;
    }
    this.calm += window;
    if (transitioning || this.tier <= this.floor) return false;
    const up = this.tier - 1;
    if (this.calm < this.wait[up]!) return false;
    if (gpu !== null) {
      if (this.predict(gpu, this.current.scale, up) > this.budget * GPU_UP) return false;
      this.probe = null;
    } else {
      this.probe = { tier: up, age: 0 };
    }
    return this.set(up);
  }

  private clamp(tier: number): number {
    return Math.max(0, Math.min(this.tiers.length - 1, Math.round(tier)));
  }

  private set(tier: number): boolean {
    tier = this.clamp(tier);
    if (tier === this.tier) return false;
    this.tier = tier;
    this.calm = 0;
    this.cooldown = COOLDOWN;
    this.resetWindow();
    return true;
  }

  private resetWindow(): void {
    this.winT = this.winLate = this.winGpu = this.winGpuN = this.winN = 0;
  }

  private median(): number {
    const n = this.winN;
    if (!n) return this.frameMs;
    const b = this.sortBuf.subarray(0, n);
    b.set(this.winIv.subarray(0, n));
    b.sort();
    return b[n >> 1]!;
  }

  /** GPU time at tier `t`, from `ms` measured at scale `at` on the current tier's detail. */
  private predict(ms: number, at: number, t: number): number {
    const tier = this.tiers[t]!;
    const fixed = Math.min(ms, FIXED_MS);
    return fixed + (ms - fixed) * (tier.scale / at) ** 2 * (detailCost(tier.detail) / detailCost(this.current.detail));
  }

  /** Best tier whose predicted time fits budget x share. */
  private fit(ms: number, at: number, share: number): number {
    for (let t = 0; t < this.tiers.length; t++) if (this.predict(ms, at, t) <= this.budget * share) return t;
    return this.tiers.length - 1;
  }
}

/** GPU time of a tier for a frame that costs `fullMs` at scale 1, detail 1. */
function cost(fullMs: number, t: QualityTier): number {
  const fixed = Math.min(fullMs, FIXED_MS);
  return fixed + (fullMs - fixed) * t.scale * t.scale * detailCost(t.detail);
}

/**
 * GPU frame timer over EXT_disjoint_timer_query_webgl2 (null when unavailable).
 * begin()/end() bracket a frame; finished queries are read back a few frames later.
 */
export class GpuTimer {
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null;
  private pending: WebGLQuery[] = [];
  private free: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.restore();
  }

  get available(): boolean {
    return this.ext !== null;
  }

  /** After a context restore: old query objects are gone. */
  restore(): void {
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2') as typeof this.ext;
    this.pending = [];
    this.free = [];
    this.active = null;
  }

  begin(): void {
    if (!this.ext || this.active || this.pending.length > 4) return;
    const q = this.free.pop() ?? this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = q;
  }

  end(): void {
    if (!this.ext || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  /** Milliseconds of the oldest finished frame, or null if none is ready. */
  poll(): number | null {
    const { gl, ext } = this;
    if (!ext || !this.pending.length) return null;
    const q = this.pending[0]!;
    if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) return null;
    this.pending.shift();
    this.free.push(q);
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return null; // timing invalid (clock change)
    return (gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6;
  }
}
