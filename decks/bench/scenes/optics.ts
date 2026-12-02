// Post v2 on a world (stage 15): the chain knows the world, so it can
// antialias over time, occlude, focus and blur by camera motion.
//   beat 1  TAA + GTAO: a lattice of thin rods and glossy knots (specular and
//           sub-pixel geometry that MSAA alone leaves crawling), contact shadows
//   beat 2  depth of field: rows of spheres in focus at the look target, bright
//           lamps behind them turned into bokeh, a blurred one in front
//   beat 3  camera motion blur: a fast dolly past a colonnade (180° shutter); a low
//           sun through it, scattered in the air (world.volume: shadowed light shafts)
import type { SceneDef, SceneState } from '@engine';
import { BoxGeometry, Color, CylinderGeometry, Group, InstancedMesh, Mesh, Object3D, PlaneGeometry, SphereGeometry, TorusKnotGeometry } from 'three';
import { shell } from '../lib/common';

export const optics: SceneDef = {
  id: 'optics',
  title: 'Post v2',
  beats: [{ dur: 4 }, { dur: 4 }, { dur: 4 }],
  notes: ['TAA and ambient occlusion.', 'Depth of field.', 'Camera motion blur.'],
  create(ctx) {
    const sh = shell(
      ctx,
      [
        'post v2 · TAA (jittered world, reprojected history) · GTAO half resolution · 1 600 rods, 9 knots',
        'post v2 · depth of field: focus on the look target, 32-sample gather, bokeh · TAA · GTAO',
        'post v2 · camera motion blur, 180° shutter, 16 samples · volumetric light, 48 steps, half resolution · TAA',
      ],
      40,
      {
        far: 400,
        msaaEncode: true,
        // static scenery: a wide clip where the camera holds keeps the rods' sub-pixel highlights
        post: { taa: { on: true, still: 6 }, ao: { strength: 0.9, radius: 0.8 } },
        over: (input) => {
          if (shown === 2) vol.render(input);
        },
      },
    );
    const { world: w, chain } = sh;
    const { mat, lights } = w;
    const r = ctx.rng(3);
    const o = new Object3D();

    const floorMat = mat.pbr({ color: [0.42, 0.42, 0.44], roughness: 0.7 });

    // ---- beat 1: lattice ----
    const lattice = new Group();
    const rodGeo = new CylinderGeometry(0.025, 0.025, 1, 6, 1);
    const rods = new InstancedMesh(rodGeo, mat.pbr({ color: [0.85, 0.8, 0.7], roughness: 0.25, metalness: 1, instanced: true }), 1600);
    let k = 0;
    for (let i = 0; i < 20; i++) {
      for (let j = 0; j < 20; j++) {
        // a vertical rod and a horizontal one per grid point, in two crossing walls
        const x = (i - 9.5) * 0.45;
        const y = 0.2 + j * 0.3;
        o.position.set(x, y + 0.15, -2);
        o.rotation.set(0, 0, 0);
        o.scale.set(1, 0.3, 1);
        o.updateMatrix();
        rods.setMatrixAt(k++, o.matrix);
        o.position.set(x + 0.225, y, -2);
        o.rotation.set(0, 0, Math.PI / 2);
        o.scale.set(1, 0.45, 1);
        o.updateMatrix();
        rods.setMatrixAt(k++, o.matrix);
        o.position.set(-4.5, y + 0.15, (i - 9.5) * 0.45 - 6.5);
        o.rotation.set(0, 0, 0);
        o.scale.set(1, 0.3, 1);
        o.updateMatrix();
        rods.setMatrixAt(k++, o.matrix);
        o.position.set(-4.5, y, (i - 9.5) * 0.45 - 6.5 + 0.225);
        o.rotation.set(Math.PI / 2, 0, 0);
        o.scale.set(1, 0.45, 1);
        o.updateMatrix();
        rods.setMatrixAt(k++, o.matrix);
      }
    }
    rods.castShadow = true;
    rods.frustumCulled = false;
    lattice.add(rods);
    const knotGeo = new TorusKnotGeometry(0.45, 0.14, 160, 20);
    for (let i = 0; i < 9; i++) {
      const knot = new Mesh(knotGeo, mat.pbr({ color: new Color().setHSL(i / 9, 0.5, 0.5), roughness: 0.12 + 0.05 * i, metalness: i % 2 }));
      knot.position.set((i % 3) * 1.6 - 1.6, 0.62, Math.floor(i / 3) * 1.6 - 0.2);
      knot.rotation.set(r() * 6, r() * 6, 0);
      knot.castShadow = true;
      lattice.add(knot);
    }
    const crates = new BoxGeometry(0.8, 0.8, 0.8);
    for (let i = 0; i < 6; i++) {
      const c = new Mesh(crates, floorMat);
      c.position.set(2.8 + (i % 2) * 0.82, 0.4 + Math.floor(i / 2) * 0.8, -0.8);
      c.castShadow = true;
      lattice.add(c);
    }

    // ---- beat 2: rows of spheres, lamps behind ----
    const rows = new Group();
    const ball = new SphereGeometry(0.4, 40, 24);
    for (let i = 0; i < 24; i++) {
      const m = new Mesh(ball, mat.pbr({ color: new Color().setHSL(0.05 + (i % 6) * 0.11, 0.6, 0.5), roughness: 0.3, metalness: i % 3 === 0 ? 1 : 0 }));
      m.position.set((i % 2) * 2 - 1, 0.4, 4 - i * 1.3);
      m.castShadow = true;
      rows.add(m);
    }
    const lamp = new SphereGeometry(0.06, 12, 8);
    for (let i = 0; i < 60; i++) {
      const m = new Mesh(lamp, mat.pbr({ color: 0, emissive: new Color().setHSL(r(), 0.7, 0.6).multiplyScalar(40) }));
      m.position.set((r() - 0.5) * 30, 0.5 + r() * 6, -32 - r() * 20);
      rows.add(m);
    }

    // ---- beat 3: colonnade ----
    const colonnade = new Group();
    const column = new CylinderGeometry(0.35, 0.4, 6, 24);
    for (let i = 0; i < 40; i++) {
      const c = new Mesh(column, mat.pbr({ color: [0.8, 0.76, 0.68], roughness: 0.6 }));
      c.position.set(-60 + i * 3, 3, -6 - (i % 2) * 4);
      c.castShadow = true;
      colonnade.add(c);
    }

    const floor = new Mesh(new PlaneGeometry(200, 200), floorMat);
    floor.rotation.x = -Math.PI / 2;
    w.scene.add(floor, lattice, rows, colonnade);

    w.shadows({ mode: 'static', size: 2048, margin: 1 });
    // low sun through the colonnade: shafts in the air
    const vol = w.volume({ density: 0.03, anisotropy: 0.65, steps: 48, maxDistance: 120, height: 0, falloff: 0.15 });

    const groups = [lattice, rows, colonnade];
    let shown = -1;
    const show = (beat: number) => {
      shown = beat;
      groups.forEach((g, i) => (g.visible = i === beat));
      if (beat === 2) lights.preset('sunset', { fog: 0.006 });
      else lights.preset('studio');
      const p = chain.params;
      p.ao.strength = beat === 2 ? 0 : 0.9;
      p.dof.aperture = beat === 1 ? 0.012 : 0;
      p.dof.maxBlur = 0.03;
      p.dof.samples = 32;
      p.motionBlur.shutter = beat === 2 ? 0.5 : 0;
      p.motionBlur.samples = 16;
    };

    const pose = (s: SceneState) => {
      if (s.beat === 0) {
        w.rig(s, { pos: [3.5, 2.6, 6.5], look: [-0.6, 1.1, -1.2], fov: 40 }, [{ beat: 0, pos: [-2.5, 2.2, 6.8], look: [-0.8, 1.2, -1.5] }]);
      } else if (s.beat === 1) {
        w.rig(s, { pos: [2.4, 1.3, 6.6], look: [-1, 0.4, -0.5], fov: 35 }, [{ beat: 1, pos: [1.8, 1.2, 6.2], look: [1, 0.4, -1.8] }]);
      } else {
        w.rig(s, { pos: [-40, 1.7, 2], look: [-40, 1.7, -8], fov: 45 }, [{ beat: 2, pos: [40, 1.7, 2], look: [40, 1.7, -8] }]);
      }
    };

    return {
      update(s) {
        if (s.beat !== shown) show(s.beat);
        pose(s);
        mat.time = s.t;
        sh.sync(s, []);
      },
      render(out) {
        sh.render(out);
      },
      dispose() {
        vol.dispose();
        sh.dispose();
      },
    };
  },
};
