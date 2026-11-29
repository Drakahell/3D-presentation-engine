// Text effects: small functions that bend one unit (glyph, word, line or the
// whole block) towards its "not yet shown" state.
//
//   q = 1  -> the unit rests exactly where layout put it
//   q = 0  -> fully affected (usually invisible)
//
// Effects compose: offsets and blur add, scales and alpha multiply. A unit is
// transformed about its own centre, so `by: 'word'` turns whole words.
import { ease, lerp, type Ease } from '../core/math';
import { parseColor, type ColorLike } from './layout';

export interface UnitState {
  /** Offset in logical units (y down) and depth. */
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  /** Radians, clockwise on screen. */
  rot: number;
  /** Horizontal shear, x shift per unit of height above the centre. */
  skew: number;
  alpha: number;
  /** Extra edge softness in em. */
  blur: number;
  /** Grow (+) or thin (-) the shapes, em. */
  dilate: number;
  /** Colour multiplier. */
  r: number;
  g: number;
  b: number;
}

export interface FxInfo {
  /** Unit index in reading order, and unit count. */
  index: number;
  count: number;
  /** Position in the stagger order, 0..count-1. */
  rank: number;
  /** Deterministic random 0..1 for this unit; `k` picks independent streams. */
  rand(k?: number): number;
  /** Rest centre and size of the unit in block-local units. */
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** Em size of the unit (its first glyph). */
  em: number;
  /** Block layout size. */
  blockW: number;
  blockH: number;
  /** Time passed to `show` (seconds). */
  time: number;
}

export type TextFx = (u: UnitState, q: number, info: FxInfo) => void;

const io = ease.io3;

/** Opacity only. */
export const fade = ({ curve = ease.out2 as Ease } = {}): TextFx => (u, q) => {
  u.alpha *= curve(q);
};

/** Rise from below (dist in em; negative = drop from above). */
export const rise = ({ dist = 0.6, curve = ease.out3 as Ease, fade: f = true } = {}): TextFx => (u, q, i) => {
  const e = curve(q);
  u.y += dist * i.em * (1 - e);
  if (f) u.alpha *= ease.out2(q);
};

/** Focus pull: soft and slightly swollen, then sharp. */
export const blurIn = ({ amount = 0.12, grow = 0.02 } = {}): TextFx => (u, q) => {
  const r = 1 - ease.out3(q);
  u.blur += amount * r;
  u.dilate += grow * r;
  u.alpha *= ease.out2(Math.min(1, q * 1.6));
};

/** Units fly in from random directions (radius in em). */
export const scatter = ({ radius = 4, spin = 1.2, depth = 0, curve = ease.out4 as Ease } = {}): TextFx => (u, q, i) => {
  const r = 1 - curve(q);
  const a = i.rand(1) * Math.PI * 2;
  const d = radius * i.em * (0.35 + 0.65 * i.rand(2)) * r;
  u.x += Math.cos(a) * d;
  u.y += Math.sin(a) * d;
  u.z += depth * (i.rand(3) - 0.5) * r;
  u.rot += (i.rand(4) - 0.5) * 2 * spin * r;
  u.alpha *= ease.out2(q);
};

/** Hard on/off at the unit's moment (use with stagger near 1). */
export const typewriter = ({ at = 0.02 } = {}): TextFx => (u, q) => {
  if (q < at) u.alpha = 0;
};

/** Pop out of a smaller scale with overshoot. */
export const pop = ({ from = 0.3, overshoot = 2.2 } = {}): TextFx => (u, q) => {
  const s = lerp(from, 1, ease.outBack(q, overshoot));
  u.sx *= s;
  u.sy *= s;
  u.alpha *= Math.min(1, q * 3);
};

/** Letters gather horizontally towards their place from a wider spacing (spread x block width). */
export const gather = ({ spread = 0.6, curve = io }: { spread?: number; curve?: Ease } = {}): TextFx => (u, q, i) => {
  u.x += (i.cx - i.blockW / 2) * spread * (1 - curve(q));
  u.alpha *= ease.out2(q);
};

/** Stand up from a forward lean (skew) with a small slide. */
export const lean = ({ skew = 0.6, slide = 0.5, curve = ease.out3 as Ease } = {}): TextFx => (u, q, i) => {
  const r = 1 - curve(q);
  u.skew += skew * r;
  u.x -= slide * i.em * r;
  u.alpha *= ease.out2(q);
};

/** Flip open around the horizontal axis (squash in y). */
export const unfold = ({ curve = ease.out3 as Ease } = {}): TextFx => (u, q) => {
  u.sy *= Math.max(0.001, curve(q));
  u.alpha *= Math.min(1, q * 2);
};

/** Tint from a colour to the rest colour. */
export const tint = ({ color = '#ffffff' as ColorLike, curve = io }: { color?: ColorLike; curve?: Ease } = {}): TextFx => {
  const c = parseColor(color);
  return (u, q) => {
    const k = curve(q);
    u.r *= lerp(c[0], 1, k);
    u.g *= lerp(c[1], 1, k);
    u.b *= lerp(c[2], 1, k);
  };
};

/** Continuous bob; q scales the amplitude (q = 1 -> full wave). Pass `time` to show(). */
export const wave = ({ amp = 0.08, freq = 0.55, speed = 2.4 } = {}): TextFx => (u, q, i) => {
  u.y += Math.sin(i.time * speed - i.index * freq) * amp * i.em * q;
};

/** Run an effect only inside the q window [a, b]. */
export const span = (fx: TextFx, a: number, b: number): TextFx => (u, q, i) => fx(u, b > a ? Math.min(1, Math.max(0, (q - a) / (b - a))) : q >= b ? 1 : 0, i);

/** Apply several effects as one. */
export const chain = (...fxs: TextFx[]): TextFx => (u, q, i) => {
  for (const f of fxs) f(u, q, i);
};

/** Bundle for `ctx.text.fx`. */
export const textFx = { fade, rise, blurIn, scatter, typewriter, pop, gather, lean, unfold, tint, wave, span, chain };
