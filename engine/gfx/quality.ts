// Quality: profiles of separate knobs, a ladder of single steps, and a
// controller with hysteresis that walks it.
//
// A profile (QualityProfile) sets every knob: render scale, `s.quality`
// (detail), particles, LOD bias, shadows, post caps, raymarch steps, a memory
// ceiling. Presets: ultra (nothing capped), high, mid, low. In automatic mode
// the deck walks a ladder built from the best profile (default ultra) by a
// degradation order (QualityStep[], configurable per deck): each tier lowers one
// knob. The default order spends what shows least first (volume steps, AO, DOF
// taps, raymarch, motion blur), then particles, LOD and shadows, and resolution
// only after that. A manual profile (`?quality=mid`, createDeck({ quality: {
// profile } }), the HUD) pins it: no adaptation.
//
// Decisions are per scene. Engine parts and scenes report the knobs they read
// (gfx.use; post stages, world volumes, shadows, LOD, `s.profile.*`, `s.quality`),
// and the controller skips steps whose knob nothing on screen uses: they would
// cost a step and change nothing. Each scene still gets the best tier its own
// cost fits (`enter`), a transition the tier the two scenes fit together
// (`expect`); a scene may set a floor (SceneDef.quality.tier).
//
// Inputs per frame: the real frame interval (rAF) and, when the browser has
// EXT_disjoint_timer_query_webgl2, the measured GPU time of the frame.
//   down: fast — a window (~0.5 s) with many late frames, or GPU time over budget;
//         with a GPU time we jump straight to the tier that fits.
//   up:   slow — only after a calm period (3 s; 1 s when the GPU time shows a wide
//         margin), never during a transition; with a GPU time straight to the best
//         tier that fits with margin (several steps at once: back to full quality
//         within a few seconds of the load going away), otherwise one step as a
//         probe whose failure doubles the wait for that step (up to 30 s):
//         hysteresis per knob step.
//
// Frame-rate caps (a 30 Hz projector, a browser power saver, a throttled page)
// make every frame "late" although the GPU is idle. With a GPU timer the GPU
// time decides. Without one, every step down taken on late frames is checked:
// vsync hides small gains (21 ms and 29 ms both show as 33 ms at 60 Hz), so a
// step without gain is followed by up to VERIFY_STEPS more; if none of them makes
// frames faster, all are undone and the observed interval becomes the cap
// (late = slower than the cap) until frames get faster again.

export type ShadowCap = 'off' | 'static' | 'csm';
/** 0 = off, 1 = reduced (fewer samples, lower resolution), 2 = as the scene set it. */
export type PostLevel = 0 | 1 | 2;

/** Caps on the post chain's stages (engine/gfx/post.ts) and world volumes. */
export interface PostCaps {
  /** Bloom pyramid levels used (at most 6). */
  bloomLevels: number;
  dof: PostLevel;
  /** Camera motion blur. */
  mb: PostLevel;
  ao: PostLevel;
  /** world.volume(): steps halved at 1, not drawn at 0. */
  volume: PostLevel;
  taa: boolean;
}

export interface QualityProfile {
  /** Name shown in the HUD and quality info ('ultra', 'high', …; a ladder tier keeps its base's name). */
  name: string;
  /** Render scale (fraction of the canvas resolution). */
  scale: number;
  /** Detail hint for scenes, `s.quality`. */
  detail: number;
  /** Share of particles a scene should draw, 0..1 (`s.profile.particles`). */
  particles: number;
  /** LOD bias of instance sets: each unit halves the projected size the LOD choice sees. */
  lodBias: number;
  /** Most a world's shadows may be: cascades, a static map, or none. */
  shadows: ShadowCap;
  /** Largest shadow map size (texels per cascade). */
  shadowSize: number;
  post: PostCaps;
  /** Multiplier for raymarch steps (`s.profile.raymarch`). */
  raymarch: number;
  /** GPU memory ceiling in MB (0 = none): over it, neighbours are parked, then the scale drops. */
  memory: number;
}

/** A partial profile; post caps merge one level deep. */
export type ProfilePatch = Partial<Omit<QualityProfile, 'post'>> & { post?: Partial<PostCaps> };

export type ProfileName = 'ultra' | 'high' | 'mid' | 'low';

export type Knob = 'scale' | 'detail' | 'particles' | 'lodBias' | 'shadows' | 'shadowSize' | 'raymarch' | 'memory' | 'bloomLevels' | 'dof' | 'mb' | 'ao' | 'volume' | 'taa';

/** One rung of the degradation order: a knob and the value it is capped to. */
export type QualityStep = readonly [Knob, number | ShadowCap | boolean];

const ULTRA: QualityProfile = {
  name: 'ultra',
  scale: 1,
  detail: 1,
  particles: 1,
  lodBias: 0,
  shadows: 'csm',
  shadowSize: 8192,
  post: { bloomLevels: 6, dof: 2, mb: 2, ao: 2, volume: 2, taa: true },
  raymarch: 1,
  memory: 0,
};

export const PROFILES: Readonly<Record<ProfileName, QualityProfile>> = {
  ultra: ULTRA,
  high: { ...ULTRA, name: 'high', shadowSize: 2048, post: { ...ULTRA.post, dof: 1, volume: 1 }, raymarch: 0.85, memory: 2048 },
  mid: {
    name: 'mid',
    scale: 0.8,
    detail: 0.75,
    particles: 0.6,
    lodBias: 1,
    shadows: 'static',
    shadowSize: 1024,
    post: { bloomLevels: 4, dof: 1, mb: 1, ao: 1, volume: 1, taa: true },
    raymarch: 0.7,
    memory: 1024,
  },
  low: {
    name: 'low',
    scale: 0.6,
    detail: 0.5,
    particles: 0.35,
    lodBias: 2,
    shadows: 'static',
    shadowSize: 1024,
    post: { bloomLevels: 3, dof: 0, mb: 0, ao: 0, volume: 0, taa: true },
    raymarch: 0.5,
    memory: 512,
  },
};

/**
 * Default degradation order: effects that show least first, resolution late,
 * `s.quality` last (as before stage 17).
 */
export const DEFAULT_ORDER: readonly QualityStep[] = [
  ['volume', 1],
  ['ao', 1],
  ['dof', 1],
  ['raymarch', 0.8],
  ['mb', 1],
  ['particles', 0.75],
  ['lodBias', 1],
  ['shadowSize', 2048],
  ['scale', 0.85],
  ['volume', 0],
  ['ao', 0],
  ['raymarch', 0.65],
  ['shadows', 'static'],
  ['particles', 0.5],
  ['lodBias', 2],
  ['scale', 0.72],
  ['dof', 0],
  ['mb', 0],
  ['bloomLevels', 4],
  ['scale', 0.6],
  ['scale', 0.5],
  ['detail', 0.75],
  ['detail', 0.5],
];

/** Legacy ladder entry (stage 11): scale and detail only. */
export interface QualityTier {
  scale: number;
  detail: number;
}

export interface QualityOptions {
  /** Adapt at runtime (default true). false = stay on the initial tier. */
  auto?: boolean;
  /** Frame rate to hold (default 60). */
  fps?: number;
  /**
   * A fixed profile (a preset name or a full/partial profile over ultra): pins
   * it, no adaptation. `?quality=<name>` in the URL does the same and wins.
   */
  profile?: ProfileName | ProfilePatch;
  /** Best profile of the automatic ladder (default 'ultra'). */
  top?: ProfileName | ProfilePatch;
  /** Degradation order of the automatic ladder (default DEFAULT_ORDER). */
  order?: readonly QualityStep[];
  /** Legacy: tiers of scale and detail from best to worst, instead of `order`. */
  tiers?: QualityTier[];
  /** GPU memory ceiling in MB for the automatic ladder (default: the top profile's; 0 = none). */
  memory?: number;
  /** Start tier index, or 'measure' to pick it from the warm-up timing (default). */
  initial?: number | 'measure';
}

export interface QualityInfo {
  tier: number;
  /** Profile in use: a pinned one, or the ladder tier. */
  profile: QualityProfile;
  /** The knob the current tier lowered (null at tier 0 or with a pinned profile). */
  knob: Knob | null;
  /** A profile is pinned (manual choice). */
  manual: boolean;
  scale: number;
  detail: number;
  /** Smoothed frame interval and GPU time in ms (gpu: null without a timer). */
  frameMs: number;
  gpuMs: number | null;
  /** Detected frame-rate cap in ms (0 = none). */
  capMs: number;
  /** Best tier allowed for what is on screen (a scene's floor, the memory floor; 0 = none). */
  floor: number;
}

/** A profile from a name or a patch over `base` (default ultra). */
export function profileOf(p: ProfileName | ProfilePatch, base: QualityProfile = ULTRA): QualityProfile {
  if (typeof p === 'string') {
    const named = PROFILES[p];
    if (!named) throw new Error(`quality: unknown profile "${p}" (ultra, high, mid, low)`);
    return named;
  }
  return { ...base, ...p, name: p.name ?? base.name, post: { ...base.post, ...p.post } };
}

const SHADOW_RANK: Record<ShadowCap, number> = { off: 0, static: 1, csm: 2 };
const POST_KNOBS = new Set<Knob>(['bloomLevels', 'dof', 'mb', 'ao', 'volume', 'taa']);

/** The value of a knob in a profile. */
export function knobValue(p: QualityProfile, k: Knob): number | ShadowCap | boolean {
  return POST_KNOBS.has(k) ? p.post[k as keyof PostCaps] : p[k as Exclude<Knob, keyof PostCaps>];
}

/** `p` with knob `k` capped to `v` (never raised); null when that changes nothing. */
export function capKnob(p: QualityProfile, k: Knob, v: number | ShadowCap | boolean): QualityProfile | null {
  const cur = knobValue(p, k);
  let next: number | ShadowCap | boolean;
  if (k === 'shadows') next = SHADOW_RANK[v as ShadowCap] < SHADOW_RANK[cur as ShadowCap] ? v : cur;
  else if (k === 'taa') next = (cur as boolean) && (v as boolean);
  else if (k === 'lodBias') next = Math.max(cur as number, v as number);
  else if (k === 'memory') next = (cur as number) === 0 ? v : Math.min(cur as number, v as number);
  else next = Math.min(cur as number, v as number);
  if (next === cur) return null;
  if (POST_KNOBS.has(k)) return { ...p, post: { ...p.post, [k]: next } };
  return { ...p, [k]: next };
}

/** Ladder from `top` down `order`; steps that change nothing are left out. knobs[0] is 'scale'. */
export function buildLadder(top: QualityProfile, order: readonly QualityStep[]): { tiers: QualityProfile[]; knobs: Knob[] } {
  const tiers = [top];
  const knobs: Knob[] = ['scale'];
  for (const [k, v] of order) {
    const next = capKnob(tiers[tiers.length - 1]!, k, v);
    if (!next) continue;
    tiers.push(next);
    knobs.push(k);
  }
  return { tiers, knobs };
}

/**
 * Relative GPU cost of a profile against ultra, counting only the knobs in use
 * (rough weights: the measured GPU time corrects every step anyway).
 */
export function profileCost(p: QualityProfile, used: (k: Knob) => boolean): number {
  let f = p.scale * p.scale;
  if (used('detail')) f *= detailCost(p.detail);
  if (used('raymarch')) f *= 0.35 + 0.65 * p.raymarch;
  if (used('particles')) f *= 0.75 + 0.25 * p.particles;
  if (used('lodBias')) f *= 1 / (1 + 0.15 * p.lodBias);
  if (used('shadows')) f *= p.shadows === 'csm' ? 1 : p.shadows === 'static' ? 0.95 : 0.9;
  if (used('shadowSize')) f *= 0.97 ** Math.max(0, Math.log2(4096 / Math.max(256, p.shadowSize)));
  const q = p.post;
  if (used('volume')) f *= [0.88, 0.93, 1][q.volume];
  if (used('ao')) f *= [0.92, 0.95, 1][q.ao];
  if (used('dof')) f *= [0.93, 0.96, 1][q.dof];
  if (used('mb')) f *= [0.95, 0.97, 1][q.mb];
  if (used('bloomLevels')) f *= 0.99 ** Math.max(0, 6 - q.bloomLevels);
  if (used('taa')) f *= q.taa ? 1 : 0.99;
  return f;
}

const WINDOW = 0.5; // seconds per decision window
const LATE = 1.2; // a frame is late above budget x LATE (vsync quantises intervals; this is jitter room)
const LATE_SHARE = 0.25; // share of late frames that triggers a step down
const COOLDOWN = 0.75; // seconds to ignore after a change (target reallocation hitch)
const CALM = 3; // seconds without trouble before trying a better tier
const QUICK = 1; // ... when the GPU timer shows a wide margin (GPU time under budget x ROOM)
const ROOM = 0.45;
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
  /** The ladder, best first; tier i differs from tier i-1 in knobs[i]. */
  readonly tiers: QualityProfile[];
  readonly knobs: Knob[];
  readonly auto: boolean;
  readonly budget: number; // ms
  tier = 0;
  /** Measure but never change the tier (a pinned tier or profile, or auto: false). */
  pinned = false;
  /** A pinned profile (manual choice): replaces the ladder tier. */
  manual: QualityProfile | null = null;
  frameMs: number;
  gpuMs: number | null = null;
  /** Detected frame-rate cap, ms (0 = none). */
  capMs = 0;
  /** Best tier allowed for what is on screen (scene floors); runtime steps up stop here. */
  floor = 0;
  /** Best tier the memory budget allows (deck.ts raises it when parking alone is not enough). */
  memFloor = 0;
  /** Whether anything on screen uses a knob (the deck answers from gfx.use marks). */
  used: (k: Knob) => boolean = () => true;

  private winT = 0;
  private winLate = 0;
  private winGpu = 0;
  private winGpuN = 0;
  private readonly winIv = new Float64Array(MAX_WINDOW_FRAMES);
  private readonly sortBuf = new Float64Array(MAX_WINDOW_FRAMES);
  private winN = 0;
  private calm = 0;
  private cooldown = 0;
  /** Seconds of calm needed before going up to each tier again (hysteresis per step). */
  private readonly wait: number[];
  /** Tier we went up to without proof (no GPU timer), and how long ago. */
  private probe: { tier: number; age: number } | null = null;
  /** A step down on late frames (no GPU time) waiting to be proven useful. */
  private verify: { from: number; median: number; steps: number } | null = null;

  constructor(opts: QualityOptions = {}) {
    const top = profileOf(opts.top ?? 'ultra');
    const memory = opts.memory ?? top.memory;
    const base = memory === top.memory ? top : { ...top, memory };
    if (opts.tiers?.length) {
      this.tiers = opts.tiers.map((t) => ({ ...base, scale: t.scale, detail: t.detail }));
      this.knobs = this.tiers.map((t, i) => (i === 0 || t.scale !== this.tiers[i - 1]!.scale ? 'scale' : 'detail'));
    } else {
      const l = buildLadder(base, opts.order ?? DEFAULT_ORDER);
      this.tiers = l.tiers;
      this.knobs = l.knobs;
    }
    this.auto = opts.auto ?? true;
    this.budget = 1000 / (opts.fps ?? 60);
    this.frameMs = this.budget;
    this.wait = this.tiers.map(() => CALM);
    this.pinned = !this.auto;
    if (typeof opts.initial === 'number') this.tier = this.clamp(opts.initial);
  }

  get current(): QualityProfile {
    return this.manual ?? this.tiers[this.tier]!;
  }

  /** True right after a tier change, while timings still mix the old and new tier. */
  get settling(): boolean {
    return this.cooldown > 0;
  }

  info(): QualityInfo {
    const c = this.current;
    return {
      tier: this.tier,
      profile: c,
      knob: this.manual || this.tier === 0 ? null : this.knobs[this.tier]!,
      manual: this.manual !== null,
      scale: c.scale,
      detail: c.detail,
      frameMs: this.frameMs,
      gpuMs: this.gpuMs,
      capMs: this.capMs,
      floor: this.bottom(),
    };
  }

  /**
   * Tier for a load that costs `fullMs` at ultra: the best one that fits the
   * budget, never better than `floor`. `fullMs` 0 = unknown: null.
   */
  plan(fullMs: number, floor = 0): number | null {
    if (fullMs <= 0) return null;
    let t = 0;
    while (cost(fullMs, this.tiers[t]!, this.used) > this.budget * GPU_FIT) {
      const d = this.down(t);
      if (d === t) break;
      t = d;
    }
    return Math.max(t, this.clamp(floor), this.memFloor);
  }

  /**
   * One scene is on screen alone now (start, end of a transition, a jump): go to
   * its tier straight away, up or down. `fullMs` is its cost at ultra (0 =
   * unknown: only the floor is applied). `atLeast`: a tier the scene was seen to
   * need when on screen before (frames, no GPU timer): start no better than it;
   * unlike the floor, runtime steps up from it. Returns true when the tier changed.
   */
  enter(fullMs: number, floor = 0, atLeast = 0): boolean {
    this.floor = this.clamp(floor);
    if (this.pinned) return false;
    const t = Math.max(this.plan(fullMs, this.floor) ?? Math.max(this.tier, this.bottom()), this.clamp(atLeast));
    this.probe = null;
    this.verify = null;
    return this.set(t);
  }

  /**
   * Upcoming load known in advance (a transition renders two scenes): `fullMs` is
   * the expected GPU time at ultra; `floor` the stricter floor of the two. Steps
   * down now if the current tier would not fit, instead of waiting for late
   * frames. Never steps up.
   */
  expect(fullMs: number, floor = this.floor): boolean {
    this.floor = this.clamp(floor);
    if (this.pinned) return false;
    const t = Math.max(this.tier, this.plan(fullMs, this.floor) ?? this.bottom());
    return this.set(t);
  }

  /** Raise or lower the memory floor (a tier index); moves down at once when needed. */
  memory(floor: number): boolean {
    this.memFloor = this.clamp(floor);
    if (this.pinned || this.tier >= this.memFloor) return false;
    return this.set(this.memFloor);
  }

  /** Ultra equivalent of `ms` measured at the current profile. */
  normalise(ms: number): number {
    const fixed = Math.min(ms, FIXED_MS);
    return fixed + (ms - fixed) / profileCost(this.current, this.used);
  }

  /** Pin a tier (tests, dev tools); null resumes automatic choice (unless auto is off). */
  pin(tier: number | null): void {
    this.manual = null;
    this.pinned = tier !== null || !this.auto;
    if (tier !== null) this.set(tier);
  }

  /** Pin a profile (manual choice); null returns to the ladder. True when the profile in use changed. */
  pinProfile(p: QualityProfile | null): boolean {
    const was = this.current;
    this.manual = p;
    this.pinned = p !== null || !this.auto;
    if (p) {
      this.cooldown = COOLDOWN;
      this.resetWindow();
    }
    return this.current !== was;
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
        const further = this.down(this.tier);
        if (v.steps < VERIFY_STEPS && further !== this.tier) {
          // Maybe the gain is still below one vsync interval: go one further.
          this.set(further);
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
    const lower = this.down(this.tier);
    if (((late >= LATE_SHARE && !cpuBound) || overGpu) && lower !== this.tier) {
      let next = lower;
      if (gpu !== null && overGpu) next = Math.max(next, this.fit(gpu, GPU_FIT));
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
    if (transitioning) return false;
    const up = this.up(this.tier);
    // a measured wide margin shortens the wait, except for a step whose probe failed (wait doubled)
    const roomy = gpu !== null && gpu < this.budget * ROOM;
    const need = (t: number) => (roomy && this.wait[t]! <= CALM ? QUICK : this.wait[t]!);
    if (up === this.tier || this.calm < need(up)) return false;
    if (gpu !== null) {
      if (this.predict(gpu, up) > this.budget * GPU_UP) return false;
      // as far up as fits with margin, each step's own wait permitting
      let best = up;
      for (let t = this.up(up); t < best; t = this.up(t)) {
        if (this.calm < need(t) || this.predict(gpu, t) > this.budget * GPU_UP) break;
        best = t;
      }
      this.probe = null;
      return this.set(best);
    }
    this.probe = { tier: up, age: 0 };
    return this.set(up);
  }

  /** Lowest tier index allowed (the scene's floor or the memory floor). */
  private bottom(): number {
    return Math.max(this.floor, this.memFloor);
  }

  /** Next tier down whose step lowers a knob in use (t itself when there is none). */
  down(t: number): number {
    for (let u = t + 1; u < this.tiers.length; u++) if (this.used(this.knobs[u]!)) return u;
    return t;
  }

  /**
   * Next tier up that gives back a knob in use, past tiers that only differ in
   * unused ones (t itself when none, or the floor stops it).
   */
  up(t: number): number {
    const floor = this.bottom();
    let u = t;
    while (u > floor) {
      u--;
      if (this.used(this.knobs[u + 1]!)) break;
    }
    if (u === t || !this.used(this.knobs[u + 1]!)) return t;
    while (u > floor && !this.used(this.knobs[u]!)) u--;
    return u;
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

  /** GPU time at tier `t`, from `ms` measured at the current profile. */
  private predict(ms: number, t: number): number {
    const fixed = Math.min(ms, FIXED_MS);
    return fixed + ((ms - fixed) * profileCost(this.tiers[t]!, this.used)) / profileCost(this.current, this.used);
  }

  /** Best tier whose predicted time fits budget x share. */
  private fit(ms: number, share: number): number {
    for (let t = 0; t < this.tiers.length; t++) if (this.predict(ms, t) <= this.budget * share) return Math.max(t, this.bottom());
    return this.tiers.length - 1;
  }
}

/** GPU time of a profile for a frame that costs `fullMs` at ultra. */
function cost(fullMs: number, p: QualityProfile, used: (k: Knob) => boolean): number {
  const fixed = Math.min(fullMs, FIXED_MS);
  return fixed + (fullMs - fixed) * profileCost(p, used);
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
