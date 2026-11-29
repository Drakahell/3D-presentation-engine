// Text layout: styled runs -> positioned glyphs, lines and words.
//
// Units are logical stage units (the 1920x1080 frame); y grows downwards and
// (0, 0) is the top-left corner of the layout box. Breakable whitespace just
// advances the pen; every other character (no-break spaces included) is a glyph.
import type { GlyphAtlas } from './atlas';
import type { Font, FontRegistry } from './fonts';

export type Rgb = readonly [number, number, number];
/** sRGB colour: [r, g, b] in 0..1 or '#rgb' / '#rrggbb'. */
export type ColorLike = Rgb | string;

export interface TextStyle {
  /** Font role (default 'text'). */
  font?: string;
  /** Em size in logical units (default 48). */
  size?: number;
  weight?: number;
  italic?: boolean;
  /** On a run: replaces the block colour for that run. */
  color?: ColorLike;
  /** Extra letter spacing in em. */
  tracking?: number;
}

export interface TextRun extends TextStyle {
  text: string;
}

/** Plain string, or runs with their own style (strings inherit the block style). */
export type TextContent = string | ReadonlyArray<string | TextRun>;

export interface LayoutOptions extends TextStyle {
  /** Wrap width in logical units (default: no wrapping). */
  maxWidth?: number;
  align?: 'left' | 'center' | 'right' | 'justify';
  /** Line advance as a multiple of the line's largest size (default 1.2). */
  lineHeight?: number;
  /** Pair kerning (default true). */
  kerning?: boolean;
}

export interface LaidGlyph {
  ch: string;
  font: Font;
  size: number;
  /** Pen origin on the baseline. */
  x: number;
  y: number;
  advance: number;
  /** Run colour, or null for the block colour. */
  color: Rgb | null;
  /** Indices of this glyph's word and line. */
  word: number;
  line: number;
}

export interface LineInfo {
  /** Glyph index range [start, end). */
  start: number;
  end: number;
  /** Baseline y. */
  baseline: number;
  top: number;
  height: number;
  /** Left edge after alignment, and inked width. */
  x: number;
  width: number;
}

export interface Layout {
  glyphs: LaidGlyph[];
  lines: LineInfo[];
  /** Glyph index range [start, end) per word. */
  words: [number, number][];
  width: number;
  height: number;
}

interface Char {
  ch: string;
  font: Font;
  size: number;
  tracking: number;
  color: Rgb | null;
}

interface Item {
  kind: 'word' | 'space' | 'break';
  chars: Char[];
  /** Advance of each char including tracking and kerning towards the next one in the item. */
  adv: number[];
  width: number;
  /** Word counter value for word items. */
  word: number;
}

const WHITE: Rgb = [1, 1, 1];
/** Breakable whitespace; no-break spaces (U+00A0, U+2007, U+202F) are part of the word. */
const SPACE = /^[^\S\u00A0\u2007\u202F]$/u;
/** A line may break after these characters even without a space. */
const SOFT_BREAK = /^[-‐–—/]$/u;
/** A spaced dash never starts a line: it stays with the word before it. */
const DASH = /^[–—]$/u;

export function parseColor(c: ColorLike | undefined, fallback: Rgb = WHITE): Rgb {
  if (c === undefined) return fallback;
  if (typeof c !== 'string') return c;
  let hex = c.trim().replace(/^#/, '');
  if (hex.length === 3) hex = hex.replace(/./g, (d) => d + d);
  const v = Number.parseInt(hex, 16);
  if (hex.length !== 6 || Number.isNaN(v)) throw new Error(`bad colour "${c}"`);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

export function layoutText(content: TextContent, opts: LayoutOptions, fonts: FontRegistry, atlas: GlyphAtlas): Layout {
  const runs = typeof content === 'string' ? [content] : content;
  const kerning = opts.kerning ?? true;
  const maxWidth = opts.maxWidth ?? Infinity;
  const lineHeight = opts.lineHeight ?? 1.2;
  const align = opts.align ?? 'left';

  // ---- 1. characters with resolved style ----
  const chars: Char[] = [];
  for (const r of runs) {
    const run: TextRun = typeof r === 'string' ? { text: r } : r;
    const font = fonts.get(run.font ?? opts.font ?? 'text', run.weight ?? opts.weight, run.italic ?? opts.italic);
    const size = run.size ?? opts.size ?? 48;
    const tracking = (run.tracking ?? opts.tracking ?? 0) * size;
    const color = run.color === undefined ? null : parseColor(run.color);
    for (const ch of run.text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ')) chars.push({ ch, font, size, tracking, color });
  }

  // ---- 2. items: words (split after soft-break characters), spaces, hard breaks ----
  const items: Item[] = [];
  let word = -1;
  let inWord = false;
  let cur: Item | null = null;
  for (const c of chars) {
    if (c.ch === '\n') {
      items.push({ kind: 'break', chars: [], adv: [], width: 0, word: -1 });
      cur = null;
      inWord = false;
      continue;
    }
    const kind = SPACE.test(c.ch) ? 'space' : 'word';
    if (kind === 'word' && !inWord) word++;
    inWord = kind === 'word';
    if (!cur || cur.kind !== kind) {
      cur = { kind, chars: [], adv: [], width: 0, word: kind === 'word' ? word : -1 };
      items.push(cur);
    }
    cur.chars.push(c);
    if (kind === 'word' && SOFT_BREAK.test(c.ch)) cur = null; // next char starts a new item of the same word
  }

  const advanceOf = (c: Char, next: Char | undefined): number => {
    let a = atlas.advance(c.font, c.ch) * c.size + c.tracking;
    if (kerning && next && next.font === c.font && next.size === c.size) a += atlas.kern(c.font, c.ch, next.ch) * c.size;
    return a;
  };
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    for (let j = 0; j < it.chars.length; j++) {
      // Kern across item boundaries too (e.g. "T" + "o" split by a soft break).
      const next = it.chars[j + 1] ?? items[i + 1]?.chars[0];
      const a = advanceOf(it.chars[j]!, next);
      it.adv.push(a);
      it.width += a;
    }
  }

  // ---- 3. greedy line breaking ----
  interface Line {
    items: Item[];
    hard: boolean;
    /** Started by wrapping (not by the text start or a hard break). */
    wrapped: boolean;
  }
  const lines: Line[] = [{ items: [], hard: false, wrapped: false }];
  let lineW = 0;
  let pendingSpace: Item | null = null;
  const pushLine = (hard: boolean) => {
    lines[lines.length - 1]!.hard = hard;
    lines.push({ items: [], hard: false, wrapped: !hard });
    lineW = 0;
    pendingSpace = null;
  };
  /** Width that has to fit on the line together with word k: a following " —". */
  const glued = (k: number): number => {
    const sp = items[k + 1];
    const d = items[k + 2];
    return sp?.kind === 'space' && d?.kind === 'word' && DASH.test(d.chars[0]!.ch) ? sp.width + d.width : 0;
  };
  for (let k = 0; k < items.length; k++) {
    const it = items[k]!;
    const line = lines[lines.length - 1]!;
    if (it.kind === 'break') {
      pushLine(true);
      continue;
    }
    if (it.kind === 'space') {
      if (line.items.length) pendingSpace = it;
      else if (!line.wrapped) {
        // Indentation at the start of the text or after a hard break is kept; a wrapped line drops it.
        line.items.push(it);
        lineW += it.width;
      }
      continue;
    }
    const spaceW: number = pendingSpace ? pendingSpace.width : 0;
    const keepDash = pendingSpace !== null && DASH.test(it.chars[0]!.ch);
    if (line.items.length && !keepDash && lineW + spaceW + it.width + glued(k) > maxWidth) {
      pushLine(false);
    } else if (pendingSpace) {
      line.items.push(pendingSpace);
      lineW += spaceW;
      pendingSpace = null;
    }
    // A word wider than the whole line is split between characters.
    if (it.width > maxWidth && maxWidth > 0) {
      let piece: Item = { ...it, chars: [], adv: [], width: 0 };
      for (let j = 0; j < it.chars.length; j++) {
        const a = it.adv[j]!;
        if (piece.chars.length && lineW + piece.width + a > maxWidth) {
          lines[lines.length - 1]!.items.push(piece);
          pushLine(false);
          piece = { ...it, chars: [], adv: [], width: 0 };
        }
        piece.chars.push(it.chars[j]!);
        piece.adv.push(a);
        piece.width += a;
      }
      lines[lines.length - 1]!.items.push(piece);
      lineW += piece.width;
      continue;
    }
    lines[lines.length - 1]!.items.push(it);
    lineW += it.width;
  }
  if (!lines[lines.length - 1]!.items.length && lines.length > 1 && !lines[lines.length - 2]!.hard) lines.pop();

  // ---- 4. vertical metrics, alignment, glyph positions ----
  const fallbackSize = opts.size ?? 48;
  const fallbackFont = fonts.get(opts.font ?? 'text', opts.weight, opts.italic);
  const measured = lines.map((l) => {
    let w = 0;
    let asc = 0;
    let desc = 0;
    let size = 0;
    let spaces = 0;
    let seenWord = false;
    for (const it of l.items) {
      w += it.width;
      if (it.kind === 'space' && seenWord) spaces++; // indentation is not stretched
      if (it.kind === 'word') seenWord = true;
      for (const c of it.chars) {
        const m = atlas.metrics(c.font);
        asc = Math.max(asc, m.ascent * c.size);
        desc = Math.max(desc, m.descent * c.size);
        size = Math.max(size, c.size);
      }
    }
    if (!size) {
      const m = atlas.metrics(fallbackFont);
      size = fallbackSize;
      asc = m.ascent * size;
      desc = m.descent * size;
    }
    // The last char's tracking does not count towards the visible width.
    const last = l.items[l.items.length - 1];
    if (last?.chars.length) w -= last.chars[last.chars.length - 1]!.tracking;
    return { w, asc, desc, size, spaces };
  });

  const width = Number.isFinite(maxWidth) ? maxWidth : Math.max(0, ...measured.map((m) => m.w));
  const out: Layout = { glyphs: [], lines: [], words: [], width, height: 0 };
  let top = 0;
  lines.forEach((l, li) => {
    const m = measured[li]!;
    const lh = m.size * lineHeight;
    const baseline = top + (lh - (m.asc + m.desc)) / 2 + m.asc;
    const justify = align === 'justify' && !l.hard && li < lines.length - 1 && m.spaces > 0;
    const extra = justify ? (width - m.w) / m.spaces : 0;
    let x = align === 'center' ? (width - m.w) / 2 : align === 'right' ? width - m.w : 0;
    const x0 = x;
    const start = out.glyphs.length;
    let seenWord = false;
    for (const it of l.items) {
      if (it.kind === 'space') {
        x += it.width + (seenWord ? extra : 0);
        continue;
      }
      seenWord = true;
      for (let j = 0; j < it.chars.length; j++) {
        const c = it.chars[j]!;
        out.glyphs.push({ ch: c.ch, font: c.font, size: c.size, x, y: baseline, advance: it.adv[j]!, color: c.color, word: it.word, line: li });
        x += it.adv[j]!;
      }
    }
    out.lines.push({ start, end: out.glyphs.length, baseline, top, height: lh, x: x0, width: justify ? width : m.w });
    top += lh;
  });
  out.height = top;

  // Words renumbered densely (a word may have been split by wrapping, which is fine).
  const remap = new Map<number, number>();
  out.glyphs.forEach((g, i) => {
    let w = remap.get(g.word);
    if (w === undefined) {
      w = remap.size;
      remap.set(g.word, w);
      out.words.push([i, i + 1]);
    }
    g.word = w;
    out.words[w]![1] = i + 1;
  });
  return out;
}
