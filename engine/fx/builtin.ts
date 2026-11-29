// The only transitions the engine ships. Artistic ones live in decks.
import { ease } from '../core/math';
import type { TransitionDef } from './transition';
import fadeFrag from './shaders/fade.glsl';

/** Instant switch. */
export const cut: TransitionDef = {
  id: 'cut',
  dur: 0,
  linked: false,
  calm: false,
  create: ({ gfx }) => ({
    render: ({ A, B, p, out }) => gfx.copy(p < 0.5 ? A : B, out),
  }),
};

/** Cross-dissolve. Also the fallback for unknown transition names and for jumps. */
export const fade: TransitionDef = {
  id: 'fade',
  dur: 0.8,
  calm: false,
  create({ gfx }) {
    const pass = gfx.pass(fadeFrag, { tA: null, tB: null, p: 0 });
    return {
      render({ A, B, p, out }) {
        pass.uniforms.tA!.value = A.texture;
        pass.uniforms.tB!.value = B.texture;
        pass.uniforms.p!.value = ease.smooth(p);
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};

export const builtinTransitions: TransitionDef[] = [cut, fade];
