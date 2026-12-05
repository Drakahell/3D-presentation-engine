// Stars, planets and orbits for the worlds deck. Planets are the engine's
// (engine/world/planet.ts); stars and orbits are the deck's own shaders.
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
import { createPlanet, type AtmosphereOptions, type Gfx, type Planet, type PlanetColor, type PlanetKind as EnginePlanetKind, type PlanetMaps, type RingOptions } from '@engine';
import vert from './body.vert.glsl';
import glowFrag from './glow.frag.glsl';
import glowVert from './glow.vert.glsl';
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

export interface PlanetBody {
  /** The planet's object (move, spin, hide it). */
  mesh: Group;
  /** Its proxy sphere (handoffs: unit sphere scaled by the object). */
  surface: Mesh;
  planet: Planet;
  /** Set these as before: the star's world position, its light, time, fade. */
  u: {
    uSunPos: U<Vector3>;
    uSunColor: U<Color>;
    uTime: U<number>;
    uFade: U<number>;
  };
  dispose(): void;
}

/** sRGB hex mix, linear. */
const mixHex = (a: string, b: string, t: number) => lin(a).lerp(lin(b), t);

/**
 * A planet on the engine's renderer (engine/world/planet.ts): baked maps, per
 * pixel sphere, real air. The deck's kinds and three-colour palettes map onto
 * the engine's: 'ocean' worlds here have land too (terran with a high sea).
 * `res`: map width (hero planets 2048–4096, small ones 1024).
 */
export function planetBody(
  gfx: Gfx,
  o: {
    kind: PlanetKind;
    colors: [string, string, string];
    seed?: number;
    atmo?: string;
    atmoAmount?: number;
    clouds?: number;
    radius?: number;
    ambient?: number;
    res?: number;
    sea?: number;
    ice?: number;
    cities?: number;
    relief?: number;
    bands?: number;
    craters?: number;
    maps?: PlanetMaps | null;
    ring?: RingOptions;
    /** Engine palette (six, see engine/world/planet.ts) instead of the mapped one. */
    palette?: PlanetColor[];
    atmosphere?: AtmosphereOptions | false;
  },
): PlanetBody {
  const [a, b, c] = o.colors;
  const kind: EnginePlanetKind = o.kind === 'ocean' ? 'terran' : o.kind;
  const pal: PlanetColor[] =
    o.palette ??
    (o.kind === 'gas'
      ? [a, b, c, mixHex(a, b, 0.5).toArray() as [number, number, number], mixHex(b, c, 0.8).toArray() as [number, number, number], b]
      : o.kind === 'rock'
        ? [a, mixHex(a, b, 0.5).toArray() as [number, number, number], b, c, c, '#eeeef0']
        : o.kind === 'ocean'
          ? [a, mixHex(a, '#2a7aa0', 0.45).toArray() as [number, number, number], b, mixHex(b, c, 0.5).toArray() as [number, number, number], mixHex(b, '#5a5550', 0.5).toArray() as [number, number, number], c]
          : o.kind === 'lava'
            ? [a, b, c, '#000000', '#000000', '#000000']
            : [a, mixHex(a, b, 0.5).toArray() as [number, number, number], b, c, '#9cc4e4', '#ffffff']);
  // the old tint of the air becomes its Rayleigh colour (a blue tint gives about Earth's sky)
  let atmosphere: AtmosphereOptions | false = false;
  if (o.atmosphere !== undefined) atmosphere = o.atmosphere;
  else if (o.atmo && (o.atmoAmount ?? 1) > 0) {
    const t = lin(o.atmo);
    const m = Math.max(t.r, t.g, t.b) || 1;
    const k = 0.27 * (o.atmoAmount ?? 1);
    atmosphere = { rayleigh: [(t.r / m) * k, (t.g / m) * k, (t.b / m) * k], mie: 0.012 * (o.atmoAmount ?? 1) };
  }
  const planet = createPlanet(gfx, {
    kind,
    radius: o.radius ?? 1,
    seed: o.seed ?? 1,
    resolution: o.res ?? 1024,
    colors: pal,
    sea: o.sea ?? (o.kind === 'ocean' ? 0.62 : undefined),
    ice: o.ice ?? (o.kind === 'ocean' ? 0.35 : undefined),
    clouds: o.clouds ?? 0,
    cities: o.cities ?? 0,
    relief: o.relief,
    bands: o.bands,
    craters: o.craters,
    ambient: o.ambient ?? 0.002,
    atmosphere,
    ring: o.ring,
    maps: o.maps ?? null,
  });
  const sunPos = new Vector3();
  const sunCol = new Color(3, 3, 3);
  planet.sunAt(sunPos);
  const surface = planet.surface;
  const before = surface.onBeforeRender;
  // the deck's light units: irradiance without the 1/π of the engine's diffuse
  surface.onBeforeRender = function (this: Mesh, ...args: Parameters<Mesh['onBeforeRender']>) {
    (planet.uniforms.uSunColor!.value as Color).copy(sunCol).multiplyScalar(Math.PI);
    before.apply(this, args);
  };
  return {
    mesh: planet.object,
    surface,
    planet,
    u: {
      uSunPos: { value: sunPos },
      uSunColor: { value: sunCol },
      uTime: planet.uniforms.uTime as U<number>,
      uFade: planet.uniforms.uFade as U<number>,
    },
    dispose: () => planet.dispose(),
  };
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
