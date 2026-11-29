import { ease, type SceneDef } from '@engine';
import paletteUrl from '../assets/palette.svg?url';
import { loadTexture } from '../lib/texture';
import frag from './orbits.frag.glsl';

export const orbits: SceneDef = {
  id: 'orbits',
  title: 'Orbits',
  enter: 'lens',
  beats: [
    { dur: 1.4, delay: 0.3, hold: 2 },
    {
      dur: 2.8,
      hold: 2.5,
      cues: [
        { at: 0.15, sfx: { use: 'chime', pan: -0.4 } },
        { at: 0.7, sfx: 'chime' },
        { at: 1.3, sfx: { use: 'chime', pan: 0.4, gain: 0.8 } },
      ],
    },
    { dur: 2.2, hold: 3, cues: [{ at: 1.5, sfx: 'bloom' }] },
  ],
  audio: { bed: { use: 'hum', gain: 0.9, cutoff: (s) => 1500 + 3000 * s.p[2]! } },
  notes: ['One body.', 'It sheds seven moons.', 'They fuse into a ring.'],
  create({ gfx }) {
    const pass = gfx.pass(frag, { uPalette: null, uIn: 0, uSplit: 0, uRing: 0, uEnter: 1 });
    const u = pass.uniforms;
    return {
      async init() {
        u.uPalette!.value = await loadTexture(paletteUrl);
      },
      update(s) {
        u.uIn!.value = ease.outBack(s.k(0, 0, 1.4), 1.6);
        u.uSplit!.value = s.k(1, 0, 2.8, ease.io3);
        u.uRing!.value = s.k(2, 0, 2.2, ease.io4);
        u.uEnter!.value = ease.out3(s.enter);
        u.uTime!.value = s.t;
      },
      render(out) {
        pass.render(out);
      },
      handoff: {
        point: () => ({ x: 960, y: 540, r: 110 }),
        palette: () => ({ colors: ['#e2557a', '#ffb36b', '#2a3f9e', '#fff1d6'] }),
      },
      dispose() {
        (u.uPalette!.value as { dispose(): void } | null)?.dispose();
        pass.dispose();
      },
    };
  },
};
