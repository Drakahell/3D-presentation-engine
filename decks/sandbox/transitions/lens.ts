// Lens: a refracting bubble opens at the leaving scene's focus point and grows
// until the next scene fills the frame. Inside it the next scene is seen
// through a thick lens (magnified, dispersed, softened at the rim); outside,
// the old frame is pushed aside by the rim and drifts out of focus. The rim is
// tinted with the arriving scene's palette.
//
// Handoff: point (A side first, then B; fallback: frame centre),
//          palette (B side first, then A; fallback: a neutral warm/cool pair).
// Params: power — lens strength (default 1).
import { ease, type TransitionDef } from '@engine';
import { Vector2, Vector3 } from 'three';
import frag from './lens.frag.glsl';

const FALLBACK_PALETTE: [number, number, number][] = [
  [1, 0.86, 0.7],
  [0.55, 0.7, 1],
  [1, 0.6, 0.45],
];

export const lens: TransitionDef = {
  id: 'lens',
  dur: 1.6,
  // the pop lands as the bubble opens past the frame
  audio: { sound: 'swell', at: 0.62 },
  needs: ['mips', 'handoff:point', 'handoff:palette'],
  params: { power: 1 },
  // The old scene keeps playing while the bubble is small; the new one settles as it opens.
  linked: { exit: [0.2, 1], enter: [0, 0.8] },
  create({ gfx, fx }) {
    const pal = [new Vector3(), new Vector3(), new Vector3()];
    const pass = gfx.pass(frag, { tA: null, tB: null, p: 0, uC: new Vector2(0.5, 0.5), uR0: 0, uRmax: 1, uPal: pal, uPower: 1 });
    const u = pass.uniforms;
    return {
      render({ A, B, out, p, time, params, handoff }) {
        const pt = handoff.first('point', 'a', 'b')?.value;
        const [cx, cy] = fx.uv(pt?.x ?? 960, pt?.y ?? 540);
        const aspect = out.width / out.height;
        // farthest corner from the centre, in height units
        const fxw = Math.max(cx, 1 - cx) * aspect;
        const fyh = Math.max(cy, 1 - cy);
        (u.uC!.value as Vector2).set(cx, cy);
        u.uR0!.value = pt?.r ? fx.len(pt.r) : 0;
        u.uRmax!.value = Math.hypot(fxw, fyh) + 0.08;

        const colors = handoff.first('palette', 'b', 'a')?.value.colors ?? FALLBACK_PALETTE;
        for (let i = 0; i < 3; i++) {
          const c = colors[i % colors.length]!;
          pal[i]!.set(c[0], c[1], c[2]);
        }
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = ease.io3(p);
        u.uPower!.value = Number(params.power) || 1;
        u.uTime!.value = time;
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
