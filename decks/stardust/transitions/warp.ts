// Warp: a jump to light speed through the leaving scene's focus point.
//
// Handoff: point (A first, then B; fallback: frame centre),
//          palette (B, then A; fallback: cool white) tints the streaks.
// Reverse: mirror (the streaks run back into the focus).
import { ease, type TransitionDef } from '@engine';
import { Vector2, Vector3 } from 'three';
import frag from './warp.frag.glsl';

export const warp: TransitionDef = {
  id: 'warp',
  dur: 1.7,
  audio: { sound: 'warp', at: 0.5 },
  needs: ['handoff:point', 'handoff:palette'],
  linked: { exit: [0, 0.6], enter: [0.4, 1] },
  create({ gfx, fx }) {
    const pass = gfx.pass(frag, { tA: null, tB: null, p: 0, uC: new Vector2(0.5, 0.5), uTint: new Vector3(0.8, 0.88, 1), uSteps: 16 });
    const u = pass.uniforms;
    return {
      render({ A, B, out, p, handoff }) {
        const pt = handoff.first('point', 'a', 'b')?.value;
        const [cx, cy] = fx.uv(pt?.x ?? 960, pt?.y ?? 540);
        (u.uC!.value as Vector2).set(cx, cy);
        const pal = handoff.first('palette', 'b', 'a')?.value.colors;
        const c = pal?.[0] ?? [0.8, 0.88, 1];
        (u.uTint!.value as Vector3).set(c[0]!, c[1]!, c[2]!);
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = ease.io2(p);
        // fewer smear taps on small render sizes
        u.uSteps!.value = out.height > 700 ? 20 : 14;
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
