// Spiral galaxies made of points: a bulge of old stars, an exponential disk,
// logarithmic arms of young blue stars with pink star-forming knots, and dark
// dust lanes (multiplied over the light, so they really block it). The main
// galaxy turns differentially in the vertex shader; a field of distant
// galaxies is baked into one static geometry.
import {
  AdditiveBlending,
  BufferGeometry,
  CustomBlending,
  Float32BufferAttribute,
  GLSL3,
  Group,
  Matrix4,
  OneMinusSrcColorFactor,
  type PerspectiveCamera,
  Points,
  Quaternion,
  RawShaderMaterial,
  Vector3,
  ZeroFactor,
  type IUniform,
} from 'three';
import frag from './galaxy.frag.glsl';
import vert from './galaxy.vert.glsl';

type Rnd = () => number;

export interface GalaxyShape {
  /** Disk radius (world units). */
  radius: number;
  arms: number;
  /** Arm winding: larger = tighter. */
  wind: number;
  stars: number;
  dust: number;
}

interface Cloud {
  pos: number[];
  /** bright, temp, size, kind (0 star, 1 pink knot) */
  data: number[];
}

const gauss = (r: Rnd) => {
  // Box–Muller, one value
  const u = Math.max(1e-9, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
};

/** Positions and data for one galaxy in its own frame (disk in XZ, radius `radius`). */
function build(r: Rnd, g: GalaxyShape): { light: Cloud; dust: Cloud } {
  const light: Cloud = { pos: [], data: [] };
  const dust: Cloud = { pos: [], data: [] };
  const R = g.radius;
  const armAngle = (rad: number, arm: number) => (arm / g.arms) * Math.PI * 2 + Math.log(Math.max(rad, 0.08 * R) / (0.08 * R)) * g.wind;
  const push = (c: Cloud, x: number, y: number, z: number, b: number, t: number, s: number, k = 0) => {
    c.pos.push(x, y, z);
    c.data.push(b, t, s, k);
  };
  if (g.arms === 0) {
    // an elliptical: a smooth, slightly flattened ball of old stars
    for (let i = 0; i < g.stars; i++) {
      const s = 0.3 * R * (0.4 + 0.6 * r());
      push(light, gauss(r) * s, gauss(r) * s * 0.7, gauss(r) * s, 0.2 + 0.8 * r() ** 3, 0.3 + 0.15 * r(), 0.7 + 0.8 * r());
    }
    return { light, dust };
  }
  const nBulge = Math.round(g.stars * 0.16);
  const nDisk = Math.round(g.stars * 0.32);
  const nKnots = Math.round(g.stars * 0.03);
  const nArms = g.stars - nBulge - nDisk - nKnots;
  // bulge: old, yellow, a slightly flattened ball
  for (let i = 0; i < nBulge; i++) {
    const s = 0.11 * R;
    push(light, gauss(r) * s, gauss(r) * s * 0.65, gauss(r) * s, 0.35 + 0.65 * r() ** 2, 0.36 + 0.12 * r(), 0.8 + r());
  }
  // disk: exponential in radius, thin, a mix of ages
  for (let i = 0; i < nDisk; i++) {
    const rad = -Math.log(Math.max(1e-6, 1 - r() * 0.985)) * 0.3 * R;
    const a = r() * Math.PI * 2;
    push(light, Math.cos(a) * rad, gauss(r) * 0.018 * R, Math.sin(a) * rad, 0.1 + 0.5 * r() ** 3, 0.4 + 0.35 * r(), 0.6 + 0.8 * r());
  }
  // arms: young, blue, scattered more at the outer ends
  for (let i = 0; i < nArms; i++) {
    const rad = (0.1 + 0.95 * r() ** 0.8) * R;
    const arm = Math.floor(r() * g.arms);
    const spread = (0.22 + 0.25 * (rad / R)) * gauss(r);
    const a = armAngle(rad, arm) + spread;
    const rr = rad * (1 + 0.05 * gauss(r));
    const young = Math.exp(-Math.abs(spread) * 4);
    push(light, Math.cos(a) * rr, gauss(r) * 0.012 * R, Math.sin(a) * rr, (0.15 + 0.9 * r() ** 4) * (0.5 + young), 0.55 + 0.45 * young * r(), 0.6 + 1.2 * r() ** 3);
  }
  // star-forming knots: tight pink clumps on the arms
  for (let i = 0; i < nKnots; ) {
    const rad = (0.25 + 0.7 * r()) * R;
    const arm = Math.floor(r() * g.arms);
    const a = armAngle(rad, arm) + 0.08 * gauss(r);
    const cx = Math.cos(a) * rad;
    const cz = Math.sin(a) * rad;
    const n = 6 + Math.floor(r() * 14);
    for (let k = 0; k < n && i < nKnots; k++, i++) {
      const s = 0.012 * R;
      push(light, cx + gauss(r) * s, gauss(r) * s * 0.5, cz + gauss(r) * s, 0.5 + r(), 0.9, 1 + r(), k % 3 === 0 ? 0 : 1);
    }
  }
  // dust: along the inner (leading) edge of each arm, thinner than the stars
  for (let i = 0; i < g.dust; i++) {
    const rad = (0.12 + 0.8 * r() ** 0.9) * R;
    const arm = Math.floor(r() * g.arms);
    const a = armAngle(rad, arm) - 0.2 + 0.07 * gauss(r);
    push(dust, Math.cos(a) * rad, gauss(r) * 0.006 * R, Math.sin(a) * rad, 0.25 + 0.5 * r(), 0, 2 + 2 * r());
  }
  return { light, dust };
}

export interface GalaxyPoints {
  group: Group;
  u: { uTime: IUniform<number>; uSpin: IUniform<number>; uI: IUniform<number>; uNear: IUniform<number>; uPx: IUniform<number>; uSize: IUniform<number> };
  sync(camera: PerspectiveCamera, height: number): void;
}

function points(light: Cloud, dust: Cloud, size: number, spin: number): GalaxyPoints {
  const u = { uTime: { value: 0 }, uSpin: { value: spin }, uI: { value: 1 }, uNear: { value: 0 }, uPx: { value: 500 }, uSize: { value: size } };
  const geo = (c: Cloud) => {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(c.pos, 3));
    g.setAttribute('aData', new Float32BufferAttribute(c.data, 4));
    return g;
  };
  const mat = (dustPass: boolean) =>
    new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: u,
      defines: dustPass ? { DUST: 1 } : {},
      transparent: true,
      depthWrite: false,
      // dust multiplies what is already drawn: dst * (1 - src)
      ...(dustPass
        ? { blending: CustomBlending, blendSrc: ZeroFactor, blendDst: OneMinusSrcColorFactor }
        : { blending: AdditiveBlending }),
    });
  const group = new Group();
  const lp = new Points(geo(light), mat(false));
  lp.frustumCulled = false;
  group.add(lp);
  if (dust.pos.length) {
    const dp = new Points(geo(dust), mat(true));
    dp.frustumCulled = false;
    dp.renderOrder = 2;
    group.add(dp);
  }
  return {
    group,
    u,
    sync(camera, height) {
      u.uPx.value = height / (2 * Math.tan((camera.fov * Math.PI) / 360));
    },
  };
}

/** One big galaxy at the origin, turning (flat rotation curve: angular speed `spin` / r). */
export function galaxy(r: Rnd, shape: GalaxyShape, size: number, spin = 0.04): GalaxyPoints {
  const { light, dust } = build(r, shape);
  return points(light, dust, size, spin);
}

/** Angle the main galaxy has turned at radius `rad` after `t` seconds (matches the shader). */
export const spinAngle = (spin: number, t: number, rad: number) => (spin * t) / Math.max(rad, 1.5);

/**
 * Many small galaxies, static, baked into one geometry: `place(i)` gives each
 * one's centre, radius and a tint factor; orientations are random.
 */
export function galaxyField(r: Rnd, count: number, perGalaxy: number, place: (i: number) => { at: Vector3; radius: number; bright: number }, size: number): GalaxyPoints {
  const light: Cloud = { pos: [], data: [] };
  const dust: Cloud = { pos: [], data: [] };
  const m = new Matrix4();
  const q = new Quaternion();
  const v = new Vector3();
  const axis = new Vector3();
  for (let i = 0; i < count; i++) {
    const { at, radius, bright } = place(i);
    const elliptical = r() < 0.2;
    const arms = elliptical ? 0 : r() < 0.7 ? 2 : 3;
    const g = build(r, { radius, arms, wind: 1.6 + r() * 1.6, stars: perGalaxy, dust: Math.round(perGalaxy * 0.12) });
    axis.set(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
    q.setFromAxisAngle(axis, r() * Math.PI);
    m.compose(at, q, v.set(1, 1, 1));
    const bake = (src: Cloud, dst: Cloud, sizeK: number) => {
      for (let k = 0; k < src.pos.length; k += 3) {
        v.set(src.pos[k]!, src.pos[k + 1]!, src.pos[k + 2]!).applyMatrix4(m);
        dst.pos.push(v.x, v.y, v.z);
        const d = (k / 3) * 4;
        dst.data.push(src.data[d]! * bright, src.data[d + 1]!, src.data[d + 2]! * sizeK, src.data[d + 3]!);
      }
    };
    bake(g.light, light, radius / 10);
    bake(g.dust, dust, radius / 10);
  }
  return points(light, dust, size, 0);
}
