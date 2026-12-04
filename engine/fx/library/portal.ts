// Portal: the camera of scene A flies into a window in its world (the 'portal'
// handoff: a world quad) and through it; scene B is seen through the window
// all along, its own camera pulled back and gliding to its pose, so the
// window has depth; when A's camera crosses the plane B is the whole frame.
// The rim carries B's light ('hdr' of B, else estimated).
// Fallbacks: no portal but a camera — A's camera pushes in towards its look
// target while an iris opens at the 'point' (A's, then B's) or the centre; no
// camera either — the same with a 2D push into A's frame. B's camera, when it
// has one, glides in either way. Reverse: mirror (back out of the window).
import { Matrix3, Matrix4, Quaternion, Vector3, Vector4 } from 'three';
import { clamp, ease } from '../../core/math';
import type { World } from '../../gfx/world';
import { quadToSquare } from '../geom';
import type { HandoffCameraValue, Vec2 } from '../handoff';
import { timeline } from '../timeline';
import type { TransitionDef } from '../transition';
import frag from './portal.frag.glsl';
import { centreUv, paletteLinear, reach } from './util';

const UP = new Vector3(0, 1, 0);
const m4 = new Matrix4();

/** Clip coordinates of world points seen from `pose` by `world`'s camera (its projection: aspect, focus). */
function clipFrom(world: World, pos: Vector3, quat: Quaternion, fov: number, pts: readonly Vector3[], out: Vector4[]): void {
  const cam = world.camera;
  const kp = cam.position.clone();
  const kq = cam.quaternion.clone();
  const kf = cam.fov;
  cam.position.copy(pos);
  cam.quaternion.copy(quat);
  cam.fov = fov;
  try {
    world.project(new Vector3()); // syncs aspect, focus shift and matrices
    m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    pts.forEach((p, i) => out[i]!.set(p.x, p.y, p.z, 1).applyMatrix4(m4));
  } finally {
    cam.position.copy(kp);
    cam.quaternion.copy(kq);
    cam.fov = kf;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}

/** Orientation of a camera at `eye` looking at `target` (world up). */
function lookQuat(eye: Vector3, target: Vector3, out: Quaternion): Quaternion {
  m4.lookAt(eye, target, UP);
  return out.setFromRotationMatrix(m4);
}

export const portal: TransitionDef = {
  id: 'portal',
  dur: 2.8,
  needs: ['handoff:portal', 'handoff:camera', 'handoff:hdr', 'handoff:point'],
  params: { pull: 0.6 },
  linked: { exit: [0, 0.85], enter: [0.3, 1] },
  create({ gfx, fx }) {
    const H = new Matrix3();
    const rim = new Vector3();
    const pass = gfx.pass(
      frag,
      {
        tA: null,
        tB: null,
        tHdrB: null,
        uHasHdr: 0,
        uExposure: 1,
        uMode: 1,
        uH: H,
        uC: [0.5, 0.5],
        uR: 0,
        uOpen: 0,
        uZoomC: [0.5, 0.5],
        uZoom: 1,
        uRimCol: rim,
        uRim: 0,
        uRimPx: 6,
      },
      { label: 'portal' },
    );
    const u = pass.uniforms;
    const tl = timeline({ fly: [0, 0.9, ease.io3], open: [0, 0.18], turn: [0, 0.6, ease.io2], iris: [0.05, 0.95, ease.in2] });
    // frame state, from before() to render()
    let mode = 1;
    let zoom = 1;
    let iris = 0;
    const tmp = { c: new Vector3(), n: new Vector3(), r: new Vector3(), d: new Vector3(), p1: new Vector3(), p2: new Vector3(), aim: new Vector3(), q1: new Quaternion() };
    // steer() keeps the objects it is given until the draw: one set per side
    const pos = new Vector3();
    const quat = new Quaternion();
    const posB = new Vector3();
    const corners = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
    const clips = [new Vector4(), new Vector4(), new Vector4(), new Vector4()];

    /** Fly A's camera towards and through the portal; returns false when the frame is all B. */
    const flyIn = (cam: HandoffCameraValue, k: { fly: number; turn: number }, c4: readonly (readonly [number, number, number])[]): boolean => {
      corners.forEach((v, i) => v.set(...c4[i]!));
      const [tl0, tr0, , bl0] = corners as [Vector3, Vector3, Vector3, Vector3];
      const { c, n, r, d, p1, p2, aim, q1 } = tmp;
      c.set(0, 0, 0);
      for (const v of corners) c.addScaledVector(v, 0.25);
      r.subVectors(tr0, tl0);
      d.subVectors(bl0, tl0);
      n.crossVectors(d, r).normalize(); // towards the front
      const h = Math.max(d.length(), r.length() * (9 / 16), 1e-6);
      const fill = (h / 2 / Math.tan(((cam.fov * Math.PI) / 180) / 2)) * 1.1;
      p1.copy(c).addScaledVector(n, fill); // the window fills the frame from here
      p2.copy(c).addScaledVector(n, -h * 0.35); // past the plane
      // quadratic Bézier start -> (beyond p1) -> past the plane
      const t = k.fly;
      const ctrl = aim.copy(c).addScaledVector(n, fill * 1.8);
      pos.copy(cam.pos).multiplyScalar((1 - t) ** 2).addScaledVector(ctrl, 2 * t * (1 - t)).addScaledVector(p2, t * t);
      lookQuat(p1, c, q1);
      quat.copy(cam.quat).slerp(q1, k.turn);
      cam.world.steer({ pos, quat, fov: cam.fov });
      if (n.dot(aim.subVectors(pos, c)) < h * 0.02) return false;
      clipFrom(cam.world, pos, quat, cam.fov, corners, clips);
      if (clips.some((x) => x.w <= 1e-4)) return false;
      // uv corners in the order quadToSquare maps from the unit square: bl, br, tr, tl
      const uv = (i: number): Vec2 => [clips[i]!.x / clips[i]!.w / 2 + 0.5, clips[i]!.y / clips[i]!.w / 2 + 0.5];
      const m = quadToSquare([uv(3), uv(2), uv(1), uv(0)], H);
      return m !== null;
    };

    return {
      before({ p, params, handoff }) {
        const k = tl(p);
        const camA = handoff.get('camera', 'a');
        const camB = handoff.get('camera', 'b');
        const win = camA ? handoff.get('portal', 'a') : null;
        zoom = 1;
        if (win && camA && win.world === camA.world) {
          mode = flyIn(camA, k, win.corners) ? 0 : 2;
        } else {
          mode = 1;
          iris = k.iris;
          if (camA) {
            // push in towards the look target
            pos.copy(camA.pos).lerp(camA.look, 0.55 * k.fly);
            camA.world.steer({ pos, quat: camA.quat, fov: camA.fov });
          } else zoom = 1 + 1.6 * k.fly;
        }
        if (camB) {
          // B glides in from behind its pose, along its view
          const f = tmp.d.subVectors(camB.look, camB.pos);
          const pull = clamp(Number(params.pull ?? 0.6), 0, 2) * (1 - k.fly);
          posB.copy(camB.pos).addScaledVector(f, -pull);
          camB.world.steer({ pos: posB, quat: camB.quat, fov: camB.fov });
        }
      },
      render({ A, B, out, p, handoff }) {
        const k = tl(p);
        const c = centreUv(handoff, fx, ['a', 'b']);
        const hdr = handoff.get('hdr', 'b');
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.tHdrB!.value = hdr?.texture ?? B.texture;
        u.uHasHdr!.value = hdr ? 1 : 0;
        u.uExposure!.value = hdr?.exposure ?? 1;
        u.uMode!.value = p >= 1 ? 2 : mode;
        u.uC!.value = c;
        u.uR!.value = iris * reach(c, out.width / Math.max(1, out.height)) * 1.02;
        u.uOpen!.value = mode === 2 ? 1 : k.open;
        u.uZoomC!.value = c;
        u.uZoom!.value = zoom;
        paletteLinear(handoff, ['b'], 1, [0.7, 0.85, 1], rim);
        u.uRim!.value = Math.sin(Math.PI * p) * 0.9;
        u.uRimPx!.value = (8 * out.height) / 1080;
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
