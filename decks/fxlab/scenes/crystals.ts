// A field of crystals on the world core (InstanceSet): an 'instances' handoff
// of their positions (instanceHandoff), so the swarm lands on them in 'morph'.
import { ease, instanceHandoff, type HandoffInstances, type SceneDef } from '@engine';
import { OctahedronGeometry } from 'three';
import { shell } from '../lib/shell';

const N = 6000;

export const crystals: SceneDef = {
  id: 'crystals',
  title: 'Crystals',
  enter: 'morph',
  beats: [{ dur: 2 }, { dur: 2 }],
  notes: ['A field of crystals.', 'The camera drifts across.'],
  create(ctx) {
    const sh = shell(ctx, 'crystals · 6 000 instances · instances handoff');
    const { world: w } = sh;
    w.lights.preset('space');
    const r = ctx.rng(2);
    const set = w.instances({ lods: new OctahedronGeometry(0.12, 0), count: N, material: w.mat.pbr({ color: [0.55, 0.75, 1], roughness: 0.15, metalness: 0.2, emissive: [0.05, 0.1, 0.25] }) });
    const hues: number[] = [];
    for (let i = 0; i < N; i++) {
      // a ring of crystals around the centre, thicker on one side
      const a = r() * Math.PI * 2;
      const d = 2 + r() * 2.5 * (1 + 0.5 * Math.cos(a));
      const s = 0.4 + r() * 1.4;
      set.write(i, { pos: [Math.cos(a) * d, (r() - 0.5) * 0.8, Math.sin(a) * d], rot: [r() * 6, r() * 6, r() * 6], scale: [s * 0.6, s * 1.4, s * 0.6] });
      hues.push(r());
    }
    let cached: HandoffInstances | null = null;
    return {
      update(s) {
        w.shots(s, { pos: [0, 4.5, 9], look: [0, 0, 0] }, [{ beat: 1, pos: [-3, 3, 8], look: [0, 0, 0], ease: ease.io3 }]);
      },
      render: (out) => sh.render(out),
      handoff: {
        // built once: the crystals do not move
        instances: () => (cached ??= instanceHandoff(set, w, { max: N, size: 0.1, color: (i, c) => ((c[0] = 0.4 + hues[i]! * 0.4), (c[1] = 0.7), (c[2] = 1.4)) })),
        palette: () => ({ colors: ['#9cc4ff', '#ffffff', '#0a1020'] }),
      },
      dispose: () => sh.dispose(),
    };
  },
};
