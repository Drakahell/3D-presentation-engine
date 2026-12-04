// Small helpers shared by the library transitions.
import { Vector3 } from 'three';
import type { Rgb } from '../../core/color';
import type { Fx } from '../fx';
import type { HandoffReader, Side } from '../handoff';

/** Point a transition grows from, as uv: the first side that gives one, else `fallback` (logical units). */
export function centreUv(handoff: HandoffReader, fx: Fx, sides: Side[], fallback: readonly [number, number] = [960, 540]): [number, number] {
  const pt = handoff.first('point', ...sides)?.value;
  return fx.uv(pt?.x ?? fallback[0], pt?.y ?? fallback[1]);
}

/** Distance (frame heights) from uv `c` to the farthest corner of a target of aspect `asp`. */
export function reach(c: readonly [number, number], asp: number): number {
  let r = 0;
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) r = Math.max(r, Math.hypot((x - c[0]) * asp, y - c[1]));
  return r;
}

/** Display-referred sRGB -> linear. */
export const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** A palette colour (display-referred) as linear Vector3, or the fallback. */
export function paletteLinear(handoff: HandoffReader, sides: Side[], index: number, fallback: Rgb, out = new Vector3()): Vector3 {
  const pal = handoff.first('palette', ...sides)?.value.colors;
  const c = pal ? pal[Math.min(index, pal.length - 1)]! : fallback;
  return out.set(lin(c[0]), lin(c[1]), lin(c[2]));
}

/** Deterministic 32-bit hash of an integer (for pairing items by seed). */
export function hashInt(x: number): number {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}
