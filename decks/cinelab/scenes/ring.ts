// A stone gate: a big ring standing on a causeway between two rows of columns,
// a glow far behind it. Its ring is the 'mesh' handoff (the subject of orbit,
// the hole fly-through passes through); the camera handoff comes from the world.
import { ease, type SceneDef, type TransitionRef } from '@engine';
import { BoxGeometry, CylinderGeometry, Mesh, PlaneGeometry, SphereGeometry, TorusGeometry } from 'three';
import { shell } from '../../fxlab/lib/shell';

export function ringScene(id: string, enter?: TransitionRef): SceneDef {
  return {
    id,
    title: 'Gate',
    enter,
    beats: [{ dur: 2 }, { dur: 2 }],
    notes: ['A gate on a causeway.', 'The camera lines up with it.'],
    create(ctx) {
      const sh = shell(ctx, `${id} · ring mesh handoff`);
      const { world: w } = sh;
      w.lights.preset('studio');
      w.lights.fog.color.setRGB(0.02, 0.025, 0.04);
      w.lights.fog.density = 0.03;
      const stone = w.mat.pbr({ color: [0.42, 0.4, 0.37], roughness: 0.85 });
      const floor = new Mesh(new PlaneGeometry(80, 80), w.mat.pbr({ color: [0.12, 0.12, 0.14], roughness: 0.9 }));
      floor.rotation.x = -Math.PI / 2;
      const path = new Mesh(new BoxGeometry(3, 0.1, 60), stone);
      path.position.set(0, 0.05, -20);
      const ringGeo = new TorusGeometry(2.2, 0.32, 24, 96);
      const ring = new Mesh(ringGeo, w.mat.pbr({ color: [0.85, 0.62, 0.32], roughness: 0.35, metalness: 0.9 }));
      ring.position.set(0, 2.6, -3);
      ring.castShadow = true;
      const cols = [];
      for (let i = 0; i < 6; i++) {
        for (const x of [-3.2, 3.2]) {
          const c = new Mesh(new CylinderGeometry(0.35, 0.4, 5, 20), stone);
          c.position.set(x, 2.5, 2 - i * 5);
          c.castShadow = true;
          cols.push(c);
        }
      }
      const glow = new Mesh(new SphereGeometry(3, 32, 16), w.mat.pbr({ color: 0, emissive: [2.4, 1.2, 0.5] }));
      glow.position.set(0, 4, -40);
      w.scene.add(floor, path, ring, ...cols, glow);
      w.shadows({ mode: 'static', size: 1024, margin: 1 });
      return {
        update(s) {
          ring.rotation.z = s.t * 0.05;
          ring.updateMatrixWorld();
          w.shots(s, { pos: [2.5, 2.4, 9], look: [0, 2.4, -3] }, [{ beat: 1, pos: [0.6, 2.5, 8], look: [0, 2.6, -3], ease: ease.io3 }]);
        },
        render: (out) => sh.render(out),
        handoff: {
          mesh: () => ({ geometry: ringGeo, matrix: ring.matrixWorld, world: w, color: [0.85, 0.62, 0.32] }),
          palette: () => ({ colors: ['#ffb066', '#3a4a70', '#0b0d14'] }),
        },
        dispose: () => sh.dispose(),
      };
    },
  };
}
