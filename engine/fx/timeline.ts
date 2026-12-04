// Timelines for transition authors: named phases over p (or any 0..1 progress),
// each eased 0..1 inside its window. A pure function of p, so scrubbing,
// hurry and reverse ('mirror') need nothing else.
//
//   const tl = timeline({ crack: [0, 0.1], fly: [0.1, 0.8, ease.io3], land: [0.7, 1] });
//   const k = tl(p);  // k.crack, k.fly, k.land in 0..1
//
// `stagger(p, start, span, t)` gives a phase that starts later for larger
// t in 0..1 (a delay by distance or by a hash): `span` is how long each one takes.
import { clamp, type Ease } from '../core/math';

export type Phase = readonly [from: number, to: number, ease?: Ease];

/** Eased 0..1 of `p` over [a, b]. */
export function phase(p: number, a: number, b: number, e?: Ease): number {
  const v = b > a ? clamp((p - a) / (b - a)) : p >= b ? 1 : 0;
  return e ? e(v) : v;
}

export function timeline<K extends string>(spec: Record<K, Phase>): (p: number) => Record<K, number> {
  const keys = Object.keys(spec) as K[];
  const out = {} as Record<K, number>;
  return (p) => {
    for (const k of keys) {
      const [a, b, e] = spec[k];
      out[k] = phase(p, a, b, e);
    }
    return out;
  };
}

/** Phase of one of many: item `t` (0..1) starts at `start + t * (1 - start - span)` and lasts `span`. */
export function stagger(p: number, start: number, span: number, t: number, e?: Ease): number {
  const a = start + t * Math.max(0, 1 - start - span);
  return phase(p, a, a + span, e);
}
