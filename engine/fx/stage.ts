// A 3D stage inside a transition: a full engine world (engine materials, lights,
// shadows, instance sets, planets, glTF models — engine/fx/gltf.ts) that the
// transition owns and draws between the scenes, then lays over A, B or its own
// mix of them. Its camera can ride on either scene's camera (or a blend of the
// two), so an object placed in a scene's world coordinates appears in that
// scene, in front of what is nearer the lens and hidden behind what is not
// (the scene's 'hdr' handoff carries its depth).
//
//   create({ gfx, view, fx }) {
//     const stage = createStage({ gfx, view }, { lights: 'space' });
//     const probe = buildProbe(stage.world);              // meshes with stage.world.mat.pbr(...)
//     stage.world.scene.add(probe);
//     return {
//       render({ A, B, out, p, handoff }) {
//         stage.follow(handoff, p);                         // A's camera at 0, B's at 1 (whatever exists)
//         probe.position.lerpVectors(from, to, p);
//         const base = fx.mix?.(A, B, p) ?? (p < .5 ? A : B);
//         stage.render(base, out, handoff, { occlude: p < .5 ? 'a' : 'b' });
//       },
//       dispose: () => stage.dispose(),
//     };
//   }
//
// The stage world is linear HDR like a scene's; `render` exposes and tone maps
// it the way a post chain does (exposure: the scene's own, from its 'hdr'
// handoff, unless given) so its objects sit in the scene's light. Occlusion
// needs the stage camera to follow that side exactly (`follow(handoff, side)`).
import { PerspectiveCamera, Quaternion, Vector2, type Texture } from 'three';
import type { Gfx, Pass, RenderTarget } from '../gfx/gfx';
import type { View } from '../gfx/view';
import { createWorld, type World, type WorldOptions } from '../gfx/world';
import type { LightPreset } from '../world/lights';
import type { Fx } from './fx';
import type { HandoffCameraValue, HandoffReader, Side } from './handoff';
import frag from './shaders/stage.frag.glsl';

export interface StageOptions extends Pick<WorldOptions, 'fov' | 'near' | 'far' | 'samples' | 'scale' | 'msaaEncode'> {
  /** Light preset of the stage world (default 'studio'; false: set world.lights yourself). */
  lights?: LightPreset | false;
}

export interface StageRenderOptions {
  /** Hide stage objects behind this side's own geometry (needs its 'hdr' depth and `follow(handoff, side)`). */
  occlude?: Side | null;
  /** Linear exposure multiplier (default: the occluding or nearer side's chain exposure, else 1). */
  exposure?: number;
  /** Fade the whole stage (0..1, default 1). */
  opacity?: number;
  tonemap?: 'agx' | 'aces' | 'soft' | 'none';
}

export interface Stage {
  /** The stage's own world: add meshes, lights, shadows, planets, models to it. */
  readonly world: World;
  readonly camera: PerspectiveCamera;
  /**
   * Put the stage camera where a scene's camera is: side 'a' or 'b', or a blend
   * t (0 = A's camera, 1 = B's: position and fov interpolated, orientation
   * slerped; one side only if only one has a world). Returns the side whose
   * camera was used (the nearer one for a blend), or null if neither has one
   * (the camera keeps the pose you gave it).
   */
  follow(handoff: HandoffReader, at: Side | number): Side | null;
  /** Draw the stage world (call after posing everything); `render` calls it. */
  draw(): void;
  /** Lay the last draw over `base` into `out`. */
  composite(base: RenderTarget | Texture, out: RenderTarget, handoff: HandoffReader | null, o?: StageRenderOptions): void;
  /** draw() + composite(). */
  render(base: RenderTarget | Texture, out: RenderTarget, handoff: HandoffReader | null, o?: StageRenderOptions): void;
  dispose(): void;
}

const TONEMAP = { agx: 0, aces: 1, soft: 2, none: 3 } as const;

const qa = new Quaternion();
const qb = new Quaternion();

export function createStage(ctx: { gfx: Gfx; view?: View; fx?: Fx }, o: StageOptions = {}): Stage {
  const { gfx } = ctx;
  const world = createWorld(gfx, {
    fov: o.fov ?? 35,
    near: o.near ?? 0.05,
    far: o.far ?? 2000,
    samples: o.samples ?? 4,
    scale: o.scale,
    msaaEncode: o.msaaEncode,
    background: [0, 0, 0, 0],
    view: ctx.view,
  });
  if (o.lights !== false) world.lights.preset(o.lights ?? 'studio');
  let pass: Pass | null = null;
  let drawn = false;

  const pose = (c: HandoffCameraValue) => {
    world.camera.position.copy(c.pos);
    world.camera.quaternion.copy(c.quat);
    world.camera.fov = c.fov;
    // the scene's lens shift too (its subject off centre), when the stage can do it
    if (ctx.view) world.focus = c.world.focus;
  };

  const api: Stage = {
    world,
    camera: world.camera,
    follow(handoff, at) {
      const ca = handoff.get('camera', 'a');
      const cb = handoff.get('camera', 'b');
      if (typeof at === 'string') {
        const c = at === 'a' ? ca : cb;
        if (!c) return null;
        pose(c);
        return at;
      }
      if (ca && cb) {
        const t = Math.min(1, Math.max(0, at));
        world.camera.position.lerpVectors(ca.pos, cb.pos, t);
        world.camera.quaternion.copy(qa.copy(ca.quat).slerp(qb.copy(cb.quat), t));
        world.camera.fov = ca.fov + (cb.fov - ca.fov) * t;
        if (ctx.view) {
          const fa = ca.world.focus ?? [960, 540];
          const fb = cb.world.focus ?? [960, 540];
          world.focus = [fa[0] + (fb[0] - fa[0]) * t, fa[1] + (fb[1] - fa[1]) * t];
        }
        return t < 0.5 ? 'a' : 'b';
      }
      const c = ca ?? cb;
      if (!c) return null;
      pose(c);
      return ca ? 'a' : 'b';
    },
    draw() {
      world.camera.updateProjectionMatrix();
      world.camera.updateMatrixWorld();
      world.draw();
      drawn = true;
    },
    composite(base, out, handoff, ro = {}) {
      pass ??= gfx.pass(
        frag,
        {
          tBase: null,
          tStage: null,
          tStageDepth: null,
          tSceneDepth: null,
          uExposure: 1,
          uOpacity: 1,
          uStageNF: new Vector2(),
          uSceneNF: new Vector2(1, 2),
          uOcclude: 0,
          uTonemap: 0,
        },
        { label: 'stage' },
      );
      const u = pass.uniforms;
      const side = ro.occlude ?? null;
      const hdr = side && handoff ? handoff.get('hdr', side) : null;
      const occ = !!(hdr?.depth && hdr.near !== undefined && hdr.far !== undefined);
      u.tBase!.value = (base as RenderTarget).isWebGLRenderTarget ? (base as RenderTarget).texture : base;
      u.tStage!.value = drawn ? world.target.texture : null;
      u.tStageDepth!.value = world.target.depthTexture;
      u.tSceneDepth!.value = occ ? hdr!.depth : null;
      (u.uStageNF!.value as Vector2).set(world.camera.near, world.camera.far);
      if (occ) (u.uSceneNF!.value as Vector2).set(hdr!.near!, hdr!.far!);
      u.uOcclude!.value = occ ? 1 : 0;
      const ex = ro.exposure ?? hdr?.exposure ?? (handoff ? (handoff.get('hdr', 'a')?.exposure ?? handoff.get('hdr', 'b')?.exposure) : undefined) ?? 1;
      u.uExposure!.value = ex;
      u.uOpacity!.value = drawn ? (ro.opacity ?? 1) : 0;
      u.uTonemap!.value = TONEMAP[ro.tonemap ?? 'agx'];
      pass.render(out);
    },
    render(base, out, handoff, ro) {
      api.draw();
      api.composite(base, out, handoff, ro);
    },
    dispose() {
      pass?.dispose();
      world.dispose();
    },
  };
  return api;
}
