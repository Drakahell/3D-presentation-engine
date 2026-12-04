// A world scene's frame: world -> its post chain ('lab' look) -> out, with a caption.
import { createWorld, type PostChain, type RenderTarget, type SceneContext, type World, type WorldOptions } from '@engine';

export interface Shell {
  world: World;
  chain: PostChain;
  render(out: RenderTarget, over?: (input: RenderTarget) => void): void;
  dispose(): void;
}

export function shell(ctx: SceneContext, caption: string, o: WorldOptions = {}): Shell {
  const world = createWorld(ctx.gfx, { fov: 35, far: 300, view: ctx.view, msaaEncode: true, background: [0.006, 0.008, 0.016, 1], ...o });
  const chain = ctx.post.chain('lab', undefined, { world });
  const label = ctx.text.block(caption, { font: 'mono', size: 22, x: 60, y: 1020, anchor: [0, 1], color: '#9fb0d0' });
  return {
    world,
    chain,
    render(out, over) {
      world.draw();
      ctx.gfx.copy(world.target, chain.input);
      over?.(chain.input);
      chain.render(out);
      ctx.text.draw(out, label);
    },
    dispose() {
      world.scene.traverse((x) => {
        const m = x as { geometry?: { dispose(): void }; material?: { dispose(): void } };
        m.geometry?.dispose();
        m.material?.dispose();
      });
      world.dispose();
      chain.dispose();
    },
  };
}
