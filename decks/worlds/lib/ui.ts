// Typography of «Другие миры»: a chapter mark (mono, with a thin rule drawn by
// the scene if it likes), a wide title, body copy, "figures" (a big number in
// gold over a caption), data labels. Blocks are put on a timeline per beat:
// each appears in its beat and fades when a later beat says so.
import { ease, type SceneState, type ShowOptions, type Text, type TextBlock, type TextContent, type TextFx } from '@engine';

export const INK = '#eef2fa';
export const DIM = '#9fa9bf';
export const FAINT = '#5d6880';
export const GOLD = '#f1c27a';
export const CYAN = '#7fdcff';
export const ROSE = '#ff9a8a';

/** Left edge of the text column; the right column starts at X1. */
export const X0 = 128;
export const X1 = 1210;
export const TOTAL = 10;

/** Overlays (text, data) leave before a transition moves the picture and return after it. */
export const presence = (s: SceneState) => ease.smooth((s.enter - 0.6) / 0.35) * (1 - ease.smooth(s.exit / 0.35));

interface Reveal {
  block: TextBlock;
  beat: number;
  at: number;
  dur: number;
  by: ShowOptions['by'];
  stagger: number;
  fx: TextFx | readonly TextFx[];
  until?: number;
  alpha: number;
}

export interface RevealOptions {
  at?: number;
  dur?: number;
  by?: ShowOptions['by'];
  stagger?: number;
  fx?: TextFx | readonly TextFx[];
  /** Fade out when this beat starts. */
  until?: number;
  /** Opacity at rest. */
  alpha?: number;
}

export interface Type {
  /** "03 · МЕТОД ТРАНЗИТОВ" + the title; shown in beat 0. */
  chapter(n: number, kicker: string, title: string, o?: { x?: number; width?: number; size?: number }): [TextBlock, TextBlock];
  body(content: TextContent, x: number, y: number, o?: { width?: number; size?: number; color?: string }): TextBlock;
  figure(big: string, caption: string, x: number, y: number, o?: { width?: number; size?: number; color?: string }): [TextBlock, TextBlock];
  label(content: TextContent, x: number, y: number, o?: { size?: number; color?: string; anchor?: readonly [number, number]; tracking?: number }): TextBlock;
  at(beat: number, blocks: TextBlock | TextBlock[], o?: RevealOptions): void;
  update(s: SceneState): void;
  readonly all: TextBlock[];
}

export function type(text: Text): Type {
  const fx = text.fx;
  const rise = [fx.blurIn({ amount: 0.14 }), fx.rise({ dist: 0.28 })];
  const slide = [fx.blurIn({ amount: 0.08 }), fx.lean({ skew: 0.22, slide: 0.5 })];
  const fade = fx.fade();
  const items: Reveal[] = [];
  const all: TextBlock[] = [];
  const add = (b: TextBlock) => (all.push(b), b);

  const api: Type = {
    all,
    chapter(n, kicker, title, o = {}) {
      const x = o.x ?? X0;
      const k = add(
        text.block(`${String(n).padStart(2, '0')} / ${String(TOTAL).padStart(2, '0')}   ${kicker.toUpperCase()}`, {
          font: 'mono',
          size: 16,
          tracking: 0.32,
          x,
          y: 96,
          color: FAINT,
        }),
      );
      const t = add(text.block(title, { font: 'title', size: o.size ?? 58, tracking: -0.005, lineHeight: 1.12, x, y: 128, color: INK, maxWidth: o.width ?? 980 }));
      items.push({ block: k, beat: 0, at: 0.1, dur: 1, by: 'block', stagger: 0, fx: fade, alpha: 1 });
      items.push({ block: t, beat: 0, at: 0.25, dur: 1.4, by: 'word', stagger: 0.55, fx: rise, alpha: 1 });
      return [k, t];
    },
    body(content, x, y, o = {}) {
      return add(text.block(content, { font: 'text', size: o.size ?? 30, lineHeight: 1.45, maxWidth: o.width ?? 600, x, y, color: o.color ?? DIM }));
    },
    figure(big, caption, x, y, o = {}) {
      const size = o.size ?? 96;
      const b = add(text.block(big, { font: 'display', weight: 500, size, tracking: -0.02, x, y, color: o.color ?? GOLD }));
      const c = add(text.block(caption, { font: 'text', size: 24, lineHeight: 1.42, maxWidth: o.width ?? 440, x, y: y + size * 1.16, color: DIM }));
      return [b, c];
    },
    label(content, x, y, o = {}) {
      return add(text.block(content, { font: 'mono', size: o.size ?? 15, tracking: o.tracking ?? 0.16, x, y, anchor: o.anchor ?? [0, 0], color: o.color ?? DIM }));
    },
    at(beat, blocks, o = {}) {
      const list = Array.isArray(blocks) ? blocks : [blocks];
      list.forEach((block, i) => {
        const multi = block.lineCount > 1;
        const big = block.height > 80 && !multi;
        items.push({
          block,
          beat,
          at: (o.at ?? 0.25) + i * 0.32,
          dur: o.dur ?? (multi ? 1.6 : 1.1),
          by: o.by ?? (multi ? 'line' : big ? 'glyph' : 'word'),
          stagger: o.stagger ?? (multi ? 0.45 : 0.5),
          fx: o.fx ?? (multi ? slide : rise),
          until: o.until,
          alpha: o.alpha ?? 1,
        });
      });
    },
    update(s) {
      // text is not part of the camera's world: it leaves before a transition moves the picture and returns after
      const present = presence(s);
      for (const it of items) {
        // a reveal never outlasts its beat
        const len = s.durs[it.beat] ?? 0;
        const want = it.at + it.dur;
        const k = want > len && want > 0 ? len / want : 1;
        const p = s.k(it.beat, it.at * k, (it.at + it.dur) * k);
        const out = it.until === undefined ? 0 : s.k(it.until, 0, 0.7, ease.io2);
        it.block.opacity = it.alpha * (1 - out) * present;
        it.block.visible = p > 0 && out < 1 && present > 0;
        if (it.block.visible) it.block.show(p, it.fx, { by: it.by, stagger: it.stagger });
      }
    },
  };
  return api;
}
