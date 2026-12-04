// Particles: 50 000 grains moving analytically in the vertex shader (position =
// f(seed, t): deterministic, nothing uploaded per frame), then 1 000 000 static
// points turned as a whole. Additive sprites, no depth write.
import type { SceneDef } from '@engine';
import { AdditiveBlending, BufferAttribute, BufferGeometry, GLSL3, Points, RawShaderMaterial } from 'three';
import { shell } from '../lib/common';

const VERT = `precision highp float;
in vec3 position;   // orbit: radius, height, phase
in vec2 aSeed;      // speed, size
uniform mat4 modelViewMatrix, projectionMatrix;
uniform float uTime, uPx, uMoving;
out vec3 vCol;
void main() {
  vec3 p = position;
  if (uMoving > .5) {
    float a = p.z + uTime * aSeed.x / max(.3, p.x * .02);
    p = vec3(cos(a) * p.x, p.y + sin(uTime * .7 + p.z * 3.) * 2., sin(a) * p.x);
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  float px = aSeed.y * uPx / max(-mv.z, 1e-3);
  gl_PointSize = clamp(px, 1.5, 24.) * 2.5;
  vCol = mix(vec3(.3, .5, 1.), vec3(1., .6, .3), fract(aSeed.x * 7.)) * clamp(px / 1.5, 0., 1.) * .5;
}`;

const FRAG = `precision highp float;
in vec3 vCol;
out vec4 o;
void main() {
  vec2 d = gl_PointCoord * 2. - 1.;
  float f = exp(-dot(d, d) * 6.);
  o = vec4(vCol * f, 1.);
}`;

function cloud(count: number, r: () => number, moving: boolean) {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const rad = 10 + 140 * Math.sqrt(r());
    if (moving) {
      pos.set([rad, (r() - 0.5) * 20 * (1 - rad / 160), r() * Math.PI * 2], i * 3);
    } else {
      const a = r() * Math.PI * 2;
      pos.set([Math.cos(a) * rad, (r() - 0.5) * 30, Math.sin(a) * rad], i * 3);
    }
    seed.set([0.3 + r() * 1.2, 0.15 + r() * 0.35], i * 2);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new BufferAttribute(seed, 2));
  const m = new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: { uTime: { value: 0 }, uPx: { value: 500 }, uMoving: { value: moving ? 1 : 0 } },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const p = new Points(g, m);
  p.frustumCulled = false;
  return { points: p, u: m.uniforms };
}

export const particles: SceneDef = {
  id: 'particles',
  title: 'Particles',
  beats: [{ dur: 1 }, { dur: 1 }],
  notes: ['50 000 animated particles.', '1 000 000 static points.'],
  create(ctx) {
    const sh = shell(ctx, ['50 000 particles · animated in the vertex shader', '1 000 000 points · static buffer, turned as a whole'], 45);
    const r = ctx.rng(7);
    const live = cloud(50_000, r, true);
    const many = cloud(1_000_000, r, false);
    sh.world.scene.add(live.points, many.points);
    return {
      update(s) {
        live.points.visible = s.beat === 0;
        many.points.visible = s.beat === 1;
        many.points.rotation.y = s.t * 0.05;
        // the quality profile's particles knob: draw that share (all of them at ultra)
        const share = s.profile.particles;
        live.points.geometry.setDrawRange(0, Math.round(50_000 * share));
        many.points.geometry.setDrawRange(0, Math.round(1_000_000 * share));
        const cam = sh.world.camera;
        cam.position.set(0, 70, 220);
        cam.lookAt(0, 0, 0);
        const px = sh.world.target.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
        for (const u of [live.u, many.u]) {
          u.uTime.value = s.t;
          u.uPx.value = px;
        }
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
