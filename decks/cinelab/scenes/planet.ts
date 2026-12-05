// A planet with a thin ring and a moon against a dark sky: the planet is the
// 'mesh' handoff (match turns the knot into it; disintegrate crumbles it).
import { ease, type SceneDef, type TransitionRef } from '@engine';
import { Mesh, RingGeometry, SphereGeometry } from 'three';
import { shell } from '../../fxlab/lib/shell';

export function planetScene(id: string, enter?: TransitionRef): SceneDef {
  return {
    id,
    title: 'Planet',
    enter,
    beats: [{ dur: 2 }, { dur: 2 }],
    notes: ['A planet.', 'Its moon comes round.'],
    create(ctx) {
      const sh = shell(ctx, `${id} · sphere mesh handoff`);
      const { world: w } = sh;
      w.lights.preset('space');
      const geo = new SphereGeometry(1.6, 96, 48);
      const planet = new Mesh(geo, w.mat.pbr({ color: [0.25, 0.42, 0.75], roughness: 0.6, emissive: [0.01, 0.02, 0.05] }));
      planet.position.set(0, 1.2, 0);
      const ring = new Mesh(new RingGeometry(2.2, 3.1, 128, 1), w.mat.pbr({ color: [0.8, 0.7, 0.55], roughness: 0.8, side: 'double', opacity: 0.7, transparent: true }));
      ring.rotation.set(-Math.PI / 2 + 0.35, 0, 0.2);
      ring.position.copy(planet.position);
      const moon = new Mesh(new SphereGeometry(0.32, 48, 24), w.mat.pbr({ color: [0.7, 0.68, 0.65], roughness: 0.9 }));
      w.scene.add(planet, ring, moon);
      return {
        update(s) {
          planet.rotation.y = s.t * 0.2;
          planet.updateMatrixWorld();
          const a = 1.2 + s.t * 0.25;
          moon.position.set(Math.cos(a) * 4, 1.6 + Math.sin(a) * 0.6, Math.sin(a) * 4);
          w.shots(s, { pos: [0, 2, 8], look: [0, 1.2, 0] }, [{ beat: 1, pos: [-1.5, 2.6, 7.2], look: [0, 1.2, 0], ease: ease.io3 }]);
        },
        render: (out) => sh.render(out),
        handoff: {
          mesh: () => ({ geometry: geo, matrix: planet.matrixWorld, world: w, color: [0.25, 0.42, 0.75] }),
          palette: () => ({ colors: ['#4a7bd0', '#e0c79a', '#05070d'] }),
        },
        dispose: () => sh.dispose(),
      };
    },
  };
}
