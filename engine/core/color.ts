// Colour values shared by every layer (text, post, decks).

export type Rgb = readonly [number, number, number];
/** sRGB colour: [r, g, b] in 0..1 or '#rgb' / '#rrggbb'. */
export type ColorLike = Rgb | string;

const WHITE: Rgb = [1, 1, 1];

export function parseColor(c: ColorLike | undefined, fallback: Rgb = WHITE): Rgb {
  if (c === undefined) return fallback;
  if (typeof c !== 'string') return c;
  let hex = c.trim().replace(/^#/, '');
  if (hex.length === 3) hex = hex.replace(/./g, (d) => d + d);
  const v = Number.parseInt(hex, 16);
  if (hex.length !== 6 || Number.isNaN(v)) throw new Error(`bad colour "${c}"`);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}
