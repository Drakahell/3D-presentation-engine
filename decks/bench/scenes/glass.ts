// Transparency: 2 000 large, overlapping translucent panes as separate meshes
// (three sorts them back to front every frame). Cost is overdraw and sorting,
// not object count. Double-sided transparent meshes are drawn in two passes (back
// faces, then front), so the frame has 4 000 draw calls; it is CPU-bound (submission).
import type { SceneDef } from '@engine';
import { Color, DoubleSide, Group, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three';
import { shell } from '../lib/common';

export const glass: SceneDef = {
  id: 'glass',
  title: 'Glass',
  beats: [{ dur: 4 }],
  notes: ['2 000 overlapping translucent panes.'],
  create(ctx) {
    const sh = shell(ctx, ['2 000 translucent panes · sorted every frame · heavy overdraw'], 45);
    const r = ctx.rng(9);
    const plane = new PlaneGeometry(14, 14);
    const group = new Group();
    const mats: MeshBasicMaterial[] = [];
    for (let i = 0; i < 16; i++) {
      mats.push(new MeshBasicMaterial({ color: new Color().setHSL(i / 16, 0.7, 0.5), transparent: true, opacity: 0.06, depthWrite: false, side: DoubleSide }));
    }
    for (let i = 0; i < 2000; i++) {
      const m = new Mesh(plane, mats[i % mats.length]!);
      m.position.set((r() - 0.5) * 50, (r() - 0.5) * 26, (r() - 0.5) * 60);
      m.rotation.set((r() - 0.5) * 0.8, (r() - 0.5) * 1.2, r() * 3);
      group.add(m);
    }
    sh.world.scene.add(group);
    return {
      update(s) {
        group.rotation.y = s.t * 0.05;
        sh.world.camera.position.set(0, 4, 70);
        sh.world.camera.lookAt(0, 0, 0);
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
