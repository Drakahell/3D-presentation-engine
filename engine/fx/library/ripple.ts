// Ripple: a ring wave from the 'point' handoff (B's first: the wave rises
// where the next scene's subject is; then A's; else the centre). The next
// scene opens inside the front. Reverse: mirror (the wave runs back in).
import { Vector3 } from 'three';
import { ease } from '../../core/math';
import type { TransitionDef } from '../transition';
import frag from './ripple.frag.glsl';
import { centreUv, paletteLinear, reach } from './util';

export const ripple: TransitionDef = {
  id: 'ripple',
  dur: 1.6,
  needs: ['handoff:point', 'handoff:palette'],
  params: { rings: 4, amp: 0.03 },
  linked: { exit: [0, 0.7], enter: [0.3, 1] },
  create({ gfx, fx }) {
    const tint = new Vector3();
    const pass = gfx.pass(frag, { tA: null, tB: null, p: 0, uC: [0.5, 0.5], uReach: 1, uRings: 4, uAmp: 0.03, uTint: tint }, { label: 'ripple' });
    const u = pass.uniforms;
    return {
      render({ A, B, out, p, params, handoff }) {
        const c = centreUv(handoff, fx, ['b', 'a']);
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = ease.smooth(p) * 0.5 + p * 0.5;
        u.uC!.value = c;
        u.uReach!.value = reach(c, out.width / Math.max(1, out.height));
        u.uRings!.value = Number(params.rings) || 4;
        u.uAmp!.value = Number(params.amp ?? 0.03);
        paletteLinear(handoff, ['b', 'a'], 1, [0.75, 0.85, 1], tint);
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
