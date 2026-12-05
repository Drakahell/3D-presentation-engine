// Orbit: a continuous arc around the subject. Both scenes' cameras travel the
// same arc for the whole run — A's from its pose onwards, B's arriving at its
// pose — each about its own subject (cine.ts `subject`: mesh, instances,
// portal, look target, or `target`), turning to keep it centred; B comes in
// from the side the camera travels towards, along a soft curved front that
// crosses against the motion, so the old place turns into the new one while
// the camera is still moving. Real motion blur from the camera paths.
// A flat side is a card turning about its 2D subject, in perspective.
// A function of p; mirror reverse flies the arc back.
// Params: direction (camera travel: 'right' orbits about the world up,
// 'up'/'down' over the top; degrees or [x, y] for any axis across it),
// angle (degrees each side travels, 70), zoom (distance at the far end of
// the arc, 1 = same), target, radius, origin, blur (1), intensity,
// duration (2 s), ease.
import { Quaternion, Vector3 } from 'three';
import { ease } from '../../core/math';
import type { TransitionDef } from '../transition';
import { applyBlur, blurUniforms, CamBlur, copyPose, direction, duration, eased, intensity, lookQuat, newPose, num, steer, subject, subject2d, taps, type Pose, type Subject } from './cine';
import frag from './orbit.frag.glsl';

const WORLD_UP = new Vector3(0, 1, 0);

export const orbit: TransitionDef = {
  id: 'orbit',
  dur: duration(2),
  params: { direction: 'right', angle: 70, zoom: 1, blur: 1, intensity: 1 },
  needs: ['handoff:camera', 'handoff:mesh', 'handoff:instances', 'handoff:point', 'handoff:hdr'],
  linked: { exit: [0, 0.7], enter: [0.3, 1] },
  create({ gfx, fx }) {
    const pass = gfx.pass(
      frag,
      { tA: null, tB: null, ...blurUniforms('A'), ...blurUniforms('B'), uCardA: [0.5, 0.5, 0], uCardB: [0.5, 0.5, 0], uPrevA: 0, uPrevB: 0, uDir: [1, 0], uFront: 2, uGain: 1, uTaps: 16 },
      { label: 'orbit' },
    );
    const u = pass.uniforms;
    const blur = { a: new CamBlur(), b: new CamBlur() };
    const cur = { a: newPose(), b: newPose() };
    const prev = newPose();
    const axis = new Vector3();
    const rq = new Quaternion();
    const aim = new Quaternion();
    const off = new Vector3();
    let dur = 2;

    /** The arc's travel over the run, smooth at both ends. */
    const arc = (e: number) => ease.io2(e);
    /** k: share of the arc travelled, A 0 -> 1, B -1 -> 0 (the same arc, B's end at its pose). */
    const share = (a: boolean, e: number) => (a ? arc(e) : arc(e) - 1);

    const pose = (s: Subject, k: number, dir: [number, number], angle: number, zoom: number, out: Pose): Pose => {
      const { cam, center } = s;
      copyPose(cam, out);
      // horizontal travel orbits about the world up (the horizon stays level); otherwise about
      // the camera's axis across the motion
      if (Math.abs(dir[0]) >= Math.abs(dir[1]) * 2) axis.copy(WORLD_UP).multiplyScalar(Math.sign(dir[0]));
      else axis.set(-dir[1], dir[0], 0).normalize().applyQuaternion(cam.quat);
      rq.setFromAxisAngle(axis, angle * k);
      off.subVectors(cam.pos, center).applyQuaternion(rq).multiplyScalar(1 + (zoom - 1) * Math.abs(k));
      out.pos.copy(center).add(off);
      // turn with the arc, and onto the subject as it gets under way
      out.quat.premultiply(rq);
      lookQuat(out.pos, center, aim);
      out.quat.slerp(aim, Math.min(1, Math.abs(k) * 3));
      return out;
    };

    const settings = (params: Record<string, unknown>) => ({
      dir: direction(params.direction, [1, 0]),
      angle: (num(params.angle, 70, 1, 360) * Math.PI * intensity(params)) / 180,
      zoom: num(params.zoom, 1, 0.2, 5),
    });

    return {
      start(info) {
        dur = info.dur;
      },
      before({ p, params, handoff }) {
        const { dir, angle, zoom } = settings(params);
        const e = eased(p, params);
        for (const side of ['a', 'b'] as const) {
          const s = subject(handoff, side, params);
          if (s) steer(s.cam, pose(s, share(side === 'a', e), dir, angle, zoom, cur[side]));
        }
      },
      render({ A, B, out, p, params, handoff }) {
        const { dir, angle, zoom } = settings(params);
        const e = eased(p, params);
        const ep = eased(Math.max(0, p - 1 / 30 / Math.max(0.05, dur)), params);
        const asp = out.width / Math.max(1, out.height);
        for (const side of ['a', 'b'] as const) {
          const tag = side === 'a' ? 'A' : 'B';
          const img = (side === 'a' ? A : B).texture;
          const s = subject(handoff, side, params);
          const k = share(side === 'a', e);
          const kp = share(side === 'a', ep);
          if (s) {
            pose(s, k, dir, angle, zoom, cur[side]);
            pose(s, kp, dir, angle, zoom, prev);
            blur[side].set(s.cam.world, cur[side], prev, s.center).withDepth(handoff.get('hdr', side));
          } else {
            blur[side].off();
            // a card turns half as far as a camera would (it is flat: more would show its edge)
            const c = subject2d(handoff, fx, side, params).c;
            u[`uCard${tag}`]!.value = [c[0], c[1], angle * 0.5 * k];
            u[`uPrev${tag}`]!.value = angle * 0.5 * kp;
          }
          applyBlur(u, tag, blur[side], img);
        }
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.uDir!.value = dir;
        // the front crosses from the side ahead of the camera to the one behind it
        const span = asp / 2 + 0.6;
        const f = ease.io2(Math.min(1, Math.max(0, (e - 0.2) / 0.6)));
        u.uFront!.value = e <= 0 ? 10 : e >= 1 ? -10 : span * (1 - 2 * f);
        u.uGain!.value = num(params.blur, 1, 0, 4);
        u.uTaps!.value = taps(gfx, 24, 4);
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
