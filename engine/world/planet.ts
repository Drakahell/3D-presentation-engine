// Planets drawn per pixel: a coarse proxy sphere marks the pixels and the
// fragment shader intersects the exact sphere, so the limb stays sharp from a
// dot to a horizon. The world itself is baked once, on the GPU, into two
// equirectangular maps (shaders/planet-bake.frag.glsl):
//   tSurf  rgb = albedo (square-root encoded), a = height
//   tMisc  r = clouds, g = ocean, b = glow (cities, lava), a = ice
// then lit every frame with a single-scattering atmosphere
// (shaderlib/atmosphere.glsl): blue limb, red terminator, haze, the planet's
// shadow in its own air. Optional ring with a radial profile, lit on both
// faces, shadowing the planet and shadowed by it.
//
//   const earth = createPlanet(gfx, { kind: 'terran', radius: 2, clouds: .55, cities: 1, atmosphere: true });
//   world.scene.add(earth.object);
//   update(s) { earth.setSun(sunDir, sunColor); earth.update(s.t); earth.object.rotation.y = s.t * .02; }
//   dispose() { earth.dispose(); }
//
// Everything is in object space in planet radii: scale, spin and tilt are the
// object's transform (keep the scale uniform). The maps are fixed targets; a
// context restore needs `rebake()`.
import {
  BackSide,
  Color,
  CustomBlending,
  DataTexture,
  DoubleSide,
  GLSL3,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RawShaderMaterial,
  RepeatWrapping,
  RGBAFormat,
  RingGeometry,
  SphereGeometry,
  UnsignedByteType,
  Vector2,
  Vector3,
  type Camera,
  type IUniform,
  type Object3D,
  type Texture,
} from 'three';
import type { Gfx, Pass, RenderTarget } from '../gfx/gfx';
import bakeFrag from './shaders/planet-bake.frag.glsl';
import planetFrag from './shaders/planet.frag.glsl';
import planetVert from './shaders/planet.vert.glsl';
import ringFrag from './shaders/ring.frag.glsl';
import ringVert from './shaders/ring.vert.glsl';

export type PlanetKind = 'gas' | 'rock' | 'ocean' | 'ice' | 'lava' | 'terran';
const KIND: Record<PlanetKind, number> = { gas: 0, rock: 1, ocean: 2, ice: 3, lava: 4, terran: 5 };

/** sRGB hex / css colour, or linear [r, g, b]. */
export type PlanetColor = string | number | readonly [number, number, number];

/** Default palettes (sRGB), in the bake shader's order per kind. */
const PALETTES: Record<PlanetKind, string[]> = {
  terran: ['#061a3c', '#1c5a7a', '#3e5a2a', '#9a8458', '#6d6152', '#f2f4f6'],
  ocean: ['#04162e', '#0f4f78', '#3b5a40', '#8f8466', '#5d5a55', '#eef2f6'],
  rock: ['#4a4038', '#7c6b5a', '#a08a70', '#c9b394', '#e0d2bc', '#f0f0f2'],
  ice: ['#5a6e80', '#8ea4b8', '#c2d2de', '#eef3f6', '#9cc4e4', '#ffffff'],
  lava: ['#140c0a', '#2e211c', '#4a3c34', '#000000', '#000000', '#000000'],
  gas: ['#8a5a36', '#c49a6c', '#ecdcc0', '#b66a3a', '#f4ecdc', '#d0603a'],
};

export interface AtmosphereOptions {
  /** Vertical optical depth of Rayleigh scattering per channel (Earth .047 .108 .266; scale for other skies). */
  rayleigh?: readonly [number, number, number];
  /** Haze: vertical optical depth (grey, forward scattering). */
  mie?: number;
  /** Ozone-like absorption per channel (deepens the blue of the limb, Earth ~ .02 .05 .002). */
  ozone?: readonly [number, number, number];
  /** Scale heights in planet radii (exaggerated from Earth's .0013 so the air reads at deck scale). */
  height?: number;
  mieHeight?: number;
  /** Top of the air (planet radii; default 1 + 8 scale heights). */
  top?: number;
  /** Mie forward scattering, default .76. */
  g?: number;
}

export interface RingOptions {
  /** Inner and outer radius (planet radii), default 1.25 and 2.3. */
  inner?: number;
  outer?: number;
  /** Two colours the bands mix between. */
  colors?: readonly [PlanetColor, PlanetColor];
  opacity?: number;
  seed?: number;
}

/**
 * Real maps for a terran or ocean planet, equirectangular (west edge at -180°,
 * north up), e.g. NASA's Blue Marble and Black Marble: they replace the
 * generated albedo, coastlines and city lights; clouds, relief on land, the
 * air and the lighting stay the engine's. Load with loadTexture (day and night
 * `{ srgb: true }`, water linear).
 */
export interface PlanetMaps {
  day: Texture;
  /** 1 = water (oceans, lakes), 0 = land. */
  water: Texture;
  /** City lights (grey). */
  night?: Texture | null;
}

export interface PlanetOptions {
  kind: PlanetKind;
  /** World radius (the object's scale), default 1. */
  radius?: number;
  seed?: number;
  /** Map width in texels (height is half), default 4096 (2048 on the 'low' profile; 512 on a software renderer). */
  resolution?: number;
  /** Up to six colours, see PALETTES for the order per kind. */
  colors?: readonly PlanetColor[];
  /** Sea level on the continent field 0..1 (terran / ocean), default .55 / .8. */
  sea?: number;
  /** Polar caps 0..1. */
  ice?: number;
  /** Cloud cover 0..1 (0: no clouds). */
  clouds?: number;
  /** Cloud drift relative to the ground (radians per second). */
  cloudSpin?: number;
  /** City lights 0..1 (terran). */
  cities?: number;
  /** Gas giant band count, default 14. */
  bands?: number;
  /** Crater density 0..1 (rock), default .7. */
  craters?: number;
  /** Bump strength from the height map, default .02. */
  relief?: number;
  /** City / lava glow colour (linear multiplier on sRGB), default warm sodium for cities, orange for lava. */
  glow?: PlanetColor;
  glowStrength?: number;
  /** Light from nowhere so the night side is not pure black (linear), default .002. */
  ambient?: number;
  atmosphere?: boolean | AtmosphereOptions;
  /** Ray-march steps of the air: surface and limb shell (default 16 / 32). */
  steps?: number;
  shellSteps?: number;
  ring?: RingOptions;
  /** Real maps instead of the generated surface (terran / ocean); or later with `useMaps`. */
  maps?: PlanetMaps | null;
}

export interface Planet {
  /** Add this to the scene; transform it (uniform scale = radius is preset). */
  readonly object: Group;
  readonly surface: Mesh;
  readonly shell: Mesh | null;
  readonly ring: Mesh | null;
  /** The baked maps (rgb albedo² + height; clouds, ocean, glow, ice). */
  readonly maps: { surf: Texture; misc: Texture };
  /** Uniforms shared by the planet's materials (tweak freely). */
  readonly uniforms: Record<string, IUniform>;
  /** Direction towards the sun in world space (any length) and its linear irradiance. */
  setSun(dir: Vector3 | readonly [number, number, number], color?: Color | number): void;
  /**
   * Light from a point instead (a star in the same world): the direction is
   * taken from the planet's position every draw; null goes back to setSun's.
   */
  sunAt(point: Vector3 | null, color?: Color | number): void;
  /** 0 hidden .. 1 shown: dims to black, the air fades with it. */
  fade: number;
  /** Animation time (cloud drift). */
  update(time: number): void;
  /** Bake the maps again (after a context restore, or new options in `uniforms`). */
  rebake(): void;
  /** Use real maps (see PlanetOptions.maps) from now on, or null for the generated world; bakes again. */
  useMaps(maps: PlanetMaps | null): void;
  dispose(): void;
}

function toLinear(c: PlanetColor): Color {
  if (Array.isArray(c)) return new Color(c[0], c[1], c[2]);
  return new Color(c as string | number).convertSRGBToLinear();
}

const proxies = new Map<number, SphereGeometry>();
function proxy(detail: number): SphereGeometry {
  let g = proxies.get(detail);
  if (!g) proxies.set(detail, (g = new SphereGeometry(1, detail * 2, detail)));
  return g;
}

/** Radial ring profile: rgb = linear albedo, a = opacity; 2048 texels inner → outer. */
function ringTexture(o: RingOptions): DataTexture {
  const N = 2048;
  const data = new Uint8Array(N * 4);
  const ca = toLinear(o.colors?.[0] ?? '#cbb594');
  const cb = toLinear(o.colors?.[1] ?? '#8a7560');
  let s = (o.seed ?? 3) * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  // a few broad bands, many fine ones, two clear gaps (one wide like a division)
  const broad = Array.from({ length: 7 }, () => [rnd(), 0.05 + rnd() * 0.12, rnd() * 0.6 + 0.4]);
  const fine = Array.from({ length: 60 }, () => [rnd(), 0.002 + rnd() * 0.01, rnd()]);
  const gapA = 0.55 + rnd() * 0.1, gapB = 0.86 + rnd() * 0.06;
  for (let i = 0; i < N; i++) {
    const u = i / (N - 1);
    let a = 0.35;
    for (const [c, w, k] of broad) a += Math.exp(-(((u - c!) / w!) ** 2)) * k! * 0.5;
    for (const [c, w, k] of fine) a += Math.exp(-(((u - c!) / w!) ** 2)) * (k! - 0.5) * 0.5;
    a *= 1 - Math.exp(-(((u - gapA) / 0.022) ** 2)) * 0.93;
    a *= 1 - Math.exp(-(((u - gapB) / 0.006) ** 2)) * 0.8;
    a *= Math.min(1, u / 0.06) * Math.min(1, (1 - u) / 0.03); // soft inner and outer edges
    a *= 0.4 + 0.6 * Math.min(1, u * 1.6); // the inner (crepe) ring is faint
    a = Math.max(0, Math.min(1, a));
    const m = Math.max(0, Math.min(1, 0.5 + 0.5 * Math.sin(u * 37 + 1.3) * Math.sin(u * 11)));
    const c = ca.clone().lerp(cb, m);
    data[i * 4] = Math.round(Math.min(1, c.r) * 255);
    data[i * 4 + 1] = Math.round(Math.min(1, c.g) * 255);
    data[i * 4 + 2] = Math.round(Math.min(1, c.b) * 255);
    data[i * 4 + 3] = Math.round(a * 255);
  }
  const t = new DataTexture(data, N, 1, RGBAFormat, UnsignedByteType);
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Premultiplied "over": colour + background * (1 - alpha). */
function premultipliedOver(m: RawShaderMaterial): void {
  m.blending = CustomBlending;
  m.blendSrc = m.blendSrcAlpha = OneFactor;
  m.blendDst = m.blendDstAlpha = OneMinusSrcAlphaFactor;
}

let soft: boolean | null = null;
/** SwiftShader, llvmpipe and the like (headless tests). */
function softwareGl(gl: WebGL2RenderingContext): boolean {
  if (soft === null) {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    soft = /swiftshader|llvmpipe|softpipe|software/i.test(name);
  }
  return soft;
}

const inv = new Matrix4();
const tmp = new Vector3();

export function createPlanet(gfx: Gfx, o: PlanetOptions): Planet {
  const kind = KIND[o.kind];
  const low = gfx.profile?.name === 'low';
  // a software rasterizer (tests, no GPU) bakes small maps: the full set would take minutes
  const W = softwareGl(gfx.gl) ? 512 : (o.resolution ?? (low ? 2048 : 4096));
  const H = W / 2;
  const palette = PALETTES[o.kind].map((c, i) => toLinear(o.colors?.[i] ?? c));

  // ---- bake
  const mk = (type: 'half' | 'u8', label: string): RenderTarget => {
    const t = gfx.target({ width: W, height: H, type, mips: true, filter: 'linear', label });
    t.texture.wrapS = RepeatWrapping;
    t.texture.anisotropy = 8;
    return t;
  };
  const surfT = mk('half', 'planet surface');
  const miscT = mk('u8', 'planet misc');
  const bakeU = {
    uSeed: o.seed ?? 1,
    uSea: o.sea ?? (o.kind === 'ocean' ? 0.8 : 0.55),
    uIce: o.ice ?? (o.kind === 'terran' ? 0.5 : 0),
    uCover: o.clouds ?? 0,
    uCities: o.cities ?? 0,
    uBands: o.bands ?? 14,
    uCraters: o.craters ?? 0.7,
    uC0: palette[0],
    uC1: palette[1],
    uC2: palette[2],
    uC3: palette[3],
    uC4: palette[4],
    uC5: palette[5],
  };
  // one program per stage and kind (only the generator in use gets compiled)
  let maps: PlanetMaps | null = o.maps ?? null;
  let bakeSurf!: Pass;
  let bakeMisc!: Pass;
  const passes = () => {
    const mu = { tDay: maps?.day ?? null, tWater: maps?.water ?? null, tNight: maps?.night ?? null };
    const d = (stage: number) => ({ STAGE: stage, KIND: kind, ...(maps ? { MAPS: 1 } : {}) });
    bakeSurf = gfx.pass(bakeFrag, { ...bakeU, ...mu, tSurf: null }, { label: 'planet bake', defines: d(0) });
    bakeMisc = gfx.pass(bakeFrag, { ...bakeU, ...mu, tSurf: surfT.texture }, { label: 'planet bake', defines: d(1) });
  };
  passes();
  // in strips: one huge noise draw can trip the driver's watchdog on small GPUs
  const strip = (pass: Pass, target: RenderTarget) => {
    const rows = Math.max(64, Math.floor(H / 16));
    target.scissorTest = true;
    for (let y = 0; y < H; y += rows) {
      target.scissor.set(0, y, W, Math.min(rows, H - y));
      pass.render(target);
      gfx.gl.flush();
    }
    target.scissorTest = false;
    target.scissor.set(0, 0, W, H);
  };
  const rebake = () => {
    strip(bakeSurf, surfT);
    strip(bakeMisc, miscT);
  };
  rebake();

  // ---- air
  const air = o.atmosphere === true ? {} : o.atmosphere || null;
  const hR = air?.height ?? 0.007;
  const glowDay = o.kind === 'lava' ? 1 : 0;
  const glowCol = toLinear(o.glow ?? (o.kind === 'lava' ? '#ff5a1a' : '#ffb56a')).multiplyScalar(o.glowStrength ?? (o.kind === 'lava' ? 3 : 1.2));
  const ringO = o.ring ?? null;
  const ringTex = ringO ? ringTexture(ringO) : null;

  const shared: Record<string, IUniform> = {
    uCamObj: { value: new Vector3() },
    uSunObj: { value: new Vector3(1, 0, 0) },
    uSunColor: { value: new Color(1, 1, 1) },
    uTime: { value: 0 },
    uAtmo: { value: air ? 1 : 0 },
    uTauR: { value: new Vector3(...(air?.rayleigh ?? [0.047, 0.108, 0.266])) },
    uTauM: { value: air?.mie ?? 0.012 },
    uTauO: { value: new Vector3(...(air?.ozone ?? [0.012, 0.03, 0.001])) },
    uHR: { value: hR },
    uHM: { value: air?.mieHeight ?? hR * 0.45 },
    uG: { value: air?.g ?? 0.76 },
    uTop: { value: air?.top ?? 1 + hR * 8 },
    uRing: { value: new Vector3(ringO?.inner ?? 1.25, ringO ? (ringO.outer ?? 2.3) : 0, ringO?.opacity ?? 1) },
    tRing: { value: ringTex },
    uAmbient: { value: o.ambient ?? 0.002 },
    uFade: { value: 1 },
  };
  const surfU: Record<string, IUniform> = {
    ...shared,
    uSteps: { value: o.steps ?? 16 },
    uProxy: { value: 1.02 },
    tSurf: { value: surfT.texture },
    tMisc: { value: miscT.texture },
    uTexel: { value: new Vector2(1 / W, 1 / H) },
    uRelief: { value: o.relief ?? 0.02 },
    uCloudSpin: { value: o.cloudSpin ?? 0.004 },
    uGlow: { value: glowCol },
    uGlowDay: { value: glowDay },
    uSea: { value: o.kind === 'terran' || o.kind === 'ocean' ? 1 : 0 },
  };
  const surface = new Mesh(
    proxy(48),
    new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: planetVert, fragmentShader: planetFrag, uniforms: surfU, side: BackSide, name: 'planet' }),
  );
  surface.renderOrder = 0;

  let shell: Mesh | null = null;
  if (air) {
    const shellU: Record<string, IUniform> = { ...shared, uSteps: { value: o.shellSteps ?? 32 }, uProxy: { value: (shared.uTop!.value as number) * 1.02 } };
    shell = new Mesh(
      proxy(48),
      new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: planetVert,
        fragmentShader: planetFrag,
        uniforms: shellU,
        defines: { SHELL: '' },
        side: BackSide,
        transparent: true,
        depthWrite: false,
        premultipliedAlpha: true,
        name: 'planet air',
      }),
    );
    const m = shell.material as RawShaderMaterial;
    premultipliedOver(m);
    shell.renderOrder = 1;
  }

  let ring: Mesh | null = null;
  if (ringO) {
    const geo = new RingGeometry(ringO.inner ?? 1.25, ringO.outer ?? 2.3, 256, 1);
    geo.rotateX(-Math.PI / 2);
    const m = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: ringVert,
      fragmentShader: ringFrag,
      uniforms: shared,
      side: DoubleSide,
      transparent: true,
      depthWrite: false,
      name: 'planet ring',
    });
    premultipliedOver(m);
    ring = new Mesh(geo, m);
    ring.renderOrder = 2;
  }

  const object = new Group();
  object.scale.setScalar(o.radius ?? 1);
  object.add(surface);
  if (shell) object.add(shell);
  if (ring) object.add(ring);

  // camera and sun into object space, just before the draw
  const sunWorld = new Vector3(1, 0, 0);
  let sunPoint: Vector3 | null = null;
  const toObject = (_r: unknown, _s: unknown, camera: Camera) => {
    if (sunPoint) sunWorld.copy(sunPoint).sub(tmp.setFromMatrixPosition(object.matrixWorld)).normalize();
    inv.copy(object.matrixWorld).invert();
    (shared.uCamObj!.value as Vector3).setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv);
    tmp.copy(sunWorld).transformDirection(inv);
    (shared.uSunObj!.value as Vector3).copy(tmp);
  };
  for (const m of [surface, shell, ring]) if (m) m.onBeforeRender = toObject as Object3D['onBeforeRender'];

  return {
    object,
    surface,
    shell,
    ring,
    maps: { surf: surfT.texture, misc: miscT.texture },
    uniforms: shared,
    setSun(dir, color) {
      if (dir instanceof Vector3) sunWorld.copy(dir).normalize();
      else sunWorld.set(dir[0], dir[1], dir[2]).normalize();
      if (color !== undefined) {
        if (typeof color === 'number') (shared.uSunColor!.value as Color).setScalar(color);
        else (shared.uSunColor!.value as Color).copy(color);
      }
    },
    sunAt(point, color) {
      sunPoint = point;
      if (color !== undefined) {
        if (typeof color === 'number') (shared.uSunColor!.value as Color).setScalar(color);
        else (shared.uSunColor!.value as Color).copy(color);
      }
    },
    get fade() {
      return shared.uFade!.value as number;
    },
    set fade(v: number) {
      shared.uFade!.value = v;
    },
    update(time) {
      shared.uTime!.value = time;
    },
    rebake,
    useMaps(m) {
      maps = m;
      bakeSurf.dispose();
      bakeMisc.dispose();
      passes();
      rebake();
    },
    dispose() {
      bakeSurf.dispose();
      bakeMisc.dispose();
      gfx.free(surfT);
      gfx.free(miscT);
      (surface.material as RawShaderMaterial).dispose();
      (shell?.material as RawShaderMaterial | undefined)?.dispose();
      if (ring) {
        ring.geometry.dispose();
        (ring.material as RawShaderMaterial).dispose();
      }
      ringTex?.dispose();
      object.removeFromParent();
    },
  };
}
