// Text system: fonts + shared glyph atlas + every live block. The deck calls
// `flush()` once per frame between scene updates and rendering.
//
// Sharp overlay: when the deck renders below canvas resolution (dynamic
// resolution) and no transition runs, screen text drawn into the scene's
// output is not rasterised into that low-resolution target; it is queued and
// drawn over the canvas after the upscale, at full resolution. Draw order among
// the queued blocks is kept; they always end up above the rest of the frame.
import type { Camera } from 'three';
import type { Gfx, RenderTarget, Rgba } from '../gfx/gfx';
import type { View } from '../gfx/view';
import { GlyphAtlas } from './atlas';
import { BlockImpl, drawBlocks, type BlockOptions, type TextBlock } from './block';
import { FontRegistry, type FontOptions } from './fonts';
import { textFx } from './fx';
import type { TextContent } from './layout';

export interface DrawTextOptions {
  /** Clear the target to this colour first (default: draw over it). */
  clear?: Rgba | false;
  /** Camera for the blocks (default: the stage camera). */
  camera?: Camera;
}

export interface Text {
  readonly fonts: FontRegistry;
  /** Built-in effects, see engine/text/fx.ts. */
  readonly fx: typeof textFx;
  block(content: TextContent, opts?: BlockOptions): TextBlock;
  /** Draw screen blocks over `target`. */
  draw(target: RenderTarget, blocks: TextBlock | readonly TextBlock[], opts?: DrawTextOptions): void;
}

export interface TextSystem extends Text {
  /** A view whose blocks are disposed together (one per scene). */
  scoped(): Text & { dispose(): void };
  /** `ppu` = canvas pixels per logical unit (picks coverage glyph sizes). */
  flush(ppu: number): void;
  /** Screen text drawn into `target` is queued for drawOverlay() instead (null = off). */
  setOverlayTarget(target: RenderTarget | null): void;
  /** Draw the queued text over the canvas; `fade` 0..1 dims it like the present pass. */
  drawOverlay(fade: number): void;
  /** After a WebGL context restore: upload the glyph atlas again. */
  restore(): void;
  dispose(): void;
}

/** Atlas wipes inside one flush can invalidate blocks resolved earlier; retry this often. */
const FLUSH_PASSES = 3;

export function createText(gfx: Gfx, view: View, fontOptions?: FontOptions): TextSystem {
  const fonts = new FontRegistry(fontOptions);
  const atlas = new GlyphAtlas(Math.min(4096, gfx.renderer.capabilities.maxTextureSize));
  const blocks = new Set<BlockImpl>();

  const make = (content: TextContent, opts: BlockOptions = {}, owned?: Set<BlockImpl>): TextBlock => {
    const b = new BlockImpl(content, opts, {
      gfx,
      view,
      fonts,
      atlas,
      onDispose: (x) => {
        blocks.delete(x);
        owned?.delete(x);
      },
    });
    blocks.add(b);
    owned?.add(b);
    return b;
  };

  let overlayTarget: RenderTarget | null = null;
  const queue: { block: TextBlock; camera: Camera | undefined }[] = [];
  let queued = 0;

  const draw: Text['draw'] = (target, list, opts = {}) => {
    if (overlayTarget === null || target !== overlayTarget) {
      drawBlocks(gfx, view, target, list, opts.clear ?? false, opts.camera);
      return;
    }
    if (opts.clear) gfx.clear(target, opts.clear);
    const arr: readonly TextBlock[] = Array.isArray(list) ? list : [list as TextBlock];
    for (const block of arr) {
      if (block.space !== 'screen' || !block.visible) continue;
      const slot = queue[queued] ?? (queue[queued] = { block, camera: undefined });
      slot.block = block;
      slot.camera = opts.camera;
      queued++;
    }
    // World-space blocks belong to the scene's 3D image: draw them now.
    for (const block of arr) if (block.space === 'world') drawBlocks(gfx, view, target, block, false, opts.camera);
  };

  return {
    fonts,
    fx: textFx,
    block: (content, opts) => make(content, opts),
    draw,
    scoped() {
      const owned = new Set<BlockImpl>();
      return {
        fonts,
        fx: textFx,
        block: (content, opts) => make(content, opts, owned),
        draw,
        dispose() {
          for (const b of [...owned]) b.dispose();
        },
      };
    },
    setOverlayTarget(t) {
      overlayTarget = t;
    },
    drawOverlay(fade) {
      if (!queued) return;
      if (fade < 0.999) {
        for (let i = 0; i < queued; i++) {
          const { block, camera } = queue[i]!;
          const o = block.opacity;
          block.opacity = o * (1 - fade);
          drawBlocks(gfx, view, null, block, false, camera);
          block.opacity = o;
        }
      }
      queued = 0;
    },
    flush(ppu) {
      for (let pass = 0; pass < FLUSH_PASSES; pass++) {
        const gen = atlas.generation;
        for (const b of blocks) b.sync(atlas, ppu);
        if (atlas.generation === gen) break;
      }
      atlas.flush();
    },
    restore() {
      atlas.texture.value.needsUpdate = true;
    },
    dispose() {
      for (const b of [...blocks]) b.dispose();
      atlas.dispose();
    },
  };
}
