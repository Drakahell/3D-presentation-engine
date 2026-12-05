// Post chain: a scene's "film" stage. The scene renders scene-linear HDR into
// `chain.input` (half float) and `chain.render(out)` turns it into the
// display-referred frame every scene delivers:
//
//   [world stages] -> bloom pyramid -> CA -> bloom + halation -> exposure, white balance
//   -> tonemap (agx / aces / soft / none) -> grade -> 3D LUT -> vignette -> grain -> fade
//
// World stages (a chain made with `{ world }`; they read its depth and camera):
//   ambient occlusion (GTAO, half resolution) -> depth of field -> TAA (the world
//   draws jittered; engine/gfx/temporal.ts) -> camera motion blur.
// Each is off at its zero value and costs nothing then.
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
import { Matrix4, Vector2, Vector3, Vector4, type Texture } from 'three';
import { parseColor, type ColorLike, type Rgb } from '../core/color';
import type { Gfx, RenderTarget, TargetOptions, Transient } from './gfx';
import { identityLut, type Lut } from './lut';
import bloomDownFrag from './shaders/post/bloom-down.glsl';
import bloomUpFrag from './shaders/post/bloom-up.glsl';
import compositeFrag from './shaders/post/composite.glsl';
import dofCocFrag from './shaders/post/dof-coc.glsl';
import dofGatherFrag from './shaders/post/dof-gather.glsl';
import dofMergeFrag from './shaders/post/dof-merge.glsl';
import gtaoApplyFrag from './shaders/post/gtao-apply.glsl';
import gtaoBlurFrag from './shaders/post/gtao-blur.glsl';
import gtaoFrag from './shaders/post/gtao.glsl';
import mbFrag from './shaders/post/mb.glsl';
import { createHistory, type History } from './temporal';
import { worldView, type World } from './world';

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
  /**
   * Temporal antialiasing of the world (needs `world`): the world draws with a
   * sub-pixel jitter and the chain resolves it against a reprojected history.
   * Smooths what MSAA cannot: shader noise, specular, thin lines, sub-pixel
   * points. clamp: history clip in standard deviations (lower = less ghosting,
   * more flicker; a clipped history smooths away highlights thinner than a
   * pixel); 0 = no clip, a linear running mean that keeps them, for held shots
   * where nothing moves on its own (moving objects ghost); frames: live history
   * length in samples per pixel (default 10; temporal passes default to 8);
   * still: in held shots, where the camera did not move, a clip this many times
   * wider and a linear blend (1 = off; ~6 keeps sub-pixel highlights of static
   * scenery, but what changes on its own under a still camera ghosts more).
   */
  taa: { on: boolean; clamp: number; frames: number; still: number };
  /** Ambient occlusion from the world's depth (needs `world`). strength 0..1 (0 = off); radius in world units. */
  ao: { strength: number; radius: number };
  /**
   * Depth of field (needs `world`). aperture: blur of infinity, fraction of the
   * frame height (0 = off); focus: distance in world units (null = the camera's
   * look target from shots / rig); maxBlur caps the blur (fraction of the
   * height); samples 8..48.
   */
  dof: { aperture: number; focus: number | null; maxBlur: number; samples: number };
  /**
   * Camera motion blur (needs `world`). shutter: exposure in 60 Hz frames
   * (0.5 = a 180° shutter; 0 = off) of the camera's motion over the last logic
   * step, so it does not depend on the display's frame rate; maxLength caps the
   * streak (fraction of the height); samples 4..32.
   */
  motionBlur: { shutter: number; samples: number; maxLength: number };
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
  /**
   * The world whose image `input` holds: enables the world stages (taa, ao, dof,
   * motionBlur), which read its depth and camera. Draw it in the same frame, before `render`.
   */
  world?: World;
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

/** The linear image the last chain of a scope rendered (the scene's automatic 'hdr' handoff). */
export interface PostLast {
  texture: Texture;
  exposure: number;
  depth?: Texture;
  near?: number;
  far?: number;
}

export interface PostSystem {
  /**
   * Post whose chains allocate targets through `gfx` (a scene's scoped gfx); dispose() frees them all.
   * `last()`: what the scope's last chain rendered in this frame, before bloom and tone mapping (null: none this frame).
   */
  scoped(gfx: Gfx): Post & { dispose(): void; last(): PostLast | null };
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
    taa: { on: false, clamp: 1.25, frames: 10, still: 1 },
    ao: { strength: 0, radius: 0.5 },
    dof: { aperture: 0, focus: null, maxBlur: 0.02, samples: 24 },
    motionBlur: { shutter: 0, samples: 12, maxLength: 0.06 },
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
  // world stages: shared programs, uniforms set per render
  const gtao = gfx.pass(gtaoFrag, { tDepth: null, uInvProj: new Matrix4(), uProjScale: 1, uRadius: 0.5, uFrame: 0 }, { label: 'ao' });
  const gtaoBlur = gfx.pass(gtaoBlurFrag, { tAo: null }, { label: 'ao.blur' });
  const gtaoApply = gfx.pass(gtaoApplyFrag, { tSrc: null, tAo: null, tDepth: null, uInvProj: new Matrix4(), uStrength: 1 }, { label: 'ao.apply' });
  const dofCoc = gfx.pass(dofCocFrag, { tSrc: null, tDepth: null, uInvProj: new Matrix4(), uFocus: 10, uAperture: 0, uMaxCoc: 1 }, { label: 'dof.coc' });
  const dofGather = gfx.pass(dofGatherFrag, { tCoc: null, uMaxCoc: 1, uSamples: 24, uFrame: 0 }, { label: 'dof.gather' });
  const dofMerge = gfx.pass(dofMergeFrag, { tSrc: null, tBlur: null }, { label: 'dof.merge' });
  const mb = gfx.pass(mbFrag, { tSrc: null, tDepth: null, uShutter: new Matrix4(), uSamples: 12, uMaxLen: 0.06, uFrame: 0 }, { label: 'mb' });
  const shutter = new Matrix4();
  const jit = { cell: new Vector2(), h: new Vector2() };
  const taaJit = new Vector2();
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

  /** AO -> DOF -> TAA -> motion blur for one chain; render() returns where the image ends up. */
  function worldStages(owner: Gfx, world: World, p: PostParams) {
    const wv = worldView(world);
    // quality caps (gfx.profile.post): 0 = off, 1 = reduced, 2 = as set; each stage in use marks its knob
    const caps = () => owner.profile.post;
    const unlink = wv.link(() => p.taa.on && caps().taa);
    let history: History | null = null;
    const work = [owner.transient({ type: 'half', label: 'post work' }), owner.transient({ type: 'half', label: 'post work' })];
    const half = (label: string): Transient => owner.transient({ type: 'half', scale: 0.5, label });
    const aoRaw = half('post ao');
    const aoBlur = half('post ao blur');
    // AO at level 1: quarter resolution
    const quarter = (label: string): Transient => owner.transient({ type: 'half', scale: 0.25, label });
    const aoRawQ = quarter('post ao');
    const aoBlurQ = quarter('post ao blur');
    const coc = owner.transient({ type: 'half', scale: 0.5, mips: true, label: 'post dof coc' }); // the gather reads coarser levels
    const blur = half('post blur');
    /** A work target other than `busy`. */
    const next = (busy: RenderTarget) => (work[0]!.target === busy ? work[1]! : work[0]!).target;
    return {
      render(src: RenderTarget): RenderTarget {
        const clock = gfx.temporal;
        const depth = wv.depth;
        // the world was not drawn this frame: its depth target holds another scene's pixels
        if (!depth || wv.frame !== clock.frame) return src;
        let cur = src;
        const H = src.height;
        // noise of AO and DOF moves every frame only when TAA averages it; still otherwise (no flicker)
        const cap = caps();
        const taa = p.taa.on && cap.taa;
        const seed = taa ? clock.index : 0;
        if (p.ao.strength > 0) owner.use('ao');
        if (p.dof.aperture > 0) owner.use('dof');
        if (p.taa.on) owner.use('taa');
        if (p.motionBlur.shutter > 0) owner.use('mb');
        if (p.ao.strength > 0 && cap.ao > 0) {
          const full = cap.ao === 2;
          const raw = (full ? aoRaw : aoRawQ).target;
          const smooth = (full ? aoBlur : aoBlurQ).target;
          const g = gtao.uniforms;
          g.tDepth!.value = depth;
          (g.uInvProj!.value as Matrix4).copy(wv.invProj);
          g.uProjScale!.value = wv.proj.elements[5]! * 0.5 * raw.height;
          g.uRadius!.value = p.ao.radius;
          g.uFrame!.value = seed;
          gtao.render(raw);
          gtaoBlur.uniforms.tAo!.value = raw.texture;
          gtaoBlur.render(smooth);
          const a = gtaoApply.uniforms;
          a.tSrc!.value = cur.texture;
          a.tAo!.value = smooth.texture;
          a.tDepth!.value = depth;
          (a.uInvProj!.value as Matrix4).copy(wv.invProj);
          a.uStrength!.value = Math.min(1, p.ao.strength);
          const dst = next(cur);
          gtaoApply.render(dst);
          cur = dst;
        }
        if (p.dof.aperture > 0 && cap.dof > 0) {
          const halfH = H * 0.5;
          const maxCoc = Math.max(0.5, p.dof.maxBlur * halfH);
          const c = dofCoc.uniforms;
          c.tSrc!.value = cur.texture;
          c.tDepth!.value = depth;
          (c.uInvProj!.value as Matrix4).copy(wv.invProj);
          c.uFocus!.value = p.dof.focus ?? wv.lookDist ?? 10;
          c.uAperture!.value = p.dof.aperture * halfH;
          c.uMaxCoc!.value = maxCoc;
          dofCoc.render(coc.target);
          const gu = dofGather.uniforms;
          gu.tCoc!.value = coc.target.texture;
          gu.uMaxCoc!.value = maxCoc;
          gu.uSamples!.value = Math.max(4, Math.min(48, Math.round(cap.dof === 2 ? p.dof.samples : Math.max(8, p.dof.samples / 2))));
          gu.uFrame!.value = seed;
          dofGather.render(blur.target);
          const m = dofMerge.uniforms;
          m.tSrc!.value = cur.texture;
          m.tBlur!.value = blur.target.texture;
          const dst = next(cur);
          dofMerge.render(dst);
          cur = dst;
        }
        // TAA after AO and DOF: their per-frame noise (slice angles, spiral rotation) averages out in
        // the history; motion blur after it, with a fixed pattern (a moving one would flicker)
        if (taa) {
          history ??= createHistory(gfx, owner, 'taa');
          clock.jitter(1, jit);
          taaJit.set(0.5 + jit.h.x, 0.5 + jit.h.y);
          cur = history.resolve({ samples: cur.texture, n: 1, jit: taaJit, depth, reproj: wv.reproj, clamp: p.taa.clamp, frames: p.taa.frames, still: p.taa.still });
        }
        if (p.motionBlur.shutter > 0 && cap.mb > 0 && wv.motion(p.motionBlur.shutter / 60, shutter)) {
          const u = mb.uniforms;
          u.tSrc!.value = cur.texture;
          u.tDepth!.value = depth;
          (u.uShutter!.value as Matrix4).copy(shutter);
          u.uSamples!.value = Math.max(2, Math.min(32, Math.round(cap.mb === 2 ? p.motionBlur.samples : Math.max(4, p.motionBlur.samples / 2))));
          u.uMaxLen!.value = p.motionBlur.maxLength;
          u.uFrame!.value = 0;
          const dst = next(cur);
          mb.render(dst);
          cur = dst;
        }
        return cur;
      },
      dispose() {
        unlink();
        history?.dispose();
        for (const t of [...work, aoRaw, aoBlur, aoRawQ, aoBlurQ, coc, blur]) t.dispose();
      },
    };
  }

  return {
    scoped(owner: Gfx) {
      const live = new Set<PostChain>();
      const last: PostLast & { frame: number } = { texture: null as unknown as Texture, exposure: 1, frame: -1 };
      return {
        preset,
        last() {
          return last.frame === gfx.temporal.frame ? last : null;
        },
        dispose() {
          for (const c of [...live]) c.dispose();
        },
        chain(base, overrides, options = {}) {
          const params = defaultPostParams();
          if (base !== undefined) merge(params, typeof base === 'string' ? preset(base) : base);
          if (overrides) merge(params, overrides);
          const inputOpts: TargetOptions = { type: 'half', label: 'post input' };
          const own = options.persistent ? owner.target(inputOpts) : null;
          const lease = own ? null : owner.transient(inputOpts);
          // The pyramid is rebuilt from the input every frame: always transient.
          const levels = Array.from({ length: LEVELS }, (_, i) => owner.transient({ type: 'half', scale: 0.5 ** (i + 1), label: `post bloom ${i + 1}` }));
          const pyramid: RenderTarget[] = [];
          const stages = options.world ? worldStages(owner, options.world, params) : null;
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
              if (stages) src = stages.render(src);
              last.texture = src.texture;
              last.exposure = 2 ** params.exposure;
              last.frame = gfx.temporal.frame;
              const wv = options.world ? worldView(options.world) : null;
              if (wv?.depth && wv.frame === gfx.temporal.frame) {
                last.depth = wv.depth;
                last.near = options.world!.camera.near;
                last.far = options.world!.camera.far;
              } else last.depth = last.near = last.far = undefined;
              const useBloom = params.bloom.strength > 0 || params.halation.amount > 0;
              if (useBloom) owner.use('bloomLevels');
              // Without bloom only the first level is touched: composite samples it (weight 0), so clear it.
              const n = useBloom ? Math.max(1, Math.min(LEVELS, Math.round(owner.profile.post.bloomLevels))) : 1;
              pyramid.length = n;
              for (let i = 0; i < n; i++) pyramid[i] = levels[i]!.target;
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
              stages?.dispose();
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
      for (const x of [gtao, gtaoBlur, gtaoApply, dofCoc, dofGather, dofMerge, mb]) x.dispose();
      placeholder.dispose();
    },
  };
}

