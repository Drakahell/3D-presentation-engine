// Heavy scene A: raymarched tunnel rendered in scene-linear HDR, finished by a
// post chain (bloom, halation, AgX, grade, vignette, grain). Uses s.quality.
import { ease, type SceneDef } from '@engine';
import { LOAD, load } from '../lib/params';
import frag from './abyss.frag.glsl';

export const abyss: SceneDef = {
  id: 'abyss',
  title: 'Abyss',
  enter: { use: 'splinter', params: { cuts: 11 } },
  beats: [
    { dur: 2.2, hold: 2 },
    { dur: 1.8, hold: 3, cues: [{ at: 0, sfx: 'thud' }, { at: 0.1, sfx: 'bloom' }] },
    { dur: 2.4, hold: 3 },
  ],
  audio: {
    music: { pad: (s) => 0.5 * s.p[1]! },
    bed: [
      { use: 'air', cutoff: (s) => 900 * 2 ** (2 * s.p[1]!) },
      { use: 'hum', gain: (s) => 0.6 * s.p[2]!, cutoff: 500 },
    ],
  },
  notes: ['Fly into the lattice.', 'The veins ignite (bloom).', 'The light turns warm (grade + halation).'],
  create({ gfx, post, text }) {
    const pass = gfx.pass(frag, { uIn: 0, uIgnite: 0, uWarm: 0, uDetail: 1, uLoad: LOAD });
    const u = pass.uniforms;
    const chain = post.chain('night');
    const label = text.block('Abyss · raymarch + post', { font: 'mono', size: 18, x: 64, y: 1016, color: '#8f96aa' });
    return {
      update(s) {
        const ignite = s.k(1, 0, 1.8, ease.io3);
        const warm = s.k(2, 0, 2.4, ease.io2);
        u.uIn!.value = s.k(0, 0, 2.2, ease.out3);
        u.uIgnite!.value = ignite;
        u.uWarm!.value = warm;
        u.uDetail!.value = s.quality;
        u.uLoad!.value = load.value * s.profile.raymarch; // the stand's load, and the profile's raymarch knob
        u.uTime!.value = s.t;
        const p = chain.params;
        p.bloom.strength = 0.12 + 0.5 * ignite;
        p.halation.amount = 0.6 * warm;
        p.exposure = -0.3 + 0.5 * warm - 1.5 * s.exit;
        p.white.temperature = -0.4 + 0.9 * warm;
        label.show(s.k(0, 1, 2), text.fx.fade());
      },
      render(out) {
        pass.render(chain.input);
        chain.render(out);
        text.draw(out, label);
      },
      dispose() {
        pass.dispose();
        chain.dispose();
      },
    };
  },
};
