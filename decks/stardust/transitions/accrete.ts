// Accrete: the old scene spirals into the focus point, the new one unwinds out of it.
//
// Handoff: point (A first, then B; fallback: frame centre),
//          palette (B, then A; fallback: hot orange) colours the ring.
// Params: turns — vortex strength (default 1.2).
import { ease, type TransitionDef } from '@engine';
import { Vector2, Vector3 } from 'three';
import frag from './accrete.frag.glsl';

export const accrete: TransitionDef = {
  id: 'accrete',
  dur: 2,
  params: { turns: 1.2 },
  audio: { sound: 'swirl', at: 0.5 },
  needs: ['handoff:point', 'handoff:palette'],
  linked: { exit: [0, 0.6], enter: [0.45, 1] },
  create({ gfx, fx }) {
    const pass = gfx.pass(frag, { tA: null, tB: null, p: 0, uC: new Vector2(0.5, 0.5), uTurns: 1.2, uHot: new Vector3(1, 0.6, 0.3) });
    const u = pass.uniforms;
    return {
      render({ A, B, out, p, params, handoff }) {
        const pt = handoff.first('point', 'a', 'b')?.value;
        const [cx, cy] = fx.uv(pt?.x ?? 960, pt?.y ?? 540);
        (u.uC!.value as Vector2).set(cx, cy);
        const c = handoff.first('palette', 'b', 'a')?.value.colors[0] ?? [1, 0.6, 0.3];
        (u.uHot!.value as Vector3).set(c[0]!, c[1]!, c[2]!);
        u.uTurns!.value = Number(params.turns) || 1.2;
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = ease.io2(p);
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
