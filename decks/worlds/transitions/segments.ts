// Segments (deck transition, zone → telescope): the frame opens into gold hex
// tiles that fall away from the centre; eighteen segments lock into the
// honeycomb of the Webb mirror; the dive into one segment reveals the next
// scene through all of them. Pure function of p; mirrors on the way back.
// No handoff needed.
import { ease, type TransitionDef } from '@engine';
import { Vector3 } from 'three';
import frag from './segments.frag.glsl';

export const segments: TransitionDef = {
  id: 'segments',
  dur: 2.6,
  audio: { sound: 'segments-snap', at: 0.5 },
  linked: { exit: [0, 0.5], enter: [0.55, 1] },
  create({ gfx }) {
    const pass = gfx.pass(frag, { tA: null, tB: null, p: 0, uGold: new Vector3(1, 0.62, 0.22), uVoid: new Vector3(0.002, 0.0025, 0.005) });
    const u = pass.uniforms;
    return {
      render({ A, B, out, p }) {
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = ease.io2(p) * 0.15 + p * 0.85;
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
