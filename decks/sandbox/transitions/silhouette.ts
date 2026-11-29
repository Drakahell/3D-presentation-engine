// Silhouette: the next scene shows first *through* the leaving scene's main
// object — its shape becomes a window — then the window swells along the
// object's blurred field, frays with noise and swallows the frame. A glowing
// seam rides on the growing edge.
//
// Handoff: mask (A side first, then B; fallback: a noisy blob at the frame centre).
// Params: seam — seam colour (default warm white).
import { ease, type ColorLike, type TransitionDef } from '@engine';
import { Vector3 } from 'three';
import frag from './silhouette.frag.glsl';

const parseHex = (c: ColorLike): [number, number, number] => {
  if (typeof c !== 'string') return [c[0], c[1], c[2]];
  const v = Number.parseInt(c.replace('#', ''), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
};

export const silhouette: TransitionDef = {
  id: 'silhouette',
  dur: 1.8,
  audio: { sound: 'sweep', at: 0.5 },
  needs: ['handoff:mask'],
  params: { seam: '#ffd9b0' },
  create({ gfx, fx }) {
    const seam = new Vector3();
    const pass = gfx.pass(frag, { tA: null, tB: null, tNear: null, tFar: null, uHasMask: 0, p: 0, uSeam: seam });
    const u = pass.uniforms;
    return {
      render({ A, B, out, p, time, params, handoff }) {
        const mask = handoff.first('mask', 'a', 'b')?.value;
        if (mask) {
          // two fields: a tight one keeps the object's outline, a wide one lets the window swell
          u.tNear!.value = fx.blur(mask.texture, 0.008, { slot: 'near' }).texture;
          u.tFar!.value = fx.blur(mask.texture, 0.09, { slot: 'far' }).texture;
        }
        u.uHasMask!.value = mask ? 1 : 0;
        seam.set(...parseHex((params.seam as ColorLike) ?? '#ffd9b0'));
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = ease.io2(p);
        u.uTime!.value = time;
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
