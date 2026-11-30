// Post chain: a scene's "film" stage. The scene renders scene-linear HDR into
// `chain.input` (half float) and `chain.render(out)` turns it into the
// display-referred frame every scene delivers:
//
//   bloom pyramid -> CA -> bloom + halation -> exposure, white balance
//   -> tonemap (agx / aces / soft / none) -> grade -> 3D LUT -> vignette -> grain -> fade
//
// Nothing is forced on a deck: a chain starts neutral (AgX only) and presets
// are the deck's own. `chain.params` is a plain object to animate per frame.
//
//   const post = ctx.post.chain('film', { bloom: { strength: 0.6 } });
//   update(s) { post.params.exposure = -1 + s.k(0, 0, 2); }
//   render(out) { pass.render(post.input); post.render(out); }
//
// `input` and the bloom pyramid are transient (gfx.ts: frame resources): write
// `input` in full each frame before blending into it. A scene that builds on
// last frame's input (feedback) asks for `{ persistent: true }`.
import { Vector2, Vector3, Vector4 } from 'three';
import { parseColor, type ColorLike, type Rgb } from '../core/color';
import type { Gfx, RenderTarget, TargetOptions } from './gfx';
import { identityLut, type Lut } from './lut';
import bloomDownFrag from './shaders/post/bloom-down.glsl';
import bloomUpFrag from './shaders/post/bloom-up.glsl';
import compositeFrag from './shaders/post/composite.glsl';

type Rgb3 = number | readonly [number, number, number];

export interface PostParams {
  /** Exposure in EV (stops); 0 = as rendered. */
  exposure: number;
  tonemap: 'agx' | 'aces' | 'soft' | 'none';
  bloom: {
    /** 0 = off. */
    strength: number;
    /** Scene-linear brightness where bloom starts, and the soft knee around it. */
    threshold: number;
    knee: number;
    /** 0..1: how far light spreads (weight of the wider levels). */
    radius: number;
  };
  /** Warm glow around highlights, strongest over dark areas (uses the bloom pyramid). */
  halation: { amount: number; color: ColorLike };
  /** Chromatic aberration at the frame corners, in fractions of the frame height. */
  ca: number;
  /** White balance, -1..1: temperature (warm +) and tint (magenta +). */
  white: { temperature: number; tint: number };
  /** Display-space grade. lift/gamma/gain take a number or [r, g, b]. */
  grade: { contrast: number; saturation: number; lift: Rgb3; gamma: Rgb3; gain: Rgb3 };
  lut: { lut: Lut | null; amount: number };
  /** amount 0..1; softness 0..1 (width of the falloff); roundness 0 = frame-shaped, 1 = circle. */
  vignette: { amount: number; softness: number; roundness: number };
  /** amount ~0.02..0.08; size in canvas pixels. */
  grain: { amount: number; size: number };
  fade: { amount: number; color: ColorLike };
}

/** Any subset of the params, nested objects merged key by key. */
export type PostPreset = { [K in keyof PostParams]?: PostParams[K] extends object ? Partial<PostParams[K]> : PostParams[K] };

export interface PostChain {
  /** Live params; change them every frame if you like. */
  readonly params: PostParams;
  /** Half-float target at the render size for the scene's linear HDR image (transient unless persistent). */
  readonly input: RenderTarget;
  /** Merge a preset (by name) or values into params. */
  set(p: string | PostPreset): void;
  /** Run the chain from `src` (default: input) into `out`. */
  render(out: RenderTarget, src?: RenderTarget): void;
  dispose(): void;
}

export interface ChainOptions {
  /** `input` keeps its content between frames (a target of the chain's own, parked with its scene). Default false. */
  persistent?: boolean;
}

export interface Post {
  /** New chain; its targets come from the deck's shared pool unless `persistent`. */
  chain(preset?: string | PostPreset, overrides?: PostPreset, options?: ChainOptions): PostChain;
  /** Named presets: 'neutral' plus the deck's own. */
  preset(name: string): PostPreset;
}

export interface PostOptions {
  /** Named looks for `ctx.post.chain('name')`. */
  presets?: Record<string, PostPreset>;
}

export interface PostSystem {
  /** Post whose chains allocate targets through `gfx` (a scene's scoped gfx); dispose() frees them all. */
  scoped(gfx: Gfx): Post & { dispose(): void };
  /** Deck time, for animated grain (keeps captures deterministic). */
  setTime(t: number): void;
  dispose(): void;
}

const LEVELS = 6;

export function defaultPostParams(): PostParams {
  return {
    exposure: 0,
    tonemap: 'agx',
    bloom: { strength: 0, threshold: 1, knee: 0.5, radius: 0.75 },
    halation: { amount: 0, color: '#ff5a2a' },
    ca: 0,
    white: { temperature: 0, tint: 0 },
    grade: { contrast: 1, saturation: 1, lift: 0, gamma: 1, gain: 1 },
    lut: { lut: null, amount: 1 },
    vignette: { amount: 0, softness: 0.6, roundness: 0.5 },
    grain: { amount: 0, size: 1.5 },
    fade: { amount: 0, color: '#000000' },
  };
}

function merge(into: PostParams, p: PostPreset): void {
  const dst = into as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined) continue;
    if (!(k in dst)) throw new Error(`unknown post param "${k}"`);
    const cur = dst[k];
    if (cur !== null && typeof cur === 'object' && typeof v === 'object' && v !== null && !Array.isArray(v)) {
      Object.assign(cur, v);
    } else dst[k] = v;
  }
}

const TONEMAP = { none: 0, agx: 1, aces: 2, soft: 3 } as const;

/** parseColor without a fresh array per frame for the usual case of an unchanged string. */
function colorCache(): (c: ColorLike) => Rgb {
  let key: ColorLike | null = null;
  let val: Rgb = [0, 0, 0];
  return (c) => {
    if (c !== key) {
      val = parseColor(c);
      key = c;
    }
    return val;
  };
}

function rgb3(v: Rgb3, out: Vector3): Vector3 {
  return typeof v === 'number' ? out.set(v, v, v) : out.set(v[0], v[1], v[2]);
}

export function createPost(gfx: Gfx, opts: PostOptions = {}): PostSystem {
  const presets = new Map<string, PostPreset>([['neutral', {}], ...Object.entries(opts.presets ?? {})]);
  const placeholder = identityLut();

  // Passes are shared by every chain; each render sets all their uniforms.
  const down = gfx.pass(bloomDownFrag, { tSrc: null, uFirst: 0, uThreshold: 1, uKnee: 0.5 }, { label: 'bloom.down' });
  const up = gfx.pass(bloomUpFrag, { tSrc: null, uWeight: 1 }, { blend: 'add', label: 'bloom.up' });
  const comp = gfx.pass(compositeFrag, {
    tSrc: null,
    tBloom: null,
    tLut: placeholder.texture,
    uCa: 0,
    uBloom: 0,
    uHalation: new Vector4(),
    uExposure: 1,
    uWhite: new Vector3(1, 1, 1),
    uTonemap: 1,
    uLift: new Vector3(),
    uGamma: new Vector3(1, 1, 1),
    uGain: new Vector3(1, 1, 1),
    uContrast: 1,
    uSaturation: 1,
    uLutAmount: 0,
    uLutSize: 2,
    uVignette: new Vector3(),
    uGrain: new Vector2(0, 1),
    uScale: 1,
    uFade: new Vector4(),
  }, { label: 'composite' });
  const cu = comp.uniforms;
  let time = 0;
  const halationColor = colorCache();
  const fadeColor = colorCache();

  const preset = (name: string): PostPreset => {
    const p = presets.get(name);
    if (!p) throw new Error(`unknown post preset "${name}" (known: ${[...presets.keys()].join(', ')})`);
    return p;
  };

  function bloom(levels: RenderTarget[], src: RenderTarget, p: PostParams): void {
    down.uniforms.uThreshold!.value = p.bloom.threshold;
    down.uniforms.uKnee!.value = p.bloom.knee;
    let from = src;
    for (let i = 0; i < levels.length; i++) {
      down.uniforms.tSrc!.value = from.texture;
      down.uniforms.uFirst!.value = i === 0 ? 1 : 0;
      down.render(levels[i]!);
      from = levels[i]!;
    }
    up.uniforms.uWeight!.value = Math.min(1, Math.max(0, p.bloom.radius));
    for (let i = levels.length - 1; i > 0; i--) {
      up.uniforms.tSrc!.value = levels[i]!.texture;
      up.render(levels[i - 1]!);
    }
  }

  function composite(src: RenderTarget, bloomTex: RenderTarget, out: RenderTarget, p: PostParams): void {
    cu.tSrc!.value = src.texture;
    cu.tBloom!.value = bloomTex.texture;
    cu.uCa!.value = p.ca;
    cu.uBloom!.value = p.bloom.strength;
    const h = halationColor(p.halation.color);
    (cu.uHalation!.value as Vector4).set(h[0], h[1], h[2], p.halation.amount);
    cu.uExposure!.value = 2 ** p.exposure;
    // Small-range white balance: temperature trades red against blue, tint green against magenta.
    const t = p.white.temperature * 0.25;
    const g = p.white.tint * 0.2;
    const w = cu.uWhite!.value as Vector3;
    w.set(1 + t + g * 0.5, 1 - g, 1 - t + g * 0.5);
    w.multiplyScalar(1 / (0.2126 * w.x + 0.7152 * w.y + 0.0722 * w.z));
    cu.uTonemap!.value = TONEMAP[p.tonemap];
    rgb3(p.grade.lift, cu.uLift!.value as Vector3);
    rgb3(p.grade.gamma, cu.uGamma!.value as Vector3);
    rgb3(p.grade.gain, cu.uGain!.value as Vector3);
    cu.uContrast!.value = p.grade.contrast;
    cu.uSaturation!.value = p.grade.saturation;
    const lut = p.lut.lut;
    cu.tLut!.value = (lut ?? placeholder).texture;
    cu.uLutSize!.value = (lut ?? placeholder).size;
    cu.uLutAmount!.value = lut ? p.lut.amount : 0;
    (cu.uVignette!.value as Vector3).set(p.vignette.amount, p.vignette.softness, p.vignette.roundness);
    (cu.uGrain!.value as Vector2).set(p.grain.amount, p.grain.size);
    cu.uScale!.value = gfx.scale;
    const f = fadeColor(p.fade.color);
    (cu.uFade!.value as Vector4).set(f[0], f[1], f[2], p.fade.amount);
    cu.uTime!.value = time;
    comp.render(out);
  }

  return {
    scoped(owner: Gfx) {
      const live = new Set<PostChain>();
      return {
        preset,
        dispose() {
          for (const c of [...live]) c.dispose();
        },
        chain(base, overrides, options = {}) {
          const params = defaultPostParams();
          if (base !== undefined) merge(params, typeof base === 'string' ? preset(base) : base);
          if (overrides) merge(params, overrides);
          const inputOpts: TargetOptions = { type: 'half' };
          const own = options.persistent ? owner.target(inputOpts) : null;
          const lease = own ? null : owner.transient(inputOpts);
          // The pyramid is rebuilt from the input every frame: always transient.
          const levels = Array.from({ length: LEVELS }, (_, i) => owner.transient({ type: 'half', scale: 0.5 ** (i + 1) }));
          const pyramid: RenderTarget[] = [];
          const chain: PostChain = {
            params,
            get input() {
              return own ?? lease!.target;
            },
            set(p) {
              merge(params, typeof p === 'string' ? preset(p) : p);
            },
            render(out, src = chain.input) {
              gfx.profiler.push('post');
              const useBloom = params.bloom.strength > 0 || params.halation.amount > 0;
              // Without bloom only the first level is touched: composite samples it (weight 0), so clear it.
              for (let i = 0; i < (useBloom ? LEVELS : 1); i++) pyramid[i] = levels[i]!.target;
              if (useBloom) bloom(pyramid, src, params);
              else gfx.clear(pyramid[0]!);
              composite(src, pyramid[0]!, out, params);
              gfx.profiler.pop();
            },
            dispose() {
              if (!live.delete(chain)) return;
              if (own) owner.free(own);
              lease?.dispose();
              for (const l of levels) l.dispose();
            },
          };
          live.add(chain);
          return chain;
        },
      };
    },
    setTime(t) {
      time = t;
    },
    dispose() {
      down.dispose();
      up.dispose();
      comp.dispose();
      placeholder.dispose();
    },
  };
}

