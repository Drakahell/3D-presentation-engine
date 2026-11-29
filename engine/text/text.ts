// Text system: fonts + shared glyph atlas + every live block. The deck calls
// `flush()` once per frame between scene updates and rendering.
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
  flush(): void;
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

  const draw: Text['draw'] = (target, list, opts = {}) => drawBlocks(gfx, view, target, list, opts.clear ?? false, opts.camera);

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
    flush() {
      for (let pass = 0; pass < FLUSH_PASSES; pass++) {
        const gen = atlas.generation;
        for (const b of blocks) b.sync(atlas, view.ppu);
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
