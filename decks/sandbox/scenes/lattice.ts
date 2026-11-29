import { ease, STAGE_H, STAGE_W, type SceneDef } from '@engine';
import frag from './lattice.frag.glsl';

export const lattice: SceneDef = {
  id: 'lattice',
  title: 'Lattice',
  beats: [
    { dur: 2.4, hold: 2 },
    { dur: 2.6, hold: 2 },
    { dur: 1.6, hold: 3, cues: [{ at: 0.2, emit: 'flash' }] },
  ],
  notes: ['Dots arrive, staggered by a hash and distance.', 'The grid folds into rings.', 'Light comes up from the centre.'],
  create({ gfx }) {
    const pass = gfx.pass(frag, { uAppear: 0, uWarp: 0, uGlow: 0, uExit: 0, uMouse: [0, 0] });
    const u = pass.uniforms;
    const mouse = new Float32Array(2);
    u.uMouse!.value = mouse;
    return {
      update(s) {
        u.uAppear!.value = s.k(0, 0, 2.4, ease.out3);
        u.uWarp!.value = s.k(1, 0, 2.6, ease.io3);
        u.uGlow!.value = s.k(2, 0, 1.6, ease.out2);
        u.uExit!.value = ease.in2(s.exit);
        u.uTime!.value = s.t;
        // logical stage coords -> shader space (height-normalised, y up)
        mouse[0] = (s.pointer.x - STAGE_W / 2) / STAGE_H;
        mouse[1] = -(s.pointer.y - STAGE_H / 2) / STAGE_H;
      },
      render(out) {
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
