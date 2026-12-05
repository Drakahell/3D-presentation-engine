// Dolly zoom (the vertigo shot): the camera travels along the line to its
// subject while the field of view changes so the subject keeps its size and
// the space behind it stretches or swells. At the strongest moment the cut;
// the next scene continues the same move from the other end of its range
// (pulled in close with a wide lens, ending at its own pose), so the travel
// reads as one gesture.
//   world scene: its subject (cine.ts `subject`: mesh, instances, portal, the
//                camera's look target, or the `target` param) is held; the
//                camera turns onto it as it starts; real motion blur.
//   flat scene:  the same look as a warp about its 2D subject (`subject2d`:
//                point handoff, `origin`, centre): the region keeps its size,
//                the frame around it scales away with distance.
// A function of p; mirror reverse plays the move backwards.
// Params: amount (log2 of the distance change; > 0 the camera pulls back and
// the background swells, < 0 it pushes in and the background recedes; 1.4),
// target, radius, origin (see cine.ts), blur (1), intensity, duration (1.6 s), ease.
import { Quaternion, Vector3 } from 'three';
import { ease } from '../../core/math';
import type { Side } from '../handoff';
import type { TransitionDef } from '../transition';
import { applyBlur, blurUniforms, CamBlur, copyPose, dollyFov, duration, eased, intensity, lookQuat, newPose, num, steer, subject, subject2d, taps, type Pose, type Subject } from './cine';
import frag from './dolly-zoom.frag.glsl';

/** The travel over the whole run: smooth start and end, steady in the middle. */
const travel = (p: number) => ease.io2(p);

export const dollyZoom: TransitionDef = {
  id: 'dolly-zoom',
  dur: duration(1.6),
  params: { amount: 1.4, blur: 1, intensity: 1 },
  needs: ['handoff:camera', 'handoff:mesh', 'handoff:instances', 'handoff:point', 'handoff:hdr'],
  linked: { exit: [0, 0.5], enter: [0.5, 1] },
  create({ gfx, fx }) {
    const pass = gfx.pass(
      frag,
      { tA: null, tB: null, ...blurUniforms('A'), ...blurUniforms('B'), uSubA: [0.5, 0.5, 0.2, 1], uSubB: [0.5, 0.5, 0.2, 1], uDsA: 0, uDsB: 0, uMix: 0, uGain: 1, uPeak: 0, uTaps: 16 },
      { label: 'dolly-zoom' },
    );
    const u = pass.uniforms;
    const blur = { a: new CamBlur(), b: new CamBlur() };
    const cur = { a: newPose(), b: newPose() };
    const prev = newPose();
    const toCam = new Vector3();
    const aim = new Quaternion();
    let dur = 1.6;

    /** log2 distance factor of a side at eased progress e: A 0 -> amount, B -amount -> 0. */
    const level = (side: Side, e: number, amount: number) => (side === 'a' ? 2 * travel(e) : 2 * (travel(e) - 1)) * amount;

    const pose = (s: Subject, lv: number, out: Pose): Pose => {
      const { cam, center } = s;
      copyPose(cam, out);
      toCam.subVectors(cam.pos, center);
      const d0 = Math.max(1e-4, toCam.length());
      // a lens no wider than 120 degrees, no narrower than 2
      const tan0 = Math.tan((cam.fov * Math.PI) / 360);
      const dMin = (d0 * tan0) / Math.tan((120 * Math.PI) / 360);
      const dMax = (d0 * tan0) / Math.tan((2 * Math.PI) / 360);
      const d = Math.min(dMax, Math.max(dMin, d0 * 2 ** lv));
      out.pos.copy(center).addScaledVector(toCam, d / d0);
      out.fov = dollyFov(cam.fov, d0, d);
      // turn onto the subject as the move starts, so it is the fixed point
      lookQuat(out.pos, center, aim);
      out.quat.copy(cam.quat).slerp(aim, Math.min(1, Math.abs(lv) * 2.5));
      return out;
    };

    const amountOf = (params: Record<string, unknown>) => num(params.amount, 1.4, -4, 4) * intensity(params);

    return {
      start(info) {
        dur = info.dur;
      },
      before({ p, params, handoff }) {
        const amount = amountOf(params);
        const e = eased(p, params);
        for (const side of ['a', 'b'] as const) {
          const s = subject(handoff, side, params);
          if (s) steer(s.cam, pose(s, level(side, e, amount), cur[side]));
        }
      },
      render({ A, B, out, p, params, handoff }) {
        const amount = amountOf(params);
        const e = eased(p, params);
        const ep = eased(Math.max(0, p - 1 / 30 / Math.max(0.05, dur)), params);
        for (const side of ['a', 'b'] as const) {
          const tag = side === 'a' ? 'A' : 'B';
          const img = (side === 'a' ? A : B).texture;
          const s = subject(handoff, side, params);
          const lv = level(side, e, amount);
          if (s) {
            pose(s, lv, cur[side]);
            pose(s, level(side, ep, amount), prev);
            blur[side].set(s.cam.world, cur[side], prev, s.center).withDepth(handoff.get('hdr', side));
          } else {
            blur[side].off();
            const s2 = subject2d(handoff, fx, side, params, 0.18);
            // pulling back narrows the lens: the background is magnified (sampled nearer the centre)
            const g = 2 ** -lv;
            u[`uSub${tag}`]!.value = [s2.c[0], s2.c[1], s2.r, g];
            u[`uDs${tag}`]!.value = g - 2 ** -level(side, ep, amount);
          }
          applyBlur(u, tag, blur[side], img);
        }
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.uMix!.value = ease.smooth((e - 0.42) / 0.16);
        u.uGain!.value = num(params.blur, 1, 0, 4);
        u.uPeak!.value = Math.min(1, Math.abs(level('a', e, 1)) * (e < 0.5 ? 1 : 0) + Math.abs(level('b', e, 1)) * (e >= 0.5 ? 1 : 0));
        u.uTaps!.value = taps(gfx, 24, 4);
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
