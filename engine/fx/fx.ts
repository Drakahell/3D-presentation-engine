// GPU helpers for transition (and scene) authors. One Fx per owner: its
// targets belong to that owner and are cached by slot name, so calling a
// helper every frame reuses the same target.
//
//   const lin = fx.prepare(A, { mips: true, linear: true });  // copy with mipmaps, linear light
//   const soft = fx.blur(mask.texture, 0.03);                 // separable gaussian, radius in frame heights
//   const sim = fx.flow({ type: 'half', scale: 0.5 });        // ping-pong pair for simulations
import type { Texture } from 'three';
import type { Gfx, Pass, RenderTarget, TargetOptions } from '../gfx/gfx';
import type { View } from '../gfx/view';
import blurFrag from './shaders/blur.glsl';
import prepareFrag from './shaders/prepare.glsl';

export interface PrepareOptions {
  /** Mipmapped copy (for `textureLod` blur, shrinking, projection). */
  mips?: boolean;
  /** Convert to linear light (half float). */
  linear?: boolean;
  /** Cache slot (default: derived from the options). */
  slot?: string;
}

export interface BlurOptions {
  /** Work at this fraction of the render size (default: picked from the radius). */
  scale?: number;
  slot?: string;
}

export interface Flow {
  /** Last written state. */
  readonly read: RenderTarget;
  /** Target to write the next state into; call swap() after. */
  readonly write: RenderTarget;
  swap(): void;
  /** Clear both to a colour (default transparent black). */
  clear(color?: readonly [number, number, number, number]): void;
  dispose(): void;
}

export interface Fx {
  /** Copy of `src` with mipmaps and/or in linear light, cached per slot. */
  prepare(src: RenderTarget | Texture, opts?: PrepareOptions): RenderTarget;
  /** Gaussian blur of `src`; `radius` in fractions of the frame height. */
  blur(src: RenderTarget | Texture, radius: number, opts?: BlurOptions): RenderTarget;
  /** Ping-pong pair at the render size (or `scale` of it). */
  flow(opts?: TargetOptions): Flow;
  /** Logical stage position -> uv of a render target (0..1, y up). */
  uv(x: number, y: number): [number, number];
  /** Logical length -> fraction of the frame height. */
  len(d: number): number;
  dispose(): void;
}

const isTarget = (x: RenderTarget | Texture): x is RenderTarget => (x as RenderTarget).isWebGLRenderTarget === true;

export function createFx(gfx: Gfx, view: View): Fx {
  const slots = new Map<string, RenderTarget>();
  const passes: Pass[] = [];
  const flows = new Set<Flow>();
  let prepare: Pass | null = null;
  let blur: Pass | null = null;

  const slot = (key: string, o: TargetOptions): RenderTarget => {
    let t = slots.get(key);
    if (!t) {
      t = gfx.target({ label: `fx ${key}`, ...o });
      slots.set(key, t);
    }
    return t;
  };

  const tex = (x: RenderTarget | Texture) => (isTarget(x) ? x.texture : x);

  const fx: Fx = {
    prepare(src, { mips = false, linear = false, slot: name } = {}) {
      const out = slot(name ?? `prepare:${mips ? 'm' : ''}${linear ? 'l' : ''}`, { type: 'half', mips });
      if (!prepare) passes.push((prepare = gfx.pass(prepareFrag, { tSrc: null, uLinear: 0 }, { label: 'fx.prepare' })));
      prepare.uniforms.tSrc!.value = tex(src);
      prepare.uniforms.uLinear!.value = linear ? 1 : 0;
      prepare.render(out); // three regenerates the mip chain after rendering into a mipmapped target
      return out;
    },

    blur(src, radius, { scale, slot: name } = {}) {
      // Small radii need resolution, large ones do not: ~8 px of radius per pass at the work size.
      const s = scale ?? Math.max(0.125, Math.min(0.5, 24 / Math.max(1, radius * gfx.size.y)));
      const key = name ?? `blur:${s}`;
      const a = slot(`${key}:a`, { type: 'half', scale: s });
      const b = slot(`${key}:b`, { type: 'half', scale: s });
      if (!blur) passes.push((blur = gfx.pass(blurFrag, { tSrc: null, uStep: [0, 0] }, { label: 'fx.blur' })));
      const u = blur.uniforms;
      const px = Math.max(0.5, (radius * a.height) / 4); // 9 taps cover ±4 steps ≈ ±2 sigma
      u.tSrc!.value = tex(src);
      u.uStep!.value = [px / a.width, 0];
      blur.render(a);
      u.tSrc!.value = a.texture;
      u.uStep!.value = [0, px / a.height];
      blur.render(b);
      return b;
    },

    flow(o = {}) {
      let r = gfx.target({ type: 'half', label: 'fx flow', ...o });
      let w = gfx.target({ type: 'half', label: 'fx flow', ...o });
      const f: Flow = {
        get read() {
          return r;
        },
        get write() {
          return w;
        },
        swap() {
          [r, w] = [w, r];
        },
        clear(color = [0, 0, 0, 0]) {
          gfx.clear(r, color);
          gfx.clear(w, color);
        },
        dispose() {
          gfx.free(r);
          gfx.free(w);
          flows.delete(f);
        },
      };
      flows.add(f);
      return f;
    },

    uv(x, y) {
      return [(x - view.x0) / view.w, 1 - (y - view.y0) / view.h];
    },

    len(d) {
      return d / view.h;
    },

    dispose() {
      for (const t of slots.values()) gfx.free(t);
      slots.clear();
      for (const f of [...flows]) f.dispose();
      for (const p of passes) p.dispose();
      passes.length = 0;
      prepare = blur = null;
    },
  };
  return fx;
}
