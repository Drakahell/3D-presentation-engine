// The deck's typography: a chapter header, body copy and big "fact" numbers,
// plus a tiny timeline that shows each block in its beat and fades it out
// when a later beat replaces it.
import { ease, type SceneState, type ShowOptions, type Text, type TextBlock, type TextContent, type TextFx } from '@engine';

export const INK = '#eef1f8';
export const DIM = '#a6aec2';
export const FAINT = '#6b7489';
export const WARM = '#ffcf9a';
export const COOL = '#a9c8ff';

/** Left margin of the text column. */
export const X0 = 120;

export interface Reveal {
  block: TextBlock;
  beat: number;
  /** Seconds into the beat. */
  at?: number;
  dur?: number;
  by?: ShowOptions['by'];
  stagger?: number;
  fx?: TextFx | readonly TextFx[];
  /** Fade out when this beat starts. */
  until?: number;
  /** Opacity at rest (default 1). */
  alpha?: number;
}

export interface Typesetter {
  header(n: number | null, kicker: string, title: string, x?: number): TextBlock[];
  body(content: TextContent, y: number, opts?: { x?: number; width?: number; size?: number; color?: string }): TextBlock;
  fact(big: string, caption: string, x: number, y: number, opts?: { width?: number; size?: number; color?: string }): [TextBlock, TextBlock];
  label(content: TextContent, x: number, y: number, opts?: { size?: number; color?: string; anchor?: readonly [number, number] }): TextBlock;
  /** Register blocks on the timeline. */
  at(beat: number, blocks: TextBlock | TextBlock[], opts?: Omit<Reveal, 'block' | 'beat'>): void;
  update(s: SceneState): void;
  /** Every block in drawing order. */
  readonly all: TextBlock[];
}

export function typesetter(text: Text): Typesetter {
  const fx = text.fx;
  const rise = [fx.blurIn({ amount: 0.16 }), fx.rise({ dist: 0.3 })];
  const lean = [fx.blurIn({ amount: 0.1 }), fx.lean({ skew: 0.3, slide: 0.6 })];
  const items: Reveal[] = [];
  const all: TextBlock[] = [];
  const add = <T extends TextBlock>(b: T) => (all.push(b), b);

  return {
    all,
    header(n, kicker, title, x = X0) {
      const k = add(
        text.block(n === null ? kicker.toUpperCase() : `${String(n).padStart(2, '0')}   ${kicker.toUpperCase()}`, {
          font: 'mono',
          size: 17,
          tracking: 0.3,
          x,
          y: 104,
          color: FAINT,
        }),
      );
      const t = add(text.block(title, { font: 'display', size: 70, tracking: -0.01, x, y: 134, color: INK, maxWidth: 1100 }));
      items.push({ block: k, beat: 0, at: 0.1, dur: 0.9, by: 'block', fx: fx.fade() });
      items.push({ block: t, beat: 0, at: 0.25, dur: 1.3, by: 'word', stagger: 0.5, fx: rise });
      return [k, t];
    },
    body(content, y, o = {}) {
      return add(
        text.block(content, { font: 'text', size: o.size ?? 31, lineHeight: 1.48, maxWidth: o.width ?? 620, x: o.x ?? X0, y, color: o.color ?? DIM }),
      );
    },
    fact(big, caption, x, y, o = {}) {
      const b = add(text.block(big, { font: 'display', size: o.size ?? 92, tracking: -0.02, x, y, color: o.color ?? INK }));
      const c = add(text.block(caption, { font: 'text', size: 24, lineHeight: 1.45, maxWidth: o.width ?? 460, x, y: y + (o.size ?? 92) * 1.18, color: DIM }));
      return [b, c];
    },
    label(content, x, y, o = {}) {
      return add(text.block(content, { font: 'mono', size: o.size ?? 18, tracking: 0.12, x, y, anchor: o.anchor ?? [0, 0], color: o.color ?? DIM }));
    },
    at(beat, blocks, o = {}) {
      const list = Array.isArray(blocks) ? blocks : [blocks];
      list.forEach((block, i) => {
        const big = block.height > 80 && block.lineCount === 1;
        items.push({
          block,
          beat,
          at: (o.at ?? 0.2) + i * 0.35,
          dur: o.dur ?? (block.lineCount > 1 ? 1.6 : 1.1),
          by: o.by ?? (block.lineCount > 1 ? 'line' : big ? 'glyph' : 'word'),
          stagger: o.stagger ?? (block.lineCount > 1 ? 0.45 : 0.5),
          fx: o.fx ?? (block.lineCount > 1 ? lean : rise),
          until: o.until,
          alpha: o.alpha,
        });
      });
    },
    update(s) {
      for (const it of items) {
        // a reveal never outlasts its beat: squeeze it into the beat's duration
        const len = s.durs[it.beat] ?? 0;
        const want = (it.at ?? 0) + (it.dur ?? 1.2);
        const k = want > len && want > 0 ? len / want : 1;
        const at = (it.at ?? 0) * k;
        const p = s.k(it.beat, at, at + (it.dur ?? 1.2) * k);
        const out = it.until === undefined ? 0 : s.k(it.until, 0, 0.7, ease.io2);
        it.block.opacity = (it.alpha ?? 1) * (1 - out);
        it.block.visible = p > 0 && out < 1;
        if (it.block.visible) it.block.show(p, it.fx ?? rise, { by: it.by ?? 'word', stagger: it.stagger ?? 0.5 });
      }
    },
  };
}
