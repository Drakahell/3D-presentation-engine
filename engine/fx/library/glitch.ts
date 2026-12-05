// Chromatic glitch: a digital break-up. Bands of the old frame slip sideways,
// colour channels part, macroblocks of a broken stream flash, rows flip to the
// next frame at their own moments, and the new frame settles with a few
// aftershocks. Changes in discrete steps (`rate` over the whole run), each one
// seeded: a pure function of p (mirror reverse, scrubbing, hurry). No handoff.
// Params: intensity (1), frequency (band density, 1), split (channel parting, 1),
// blocks (macroblock artefacts, 1; 0 = none), rate (pattern steps per run, 22),
// seed, duration (1.1 s), ease.
import type { TransitionDef } from '../transition';
import { duration, eased, intensity, num } from './cine';
import frag from './glitch.frag.glsl';

export const glitch: TransitionDef = {
  id: 'glitch',
  dur: duration(1.1),
  params: { intensity: 1, frequency: 1, split: 1, blocks: 1, rate: 22, seed: 0 },
  linked: { exit: [0, 0.5], enter: [0.4, 1] },
  create({ gfx }) {
    const pass = gfx.pass(frag, { tA: null, tB: null, p: 0, uAmp: 1, uFreq: 1, uSplit: 1, uBlocks: 1, uRate: 22, uSeed: 0 }, { label: 'glitch' });
    const u = pass.uniforms;
    return {
      render({ A, B, out, p, params }) {
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = eased(p, params);
        u.uAmp!.value = intensity(params);
        u.uFreq!.value = num(params.frequency, 1, 0.2, 6);
        u.uSplit!.value = num(params.split, 1, 0, 4);
        u.uBlocks!.value = num(params.blocks, 1, 0, 3);
        u.uRate!.value = Math.round(num(params.rate, 22, 4, 120));
        u.uSeed!.value = num(params.seed, 0);
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
