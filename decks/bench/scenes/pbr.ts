// Heavy lighting on the engine's own materials (stage 14): world.mat, world.lights,
// world.shadows instead of three's MeshStandardMaterial and shadow maps.
//   beat 1  the `lights` scene rebuilt: 2 000 shapes and a floor, 8 point lights,
//           a directional light with a static 2048² shadow (drawn once), a dim sky
//   beat 2  a 1.6 km field of 20 000 rocks (InstanceSet, LOD) at sunset: fog,
//           8 lanterns, 3 shadow cascades following the camera
//   beat 3  materials: roughness x metalness spheres, a custom knot (vertex and
//           surface hooks), a custom checker floor; studio preset, static shadow
import { generate, type SceneDef, type SceneState, type ShadowOptions } from '@engine';
import { Color, Group, InstancedMesh, Mesh, Object3D, PlaneGeometry, SphereGeometry, TorusKnotGeometry } from 'three';
import { shell } from '../lib/common';
import floorGlsl from './pbr-floor.frag.glsl';
import knotFrag from './pbr-knot.frag.glsl';
import knotVert from './pbr-knot.vert.glsl';
import { rock } from './world';

export const pbr: SceneDef = {
  id: 'pbr',
  title: 'Engine PBR',
  beats: [{ dur: 4 }, { dur: 6 }, { dur: 4 }],
  notes: [
    'Engine PBR: 8 point lights, static shadow, 2 000 objects.',
    '20 000 rocks with LOD, sunset fog, 3 shadow cascades.',
    'Materials: roughness and metalness, custom hooks, studio light.',
  ],
  create(ctx) {
    const sh = shell(
      ctx,
      [
        'engine PBR · 8 point lights · 1 directional with static 2048² shadow · sky IBL · 2 000 objects',
        'engine PBR · 20 000 rocks (LOD) · sunset fog · 8 lanterns · 3 shadow cascades',
        'engine PBR · roughness × metalness · custom vertex/surface hooks · studio preset',
      ],
      40,
    );
    const w = sh.world;
    const { mat, lights } = w;
    const r = ctx.rng(5);

    // ---- beat 1: the lights scene on engine materials ----
    const yard = new Group();
    const shapes = new InstancedMesh(
      new TorusKnotGeometry(0.6, 0.2, 64, 8),
      mat.pbr({ color: [0.6, 0.62, 0.7], roughness: 0.35, metalness: 0.4, instanced: true }),
      2000,
    );
    const o = new Object3D();
    for (let i = 0; i < shapes.count; i++) {
      o.position.set((r() - 0.5) * 80, 0.8 + r() * 6, (r() - 0.5) * 80);
      o.rotation.set(r() * 6, r() * 6, r() * 6);
      o.scale.setScalar(0.6 + r() * 0.9);
      o.updateMatrix();
      shapes.setMatrixAt(i, o.matrix);
    }
    shapes.castShadow = true;
    shapes.frustumCulled = false;
    const yardFloor = new Mesh(new PlaneGeometry(120, 120), mat.pbr({ color: [0.3, 0.3, 0.32], roughness: 0.8 }));
    yardFloor.rotation.x = -Math.PI / 2;
    yard.add(shapes, yardFloor);

    // ---- beat 2: a field of rocks ----
    const field = new Group();
    const ground = new Mesh(new PlaneGeometry(1600, 1600), mat.pbr({ color: [0.3, 0.24, 0.18], roughness: 0.95 }));
    ground.rotation.x = -Math.PI / 2;
    field.add(ground);

    // ---- beat 3: materials ----
    const shelf = new Group();
    const ball = new SphereGeometry(0.55, 48, 32);
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 2; j++) {
        const m = new Mesh(
          ball,
          mat.pbr({ color: j ? [1, 0.72, 0.3] : [0.7, 0.08, 0.06], roughness: 0.05 + (i / 5) * 0.9, metalness: j }),
        );
        m.position.set((i - 2.5) * 1.35, 0.55, 1.4 - j * 1.4);
        m.castShadow = true;
        shelf.add(m);
      }
    }
    const knot = new Mesh(
      new TorusKnotGeometry(0.8, 0.26, 200, 24),
      mat.custom({ vertex: knotVert, fragment: knotFrag }, { color: [0.12, 0.13, 0.15], metalness: 0.8, uniforms: { uGlow: new Color(4, 1.4, 0.4) } }),
    );
    knot.position.set(0, 1.9, -1.9);
    knot.castShadow = true;
    const checker = new Mesh(new PlaneGeometry(40, 40), mat.custom(floorGlsl, { color: [0.75, 0.75, 0.78] }));
    checker.rotation.x = -Math.PI / 2;
    shelf.add(knot, checker);

    w.scene.add(yard, field, shelf);
    const rocks = w.instances(
      {
        name: 'rocks',
        count: 20_000,
        material: mat.pbr({ color: [0.5, 0.46, 0.42], roughness: 0.85 }),
        lods: [{ geometry: rock(5) }, { geometry: rock(2), below: 24 }, { geometry: rock(1), below: 8 }, { geometry: 'points', below: 1.6 }],
        chunk: 40,
      },
      field,
    );
    rocks.castShadow = true;

    const groups = [yard, field, shelf];
    let shown = -1;
    const show = (beat: number) => {
      shown = beat;
      groups.forEach((g, i) => (g.visible = i === beat));
      rocks.visible = beat === 1;
      let so: ShadowOptions;
      if (beat === 0) {
        lights.clear();
        lights.sun({ direction: [40, 60, 20], color: new Color(1, 0.94, 0.87), intensity: 1.6 });
        lights.ambient.setRGB(0.5, 0.56, 0.69).multiplyScalar(0.15 / Math.PI);
        lights.sky({ zenith: [0.03, 0.035, 0.05], horizon: [0.05, 0.05, 0.06], ground: [0.015, 0.015, 0.015] });
        for (let i = 0; i < 8; i++) lights.point({ position: [0, 4, 0], color: new Color().setHSL(i / 8, 0.8, 0.55), intensity: 400, range: 60 });
        so = { mode: 'static', size: 2048 };
      } else if (beat === 1) {
        lights.preset('sunset', { fog: 0.0025 });
        // lanterns on both sides of the flight path
        for (let i = 0; i < 8; i++) {
          const t = i / 7;
          const side = i % 2 ? 14 : -14;
          lights.point({ position: [-140 + 200 * t + side, 3, 170 - 220 * t + side], color: [1, 0.62, 0.3], intensity: 300, range: 45, radius: 0.4 });
        }
        so = { mode: 'csm', size: 2048, cascades: 3, distance: 400 };
      } else {
        lights.preset('studio');
        so = { mode: 'static', size: 2048 };
      }
      w.shadows(so);
    };

    const pose = (s: SceneState) => {
      const cam = w.camera;
      if (s.beat === 0) {
        const a = s.t * 0.06;
        cam.position.set(Math.cos(a) * 60, 30, Math.sin(a) * 60);
        cam.up.set(0, 1, 0);
        cam.lookAt(0, 2, 0);
        cam.fov = 40;
      } else if (s.beat === 1) {
        w.rig(s, { pos: [0, 70, 460], look: [0, 0, 0], fov: 50 }, [
          { beat: 1, to: 3, pos: [-140, 16, 170], look: [0, 3, 0] },
          { beat: 1, from: 3, pos: [40, 7, -30], look: [260, 2, -240] },
        ]);
      } else {
        cam.position.set(0, 3.4, 8.5);
        cam.up.set(0, 1, 0);
        cam.lookAt(0, 1, -0.5);
        cam.fov = 40;
      }
    };

    return {
      async init() {
        rocks.fill(
          await generate('scatter', {
            seed: 11,
            count: 20_000,
            shape: 'disc',
            size: [760, 0.2, 760],
            center: [0, 0.25, 0],
            scale: [0.5, 3.5, 2.5],
            stretch: 0.3,
          }),
        );
      },
      update(s) {
        if (s.beat !== shown) show(s.beat);
        if (s.beat === 0) {
          lights.points.forEach((l, i) => {
            const a = (i / lights.points.length) * Math.PI * 2 + s.t * 0.3;
            l.position.set(Math.cos(a) * 25, 4 + 2 * Math.sin(s.t + i), Math.sin(a) * 25);
          });
        }
        pose(s);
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
