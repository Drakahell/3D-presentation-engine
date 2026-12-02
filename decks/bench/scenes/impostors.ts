// Octahedral impostors (stage 15): the rock belt of `world` (70 000 rocks) on
// engine materials, twice — the far mesh level (80 triangles) or an impostor
// in its place. Same camera in beats 1 and 2, so the two compare directly.
//   beat 1  levels rock 1 280 / 320 / 80 triangles / points
//   beat 2  levels rock 1 280 / 320 / impostor (one quad, 8 x 8 baked views) / points
//   beat 3  impostors: a slow pass close to the belt, where levels change on screen
// Both sets cast into 3 shadow cascades (impostors as quads turned to the light).
//
// Beats 4 and 5 are a lab for the atlas (tools/impostor-check.mjs): rows of
// rocks (left) and thin checkered rings (right) on a flat magenta backdrop,
// without MSAA (an alpha-tested impostor covers whole pixels: its area is
// compared with the mesh's pixel-centre coverage, which TAA would converge to),
// one row per size, projected radius 48 px down to 0.75 px at 540 px tall —
// every mip level of a 64 px view, magnified to the last one. Beat 4 draws them
// as meshes (the impostor's source, the reference), beat 5 as impostors only
// (no LOD), at the same instants: every object spins about its own axis, so its
// view direction sweeps across the octahedral grid and its borders, and the
// sun circles, so albedo and normals are seen under changing light.
import { generate, type SceneDef } from '@engine';
import { DataTexture, SRGBColorSpace, TorusGeometry, Quaternion, Vector3, type BufferGeometry } from 'three';
import { shell } from '../lib/common';
import { rock } from './world';

/** Projected radius (px at 540 px tall) of each lab row. */
const LAB_ROWS = [48, 24, 12, 6, 3, 1.5, 0.75];
/** Lab camera: distance and vertical fov (deg); the grid lies in the plane z = 0. */
const LAB_DIST = 100;
const LAB_FOV = 30;

/** 8 x 8 checker, two colours far from the backdrop (sRGB). */
function checker(a: [number, number, number], b: [number, number, number]): DataTexture {
  const n = 64;
  const d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const c = ((x >> 3) + (y >> 3)) & 1 ? a : b;
      d.set([c[0], c[1], c[2], 255], (y * n + x) * 4);
    }
  }
  const t = new DataTexture(d, n, n);
  t.colorSpace = SRGBColorSpace;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export const impostors: SceneDef = {
  id: 'impostors',
  title: 'Impostors',
  beats: [{ dur: 2 }, { dur: 2 }, { dur: 6 }, { dur: 8 }, { dur: 8 }],
  notes: [
    'Far level: 80-triangle mesh.',
    'Far level: octahedral impostor.',
    'Impostors up close: level changes.',
    'Lab: meshes (reference).',
    'Lab: impostors, every mip level.',
  ],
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

    // ---- lab (beats 4, 5): its own world, no fog, no shadows, a plain chain ----
    const lab = shell(
      ctx,
      [
        '',
        '',
        '',
        'impostor lab · meshes (reference) · rows 48 → 0.75 px radius',
        'impostor lab · impostors only · 8 × 8 views, 64 px · every mip level',
      ],
      LAB_FOV,
      { post: { bloom: { strength: 0 }, vignette: { amount: 0 }, grain: { amount: 0 } }, background: [0.42, 0.02, 0.36, 1], samples: 0 },
    );
    const lw = lab.world;
    const sun = lw.lights.sun({ direction: [0.4, 0.8, 0.5], color: '#fff4e6', intensity: 3 });
    lw.lights.ambient.setRGB(0.08, 0.09, 0.11);
    const ring = new TorusGeometry(0.9, 0.12, 12, 64);
    const shapes: { geo: BufferGeometry; map: DataTexture }[] = [
      { geo: mid, map: checker([230, 190, 60], [40, 150, 140]) },
      { geo: ring, map: checker([240, 240, 230], [30, 90, 200]) },
    ];
    const pxPerUnit = 540 / (2 * LAB_DIST * Math.tan((LAB_FOV * Math.PI) / 360));
    const halfW = LAB_DIST * Math.tan((LAB_FOV * Math.PI) / 360) * (16 / 9);
    interface LabItem {
      pos: [number, number, number];
      axis: Vector3;
      q0: Quaternion;
      speed: number;
      scale: number;
    }
    // rows top to bottom, each split: rocks on the left half, rings on the right
    const items: LabItem[][] = shapes.map(() => []);
    {
      let seed = 7;
      const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
      const rowR = LAB_ROWS.map((px) => px / pxPerUnit);
      const gap = 0.5;
      const total = rowR.reduce((a, r) => a + 2 * r, 0) + gap * (rowR.length - 1);
      let y = total / 2;
      for (const r of rowR) {
        y -= r;
        const step = Math.max(2.7 * r, 0.25);
        const perHalf = Math.min(24, Math.floor((halfW - 1) / step));
        shapes.forEach((_, si) => {
          for (let i = 0; i < perHalf; i++) {
            const x = (si === 0 ? -1 : 1) * (0.5 + (i + 0.5) * step);
            const axis = new Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
            const q0 = new Quaternion().setFromAxisAngle(new Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize(), rnd() * Math.PI * 2);
            items[si]!.push({ pos: [x, y, 0], axis, q0, speed: 0.25 + 0.35 * rnd(), scale: r });
          }
        });
        y -= r + gap;
      }
    }
    const labSets = shapes.map(({ geo, map }, si) => {
      geo.computeBoundingSphere();
      const radius = geo.boundingSphere!.center.length() + geo.boundingSphere!.radius;
      const m = lw.mat.pbr({ color: [1, 1, 1], map, roughness: 0.6, fog: false });
      const n = items[si]!.length;
      const asMesh = lw.instances({ name: `lab:mesh:${si}`, count: n, material: m, lods: [{ geometry: geo }], radius });
      const asQuad = lw.instances({
        name: `lab:impostor:${si}`,
        count: n,
        material: lw.mat.pbr({ color: [1, 1, 1], map, roughness: 0.6, fog: false }),
        lods: [{ geometry: 'impostor', impostor: { source: geo, views: 8, size: 64 } }],
        radius,
      });
      return { asMesh, asQuad, items: items[si]!, radius };
    });
    const q = new Quaternion();
    const spin = new Quaternion();
    /** Pose every lab object at lab time t (seconds into the lab beat). */
    const poseLab = (t: number) => {
      for (const set of labSets) {
        set.items.forEach((it, i) => {
          spin.setFromAxisAngle(it.axis, it.speed * t);
          q.copy(spin).multiply(it.q0);
          const wr = { pos: it.pos, quat: [q.x, q.y, q.z, q.w] as [number, number, number, number], scale: it.scale / set.radius };
          set.asMesh.write(i, wr);
          set.asQuad.write(i, wr);
        });
      }
      // the sun circles above the grid: lit side, terminator and back light over a beat
      const a = 0.6 + t * 0.7;
      sun.direction.set(Math.cos(a), 0.55, Math.sin(a));
    };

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
        poseLab(0);
      },
      update(s) {
        if (s.beat >= 3) {
          for (const set of labSets) {
            set.asMesh.visible = s.beat === 3;
            set.asQuad.visible = s.beat === 4;
          }
          lw.shots(s, { pos: [0, 0, LAB_DIST], look: [0, 0, 0], fov: LAB_FOV }, []);
          poseLab(s.since[s.beat]!);
          lab.sync(s, []);
          return;
        }
        meshes.visible = s.beat === 0;
        quads.visible = s.beat !== 0;
        if (s.beat < 2) w.rig(s, { pos: [-520, 40, 380], look: [100, 0, -100], fov: 50 }, []);
        else w.rig(s, { pos: [-470, 16, 120], look: [200, -10, -500], fov: 50 }, [{ beat: 2, pos: [-380, 22, -140], look: [400, 0, -420] }]);
        mat.time = s.t;
        sh.sync(s, []);
      },
      render(out, s) {
        if (s.beat >= 3) lab.render(out);
        else sh.render(out);
      },
      dispose() {
        sh.dispose();
        lab.dispose();
        for (const { map } of shapes) map.dispose();
        ring.dispose();
      },
    };
  },
};
