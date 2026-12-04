// A spiral swarm of glowing particles (THREE.Points, additive): an
// 'instances' handoff with their world positions, colours and sizes.
import { ease, type SceneDef } from '@engine';
import { AdditiveBlending, BufferAttribute, BufferGeometry, GLSL3, Points, RawShaderMaterial } from 'three';
import { shell } from '../lib/shell';

const N = 24000;

const VERT = `precision highp float;
in vec3 position;
in vec3 color;
in float size;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform float uPx;
out vec3 vC;
void main() {
  vec4 v = viewMatrix * modelMatrix * vec4(position, 1.);
  gl_Position = projectionMatrix * v;
  gl_PointSize = clamp(size * uPx / -v.z, 1., 32.);
  vC = color;
}`;
const FRAG = `precision highp float;
in vec3 vC;
out vec4 o;
void main() {
  float r = length(gl_PointCoord * 2. - 1.);
  o = vec4(vC * smoothstep(1., 0., r), 1.);
}`;

export const swarm: SceneDef = {
  id: 'swarm',
  title: 'Swarm',
  enter: 'portal',
  beats: [{ dur: 2 }, { dur: 2 }],
  notes: ['A swarm of particles.', 'It turns.'],
  create(ctx) {
    const sh = shell(ctx, 'swarm · 24 000 particles · instances handoff');
    const { world: w } = sh;
    const r = ctx.rng(1);
    const pos = new Float32Array(N * 3);
    const col = new Float32Array(N * 3);
    const size = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const arm = i % 3;
      const t = r() ** 0.7;
      const a = arm * ((Math.PI * 2) / 3) + t * 5 + (r() - 0.5) * 0.5;
      const d = 0.3 + t * 4.5;
      pos.set([Math.cos(a) * d + (r() - 0.5) * 0.4, (r() - 0.5) * 0.5 * (1 - t * 0.6), Math.sin(a) * d + (r() - 0.5) * 0.4], i * 3);
      const warm = 1 - t;
      col.set([0.6 + 1.6 * warm, 0.5 + 0.6 * warm, 1.4 - 0.6 * warm].map((x) => x * 0.6), i * 3);
      size[i] = 0.02 + r() * 0.03;
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('color', new BufferAttribute(col, 3));
    geo.setAttribute('size', new BufferAttribute(size, 1));
    const mat = new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: VERT, fragmentShader: FRAG, uniforms: { uPx: { value: 500 } }, blending: AdditiveBlending, depthWrite: false, transparent: true });
    const pts = new Points(geo, mat);
    pts.frustumCulled = false;
    w.scene.add(pts);
    return {
      update(s) {
        pts.rotation.y = s.t * 0.15 + s.k(1, 0, 2, ease.io3) * 0.8;
        pts.updateMatrixWorld();
        w.shots(s, { pos: [0, 5, 11], look: [0, 0, 0] }, [{ beat: 1, pos: [2, 3, 9], look: [0, 0, 0], ease: ease.io3 }]);
        mat.uniforms.uPx!.value = (ctx.gfx.size.y / 2 / Math.tan(((w.camera.fov * Math.PI) / 180) / 2)) * 2;
      },
      render: (out) => sh.render(out),
      handoff: {
        instances: () => ({ positions: pos, count: N, colors: col, sizes: size, world: w, matrix: pts.matrixWorld }),
        palette: () => ({ colors: ['#ffd27a', '#7f8cff', '#0c0f22'] }),
      },
      dispose: () => sh.dispose(),
    };
  },
};
