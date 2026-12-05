// Stars, planets and orbits for the worlds deck: procedural shaders only.
import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  GLSL3,
  Group,
  LineBasicMaterial,
  LineLoop,
  Mesh,
  PlaneGeometry,
  RawShaderMaterial,
  SphereGeometry,
  Vector3,
  type IUniform,
  type Object3D,
} from 'three';
import vert from './body.vert.glsl';
import glowFrag from './glow.frag.glsl';
import glowVert from './glow.vert.glsl';
import planetFrag from './planet.frag.glsl';
import { blackbody } from './sky';
import starFrag from './star.frag.glsl';

type U<T> = IUniform<T>;

/** Linear colour from a hex string, times k. */
export const lin = (hex: string, k = 1) => new Color(hex).convertSRGBToLinear().multiplyScalar(k);

const spheres = new Map<number, SphereGeometry>();
/** Shared unit spheres per detail (never disposed by bodies; small and few). */
export function sphereGeo(detail: number): SphereGeometry {
  let g = spheres.get(detail);
  if (!g) spheres.set(detail, (g = new SphereGeometry(1, detail * 2, detail)));
  return g;
}

export interface StarBody {
  group: Group;
  disc: Mesh;
  glow: Mesh;
  u: { uColor: U<Color>; uBright: U<number>; uTime: U<number>; uCells: U<number>; uSpots: U<number>; uDetail: U<number> };
  g: { uColor: U<Color>; uAmount: U<number>; uReach: U<number>; uSpikes: U<number>; uTime: U<number>; uAngle: U<number>; uSize: U<number>; uRadius: U<number> };
  /** Radius (world units). */
  setRadius(r: number): void;
  update(t: number, detail: number): void;
  dispose(): void;
}

export function starBody(o: { kelvin?: number; radius?: number; bright?: number; cells?: number; spots?: number; glow?: number; reach?: number; spikes?: number; detail?: number } = {}): StarBody {
  const col = blackbody(o.kelvin ?? 5800);
  const u = {
    uColor: { value: col },
    uBright: { value: o.bright ?? 6 },
    uTime: { value: 0 },
    uCells: { value: o.cells ?? 26 },
    uSpots: { value: o.spots ?? 0.6 },
    uDetail: { value: 1 },
  };
  const disc = new Mesh(sphereGeo(o.detail ?? 64), new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: starFrag, uniforms: u }));
  const g = {
    uColor: { value: col.clone().multiplyScalar(o.bright ?? 6) },
    uAmount: { value: o.glow ?? 1 },
    uReach: { value: o.reach ?? 1.2 },
    uSpikes: { value: o.spikes ?? 0 },
    uTime: { value: 0 },
    uAngle: { value: 0.4 },
    uSize: { value: 8 },
    uRadius: { value: 1 },
  };
  const glow = new Mesh(
    new PlaneGeometry(2, 2),
    new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: glowVert, fragmentShader: glowFrag, uniforms: g, blending: AdditiveBlending, transparent: true, depthWrite: false }),
  );
  glow.frustumCulled = false;
  glow.renderOrder = 5;
  const group = new Group();
  group.add(disc, glow);
  const api: StarBody = {
    group,
    disc,
    glow,
    u,
    g,
    setRadius(r) {
      disc.scale.setScalar(r);
      g.uRadius.value = r;
    },
    update(t, detail) {
      u.uTime.value = t;
      g.uTime.value = t;
      u.uDetail.value = detail;
    },
    dispose() {
      (disc.material as RawShaderMaterial).dispose();
      glow.geometry.dispose();
      (glow.material as RawShaderMaterial).dispose();
    },
  };
  api.setRadius(o.radius ?? 1);
  return api;
}

export type PlanetKind = 'gas' | 'rock' | 'ocean' | 'ice' | 'lava';
const KIND: Record<PlanetKind, number> = { gas: 0, rock: 1, ocean: 2, ice: 3, lava: 4 };

export interface PlanetBody {
  mesh: Mesh;
  u: {
    uSunPos: U<Vector3>;
    uSunColor: U<Color>;
    uTime: U<number>;
    uFade: U<number>;
    uAtmoAmount: U<number>;
    uAmbient: U<number>;
    uClouds: U<number>;
    uA: U<Color>;
    uB: U<Color>;
    uC: U<Color>;
  };
  dispose(): void;
}

export function planetBody(o: {
  kind: PlanetKind;
  colors: [string, string, string];
  seed?: number;
  atmo?: string;
  atmoAmount?: number;
  clouds?: number;
  radius?: number;
  detail?: number;
  ambient?: number;
}): PlanetBody {
  const u = {
    uSunPos: { value: new Vector3() },
    uSunColor: { value: new Color(3, 3, 3) },
    uKind: { value: KIND[o.kind] },
    uA: { value: lin(o.colors[0]) },
    uB: { value: lin(o.colors[1]) },
    uC: { value: lin(o.colors[2]) },
    uSeed: { value: o.seed ?? 1 },
    uAtmo: { value: lin(o.atmo ?? '#8fb6ff') },
    uAtmoAmount: { value: o.atmoAmount ?? (o.atmo ? 1 : 0) },
    uClouds: { value: o.clouds ?? 0 },
    uTime: { value: 0 },
    uAmbient: { value: o.ambient ?? 0.004 },
    uFade: { value: 1 },
  };
  const mesh = new Mesh(sphereGeo(o.detail ?? 64), new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: planetFrag, uniforms: u }));
  mesh.scale.setScalar(o.radius ?? 1);
  return { mesh, u, dispose: () => (mesh.material as RawShaderMaterial).dispose() };
}

/** A circular orbit line in the XZ plane (tilt it with the returned object's rotation). */
export function orbitLine(radius: number, color: Color, opacity = 1, segments = 256): LineLoop {
  const pts: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pts, 3));
  const m = new LineBasicMaterial({ color: color.clone().multiplyScalar(opacity), transparent: true, blending: AdditiveBlending, depthWrite: false });
  const l = new LineLoop(g, m);
  l.frustumCulled = false;
  return l;
}

/** Dispose geometries (except shared spheres) and materials under a tree. */
export function disposeTree(root: Object3D): void {
  const shared = new Set<BufferGeometry>(spheres.values());
  root.traverse((ob) => {
    const m = ob as Mesh;
    if (m.geometry && !shared.has(m.geometry as SphereGeometry)) m.geometry.dispose();
    const mat = m.material as { dispose?: () => void } | { dispose?: () => void }[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose?.());
    else mat?.dispose?.();
  });
}
