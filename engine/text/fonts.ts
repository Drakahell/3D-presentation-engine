// Font registry: font faces loaded from (inlined) files plus named roles.
//
// A deck never hard-codes families in scene code: scenes ask for a role
// ('display', 'text', 'mono', or any role the deck defines) and the registry
// turns role + weight + style into a concrete CSS font.

export interface FontFaceSpec {
  /** Family name the face registers under. */
  family: string;
  /** URL of the font file (an `import x from './f.woff2?url'` is inlined in builds). */
  src: string;
  /** CSS descriptors, e.g. weight '400' or '100 900' for variable fonts. */
  weight?: string;
  style?: 'normal' | 'italic';
  unicodeRange?: string;
}

export interface FontRole {
  /** CSS family list, e.g. '"Inter", "Segoe UI", sans-serif'. */
  family: string;
  weight?: number;
  italic?: boolean;
}

export interface FontOptions {
  faces?: FontFaceSpec[];
  /** Merged over the default roles. */
  roles?: Record<string, FontRole>;
}

/** A concrete font: role resolved to family, weight and style. */
export interface Font {
  /** Stable key: same id = same glyph shapes. */
  readonly id: string;
  /** CSS `font` shorthand at a pixel size. */
  css(px: number): string;
}

const SANS = '"Segoe UI", "Helvetica Neue", Helvetica, Arial, "Noto Sans", sans-serif';

export const DEFAULT_ROLES: Record<string, FontRole> = {
  display: { family: SANS, weight: 700 },
  text: { family: SANS, weight: 400 },
  mono: { family: '"Cascadia Mono", Consolas, "SF Mono", Menlo, "DejaVu Sans Mono", monospace', weight: 400 },
};

/** Characters used to make sure a face is really loaded before rasterising. */
const PROBE = 'AaЯя09';

export class FontRegistry {
  private readonly roles = new Map<string, FontRole>();
  private readonly fonts = new Map<string, Font>();
  private readonly loading: Promise<unknown>[] = [];

  constructor(opts: FontOptions = {}) {
    for (const [name, role] of Object.entries({ ...DEFAULT_ROLES, ...opts.roles })) this.roles.set(name, role);
    for (const face of opts.faces ?? []) this.addFace(face);
  }

  addFace(spec: FontFaceSpec): void {
    const face = new FontFace(spec.family, `url(${JSON.stringify(spec.src)})`, {
      weight: spec.weight ?? 'normal',
      style: spec.style ?? 'normal',
      ...(spec.unicodeRange ? { unicodeRange: spec.unicodeRange } : {}),
    });
    this.loading.push(
      face.load().then(
        (f) => document.fonts.add(f),
        (err) => console.error(`[text] font "${spec.family}" failed to load`, err),
      ),
    );
  }

  setRole(name: string, role: FontRole): void {
    this.roles.set(name, role);
  }

  /** Role (+ overrides) -> concrete font. Unknown roles throw: a typo should fail loudly. */
  get(role: string, weight?: number, italic?: boolean): Font {
    const r = this.roles.get(role);
    if (!r) throw new Error(`unknown font role "${role}" (known: ${[...this.roles.keys()].join(', ')})`);
    const w = weight ?? r.weight ?? 400;
    const style = (italic ?? r.italic) ? 'italic' : 'normal';
    const id = `${style} ${w} ${r.family}`;
    let font = this.fonts.get(id);
    if (!font) {
      font = { id, css: (px) => `${style} ${w} ${px}px ${r.family}` };
      this.fonts.set(id, font);
    }
    return font;
  }

  /** Resolves when every added face and every role's font is usable by Canvas2D. */
  async ready(): Promise<void> {
    await Promise.all(this.loading);
    const probes: Promise<unknown>[] = [];
    for (const name of this.roles.keys()) {
      for (const italic of [false, true]) probes.push(document.fonts.load(this.get(name, undefined, italic).css(32), PROBE));
    }
    await Promise.allSettled(probes);
    await document.fonts.ready;
  }
}
