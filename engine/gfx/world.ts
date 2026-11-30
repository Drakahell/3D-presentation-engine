// 3D worlds for scenes: a three.js scene and camera rendered into a linear HDR
// target (MSAA, depth kept in a texture), camera shots keyed to beats, and
// full-screen passes that know the camera (volumes, fog, glows composited by
// depth: `#include "camera"`).
//
//   const world = createWorld(gfx, { fov: 35 });
//   world.scene.add(mesh);
//   update(s) { world.shots(s, { pos: [0, 0, 6] }, [{ beat: 1, pos: [2, 1, 4] }]); }
//   render(out) { world.draw(); vol.render(chain.input); chain.render(out); }  // vol reads tScene + tDepth
//
// Colour: three's colour management is off and the renderer writes linear
// values, so lights and emissive colours are linear HDR for the post chain.
// Albedo textures from loadTexture(url, { srgb: true }) are decoded by the GPU.
//
// msaaEncode (shaderlib/msaa.glsl): the draw runs in two parts. Opaque
// materials (patched automatically) write encoded colour and are resolved; a
// pass decodes the result back into the multisampled buffer, then blended
// materials (additive, alpha, custom) draw over it in linear light, depth-tested
// against the opaque depth. `target` holds linear HDR either way.
//
// `target` is transient by default (gfx.ts: frame resources): it is valid from
// `draw()` until the frame is presented, and the next frame starts from
// another scene's pixels. A world whose scene reads the previous frame's
// image or depth sets `persistent: true`.
import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  GLSL3,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  NoBlending,
  NoColorSpace,
  NormalBlending,
  PerspectiveCamera,
  RawShaderMaterial,
  RepeatWrapping,
  Scene,
  Sphere,
  SRGBColorSpace,
  Texture,
  Vector3,
  type Material,
  type Object3D,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from 'three';
import type { SceneState } from '../core/beats';
import { ease as easing, lerp, type Ease } from '../core/math';
import msaaGlsl from '../shaderlib/msaa.glsl';
import type { Gfx, Pass, PassOptions, RenderTarget, Rgba } from './gfx';
import type { View } from './view';

export type Vec3 = readonly [number, number, number];

export interface WorldOptions {
  fov?: number;
  near?: number;
  far?: number;
  /** MSAA samples (default 4). */
  samples?: number;
  /** Clear colour, linear (default black). */
  background?: Rgba;
  /** Target size relative to the render size (default 1). */
  scale?: number;
  /**
   * Resolve MSAA in an encoded space so bright edges on dark keep their
   * antialiasing (default false). Opaque materials are patched to encode their
   * output; blended ones draw afterwards, unchanged. Needs samples > 0.
   */
  msaaEncode?: boolean;
  /** Needed for `focus` (ctx.view). */
  view?: View;
  /**
   * Keep a target of its own whose content survives between frames (default
   * false: a frame-scoped target from the deck's shared pool).
   */
  persistent?: boolean;
}

/** A camera pose; omitted fields keep the previous pose. */
export interface Pose {
  pos?: Vec3;
  look?: Vec3;
  fov?: number;
  /** Roll, radians. */
  roll?: number;
}

/** Move towards a pose during seconds `from..to` of `beat` (default: the whole beat). */
export interface Shot extends Pose {
  beat: number;
  from?: number;
  to?: number;
  ease?: Ease;
}

export interface World {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  /**
   * Linear HDR colour of the last draw (resolved), with `depthTexture`. Transient
   * unless `persistent`: read it in the frame that drew it.
   */
  readonly target: RenderTarget;
  /**
   * Stage point (logical units) where the camera's look target appears, e.g.
   * [1320, 540] to keep the subject right of a text column on any aspect ratio.
   * The projection is shifted, not the camera turned. null = frame centre.
   */
  focus: readonly [number, number] | null;
  /** Render the scene into `target` (clears first). */
  draw(): void;
  /**
   * Stage position (logical units) of a world point with the current camera,
   * for labels that follow 3D objects; z > 1 means behind the camera. Needs `view`.
   */
  project(p: Vector3, out?: Vector3): Vector3;
  /**
   * Full-screen pass with the camera's uniforms (uInvViewProj, uCamPos, uNear, uFar)
   * plus tScene / tDepth bound to this world; include "camera" in the shader.
   */
  pass(fragment: string, uniforms?: Record<string, unknown>, options?: PassOptions): Pass;
  /**
   * Pose the camera from beat progress: start at `base`, blend towards each shot
   * in order. A slow handheld drift (`drift` world units) is added unless the
   * viewer asked for reduced motion.
   */
  shots(s: SceneState, base: Pose, shots: readonly Shot[], drift?: number): void;
  dispose(): void;
}

const v = new Vector3();

export function createWorld(gfx: Gfx, o: WorldOptions = {}): World {
  const scene = new Scene();
  const camera = new PerspectiveCamera(o.fov ?? 35, 16 / 9, o.near ?? 0.05, o.far ?? 500);
  const samples = o.samples ?? 4;
  const targetOpts = { type: 'half', samples, depthTexture: true, scale: o.scale } as const;
  const own = o.persistent ? gfx.target(targetOpts) : null;
  const lease = own ? null : gfx.transient(targetOpts);
  const getTarget = (): RenderTarget => own ?? lease!.target;
  const clear = o.background ?? [0, 0, 0, 1];
  const encoder = o.msaaEncode && samples > 0 ? createEncoder(gfx.renderer) : null;
  const clearEnc: Rgba = encoder ? encodeRgba(clear) : clear;
  const passes = new Set<Pass>();
  const invViewProj = new Matrix4();
  const look = new Vector3();
  const pose = { pos: new Vector3(), look: new Vector3(), fov: camera.fov, roll: 0 };

  const world: World = {} as World;
  const syncCamera = () => {
    const target = getTarget();
    camera.aspect = target.width / Math.max(1, target.height);
    camera.updateProjectionMatrix();
    const f = world.focus;
    if (f && o.view) {
      const vw = o.view;
      const nx = ((f[0] - vw.x0) / vw.w) * 2 - 1;
      const ny = (1 - (f[1] - vw.y0) / vw.h) * 2 - 1;
      camera.projectionMatrix.elements[8] = -nx;
      camera.projectionMatrix.elements[9] = -ny;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
    camera.updateMatrixWorld();
    invViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
  };

  // Warm-up compiles the world's programs before its first frame (gfx.compile).
  const unregister = gfx.compiler(() => {
    encoder?.prepare(scene);
    // three compiles every material under the scene, hidden objects included
    gfx.renderer.compile(scene, camera);
  });

  Object.defineProperty(world, 'target', { get: getTarget, enumerable: true });
  return Object.assign(world, {
    scene,
    camera,
    focus: null,
    draw() {
      syncCamera();
      const target = getTarget();
      if (encoder) encoder.draw(gfx, scene, camera, target, clearEnc);
      else gfx.draw(scene, camera, target, { color: clear, label: 'world' });
      for (const p of passes) {
        const u = p.uniforms;
        u.tScene!.value = target.texture;
        u.tDepth!.value = target.depthTexture;
        (u.uCamPos!.value as Vector3).copy(camera.position);
        u.uNear!.value = camera.near;
        u.uFar!.value = camera.far;
      }
    },
    pass(fragment, uniforms = {}, options) {
      const p = gfx.pass(
        fragment,
        { tScene: null, tDepth: null, uInvViewProj: invViewProj, uCamPos: new Vector3(), uNear: camera.near, uFar: camera.far, ...uniforms },
        options,
      );
      passes.add(p);
      const dispose = p.dispose.bind(p);
      p.dispose = () => {
        passes.delete(p);
        dispose();
      };
      return p;
    },
    project(p, out = new Vector3()) {
      syncCamera();
      out.copy(p).project(camera);
      const vw = o.view;
      if (!vw) return out;
      const z = out.z;
      return out.set(vw.x0 + ((out.x + 1) / 2) * vw.w, vw.y0 + ((1 - out.y) / 2) * vw.h, z);
    },
    shots(s, base, list, drift = 0) {
      pose.pos.set(...(base.pos ?? [0, 0, 5]));
      pose.look.set(...(base.look ?? [0, 0, 0]));
      pose.fov = base.fov ?? camera.fov;
      pose.roll = base.roll ?? 0;
      for (const sh of list) {
        const len = s.durs[sh.beat] ?? 0;
        const k = s.k(sh.beat, sh.from ?? 0, sh.to ?? len, sh.ease ?? easing.io3);
        if (k <= 0) continue;
        if (sh.pos) pose.pos.lerp(v.set(...sh.pos), k);
        if (sh.look) pose.look.lerp(v.set(...sh.look), k);
        if (sh.fov !== undefined) pose.fov = lerp(pose.fov, sh.fov, k);
        if (sh.roll !== undefined) pose.roll = lerp(pose.roll, sh.roll, k);
      }
      camera.position.copy(pose.pos);
      if (drift > 0 && !s.reduced) {
        const t = s.t;
        camera.position.x += drift * Math.sin(t * 0.21);
        camera.position.y += drift * 0.6 * Math.sin(t * 0.17 + 1.3);
        camera.position.z += drift * 0.4 * Math.sin(t * 0.13 + 2.1);
      }
      look.copy(pose.look);
      camera.up.set(Math.sin(pose.roll), Math.cos(pose.roll), 0);
      camera.lookAt(look);
      camera.fov = pose.fov;
    },
    dispose() {
      unregister();
      for (const p of [...passes]) p.dispose();
      encoder?.dispose();
      if (own) gfx.free(own);
      lease?.dispose();
    },
  } satisfies Omit<World, 'target'>) as World;
}

// ---------- msaaEncode ----------

interface Encoder {
  draw(gfx: Gfx, scene: Scene, camera: PerspectiveCamera, target: RenderTarget, clear: Rgba): void;
  /** Patch every opaque material under `scene` (hidden ones too), for compiling ahead. */
  prepare(scene: Scene): void;
  dispose(): void;
}

const encodeRgba = (c: Rgba): Rgba => {
  const m = 1 + Math.max(0, c[0], c[1], c[2]);
  return [Math.max(0, c[0]) / m, Math.max(0, c[1]) / m, Math.max(0, c[2]) / m, c[3]];
};

/** Opaque = replaces what is under it (the encode is exact for it); everything blended draws later in linear light. */
const isOpaque = (m: Material) => !m.transparent && (m.blending === NormalBlending || m.blending === NoBlending);

const MAIN = /\bvoid\s+main\s*\(\s*(?:void)?\s*\)/;
const OUTPUT = /(?:layout\s*\([^)]*\)\s*)?\bout\s+(?:(?:highp|mediump|lowp)\s+)?vec4\s+(\w+)\s*;/;
const patched = new WeakSet<Material>();
const warned = new WeakSet<Material>();

/** Rename the shader's main and wrap it: run it, then encode what it wrote. */
function encodeFragment(src: string, m: Material): string {
  if (!MAIN.test(src)) {
    if (!warned.has(m)) {
      warned.add(m);
      console.warn(`[world] msaaEncode: no main() in the fragment shader of material "${m.name || m.type}"; its colour is not encoded (wrong brightness)`);
    }
    return src;
  }
  // GLSL3 raw shaders declare their output; three's built-in materials write gl_FragColor (#defined to its output).
  const out = OUTPUT.exec(src)?.[1] ?? 'gl_FragColor';
  return `${src.replace(MAIN, 'void worldMain_()')}\n${msaaGlsl}\nvoid main() {\n  worldMain_();\n  ${out}.rgb = msaaEncode(${out}.rgb);\n}\n`;
}

function patchEncode(m: Material): void {
  if (patched.has(m)) return;
  patched.add(m);
  const before = m.onBeforeCompile; // may be the prototype's (shader hot reload records materials there)
  const key = m.customProgramCacheKey;
  m.onBeforeCompile = function (this: Material, shader: WebGLProgramParametersWithUniforms, renderer: WebGLRenderer) {
    before.call(this, shader, renderer);
    shader.fragmentShader = encodeFragment(shader.fragmentShader, this);
  };
  m.customProgramCacheKey = function (this: Material) {
    return `${key.call(this)}|msaa-encode`;
  };
  m.needsUpdate = true;
}

const DECODE_VERT = `precision highp float;
in vec2 position;
void main() { gl_Position = vec4(position, 0., 1.); }`;

const DECODE_FRAG = `precision highp float;
precision highp sampler2D;
uniform sampler2D tSrc;
out vec4 o;
${msaaGlsl}
void main() {
  vec4 c = texelFetch(tSrc, ivec2(gl_FragCoord.xy), 0);
  o = vec4(msaaDecode(c.rgb), c.a);
}`;

function createEncoder(renderer: WebGLRenderer): Encoder | null {
  // With render-to-texture MSAA the resolved texture is the attachment itself:
  // decoding it in place would be a feedback loop. Fall back to a plain resolve.
  if (renderer.extensions.has('WEBGL_multisampled_render_to_texture')) {
    console.warn('[world] msaaEncode is off: WEBGL_multisampled_render_to_texture resolves in place');
    return null;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2));
  geo.boundingSphere = new Sphere(new Vector3(), 1e6);
  // Transparent so three draws it with the blended objects, first (renderOrder),
  // over the opaque part already resolved. It reads the resolved texture and
  // writes every sample of the multisampled colour buffer (another attachment:
  // no feedback loop); the multisampled depth stays for the blended objects.
  const mat = new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: DECODE_VERT,
    fragmentShader: DECODE_FRAG,
    uniforms: { tSrc: { value: null } },
    transparent: true,
    blending: NoBlending,
    depthTest: false,
    depthWrite: false,
  });
  const decode = new Mesh(geo, mat);
  decode.frustumCulled = false;
  decode.renderOrder = -1e9;
  decode.matrixAutoUpdate = false;

  const opaque = new Set<Material>();
  const blended = new Set<Material>();
  const sort = (obj: Object3D) => {
    const m = (obj as Mesh).material as Material | Material[] | undefined;
    if (!m) return;
    for (const x of Array.isArray(m) ? m : [m]) {
      if (!x.visible) continue; // hidden by the scene: stays hidden
      (isOpaque(x) ? opaque : blended).add(x);
    }
  };
  const hide = (set: Set<Material>, hidden: boolean) => {
    for (const m of set) m.visible = !hidden;
  };

  return {
    prepare(scene) {
      scene.traverse((obj) => {
        const m = (obj as Mesh).material as Material | Material[] | undefined;
        if (!m) return;
        for (const x of Array.isArray(m) ? m : [m]) if (isOpaque(x)) patchEncode(x);
      });
    },
    draw(gfx, scene, camera, target, clear) {
      opaque.clear();
      blended.clear();
      scene.traverseVisible(sort);
      for (const m of opaque) patchEncode(m);
      // 1. opaque, encoded; three resolves its colour into target.texture (depth is
      //    resolved once, after part 2: nothing reads it in between)
      hide(blended, true);
      target.resolveDepthBuffer = false;
      try {
        gfx.draw(scene, camera, target, { color: clear, label: 'world' });
      } finally {
        hide(blended, false);
        target.resolveDepthBuffer = true;
      }
      // 2. decode into the multisampled buffer, then everything blended, in linear light
      mat.uniforms.tSrc!.value = target.texture;
      hide(opaque, true);
      scene.add(decode);
      try {
        gfx.draw(scene, camera, target, { clear: false, label: 'world:blend' });
      } finally {
        scene.remove(decode);
        hide(opaque, false);
      }
    },
    dispose() {
      mat.dispose();
      geo.dispose();
    },
  };
}

export interface TextureOptions {
  /** Colour data (albedo, emission): decoded from sRGB by the GPU. Default false (raw data). */
  srgb?: boolean;
  /** Wrap horizontally (equirectangular maps) — default true. */
  repeatX?: boolean;
  /** Mipmaps + trilinear filtering (default true). */
  mips?: boolean;
  /** Anisotropic filtering (default 8, clamped to the device). */
  anisotropy?: number;
  /**
   * Share one texture between every load of the same URL with the same options
   * (default true): one decode, one copy in GPU memory. Do not change a shared
   * texture's sampling settings; pass false for a private one to modify.
   * Disposing a shared texture is safe: three uploads it again on its next use.
   */
  shared?: boolean;
}

/** Shared textures per renderer, by URL and options. */
const textureCache = new WeakMap<WebGLRenderer, Map<string, Promise<Texture>>>();

/**
 * Load an image (an inlined `?url` import in builds) as a texture. Await it in
 * a scene's `init()`; after a context restore set `needsUpdate = true` again.
 * Loads of the same URL and options share one texture (see `shared`).
 */
export function loadTexture(gfx: Gfx, url: string, o: TextureOptions = {}): Promise<Texture> {
  if (o.shared === false) return decodeTexture(gfx, url, o);
  let cache = textureCache.get(gfx.renderer);
  if (!cache) textureCache.set(gfx.renderer, (cache = new Map()));
  const key = `${o.srgb ? 1 : 0}${o.repeatX === false ? 0 : 1}${o.mips === false ? 0 : 1}${o.anisotropy ?? 8}|${url}`;
  let p = cache.get(key);
  if (!p) {
    p = decodeTexture(gfx, url, o);
    cache.set(key, p);
    p.catch(() => cache.delete(key)); // a failed load may be retried
  }
  return p;
}

async function decodeTexture(gfx: Gfx, url: string, o: TextureOptions): Promise<Texture> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const tex = new Texture(img);
  tex.colorSpace = o.srgb ? SRGBColorSpace : NoColorSpace;
  tex.wrapS = o.repeatX === false ? ClampToEdgeWrapping : RepeatWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  const mips = o.mips !== false;
  tex.generateMipmaps = mips;
  tex.minFilter = mips ? LinearMipmapLinearFilter : LinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = Math.min(o.anisotropy ?? 8, gfx.renderer.capabilities.getMaxAnisotropy());
  tex.needsUpdate = true;
  return tex;
}
