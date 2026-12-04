// Heavy scene B: volumetric cloud with light marching, HDR sun, post chain.
// Paired with `abyss` to check a transition between two heavy scenes.
import { ease, type SceneDef } from '@engine';
import { LOAD, load } from '../lib/params';
import frag from './ember.frag.glsl';

export const ember: SceneDef = {
  id: 'ember',
  title: 'Ember',
  enter: 'fade',
  beats: [
    { dur: 2.4, hold: 2 },
    { dur: 2.6, hold: 3, cues: [{ at: 0.4, sfx: 'bloom' }] },
    { dur: 2, hold: 3 },
  ],
  audio: {
    music: { pad: 1, pulse: (s) => s.p[2]! },
    bed: [
      { use: 'air', gain: (s) => 0.7 * (1 - s.p[2]!), cutoff: 600 },
      { use: 'glow', gain: (s) => 0.3 + 0.7 * s.p[1]!, cutoff: (s) => 600 * 2 ** (3 * s.p[1]!) },
    ],
  },
  notes: ['A cloud gathers.', 'The sun rises behind it (bloom on HDR).', 'It thins out; the grade fades to paper.'],
  create({ gfx, post, text }) {
    const pass = gfx.pass(frag, { uForm: 0, uSun: 0, uBreak: 0, uDetail: 1, uLoad: LOAD });
    const u = pass.uniforms;
    const chain = post.chain('film', { tonemap: 'aces', exposure: -0.6 });
    const label = text.block('Ember · volume + post', { font: 'mono', size: 18, x: 64, y: 1016, color: '#a89a8f' });
    return {
      update(s) {
        const sun = s.k(1, 0, 2.6, ease.io3);
        const brk = s.k(2, 0, 2, ease.io2);
        u.uForm!.value = s.k(0, 0, 2.4, ease.out3);
        u.uSun!.value = sun;
        u.uBreak!.value = brk;
        u.uDetail!.value = s.quality;
        u.uLoad!.value = load.value * s.profile.raymarch; // the stand's load, and the profile's raymarch knob
        u.uTime!.value = s.t;
        const p = chain.params;
        p.bloom.strength = 0.08 + 0.35 * sun;
        p.fade.amount = 0.55 * brk;
        p.grade.saturation = 1 - 0.6 * brk;
        p.exposure = -0.6 + 0.3 * brk - 1.5 * s.exit;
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
