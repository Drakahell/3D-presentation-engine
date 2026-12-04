// 3D test scene: three.js mesh into a scene-owned MSAA target, then copied out.
// A world-space text ring orbits the solid (depth-tested against it).
import { ease, type SceneDef } from '@engine';
import { BufferAttribute, GLSL3, Group, IcosahedronGeometry, Mesh, PerspectiveCamera, RawShaderMaterial, Scene } from 'three';
import frag from './prism.frag.glsl';
import vert from './prism.vert.glsl';

export const prism: SceneDef = {
  id: 'prism',
  title: 'Prism',
  enter: { use: 'veil', params: { dir: [1, 0.35] } },
  beats: [
    { dur: 1.3, hold: 2 },
    { dur: 2.2, hold: 2.5, cues: [{ at: 0.1, sfx: 'shard' }] },
    { dur: 1.8, hold: 3 },
  ],
  audio: { bed: { use: 'glow', cutoff: (s) => 700 * 2 ** (2.5 * s.p[2]!) }, music: { pad: 0.7, pulse: 1 } },
  notes: ['A solid appears.', 'Its faces come apart.', 'The light warms.'],
  create({ gfx, text }) {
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
    // Handoff mask: the solid's silhouette (same vertex shader, flat white), half resolution.
    const maskMaterial = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vert,
      fragmentShader: 'precision highp float; out vec4 o; void main() { o = vec4(1.); }',
      uniforms: material.uniforms,
    });
    const maskTarget = gfx.target({ scale: 0.5, samples: 4 }); // MSAA: an antialiased silhouette
    const scene = new Scene();
    scene.add(mesh);
    const camera = new PerspectiveCamera(35, 16 / 9, 0.1, 50);
    camera.position.set(0, 0, 6);

    // Text in world space: 1 logical unit = 0.01 world units, so size 30 is 0.3 units tall.
    const ring = new Group();
    const labels = ['двадцать граней', 'icosahedron', 'двенадцать вершин'].map((s, i) => {
      const b = text.block(s, { space: 'world', font: 'display', size: 30, tracking: 0.12, anchor: [0.5, 0.5], color: '#cfd9ff' });
      const a = (i / 3) * Math.PI * 2;
      b.object.position.set(Math.sin(a) * 1.9, 0, Math.cos(a) * 1.9);
      b.object.rotation.y = a;
      ring.add(b.object);
      return b;
    });
    ring.rotation.x = 0.25;
    const labelIn = [text.fx.unfold(), text.fx.blurIn()];
    scene.add(ring);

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
        ring.rotation.y = -s.t * 0.35;
        for (const b of labels) b.show(s.k(1, 0.4, 2.2), labelIn, { by: 'glyph', stagger: 0.5, order: 'center' });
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
      handoff: {
        // Rendered on request, after this frame's render (camera and pose are current).
        mask() {
          scene.overrideMaterial = maskMaterial;
          ring.visible = false;
          gfx.draw(scene, camera, maskTarget, { color: [0, 0, 0, 1] });
          scene.overrideMaterial = null;
          ring.visible = true;
          return { texture: maskTarget.texture };
        },
        palette: () => ({ colors: ['#cfd9ff', '#7f8fd8', '#ffb07a'] }),
      },
      dispose() {
        geo.dispose();
        material.dispose();
        maskMaterial.dispose();
        gfx.free(target);
        gfx.free(maskTarget);
      },
    };
  },
};
