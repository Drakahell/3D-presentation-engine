// A polished knot on a plinth and a glowing window in the room: the window is
// a 'portal' handoff (portal flies the camera through it), the knot a 'mesh'.
import { ease, type SceneDef, type Vec3 } from '@engine';
import { BoxGeometry, Mesh, PlaneGeometry, TorusKnotGeometry } from 'three';
import { shell } from '../lib/shell';

/** Inner rectangle of the window frame: tl, tr, br, bl as seen from the front. */
const WIN: [Vec3, Vec3, Vec3, Vec3] = [
  [1.1, 2.6, -1.5],
  [2.9, 2.6, -1.5],
  [2.9, 0.4, -1.5],
  [1.1, 0.4, -1.5],
];

export const knot: SceneDef = {
  id: 'knot',
  title: 'Knot',
  beats: [{ dur: 2 }, { dur: 2 }],
  notes: ['A knot and a window.', 'The camera settles.'],
  create(ctx) {
    const sh = shell(ctx, 'knot · mesh + portal handoffs');
    const { world: w } = sh;
    w.lights.preset('studio');
    const floorMat = w.mat.pbr({ color: [0.25, 0.25, 0.28], roughness: 0.7 });
    const floor = new Mesh(new PlaneGeometry(60, 60), floorMat);
    floor.rotation.x = -Math.PI / 2;
    const knotGeo = new TorusKnotGeometry(0.6, 0.2, 200, 24);
    const k = new Mesh(knotGeo, w.mat.pbr({ color: [1, 0.72, 0.3], roughness: 0.18, metalness: 1 }));
    k.position.set(-1.2, 1.3, 0);
    k.castShadow = true;
    const plinth = new Mesh(new BoxGeometry(1.4, 0.5, 1.4), floorMat);
    plinth.position.set(-1.2, 0.25, 0);
    plinth.castShadow = true;
    // window: a frame of four bars around a softly glowing pane
    const frameMat = w.mat.pbr({ color: [0.12, 0.12, 0.14], roughness: 0.4, metalness: 0.6 });
    const bars = [
      [2, 2.7, 2.0, 0.2],
      [2, 0.3, 2.0, 0.2],
      [1.0, 1.5, 0.2, 2.6],
      [3.0, 1.5, 0.2, 2.6],
    ].map(([x, y, sx, sy]) => {
      const m = new Mesh(new BoxGeometry(sx, sy, 0.2), frameMat);
      m.position.set(x!, y!, -1.5);
      m.castShadow = true;
      return m;
    });
    const pane = new Mesh(new PlaneGeometry(1.8, 2.2), w.mat.pbr({ color: 0, emissive: [0.25, 0.45, 1.2] }));
    pane.position.set(2, 1.5, -1.52);
    const wall = new Mesh(new PlaneGeometry(30, 12), w.mat.pbr({ color: [0.4, 0.38, 0.36], roughness: 0.9 }));
    wall.position.set(0, 6, -1.6);
    w.scene.add(floor, k, plinth, ...bars, pane, wall);
    w.shadows({ mode: 'static', size: 1024, margin: 0.5 });
    return {
      update(s) {
        k.rotation.set(0.4, s.t * 0.4, 0);
        k.updateMatrixWorld(); // the mesh handoff's matrix is fresh before the first draw
        w.shots(s, { pos: [0.6, 2.2, 7.5], look: [0.6, 1.3, -0.5] }, [{ beat: 1, pos: [-0.4, 1.9, 6.8], look: [0.5, 1.3, -0.5], ease: ease.io3 }]);
      },
      render: (out) => sh.render(out),
      handoff: {
        portal: () => ({ corners: WIN, world: w }),
        mesh: () => ({ geometry: knotGeo, matrix: k.matrixWorld, world: w, color: [1, 0.72, 0.3] }),
        palette: () => ({ colors: ['#ffb84d', '#3d6dff', '#2a2a30'] }),
        point: () => {
          const p = w.project(k.position.clone());
          return { x: p.x, y: p.y, r: 120 };
        },
      },
      dispose: () => sh.dispose(),
    };
  },
};
