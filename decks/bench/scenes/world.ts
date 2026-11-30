// The world core (stage 13) on the stress case of `space`: 100 000 objects of
// three kinds, each a LOD chain (mesh -> simpler meshes -> points), placed by
// worker generators in a 2 km field, culled by chunk and flown through on a
// camera rig. Beat 1 draws a 10 000-object subset of the same field.
// Levels (triangles): rocks 1 280 / 320 / 80 / points, crystals 128 / 8 /
// points, hoops 768 / 168 / 56 / points.
import { ease, generate, type InstanceSet, type SceneDef } from '@engine';
import { BufferGeometry, GLSL3, IcosahedronGeometry, OctahedronGeometry, RawShaderMaterial, TorusGeometry, Vector3 } from 'three';
import { lit, shell, type LitMaterial } from '../lib/common';
import frag from './world.frag.glsl';
import vert from './world.vert.glsl';

/** A lumpy rock: an icosphere pushed in and out by a smooth function of direction (same for every detail). */
export function rock(detail: number): BufferGeometry {
  const g = new IcosahedronGeometry(1, detail);
  const p = g.attributes.position!;
  const v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const k = 1 + 0.22 * Math.sin(v.x * 3.1 + 1.3) * Math.sin(v.y * 2.7 + 0.4) + 0.12 * Math.sin(v.z * 5.3 + v.x * 2.1);
    p.setXYZ(i, v.x * k, v.y * k * 0.8, v.z * k);
  }
  g.computeVertexNormals();
  return g;
}

function material(color: [number, number, number], spin: number): LitMaterial {
  const base = lit(color, { spin, fog: 0.0012 });
  const m = new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: frag, uniforms: base.uniforms });
  base.dispose();
  return m as LitMaterial;
}

export const world: SceneDef = {
  id: 'world',
  title: 'World core',
  beats: [{ dur: 1 }, { dur: 6 }, { dur: 6 }],
  notes: ['10 000 objects with LOD and chunk culling.', 'Flight into 100 000 objects.', 'Through the belt, LOD changes up close.'],
  create(ctx) {
    const sh = shell(ctx, [
      'world core · 10 000 objects · 3 meshes × LOD · chunk culling',
      'world core · 100 000 objects · 3 meshes × LOD · chunk culling',
      'world core · 100 000 objects · flight through the belt',
    ]);
    const w = sh.world;
    const rockMat = material([0.55, 0.5, 0.46], 0.05);
    const crystalMat = material([0.5, 0.9, 1.6], 0.3);
    const hoopMat = material([1.2, 0.7, 0.35], 0.2);
    const mats = [rockMat, crystalMat, hoopMat];

    const rocks = w.instances({
      name: 'rocks',
      count: 70_000,
      material: rockMat,
      lods: [{ geometry: rock(7) }, { geometry: rock(3), below: 28 }, { geometry: rock(1), below: 9 }, { geometry: 'points', below: 2.2 }],
      chunk: 80,
    });
    const crystals = w.instances({
      name: 'crystals',
      count: 20_000,
      material: crystalMat,
      lods: [
        { geometry: new OctahedronGeometry(1, 3).scale(0.6, 1.6, 0.6) },
        { geometry: new OctahedronGeometry(1, 0).scale(0.6, 1.6, 0.6), below: 10 },
        { geometry: 'points', below: 2.5 },
      ],
      chunk: 80,
    });
    const hoops = w.instances({
      name: 'hoops',
      count: 10_000,
      material: hoopMat,
      lods: [
        { geometry: new TorusGeometry(1, 0.3, 12, 32) },
        { geometry: new TorusGeometry(1, 0.3, 6, 14), below: 24 },
        { geometry: new TorusGeometry(1, 0.3, 4, 7), below: 8 },
        { geometry: 'points', below: 2.5 },
      ],
      chunk: 80,
    });
    const sets: InstanceSet[] = [rocks, crystals, hoops];
    const full = [70_000, 20_000, 10_000];

    return {
      async init() {
        const look = { scale: [0.4, 4, 3] as const, stretch: 0.35 };
        const [inner, outer, cr, ho] = await Promise.all([
          generate('ring', { ...look, seed: 1, count: 35_000, radius: 420, width: 70, height: 22, tilt: 0.12 }),
          generate('ring', { ...look, seed: 2, count: 35_000, radius: 760, width: 110, height: 30, tilt: -0.08, arms: 3, twist: 0.004 }),
          generate('clusters', { seed: 3, count: 20_000, clusters: 160, size: [900, 50, 900], spread: 22, flat: 0.6, scale: [0.6, 2.2, 2] }),
          generate('noise', { seed: 4, count: 10_000, size: [1000, 120, 1000], frequency: 0.004, threshold: 0.55, scale: [0.8, 3, 2] }),
        ]);
        rocks.fill(inner);
        rocks.fill(outer, inner.count);
        crystals.fill(cr);
        hoops.fill(ho);
      },
      update(s) {
        // beat 1: the first tenth of every set
        sets.forEach((set, i) => (set.count = s.beat === 0 ? full[i]! / 10 : full[i]!));
        w.rig(
          s,
          { pos: [0, 420, 1500], look: [0, 0, 0], fov: 50 },
          [
            { beat: 1, pos: [-380, 140, 900], look: [0, 0, 300], ease: ease.in2 },
            { beat: 1, from: 3, pos: [-520, 40, 380], look: [100, 0, -100], ease: ease.out2 },
            { beat: 2, to: 3, pos: [-430, 12, -60], look: [200, -10, -500], ease: ease.in2 },
            { beat: 2, from: 3, pos: [-150, 30, -420], look: [600, 0, -400], ease: ease.out2 },
          ],
          3,
        );
        sh.sync(s, mats);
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
