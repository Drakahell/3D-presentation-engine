// Spectrum: the frame is spread into a rainbow with absorption lines and
// gathered back into the next one — how astronomers read starlight.
//
// No handoff. The dark lines sit roughly where hydrogen, sodium and calcium
// absorb (H-alpha, Na D, H-beta, H-gamma, Ca H/K), red at the left.
import { ease, type TransitionDef } from '@engine';
import frag from './spectrum.frag.glsl';

/** Wavelength (nm) -> 0..1 across the frame, 700 nm at the left edge, 390 nm at the right. */
const at = (nm: number) => (700 - nm) / (700 - 390);
const LINES = [656.3, 589.3, 486.1, 434.0, 396.8, 393.4].map(at);

export const spectrum: TransitionDef = {
  id: 'spectrum',
  dur: 1.9,
  audio: { sound: 'glass', at: 0.5 },
  linked: { exit: [0, 0.55], enter: [0.45, 1] },
  create({ gfx }) {
    const pass = gfx.pass(frag, { tA: null, tB: null, p: 0, uLines: LINES });
    const u = pass.uniforms;
    return {
      render({ A, B, out, p }) {
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = ease.io2(p);
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
