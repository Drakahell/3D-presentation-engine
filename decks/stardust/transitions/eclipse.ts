// Eclipse: a dark disc glides across and covers the frame; during totality the
// scene behind it changes. No handoff needed for the motion.
//
// Handoff: palette (A first, then B; fallback: pale gold) colours the corona.
// Params: from / to — the disc's path in frame heights from the centre.
import { ease, type TransitionDef } from '@engine';
import { Vector2, Vector3 } from 'three';
import frag from './eclipse.frag.glsl';

export const eclipse: TransitionDef = {
  id: 'eclipse',
  dur: 2.2,
  params: { from: [-1.1, 0.15], to: [1.1, -0.15] },
  audio: { sound: 'corona', at: 0.5 },
  needs: ['handoff:palette'],
  linked: { exit: [0, 0.5], enter: [0.5, 1] },
  create({ gfx }) {
    const pass = gfx.pass(frag, {
      tA: null,
      tB: null,
      p: 0,
      uFrom: new Vector2(-1.1, 0.15),
      uTo: new Vector2(1.1, -0.15),
      uCorona: new Vector3(1, 0.85, 0.6),
    });
    const u = pass.uniforms;
    const vec = (v: unknown, x: number, y: number): [number, number] =>
      Array.isArray(v) && v.length >= 2 ? [Number(v[0]), Number(v[1])] : [x, y];
    return {
      render({ A, B, out, p, params, handoff }) {
        (u.uFrom!.value as Vector2).set(...vec(params.from, -1.1, 0.15));
        (u.uTo!.value as Vector2).set(...vec(params.to, 1.1, -0.15));
        const c = handoff.first('palette', 'a', 'b')?.value.colors[0] ?? [1, 0.85, 0.6];
        (u.uCorona!.value as Vector3).set(c[0]!, c[1]!, c[2]!);
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = ease.io2(p);
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
