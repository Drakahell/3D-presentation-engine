// Occlusion reveal: the camera slides sideways past something close to the
// lens; the object sweeps across the frame, covers it, and the scene behind it
// has changed when it clears. The cut follows the object's centre line, so it
// is always behind the object; a solid default (a pillar wider than the frame
// at the middle of its pass) covers the whole frame, so the cut is never seen.
// The object is drawn by the transition (props.ts) with a camera matching the
// scene's lens, out of focus and smeared by its speed; both scenes' cameras
// truck the same way meanwhile (parallax), flat scenes slide a little.
// Occluders (`occluder` param): 'pillar' (default), 'wall' (longer full cover),
// 'ring', 'arch', 'frame' (open shapes: the change shows through the openings,
// softened), 'mesh' (the scene's own object: A's 'mesh' handoff, then B's;
// a pillar when neither gives one), or any BufferGeometry.
// A function of p; mirror reverse runs the pass backwards.
// Params: occluder, direction (camera motion, 'right'), travel (camera truck in
// look distances, 0.3), color (occluder base, '#141519'), focus (defocus, 1),
// spin (turns of open shapes during the pass, 0.15), intensity, duration (1.5 s), ease.
import { Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three';
import { parseColor, type ColorLike } from '../../core/color';
import { ease } from '../../core/math';
import type { HandoffCameraValue } from '../handoff';
import type { TransitionDef } from '../transition';
import { axes, copyPose, direction, duration, eased, intensity, newPose, num, steer, taps, type Pose } from './cine';
import frag from './occlusion.frag.glsl';
import { geometryParam, PropLayer, type PropShape } from './props';
import { lin, paletteLinear } from './util';

const Z = 1; // the object's distance from the lens (the layer's own units)

export const occlusion: TransitionDef = {
  id: 'occlusion',
  dur: duration(1.5),
  params: { occluder: 'pillar', direction: 'right', travel: 0.3, color: '#141519', focus: 1, spin: 0.15, intensity: 1 },
  needs: ['handoff:camera', 'handoff:mesh', 'handoff:palette'],
  linked: { exit: [0, 0.5], enter: [0.5, 1] },
  create({ gfx, fx }) {
    const props = new PropLayer(gfx, 'occlusion prop');
    const pass = gfx.pass(
      frag,
      { tA: null, tB: null, tOcc: null, uDir: [1, 0], uLine: 10, uSoft: 0.05, uOffA: [0, 0], uOffB: [0, 0], uVel: [0, 0], uShade: 0, uTaps: 8 },
      { label: 'occlusion' },
    );
    const u = pass.uniforms;
    const pose = newPose();
    const right = new Vector3();
    const up = new Vector3();
    const fwd = new Vector3();
    const rim = new Vector3();
    const m = new Matrix4();
    const rot = new Quaternion();
    const tmp = new Vector3();
    const ndc = new Vector3();
    const scl = new Vector3();
    const spinQ = new Quaternion();
    const shift = new Matrix4();
    let dur = 1.5;

    const truck = (cam: HandoffCameraValue, k: number, dir: [number, number], travel: number, out: Pose): Pose => {
      copyPose(cam, out);
      axes(cam.quat, right, up, fwd);
      const span = travel * cam.pos.distanceTo(cam.look);
      out.pos.addScaledVector(right, dir[0] * span * k).addScaledVector(up, dir[1] * span * k);
      return out;
    };
    /** Share of the pass at eased s, per side: A 0 -> 1, B -1 -> 0. */
    const share = (a: boolean, s: number) => (a ? s * 2 : (s - 1) * 2);
    const sweep = (e: number) => ease.io2(e);

    /** Which geometry, and whether it is solid (fully covers at the middle). */
    const pick = (params: Record<string, unknown>, mesh: BufferGeometry | null): { geo: BufferGeometry | PropShape; solid: boolean; wide: number } => {
      const g = params.occluder === 'mesh' ? mesh : geometryParam(params.occluder);
      if (g === 'pillar' || !g) return { geo: 'pillar', solid: true, wide: 1.25 };
      if (g === 'wall') return { geo: 'wall', solid: true, wide: 3 };
      return { geo: g, solid: false, wide: 1 };
    };

    return {
      start(info) {
        dur = info.dur;
      },
      before({ p, params, handoff }) {
        const dir = direction(params.direction, [1, 0]);
        const travel = num(params.travel, 0.3, 0, 3) * intensity(params);
        const s = sweep(eased(p, params));
        for (const side of ['a', 'b'] as const) {
          const cam = handoff.get('camera', side);
          if (cam) steer(cam, truck(cam, share(side === 'a', s), dir, travel, pose));
        }
      },
      render({ A, B, out, p, params, handoff }) {
        const e = eased(p, params);
        const s = sweep(e);
        const sPrev = sweep(eased(Math.max(0, p - 1 / 30 / Math.max(0.05, dur)), params));
        const dir = direction(params.direction, [1, 0]);
        const amp = intensity(params);
        const asp = out.width / Math.max(1, out.height);
        const camA = handoff.get('camera', 'a');
        const camB = handoff.get('camera', 'b');
        const fov = camA?.fov ?? camB?.fov ?? 35;

        // ---- the object: placed in a lens like the scene's, crossing it against the camera motion
        const meshH = handoff.get('mesh', 'a') ?? handoff.get('mesh', 'b');
        const { geo, solid, wide } = pick(params, meshH?.geometry ?? null);
        const g = props.use(geo);
        const cam = props.camera;
        cam.fov = fov;
        cam.position.set(0, 0, 0);
        cam.quaternion.identity();
        const hh = Z * Math.tan((fov * Math.PI) / 360);
        const hw = hh * asp;
        const H = Math.abs(dir[0]) * hw + Math.abs(dir[1]) * hh; // frame half extent along the motion
        const P = Math.abs(dir[1]) * hw + Math.abs(dir[0]) * hh; // and across it
        if (!g.boundingSphere) g.computeBoundingSphere();
        const bs = g.boundingSphere!;
        // size: solid shapes are `wide` frame widths across the motion, long enough across it;
        // open shapes and meshes about the frame's size
        let sx: number, sy: number, sz: number;
        if (solid) {
          sx = 2 * H * wide;
          sy = 2 * P * 1.6;
          sz = geo === 'wall' ? sx * 0.1 : sx;
          if (geo === 'pillar') sz = sx;
        } else {
          sx = sy = sz = (Math.max(H, P) * 1.15 * amp) / Math.max(1e-6, bs.radius);
        }
        const half = solid ? sx / 2 : bs.radius * sx;
        const X0 = H + half + hh * 0.05;
        const along = (t: number) => X0 * (1 - 2 * t);
        const spin = num(params.spin, 0.15, -4, 4) * Math.PI * 2 * (solid ? 0 : 1);
        // orientation: the shape's long axis (its y) across the motion
        const angle = Math.atan2(dir[1], dir[0]);
        rot.setFromAxisAngle(tmp.set(0, 0, 1), angle);
        if (spin) rot.multiply(spinQ.setFromAxisAngle(tmp.set(0, 1, 0), spin * (s - 0.5)));
        const x = along(s);
        m.compose(tmp.set(dir[0] * x, dir[1] * x, -Z), rot, scl.set(sx, sy, sz));
        m.multiply(shift.makeTranslation(-bs.center.x, -bs.center.y, -bs.center.z));
        props.mesh.matrixAutoUpdate = false;
        props.mesh.matrix.copy(m);
        const base = parseColor(params.color as ColorLike | undefined, [0.08, 0.08, 0.1]);
        paletteLinear(handoff, ['b', 'a'], 0, [0.6, 0.7, 0.9], rim).multiplyScalar(0.7);
        props.look([lin(base[0]), lin(base[1]), lin(base[2])], [rim.x, rim.y, rim.z]);
        const layer = props.render(out);
        const focus = num(params.focus, 1, 0, 4);
        const soft = focus > 0 ? fx.blur(layer, 0.008 * focus, { slot: 'occlusion' }) : layer;

        // ---- where its centre is on screen (aspect space from the frame centre), and its speed
        const toScreen = (t: number) => {
          ndc.set(dir[0] * along(t), dir[1] * along(t), -Z).project(cam);
          return [(ndc.x * asp) / 2, ndc.y / 2] as const;
        };
        const c = toScreen(s);
        const cp = toScreen(sPrev);
        const line = c[0] * dir[0] + c[1] * dir[1];

        // ---- backgrounds: worlds were steered in before(); flat sides slide
        const slide = 0.05 * num(params.travel, 0.3, 0, 3) / 0.3 * amp;
        u.uOffA!.value = camA ? [0, 0] : [dir[0] * slide * share(true, s), dir[1] * slide * share(true, s)];
        u.uOffB!.value = camB ? [0, 0] : [dir[0] * slide * share(false, s), dir[1] * slide * share(false, s)];
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.tOcc!.value = soft.texture;
        u.uDir!.value = dir;
        u.uLine!.value = e <= 0 ? 10 : e >= 1 ? -10 : line;
        u.uSoft!.value = solid ? 0.04 : 0.12;
        u.uVel!.value = [(c[0] - cp[0]) / asp, c[1] - cp[1]];
        u.uShade!.value = 0.25 * Math.sin(Math.PI * e);
        u.uTaps!.value = taps(gfx, 12, 3);
        pass.render(out);
      },
      dispose() {
        pass.dispose();
        props.dispose();
      },
    };
  },
};
