// Object fly-through: the camera rushes at something and passes through it —
// the hole of a ring, an arch, a window, the inside of an object — and comes
// out in the next scene, still moving forward and slowing to its pose.
//   What is flown through: A's subject (cine.ts `subject`: mesh, instances,
//   portal, or a `target` point). The path is a curve from the camera into the
//   subject's centre along its opening — the thinnest axis of a mesh's bounds
//   (a ring's or a gate's axis), a portal's normal, else straight in — and on
//   past it. When A has no object of its own (only a look target, or no world
//   at all), the transition brings a structure (`structure`: 'ring', 'arch',
//   'frame', 'pillar'… or any BufferGeometry; 'none' for nothing) and flies
//   through that, drawn over the scene with a matching lens (props.ts).
//   The exit: B's camera starts `pull` look distances behind its pose (or at
//   the `exit` point [x, y, z] of B's world) and glides in; a flat B zooms in
//   from a wider view.
// The cut is at the crossing, the fastest moment, under radial motion blur and
// a flash of B's light. A function of p (mirror reverse flies back out).
// Params: target, structure ('ring'), exit, pull (0.6), flash (1), blur (1),
// origin (flat sides' centre), intensity, duration (1.6 s), ease.
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { ease } from '../../core/math';
import type { HandoffReader, HandoffValues } from '../handoff';
import type { TransitionDef, TransitionParams } from '../transition';
import { applyBlur, axes, blurUniforms, CamBlur, copyPose, duration, eased, intensity, lookQuat, newPose, num, perSide, point3, steer, subject, subject2d, taps, type Pose, type Subject } from './cine';
import frag from './fly-through.frag.glsl';
import { geometryParam, PropLayer } from './props';
import { paletteLinear } from './util';

/** A side's share of its leg: A runs into the crossing (accelerating), B out of it (slowing). */
const legA = (e: number) => ease.in3(Math.min(1, e / 0.5));
const legB = (e: number) => ease.out3(Math.max(0, (e - 0.5) / 0.5));

interface Path {
  s: Subject;
  start: Vector3;
  ctrl: Vector3;
  end: Vector3;
  n: Vector3;
}

const box = new Box3();
const tmp = new Vector3();

/** The opening's axis of A's subject (towards the camera), or null to go straight in. */
function opening(handoff: HandoffReader, s: Subject): Vector3 | null {
  if (s.from === 'portal') {
    const w = handoff.get('portal', 'a')!;
    const c = w.corners.map((v) => new Vector3(...v));
    return new Vector3().subVectors(c[3]!, c[0]!).cross(tmp.subVectors(c[1]!, c[0]!)).normalize();
  }
  if (s.from !== 'mesh') return null;
  const m = handoff.get('mesh', 'a') as HandoffValues['mesh'];
  if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
  box.copy(m.geometry.boundingBox!);
  const size = box.getSize(new Vector3());
  const min = Math.min(size.x, size.y, size.z);
  if (min > 0.6 * Math.max(size.x, size.y, size.z)) return null; // no clear opening
  const ax = min === size.x ? new Vector3(1, 0, 0) : min === size.y ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
  if (m.matrix) ax.transformDirection(m.matrix);
  return ax;
}

export const flyThrough: TransitionDef = {
  id: 'fly-through',
  dur: duration(1.6),
  params: { structure: 'ring', pull: 0.6, flash: 1, blur: 1, intensity: 1 },
  needs: ['handoff:camera', 'handoff:mesh', 'handoff:portal', 'handoff:point', 'handoff:hdr', 'handoff:palette'],
  linked: { exit: [0, 0.5], enter: [0.5, 1] },
  create({ gfx, fx }) {
    const props = new PropLayer(gfx, 'fly-through prop');
    const tint = new Vector3();
    const pass = gfx.pass(
      frag,
      {
        tA: null,
        tB: null,
        tProp: null,
        ...blurUniforms('A'),
        ...blurUniforms('B'),
        uZoomA: [0.5, 0.5, 1, 1],
        uZoomB: [0.5, 0.5, 1, 1],
        uMix: 0,
        uGain: 1,
        uFlash: 0,
        uSplit: 0,
        uHasProp: 0,
        uTint: tint,
        uPropC: [0.5, 0.5],
        uPropZ: 0,
        uTaps: 16,
      },
      { label: 'fly-through' },
    );
    const u = pass.uniforms;
    const blur = { a: new CamBlur(), b: new CamBlur() };
    const cur = { a: newPose(), b: newPose() };
    const prev = newPose();
    const right = new Vector3();
    const up = new Vector3();
    const fwd = new Vector3();
    const tan = new Vector3();
    const aim = new Quaternion();
    const m = new Matrix4();
    const spinM = new Matrix4();
    let dur = 1.6;

    const pathA = (handoff: HandoffReader, params: TransitionParams): Path | null => {
      const s = subject(handoff, 'a', params);
      if (!s) return null;
      const { cam, center, radius } = s;
      const n = opening(handoff, s) ?? new Vector3().subVectors(cam.pos, center).normalize();
      if (n.dot(tmp.subVectors(cam.pos, center)) < 0) n.negate();
      const dist = cam.pos.distanceTo(center);
      return {
        s,
        start: cam.pos.clone(),
        ctrl: center.clone().addScaledVector(n, Math.min(dist * 0.6, Math.max(radius * 2, dist * 0.3))),
        end: center.clone().addScaledVector(n, -Math.max(radius * 0.8, dist * 0.15)),
        n,
      };
    };

    /** A's pose at t of its leg; the crossing is at t = 1 (the curve's end is past it, t = 1 maps to just beyond). */
    const poseA = (path: Path, t: number, out: Pose): Pose => {
      copyPose(path.s.cam, out);
      const k = t * 0.92; // the end of the leg is a little past the centre
      const a = (1 - k) ** 2;
      const b = 2 * k * (1 - k);
      const c = k * k;
      out.pos.copy(path.start).multiplyScalar(a).addScaledVector(path.ctrl, b).addScaledVector(path.end, c);
      tan.copy(path.ctrl).sub(path.start).multiplyScalar(2 * (1 - k)).addScaledVector(tmp.copy(path.end).sub(path.ctrl), 2 * k);
      if (tan.lengthSq() > 1e-10) {
        lookQuat(out.pos, tmp.copy(out.pos).add(tan), aim);
        out.quat.slerp(aim, Math.min(1, t * 2.5));
      }
      return out;
    };

    const poseB = (params: TransitionParams, cam: HandoffValues['camera'], t: number, out: Pose): Pose => {
      copyPose(cam, out);
      const exit = point3(perSide(params.exit, 'b') ?? params.exit);
      if (exit) out.pos.lerpVectors(exit, cam.pos, t);
      else {
        axes(cam.quat, right, up, fwd);
        const pull = num(params.pull, 0.6, 0, 5) * cam.pos.distanceTo(cam.look);
        out.pos.addScaledVector(fwd, -pull * (1 - t));
      }
      return out;
    };

    return {
      start(info) {
        dur = info.dur;
      },
      before({ p, params, handoff }) {
        const e = eased(p, params);
        const path = pathA(handoff, params);
        if (path) steer(path.s.cam, poseA(path, legA(e), cur.a));
        const camB = handoff.get('camera', 'b');
        if (camB) steer(camB, poseB(params, camB, legB(e), cur.b));
      },
      render({ A, B, out, p, params, handoff }) {
        const e = eased(p, params);
        const ep = eased(Math.max(0, p - 1 / 30 / Math.max(0.05, dur)), params);
        const amp = intensity(params);

        // ---- A: into the subject (world), or zooming into its point (flat)
        const path = pathA(handoff, params);
        if (path) {
          poseA(path, legA(e), cur.a);
          poseA(path, legA(ep), prev);
          blur.a.set(path.s.cam.world, cur.a, prev, path.s.center).withDepth(handoff.get('hdr', 'a'));
        } else {
          blur.a.off();
          const c = subject2d(handoff, fx, 'a', params).c;
          const z = (t: number) => 1 + 7 * amp * t * t;
          u.uZoomA!.value = [c[0], c[1], z(legA(e)), z(legA(ep))];
        }
        applyBlur(u, 'A', blur.a, A.texture);

        // ---- B: out of the crossing
        const camB = handoff.get('camera', 'b');
        if (camB) {
          poseB(params, camB, legB(e), cur.b);
          poseB(params, camB, legB(ep), prev);
          blur.b.set(camB.world, cur.b, prev, camB.look).withDepth(handoff.get('hdr', 'b'));
        } else {
          blur.b.off();
          const c = subject2d(handoff, fx, 'b', params).c;
          const z = (t: number) => 0.55 + 0.45 * t;
          u.uZoomB!.value = [c[0], c[1], z(legB(e)), z(legB(ep))];
        }
        applyBlur(u, 'B', blur.b, B.texture);

        // ---- the structure, when A has no object of its own to pass through
        const own = path && path.s.from !== 'look';
        const geo = geometryParam(params.structure);
        let hasProp = 0;
        if (!own && geo && e < 0.5) {
          const cam = props.camera;
          cam.fov = path?.s.cam.fov ?? 35;
          cam.position.set(0, 0, 0);
          cam.quaternion.identity();
          const D = 1;
          const g = props.use(geo);
          if (!g.boundingSphere) g.computeBoundingSphere();
          // a third of the frame tall at first; the camera reaches its plane at the crossing
          const hh = D * Math.tan((cam.fov * Math.PI) / 360);
          const size = (hh * 1.3) / Math.max(1e-6, g.boundingSphere!.radius);
          const zAt = (t: number) => -D * (1 - 0.985 * t) - 0.02;
          const ta = legA(e);
          m.makeScale(size, size, size).setPosition(0, 0, zAt(ta));
          m.multiply(spinM.makeRotationZ(ta * 0.6));
          props.mesh.matrixAutoUpdate = false;
          props.mesh.matrix.copy(m);
          paletteLinear(handoff, ['b'], 0, [0.8, 0.85, 1], tint);
          props.look([0.06, 0.06, 0.07], [tint.x * 0.8, tint.y * 0.8, tint.z * 0.8], [tint.x * 0.05, tint.y * 0.05, tint.z * 0.05]);
          u.tProp!.value = props.render(out).texture;
          u.uPropC!.value = [0.5, 0.5];
          u.uPropZ!.value = 1 - zAt(legA(e)) / zAt(legA(ep));
          hasProp = 1;
        }
        u.uHasProp!.value = hasProp;
        if (!hasProp) u.tProp!.value = A.texture;

        paletteLinear(handoff, ['b', 'a'], 0, [0.85, 0.9, 1], tint);
        const near = Math.exp(-(((e - 0.5) / 0.035) ** 2));
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.uMix!.value = ease.smooth((e - 0.48) / 0.05);
        u.uGain!.value = num(params.blur, 1, 0, 4);
        u.uFlash!.value = near * 0.3 * num(params.flash, 1, 0, 4);
        u.uSplit!.value = Math.exp(-(((e - 0.5) / 0.2) ** 2)) * amp;
        u.uTaps!.value = taps(gfx, 24, 4);
        pass.render(out);
      },
      dispose() {
        pass.dispose();
        props.dispose();
      },
    };
  },
};
