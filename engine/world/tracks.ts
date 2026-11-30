// Tracks: animate objects and values from beat progress, the same model as
// world.shots — start from a base, blend towards each key in order.
//
//   track(s, ship, { pos: [0, 0, 0] }, [
//     { beat: 1, pos: [40, 5, -20], rot: [0, 1.2, 0] },
//     { beat: 2, from: 0.5, to: 2, scale: 0.2, ease: ease.in3 },
//   ]);
//   track(s, rocks.groups[2], {}, [{ beat: 1, pos: [0, 30, 0] }]);   // a group of instances
//   track(s, mat.uniforms.uGlow, { value: 0 }, [{ beat: 2, value: 1 }]);
//
// Works on any Object3D (meshes, groups, InstanceSet groups, cameras) and on
// `{ value: number }` (material uniforms). A pure function of beat progress:
// going back plays it in reverse and seeking lands on the same pose.
import { Euler, Quaternion, Vector3, type Object3D } from 'three';
import type { SceneState } from '../core/beats';
import { ease as easing, lerp, type Ease } from '../core/math';

type V3 = readonly [number, number, number];

export interface TrackPose {
  pos?: V3;
  /** XYZ Euler angles, radians (blended as rotations: shortest path). */
  rot?: V3;
  scale?: number | V3;
  /** For `{ value }` targets. */
  value?: number;
}

export interface TrackKey extends TrackPose {
  beat: number;
  from?: number;
  to?: number;
  /** Default ease.io3, like shots. */
  ease?: Ease;
}

const v = new Vector3();
const q = new Quaternion();
const e = new Euler();
const s3 = new Vector3();
const scaleVec = (s: number | V3, out: Vector3) => (typeof s === 'number' ? out.setScalar(s) : out.set(s[0], s[1], s[2]));

// Channels the base leaves out start from the target's pose at its first
// track() call (not from the last frame's result: that would make a frame
// depend on the frames before it).
interface Rest {
  pos: Vector3;
  quat: Quaternion;
  scale: Vector3;
  value: number;
}
const rest = new WeakMap<object, Rest>();
function restOf(target: Object3D | { value: number }): Rest {
  let r = rest.get(target);
  if (!r) {
    const o = 'isObject3D' in target ? target : null;
    r = {
      pos: o ? o.position.clone() : new Vector3(),
      quat: o ? o.quaternion.clone() : new Quaternion(),
      scale: o ? o.scale.clone() : new Vector3(1, 1, 1),
      value: o ? 0 : (target as { value: number }).value,
    };
    rest.set(target, r);
  }
  return r;
}

export function track(s: SceneState, target: Object3D | { value: number }, base: TrackPose, keys: readonly TrackKey[]): void {
  const r = restOf(target);
  if ('isObject3D' in target) {
    const o = target;
    if (base.pos) o.position.set(...base.pos);
    else o.position.copy(r.pos);
    if (base.rot) o.quaternion.setFromEuler(e.set(...base.rot));
    else o.quaternion.copy(r.quat);
    if (base.scale !== undefined) scaleVec(base.scale, o.scale);
    else o.scale.copy(r.scale);
    for (const k of keys) {
      const t = s.k(k.beat, k.from ?? 0, k.to ?? s.durs[k.beat] ?? 0, k.ease ?? easing.io3);
      if (t <= 0) continue;
      if (k.pos) o.position.lerp(v.set(...k.pos), t);
      if (k.rot) o.quaternion.slerp(q.setFromEuler(e.set(...k.rot)), t);
      if (k.scale !== undefined) o.scale.lerp(scaleVec(k.scale, s3), t);
    }
    return;
  }
  let x = base.value ?? r.value;
  for (const k of keys) {
    if (k.value === undefined) continue;
    const t = s.k(k.beat, k.from ?? 0, k.to ?? s.durs[k.beat] ?? 0, k.ease ?? easing.io3);
    if (t > 0) x = lerp(x, k.value, t);
  }
  target.value = x;
}
