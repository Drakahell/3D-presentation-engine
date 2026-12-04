// Pixelate: blocks grow, flip one by one from the 'point' handoff outwards and
// shrink into the next frame; while blocky the colours lean towards B's
// 'palette' (A's when B has none). Reverse: mirror.
import { Vector3 } from 'three';
import type { TransitionDef } from '../transition';
import frag from './pixelate.frag.glsl';
import { centreUv } from './util';

export const pixelate: TransitionDef = {
  id: 'pixelate',
  dur: 1.4,
  needs: ['mips', 'handoff:point', 'handoff:palette'],
  params: { size: 48, quantise: 0.6 },
  create({ gfx, fx }) {
    const pal = Array.from({ length: 5 }, () => new Vector3());
    const pass = gfx.pass(frag, { tA: null, tB: null, p: 0, uC: [0.5, 0.5], uMax: 48, uPal: pal, uPalN: 0, uQuant: 0.6 }, { label: 'pixelate' });
    const u = pass.uniforms;
    return {
      render({ A, B, out, p, params, handoff }) {
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = p;
        u.uC!.value = centreUv(handoff, fx, ['b', 'a']);
        // block size in render pixels, from a size given at 1080 lines
        u.uMax!.value = Math.max(2, ((Number(params.size) || 48) * out.height) / 1080);
        const colors = handoff.first('palette', 'b', 'a')?.value.colors ?? [];
        colors.slice(0, 5).forEach((c, i) => pal[i]!.set(c[0], c[1], c[2]));
        u.uPalN!.value = Math.min(5, colors.length);
        u.uQuant!.value = Number(params.quantise ?? 0.6);
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
