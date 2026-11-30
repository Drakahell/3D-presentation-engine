// Graphics layer: three.js renderer on our own WebGL2 context, an owned
// render-target pool with parking, fullscreen passes, copy/draw/present.
//
// Two sizes: the canvas (drawing buffer, device pixels) and the render size =
// canvas x render scale. Scenes, transitions and every resizable target work
// at the render size; `present` upsamples the final frame to the canvas, so
// lowering the scale (dynamic resolution) is invisible to scene code.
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
import { Profiler } from './profiler';
import copyFrag from './shaders/copy.glsl';
import presentFrag from './shaders/present.glsl';

ColorManagement.enabled = false;

const VERT = `precision highp float;
in vec2 position;
out vec2 vUv;
void main() { vUv = position * .5 + .5; gl_Position = vec4(position, 0., 1.); }`;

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
}

export interface PassOptions {
  blend?: 'none' | 'add' | 'alpha';
  /** Section name in the frame profiler (default 'pass'). */
  label?: string;
  defines?: Record<string, string | number>;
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
  /** Fullscreen pass. Uniform values may be raw values or `{ value }`. */
  pass(fragment: string, uniforms?: Record<string, unknown>, options?: PassOptions): Pass;
  copy(src: RenderTarget | Texture, dst: RenderTarget | null): void;
  draw(scene: Object3D, camera: Camera, target: RenderTarget | null, options?: DrawOptions): void;
  clear(target: RenderTarget | null, color?: Rgba): void;
  /** Final output to the canvas (edge-directed upscale from the render size when scaled down). */
  present(src: RenderTarget, opts: { time: number; black: number }): void;
  /** Same gfx whose new targets belong to `owner` (for parking). */
  scoped(owner: object): Gfx;
  /** Shrink (true) or restore (false) every resizable target of `owner`. */
  park(owner: object, parked: boolean): void;
  /** Live render targets and an estimate of their GPU memory (dev HUD). */
  stats(): GfxStats;
  dispose(): void;
}

export interface GfxStats {
  targets: number;
  parked: number;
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
  bpp: number;
  depth: boolean;
  samples: number;
  mips: boolean;
  scale: number;
  fixed: boolean;
  owner: object | null;
  parked: boolean;
}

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

function extensions(gl: WebGL2RenderingContext): void {
  gl.getExtension('EXT_color_buffer_float');
  gl.getExtension('OES_texture_float_linear');
}

export function createGfx(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, glstats: GlStats | null = null): Gfx {
  extensions(gl);

  const renderer = new WebGLRenderer({ canvas, context: gl, antialias: false, alpha: false });
  renderer.autoClear = false;
  renderer.setPixelRatio(1); // the drawing buffer is sized in pixels by the deck
  renderer.outputColorSpace = LinearSRGBColorSpace; // no implicit encode
  const profiler = new Profiler(gl, renderer, glstats);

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
    targets.set(t, { bpp: BYTES[o.type ?? 'u8'], depth: !!o.depth || !!o.depthTexture, samples: o.samples ?? 0, mips: !!o.mips, scale, fixed, owner, parked: false });
    return t;
  }

  function pass(fragment: string, extra: Record<string, unknown> = {}, options: PassOptions = {}): Pass {
    const uniforms: Uniforms = { uRes: { value: new Vector2() }, uTime: { value: 0 } };
    for (const [k, v] of Object.entries(extra)) {
      uniforms[k] = v !== null && typeof v === 'object' && 'value' in v ? (v as IUniform) : { value: v };
    }
    const blend = options.blend ?? 'none';
    const label = options.label ?? 'pass';
    const material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: VERT,
      fragmentShader: FRAG_PROLOGUE + fragment,
      uniforms,
      defines: options.defines ?? {},
      depthTest: false,
      depthWrite: false,
      blending: BLEND[blend],
      transparent: blend !== 'none',
    });
    const mesh = new Mesh(triangle, material);
    mesh.frustumCulled = false;
    const scene = new Scene();
    scene.add(mesh);
    scene.matrixWorldAutoUpdate = false;

    const p: Pass = {
      uniforms,
      render(target = null) {
        (uniforms.uRes!.value as Vector2).set(target ? target.width : canvasSize.x, target ? target.height : canvasSize.y);
        profiler.push(label);
        renderer.setRenderTarget(target);
        renderer.render(scene, passCamera);
        profiler.pop();
      },
      dispose() {
        material.dispose();
        passes.delete(p);
      },
    };
    passes.add(p);
    return p;
  }

  const copyPass = pass(copyFrag, { tSrc: null }, { label: 'copy' });
  const presentPass = pass(presentFrag, { tSrc: null, uBlack: 0, uSharpen: 0, uUpscale: 0 }, { label: 'present' });

  const isTarget = (x: RenderTarget | Texture): x is RenderTarget => (x as RenderTarget).isWebGLRenderTarget === true;

  const api: Gfx = {
    renderer,
    gl,
    profiler,
    glstats,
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
      extensions(gl);
      profiler.restore();
    },
    target: (o) => makeTarget(o, null),
    free(t) {
      targets.delete(t);
      t.dispose();
    },
    pass,
    copy(src, dst) {
      copyPass.uniforms.tSrc!.value = isTarget(src) ? src.texture : src;
      copyPass.render(dst);
    },
    draw(scene, camera, target, { clear = true, color = [0, 0, 0, 1], label = 'draw' } = {}) {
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
    },
    scoped(owner) {
      const s = Object.create(api) as Gfx;
      s.target = (o) => makeTarget(o, owner);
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
      for (const [t, m] of targets) {
        if (m.parked) parked++;
        const px = t.width * t.height;
        let b = px * m.bpp * (m.mips ? 4 / 3 : 1);
        if (m.samples > 0) b += px * m.bpp * m.samples; // multisampled renderbuffer + resolved texture
        if (m.depth) b += px * 4 * Math.max(1, m.samples);
        bytes += b;
      }
      return { targets: targets.size, parked, bytes };
    },
    dispose() {
      for (const p of [...passes]) p.dispose();
      for (const t of targets.keys()) t.dispose();
      targets.clear();
      triangle.dispose();
      renderer.dispose();
    },
  };
  return api;
}
