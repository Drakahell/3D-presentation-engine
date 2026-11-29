// Quality: dynamic resolution with hysteresis.
//
// Tiers go from full resolution down to `minScale`; past the lowest scale the
// tiers lower `s.quality` instead (scenes cut raymarch steps, particles, taps).
//
// Inputs per frame: the real frame interval (rAF) and, when the browser has
// EXT_disjoint_timer_query_webgl2, the measured GPU time of the frame.
//   down: fast — a window (~0.5 s) with many late frames, or GPU time over budget;
//         with a GPU time we jump straight to the tier that fits.
//   up:   slow — only after a calm period, never during a transition; with a GPU
//         time only if the next tier fits with margin, otherwise a probe whose
//         failure doubles the wait for that tier (up to 30 s).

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
const LATE = 1.3; // a frame is late above budget x LATE
const LATE_SHARE = 0.25; // share of late frames that triggers a step down
const COOLDOWN = 0.75; // seconds to ignore after a change (target reallocation hitch)
const CALM = 3; // seconds without trouble before trying a better tier
const MAX_BACKOFF = 30;
const GPU_FIT = 0.85; // a tier fits when predicted GPU time <= budget x this
const GPU_UP = 0.65; // ... and we go up only with this much margin
/** Part of a frame's GPU time that does not shrink with resolution (present, text, timer slack), ms. */
const FIXED_MS = 1.5;

export class Quality {
  readonly tiers: QualityTier[];
  readonly auto: boolean;
  readonly budget: number; // ms
  tier = 0;
  /** Measure but never change the tier (a pinned tier, or auto: false). */
  pinned = false;
  frameMs: number;
  gpuMs: number | null = null;

  private winT = 0;
  private winFrames = 0;
  private winLate = 0;
  private winGpu = 0;
  private winGpuN = 0;
  private calm = 0;
  private cooldown = 0;
  /** Seconds of calm needed before probing each tier again. */
  private readonly wait: number[];
  /** Tier we went up to without proof (no GPU timer), and how long ago. */
  private probe: { tier: number; age: number } | null = null;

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

  info(): QualityInfo {
    return { tier: this.tier, scale: this.current.scale, detail: this.current.detail, frameMs: this.frameMs, gpuMs: this.gpuMs };
  }

  /** Pick the start tier from a frame time (ms) measured at render scale `at` on tier 0's detail. */
  pickInitial(ms: number, at: number): void {
    const t = this.tier;
    this.tier = 0;
    this.tier = this.fit(ms, at, GPU_FIT * 0.85);
    if (this.tier !== t) this.resetWindow();
  }

  /**
   * Upcoming load known in advance (a transition renders two scenes): `fullMs` is
   * the expected GPU time at scale 1, full detail. Steps down now if the current
   * tier would not fit, instead of waiting for late frames. Never steps up.
   */
  expect(fullMs: number): boolean {
    if (this.pinned || fullMs <= 0) return false;
    if (cost(fullMs, this.current) <= this.budget * GPU_FIT) return false;
    let t = this.tier;
    while (t < this.tiers.length - 1 && cost(fullMs, this.tiers[t]!) > this.budget * GPU_FIT) t++;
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
    this.winFrames++;
    if (ms > this.budget * LATE) this.winLate++;
    if (this.probe) this.probe.age += interval;
    if (this.winT < WINDOW) return false;

    const late = this.winLate / this.winFrames;
    const gpu = this.winGpuN ? this.winGpu / this.winGpuN : null;
    if (gpu !== null) this.gpuMs = gpu;
    const window = this.winT;
    this.resetWindow();
    if (this.pinned) return false;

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
      return this.set(next);
    }

    // With a GPU timer the GPU time decides; late frames with an idle GPU come from
    // elsewhere (CPU, a throttled or hidden page) and must not pin us to a bad tier.
    if (gpu === null ? late > 0.05 : overGpu) {
      this.calm = 0;
      return false;
    }
    this.calm += window;
    if (transitioning || this.tier === 0) return false;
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

  private set(tier: number): boolean {
    tier = Math.max(0, Math.min(this.tiers.length - 1, tier));
    if (tier === this.tier) return false;
    this.tier = tier;
    this.calm = 0;
    this.cooldown = COOLDOWN;
    this.resetWindow();
    return true;
  }

  private resetWindow(): void {
    this.winT = this.winFrames = this.winLate = this.winGpu = this.winGpuN = 0;
  }

  /** GPU time at tier `t`, from `ms` measured at scale `at` (cost ~ pixels; detail tiers ~ linear). */
  private predict(ms: number, at: number, t: number): number {
    const tier = this.tiers[t]!;
    const pixels = (tier.scale / at) ** 2;
    const fixed = Math.min(ms, FIXED_MS);
    return fixed + (ms - fixed) * pixels * (0.4 + 0.6 * tier.detail / this.current.detail);
  }

  /** Best tier whose predicted time fits budget x share. */
  private fit(ms: number, at: number, share: number): number {
    for (let t = 0; t < this.tiers.length; t++) if (this.predict(ms, at, t) <= this.budget * share) return t;
    return this.tiers.length - 1;
  }
}

/** GPU time of a tier for a frame that costs `fullMs` at scale 1, detail 1 (pixels ~ cost; detail ~ 60 %). */
function cost(fullMs: number, t: QualityTier): number {
  const fixed = Math.min(fullMs, FIXED_MS);
  return fixed + (fullMs - fixed) * t.scale * t.scale * (0.4 + 0.6 * t.detail);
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
