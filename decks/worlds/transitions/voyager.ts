// Voyager (deck transition, surface → home): a 3D transition on the engine's
// stage (engine/fx/stage.ts). The probe drifts in from below the lens, turns
// its dish to us and fills the frame; behind the dish the alien sea becomes
// our side of the sky; then the probe falls away towards the Earth, shrinking
// to a glint — the craft that took the "pale blue dot" picture, looking back.
// Stage camera: a blend of A's and B's cameras (their fov and lens shift); the
// probe is placed in that camera's frame, so it reads the same over any scene.
// A function of p (mirror reverse flies it back).
import { createStage, ease, type TransitionDef } from '@engine';
import wipeFrag from './voyager-wipe.frag.glsl';
import { Quaternion, Vector3 } from 'three';
import { buildProbe } from '../lib/probe';

// camera frame, metres: the dish (its rim 1.25 m ahead of the bus) stops ~1.9 m from the lens and
// covers the whole frame, corners too, while the sky behind it changes
const P0 = new Vector3(3.2, -1.6, -16);
const MID = new Vector3(0, 0, -3.15);
const C2 = new Vector3(-0.3, 0.1, -5);
const END = new Vector3(-1.2, 0.7, -6);
const DISH = new Vector3(0, 0, 1.25);
const DISH_R = 1.83;

/** Quadratic Bezier a → c (control b) at t. */
const bez = (a: Vector3, b: Vector3, c: Vector3, t: number, out: Vector3) =>
  out.set(0, 0, 0).addScaledVector(a, (1 - t) ** 2).addScaledVector(b, 2 * (1 - t) * t).addScaledVector(c, t * t);

const local = new Vector3();
const right = new Vector3();
const up = new Vector3();
const fwd = new Vector3();
// arriving three-quarters on (the dish and the bus's gold towards us, never the bare back), then square on
const qSide = new Quaternion()
  .setFromAxisAngle(new Vector3(0, 1, 0), 0.85)
  .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.28))
  .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.45));
const qFace = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -0.15);
const qAway = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -0.55).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.45)).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.3));
const qLocal = new Quaternion();

export const voyager: TransitionDef = {
  id: 'voyager',
  dur: 3.4,
  audio: { sound: 'pass', at: 0.48 },
  linked: { exit: [0, 0.5], enter: [0.5, 1] },
  needs: ['handoff:camera'],
  create({ gfx, view }) {
    const stage = createStage({ gfx, view }, { lights: 'space', near: 0.05, far: 4000 });
    const L = stage.world.lights;
    // a warm key (the star), a cool fill from the far side (the blue of home), an amber rim from behind
    L.directional[0]!.direction.set(0.85, 0.5, 0.6);
    L.directional[0]!.color.setRGB(1, 0.74, 0.48);
    L.directional[0]!.intensity = 5.5;
    L.sun({ direction: [-0.7, -0.3, 0.45], color: [0.3, 0.5, 1], intensity: 1.5 });
    L.sun({ direction: [-0.3, 0.6, -0.8], color: [1, 0.55, 0.25], intensity: 1.6 });
    const probe = buildProbe(stage.world);
    const baseT = gfx.target({ label: 'voyager base' });
    const wipe = gfx.pass(wipeFrag, { tA: null, tB: null, uC: [0.5, 0.5], uR: 0 }, { label: 'voyager wipe' });
    const dish = new Vector3();
    stage.world.scene.add(probe.group);
    const cam = stage.camera;
    return {
      render({ A, B, out, p, handoff }) {
        if (!stage.follow(handoff, ease.io2(p))) {
          cam.position.set(0, 0, 0);
          cam.quaternion.identity();
          cam.fov = 30;
        }
        cam.updateMatrixWorld();
        // path in the camera's frame: in (accelerating), held by the lens, then away (exponential: steady shrink)
        if (p < 0.5) {
          // in: seen whole at three-quarters, then a quick close-in (distance on a log scale) until the dish fills the lens
          const u = p / 0.5;
          const l = ease.out2(u);
          local.set(P0.x * (1 - l), P0.y * (1 - l), -Math.exp(Math.log(-P0.z) + (Math.log(-MID.z) - Math.log(-P0.z)) * ease.in2(u)));
        } else {
          const t = ease.out2((p - 0.5) / 0.5);
          bez(MID, C2, END, Math.min(1, t * 1.5), local);
          local.z = MID.z * Math.exp(t * Math.log(60));
        }
        // orientation in the camera's frame: side-on → dish to us → tilting as it goes
        if (p < 0.5) qLocal.copy(qSide).slerp(qFace, ease.io2(Math.max(0, (p / 0.5 - 0.35) / 0.65)));
        else qLocal.copy(qFace).slerp(qAway, ease.io2((p - 0.5) / 0.5));
        cam.matrixWorld.extractBasis(right, up, fwd);
        probe.group.position.copy(cam.position).addScaledVector(right, local.x).addScaledVector(up, local.y).addScaledVector(fwd, local.z);
        probe.group.quaternion.copy(cam.quaternion).multiply(qLocal);
        probe.group.rotateZ(p * 0.6);
        probe.group.updateMatrixWorld();
        // near the hold, centre the dish in the frame (the scenes' lens shift moves the centre)
        const hold = 1 - Math.min(1, Math.abs(p - 0.5) / 0.16);
        if (hold > 0) {
          dish.copy(DISH).applyMatrix4(probe.group.matrixWorld).project(cam);
          const dist = -local.z;
          const th = Math.tan((cam.fov * Math.PI) / 360);
          const k = ease.io2(hold);
          probe.group.position.addScaledVector(right, -dish.x * th * cam.aspect * dist * k).addScaledVector(up, -dish.y * th * dist * k);
          probe.group.updateMatrixWorld();
        }
        // the cut: B opens only inside the dish's silhouette, and is whole by the hold, when the dish covers the frame
        dish.copy(DISH).applyMatrix4(probe.group.matrixWorld).project(cam);
        const rimDist = Math.max(0.1, -local.z - DISH.z);
        const rDish = DISH_R / (2 * Math.tan((cam.fov * Math.PI) / 360) * rimDist); // frame heights
        const open = ease.io2(Math.min(1, Math.max(0, (p - 0.3) / 0.2)));
        wipe.uniforms.tA!.value = A.texture;
        wipe.uniforms.tB!.value = B.texture;
        wipe.uniforms.uC!.value = [dish.x * 0.5 + 0.5, dish.y * 0.5 + 0.5];
        wipe.uniforms.uR!.value = p >= 0.5 ? 4 : Math.min(open * 4, rDish * 0.85);
        wipe.render(baseT);
        stage.render(baseT, out, handoff, { opacity: 1 - ease.in2(Math.max(0, (p - 0.86) / 0.14)) });
      },
      dispose() {
        probe.dispose();
        wipe.dispose();
        gfx.free(baseT);
        stage.dispose();
      },
    };
  },
};
