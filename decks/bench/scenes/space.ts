// A large procedural space: a 2 km field of 150 000 rocks in clustered belts
// (two shapes, instanced), 20 000 crystals and 300 000 dust points, flown
// through by the camera. No culling or LOD yet: this is the baseline the
// world engine (stage 13) has to beat.
import { ease, type SceneDef } from '@engine';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  GLSL3,
  IcosahedronGeometry,
  InstancedMesh,
  Object3D,
  OctahedronGeometry,
  Points,
  RawShaderMaterial,
  Vector3,
} from 'three';
import { lit, shell } from '../lib/common';

const SIZE = 1000; // half extent, world units (metres)

const DUST_VERT = `precision highp float;
in vec3 position;
uniform mat4 modelViewMatrix, projectionMatrix;
out float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.);
  gl_Position = projectionMatrix * mv;
  float d = -mv.z;
  gl_PointSize = 2.;
  vA = .25 * exp(-d * .002);
}`;
const DUST_FRAG = `precision highp float;
in float vA;
out vec4 o;
void main() { o = vec4(vec3(.5, .6, .8) * vA, 1.); }`;

export const space: SceneDef = {
  id: 'space',
  title: 'Procedural space',
  beats: [{ dur: 6 }, { dur: 6 }],
  notes: ['Flight into a 2 km rock field.', 'Through the densest belt.'],
  create(ctx) {
    const sh = shell(ctx, ['procedural space · 170 000 objects · 300 000 dust points · no culling, no LOD']);
    const r = ctx.rng(11);
    const o = new Object3D();
    const p = new Vector3();

    // Cluster centres along three tilted belts.
    const centres: Vector3[] = [];
    for (let i = 0; i < 600; i++) {
      const belt = i % 3;
      const a = r() * Math.PI * 2;
      const rad = (0.35 + 0.2 * belt) * SIZE * (0.85 + 0.3 * r());
      const tilt = (belt - 1) * 0.25;
      centres.push(new Vector3(Math.cos(a) * rad, Math.sin(a) * rad * tilt + (r() - 0.5) * 60, Math.sin(a) * rad));
    }
    const scatter = (im: InstancedMesh, spread: number, scale: number) => {
      for (let i = 0; i < im.count; i++) {
        const c = centres[Math.floor(r() * centres.length)]!;
        const g = () => (r() + r() + r() - 1.5) * spread;
        p.set(c.x + g(), c.y + g() * 0.5, c.z + g());
        o.position.copy(p);
        o.rotation.set(r() * 6, r() * 6, r() * 6);
        const s = scale * (0.3 + r() ** 3 * 3);
        o.scale.set(s, s * (0.6 + r() * 0.5), s * (0.7 + r() * 0.4));
        o.updateMatrix();
        im.setMatrixAt(i, o.matrix);
      }
      im.frustumCulled = false;
      return im;
    };
    const rockMat = lit([0.55, 0.5, 0.46], { instanced: true, spin: 0.05, fog: 0.0012 });
    const crystalMat = lit([0.5, 0.9, 1.6], { instanced: true, spin: 0.3, fog: 0.0012 });
    const rocksA = scatter(new InstancedMesh(new IcosahedronGeometry(1, 1), rockMat, 90_000), 40, 1.6);
    const rocksB = scatter(new InstancedMesh(new IcosahedronGeometry(1, 0), rockMat, 60_000), 55, 2.2);
    const crystals = scatter(new InstancedMesh(new OctahedronGeometry(1, 0), crystalMat, 20_000), 30, 1.2);

    const dustPos = new Float32Array(300_000 * 3);
    for (let i = 0; i < dustPos.length; i++) dustPos[i] = (r() * 2 - 1) * SIZE;
    const dustGeo = new BufferGeometry();
    dustGeo.setAttribute('position', new BufferAttribute(dustPos, 3));
    const dust = new Points(
      dustGeo,
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: DUST_VERT, fragmentShader: DUST_FRAG, blending: AdditiveBlending, transparent: true, depthWrite: false }),
    );
    dust.frustumCulled = false;
    sh.world.scene.add(rocksA, rocksB, crystals, dust);

    return {
      update(s) {
        sh.world.shots(
          s,
          { pos: [0, 380, 1500], look: [0, 0, 0], fov: 50 },
          [
            { beat: 0, pos: [-250, 120, 700], look: [0, 0, 350], ease: ease.io2 },
            { beat: 1, pos: [120, 30, 380], look: [500, 0, -200], ease: ease.io2 },
          ],
          4,
        );
        sh.sync(s, [rockMat, crystalMat]);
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
