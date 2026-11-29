// 3D test scene: three.js mesh into a scene-owned MSAA target, then copied out.
import { ease, type SceneDef } from '@engine';
import { BufferAttribute, GLSL3, IcosahedronGeometry, Mesh, PerspectiveCamera, RawShaderMaterial, Scene } from 'three';
import frag from './prism.frag.glsl';
import vert from './prism.vert.glsl';

export const prism: SceneDef = {
  id: 'prism',
  title: 'Prism',
  enter: 'fade',
  beats: [
    { dur: 1.3, hold: 2 },
    { dur: 2.2, hold: 2.5 },
    { dur: 1.8, hold: 3 },
  ],
  notes: ['A solid appears.', 'Its faces come apart.', 'The light warms.'],
  create({ gfx }) {
    const target = gfx.target({ type: 'half', samples: 4, depth: true });

    const geo = new IcosahedronGeometry(1, 0); // non-indexed: 3 vertices per face
    const pos = geo.getAttribute('position');
    const centers = new Float32Array(pos.count * 3);
    for (let f = 0; f < pos.count; f += 3) {
      for (let axis = 0; axis < 3; axis++) {
        const c = (pos.getComponent(f, axis) + pos.getComponent(f + 1, axis) + pos.getComponent(f + 2, axis)) / 3;
        for (let v = 0; v < 3; v++) centers[(f + v) * 3 + axis] = c;
      }
    }
    geo.setAttribute('center', new BufferAttribute(centers, 3));

    const material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: { uScale: { value: 0 }, uExplode: { value: 0 }, uWarm: { value: 0 } },
    });
    const mesh = new Mesh(geo, material);
    const scene = new Scene();
    scene.add(mesh);
    const camera = new PerspectiveCamera(35, 16 / 9, 0.1, 50);
    camera.position.set(0, 0, 6);

    const u = material.uniforms;
    return {
      update(s) {
        const appear = s.k(0, 0, 1.3);
        const split = s.k(1, 0, 2.2, ease.io3);
        u.uScale!.value = ease.outBack(appear, 1.8);
        u.uExplode!.value = split;
        u.uWarm!.value = s.k(2, 0, 1.8, ease.io2);
        mesh.rotation.set(0.35 + s.t * 0.11, s.t * 0.23 + split * 1.2, 0.1 * Math.sin(s.t * 0.5));
        camera.position.z = 6 + 1.2 * split - 0.8 * s.exit;
      },
      render(out) {
        const aspect = out.width / out.height;
        if (camera.aspect !== aspect) {
          camera.aspect = aspect;
          camera.updateProjectionMatrix();
        }
        gfx.draw(scene, camera, target, { color: [0.012, 0.013, 0.02, 1] });
        gfx.copy(target, out);
      },
      dispose() {
        geo.dispose();
        material.dispose();
        gfx.free(target);
      },
    };
  },
};
