// 3D bodies for the stardust worlds: stars, planets with atmospheres, the sky
// panorama, orbit rings and prominence loops. Each returns a three.js object
// and the uniforms to animate. Textures load in a scene's init().
import { loadTexture, type Gfx } from '@engine';
import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  Float32BufferAttribute,
  GLSL3,
  Group,
  LineBasicMaterial,
  LineLoop,
  Matrix3,
  Mesh,
  Points,
  type PerspectiveCamera,
  RawShaderMaterial,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  type IUniform,
  type Texture,
} from 'three';
import atmoFrag from './atmo.frag.glsl';
import vert from './body.vert.glsl';
import planetFrag from './planet.frag.glsl';
import pointsFrag from './points.frag.glsl';
import pointsVert from './points.vert.glsl';
import promFrag from './prominence.frag.glsl';
import promVert from './prominence.vert.glsl';
import skyFrag from './sky.frag.glsl';
import starFrag from './star.frag.glsl';

type U = Record<string, IUniform>;

const raw = (vertexShader: string, fragmentShader: string, uniforms: U, extra: Partial<RawShaderMaterial> = {}) =>
  Object.assign(new RawShaderMaterial({ glslVersion: GLSL3, vertexShader, fragmentShader, uniforms }), extra);

const sphere = (detail: number) => new SphereGeometry(1, detail * 2, detail);

/** Linear colour from a hex string. */
export const lin = (hex: string, k = 1) => new Color(hex).convertSRGBToLinear().multiplyScalar(k);

export interface Star {
  mesh: Mesh;
  u: { uTime: IUniform<number>; uCells: IUniform<number>; uBright: IUniform<number>; uSpots: IUniform<number>; uTemp: IUniform<number>; uBoil: IUniform<number> };
}

export function star(o: { tex?: Texture | null; cells?: number; bright?: number; spots?: number; temp?: number; boil?: number; detail?: number } = {}): Star {
  const u = {
    uTex: { value: o.tex ?? null },
    uUseTex: { value: o.tex ? 1 : 0 },
    uTime: { value: 0 },
    uCells: { value: o.cells ?? 34 },
    uBright: { value: o.bright ?? 3 },
    uSpots: { value: o.spots ?? 1 },
    uTemp: { value: o.temp ?? 0.45 },
    uBoil: { value: o.boil ?? 0 },
  };
  return { mesh: new Mesh(sphere(o.detail ?? 64), raw(vert, starFrag, u)), u };
}

export interface Planet {
  group: Group;
  surface: Mesh;
  u: { uSunPos: IUniform<Vector3>; uSunCol: IUniform<Color>; uTime: IUniform<number>; uScorch: IUniform<number>; uFade: IUniform<number>; uAtmoAmt: IUniform<number> };
  /** Halo shell (null without atmosphere). */
  halo: Mesh | null;
}

export function planet(o: {
  day: Texture;
  night?: Texture | null;
  clouds?: Texture | null;
  ocean?: number;
  atmo?: string;
  atmoAmount?: number;
  detail?: number;
}): Planet {
  const sunPos = new Vector3();
  const u = {
    uDay: { value: o.day },
    uNight: { value: o.night ?? null },
    uClouds: { value: o.clouds ?? null },
    uHasNight: { value: o.night ? 1 : 0 },
    uHasClouds: { value: o.clouds ? 1 : 0 },
    uOcean: { value: o.ocean ?? 0 },
    uSunPos: { value: sunPos },
    uSunCol: { value: lin('#fff4e8', 3) },
    uAtmo: { value: lin(o.atmo ?? '#6aa8ff', 1.2) },
    uAtmoAmt: { value: o.atmo ? (o.atmoAmount ?? 1) : 0 },
    uTime: { value: 0 },
    uScorch: { value: 0 },
    uFade: { value: 1 },
  };
  const group = new Group();
  const surface = new Mesh(sphere(o.detail ?? 64), raw(vert, planetFrag, u));
  group.add(surface);
  let halo: Mesh | null = null;
  if (o.atmo) {
    const hu = { uSunPos: u.uSunPos, uColor: u.uAtmo, uAmount: u.uAtmoAmt };
    halo = new Mesh(sphere(48), raw(vert, atmoFrag, hu, { side: BackSide, blending: AdditiveBlending, transparent: true, depthWrite: false }));
    halo.scale.setScalar(1.06);
    group.add(halo);
  }
  return { group, surface, u, halo };
}

export interface Sky {
  mesh: Mesh;
  u: { uI: IUniform<number>; uRot: IUniform<Matrix3> };
}

/** The Milky Way panorama on a big sphere that follows the camera (move it in update). */
export function sky(tex: Texture, intensity = 0.5, radius = 400): Sky {
  const u = { uSky: { value: tex }, uI: { value: intensity }, uRot: { value: new Matrix3() } };
  const mesh = new Mesh(sphere(32), raw(vert, skyFrag, u, { side: BackSide, depthWrite: false }));
  mesh.scale.setScalar(radius);
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  return { mesh, u };
}

/** A thin orbit circle in the XZ plane. */
export function orbit(radius: number, color = '#8fa2c8', opacity = 0.35, segments = 256): LineLoop {
  const pts: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pts, 3));
  const c = lin(color, 1);
  return new LineLoop(g, new LineBasicMaterial({ color: c, transparent: true, opacity, depthWrite: false }));
}

export interface Prominences {
  group: Group;
  u: { uTime: IUniform<number>; uI: IUniform<number> };
}

/**
 * Glowing plasma loops standing on a sphere of radius `r`: each is a tube
 * along an arch between two surface points, the plasma flowing along it.
 */
export function prominences(r: number, count: number, rnd: () => number, color = '#ff5a22'): Prominences {
  const u = { uTime: { value: 0 }, uI: { value: 1 }, uColor: { value: lin(color, 1) } };
  const mat = raw(promVert, promFrag, u, { blending: AdditiveBlending, transparent: true, depthWrite: false });
  const group = new Group();
  const up = new Vector3();
  for (let i = 0; i < count; i++) {
    // a random foot point, and a second one a short way off
    up.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1).normalize();
    const side = new Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).cross(up).normalize();
    const span = 0.12 + rnd() * 0.22;
    const height = 0.08 + rnd() * 0.25;
    const a = up.clone().addScaledVector(side, -span / 2).normalize().multiplyScalar(r * 0.995);
    const b = up.clone().addScaledVector(side, span / 2).normalize().multiplyScalar(r * 0.995);
    const pts: Vector3[] = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const p = a.clone().lerp(b, t).normalize().multiplyScalar(r * (1 + height * Math.sin(Math.PI * t) * (1 + 0.15 * Math.sin(t * 9 + i))));
      pts.push(p);
    }
    const tube = new TubeGeometry(new CatmullRomCurve3(pts), 48, r * (0.006 + rnd() * 0.01), 8, false);
    const seed = new Float32Array(tube.getAttribute('position').count).fill(rnd() * 100);
    tube.setAttribute('seed', new Float32BufferAttribute(seed, 1));
    group.add(new Mesh(tube, mat));
  }
  return { group, u };
}

export async function textures<T extends Record<string, string>>(gfx: Gfx, urls: T, srgb = true): Promise<{ [K in keyof T]: Texture }> {
  const entries = await Promise.all(Object.entries(urls).map(async ([k, url]) => [k, await loadTexture(gfx, url, { srgb })] as const));
  return Object.fromEntries(entries) as { [K in keyof T]: Texture };
}

type WithMaterial = { geometry?: { dispose(): void }; material?: { dispose(): void; uniforms?: Record<string, IUniform> } };

/** After a WebGL context restore: upload every texture the scene's materials use again. */
export function refreshTextures(root: { traverse(fn: (o: unknown) => void): void }): void {
  root.traverse((o) => {
    for (const u of Object.values((o as WithMaterial).material?.uniforms ?? {})) {
      const t = u.value as Texture | null;
      if (t && t.isTexture) t.needsUpdate = true;
    }
  });
}

/** Dispose every geometry, material and texture under `root`. */
export function disposeTree(root: { traverse(fn: (o: unknown) => void): void }): void {
  const seen = new Set<unknown>();
  root.traverse((o) => {
    const w = o as WithMaterial;
    w.geometry?.dispose();
    const m = w.material;
    if (!m || seen.has(m)) return;
    seen.add(m);
    for (const u of Object.values(m.uniforms ?? {})) {
      const t = u.value as Texture | null;
      if (t && t.isTexture && !seen.has(t)) {
        seen.add(t);
        t.dispose();
      }
    }
    m.dispose();
  });
}

export interface StarPoints {
  points: Points;
  u: { uTime: IUniform<number>; uPx: IUniform<number>; uSize: IUniform<number>; uI: IUniform<number> };
  /** Call before drawing: pixel scale from the camera and target height. */
  sync(camera: PerspectiveCamera, height: number): void;
}

/**
 * Stars as 3D points (additive sprites). `place(i, rnd)` returns position and
 * brightness/temperature; default: a thick shell around the origin.
 */
export function starPoints(
  count: number,
  rnd: () => number,
  place?: (i: number, rnd: () => number) => { x: number; y: number; z: number; b?: number; t?: number },
  size = 0.004,
): StarPoints {
  const pos = new Float32Array(count * 3);
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    let x: number, y: number, z: number, b: number, t: number;
    if (place) {
      const s = place(i, rnd);
      ({ x, y, z } = s);
      b = s.b ?? rnd() ** 6;
      t = s.t ?? rnd();
    } else {
      const u = rnd() * 2 - 1;
      const a = rnd() * Math.PI * 2;
      const r = 8 + rnd() * 60;
      const s = Math.sqrt(1 - u * u);
      x = Math.cos(a) * s * r;
      y = u * r;
      z = Math.sin(a) * s * r;
      b = 0.15 + 0.85 * rnd() ** 8;
      t = rnd();
    }
    pos.set([x, y, z], i * 3);
    data.set([b, t, rnd()], i * 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('aData', new Float32BufferAttribute(data, 3));
  const u = { uTime: { value: 0 }, uPx: { value: 500 }, uSize: { value: size }, uI: { value: 1 } };
  const points = new Points(g, raw(pointsVert, pointsFrag, u, { blending: AdditiveBlending, transparent: true, depthWrite: false }));
  points.frustumCulled = false;
  return {
    points,
    u,
    sync(camera, height) {
      u.uPx.value = height / (2 * Math.tan((camera.fov * Math.PI) / 360));
    },
  };
}
