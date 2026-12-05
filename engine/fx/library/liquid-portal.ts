// Liquid portal: an organic membrane opens from a point and spreads until the
// next scene fills the frame. The boundary is a procedural signed distance —
// a rippling core, a flowing fbm domain warp, a stretch along a direction,
// satellite droplets that run ahead and merge (smooth union) — so its
// character is set by params, not drawn in advance. Across the edge the
// picture bends like a meniscus, the film catches light (tinted by B's
// palette) and the inside is lensed. Differs from `liquid` (an ink simulation):
// a pure function of p, mirror reverse.
// Handoffs: point (origin: A's, then B's; `origin` param overrides), palette (B: rim tint).
// Params: origin, direction (stretch, 'up'), stretch (0.35), wobble (boundary
// noise, 1), scale (noise frequency, 3), viscosity (merging, 0.35), lobes
// (satellites, 5), rim (meniscus, 1), seed, duration (1.6 s), ease.
import { Vector3 } from 'three';
import type { TransitionDef } from '../transition';
import { direction, duration, eased, intensity, num, subject2d } from './cine';
import frag from './liquid-portal.frag.glsl';
import { paletteLinear, reach } from './util';

export const liquidPortal: TransitionDef = {
  id: 'liquid-portal',
  dur: duration(1.6),
  params: { direction: 'up', stretch: 0.35, wobble: 1, scale: 3, viscosity: 0.35, lobes: 5, rim: 1, seed: 0 },
  needs: ['handoff:point', 'handoff:palette'],
  linked: { exit: [0, 0.8], enter: [0.2, 1] },
  create({ gfx, fx }) {
    const tint = new Vector3();
    const pass = gfx.pass(
      frag,
      { tA: null, tB: null, p: 0, uC: [0.5, 0.5], uR: 0, uDir: [0, 1], uStretch: 0.35, uWobble: 1, uScale: 3, uVisc: 0.35, uLobes: 5, uRim: 1, uSeed: 0, uTint: tint },
      { label: 'liquid-portal' },
    );
    const u = pass.uniforms;
    return {
      render({ A, B, out, p, params, handoff }) {
        const e = eased(p, params);
        const asp = out.width / Math.max(1, out.height);
        const c = handoff.get('point', 'a') || params.origin ? subject2d(handoff, fx, 'a', params).c : subject2d(handoff, fx, 'b', params).c;
        const wobble = num(params.wobble, 1, 0, 3) * intensity(params);
        const stretch = num(params.stretch, 0.35, 0, 3);
        // grows slowly, then floods; ends past the farthest corner whatever the wobble
        const g = e < 1 ? e * e * e * (3 - 2 * e) : 1;
        const end = reach(c, asp) * (1.15 + 0.3 * wobble);
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = e;
        u.uC!.value = c;
        u.uR!.value = e >= 1 ? 1e3 : g * end;
        u.uDir!.value = direction(params.direction, [0, 1]);
        u.uStretch!.value = stretch;
        u.uWobble!.value = wobble;
        u.uScale!.value = num(params.scale, 3, 0.2, 20);
        u.uVisc!.value = num(params.viscosity, 0.35, 0, 2);
        u.uLobes!.value = Math.round(num(params.lobes, 5, 0, 12));
        u.uRim!.value = num(params.rim, 1, 0, 3);
        u.uSeed!.value = num(params.seed, 0);
        paletteLinear(handoff, ['b'], 0, [0.8, 0.9, 1], tint);
        pass.render(out);
      },
      dispose: () => pass.dispose(),
    };
  },
};
