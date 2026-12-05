// Prism refraction: the frame is seen through cut glass whose facets bend the
// picture each its own way (shift, magnification, a turn) and split light by
// wavelength (sampled across the spectrum and recombined: real dispersion
// fringes, not a fixed RGB offset); facets pass from A to B along a sweep,
// each bending hardest as it passes, and the glass clears on B.
// Shapes: 'facets' (Voronoi crystal), 'bars' (ribbed glass across the
// direction), 'radial' (sectors about the origin). Handoff: point (sweep
// origin and the radial centre: A's, then B's; `origin` param overrides).
// A function of p (mirror reverse).
// Params: shape ('facets'), cells (facets per frame height, 5), intensity
// (refraction, 1), dispersion (1), direction (sweep, 'right'), origin, seed,
// duration (1.5 s), ease.
import type { TransitionDef } from '../transition';
import { detail, direction, duration, eased, intensity, num, subject2d } from './cine';
import frag from './prism.frag.glsl';

const SHAPES: Record<string, number> = { facets: 0, bars: 1, radial: 2 };

export const prism: TransitionDef = {
  id: 'prism',
  dur: duration(1.5),
  params: { shape: 'facets', cells: 5, intensity: 1, dispersion: 1, direction: 'right', seed: 0 },
  needs: ['handoff:point'],
  linked: { exit: [0, 0.6], enter: [0.4, 1] },
  create({ gfx, fx }) {
    const pass = gfx.pass(
      frag,
      { tA: null, tB: null, p: 0, uShape: 0, uCells: 5, uStrength: 0.05, uDisp: 1, uDir: [1, 0], uC: [0.5, 0.5], uSeed: 0, uWaves: 8 },
      { label: 'prism' },
    );
    const u = pass.uniforms;
    return {
      render({ A, B, out, p, params, handoff }) {
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = eased(p, params);
        u.uShape!.value = SHAPES[String(params.shape)] ?? 0;
        u.uCells!.value = num(params.cells, 5, 1, 40);
        u.uStrength!.value = 0.06 * intensity(params);
        u.uDisp!.value = num(params.dispersion, 1, 0, 4);
        u.uDir!.value = direction(params.direction, [1, 0]);
        const sa = subject2d(handoff, fx, 'a', params);
        u.uC!.value = handoff.get('point', 'a') || params.origin ? sa.c : subject2d(handoff, fx, 'b', params).c;
        u.uSeed!.value = num(params.seed, 0);
        // fewer wavelengths on weak hardware: the fringes get coarser, the look stays
        u.uWaves!.value = Math.max(3, Math.round(8 * detail(gfx)));
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
