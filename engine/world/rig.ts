// Camera rig: a smooth path through key poses, driven by beat progress.
//
//   world.rig(s, { pos: [0, 40, 900], look: [0, 0, 0], fov: 50 }, [
//     { beat: 0, pos: [-200, 60, 500], look: [0, 0, 200] },
//     { beat: 0, from: 3, pos: [100, 20, 250], look: [400, 0, -100], fov: 40 },
//     { beat: 1, pos: [300, 10, -50], look: [600, 0, -400] },
//   ], 3);
//
// Unlike world.shots (each shot blends towards its pose), the camera moves
// along one centripetal Catmull-Rom curve through all the key positions (and a
// second one through the look targets), so passing a key does not kink the
// path. Keys run in order: key i moves the camera from key i-1 to key i during
// its beat's seconds from..to; the parameter is the sum of the keys' eased
// progress, so it is a pure function of beat progress (reverse and seek work).
// Keys must not overlap in time. fov and roll follow the same curve shape.
import { Vector3 } from 'three';
import type { SceneState } from '../core/beats';
import { ease as easing, type Ease } from '../core/math';

type V3 = readonly [number, number, number];

export interface RigPose {
  pos?: V3;
  look?: V3;
  fov?: number;
  roll?: number;
}

export interface RigKey extends RigPose {
  beat: number;
  /** Seconds into the beat (default 0 .. the beat's duration). */
  from?: number;
  to?: number;
  /** Default ease.io2 (gentle starts and stops: the curve already keeps the motion continuous). */
  ease?: Ease;
}

export interface RigState {
  pos: Vector3;
  look: Vector3;
  fov: number;
  roll: number;
}

/** Centripetal Catmull-Rom (alpha 0.5) between p1 and p2 at t (0..1), per component, for `dim` values. */
function catmull(p0: number[], p1: number[], p2: number[], p3: number[], t: number, out: number[]): void {
  const dist = (a: number[], b: number[]) => {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += (a[i]! - b[i]!) ** 2;
    return Math.max(1e-6, Math.sqrt(Math.sqrt(s)));
  };
  const t0 = 0;
  const t1 = t0 + dist(p0, p1);
  const t2 = t1 + dist(p1, p2);
  const t3 = t2 + dist(p2, p3);
  const u = t1 + (t2 - t1) * t;
  for (let i = 0; i < out.length; i++) {
    const a1 = ((t1 - u) * p0[i]! + (u - t0) * p1[i]!) / (t1 - t0);
    const a2 = ((t2 - u) * p1[i]! + (u - t1) * p2[i]!) / (t2 - t1);
    const a3 = ((t3 - u) * p2[i]! + (u - t2) * p3[i]!) / (t3 - t2);
    const b1 = ((t2 - u) * a1 + (u - t0) * a2) / (t2 - t0);
    const b2 = ((t3 - u) * a2 + (u - t1) * a3) / (t3 - t1);
    out[i] = ((t2 - u) * b1 + (u - t1) * b2) / (t2 - t1);
  }
}

/** Point at parameter tau (0..n-1) of a curve through `pts` (ends extended by reflection). */
function curve(pts: number[][], tau: number, out: number[]): void {
  const n = pts.length;
  if (n === 1) {
    for (let i = 0; i < out.length; i++) out[i] = pts[0]![i]!;
    return;
  }
  const seg = Math.min(n - 2, Math.max(0, Math.floor(tau)));
  const t = Math.min(1, Math.max(0, tau - seg));
  const p1 = pts[seg]!;
  const p2 = pts[seg + 1]!;
  const p0 = seg > 0 ? pts[seg - 1]! : p1.map((v, i) => 2 * v - p2[i]!);
  const p3 = seg + 2 < n ? pts[seg + 2]! : p2.map((v, i) => 2 * v - p1[i]!);
  catmull(p0, p1, p2, p3, t, out);
}

const tmp3 = [0, 0, 0];
const tmp1 = [0];

/** Evaluate the rig into `out` (base pose + keys; omitted fields carry the previous key's). */
export function rigPose(s: SceneState, base: RigPose, keys: readonly RigKey[], fallbackFov: number, out: RigState): void {
  const pos: number[][] = [[...(base.pos ?? [0, 0, 5])]];
  const look: number[][] = [[...(base.look ?? [0, 0, 0])]];
  const fov: number[][] = [[base.fov ?? fallbackFov]];
  const roll: number[][] = [[base.roll ?? 0]];
  let tau = 0;
  for (const k of keys) {
    pos.push(k.pos ? [...k.pos] : pos[pos.length - 1]!);
    look.push(k.look ? [...k.look] : look[look.length - 1]!);
    fov.push(k.fov !== undefined ? [k.fov] : fov[fov.length - 1]!);
    roll.push(k.roll !== undefined ? [k.roll] : roll[roll.length - 1]!);
    const len = s.durs[k.beat] ?? 0;
    tau += s.k(k.beat, k.from ?? 0, k.to ?? len, k.ease ?? easing.io2);
  }
  curve(pos, tau, tmp3);
  out.pos.set(tmp3[0]!, tmp3[1]!, tmp3[2]!);
  curve(look, tau, tmp3);
  out.look.set(tmp3[0]!, tmp3[1]!, tmp3[2]!);
  curve(fov, tau, tmp1);
  out.fov = tmp1[0]!;
  curve(roll, tau, tmp1);
  out.roll = tmp1[0]!;
}

export const rigState = (): RigState => ({ pos: new Vector3(), look: new Vector3(), fov: 35, roll: 0 });
