// Dissolve: burns the old frame away along a noise field with a glowing edge.
// Handoffs (each optional): 'hdr' of A (the edge flares where A's light was
// bright), 'mask' of A (its main object burns last), 'palette' of B (ember
// colour). Reverse: mirror (the frame un-burns).
import { Vector3 } from 'three';
import type { TransitionDef } from '../transition';
import frag from './dissolve.frag.glsl';
import { paletteLinear } from './util';

export const dissolve: TransitionDef = {
  id: 'dissolve',
  dur: 1.8,
  needs: ['handoff:hdr', 'handoff:mask', 'handoff:palette'],
  params: { scale: 3, seed: 1, edge: 0.07 },
  create({ gfx }) {
    const glow = new Vector3();
    const pass = gfx.pass(
      frag,
      { tA: null, tB: null, tMask: null, tHdr: null, p: 0, uHasMask: 0, uHasHdr: 0, uExposure: 1, uScale: 3, uSeed: 1, uEdge: 0.07, uGlow: glow },
      { label: 'dissolve' },
    );
    const u = pass.uniforms;
    return {
      render({ A, B, out, p, params, handoff }) {
        const mask = handoff.get('mask', 'a');
        const hdr = handoff.get('hdr', 'a');
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.tMask!.value = mask?.texture ?? A.texture;
        u.uHasMask!.value = mask ? 1 : 0;
        u.tHdr!.value = hdr?.texture ?? A.texture;
        u.uHasHdr!.value = hdr ? 1 : 0;
        u.uExposure!.value = hdr?.exposure ?? 1;
        u.p!.value = p;
        u.uScale!.value = Number(params.scale) || 3;
        u.uSeed!.value = Number(params.seed) || 0;
        u.uEdge!.value = Number(params.edge) || 0.07;
        paletteLinear(handoff, ['b'], 1, [1, 0.45, 0.12], glow).multiplyScalar(1.6);
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
