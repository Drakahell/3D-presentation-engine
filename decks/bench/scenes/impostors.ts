// Octahedral impostors (stage 15): the rock belt of `world` (70 000 rocks) on
// engine materials, twice — the far mesh level (80 triangles) or an impostor
// in its place. Same camera in beats 1 and 2, so the two compare directly.
//   beat 1  levels rock 1 280 / 320 / 80 triangles / points
//   beat 2  levels rock 1 280 / 320 / impostor (one quad, 8 x 8 baked views) / points
//   beat 3  impostors: a slow pass close to the belt, where levels change on screen
// Both sets cast into 3 shadow cascades (impostors as quads turned to the light).
import { generate, type SceneDef } from '@engine';
import { shell } from '../lib/common';
import { rock } from './world';

export const impostors: SceneDef = {
  id: 'impostors',
  title: 'Impostors',
  beats: [{ dur: 2 }, { dur: 2 }, { dur: 6 }],
  notes: ['Far level: 80-triangle mesh.', 'Far level: octahedral impostor.', 'Impostors up close: level changes.'],
  create(ctx) {
    const sh = shell(
      ctx,
      [
        'impostors · 70 000 rocks · engine PBR · far level = 80-triangle mesh',
        'impostors · 70 000 rocks · engine PBR · far level = impostor (8 × 8 views, 64 px)',
        'impostors · close pass: mesh ↔ impostor ↔ points cross-fades',
      ],
      50,
      { post: { taa: { on: true } } },
    );
    const w = sh.world;
    const { mat, lights } = w;
    lights.preset('sunset', { fog: 0.0008 });
    const material = mat.pbr({ color: [0.55, 0.5, 0.46], roughness: 0.85 });
    const hi = rock(7);
    const mid = rock(3);
    const make = (far: 'mesh' | 'impostor') =>
      w.instances({
        name: `rocks:${far}`,
        count: 70_000,
        material,
        lods: [
          { geometry: hi },
          { geometry: mid, below: 28 },
          far === 'mesh' ? { geometry: rock(1), below: 9 } : { geometry: 'impostor', below: 9, impostor: { source: mid, views: 8, size: 64 } },
          { geometry: 'points', below: 2.2 },
        ],
        chunk: 80,
      });
    const meshes = make('mesh');
    const quads = make('impostor');
    // impostors cast too: quads turned to the light, cut out by the atlas
    meshes.castShadow = quads.castShadow = true;
    w.shadows({ mode: 'csm', size: 2048, cascades: 3, distance: 500 });

    return {
      async init() {
        const look = { scale: [0.4, 4, 3] as const, stretch: 0.35 };
        const [inner, outer] = await Promise.all([
          generate('ring', { ...look, seed: 1, count: 35_000, radius: 420, width: 70, height: 22, tilt: 0.12 }),
          generate('ring', { ...look, seed: 2, count: 35_000, radius: 760, width: 110, height: 30, tilt: -0.08, arms: 3, twist: 0.004 }),
        ]);
        for (const set of [meshes, quads]) {
          set.fill(inner);
          set.fill(outer, inner.count);
        }
      },
      update(s) {
        meshes.visible = s.beat === 0;
        quads.visible = s.beat !== 0;
        if (s.beat < 2) w.rig(s, { pos: [-520, 40, 380], look: [100, 0, -100], fov: 50 }, []);
        else w.rig(s, { pos: [-470, 16, 120], look: [200, -10, -500], fov: 50 }, [{ beat: 2, pos: [-380, 22, -140], look: [400, 0, -420] }]);
        mat.time = s.t;
        sh.sync(s, []);
      },
      render(out) {
        sh.render(out);
      },
      dispose() {
        sh.dispose();
      },
    };
  },
};
