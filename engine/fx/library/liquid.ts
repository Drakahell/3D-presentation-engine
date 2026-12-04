// Liquid: the next scene pours in as ink from the 'point' handoff (B's, then
// A's, else the centre), swirling and spreading, its edge refracting both
// frames. A real simulation (fx.flow, a quarter of the resolution) — kept a
// function of p all the same: it advances in fixed steps of p (`steps` per
// run), and a jump back (scrubber, seek) runs it again from the start, so the
// same p always gives the same frame. Reverse: 'own' (it pours again).
import { Vector3 } from 'three';
import { clamp } from '../../core/math';
import type { TransitionDef } from '../transition';
import stepFrag from './liquid-step.frag.glsl';
import frag from './liquid.frag.glsl';
import { centreUv, paletteLinear } from './util';

export const liquid: TransitionDef = {
  id: 'liquid',
  dur: 2.2,
  reverse: 'own',
  reverseScale: 0.7,
  needs: ['handoff:point', 'handoff:palette'],
  params: { steps: 96, seed: 3 },
  linked: { exit: [0, 0.8], enter: [0.4, 1] },
  create({ gfx, fx }) {
    const flow = fx.flow({ type: 'half', scale: 0.25 });
    const step = gfx.pass(stepFrag, { tState: null, uSrc: [0.5, 0.5], uT: 0, uSeed: 0 }, { label: 'liquid.step' });
    const tint = new Vector3();
    const show = gfx.pass(frag, { tA: null, tB: null, tState: null, p: 0, uTint: tint }, { label: 'liquid' });
    /** Steps simulated in the current state (-1: start over), and what it was simulated for. */
    let done = -1;
    let key = '';
    let src: [number, number] = [0.5, 0.5];
    return {
      start() {
        done = -1;
      },
      render({ A, B, out, p, params, handoff }) {
        const n = Math.max(8, Math.min(240, Math.round(Number(params.steps) || 96)));
        const seed = Number(params.seed) || 0;
        const target = Math.round(clamp(p) * n);
        const k = `${flow.read.width}x${flow.read.height}:${n}:${seed}`;
        if (done < 0 || k !== key || target < done) {
          flow.clear();
          done = 0;
          key = k;
          src = centreUv(handoff, fx, ['b', 'a']);
        }
        const su = step.uniforms;
        su.uSrc!.value = src;
        su.uSeed!.value = seed;
        while (done < target) {
          su.tState!.value = flow.read.texture;
          su.uT!.value = done / n;
          step.render(flow.write);
          flow.swap();
          done++;
        }
        const u = show.uniforms;
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.tState!.value = flow.read.texture;
        u.p!.value = p;
        paletteLinear(handoff, ['b'], 1, [0.6, 0.8, 1], tint);
        show.render(out);
      },
      restore() {
        done = -1;
      },
      dispose() {
        flow.dispose();
        step.dispose();
        show.dispose();
      },
    };
  },
};
