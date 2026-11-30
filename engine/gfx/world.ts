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
import {
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  NoColorSpace,
  PerspectiveCamera,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  Texture,
  Vector3,
} from 'three';
import type { SceneState } from '../core/beats';
import { ease as easing, lerp, type Ease } from '../core/math';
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
  /** Needed for `focus` (ctx.view). */
  view?: View;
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
  /** Linear HDR colour of the last draw (resolved), with `depthTexture`. */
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
  const target = gfx.target({ type: 'half', samples: o.samples ?? 4, depthTexture: true, scale: o.scale });
  const clear = o.background ?? [0, 0, 0, 1];
  const passes = new Set<Pass>();
  const invViewProj = new Matrix4();
  const look = new Vector3();
  const pose = { pos: new Vector3(), look: new Vector3(), fov: camera.fov, roll: 0 };

  const world: World = {} as World;
  const syncCamera = () => {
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

  return Object.assign(world, {
    scene,
    camera,
    target,
    focus: null,
    draw() {
      syncCamera();
      gfx.draw(scene, camera, target, { color: clear, label: 'world' });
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
      for (const p of [...passes]) p.dispose();
      gfx.free(target);
    },
  } satisfies World);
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
}

/**
 * Load an image (an inlined `?url` import in builds) as a texture. Await it in
 * a scene's `init()`; after a context restore set `needsUpdate = true` again.
 */
export async function loadTexture(gfx: Gfx, url: string, o: TextureOptions = {}): Promise<Texture> {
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
