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
// World core (engine/world): world.instances() for tens of thousands of objects
// with chunk culling and LOD, world.rig() for camera paths, track() for objects,
// world.layer() for depth ranges too wide for one camera, world.origin for
// coordinates too large for float32 (camera-relative rendering).
//
// Light and materials (engine/world, stage 14): world.lights (directional,
// point and sphere lights, environment, fog, presets), world.mat (pbr and
// custom materials on the engine's GLSL), world.shadows() (a static map or
// cascades for the first directional light, re-drawn only when it changes).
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
  Quaternion,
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
  Vector2,
  Vector3,
  type Material,
  type Object3D,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from 'three';
import type { SceneState } from '../core/beats';
import { ease as easing, lerp, type Ease } from '../core/math';
import msaaGlsl from '../shaderlib/msaa.glsl';
import volumeFrag from '../world/shaders/volume.frag.glsl';
import { createInstanceSet, type InstanceSet, type InstanceSetOptions } from '../world/instances';
import { createLights, type Lights } from '../world/lights';
import { createMaterials, type Materials } from '../world/materials';
import { createShadows, createShadowUniforms, type ShadowOptions, type Shadows, type ShadowsImpl } from '../world/shadows';
import { rigPose, rigState, type RigKey, type RigPose } from '../world/rig';
import type { Gfx, Pass, PassOptions, RenderTarget, Rgba } from './gfx';
import { addOwned, removeOwned } from './owned';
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

export interface VolumeOptions {
  /** Scattering per world unit (default 0.02). */
  density?: number;
  /** Henyey-Greenstein g, -1..1 (default 0.6: brighter towards the light). */
  anisotropy?: number;
  /** March steps (default 32; at most 128). */
  steps?: number;
  /** Longest march, world units (default: the camera's far plane). */
  maxDistance?: number;
  /** Full density below this world y, thinning above it by `falloff` per unit (default falloff 0: uniform). */
  height?: number;
  falloff?: number;
  /** Multiplies the scattered light (default white). */
  tint?: Vec3;
  /** Fraction of the resolution marched per frame (default 1/2; accumulated over frames). */
  scale?: number;
}

/** Light scattered in the air of a world (world.volume): add it over the image. */
export interface Volume {
  /** Live values; change them every frame if you like. */
  readonly params: Required<Omit<VolumeOptions, 'scale' | 'maxDistance'>> & { maxDistance: number | null };
  /** Add the scattered light into `target` (render size, e.g. chain.input), after world.draw(). */
  render(target: RenderTarget): void;
  dispose(): void;
}

/**
 * A camera pose imposed from outside the scene for one draw (World.steer):
 * transitions fly a scene's camera (engine/fx: 'camera' and 'portal' handoffs).
 * `look` (a point) or `quat` orients it; neither keeps the orientation.
 */
export interface SteerPose {
  pos: Vec3 | Vector3;
  look?: Vec3 | Vector3;
  quat?: Quaternion;
  fov?: number;
  /** Roll about the view axis, radians (with `look`). */
  roll?: number;
}

/** A depth range of its own (see World.layer). */
export interface WorldLayer {
  readonly scene: Scene;
  /** Follows the world camera's pose, fov and focus; only near/far are its own. */
  readonly camera: PerspectiveCamera;
  near: number;
  far: number;
  /** Removes the layer and disposes the instance sets added under its scene. */
  dispose(): void;
}

export interface World {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  /**
   * Render-space origin (world units, float64). Everything is drawn shifted by
   * -origin, so shaders see positions near the camera with full float32
   * precision even 10⁶ units from 0. Keep it near the camera (e.g. a rounded
   * copy of its position) when coordinates are large; default (0, 0, 0).
   * The camera, objects and `project` stay in world units; world.pass uniforms
   * (uCamPos, uInvViewProj) and positions inside shaders are relative to it.
   */
  readonly origin: Vector3;
  /** Instance sets of this world (world.instances). */
  readonly sets: readonly InstanceSet[];
  /** Depth layers (world.layer), in drawing order. */
  readonly layers: readonly WorldLayer[];
  /** Lights, environment and fog of every material made by `mat` (engine/world/lights.ts). */
  readonly lights: Lights;
  /** Material factory: pbr and custom materials lit by `lights` (engine/world/materials.ts). */
  readonly mat: Materials;
  /**
   * Shadows of lights.directional[0] (engine/world/shadows.ts) for the main
   * scene; replaces the previous ones, null turns them off. Casters set
   * castShadow (meshes, InstanceSets).
   */
  shadows(options: ShadowOptions | null): Shadows | null;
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
  /** Render into `target` (clears first): layers, then the main scene; culls instance sets for the camera. */
  draw(): void;
  /**
   * Draw the next `draw()` from this pose instead of the camera's (null: cancel).
   * Used once: the camera itself is left as the scene posed it, so the scene's
   * own logic, `project` and the next frame are unaffected. Transitions call it
   * every frame they steer (TransitionInstance.before).
   */
  steer(pose: SteerPose | null): void;
  /** Distance from the camera to its look target as shots / rig last posed it (null: unknown). */
  readonly lookDist: number | null;
  /**
   * Many objects from a few meshes, culled by chunk and drawn with screen-size
   * LOD (engine/world/instances.ts). Added to `parent` (default: the scene; a
   * layer's scene puts it in that layer). Disposed with the world.
   */
  instances(options: InstanceSetOptions, parent?: Object3D): InstanceSet;
  /**
   * A scene drawn behind the main one with its own near/far (the depth buffer
   * is cleared in between): a galaxy 10⁶ units away behind a cockpit 0.1 units
   * from the eye. Layers draw in creation order; tDepth holds the main scene's
   * depth only.
   */
  layer(options: { near: number; far: number }): WorldLayer;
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
   * Volumetric light: the world's lights scattered by the air up to the first
   * surface, the first directional light shadowed by world.shadows (light
   * shafts). Marched at half resolution and accumulated over frames (a
   * temporal pass); add it after draw(): `vol.render(chain.input)`.
   */
  volume(options?: VolumeOptions): Volume;
  /**
   * Pose the camera from beat progress: start at `base`, blend towards each shot
   * in order. A slow handheld drift (`drift` world units) is added unless the
   * viewer asked for reduced motion.
   */
  shots(s: SceneState, base: Pose, shots: readonly Shot[], drift?: number): void;
  /**
   * Pose the camera on a smooth curve through key poses (engine/world/rig.ts):
   * no kink at a key, unlike shots. Same drift as shots.
   */
  rig(s: SceneState, base: RigPose, keys: readonly RigKey[], drift?: number): void;
  dispose(): void;
}

const v = new Vector3();

/**
 * What post chains need from a world's last draw (post.ts: TAA, AO, DOF,
 * motion blur). The reprojection matrices map clip space of this draw without
 * its TAA jitter (pixel centres) to clip space elsewhen; they are built in
 * world space with float64, so `origin` cancels out.
 */
export interface WorldView {
  /** Depth of the last draw (world.target.depthTexture), null before the first. */
  readonly depth: Texture | null;
  /** gfx.temporal.frame of the last draw: the depth is only valid in that frame (a transient target). */
  readonly frame: number;
  /** Projection of the last draw, jitter included, and its inverse (view space of the main camera). */
  readonly proj: Matrix4;
  readonly invProj: Matrix4;
  /** clip(this draw) -> clip(the previous draw), both without jitter (pixel centres); identity when there was none. */
  readonly reproj: Matrix4;
  /** Distance from the camera to its look target (shots, rig), for depth of field; null if unknown. */
  readonly lookDist: number | null;
  /**
   * clip(this draw) -> clip(`seconds` earlier), extrapolated from the camera
   * of the last two logic steps (not frames: seeks and captures reproduce it).
   * False when the camera did not move.
   */
  motion(seconds: number, out: Matrix4): boolean;
  /** A post chain draws this world with TAA when `wants()` says so: the projection is jittered then. */
  link(wants: () => boolean): () => void;
}

const views = new WeakMap<World, WorldView>();

/** Dev inspector's free camera: draws a world from this pose instead of its own (dev builds only). */
const devPoses = new WeakMap<World, SteerPose>();

/**
 * Dev builds: draw every frame of `world` from `pose` (null: its own camera again),
 * over transitions' steering too. The camera object keeps the scene's pose, so
 * scene logic, `project` and copied shots are unaffected (engine/dev/inspector.ts).
 */
export function devSteer(world: World, pose: SteerPose | null): void {
  if (!import.meta.env.DEV) return;
  if (pose) devPoses.set(world, pose);
  else devPoses.delete(world);
}


/** The post-chain view of a world (see WorldView). */
export function worldView(world: World): WorldView {
  const v = views.get(world);
  if (!v) throw new Error('not a world made by createWorld');
  return v;
}

function clearDepth(gfx: Gfx, target: RenderTarget): void {
  gfx.renderer.setRenderTarget(target);
  gfx.renderer.clear(false, true, false);
}

export function createWorld(gfx: Gfx, o: WorldOptions = {}): World {
  const scene = new Scene();
  const camera = new PerspectiveCamera(o.fov ?? 35, 16 / 9, o.near ?? 0.05, o.far ?? 500);
  const samples = o.samples ?? 4;
  const targetOpts = { type: 'half', samples, depthTexture: true, scale: o.scale, label: 'world' } as const;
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
  const rigOut = rigState();
  const origin = new Vector3();
  const sets: InstanceSet[] = [];
  const layers: WorldLayer[] = [];
  const shifted: Object3D[] = [];
  const lights = createLights();
  const shadowUniforms = createShadowUniforms();
  const shared = { ...lights.uniforms, ...shadowUniforms };
  const mat = createMaterials(shared);
  let shadow: ShadowsImpl | null = null;
  /** What the scene asked for; `shadow` is that under the quality caps (gfx.profile: shadows, shadowSize). */
  let shadowWant: ShadowOptions | null = null;
  let shadowKey = '';
  let shadowRenders = 0;
  const syncShadow = () => {
    if (!shadowWant) return;
    gfx.use('shadows');
    gfx.use('shadowSize');
    const cap = gfx.profile;
    const want = shadowWant;
    const mode = cap.shadows === 'off' ? null : want.mode === 'csm' && cap.shadows === 'csm' ? 'csm' : 'static';
    const size = Math.min(Math.max(64, Math.floor(want.size ?? 2048)), cap.shadowSize);
    const key = mode ? `${mode}:${size}` : 'off';
    if (key === shadowKey) return;
    shadowKey = key;
    if (shadow) shadowRenders += shadow.renders;
    shadow?.dispose();
    shadow = mode ? createShadows(gfx, shadowUniforms, new Set(Object.values(shared)), { ...want, mode, size }) : null;
  };
  /** The scene's handle: survives the map being rebuilt under other caps. */
  const shadowFacade: Shadows = {
    get mode() {
      return shadow?.mode ?? shadowWant?.mode ?? 'static';
    },
    get size() {
      return shadow?.size ?? 0;
    },
    get cascades() {
      return shadow?.cascades ?? 0;
    },
    get renders() {
      return shadowRenders + (shadow?.renders ?? 0);
    },
    get map() {
      return shadow?.map as Shadows['map'];
    },
    invalidate() {
      shadow?.invalidate();
    },
    dispose() {
      shadowWant = null;
      shadowKey = '';
      shadow?.dispose();
      shadow = null;
    },
  };

  const world: World = {} as World;
  if (gfx.owner) addOwned(gfx.owner, world);
  /** Pose for the next draw only (steer), and the camera's own pose kept meanwhile. */
  let steering: SteerPose | null = null;
  const kept = { pos: new Vector3(), quat: new Quaternion(), up: new Vector3(), fov: 35 };
  const steerTo = new Vector3();

  // ---- post-chain view: jitter, reprojection, camera motion (WorldView) ----
  const clock = gfx.temporal;
  const jitterWanted = new Set<() => boolean>();
  const jit = { cell: new Vector2(), h: new Vector2() };
  const vpDraw = new Matrix4(); // world space, unjittered, this draw
  const vpPrev = new Matrix4(); // the same for the previous draw
  const vpDrawInv = new Matrix4();
  let prevFrame = -2;
  /** Camera at the last logic steps (world space, unjittered view-projection). */
  const snaps: { t: number; vp: Matrix4 }[] = [];
  let snapEpoch = -1;
  const view = {
    depth: null as Texture | null,
    frame: -1,
    proj: new Matrix4(),
    invProj: new Matrix4(),
    reproj: new Matrix4(),
    lookDist: null as number | null,
    motion(seconds: number, out: Matrix4): boolean {
      const s1 = snaps[snaps.length - 1];
      if (!s1 || seconds <= 0) return false;
      // the step before, at least half a 60 Hz step back (a seek may end with a sliver of a step)
      let s0: { t: number; vp: Matrix4 } | undefined;
      for (let i = snaps.length - 2; i >= 0 && !s0; i--) if (s1.t - snaps[i]!.t >= 1 / 120) s0 = snaps[i];
      if (!s0) return false;
      const k = seconds / (s1.t - s0.t);
      const a = s0.vp.elements;
      const b = s1.vp.elements;
      const d = vpDraw.elements;
      const e = out.elements;
      let moved = 0;
      for (let i = 0; i < 16; i++) {
        moved = Math.max(moved, Math.abs(a[i]! - b[i]!));
        e[i] = d[i]! + (a[i]! - b[i]!) * k;
      }
      if (moved < 1e-9) return false;
      out.multiply(vpDrawInv); // from pixel centres, as the reprojection
      return true;
    },
    link(wants: () => boolean) {
      jitterWanted.add(wants);
      return () => void jitterWanted.delete(wants);
    },
  } satisfies WorldView;
  views.set(world, view);
  const unTick = gfx.onTick((t) => {
    if (snapEpoch !== clock.epoch) {
      snapEpoch = clock.epoch;
      snaps.length = 0;
    }
    fit(camera, gfx.size.x / Math.max(1, gfx.size.y));
    const s = snaps.length >= 4 ? snaps.shift()! : { t: 0, vp: new Matrix4() };
    s.t = t;
    s.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    snaps.push(s);
  });

  /** Aspect and focus shift of `cam` for the current target (or the given aspect). */
  const fit = (cam: PerspectiveCamera, aspect?: number) => {
    if (aspect === undefined) {
      const target = getTarget();
      aspect = target.width / Math.max(1, target.height);
    }
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    const f = world.focus;
    if (f && o.view) {
      const vw = o.view;
      const nx = ((f[0] - vw.x0) / vw.w) * 2 - 1;
      const ny = (1 - (f[1] - vw.y0) / vw.h) * 2 - 1;
      cam.projectionMatrix.elements[8] = -nx;
      cam.projectionMatrix.elements[9] = -ny;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }
    cam.updateMatrixWorld();
  };
  const syncCamera = () => {
    fit(camera);
    invViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
  };
  /** The camera that draws `obj`: the main one, or its layer's. */
  const cameraOf = (obj: Object3D): PerspectiveCamera => {
    let top = obj;
    while (top.parent) top = top.parent;
    return layers.find((l) => l.scene === top)?.camera ?? camera;
  };
  /** Move scenes and cameras by -origin for the draw, and back. */
  const shift = (on: boolean) => {
    if (on) {
      if (origin.lengthSq() === 0) return;
      for (const obj of [scene, camera, ...layers.flatMap((l) => [l.scene, l.camera])]) {
        obj.position.sub(origin);
        obj.updateMatrixWorld();
        shifted.push(obj);
      }
    } else {
      for (const obj of shifted) {
        obj.position.add(origin);
        obj.updateMatrixWorld();
      }
      shifted.length = 0;
    }
  };

  // Context restored: three re-creates textures from their next use; instance
  // data must then go up whole, not as the rows changed since.
  const canvas = gfx.renderer.domElement;
  const onRestored = () => {
    for (const set of sets) set.restore();
    lights.restore();
    shadow?.invalidate();
  };
  canvas.addEventListener('webglcontextrestored', onRestored);

  // Warm-up compiles the world's programs before its first frame (gfx.compile).
  const unregister = gfx.compiler(() => {
    lights.update(gfx.renderer, origin); // builds the environment now rather than in the first frame
    for (const set of sets) set.bake(gfx.renderer);
    for (const [sc, cam] of [[scene, camera] as const, ...layers.map((l) => [l.scene, l.camera] as const)]) {
      encoder?.prepare(sc);
      // three compiles every material under the scene, hidden objects included
      gfx.renderer.compile(sc, cam);
    }
    syncShadow();
    shadow?.compile(scene);
  });

  /** The draw itself (world.draw wraps it with a steered pose). */
  const drawNow = () => {
    syncCamera();
    const target = getTarget();
    vpDraw.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    let jitter = false;
    for (const wants of jitterWanted) jitter ||= wants();
    for (const l of layers) {
      const c = l.camera;
      c.position.copy(camera.position);
      c.quaternion.copy(camera.quaternion);
      c.fov = camera.fov;
      c.near = l.near;
      c.far = l.far;
      fit(c);
    }
    shift(true);
    try {
      // in render space from here on: lights, the shadow map, culling, the draws
      lights.update(gfx.renderer, origin);
      syncShadow();
      if (shadow) {
        shadow.render(
          scene,
          camera,
          sets.filter((set) => cameraOf(set.root) === camera),
          lights.directional[0],
        );
      }
      for (const set of sets) set.bake(gfx.renderer); // impostor atlases not baked yet (normally warm-up did it)
      if (sets.length) {
        gfx.profiler.push('world:cull');
        // quality: each unit of LOD bias halves the sizes the level choice sees (sets with levels only)
        const bias = 2 ** -gfx.profile.lodBias;
        for (const set of sets) {
          const lods = set.stats.drawn.length > 1;
          if (lods) gfx.use('lodBias');
          set.prepare(cameraOf(set.root), target.height, lods ? bias : 1);
        }
        gfx.profiler.pop();
      }
      // TAA: shift the projection by this frame's sub-pixel jitter (after shadows and culling,
      // which must not see it: cascades would re-render every frame)
      if (jitter) {
        clock.jitter(1, jit);
        for (const c of [camera, ...layers.map((l) => l.camera)]) {
          const e = c.projectionMatrix.elements;
          e[8]! += (2 * jit.h.x) / target.width;
          e[9]! += (2 * jit.h.y) / target.height;
          c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
        }
      }
      view.proj.copy(camera.projectionMatrix);
      view.invProj.copy(camera.projectionMatrixInverse);
      const order = [...layers.map((l) => [l.scene, l.camera] as const), [scene, camera] as const];
      order.forEach(([sc, cam], i) => {
        const first = i === 0;
        if (encoder) encoder.draw(gfx, sc, cam, target, first ? clearEnc : null);
        else {
          if (!first) clearDepth(gfx, target);
          gfx.draw(sc, cam, target, first ? { color: clear, label: 'world' } : { clear: false, label: 'world' });
        }
      });
      // passes reconstruct render-space positions (from the depth as drawn: jitter included)
      if (shifted.length || jitter) invViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
      // Reprojection for temporal passes and TAA, in world space, between the frames without their
      // jitter: histories hold pixel centres, so a still camera maps every pixel onto itself (with the
      // jitter in it, the history would be resampled a fraction of a pixel off every frame and blur).
      vpDrawInv.copy(vpDraw).invert();
      if (prevFrame === clock.frame - 1) view.reproj.multiplyMatrices(vpPrev, vpDrawInv);
      else view.reproj.identity();
      vpPrev.copy(vpDraw);
      prevFrame = clock.frame;
      view.depth = target.depthTexture;
      view.frame = clock.frame;
      for (const p of passes) {
        const u = p.uniforms;
        u.tScene!.value = target.texture;
        u.tDepth!.value = target.depthTexture;
        (u.uCamPos!.value as Vector3).copy(camera.position);
        u.uNear!.value = camera.near;
        u.uFar!.value = camera.far;
      }
    } finally {
      shift(false);
    }
  };

  Object.defineProperty(world, 'target', { get: getTarget, enumerable: true });
  Object.defineProperty(world, 'lookDist', { get: () => view.lookDist, enumerable: true });
  return Object.assign(world, {
    scene,
    camera,
    focus: null,
    origin,
    sets,
    layers,
    lights,
    mat,
    steer(pose) {
      steering = pose;
    },
    draw() {
      const steered = (import.meta.env.DEV ? devPoses.get(world) : undefined) ?? steering;
      steering = null;
      if (steered) {
        kept.pos.copy(camera.position);
        kept.quat.copy(camera.quaternion);
        kept.up.copy(camera.up);
        kept.fov = camera.fov;
        const p = steered.pos;
        if (p instanceof Vector3) camera.position.copy(p);
        else camera.position.set(p[0], p[1], p[2]);
        if (steered.quat) camera.quaternion.copy(steered.quat);
        else if (steered.look) {
          const l = steered.look;
          if (l instanceof Vector3) steerTo.copy(l);
          else steerTo.set(l[0], l[1], l[2]);
          const r = steered.roll ?? 0;
          camera.up.set(Math.sin(r), Math.cos(r), 0);
          camera.lookAt(steerTo);
        }
        if (steered.fov !== undefined) camera.fov = steered.fov;
      }
      try {
        drawNow();
      } finally {
        if (steered) {
          camera.position.copy(kept.pos);
          camera.quaternion.copy(kept.quat);
          camera.up.copy(kept.up);
          camera.fov = kept.fov;
          camera.updateProjectionMatrix();
          camera.updateMatrixWorld();
        }
      }
    },
    instances(opts, parent = scene) {
      const set = createInstanceSet(opts, gfx.renderer.capabilities.maxTextureSize);
      parent.add(set.root);
      sets.push(set);
      const dispose = set.dispose.bind(set);
      set.dispose = () => {
        const i = sets.indexOf(set);
        if (i >= 0) sets.splice(i, 1);
        dispose();
      };
      return set;
    },
    shadows(so) {
      shadowFacade.dispose();
      if (!so) return null;
      shadowWant = { ...so };
      shadowRenders = 0;
      syncShadow();
      return shadowFacade;
    },
    layer(lo) {
      const l: WorldLayer = {
        scene: new Scene(),
        camera: new PerspectiveCamera(camera.fov, camera.aspect, lo.near, lo.far),
        near: lo.near,
        far: lo.far,
        dispose() {
          const i = layers.indexOf(l);
          if (i < 0) return;
          // its instance sets go with it (otherwise they stay culled, by the main camera)
          for (const set of [...sets]) if (cameraOf(set.root) === l.camera) set.dispose();
          layers.splice(i, 1);
        },
      };
      layers.push(l);
      return l;
    },
    pass(fragment, uniforms = {}, options) {
      const p = gfx.pass(
        fragment,
        // uReproj: a temporal pass reprojects its history with it (gfx.ts)
        { tScene: null, tDepth: null, uInvViewProj: invViewProj, uCamPos: new Vector3(), uNear: camera.near, uFar: camera.far, uReproj: view.reproj, ...uniforms },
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
    volume(vo = {}) {
      const params: Volume['params'] = {
        density: vo.density ?? 0.02,
        anisotropy: vo.anisotropy ?? 0.6,
        steps: vo.steps ?? 32,
        maxDistance: vo.maxDistance ?? null,
        height: vo.height ?? 0,
        falloff: vo.falloff ?? 0,
        tint: vo.tint ?? [1, 1, 1],
      };
      const tint = new Vector3();
      const p = world.pass(
        volumeFrag,
        { ...shared, uDensity: 0, uAnisotropy: 0, uSteps: 32, uMaxDist: 100, uHeight: 0, uFalloff: 0, uTint: tint },
        { blend: 'add', temporal: { scale: vo.scale ?? 0.5, clamp: 1.5, frames: 8 }, label: 'volume' },
      );
      const u = p.uniforms;
      return {
        params,
        render(target) {
          gfx.use('volume');
          const lvl = gfx.profile.post.volume;
          if (lvl === 0) return; // quality: no volume (additive, so nothing to fill in)
          u.uDensity!.value = params.density;
          u.uAnisotropy!.value = Math.max(-0.95, Math.min(0.95, params.anisotropy));
          u.uSteps!.value = Math.max(1, Math.min(128, Math.round(lvl === 2 ? params.steps : Math.max(8, params.steps / 2))));
          u.uMaxDist!.value = params.maxDistance ?? camera.far;
          u.uHeight!.value = params.height - origin.y; // render space
          u.uFalloff!.value = params.falloff;
          tint.set(...params.tint);
          p.render(target);
        },
        dispose() {
          p.dispose();
        },
      };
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
      view.lookDist = camera.position.distanceTo(look);
    },
    rig(s, base, keys, drift = 0) {
      rigPose(s, base, keys, camera.fov, rigOut);
      camera.position.copy(rigOut.pos);
      if (drift > 0 && !s.reduced) {
        const t = s.t;
        camera.position.x += drift * Math.sin(t * 0.21);
        camera.position.y += drift * 0.6 * Math.sin(t * 0.17 + 1.3);
        camera.position.z += drift * 0.4 * Math.sin(t * 0.13 + 2.1);
      }
      camera.up.set(Math.sin(rigOut.roll), Math.cos(rigOut.roll), 0);
      camera.lookAt(rigOut.look);
      camera.fov = rigOut.fov;
      view.lookDist = camera.position.distanceTo(rigOut.look);
    },
    dispose() {
      unregister();
      unTick();
      if (gfx.owner) removeOwned(gfx.owner, world);
      jitterWanted.clear();
      canvas.removeEventListener('webglcontextrestored', onRestored);
      shadowFacade.dispose();
      lights.dispose();
      for (const set of [...sets]) set.dispose();
      layers.length = 0;
      for (const p of [...passes]) p.dispose();
      encoder?.dispose();
      if (own) gfx.free(own);
      lease?.dispose();
    },
  } satisfies Omit<World, 'target' | 'lookDist'>) as World;
}

// ---------- msaaEncode ----------

interface Encoder {
  /**
   * Draw `scene` into `target`, clearing to `clear` (encoded); null draws over
   * what is there (a further layer): its colour is encoded again and the depth cleared.
   */
  draw(gfx: Gfx, scene: Scene, camera: PerspectiveCamera, target: RenderTarget, clear: Rgba | null): void;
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

/** Comments out of the way of the patterns below (a usage example in a comment may contain `void main()`). */
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, '');

/** Rename the shader's main and wrap it: run it, then encode what it wrote. */
function encodeFragment(source: string, m: Material): string {
  const src = stripComments(source);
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

const ENCODE_FRAG = DECODE_FRAG.replace('msaaDecode(c.rgb)', 'msaaEncode(c.rgb)');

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
  // Layers after the first: the linear result of the layers before is encoded
  // again (each sample gets the resolved value) before the next opaque part.
  const encMat = mat.clone();
  encMat.fragmentShader = ENCODE_FRAG;
  encMat.transparent = false;
  const encode = new Mesh(geo, encMat);
  encode.frustumCulled = false;
  encode.matrixAutoUpdate = false;
  const encScene = new Scene();
  encScene.add(encode);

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
      if (!clear) {
        encMat.uniforms.tSrc!.value = target.texture;
        gfx.draw(encScene, camera, target, { clear: false, label: 'world:encode' });
        clearDepth(gfx, target);
      }
      hide(blended, true);
      target.resolveDepthBuffer = false;
      try {
        gfx.draw(scene, camera, target, clear ? { color: clear, label: 'world' } : { clear: false, label: 'world' });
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
      encMat.dispose();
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
