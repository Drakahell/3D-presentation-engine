// Heavy lighting with three's own PBR: MeshStandardMaterial on 2 000 instanced
// shapes and a floor, 8 coloured point lights, a directional light with a
// 2048² PCF shadow map, re-rendered every frame (three 0.187 removed PCFSoftShadowMap
// and fell back to PCFShadowMap anyway). The renderer's shadow map is switched on
// only while this scene draws.
import type { SceneDef } from '@engine';
import {
  AmbientLight,
  Color,
  DirectionalLight,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PCFShadowMap,
  PlaneGeometry,
  PointLight,
  TorusKnotGeometry,
} from 'three';
import { shell } from '../lib/common';

export const lights: SceneDef = {
  id: 'lights',
  title: 'Lights',
  beats: [{ dur: 4 }],
  notes: ['8 point lights, 1 shadowed directional light, standard PBR.'],
  create(ctx) {
    const sh = shell(ctx, ['PBR (MeshStandardMaterial) · 8 point lights · 1 directional with 2048² soft shadow · 2 000 objects'], 40);
    const r = ctx.rng(5);
    const scene = sh.world.scene;
    const mat = new MeshStandardMaterial({ color: new Color(0.6, 0.62, 0.7), roughness: 0.35, metalness: 0.4 });
    const shapes = new InstancedMesh(new TorusKnotGeometry(0.6, 0.2, 64, 8), mat, 2000);
    const o = new Object3D();
    for (let i = 0; i < shapes.count; i++) {
      o.position.set((r() - 0.5) * 80, 0.8 + r() * 6, (r() - 0.5) * 80);
      o.rotation.set(r() * 6, r() * 6, r() * 6);
      o.scale.setScalar(0.6 + r() * 0.9);
      o.updateMatrix();
      shapes.setMatrixAt(i, o.matrix);
    }
    shapes.castShadow = shapes.receiveShadow = true;
    shapes.frustumCulled = false;
    const floor = new Mesh(new PlaneGeometry(120, 120), new MeshStandardMaterial({ color: new Color(0.3, 0.3, 0.32), roughness: 0.8 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(shapes, floor, new AmbientLight(0x8090b0, 0.15));

    const sun = new DirectionalLight(0xfff0dd, 1.6);
    sun.position.set(40, 60, 20);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 200 });
    sun.shadow.camera.updateProjectionMatrix();
    scene.add(sun);

    const points: PointLight[] = [];
    for (let i = 0; i < 8; i++) {
      const l = new PointLight(new Color().setHSL(i / 8, 0.8, 0.55), 400, 60, 2);
      points.push(l);
      scene.add(l);
    }

    const renderer = ctx.gfx.renderer;
    return {
      update(s) {
        points.forEach((l, i) => {
          const a = (i / points.length) * Math.PI * 2 + s.t * 0.3;
          l.position.set(Math.cos(a) * 25, 4 + 2 * Math.sin(s.t + i), Math.sin(a) * 25);
        });
        const a = s.t * 0.06;
        sh.world.camera.position.set(Math.cos(a) * 60, 30, Math.sin(a) * 60);
        sh.world.camera.lookAt(0, 2, 0);
        sh.sync(s, []);
      },
      render(out) {
        const was = renderer.shadowMap.enabled;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = PCFShadowMap;
        try {
          sh.render(out);
        } finally {
          renderer.shadowMap.enabled = was;
        }
      },
      dispose() {
        sun.shadow.map?.dispose();
        sh.dispose();
      },
    };
  },
};
