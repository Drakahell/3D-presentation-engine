// Graphics layer: three.js renderer on our own WebGL2 context, an owned
// render-target pool with parking, fullscreen passes, copy/draw/present.
//
// Two sizes: the canvas (drawing buffer, device pixels) and the render size =
// canvas x render scale. Scenes, transitions and every resizable target work
// at the render size; `present` upsamples the final frame to the canvas, so
// lowering the scale (dynamic resolution) is invisible to scene code.
//
// Frame resources: worlds and post chains render through *transient* targets
// (`gfx.transient`), leased from a pool shared by the whole deck. A lease lasts
// from its first use in a frame until the frame is presented, so a frame holds
// at most the sets of the scenes it renders (two during a transition) instead
// of a set per live scene. Their content does not survive the frame: a scene
// that reads its own last frame keeps a persistent target (`gfx.target`).
//
// Colour convention: three's colour management is OFF. Shaders write the
// values they mean; scenes deliver display-referred (sRGB-encoded) colour
// into their output target, `present` only fades and dithers it.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  ColorManagement,
  DepthTexture,
  FloatType,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  NormalBlending,
  OrthographicCamera,
  RawShaderMaterial,
  Scene,
  Sphere,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
  type Blending,
  type Camera,
  type IUniform,
  type Object3D,
  type Texture,
  type TextureDataType,
} from 'three';
import type { GlStats } from './glstats';
import { PROFILES, type Knob, type QualityProfile } from './quality';
import { Profiler } from './profiler';
import copyFrag from './shaders/copy.glsl';
import presentFrag from './shaders/present.glsl';
import { createHistory, createTemporalClock, type History, type TemporalClock, type TemporalOptions } from './temporal';

ColorManagement.enabled = false;

const VERT = `precision highp float;
in vec2 position;
out vec2 vUv;
void main() { vUv = position * .5 + .5; gl_Position = vec4(position, 0., 1.); }`;

/** Temporal passes: the low-resolution samples are taken at jittered positions of the output (temporal.ts). */
const VERT_TEMPORAL = `precision highp float;
in vec2 position;
out vec2 vUv;
uniform vec4 uUvXform;
void main() { vUv = (position * .5 + .5) * uUvXform.xy + uUvXform.zw; gl_Position = vec4(position, 0., 1.); }`;

const OUT_FRAG = `uniform sampler2D tSrc;
void main() { o = vec4(texture(tSrc, vUv).rgb, 1.); }`;

/** Prepended to every pass fragment shader. */
const FRAG_PROLOGUE = `precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 vUv;
out vec4 o;
uniform vec2 uRes;
uniform float uTime;
`;

export type RenderTarget = WebGLRenderTarget;
export type Uniforms = Record<string, IUniform>;
export type Rgba = readonly [number, number, number, number];

export interface TargetOptions {
  /** Size relative to the drawing buffer (ignored when width/height are given). */
  scale?: number;
  /** Fixed pixel size; fixed targets never resize or park. */
  width?: number;
  height?: number;
  /** Texel type, default 'u8'. */
  type?: 'u8' | 'half' | 'float';
  depth?: boolean;
  /** Keep depth in a sampleable texture (`target.depthTexture`, float depth 0..1); implies depth. */
  depthTexture?: boolean;
  /** MSAA samples (0 = off). */
  samples?: number;
  filter?: 'linear' | 'nearest';
  mips?: boolean;
  /** Name in the dev inspector (engine/dev/inspector.ts); the owner's name is shown next to it. */
  label?: string;
}

/**
 * A frame-scoped render target from the deck's shared pool. `target` leases one
 * on first use in a frame (update or render) and keeps it until the frame is
 * presented; its content is undefined until written in that frame.
 */
export interface Transient {
  readonly target: RenderTarget;
  /** Give the lease back early (the next use leases again). */
  release(): void;
  dispose(): void;
}

export interface PassOptions {
  blend?: 'none' | 'add' | 'alpha';
  /** Section name in the frame profiler (default 'pass'). */
  label?: string;
  defines?: Record<string, string | number>;
  /**
   * Accumulate over frames (temporal.ts): rendered at `scale` of the output
   * resolution with a jitter that moves every frame, then resolved into a
   * full-resolution history and drawn into the target (blend 'none' or 'add').
   * The target must be at the render size. The shader sees uRes = the output
   * size and vUv at its jittered sample position; `uFrame` (float) changes
   * every frame and every capture subframe (seed per-frame noise with it).
   * A world.pass() is reprojected with the world's depth and camera motion.
   */
  temporal?: boolean | TemporalOptions;
}

export interface Pass {
  readonly uniforms: Uniforms;
  render(target?: RenderTarget | null): void;
  dispose(): void;
}

export interface DrawOptions {
  /** Clear colour and depth first (default true). */
  clear?: boolean;
  color?: Rgba;
  /** Section name in the frame profiler (default 'draw'). */
  label?: string;
}

export interface Gfx {
  readonly renderer: WebGLRenderer;
  readonly gl: WebGL2RenderingContext;
  /** Frame profiler (off unless a debug tool turns it on); sections via push/pop or section(). */
  readonly profiler: Profiler;
  /** Live GL allocation and draw counters, when installed (debug and dev builds), else null. */
  readonly glstats: GlStats | null;
  /** Frame counter, jitter sequence and capture convergence of temporal passes (temporal.ts). */
  readonly temporal: TemporalClock;
  /** Logic step done (the deck calls this after each update with the deck time): worlds sample camera motion here. */
  tick(time: number): void;
  /** Called on every tick; returns an unsubscribe function. */
  onTick(fn: (time: number) => void): () => void;
  /** Render size in pixels (canvas x render scale): what scenes and resizable targets use. */
  readonly size: Readonly<Vector2>;
  /** Canvas drawing-buffer size in pixels. */
  readonly canvasSize: Readonly<Vector2>;
  /** Render scale, 0..1 of the canvas. */
  readonly scale: number;
  /** Set the canvas size and (optionally) the render scale; resizes every live resizable target. */
  resize(width: number, height: number, scale?: number): void;
  /** Wait for the GPU to finish queued work (1-pixel readback). For measurements only. */
  sync(): void;
  /** Re-acquire context state after a WebGL context restore. */
  restore(): void;
  /** Render target owned by this gfx's owner (see `scoped`). */
  target(options?: TargetOptions): RenderTarget;
  free(target: RenderTarget): void;
  /** Frame-scoped target from the shared pool (worlds and post chains use these). */
  transient(options?: TargetOptions): Transient;
  /** End of a frame: every transient lease returns to the pool (`present` does this). */
  endFrame(): void;
  /**
   * Create the GL programs of every registered pass and world now, without
   * drawing, so the driver compiles them in parallel; resolves when they are
   * ready (KHR_parallel_shader_compile) or at once without the extension.
   * `onProgress(done, total)` while waiting.
   */
  compile(onProgress?: (done: number, total: number) => void): Promise<void>;
  /** Run `fn` (create the programs of a world, etc.) as part of every `compile()`; returns an unregister function. */
  compiler(fn: () => void): () => void;
  /** Fullscreen pass. Uniform values may be raw values or `{ value }`. */
  pass(fragment: string, uniforms?: Record<string, unknown>, options?: PassOptions): Pass;
  copy(src: RenderTarget | Texture, dst: RenderTarget | null): void;
  draw(scene: Object3D, camera: Camera, target: RenderTarget | null, options?: DrawOptions): void;
  clear(target: RenderTarget | null, color?: Rgba): void;
  /** Final output to the canvas (edge-directed upscale from the render size when scaled down). */
  present(src: RenderTarget, opts: { time: number; black: number }): void;
  /** Same gfx whose new targets belong to `owner` (for parking); `name` labels them in the dev inspector. */
  scoped(owner: object, name?: string): Gfx;
  /** The owner a scoped gfx was made for (a scene host, a transition), null for the deck's own. */
  readonly owner: object | null;
  /** Quality profile in use (engine/gfx/quality.ts): set by the deck, read by the engine's parts and scenes. */
  profile: QualityProfile;
  /**
   * Note that the owner's output depends on a knob (post stages, volumes,
   * shadows, LOD, `s.profile`): the quality ladder only takes steps someone on
   * screen uses. Marks stay until `knobs(owner).clear()`.
   */
  use(knob: Knob): void;
  /** Knobs `owner` (null: the deck's own parts) has used. */
  knobs(owner: object | null): Set<Knob>;
  /** Shrink (true) or restore (false) every resizable target of `owner`. */
  park(owner: object, parked: boolean): void;
  /** Live render targets and an estimate of their GPU memory (dev HUD). */
  stats(): GfxStats;
  /** Every live render target, one entry each (dev inspector). */
  targetList(): TargetInfo[];
  /**
   * Dev inspector: draw a target over the presented frame (null stops). It is
   * part of the canvas, so captures show it too while it is on.
   */
  peek(p: PeekOptions | null): void;
  dispose(): void;
}

export interface TargetInfo {
  /** Stable for the target's life. */
  id: number;
  /** TargetOptions.label of the target, or of the lease holding a pooled one ('' when none was given). */
  label: string;
  /** 'deck', 'scene <id>', 'transition <id>'...; a pooled target: its current (or last) lease's owner. */
  owner: string;
  width: number;
  height: number;
  type: NonNullable<TargetOptions['type']>;
  samples: number;
  depth: boolean;
  /** Depth kept in a texture (peek mode 'depth' shows it, unless it is a compare sampler: `compare`). */
  depthTexture: boolean;
  /** The depth texture is sampled with comparison (shadow maps): peek cannot read its values. */
  compare: boolean;
  mips: boolean;
  /** Size relative to the render size; null for a fixed-size target. */
  scale: number | null;
  parked: boolean;
  /** 'own': the owner's (persistent); 'leased': pooled, leased in the frame now or the one last presented; 'idle': pooled, unused since. */
  kind: 'own' | 'leased' | 'idle';
  /** Estimated GPU bytes (colour, MSAA, depth, mips), as GfxStats.bytes counts them. */
  bytes: number;
}

export interface PeekOptions {
  /** TargetInfo.id */
  id: number;
  /**
   * 'rgb': the values as they are (display-referred targets); 'linear': linear
   * HDR made viewable (exposure, x/(1+x), sRGB encoding); 'alpha'; 'depth':
   * the depth texture, 1 - d^exposure (raise it to spread far depths).
   * NaN and infinite texels show magenta in every mode.
   */
  mode: 'rgb' | 'linear' | 'alpha' | 'depth';
  exposure: number;
  /** Box on the canvas, fractions of its size from the top left: x, y, width, height. */
  rect: readonly [number, number, number, number];
}

export interface GfxStats {
  targets: number;
  parked: number;
  /** Of `targets`: pooled transient targets, and how many are leased now. */
  pooled: number;
  leased: number;
  /** Estimated bytes of colour, MSAA, depth and mip storage. */
  bytes: number;
}

const BYTES: Record<NonNullable<TargetOptions['type']>, number> = { u8: 4, half: 8, float: 16 };

const TYPES: Record<NonNullable<TargetOptions['type']>, TextureDataType> = {
  u8: UnsignedByteType,
  half: HalfFloatType,
  float: FloatType,
};
const BLEND: Record<NonNullable<PassOptions['blend']>, Blending> = {
  none: NoBlending,
  add: AdditiveBlending,
  alpha: NormalBlending,
};

interface TargetMeta {
  id: number;
  label: string;
  type: NonNullable<TargetOptions['type']>;
  depthTexture: boolean;
  bpp: number;
  depth: boolean;
  samples: number;
  mips: boolean;
  scale: number;
  fixed: boolean;
  owner: object | null;
  parked: boolean;
  /** Pool entry of a transient target. */
  pool: PoolEntry | null;
}

interface PoolEntry {
  target: RenderTarget;
  lease: TransientImpl | null;
  /** Written during this lease (dev checks). */
  written: boolean;
  /** performance.now() of the last lease (entries unused for a while are freed). */
  used: number;
  /** Label and owner of the current or last lease (dev inspector). */
  by: { label: string; owner: string };
  /** Frame number (endFrame count) of the last lease. */
  frame: number;
}

interface TransientImpl extends Transient {
  entry: PoolEntry | null;
  label: string;
  owner: string;
}

const PEEK_FRAG = `
uniform sampler2D tSrc;
uniform int uMode;
uniform float uExposure;
vec3 srgb(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
void main() {
  vec4 c = texture(tSrc, vUv);
  vec3 v;
  if (uMode == 2) v = vec3(c.a);
  else if (uMode == 3) v = vec3(1.0 - pow(clamp(c.r, 0.0, 1.0), max(uExposure, 1e-3)));
  else if (uMode == 1) { v = c.rgb * uExposure; v = srgb(v / (1.0 + v)); }
  else v = c.rgb * uExposure;
  bvec4 bad = bvec4(isnan(c.r) || isinf(c.r), isnan(c.g) || isinf(c.g), isnan(c.b) || isinf(c.b), isnan(c.a) || isinf(c.a));
  if (any(bad)) v = vec3(1.0, 0.0, 1.0);
  o = vec4(v, 1.0);
}
`;
const PEEK_MODES = { rgb: 0, linear: 1, alpha: 2, depth: 3 } as const;

export interface GfxOptions {
  /** Warn when a transient target is read (or blended over) before it was written in the frame. */
  checks?: boolean;
}

/** Free pooled targets nobody leased for this long (ms). */
const POOL_IDLE_MS = 10_000;

const poolKey = (o: TargetOptions) =>
  [o.scale ?? 1, o.type ?? 'u8', o.depth ? 1 : 0, o.depthTexture ? 1 : 0, o.samples ?? 0, o.filter ?? 'linear', o.mips ? 1 : 0].join(',');

export function createContext(canvas: HTMLCanvasElement): WebGL2RenderingContext | null {
  return canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: true,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  });
}

interface ParallelCompile {
  readonly COMPLETION_STATUS_KHR: number;
}

/** Enables what the engine uses; returns KHR_parallel_shader_compile when there is one. */
function extensions(gl: WebGL2RenderingContext): ParallelCompile | null {
  gl.getExtension('EXT_color_buffer_float');
  gl.getExtension('OES_texture_float_linear');
  return gl.getExtension('KHR_parallel_shader_compile') as ParallelCompile | null;
}

export function createGfx(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, glstats: GlStats | null = null, gfxOptions: GfxOptions = {}): Gfx {
  let parallel = extensions(gl);
  const checks = !!gfxOptions.checks;

  const renderer = new WebGLRenderer({ canvas, context: gl, antialias: false, alpha: false });
  renderer.autoClear = false;
  renderer.setPixelRatio(1); // the drawing buffer is sized in pixels by the deck
  renderer.outputColorSpace = LinearSRGBColorSpace; // no implicit encode
  const profiler = new Profiler(gl, renderer, glstats);
  const temporal = createTemporalClock();
  const tickers = new Set<(time: number) => void>();

  // One triangle covering the screen: no diagonal seam, fewer fragments than a quad.
  const triangle = new BufferGeometry();
  triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2));
  // three cannot derive bounds from 2-component positions; passes are never culled anyway.
  triangle.boundingSphere = new Sphere(new Vector3(), 1e6);
  const passCamera = new OrthographicCamera();
  const size = new Vector2(2, 2);
  const canvasSize = new Vector2(2, 2);
  let scale = 1;
  const pixel = new Uint8Array(4);
  const passes = new Set<Pass>();
  const targets = new Map<RenderTarget, TargetMeta>();
  const clearColor = new Color();
  const pool = new Map<string, PoolEntry[]>();
  /** Pooled textures (colour and depth) -> entry, for the dev checks. */
  const pooledTex = new Map<Texture, PoolEntry>();
  const leased = new Set<PoolEntry>();
  const compilers = new Set<() => void>();
  const warnedReads = new WeakSet<object>();
  let lastTrim = 0;
  let nextId = 1;
  /** Frames ended (endFrame): a pooled target leased in the frame just presented counts as in use. */
  let frames = 0;
  const ownerNames = new WeakMap<object, string>();
  const nameOf = (owner: object | null): string => {
    if (!owner) return 'deck';
    const n = ownerNames.get(owner);
    if (n) return n;
    const id = (owner as { id?: unknown }).id;
    return typeof id === 'string' ? id : owner.constructor?.name ?? 'owner';
  };
  let peekOpts: PeekOptions | null = null;
  let peekPass: Pass | null = null;

  const scaled = (n: number, s: number) => Math.max(1, Math.round(n * s));

  function makeTarget(o: TargetOptions = {}, owner: object | null): RenderTarget {
    const fixed = o.width !== undefined && o.height !== undefined;
    const scale = o.scale ?? 1;
    const filter = o.filter === 'nearest' ? NearestFilter : LinearFilter;
    const t = new WebGLRenderTarget(fixed ? o.width! : scaled(size.x, scale), fixed ? o.height! : scaled(size.y, scale), {
      type: TYPES[o.type ?? 'u8'],
      depthBuffer: !!o.depth,
      stencilBuffer: false,
      samples: o.samples ?? 0,
      magFilter: filter,
      minFilter: o.mips ? LinearMipmapLinearFilter : filter,
      generateMipmaps: !!o.mips,
    });
    if (o.depthTexture) {
      t.depthBuffer = true;
      t.depthTexture = new DepthTexture(t.width, t.height, FloatType);
      t.depthTexture.minFilter = t.depthTexture.magFilter = NearestFilter;
    }
    targets.set(t, {
      id: nextId++,
      label: o.label ?? '',
      type: o.type ?? 'u8',
      depthTexture: !!o.depthTexture,
      bpp: BYTES[o.type ?? 'u8'],
      depth: !!o.depth || !!o.depthTexture,
      samples: o.samples ?? 0,
      mips: !!o.mips,
      scale,
      fixed,
      owner,
      parked: false,
      pool: null,
    });
    return t;
  }

  /** Estimated bytes of a target: colour (+ mips), the multisampled renderbuffer, depth. */
  const bytesOf = (t: RenderTarget, m: TargetMeta): number => {
    const px = t.width * t.height;
    let b = px * m.bpp * (m.mips ? 4 / 3 : 1);
    if (m.samples > 0) b += px * m.bpp * m.samples; // multisampled renderbuffer + resolved texture
    if (m.depth) b += px * 4 * Math.max(1, m.samples);
    return b;
  };

  function drawPeek(p: PeekOptions): void {
    let src: RenderTarget | null = null;
    for (const [t, m] of targets) if (m.id === p.id) src = t;
    if (!src) return;
    const tex = p.mode === 'depth' ? src.depthTexture : src.texture;
    // a compare sampler (shadow maps) cannot be read through a plain sampler2D
    if (!tex || (p.mode === 'depth' && src.depthTexture?.compareFunction)) return;
    if (!peekPass) {
      peekPass = pass(PEEK_FRAG, { tSrc: null, uMode: 0, uExposure: 1 }, { label: 'dev:peek' });
      warnedReads.add(peekPass); // it may show a pooled target's earlier frame on purpose: no read warnings
    }
    const u = peekPass.uniforms;
    u.tSrc!.value = tex;
    u.uMode!.value = PEEK_MODES[p.mode];
    u.uExposure!.value = p.exposure;
    const [fx, fy, fw, fh] = p.rect;
    const W = canvasSize.x;
    const H = canvasSize.y;
    const w = Math.max(1, Math.round(fw * W));
    const h = Math.max(1, Math.round(fh * H));
    renderer.setViewport(Math.round(fx * W), H - Math.round(fy * H) - h, w, h);
    try {
      peekPass.render(null);
    } finally {
      renderer.setViewport(0, 0, W, H);
    }
  }

  // ---------- transient pool ----------

  function lease(h: TransientImpl, o: TargetOptions, key: string): RenderTarget {
    let list = pool.get(key);
    if (!list) pool.set(key, (list = []));
    let e = list.find((x) => x.lease === null);
    if (!e) {
      const target = makeTarget(o, null);
      e = { target, lease: null, written: false, used: 0, by: { label: '', owner: '' }, frame: 0 };
      targets.get(target)!.pool = e;
      pooledTex.set(target.texture, e);
      if (target.depthTexture) pooledTex.set(target.depthTexture, e);
      list.push(e);
    }
    e.lease = h;
    e.written = false;
    e.used = performance.now();
    e.by.label = h.label;
    e.by.owner = h.owner;
    e.frame = frames;
    h.entry = e;
    leased.add(e);
    return e.target;
  }

  function unlease(e: PoolEntry): void {
    if (e.lease) e.lease.entry = null;
    e.lease = null;
    leased.delete(e);
  }

  /** Free pool entries unused for POOL_IDLE_MS (left by a scene with an unusual target set). */
  function trimPool(now: number): void {
    for (const [key, list] of pool) {
      for (let i = list.length - 1; i >= 0; i--) {
        const e = list[i]!;
        if (e.lease || now - e.used < POOL_IDLE_MS) continue;
        list.splice(i, 1);
        pooledTex.delete(e.target.texture);
        if (e.target.depthTexture) pooledTex.delete(e.target.depthTexture);
        targets.delete(e.target);
        e.target.dispose();
      }
      if (!list.length) pool.delete(key);
    }
  }

  // Dev checks: a transient target holds another scene's pixels until written in the frame.
  const markWritten = (t: RenderTarget | null) => {
    if (!checks || !t) return;
    const e = targets.get(t)?.pool;
    if (e) e.written = true;
  };
  const warnRead = (by: object, what: string) => {
    if (warnedReads.has(by)) return;
    warnedReads.add(by);
    console.warn(`[gfx] ${what} a transient target before it was written in this frame (it holds another scene's pixels): write it first, or make the world or chain persistent`);
  };
  const checkReads = (by: object, uniforms: Uniforms) => {
    for (const k in uniforms) {
      const v = uniforms[k]!.value as Texture | null;
      if (!v || (v as Texture).isTexture !== true) continue;
      const e = pooledTex.get(v);
      // not leased this frame (a texture kept from an earlier frame), or leased but not written yet
      if (e && !(e.lease && e.written)) warnRead(by, `a pass reads "${k}" from`);
    }
  };
  /** Drawing over a target (blending, or without a clear) reads it too. */
  const checkOver = (by: object, t: RenderTarget | null) => {
    const e = t ? targets.get(t)?.pool : null;
    if (e && !e.written) warnRead(by, 'drawing blends over');
  };

  function pass(fragment: string, extra: Record<string, unknown> = {}, options: PassOptions = {}, owner: Gfx | null = null): Pass {
    const uniforms: Uniforms = { uRes: { value: new Vector2() }, uTime: { value: 0 } };
    for (const [k, v] of Object.entries(extra)) {
      uniforms[k] = v !== null && typeof v === 'object' && 'value' in v ? (v as IUniform) : { value: v };
    }
    const blend = options.blend ?? 'none';
    const label = options.label ?? 'pass';
    const temporalOpts = options.temporal ? (options.temporal === true ? {} : options.temporal) : null;
    if (temporalOpts) {
      if (blend === 'alpha') throw new Error('gfx.pass: a temporal pass draws with blend "none" or "add"');
      uniforms.uUvXform = { value: new Vector4(1, 1, 0, 0) };
      uniforms.uFrame ??= { value: 0 };
    }
    // a temporal pass renders its samples unblended; the blend applies when they are drawn out
    const own = temporalOpts ? 'none' : blend;
    const material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: temporalOpts ? VERT_TEMPORAL : VERT,
      fragmentShader: FRAG_PROLOGUE + fragment,
      uniforms,
      defines: options.defines ?? {},
      depthTest: false,
      depthWrite: false,
      blending: BLEND[own],
      transparent: own !== 'none',
    });
    const mesh = new Mesh(triangle, material);
    mesh.frustumCulled = false;
    const scene = new Scene();
    scene.add(mesh);
    scene.matrixWorldAutoUpdate = false;

    const draw = (target: RenderTarget | null, w: number, h: number) => {
      (uniforms.uRes!.value as Vector2).set(w, h);
      if (checks) {
        checkReads(p, uniforms);
        if (own !== 'none') checkOver(p, target);
        else markWritten(target);
      }
      profiler.push(label);
      renderer.setRenderTarget(target);
      renderer.render(scene, passCamera);
      profiler.pop();
    };
    const t = temporalOpts ? temporalPass(temporalOpts, uniforms, draw, owner ?? api, label, blend) : null;
    const p: Pass = {
      uniforms,
      render(target = null) {
        if (t?.render(target)) return;
        draw(target, target ? target.width : canvasSize.x, target ? target.height : canvasSize.y);
      },
      dispose() {
        material.dispose();
        t?.dispose();
        passes.delete(p);
        compilers.delete(compile);
      },
    };
    const compile = () => renderer.compile(scene, passCamera);
    passes.add(p);
    compilers.add(compile);
    return p;
  }

  /**
   * The temporal part of a pass: samples at 1/n into a target of its own,
   * resolved into a history, drawn into the target. render() returns false
   * when the target is not at the render size (the pass then draws as usual).
   */
  function temporalPass(
    o: TemporalOptions,
    uniforms: Uniforms,
    draw: (target: RenderTarget, w: number, h: number) => void,
    owner: Gfx,
    label: string,
    blend: NonNullable<PassOptions['blend']>,
  ) {
    let low: RenderTarget | null = null;
    // made now, so warm-up compiles their programs with the rest
    const history: History = createHistory(api, owner, `${label}:temporal`);
    const out: Pass = pass(OUT_FRAG, { tSrc: null }, { blend, label: `${label}:out` });
    let warned = false;
    const jit = { cell: new Vector2(), h: new Vector2() };
    const at = new Vector2();
    return {
      render(target: RenderTarget | null): boolean {
        if (!target || target.width !== size.x || target.height !== size.y) {
          if (!warned) {
            warned = true;
            console.warn(`[gfx] temporal pass "${label}": the target is not at the render size; drawn without accumulation`);
          }
          return false;
        }
        const W = target.width;
        const H = target.height;
        const n = Math.max(1, Math.min(4, Math.round(1 / (temporal.scaleOverride ?? o.scale ?? 0.5))));
        const lw = Math.ceil(W / n);
        const lh = Math.ceil(H / n);
        if (!low || low.width !== lw || low.height !== lh) {
          if (low) owner.free(low);
          low = owner.target({ width: lw, height: lh, type: 'half', label: `${label} samples` });
        }
        temporal.jitter(n, jit);
        // fragment centre (L + 0.5) / lw  ->  output position (L*n + cell + 0.5 + h) / W
        (uniforms.uUvXform!.value as Vector4).set(
          (lw * n) / W,
          (lh * n) / H,
          (jit.cell.x + 0.5 - n / 2 + jit.h.x) / W,
          (jit.cell.y + 0.5 - n / 2 + jit.h.y) / H,
        );
        uniforms.uFrame!.value = temporal.index;
        draw(low, W, H);
        at.set(jit.cell.x + 0.5 + jit.h.x, jit.cell.y + 0.5 + jit.h.y);
        const res = history.resolve({
          samples: low.texture,
          n,
          jit: at,
          depth: (uniforms.tDepth?.value as Texture | null | undefined) ?? null,
          reproj: (uniforms.uReproj?.value as Matrix4 | undefined) ?? null,
          clamp: o.clamp ?? 1.25,
          frames: o.frames ?? 8,
          still: o.still ?? 1,
        });
        out.uniforms.tSrc!.value = res.texture;
        out.render(target);
        return true;
      },
      dispose() {
        history.dispose();
        out.dispose();
        if (low) owner.free(low);
        low = null;
      },
    };
  }

  const copyPass = pass(copyFrag, { tSrc: null }, { label: 'copy' });
  const presentPass = pass(presentFrag, { tSrc: null, uBlack: 0, uSharpen: 0, uUpscale: 0 }, { label: 'present' });

  const isTarget = (x: RenderTarget | Texture): x is RenderTarget => (x as RenderTarget).isWebGLRenderTarget === true;

  const usage = new WeakMap<object, Set<Knob>>();
  const rootUsage = new Set<Knob>();
  const knobsOf = (owner: object | null): Set<Knob> => {
    if (!owner) return rootUsage;
    let k = usage.get(owner);
    if (!k) usage.set(owner, (k = new Set()));
    return k;
  };

  const api: Gfx = {
    renderer,
    gl,
    owner: null,
    profile: PROFILES.ultra,
    use(knob) {
      knobsOf(this.owner).add(knob);
    },
    knobs: knobsOf,
    profiler,
    glstats,
    temporal,
    tick(time) {
      for (const fn of [...tickers]) fn(time);
    },
    onTick(fn) {
      tickers.add(fn);
      return () => void tickers.delete(fn);
    },
    size,
    canvasSize,
    get scale() {
      return scale;
    },
    resize(width, height, s = scale) {
      const rw = Math.max(2, Math.round(width * s));
      const rh = Math.max(2, Math.round(height * s));
      if (width !== canvasSize.x || height !== canvasSize.y) {
        canvasSize.set(width, height);
        renderer.setSize(width, height, false);
      }
      scale = s;
      if (rw === size.x && rh === size.y) return;
      size.set(rw, rh);
      for (const [t, m] of targets) if (!m.fixed && !m.parked) t.setSize(scaled(rw, m.scale), scaled(rh, m.scale));
    },
    sync() {
      renderer.setRenderTarget(null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    },
    restore() {
      parallel = extensions(gl);
      profiler.restore();
      temporal.cut(); // histories were in the lost context
    },
    target: (o) => makeTarget(o, null),
    free(t) {
      if (targets.get(t)?.pool) throw new Error('gfx.free: this target belongs to the transient pool (dispose its Transient instead)');
      targets.delete(t);
      t.dispose();
    },
    transient(o = {}) {
      if (o.width !== undefined || o.height !== undefined) throw new Error('gfx.transient: fixed-size targets are not pooled (use gfx.target)');
      const key = poolKey(o);
      const h: TransientImpl = {
        entry: null,
        label: o.label ?? '',
        owner: nameOf((this as Gfx | undefined)?.owner ?? null),
        get target() {
          return h.entry ? h.entry.target : lease(h, o, key);
        },
        release() {
          if (h.entry) unlease(h.entry);
        },
        dispose() {
          h.release();
        },
      };
      return h;
    },
    endFrame() {
      frames++;
      temporal.advance();
      for (const e of [...leased]) unlease(e);
      const now = performance.now();
      if (now - lastTrim > 1000) {
        lastTrim = now;
        trimPool(now);
      }
    },
    async compile(onProgress) {
      for (const fn of [...compilers]) {
        try {
          fn();
        } catch (err) {
          console.warn('[gfx] compile failed', err);
        }
      }
      api.endFrame(); // whatever the compilers leased
      if (!parallel) return;
      const ext = parallel;
      // three's program cache: each entry holds the WebGLProgram it linked.
      const programs = renderer.info.programs as unknown as { program: WebGLProgram }[] | null;
      if (!programs) return;
      const deadline = performance.now() + 30_000;
      for (;;) {
        let done = 0;
        for (const p of programs) if (gl.getProgramParameter(p.program, ext.COMPLETION_STATUS_KHR)) done++;
        onProgress?.(done, programs.length);
        if (done >= programs.length || performance.now() > deadline || gl.isContextLost()) return;
        await new Promise<void>((r) => setTimeout(r, 8));
      }
    },
    compiler(fn) {
      compilers.add(fn);
      return () => void compilers.delete(fn);
    },
    pass: (f, u, o) => pass(f, u, o),
    copy(src, dst) {
      copyPass.uniforms.tSrc!.value = isTarget(src) ? src.texture : src;
      copyPass.render(dst);
    },
    draw(scene, camera, target, { clear = true, color = [0, 0, 0, 1], label = 'draw' } = {}) {
      if (checks) {
        if (clear) markWritten(target);
        else checkOver(scene, target);
      }
      profiler.push(label);
      renderer.setRenderTarget(target);
      if (clear) {
        renderer.setClearColor(clearColor.setRGB(color[0], color[1], color[2]), color[3]);
        renderer.clear(true, true, false);
      }
      renderer.render(scene, camera);
      profiler.pop();
    },
    clear(target, color = [0, 0, 0, 1]) {
      markWritten(target);
      renderer.setRenderTarget(target);
      renderer.setClearColor(clearColor.setRGB(color[0], color[1], color[2]), color[3]);
      renderer.clear(true, true, false);
    },
    present(src, { time, black }) {
      presentPass.uniforms.tSrc!.value = src.texture;
      presentPass.uniforms.uTime!.value = time;
      presentPass.uniforms.uBlack!.value = black;
      // Below scale 1: edge-directed upscale, plus clamped contrast that grows as the scale drops.
      const up = src.width < canvasSize.x;
      presentPass.uniforms.uUpscale!.value = up ? 1 : 0;
      presentPass.uniforms.uSharpen!.value = up ? Math.min(0.35, (canvasSize.x / src.width - 1) * 0.5) : 0;
      presentPass.render(null);
      if (peekOpts) drawPeek(peekOpts); // before endFrame: pooled targets still hold this frame
      api.endFrame();
    },
    scoped(owner, name) {
      if (name) ownerNames.set(owner, name);
      const s = Object.create(api) as Gfx;
      Object.defineProperty(s, 'owner', { value: owner });
      s.target = (o) => makeTarget(o, owner);
      s.pass = (f, u, o) => pass(f, u, o, s);
      return s;
    },
    park(owner, parked) {
      for (const [t, m] of targets) {
        if (m.owner !== owner || m.fixed || m.parked === parked) continue;
        m.parked = parked;
        if (parked) t.setSize(2, 2);
        else t.setSize(scaled(size.x, m.scale), scaled(size.y, m.scale));
      }
    },
    stats() {
      let bytes = 0;
      let parked = 0;
      let pooled = 0;
      for (const [t, m] of targets) {
        if (m.parked) parked++;
        if (m.pool) pooled++;
        bytes += bytesOf(t, m);
      }
      return { targets: targets.size, parked, pooled, leased: leased.size, bytes };
    },
    targetList() {
      const out: TargetInfo[] = [];
      for (const [t, m] of targets) {
        const e = m.pool;
        out.push({
          id: m.id,
          label: e ? e.by.label : m.label,
          owner: e ? e.by.owner || 'pool' : nameOf(m.owner),
          width: t.width,
          height: t.height,
          type: m.type,
          samples: m.samples,
          depth: m.depth,
          depthTexture: m.depthTexture,
          compare: !!t.depthTexture?.compareFunction,
          mips: m.mips,
          scale: m.fixed ? null : m.scale,
          parked: m.parked,
          kind: e ? (e.lease || e.frame >= frames - 1 ? 'leased' : 'idle') : 'own',
          bytes: bytesOf(t, m),
        });
      }
      return out;
    },
    peek(p) {
      peekOpts = p;
    },
    dispose() {
      peekOpts = null;
      for (const p of [...passes]) p.dispose();
      for (const t of targets.keys()) t.dispose();
      targets.clear();
      pool.clear();
      pooledTex.clear();
      leased.clear();
      compilers.clear();
      triangle.dispose();
      renderer.dispose();
    },
  };
  return api;
}
