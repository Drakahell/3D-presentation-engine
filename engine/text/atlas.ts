// Glyph atlas: one single-channel texture shared by every text block.
//
// Glyphs are drawn with Canvas2D and stored either as a signed distance field
// (rasterised at EM texels per em, crisp at any scale) or, for small text, as
// plain coverage rasterised at the exact pixel size it is shown at. A
// one-channel field rounds corners by about one of its texels, which shows once
// a glyph is magnified (a 120-unit title in 4K is 240 px per em, 3.75 x EM):
// large glyphs get a finer field (EM_HD texels per em, same spread in em) so
// serifs and corners stay sharp. All kinds live side by side in the same
// texture, so one block = one draw call.
//
// When the atlas is full it grows (up to `maxSize`); when it cannot grow it is
// wiped and `generation` changes, which makes every block re-resolve its glyphs.
import { DataTexture, LinearFilter, NoColorSpace, RedFormat, UnsignedByteType, Vector2 } from 'three';
import type { Font } from './fonts';
import { SdfBuilder } from './sdf';

/** Texels per em of SDF glyphs. */
export const EM = 64;
/** SDF range in texels on each side of the edge (also the glyph padding). */
export const SPREAD = 16;
/** Spread in em units. */
export const SPREAD_EM = SPREAD / EM;
/** Texels per em of fine distance glyphs (large text), and their spread: the same in em. */
export const EM_HD = 192;
export const SPREAD_HD = SPREAD_EM * EM_HD;

const RASTER_PAD = 1;
const GAP = 1;
const START_SIZE = 1024;
const PROBE = 'AaЯя09';

export interface GlyphEntry {
  /** Texel rect in the atlas. */
  tx: number;
  ty: number;
  tw: number;
  th: number;
  /** Quad relative to the pen origin on the baseline, em units, y down. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Coverage texels (true) or distance texels (false). */
  raster: boolean;
  /** Distance texels at EM_HD per em (false: EM). */
  hd: boolean;
  /** No ink (space, control character): nothing to draw. */
  empty: boolean;
}

export interface FontMetrics {
  /** All in em units. */
  ascent: number;
  descent: number;
  capHeight: number;
  xHeight: number;
}

interface Shelf {
  y: number;
  h: number;
  x: number;
}

type Ctx2D = CanvasRenderingContext2D;

const EMPTY: GlyphEntry = { tx: 0, ty: 0, tw: 0, th: 0, x0: 0, y0: 0, x1: 0, y1: 0, raster: false, hd: false, empty: true };

function canvas2d(w: number, h: number): Ctx2D {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas2D is not available');
  return ctx;
}

export class GlyphAtlas {
  /** Shared uniforms: every text material references these objects. */
  readonly texture: { value: DataTexture };
  readonly size: { value: Vector2 };
  /** Changes whenever cached glyph entries become invalid. */
  generation = 0;

  private data: Uint8Array;
  private w = START_SIZE;
  private h = START_SIZE;
  private shelves: Shelf[] = [];
  private bottom = 0;
  private dirty = true;
  private readonly glyphs = new Map<string, GlyphEntry>();
  private readonly advances = new Map<string, number>();
  private readonly kerns = new Map<string, number>();
  private readonly metricsCache = new Map<string, FontMetrics>();
  private readonly checked = new Set<string>();
  private readonly measure = canvas2d(8, 8);
  private draw = canvas2d(256, 256);
  private measureFont = '';
  private drawFont = '';
  private readonly sdf = new SdfBuilder();
  private warnedFull = false;

  constructor(private readonly maxSize = 4096) {
    this.data = new Uint8Array(this.w * this.h);
    this.texture = { value: this.makeTexture() };
    this.size = { value: new Vector2(this.w, this.h) };
  }

  metrics(font: Font): FontMetrics {
    let m = this.metricsCache.get(font.id);
    if (!m) {
      this.useMeasure(font);
      const hg = this.measure.measureText('Hg');
      const ascent = (hg.fontBoundingBoxAscent ?? hg.actualBoundingBoxAscent) / EM;
      const descent = (hg.fontBoundingBoxDescent ?? hg.actualBoundingBoxDescent) / EM;
      m = {
        ascent,
        descent,
        capHeight: this.measure.measureText('H').actualBoundingBoxAscent / EM || ascent * 0.7,
        xHeight: this.measure.measureText('x').actualBoundingBoxAscent / EM || ascent * 0.5,
      };
      this.metricsCache.set(font.id, m);
    }
    return m;
  }

  /** Horizontal advance in em. */
  advance(font: Font, ch: string): number {
    const key = `${font.id}\u0000${ch}`;
    let a = this.advances.get(key);
    if (a === undefined) {
      this.useMeasure(font);
      a = this.measure.measureText(ch).width / EM;
      this.advances.set(key, a);
    }
    return a;
  }

  /** Kerning between two characters in em (usually <= 0). */
  kern(font: Font, a: string, b: string): number {
    const key = `${font.id}\u0000${a}${b}`;
    let k = this.kerns.get(key);
    if (k === undefined) {
      this.useMeasure(font);
      k = this.measure.measureText(a + b).width / EM - this.advance(font, a) - this.advance(font, b);
      if (Math.abs(k) < 1e-4) k = 0;
      this.kerns.set(key, k);
    }
    return k;
  }

  /**
   * Glyph entry; `px` > 0 asks for coverage rasterised at that pixel size per em,
   * else a distance field (`hd`: the fine one, for large text).
   */
  glyph(font: Font, ch: string, px = 0, hd = false): GlyphEntry {
    if (px > 0) hd = false;
    const key = `${font.id}\u0000${ch}\u0000${hd ? 'hd' : px}`;
    let g = this.glyphs.get(key);
    if (!g) {
      this.checkLoaded(font);
      g = this.rasterise(font, ch, px, hd) ?? EMPTY;
      // A wipe inside rasterise() invalidated the map; the new entry is still valid.
      this.glyphs.set(key, g);
    }
    return g;
  }

  /** Upload pending texel changes. Call once per frame before drawing. */
  flush(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.texture.value.needsUpdate = true;
  }

  dispose(): void {
    this.texture.value.dispose();
  }

  // ---------- internals ----------

  private makeTexture(): DataTexture {
    const t = new DataTexture(this.data, this.w, this.h, RedFormat, UnsignedByteType);
    t.colorSpace = NoColorSpace;
    t.minFilter = t.magFilter = LinearFilter;
    t.generateMipmaps = false;
    t.unpackAlignment = 1;
    t.flipY = false;
    t.needsUpdate = true;
    return t;
  }

  private useMeasure(font: Font): void {
    if (this.measureFont === font.id) return;
    this.measureFont = font.id;
    this.measure.font = font.css(EM);
  }

  /** Web fonts used with a weight/style nobody preloaded: load, then redraw everything. */
  private checkLoaded(font: Font): void {
    if (this.checked.has(font.id)) return;
    this.checked.add(font.id);
    const css = font.css(EM);
    if (document.fonts.check(css, PROBE)) return;
    void document.fonts.load(css, PROBE).then(() => {
      this.metricsCache.clear();
      this.advances.clear();
      this.kerns.clear();
      this.measureFont = '';
      this.drawFont = '';
      this.wipe();
    });
  }

  private rasterise(font: Font, ch: string, px: number, hd: boolean): GlyphEntry | null {
    const raster = px > 0;
    const size = raster ? px : hd ? EM_HD : EM;
    const spread = hd ? SPREAD_HD : SPREAD;
    const pad = raster ? RASTER_PAD : spread;
    const css = font.css(size);
    let ctx = this.draw;
    if (this.drawFont !== css) {
      ctx.font = css;
      this.drawFont = css;
    }
    const m = ctx.measureText(ch);
    const left = Math.ceil(m.actualBoundingBoxLeft) + 1;
    const right = Math.ceil(m.actualBoundingBoxRight) + 1;
    const ascent = Math.ceil(m.actualBoundingBoxAscent) + 1;
    const descent = Math.ceil(m.actualBoundingBoxDescent) + 1;
    if (m.actualBoundingBoxRight + m.actualBoundingBoxLeft <= 0 || m.actualBoundingBoxAscent + m.actualBoundingBoxDescent <= 0) {
      return null;
    }
    const ox = pad + left;
    const oy = pad + ascent;
    const w = ox + right + pad;
    const h = oy + descent + pad;

    if (ctx.canvas.width < w || ctx.canvas.height < h) {
      ctx = this.draw = canvas2d(Math.max(ctx.canvas.width, w), Math.max(ctx.canvas.height, h));
      ctx.font = css;
      this.drawFont = css;
    }
    ctx.clearRect(0, 0, w, h);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fff';
    ctx.fillText(ch, ox, oy);
    const pixels = ctx.getImageData(0, 0, w, h).data;

    let slot = this.alloc(w, h);
    if (!slot) {
      this.wipe();
      slot = this.alloc(w, h);
      if (!slot) return null;
    }
    const [tx, ty] = slot;
    if (raster) {
      for (let y = 0; y < h; y++) {
        const row = (ty + y) * this.w + tx;
        for (let x = 0; x < w; x++) this.data[row + x] = pixels[(y * w + x) * 4 + 3]!;
      }
    } else {
      this.sdf.build(pixels, w, h, spread, this.data, ty * this.w + tx, this.w);
    }
    this.dirty = true;
    return {
      tx,
      ty,
      tw: w,
      th: h,
      x0: -ox / size,
      y0: -oy / size,
      x1: (w - ox) / size,
      y1: (h - oy) / size,
      raster,
      hd: !raster && hd,
      empty: false,
    };
  }

  private alloc(w: number, h: number): [number, number] | null {
    for (;;) {
      const slot = this.place(w, h);
      if (slot) return slot;
      if (!this.grow()) {
        if (!this.warnedFull) {
          this.warnedFull = true;
          console.warn(`[text] glyph atlas full at ${this.w}x${this.h}; wiping it (glyphs are redrawn on demand)`);
        }
        return null;
      }
    }
  }

  private place(w: number, h: number): [number, number] | null {
    let best: Shelf | null = null;
    let fallback: Shelf | null = null;
    for (const s of this.shelves) {
      if (h > s.h || s.x + w > this.w) continue;
      if (h >= s.h * 0.7) {
        if (!best || s.h < best.h) best = s;
      } else if (!fallback || s.h < fallback.h) fallback = s;
    }
    let shelf = best;
    if (!shelf && this.bottom + h <= this.h) {
      shelf = { y: this.bottom, h, x: 0 };
      this.shelves.push(shelf);
      this.bottom += h + GAP;
    }
    shelf ??= fallback;
    if (!shelf) return null;
    const slot: [number, number] = [shelf.x, shelf.y];
    shelf.x += w + GAP;
    return slot;
  }

  /** Double the smaller side, keeping texel positions. */
  private grow(): boolean {
    let w = this.w;
    let h = this.h;
    if (h < w) h *= 2;
    else if (w < this.maxSize) w *= 2;
    else if (h < this.maxSize) h *= 2;
    else return false;
    const data = new Uint8Array(w * h);
    for (let y = 0; y < this.h; y++) data.set(this.data.subarray(y * this.w, (y + 1) * this.w), y * w);
    this.data = data;
    this.w = w;
    this.h = h;
    this.texture.value.dispose();
    this.texture.value = this.makeTexture();
    this.size.value.set(w, h);
    this.dirty = true;
    return true;
  }

  private wipe(): void {
    this.glyphs.clear();
    this.shelves = [];
    this.bottom = 0;
    this.data.fill(0);
    this.dirty = true;
    this.generation++;
  }
}
