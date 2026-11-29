import type { TransitionDef } from '@engine';
import frag from './veil.frag.glsl';

/** Sandbox transition. Params: dir [x, y] — sweep direction (default [1, 0]). */
export const veil: TransitionDef = {
  id: 'veil',
  dur: 1.4,
  audio: { sound: 'whoosh', at: 0.5 },
  create({ gfx }) {
    const pass = gfx.pass(frag, { tA: null, tB: null, p: 0, uDir: [1, 0] });
    const u = pass.uniforms;
    return {
      render({ A, B, p, out, time, params }) {
        const dir = Array.isArray(params.dir) ? (params.dir as number[]) : [1, 0];
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = p;
        u.uDir!.value = dir;
        u.uTime!.value = time;
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
