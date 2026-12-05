// Whip pan: the camera snaps sideways (or any way), the picture smears, and at
// the fastest, most smeared moment the cut happens; the next scene arrives as
// the same swing slowing down. Both sides move one way: one continuous gesture.
//   world scene: its camera turns (mode 'pan') or slides (mode 'truck') and is
//                blurred by its real motion (reprojection, the scene's depth
//                when its 'hdr' gives one);
//   flat scene:  its frame slides along the direction, blurred along it.
// A function of p (mirror reverse swings back the other way).
// Params: direction ('right' = the camera turns right; a name, degrees or [x, y]),
// angle (degrees each side turns, 55), mode ('pan' | 'truck'), blur (1),
// intensity (scales angle and blur), duration (0.9 s), ease.
import { Quaternion, Vector3 } from 'three';
import { ease } from '../../core/math';
import type { HandoffCameraValue, Side } from '../handoff';
import type { TransitionDef } from '../transition';
import { applyBlur, axes, blurUniforms, CamBlur, copyPose, direction, duration, eased, intensity, newPose, num, steer, taps, type Pose } from './cine';
import frag from './whip-pan.frag.glsl';

/** Swing progress: slow off, fastest at the middle, slow in. */
const swing = (p: number) => ease.io4(p);

export const whipPan: TransitionDef = {
  id: 'whip-pan',
  dur: duration(0.9),
  params: { direction: 'right', angle: 55, mode: 'pan', blur: 1, intensity: 1 },
  needs: ['handoff:camera', 'handoff:hdr'],
  linked: { exit: [0, 0.5], enter: [0.5, 1] },
  create({ gfx }) {
    const pass = gfx.pass(
      frag,
      { tA: null, tB: null, ...blurUniforms('A'), ...blurUniforms('B'), uOffA: [0, 0], uOffB: [0, 0], uVelA: [0, 0], uVelB: [0, 0], uMix: 0, uGain: 1, uPeak: 0, uTaps: 16 },
      { label: 'whip-pan' },
    );
    const u = pass.uniforms;
    const blur = { a: new CamBlur(), b: new CamBlur() };
    const cur = { a: newPose(), b: newPose() };
    const prev = newPose();
    const right = new Vector3();
    const up = new Vector3();
    const fwd = new Vector3();
    const axis = new Vector3();
    const q = new Quaternion();
    const at = new Vector3();
    let dur = 0.9;

    /** k: -1..1 share of the swing this side is at (A 0 -> 1, B -1 -> 0). */
    const pose = (cam: HandoffCameraValue, k: number, dir: [number, number], angle: number, truck: boolean, out: Pose): Pose => {
      copyPose(cam, out);
      axes(cam.quat, right, up, fwd);
      if (truck) {
        // a slide as far, in look distances, as a turn of `angle` per 60 degrees
        const span = ((angle * 180) / Math.PI / 60) * cam.pos.distanceTo(cam.look);
        out.pos.addScaledVector(right, dir[0] * span * k).addScaledVector(up, dir[1] * span * k);
      } else {
        // turning right is a negative turn about the camera's up; tilting up a positive one about its right
        axis.set(dir[1], -dir[0], 0).normalize();
        out.quat.multiply(q.setFromAxisAngle(axis, angle * k));
      }
      return out;
    };

    /** The side's share of the swing at p. */
    const share = (side: Side, p: number) => (side === 'a' ? 2 * swing(p) : 2 * (swing(p) - 1));

    const settings = (params: Record<string, unknown>) => {
      const amp = intensity(params);
      return {
        dir: direction(params.direction, [1, 0]),
        angle: (num(params.angle, 55, 1, 180) * Math.PI * amp) / 180,
        truck: params.mode === 'truck',
        blur: num(params.blur, 1, 0, 4) * Math.max(0.25, amp),
      };
    };

    return {
      start(info) {
        dur = info.dur;
      },
      before({ p, params, handoff }) {
        const { dir, angle, truck } = settings(params);
        const e = eased(p, params);
        for (const side of ['a', 'b'] as const) {
          const cam = handoff.get('camera', side);
          if (!cam) continue;
          steer(cam, pose(cam, share(side, e), dir, angle, truck, cur[side]));
        }
      },
      render({ A, B, out, p, params, handoff }) {
        const { dir, angle, truck, blur: gain } = settings(params);
        const e = eased(p, params);
        const ep = eased(Math.max(0, p - 1 / 30 / Math.max(0.05, dur)), params);
        for (const side of ['a', 'b'] as const) {
          const tag = side === 'a' ? 'A' : 'B';
          const img = (side === 'a' ? A : B).texture;
          const cam = handoff.get('camera', side);
          const k = share(side, e);
          const kp = share(side, ep);
          if (cam) {
            pose(cam, k, dir, angle, truck, cur[side]);
            pose(cam, kp, dir, angle, truck, prev);
            at.copy(cam.look);
            blur[side].set(cam.world, cur[side], prev, at).withDepth(handoff.get('hdr', side));
            u[`uOff${tag}`]!.value = [0, 0];
            u[`uVel${tag}`]!.value = [0, 0];
          } else {
            // a flat frame slides: a full turn of `angle` moves it this many frames
            const travel = (angle / ((40 * Math.PI) / 180)) * 0.6;
            u[`uOff${tag}`]!.value = [dir[0] * travel * k, dir[1] * travel * k];
            u[`uVel${tag}`]!.value = [dir[0] * travel * (k - kp), dir[1] * travel * (k - kp)];
            blur[side].off();
          }
          applyBlur(u, tag, blur[side], img);
        }
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.uMix!.value = ease.smooth((e - 0.44) / 0.12);
        u.uGain!.value = gain;
        u.uPeak!.value = Math.sin(Math.PI * Math.min(1, Math.max(0, (swing(e) - 0.15) / 0.7))) ** 2;
        u.uTaps!.value = taps(gfx, 32, 4);
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
