// TextBlock: a laid-out piece of text drawn as one instanced mesh.
//
//   const title = text.block('Hello', { font: 'display', size: 120, x: 960, y: 540, anchor: [0.5, 0.5] });
//   update(s) { title.show(s.k(0, 0, 1.2), text.fx.rise(), { by: 'word', stagger: 0.5 }); }
//   render(out) { text.draw(out, title); }
//
// Per-glyph animation state lives in instance attributes and is rebuilt every
// frame from `show` calls (the first call after a frame starts from rest).
import {
  BufferAttribute,
  CustomBlending,
  DoubleSide,
  DynamicDrawUsage,
  GLSL3,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  MaxEquation,
  Mesh,
  OneFactor,
  RawShaderMaterial,
  Sphere,
  Vector2,
  Vector3,
  Vector4,
  type Camera,
  type IUniform,
  type Object3D,
  type WebGLRenderer,
} from 'three';
import type { Gfx, RenderTarget } from '../gfx/gfx';
import type { View } from '../gfx/view';
import { clamp, hashString, type Ease } from '../core/math';
import { EM, EM_HD, SPREAD_EM, type GlyphAtlas } from './atlas';
import type { FontRegistry } from './fonts';
import type { FxInfo, TextFx, UnitState } from './fx';
import { layoutText, parseColor, type ColorLike, type Layout, type LayoutOptions, type TextContent } from './layout';
import fragSrc from './shaders/text.frag.glsl';
import vertSrc from './shaders/text.vert.glsl';

/** Below this many pixels per em, 'auto' blocks use pixel-exact coverage glyphs. */
export const RASTER_BELOW = 18;
/** From this many pixels per em, 'auto' blocks use the fine distance field (corners stay sharp). */
export const HD_ABOVE = 96;

export interface BlockOptions extends LayoutOptions {
  /** 'screen': logical 1920x1080 units, drawn with the view camera. 'world': a 3D object. */
  space?: 'screen' | 'world';
  /** World units per logical unit in world space (default 0.01: 100-unit text is 1 unit tall). */
  unit?: number;
  /**
   * Glyph source: 'sdf' distance field (EM texels per em), 'hd' the fine field
   * (EM_HD: sharp corners on large text), 'raster' pixel-exact coverage. 'auto'
   * (screen default) picks coverage for small text and 'hd' per glyph from
   * HD_ABOVE px/em; world blocks default to 'sdf'.
   */
  render?: 'auto' | 'sdf' | 'hd' | 'raster';
  x?: number;
  y?: number;
  /** Point of the layout box placed at (x, y), as fractions: [0, 0] top-left, [0.5, 0.5] centre. */
  anchor?: readonly [number, number];
  scale?: number;
  /** Radians, clockwise on screen. */
  rotation?: number;
  opacity?: number;
  /** Outline outside the shapes: width in em. */
  outline?: { width: number; color?: ColorLike };
  /** Soft glow outside the shapes (radius in em, at most ~0.2 em). */
  glow?: { radius?: number; color?: ColorLike; strength?: number };
  /**
   * GLSL defining `vec3 shade(vec3 color, vec2 p, vec2 size, vec4 meta)`; p is the
   * block-local rest position, meta = (glyph, word, line, glyph / (n - 1)).
   */
  shade?: string;
  /**
   * Write linear-light colour (for scenes that shade and tonemap in linear space).
   * Default false: colours are written as given, display-referred, like every scene output.
   */
  linear?: boolean;
  /** World space: write depth (default false). */
  depthWrite?: boolean;
  /** Seed for effect randomness (default: hash of the text). */
  seed?: number;
}

export interface ShowOptions {
  /** Unit the effect animates (default 'glyph'). */
  by?: 'glyph' | 'word' | 'line' | 'block';
  /** 0 = all units together, 1 = strictly one after another (default 0.6). */
  stagger?: number;
  order?: 'forward' | 'reverse' | 'center' | 'edges' | 'random';
  /** Applied to each unit's progress before the effects. */
  ease?: Ease;
  /** Only units with index in [first, last] (others are untouched). */
  only?: readonly [number, number];
  /** Seconds, for time-based effects such as wave. */
  time?: number;
}

export interface GlyphView {
  ch: string;
  /** Rest centre in block-local units, and in stage units (screen blocks). */
  cx: number;
  cy: number;
  word: number;
  line: number;
  size: number;
}

export interface TextBlock {
  readonly object: Mesh;
  readonly space: 'screen' | 'world';
  /** Layout box size in logical units. */
  readonly width: number;
  readonly height: number;
  readonly glyphs: readonly GlyphView[];
  readonly lineCount: number;
  readonly wordCount: number;
  /** Baseline of each line, block-local. */
  readonly baselines: readonly number[];
  x: number;
  y: number;
  anchor: readonly [number, number];
  scale: number;
  rotation: number;
  opacity: number;
  visible: boolean;
  setColor(c: ColorLike): void;
  setText(content: TextContent, style?: LayoutOptions): void;
  /** Animate units towards rest: p = 0 fully affected, 1 at rest. */
  show(p: number, fx: TextFx | readonly TextFx[], opts?: ShowOptions): void;
  /** Back to rest state now. */
  reset(): void;
  /** Stage position of a block-local point (screen blocks). */
  toStage(x: number, y: number): [number, number];
  /**
   * Draw the block's distance field into `target` (cleared to 0): 0.5 = edge,
   * values grow inside, union of all glyphs. Screen blocks only unless a camera is given.
   */
  drawField(target: RenderTarget, camera?: Camera): void;
  dispose(): void;
}

export interface BlockDeps {
  gfx: Gfx;
  view: View;
  fonts: FontRegistry;
  atlas: GlyphAtlas;
  onDispose(b: BlockImpl): void;
}

const QUAD = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
const QUAD_INDEX = [0, 2, 1, 1, 2, 3];
const BIG = new Sphere(new Vector3(), 1e7);

interface Unit {
  start: number;
  end: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
  em: number;
}

function hash01(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(c + 0x165667b1, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export class BlockImpl implements TextBlock {
  readonly object: Mesh;
  readonly space: 'screen' | 'world';
  glyphs: GlyphView[] = [];
  width = 0;
  height = 0;
  baselines: number[] = [];

  /** Set by the text system after each upload: the next `show` starts from rest. */
  fresh = true;
  /** Some unit is away from rest (a `show` call since the last reset). */
  private posed = false;

  private layout!: Layout;
  private content: TextContent;
  private style: BlockOptions;
  private readonly mode: 'auto' | 'sdf' | 'hd' | 'raster';
  private readonly unit: number;
  private geometry: InstancedBufferGeometry;
  private readonly material: RawShaderMaterial;
  private fieldMaterial: RawShaderMaterial | null = null;
  private readonly u: Record<string, IUniform>;
  private _anchor: readonly [number, number];
  private _scale: number;
  private seed: number;
  private resolvedGen = -1;
  private resolvedPpu = -1;
  private staticDirty = true;
  private dynDirty = true;
  private units: Record<'glyph' | 'word' | 'line' | 'block', Unit[]> = { glyph: [], word: [], line: [], block: [] };

  // instance data
  private n = 0;
  private origin = new Float32Array(0);
  private box = new Float32Array(0);
  private uv = new Float32Array(0);
  private meta = new Float32Array(0);
  private move = new Float32Array(0);
  private form = new Float32Array(0);
  private look = new Float32Array(0);
  private tint = new Float32Array(0);
  private color = new Float32Array(0);
  private gcx = new Float32Array(0);
  private gcy = new Float32Array(0);

  private readonly us: UnitState = { x: 0, y: 0, z: 0, sx: 1, sy: 1, rot: 0, skew: 0, alpha: 1, blur: 0, dilate: 0, r: 1, g: 1, b: 1 };
  private readonly info: FxInfo & { unitSeed: number } = {
    index: 0,
    count: 0,
    rank: 0,
    cx: 0,
    cy: 0,
    w: 0,
    h: 0,
    em: 0,
    blockW: 0,
    blockH: 0,
    time: 0,
    unitSeed: 0,
    rand: (k = 0) => hash01(this.seed, this.info.unitSeed, k),
  };
  /** Stagger ranks per (unit kind, order); several `show` calls per frame reuse them. */
  private readonly ranks = new Map<string, Map<string, number[]>>();

  constructor(
    content: TextContent,
    opts: BlockOptions,
    private readonly deps: BlockDeps,
  ) {
    this.content = content;
    this.style = opts;
    this.space = opts.space ?? 'screen';
    this.mode = this.space === 'world' ? (opts.render === 'raster' ? 'sdf' : (opts.render ?? 'sdf')) : (opts.render ?? 'auto');
    this.unit = opts.unit ?? 0.01;
    this._anchor = opts.anchor ?? [0, 0];
    this._scale = opts.scale ?? 1;
    this.seed = opts.seed ?? hashString(typeof content === 'string' ? content : content.map((r) => (typeof r === 'string' ? r : r.text)).join(''));

    const { atlas } = deps;
    const outline = parseColor(opts.outline?.color, [0, 0, 0]);
    const glow = parseColor(opts.glow?.color, parseColor(opts.color));
    this.u = {
      tAtlas: atlas.texture,
      uAtlasSize: atlas.size,
      uSpread: { value: SPREAD_EM },
      uEm: { value: EM },
      uEmHd: { value: EM_HD },
      uColor: { value: new Vector3(1, 1, 1) },
      uOpacity: { value: opts.opacity ?? 1 },
      uOutline: { value: new Vector4(outline[0], outline[1], outline[2], opts.outline?.width ?? 0) },
      uGlow: { value: new Vector4(glow[0], glow[1], glow[2], opts.glow?.radius ?? 0.12) },
      uGlowStrength: { value: opts.glow ? (opts.glow.strength ?? 0.8) : 0 },
      uBlockSize: { value: new Vector2() },
      uOffset: { value: new Vector2() },
      uFlip: { value: this.space === 'world' ? -1 : 1 },
      uViewport: { value: new Vector2(1, 1) },
      uSnap: { value: 0 },
    };
    this.material = this.makeMaterial(false);
    this.geometry = new InstancedBufferGeometry();
    this.object = new Mesh(this.geometry, this.material);
    this.object.frustumCulled = false;
    this.object.onBeforeRender = (renderer: WebGLRenderer) => this.beforeRender(renderer);
    if (this.space === 'screen') {
      this.object.position.set(opts.x ?? 0, opts.y ?? 0, 0);
      this.object.rotation.z = opts.rotation ?? 0;
    }
    this.applyScale();
    this.relayout();
  }

  // ---------- transform ----------
  get x() {
    return this.object.position.x;
  }
  set x(v) {
    this.object.position.x = v;
  }
  get y() {
    return this.object.position.y;
  }
  set y(v) {
    this.object.position.y = v;
  }
  get anchor() {
    return this._anchor;
  }
  set anchor(a) {
    this._anchor = a;
    (this.u.uOffset!.value as Vector2).set(-a[0] * this.width, -a[1] * this.height);
  }
  get scale() {
    return this._scale;
  }
  set scale(s) {
    this._scale = s;
    this.applyScale();
  }
  get rotation() {
    return this.object.rotation.z;
  }
  set rotation(r) {
    this.object.rotation.z = r;
  }
  get opacity() {
    return this.u.uOpacity!.value as number;
  }
  set opacity(v) {
    this.u.uOpacity!.value = v;
  }
  get visible() {
    return this.object.visible;
  }
  set visible(v) {
    this.object.visible = v;
  }
  get lineCount() {
    return this.units.line.length;
  }
  get wordCount() {
    return this.units.word.length;
  }

  setColor(c: ColorLike): void {
    this.style = { ...this.style, color: c }; // survives setText
    const [r, g, b] = parseColor(c);
    (this.u.uColor!.value as Vector3).set(r, g, b);
  }

  setText(content: TextContent, style?: LayoutOptions): void {
    this.content = content;
    if (style) this.style = { ...this.style, ...style };
    this.relayout();
  }

  toStage(x: number, y: number): [number, number] {
    const o = this.u.uOffset!.value as Vector2;
    const s = this._scale;
    const r = this.object.rotation.z;
    const lx = (x + o.x) * s;
    const ly = (y + o.y) * s;
    const c = Math.cos(r);
    const sn = Math.sin(r);
    return [this.object.position.x + c * lx - sn * ly, this.object.position.y + sn * lx + c * ly];
  }

  // ---------- animation ----------
  reset(): void {
    const { n, move, form, look, tint } = this;
    move.fill(0);
    look.fill(0);
    for (let i = 0; i < n; i++) {
      form[i * 4] = 1;
      form[i * 4 + 1] = 1;
      form[i * 4 + 2] = 0;
      form[i * 4 + 3] = 1;
    }
    tint.fill(1);
    this.fresh = false;
    this.posed = false;
    this.dynDirty = true;
  }

  show(p: number, fx: TextFx | readonly TextFx[], opts: ShowOptions = {}): void {
    if (this.fresh) this.reset();
    const single = typeof fx === 'function' ? fx : null;
    const list = single ? null : (fx as readonly TextFx[]);
    const by = opts.by ?? 'glyph';
    const units = this.units[by];
    const count = units.length;
    if (!count || (list && !list.length)) return;
    const spread = clamp(opts.stagger ?? 0.6, 0, 1);
    const len = Math.max(1 - spread, 1e-4);
    const ranks = this.rankOrder(by, opts.order ?? 'forward', count);
    this.posed = true;
    const first = opts.only ? Math.max(0, opts.only[0]) : 0;
    const last = opts.only ? Math.min(count - 1, opts.only[1]) : count - 1;
    const info = this.info;
    const us = this.us;
    info.count = count;
    info.blockW = this.width;
    info.blockH = this.height;
    info.time = opts.time ?? 0;
    const { move, form, look, tint, gcx, gcy } = this;

    for (let ui = first; ui <= last; ui++) {
      const unit = units[ui]!;
      const rank = ranks[ui]!;
      const start = count > 1 ? (spread * rank) / (count - 1) : 0;
      let q = clamp((p - start) / len);
      if (opts.ease) q = opts.ease(q);

      us.x = us.y = us.z = us.rot = us.skew = us.blur = us.dilate = 0;
      us.sx = us.sy = us.alpha = us.r = us.g = us.b = 1;
      info.index = ui;
      info.rank = rank;
      info.unitSeed = (by === 'glyph' ? 0 : by === 'word' ? 1 << 20 : by === 'line' ? 2 << 20 : 3 << 20) + ui;
      info.cx = unit.cx;
      info.cy = unit.cy;
      info.w = unit.w;
      info.h = unit.h;
      info.em = unit.em;
      if (single) single(us, q, info);
      else for (const f of list!) f(us, q, info);

      const identity =
        us.x === 0 && us.y === 0 && us.z === 0 && us.rot === 0 && us.skew === 0 && us.sx === 1 && us.sy === 1 &&
        us.alpha === 1 && us.blur === 0 && us.dilate === 0 && us.r === 1 && us.g === 1 && us.b === 1;
      if (identity) continue;
      const cr = Math.cos(us.rot);
      const sr = Math.sin(us.rot);
      for (let i = unit.start; i < unit.end; i++) {
        const m = i * 4;
        // Current glyph centre relative to the unit centre, transformed by the unit.
        let rx = gcx[i]! + move[m]! - unit.cx;
        const ry = gcy[i]! + move[m + 1]! - unit.cy;
        rx -= us.skew * ry;
        const ax = rx * us.sx;
        const ay = ry * us.sy;
        move[m] = unit.cx + cr * ax - sr * ay + us.x - gcx[i]!;
        move[m + 1] = unit.cy + sr * ax + cr * ay + us.y - gcy[i]!;
        move[m + 2]! += us.z;
        move[m + 3]! += us.rot;
        form[m]! *= us.sx;
        form[m + 1]! *= us.sy;
        form[m + 2]! += us.skew;
        form[m + 3]! *= us.alpha;
        look[i * 2]! += us.blur;
        look[i * 2 + 1]! += us.dilate;
        tint[i * 3]! *= us.r;
        tint[i * 3 + 1]! *= us.g;
        tint[i * 3 + 2]! *= us.b;
      }
    }
    this.dynDirty = true;
  }

  // ---------- drawing ----------
  drawField(target: RenderTarget, camera?: Camera): void {
    this.fieldMaterial ??= this.makeMaterial(true);
    const visible = this.object.visible;
    this.object.material = this.fieldMaterial;
    this.object.visible = true; // hidden blocks still have a field
    try {
      this.deps.gfx.draw(this.object, camera ?? this.deps.view.camera, target, { color: [0, 0, 0, 1] });
    } finally {
      this.object.material = this.material;
      this.object.visible = visible;
    }
  }

  /** Called by the text system once per frame before scenes render. */
  sync(atlas: GlyphAtlas, ppu: number): void {
    const perPixel = this.mode === 'auto' || this.mode === 'raster';
    if (this.resolvedGen !== atlas.generation || (perPixel && this.resolvedPpu !== ppu)) this.resolve(ppu);
    // Pose is rebuilt every frame: a frame without `show` means "at rest".
    if (this.fresh && this.posed) this.reset();
    const g = this.geometry;
    if (this.staticDirty) {
      this.staticDirty = false;
      for (const name of ['aOrigin', 'aBox', 'aUv']) (g.getAttribute(name) as InstancedBufferAttribute).needsUpdate = true;
    }
    if (this.dynDirty) {
      this.dynDirty = false;
      for (const name of ['aMove', 'aForm', 'aLook', 'aTint']) (g.getAttribute(name) as InstancedBufferAttribute).needsUpdate = true;
    }
    this.fresh = true;
  }

  /** Atlas generation this block's glyph entries belong to. */
  get generation(): number {
    return this.resolvedGen;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.fieldMaterial?.dispose();
    this.object.removeFromParent();
    this.deps.onDispose(this);
  }

  // ---------- internals ----------
  private makeMaterial(field: boolean): RawShaderMaterial {
    const defines: Record<string, string> = {};
    if (field) defines.FIELD = '';
    else if (this.style.linear) defines.LINEAR = '';
    let frag = fragSrc;
    if (this.style.shade && !field) {
      defines.SHADE = '';
      frag = frag.replace(/^SHADE$/m, this.style.shade);
    }
    return new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vertSrc,
      fragmentShader: frag,
      uniforms: this.u,
      defines,
      side: DoubleSide,
      transparent: !field,
      depthTest: this.space === 'world',
      depthWrite: !field && this.space === 'world' && (this.style.depthWrite ?? false),
      ...(field
        ? { blending: CustomBlending, blendEquation: MaxEquation, blendSrc: OneFactor, blendDst: OneFactor }
        : {}),
    });
  }

  private applyScale(): void {
    const s = this._scale * (this.space === 'world' ? this.unit : 1);
    this.object.scale.set(s, s, s);
  }

  private beforeRender(renderer: WebGLRenderer): void {
    const t = renderer.getRenderTarget();
    const vp = this.u.uViewport!.value as Vector2;
    if (t) vp.set(t.width, t.height);
    else renderer.getDrawingBufferSize(vp);
    const o = this.object;
    const plain = this.space === 'screen' && this._scale === 1 && o.rotation.z === 0 && !o.parent;
    this.u.uSnap!.value = plain ? 1 : 0;
  }

  private relayout(): void {
    const { fonts, atlas } = this.deps;
    this.layout = layoutText(this.content, this.style, fonts, atlas);
    const L = this.layout;
    this.width = L.width;
    this.height = L.height;
    this.baselines = L.lines.map((l) => l.baseline);
    (this.u.uBlockSize!.value as Vector2).set(L.width, L.height);
    this.anchor = this._anchor;
    const base = parseColor(this.style.color);
    (this.u.uColor!.value as Vector3).set(base[0], base[1], base[2]);

    const n = L.glyphs.length;
    if (n !== this.n || !this.geometry.getAttribute('aOrigin')) this.allocate(n);
    const denom = Math.max(1, n - 1);
    L.glyphs.forEach((g, i) => {
      this.color.set(g.color ? [g.color[0], g.color[1], g.color[2], 1] : [1, 1, 1, 0], i * 4);
      this.meta.set([i, g.word, g.line, i / denom], i * 4);
    });
    for (const name of ['aMeta', 'aColor']) (this.geometry.getAttribute(name) as InstancedBufferAttribute).needsUpdate = true;
    // Resolve now, not at the next flush: glyphs, units and counts must be valid for
    // `show` and the metadata getters in the same frame as the constructor / setText.
    this.resolve(this.deps.view.ppu);
    this.reset();
  }

  private allocate(n: number): void {
    this.geometry.dispose();
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(QUAD, 2));
    g.setIndex(QUAD_INDEX);
    g.boundingSphere = BIG;
    this.n = n;
    this.origin = new Float32Array(n * 3);
    this.box = new Float32Array(n * 4);
    this.uv = new Float32Array(n * 4);
    this.meta = new Float32Array(n * 4);
    this.move = new Float32Array(n * 4);
    this.form = new Float32Array(n * 4);
    this.look = new Float32Array(n * 2);
    this.tint = new Float32Array(n * 3);
    this.color = new Float32Array(n * 4);
    this.gcx = new Float32Array(n);
    this.gcy = new Float32Array(n);
    const add = (name: string, arr: Float32Array, size: number, dynamic: boolean) => {
      const a = new InstancedBufferAttribute(arr, size);
      if (dynamic) a.setUsage(DynamicDrawUsage);
      g.setAttribute(name, a);
    };
    add('aOrigin', this.origin, 3, false);
    add('aBox', this.box, 4, false);
    add('aUv', this.uv, 4, false);
    add('aMeta', this.meta, 4, false);
    add('aColor', this.color, 4, false);
    add('aMove', this.move, 4, true);
    add('aForm', this.form, 4, true);
    add('aLook', this.look, 2, true);
    add('aTint', this.tint, 3, true);
    g.instanceCount = n;
    this.geometry = g;
    this.object.geometry = g;
  }

  /** Map laid-out glyphs to atlas entries (again after an atlas wipe or a pixel-size change). */
  private resolve(ppu: number): void {
    const { atlas } = this.deps;
    const L = this.layout;
    for (let attempt = 0; attempt < 2; attempt++) {
      const gen = atlas.generation;
      const raster =
        this.mode === 'raster' || (this.mode === 'auto' && Math.max(0, ...L.glyphs.map((g) => g.size)) * ppu < RASTER_BELOW);
      L.glyphs.forEach((g, i) => {
        const px = raster ? Math.round(g.size * ppu * 100) / 100 : 0;
        const hd = this.mode === 'hd' || (this.mode === 'auto' && g.size * ppu >= HD_ABOVE);
        const e = atlas.glyph(g.font, g.ch, px, hd);
        this.origin[i * 3] = g.x;
        this.origin[i * 3 + 1] = g.y;
        this.origin[i * 3 + 2] = e.raster ? 1 : e.hd ? 2 : 0;
        this.box.set([e.x0 * g.size, e.y0 * g.size, e.x1 * g.size, e.y1 * g.size], i * 4);
        this.uv.set([e.tx, e.ty, e.tw, e.th], i * 4);
        this.gcx[i] = g.x + ((e.x0 + e.x1) / 2) * g.size;
        this.gcy[i] = g.y + ((e.y0 + e.y1) / 2) * g.size;
        if (e.empty) {
          this.gcx[i] = g.x + g.advance / 2;
          this.gcy[i] = g.y - g.size * 0.35;
        }
      });
      if (atlas.generation === gen) break;
    }
    this.resolvedGen = atlas.generation;
    this.resolvedPpu = ppu;
    this.staticDirty = true;
    this.buildUnits();
  }

  private buildUnits(): void {
    const L = this.layout;
    const mk = (start: number, end: number): Unit => {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let i = start; i < end; i++) {
        const g = L.glyphs[i]!;
        x0 = Math.min(x0, g.x);
        x1 = Math.max(x1, g.x + g.advance);
        y0 = Math.min(y0, this.gcy[i]! - g.size * 0.35);
        y1 = Math.max(y1, this.gcy[i]! + g.size * 0.35);
      }
      if (start >= end) x0 = y0 = x1 = y1 = 0;
      return { start, end, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0, em: L.glyphs[start]?.size ?? 0 };
    };
    this.units = {
      glyph: L.glyphs.map((g, i) => ({ start: i, end: i + 1, cx: this.gcx[i]!, cy: this.gcy[i]!, w: g.advance, h: g.size * 0.7, em: g.size })),
      word: L.words.map(([a, b]) => mk(a, b)),
      line: L.lines.filter((l) => l.end > l.start).map((l) => mk(l.start, l.end)),
      block: [mk(0, L.glyphs.length)],
    };
    this.glyphs = L.glyphs.map((g, i) => ({ ch: g.ch, cx: this.gcx[i]!, cy: this.gcy[i]!, word: g.word, line: g.line, size: g.size }));
    this.ranks.clear();
  }

  private rankOrder(by: string, order: NonNullable<ShowOptions['order']>, n: number): number[] {
    let byKind = this.ranks.get(by);
    if (!byKind) this.ranks.set(by, (byKind = new Map()));
    const cached = byKind.get(order);
    if (cached?.length === n) return cached;
    const idx = Array.from({ length: n }, (_, i) => i);
    let ranks: number[];
    if (order === 'forward') ranks = idx;
    else if (order === 'reverse') ranks = idx.map((i) => n - 1 - i);
    else if (order === 'center' || order === 'edges') {
      const mid = (n - 1) / 2;
      const byDist = [...idx].sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || a - b);
      if (order === 'edges') byDist.reverse();
      ranks = new Array<number>(n);
      byDist.forEach((u, r) => (ranks[u] = r));
    } else {
      const shuffled = [...idx].sort((a, b) => hash01(this.seed, a, 99) - hash01(this.seed, b, 99));
      ranks = new Array<number>(n);
      shuffled.forEach((u, r) => (ranks[u] = r));
    }
    byKind.set(order, ranks);
    return ranks;
  }
}

/** Draw screen-space blocks over `target` (no clear unless asked). */
export function drawBlocks(
  gfx: Gfx,
  view: View,
  target: RenderTarget | null,
  blocks: TextBlock | readonly TextBlock[],
  clear: readonly [number, number, number, number] | false,
  camera?: Camera,
): void {
  const list: readonly TextBlock[] = Array.isArray(blocks) ? blocks : [blocks as TextBlock];
  if (clear) gfx.clear(target, clear);
  for (const b of list) {
    if (!b.visible) continue;
    gfx.draw(b.object as Object3D, camera ?? view.camera, target, { clear: false, label: 'text' });
  }
}
