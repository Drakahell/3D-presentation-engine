// Many identical objects: the same cube 10 000 times instanced (1 draw call),
// 100 000 times instanced, and 10 000 times as separate meshes (10 000 draw
// calls — the path the world engine must avoid). Spin is animated in the
// vertex shader in all three, so only the submission path differs.
import type { SceneDef } from '@engine';
import { BoxGeometry, Group, InstancedMesh, Mesh, Object3D, Vector3 } from 'three';
import { inDisc, lit, shell } from '../lib/common';

export const instances: SceneDef = {
  id: 'instances',
  title: 'Instances',
  beats: [{ dur: 1 }, { dur: 1 }, { dur: 1 }],
  notes: ['10 000 cubes, one InstancedMesh.', '100 000 cubes, one InstancedMesh.', '10 000 cubes as separate meshes.'],
  create(ctx) {
    const sh = shell(ctx, ['10 000 instanced cubes · 1 draw call', '100 000 instanced cubes · 1 draw call', '10 000 separate meshes · 10 000 draw calls']);
    const box = new BoxGeometry(1, 1, 1);
    const instMat = lit([0.35, 0.55, 1], { instanced: true, fog: 0.004 });
    const meshMat = lit([1, 0.55, 0.3], { fog: 0.004 });
    const o = new Object3D();
    const p = new Vector3();

    const fill = (im: InstancedMesh, seed: number, radius: number) => {
      const r = ctx.rng(seed);
      for (let i = 0; i < im.count; i++) {
        o.position.copy(inDisc(r, radius, 30, p));
        o.rotation.set(r() * 6, r() * 6, 0);
        o.scale.setScalar(0.6 + r() * 0.8);
        o.updateMatrix();
        im.setMatrixAt(i, o.matrix);
      }
      im.frustumCulled = false;
      return im;
    };
    const small = fill(new InstancedMesh(box, instMat, 10_000), 1, 110);
    const big = fill(new InstancedMesh(box, instMat, 100_000), 2, 260);
    const separate = new Group();
    const r = ctx.rng(3);
    for (let i = 0; i < 10_000; i++) {
      const m = new Mesh(box, meshMat);
      m.position.copy(inDisc(r, 110, 30, p));
      m.rotation.set(r() * 6, r() * 6, 0);
      m.scale.setScalar(0.6 + r() * 0.8);
      m.frustumCulled = false; // same work in every frame, whatever the camera sees
      separate.add(m);
    }
    sh.world.scene.add(small, big, separate);

    return {
      update(s) {
        small.visible = s.beat === 0;
        big.visible = s.beat === 1;
        separate.visible = s.beat === 2;
        const R = s.beat === 1 ? 330 : 170;
        const a = s.t * 0.05;
        sh.world.camera.position.set(Math.cos(a) * R, R * 0.35, Math.sin(a) * R);
        sh.world.camera.lookAt(0, 0, 0);
        sh.sync(s, [instMat, meshMat]);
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
