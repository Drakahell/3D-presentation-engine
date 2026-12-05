// Shared pieces of the cinematic transitions (glitch, whip-pan, dolly-zoom,
// prism, liquid-portal, occlusion, orbit, disintegrate, fly-through, match,
// tunnel): one way to read their params, to find what a transition is about
// (its subject), to pose and project scene cameras, and to blur what moves.
//
// Params every cinematic transition reads (each adds only what it needs):
//   duration   seconds forward (default: the transition's own)
//   ease       name of an `ease` curve (or a function) remapping p before the
//              effect's own phases: 'linear' (default), 'io2', 'smoother'…
//   intensity  strength of the effect, 1 = as designed (0..3)
//   seed       variation of the procedural parts
//
// Subjects. A transition that moves a camera around something or shapes the
// frame around something asks `subject(handoff, side, params)`; the scene says
// what its subject is through the handoffs it already gives, in this order
// (`target` param overrides it):
//   mesh       the object's bounding sphere (geometry + matrix)
//   instances  centre and spread of the items
//   portal     the window's centre and half diagonal
//   look       the camera's look target (camera handoff, given for any world)
// `target` may be a world point [x, y, z], one of the kinds above, or per side
// { a: …, b: … }; `radius` sets the subject's size (world units). A side with
// no world has no subject: the transition uses its 2D fallback, centred on
// `subject2d` (the 'point' handoff, the projected 3D subject, `origin`, centre).
import { Matrix4, Quaternion, Vector3 } from 'three';
import { ease, type Ease } from '../../core/math';
import type { Gfx } from '../../gfx/gfx';
import type { World } from '../../gfx/world';
import type { Fx } from '../fx';
import type { HandoffCameraValue, HandoffReader, Side } from '../handoff';
import type { TransitionParams } from '../transition';

// ---------------------------------------------------------------- params

/** A finite number from a param (numbers or numeric strings), clamped; else `d`. */
export function num(v: unknown, d: number, lo = -Infinity, hi = Infinity): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}

/** An easing from a param: a function, or the name of one of `ease` ('io3', 'smoother'…). */
export function curve(v: unknown, d: Ease = ease.linear): Ease {
  if (typeof v === 'function') return v as Ease;
  if (typeof v === 'string' && v in ease) return (ease as Record<string, Ease>)[v]!;
  return d;
}

/** A `dur` for a definition: `params.duration` seconds, else `d`. */
export const duration =
  (d: number) =>
  ({ params }: { params: TransitionParams }): number =>
    num(params.duration, d, 0.05, 60);

/** Progress after the `ease` param (the transition's own phases run on it). */
export const eased = (p: number, params: TransitionParams): number => curve(params.ease)(p);

export const intensity = (params: TransitionParams, d = 1): number => num(params.intensity, d, 0, 3);

const NAMED: Record<string, readonly [number, number]> = {
  right: [1, 0],
  left: [-1, 0],
  up: [0, 1],
  down: [0, -1],
  'up-right': [Math.SQRT1_2, Math.SQRT1_2],
  'up-left': [-Math.SQRT1_2, Math.SQRT1_2],
  'down-right': [Math.SQRT1_2, -Math.SQRT1_2],
  'down-left': [-Math.SQRT1_2, -Math.SQRT1_2],
};

/**
 * A screen direction (unit, x right, y up) from a param: a name ('left',
 * 'up-right'…), an angle in degrees (0 = right, 90 = up) or a vector [x, y].
 */
export function direction(v: unknown, d: readonly [number, number] = [1, 0]): [number, number] {
  let x = d[0];
  let y = d[1];
  if (typeof v === 'number' && Number.isFinite(v)) {
    x = Math.cos((v * Math.PI) / 180);
    y = Math.sin((v * Math.PI) / 180);
  } else if (typeof v === 'string' && NAMED[v]) [x, y] = NAMED[v]!;
  else if (Array.isArray(v) && v.length >= 2) {
    x = num(v[0], 0);
    y = num(v[1], 0);
  }
  const l = Math.hypot(x, y);
  return l > 1e-6 ? [x / l, y / l] : [d[0], d[1]];
}

/** A 3D point from a param [x, y, z], else null. */
export function point3(v: unknown): Vector3 | null {
  if (!Array.isArray(v) || v.length < 3) return null;
  const [x, y, z] = v.map((c) => num(c, NaN));
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? new Vector3(x, y, z) : null;
}

/** A 2D logical point from a param [x, y], else null. */
export function point2(v: unknown): [number, number] | null {
  if (!Array.isArray(v) || v.length < 2) return null;
  const x = num(v[0], NaN);
  const y = num(v[1], NaN);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

/** A param that may be given per side: { a, b } picks this side's value, anything else is shared. */
export function perSide(v: unknown, side: Side): unknown {
  if (v && typeof v === 'object' && !Array.isArray(v) && ('a' in v || 'b' in v)) return (v as Record<Side, unknown>)[side];
  return v;
}

// ---------------------------------------------------------------- quality

/** Detail of the profile in use (1 = full); marks the knob as read. */
export function detail(gfx: Gfx): number {
  gfx.use('detail');
  return gfx.profile.detail;
}

/** Share of particles to draw (1 = all); marks the knob as read. */
export function particleShare(gfx: Gfx): number {
  gfx.use('particles');
  return gfx.profile.particles;
}

/** Samples for a loop: `full` at detail 1, fewer below (at least `min`); 1 when motion blur is off. */
export function taps(gfx: Gfx, full: number, min = 3): number {
  gfx.use('mb');
  if (gfx.profile.post.mb === 0) return 1;
  const k = detail(gfx) * (gfx.profile.post.mb === 1 ? 0.6 : 1);
  return Math.max(min, Math.round(full * k));
}

// ---------------------------------------------------------------- subjects

export interface Subject {
  /** The side's camera, as the scene posed it this frame. */
  cam: HandoffCameraValue;
  center: Vector3;
  /** Size of the subject (world units). */
  radius: number;
  /** Where it came from. */
  from: 'param' | 'mesh' | 'instances' | 'portal' | 'look';
}

const spread = new WeakMap<Float32Array, { c: Vector3; r: number }>();

/** Centre and size (1.5 × rms distance) of up to 4096 items, cached per array. */
function itemsSphere(pos: Float32Array, count: number, stride: number): { c: Vector3; r: number } {
  let s = spread.get(pos);
  if (s) return s;
  const n = Math.min(count, 4096);
  const step = count / n;
  const c = new Vector3();
  for (let k = 0; k < n; k++) {
    const i = Math.floor(k * step) * stride;
    c.x += pos[i]!;
    c.y += pos[i + 1]!;
    c.z += pos[i + 2]!;
  }
  c.multiplyScalar(1 / Math.max(1, n));
  let d2 = 0;
  for (let k = 0; k < n; k++) {
    const i = Math.floor(k * step) * stride;
    d2 += (pos[i]! - c.x) ** 2 + (pos[i + 1]! - c.y) ** 2 + (pos[i + 2]! - c.z) ** 2;
  }
  s = { c, r: Math.max(1e-3, 1.5 * Math.sqrt(d2 / Math.max(1, n))) };
  spread.set(pos, s);
  return s;
}

type SubjectKind = Exclude<Subject['from'], 'param'>;
const AUTO: readonly SubjectKind[] = ['mesh', 'instances', 'portal', 'look'];

/**
 * What the side's camera should be about: see the header. Null when the side
 * has no camera (a 2D scene). `fallbackRadius` is a share of the look distance.
 */
export function subject(handoff: HandoffReader, side: Side, params: TransitionParams, fallbackRadius = 0.3): Subject | null {
  const cam = handoff.get('camera', side);
  if (!cam) return null;
  const want = perSide(params.target, side);
  const forced = point3(want);
  const r = num(perSide(params.radius, side), NaN, 1e-4);
  const dist = cam.pos.distanceTo(cam.look);
  if (forced) return { cam, center: forced, radius: Number.isFinite(r) ? r : Math.max(1e-3, dist * fallbackRadius), from: 'param' };
  const order = typeof want === 'string' && (AUTO as readonly string[]).includes(want) ? [want as SubjectKind] : AUTO;
  for (const kind of order) {
    const s = subjectOf(kind, handoff, side, cam, fallbackRadius);
    if (s) {
      if (Number.isFinite(r)) s.radius = r;
      return s;
    }
  }
  return { cam, center: cam.look.clone(), radius: Number.isFinite(r) ? r : Math.max(1e-3, dist * fallbackRadius), from: 'look' };
}

function subjectOf(kind: SubjectKind, handoff: HandoffReader, side: Side, cam: HandoffCameraValue, fallbackRadius: number): Subject | null {
  switch (kind) {
    case 'mesh': {
      const m = handoff.get('mesh', side);
      if (!m || m.world !== cam.world) return null;
      if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
      const bs = m.geometry.boundingSphere!;
      const center = bs.center.clone();
      let radius = bs.radius;
      if (m.matrix) {
        center.applyMatrix4(m.matrix);
        radius *= m.matrix.getMaxScaleOnAxis();
      }
      return { cam, center, radius: Math.max(1e-4, radius), from: 'mesh' };
    }
    case 'instances': {
      const it = handoff.get('instances', side);
      if (!it || it.count < 1 || it.world !== cam.world) return null;
      const s = itemsSphere(it.positions, it.count, it.stride ?? 3);
      const center = s.c.clone();
      let radius = s.r;
      if (it.matrix) {
        center.applyMatrix4(it.matrix);
        radius *= it.matrix.getMaxScaleOnAxis();
      }
      return { cam, center, radius, from: 'instances' };
    }
    case 'portal': {
      const w = handoff.get('portal', side);
      if (!w || w.world !== cam.world) return null;
      const center = new Vector3();
      for (const c of w.corners) center.add(v3.set(c[0], c[1], c[2]));
      center.multiplyScalar(0.25);
      const radius = v3.set(...w.corners[0]).distanceTo(v3b.set(...w.corners[2])) / 2;
      return { cam, center, radius: Math.max(1e-4, radius), from: 'portal' };
    }
    case 'look':
      return { cam, center: cam.look.clone(), radius: Math.max(1e-3, cam.pos.distanceTo(cam.look) * fallbackRadius), from: 'look' };
  }
}

/**
 * The 2D centre of a side (uv, y up) and its size (frame heights): the `origin`
 * param (logical [x, y]), the 'point' handoff, the side's 3D subject projected,
 * else the frame centre with `fallbackR`.
 */
export function subject2d(handoff: HandoffReader, fx: Fx, side: Side, params: TransitionParams, fallbackR = 0.25): { c: [number, number]; r: number } {
  const o = point2(perSide(params.origin, side));
  if (o) return { c: fx.uv(o[0], o[1]), r: fallbackR };
  const pt = handoff.get('point', side);
  if (pt) return { c: fx.uv(pt.x, pt.y), r: pt.r !== undefined ? Math.max(0.01, fx.len(pt.r)) : fallbackR };
  const s = subject(handoff, side, params);
  if (s && s.from !== 'look') {
    const p = s.cam.world.project(s.center, v3);
    if (p.z < 1 && Number.isFinite(p.x + p.y)) {
      // projected size: radius over distance, in frame heights
      const d = Math.max(1e-4, s.cam.pos.distanceTo(s.center));
      const r = s.radius / d / (2 * Math.tan((s.cam.fov * Math.PI) / 360));
      return { c: fx.uv(p.x, p.y), r: Math.min(0.6, Math.max(0.02, r)) };
    }
  }
  return { c: [0.5, 0.5], r: fallbackR };
}

// ---------------------------------------------------------------- cameras

export interface Pose {
  pos: Vector3;
  quat: Quaternion;
  fov: number;
}

export const newPose = (): Pose => ({ pos: new Vector3(), quat: new Quaternion(), fov: 35 });

export function copyPose(src: { pos: Vector3; quat: Quaternion; fov: number }, out: Pose): Pose {
  out.pos.copy(src.pos);
  out.quat.copy(src.quat);
  out.fov = src.fov;
  return out;
}

const UP = new Vector3(0, 1, 0);
const m4 = new Matrix4();
const m4b = new Matrix4();
const v3 = new Vector3();
const v3b = new Vector3();

/** Orientation of a camera at `eye` looking at `target` (`up`, default world up). */
export function lookQuat(eye: Vector3, target: Vector3, out: Quaternion, up: Vector3 = UP): Quaternion {
  m4.lookAt(eye, target, up);
  return out.setFromRotationMatrix(m4);
}

/** Camera axes of an orientation: right, up, forward (into the view). */
export function axes(q: Quaternion, right: Vector3, up: Vector3, fwd: Vector3): void {
  right.set(1, 0, 0).applyQuaternion(q);
  up.set(0, 1, 0).applyQuaternion(q);
  fwd.set(0, 0, -1).applyQuaternion(q);
}

/** Field of view (degrees) that keeps a thing at distance `d` the size it has at `d0` with `fov0`. */
export function dollyFov(fov0: number, d0: number, d: number): number {
  const t = Math.tan((fov0 * Math.PI) / 360) * (d0 / Math.max(1e-6, d));
  return (Math.atan(t) * 360) / Math.PI;
}

/**
 * World -> clip of `world`'s camera seen from `pose` (with its own aspect and
 * focus shift). The camera is put back as it was.
 */
export function viewProj(world: World, pose: Pose, out: Matrix4): Matrix4 {
  const cam = world.camera;
  const kp = v3b.copy(cam.position);
  const kq = qk.copy(cam.quaternion);
  const kf = cam.fov;
  cam.position.copy(pose.pos);
  cam.quaternion.copy(pose.quat);
  cam.fov = pose.fov;
  try {
    world.project(v3.set(0, 0, 0)); // syncs aspect, focus shift and matrices
    out.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  } finally {
    cam.position.copy(kp);
    cam.quaternion.copy(kq);
    cam.fov = kf;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
  return out;
}
const qk = new Quaternion();

/** Steer a side's world to `pose` for its next draw (call from `before`). */
export function steer(cam: HandoffCameraValue, pose: Pose): void {
  cam.world.steer({ pos: pose.pos, quat: pose.quat, fov: pose.fov });
}

/**
 * Camera motion blur of one side, as uniforms: `R` maps clip space of this draw
 * to clip space of `shutter` earlier, `z` is the ndc depth to assume where the
 * scene gives no depth (its subject's), `depth` the scene's depth when it has one.
 * The shader (cine.glsl `reprojMotion`) turns them into a uv motion per pixel.
 */
export class CamBlur {
  readonly R = new Matrix4();
  z = 0;
  on = 0;
  depth: unknown = null;
  hasDepth = 0;
  near = 0.1;
  far = 100;

  /** Motion between two poses of the same camera; `at` is a world point at a typical depth. */
  set(world: World, cur: Pose, prev: Pose, at: Vector3): this {
    viewProj(world, cur, m4b);
    const c = v3.copy(at).applyMatrix4(m4b);
    this.z = Math.min(0.9999, Math.max(-0.9999, c.z));
    viewProj(world, prev, this.R);
    this.R.multiply(m4b.invert());
    this.on = 1;
    return this;
  }

  off(): this {
    this.R.identity();
    this.on = 0;
    return this;
  }

  /** Use the scene's depth ('hdr' handoff with depth) when there is one. */
  withDepth(hdr: { depth?: unknown; near?: number; far?: number } | null): this {
    this.depth = hdr?.depth ?? null;
    this.hasDepth = hdr?.depth ? 1 : 0;
    this.near = hdr?.near ?? 0.1;
    this.far = hdr?.far ?? 100;
    return this;
  }
}

/** Pose of `cam` a moment ago, for motion blur: `pose(p - dp)` of the transition's own path. */
export function shutterP(p: number, dur: number, shutter = 1 / 48): number {
  return p - shutter / Math.max(0.05, dur);
}

/** Uniforms of one side's camera blur (cine.glsl `moving`): tDepth<T>, uR<T>, uCam<T>. */
export function blurUniforms(tag: string): Record<string, unknown> {
  return { [`tDepth${tag}`]: null, [`uR${tag}`]: new Matrix4(), [`uCam${tag}`]: [0, 0, 0] };
}

/** Fill a side's camera blur uniforms from `b` (`img` stands in for a missing depth texture). */
export function applyBlur(u: Record<string, { value: unknown }>, tag: string, b: CamBlur, img: unknown): void {
  u[`tDepth${tag}`]!.value = b.hasDepth ? b.depth : img;
  (u[`uR${tag}`]!.value as Matrix4).copy(b.R);
  u[`uCam${tag}`]!.value = [b.on, b.hasDepth, b.z];
}
