// The deck's night sky: a procedural Milky Way sphere and resolved stars
// (far ones on the sky, optional near ones in 3D for parallax). Star colours
// come from temperature (blackbody), brightness from a power law, positions
// crowd towards the galactic plane like the real sky's.
import { rng } from '@engine';
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  GLSL3,
  Group,
  Matrix3,
  Mesh,
  Points,
  RawShaderMaterial,
  SphereGeometry,
  Vector3,
  type IUniform,
} from 'three';
import skyFrag from './sky.frag.glsl';
import skyVert from './sky.vert.glsl';
import starsFrag from './stars.frag.glsl';
import starsVert from './stars.vert.glsl';

/** Linear RGB of a blackbody at `kelvin`, normalised to max 1 (Tanner Helland's fit, then linearised). */
export function blackbody(kelvin: number, out = new Color()): Color {
  const t = kelvin / 100;
  let r: number, g: number, b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  const c = (v: number) => Math.min(1, Math.max(0, v / 255));
  out.setRGB(c(r), c(g), c(b)).convertSRGBToLinear();
  const m = Math.max(out.r, out.g, out.b, 1e-6);
  return out.multiplyScalar(1 / m);
}

/** A random star temperature with roughly the sky's mix (many K/M, some G, few hot). */
function temperature(r: () => number): number {
  const u = r();
  if (u < 0.35) return 3200 + 1000 * r();
  if (u < 0.7) return 4300 + 1300 * r();
  if (u < 0.9) return 5600 + 1500 * r();
  return 7000 + 9000 * r() ** 2;
}

export interface StarsUniforms {
  uPx: IUniform<number>;
  uGain: IUniform<number>;
  uSize: IUniform<number>;
  uTime: IUniform<number>;
  uTwinkle: IUniform<number>;
}

function starMaterial(far: boolean): RawShaderMaterial {
  return new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: starsVert,
    fragmentShader: starsFrag,
    uniforms: { uPx: { value: 1 }, uFar: { value: far ? 1 : 0 }, uGain: { value: 1 }, uSize: { value: 2.2 }, uTime: { value: 0 }, uTwinkle: { value: 0 } },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
}

/** The galactic frame: the band crosses the sky at `tilt` radians, the centre towards `centre` (world dir). */
export function galacticFrame(centre: Vector3, pole: Vector3): Matrix3 {
  const x = centre.clone().normalize();
  const z = pole.clone().sub(x.clone().multiplyScalar(pole.dot(x))).normalize();
  const y = new Vector3().crossVectors(z, x);
  // rows = the galactic axes: world -> galactic
  return new Matrix3().set(x.x, x.y, x.z, y.x, y.y, y.z, z.x, z.y, z.z);
}

export interface Sky {
  /** Add to the scene; call `follow(camera position)` each frame. */
  group: Group;
  dome: Mesh;
  far: Points;
  near: Points | null;
  u: { dome: { uGal: IUniform<Matrix3>; uBright: IUniform<number>; uDetail: IUniform<number> }; far: StarsUniforms; near: StarsUniforms | null };
  follow(pos: Vector3): void;
  /** Pixel scale and time; call from update with the world target height. */
  sync(height: number, t: number, detail: number): void;
  dispose(): void;
}

export interface SkyOptions {
  seed?: number;
  /** Resolved far stars (default 9000). */
  count?: number;
  /** Near 3D stars in a box of `nearSize` around the origin (default none). */
  near?: number;
  nearSize?: number;
  centre?: Vector3;
  pole?: Vector3;
  bright?: number;
}

export function sky(o: SkyOptions = {}): Sky {
  const r = rng(o.seed ?? 7);
  const gal = galacticFrame(o.centre ?? new Vector3(1, -0.25, -0.6), o.pole ?? new Vector3(0.2, 1, 0.35));
  const galInv = gal.clone().transpose();
  const domeU = { uGal: { value: gal }, uBright: { value: o.bright ?? 1 }, uDetail: { value: 1 } };
  const dome = new Mesh(
    new SphereGeometry(1, 64, 32),
    new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: skyVert, fragmentShader: skyFrag, uniforms: domeU, depthWrite: false, side: BackSide }),
  );
  dome.scale.setScalar(900);
  dome.renderOrder = -10;
  dome.frustumCulled = false;

  // far stars: directions crowding towards the galactic plane
  const n = o.count ?? 9000;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const st = new Float32Array(n * 2);
  const v = new Vector3();
  const c = new Color();
  for (let i = 0; i < n; i++) {
    const inBand = r() < 0.55;
    const lon = r() * Math.PI * 2;
    const lat = inBand ? (r() + r() + r() - 1.5) * 0.25 : Math.asin(r() * 2 - 1);
    v.set(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)).applyMatrix3(galInv);
    pos.set([v.x, v.y, v.z], i * 3);
    blackbody(temperature(r), c);
    col.set([c.r, c.g, c.b], i * 3);
    // flux: power law — a few bright, very many faint
    st.set([0.02 + 1.6 * r() ** 9, r()], i * 2);
  }
  const farGeo = new BufferGeometry();
  farGeo.setAttribute('position', new BufferAttribute(pos, 3));
  farGeo.setAttribute('color', new BufferAttribute(col, 3));
  farGeo.setAttribute('aStar', new BufferAttribute(st, 2));
  const farMat = starMaterial(true);
  const far = new Points(farGeo, farMat);
  far.frustumCulled = false;
  far.renderOrder = -9;

  let near: Points | null = null;
  if (o.near) {
    const m = o.near;
    const size = o.nearSize ?? 200;
    const np = new Float32Array(m * 3);
    const nc = new Float32Array(m * 3);
    const ns = new Float32Array(m * 2);
    for (let i = 0; i < m; i++) {
      np.set([(r() - 0.5) * size, (r() - 0.5) * size * 0.6, (r() - 0.5) * size], i * 3);
      blackbody(temperature(r), c);
      nc.set([c.r, c.g, c.b], i * 3);
      ns.set([0.05 + 2.5 * r() ** 6, r()], i * 2);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(np, 3));
    g.setAttribute('color', new BufferAttribute(nc, 3));
    g.setAttribute('aStar', new BufferAttribute(ns, 2));
    near = new Points(g, starMaterial(false));
    near.frustumCulled = false;
  }

  const group = new Group();
  group.add(dome, far);
  if (near) group.add(near);
  const all = [far, near].filter(Boolean) as Points[];
  const uOf = (p: Points) => (p.material as RawShaderMaterial).uniforms as unknown as StarsUniforms;
  return {
    group,
    dome,
    far,
    near,
    u: { dome: domeU, far: uOf(far), near: near ? uOf(near) : null },
    follow(p) {
      dome.position.copy(p);
      far.position.copy(p);
    },
    sync(height, t, detail) {
      domeU.uDetail.value = detail;
      for (const p of all) {
        const u = uOf(p);
        u.uPx.value = height / 1080;
        u.uTime.value = t;
      }
    },
    dispose() {
      dome.geometry.dispose();
      (dome.material as RawShaderMaterial).dispose();
      for (const p of all) {
        p.geometry.dispose();
        (p.material as RawShaderMaterial).dispose();
      }
    },
  };
}
