// The lights of a world: directional lights (the first may cast the world's
// shadow, shadows.ts), point and sphere lights, a flat ambient, an image-based
// environment and fog — values in uniforms shared by every material of the
// world (materials.ts, or a hand-written one that includes shaderlib "lights").
//
//   const { lights } = world;
//   lights.preset('studio');                      // key, fill, rim + a softbox environment
//   lights.point({ position: [0, 3, 0], color: 0xffaa66, intensity: 40, range: 20 });
//   lights.directional[0].direction.set(1, 2, 0.5);   // change any time; read at draw
//
// Units follow three's physical lights: directional intensity is irradiance
// (≈ π lights a white Lambert surface to its albedo), point intensity is
// candela with inverse-square falloff. Colours given as numbers or strings are
// sRGB and converted to linear; arrays and Color objects are taken as linear.
//
// The environment is prefiltered for roughness (three's PMREMGenerator) from a
// procedural sky (`sky()`, presets) or an equirectangular image
// (`environment()`), on the first draw or the warm-up after it changes, and
// again after a WebGL context restore.
import {
  BackSide,
  Color,
  GLSL3,
  Mesh,
  PMREMGenerator,
  RawShaderMaterial,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  type IUniform,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';

type V3 = readonly [number, number, number];
export type LightColor = Color | number | string | V3;

export const MAX_DIRECTIONAL = 4;
export const MAX_POINTS = 8;
const ENV_SIZE = 256;
const ENV_LOD_MIN = 3; // PMREMGenerator: the smallest level is 8 x 8

/** Linear colour from a LightColor (numbers and strings are sRGB). */
export function toColor(c: LightColor, out = new Color()): Color {
  if (c instanceof Color) return out.copy(c);
  if (Array.isArray(c)) return out.setRGB(c[0], c[1], c[2]);
  return out.set(c as number | string).convertSRGBToLinear();
}

export interface DirectionalLight {
  /** Towards the light (normalised when drawn). */
  readonly direction: Vector3;
  readonly color: Color;
  intensity: number;
}

export interface PointLight {
  /** World units. */
  readonly position: Vector3;
  readonly color: Color;
  /** Candela. */
  intensity: number;
  /** Distance where the light fades to zero (0: inverse square only). */
  range: number;
  /** Radius of a sphere light (0: a point): wider, softer highlights. */
  radius: number;
}

export interface SkyOptions {
  /** Colours (linear unless given as sRGB numbers/strings) straight up, at the horizon and below it. */
  zenith?: LightColor;
  horizon?: LightColor;
  ground?: LightColor;
  /** Brightness multiplier of the whole sky (default 1). */
  intensity?: number;
  /** A glow around the sun (no disc: the directional light makes the highlight). */
  sun?: { direction: V3; color?: LightColor; intensity?: number; size?: number };
  /** Soft rectangular-ish lamps in the sky (studio softboxes): direction, angular radius (radians), colour x intensity. */
  boxes?: readonly { direction: V3; size: number; color?: LightColor; intensity?: number }[];
}

export type LightPreset = 'studio' | 'space' | 'sunset' | 'fog';

export interface PresetOptions {
  /** Multiplies every light and the environment (default 1). */
  intensity?: number;
  /** Turns the preset about Y (radians): lights and environment. */
  rotation?: number;
  /** Fog density per world unit ('sunset' and 'fog' have one; 0 turns it off). */
  fog?: number;
}

export interface Lights {
  /** At most 4 are drawn (more: a warning, once); [0] is the one world.shadows() follows. */
  readonly directional: DirectionalLight[];
  /** At most 8 are drawn (more: a warning, once). */
  readonly points: PointLight[];
  /** Flat ambient radiance (linear), on top of the environment. */
  readonly ambient: Color;
  readonly fog: { readonly color: Color; density: number };
  /** Environment strength and rotation about Y (radians). */
  readonly env: { intensity: number; rotation: number };
  /** Add a directional light (`direction`: towards it). */
  sun(o: { direction: V3; color?: LightColor; intensity?: number }): DirectionalLight;
  point(o: { position: V3; color?: LightColor; intensity?: number; range?: number; radius?: number }): PointLight;
  /** Remove every light, the ambient, the fog and the environment. */
  clear(): void;
  /** Procedural sky as the environment (null: none). */
  sky(o: SkyOptions | null): void;
  /**
   * An equirectangular image as the environment (null: none). Keeps a reference; the caller owns the texture.
   * A texture still loading is built once it has an image; a texture updated later (needsUpdate) is built again.
   */
  environment(texture: Texture | null): void;
  /** Replace everything with a preset (§4.9): studio three-point, a hard sun in space, sunset, overcast fog. */
  preset(name: LightPreset, o?: PresetOptions): void;
  /** The uniforms materials share (values written at every draw). */
  readonly uniforms: Readonly<Record<string, IUniform>>;
  /** Write the uniforms for a draw (positions minus `origin`), building the environment if it changed. */
  update(renderer: WebGLRenderer, origin: Vector3): void;
  /** The environment needs building again (context restored). */
  restore(): void;
  dispose(): void;
}

const SKY_VERT = `precision highp float;
in vec3 position;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
out vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.);
}`;

const SKY_FRAG = `precision highp float;
in vec3 vDir;
uniform vec3 uZenith, uHorizon, uGround;
uniform vec3 uSunDir, uSunColor;
uniform float uSunSize;
uniform int uBoxCount;
uniform vec3 uBoxDir[4];
uniform vec3 uBoxColor[4];
uniform float uBoxSize[4];
out vec4 o;
void main() {
  vec3 d = normalize(vDir);
  float y = d.y;
  vec3 up = mix(uHorizon, uZenith, pow(clamp(y, 0., 1.), .45));
  vec3 down = mix(uHorizon, uGround, pow(clamp(-y, 0., 1.), .3));
  vec3 c = mix(down, up, smoothstep(-.02, .02, y));
  float a = acos(clamp(dot(d, uSunDir), -1., 1.));
  c += uSunColor * (exp(-a / max(uSunSize, 1e-3)) * .5 + exp(-a * 2.) * .08);
  for (int i = 0; i < 4; i++) {
    if (i >= uBoxCount) break;
    float b = acos(clamp(dot(d, uBoxDir[i]), -1., 1.));
    c += uBoxColor[i] * (1. - smoothstep(uBoxSize[i] * .8, uBoxSize[i], b));
  }
  o = vec4(c, 1.);
}`;

const rotY = (v: V3, a: number): V3 => {
  const c = Math.cos(a), s = Math.sin(a);
  return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]];
};

export function createLights(): Lights {
  const dirDir = Array.from({ length: MAX_DIRECTIONAL }, () => new Vector3());
  const dirColor = Array.from({ length: MAX_DIRECTIONAL }, () => new Vector3());
  const pointPos = Array.from({ length: MAX_POINTS }, () => new Vector3());
  const pointColor = Array.from({ length: MAX_POINTS }, () => new Vector3());
  const pointSize = Array.from({ length: MAX_POINTS }, () => new Vector2());
  const uniforms: Record<string, IUniform> = {
    uDirCount: { value: 0 },
    uDirDir: { value: dirDir },
    uDirColor: { value: dirColor },
    uPointCount: { value: 0 },
    uPointPos: { value: pointPos },
    uPointColor: { value: pointColor },
    uPointSize: { value: pointSize },
    uAmbient: { value: new Vector3() },
    uFogColor: { value: new Vector3() },
    uFogDensity: { value: 0 },
    tEnv: { value: null },
    uEnvIntensity: { value: 0 },
    uEnvMaxLod: { value: 0 },
    uEnvRotation: { value: 0 },
  };

  // ---- environment ----
  type Source = { kind: 'sky'; o: SkyOptions } | { kind: 'image'; texture: Texture } | null;
  let source: Source = null;
  let envDirty = false;
  let envTarget: WebGLRenderTarget | null = null;
  let pmrem: PMREMGenerator | null = null;
  let skyScene: Scene | null = null;
  let skyMat: RawShaderMaterial | null = null;
  let builtVersion = -1;
  let warnedWait = false;
  const warnedCap = { directional: false, points: false };

  /** An image environment whose pixels are not there yet (still loading): built on a later draw. */
  const waiting = () => {
    if (source?.kind !== 'image') return false;
    const img = source.texture.image as { width?: number } | null | undefined;
    return !img || !((img.width ?? 0) > 0);
  };

  const buildEnv = (renderer: WebGLRenderer) => {
    if (waiting()) {
      if (!warnedWait) {
        warnedWait = true;
        console.warn('[world] lights.environment(): the texture has no image yet; the environment is built once it has loaded');
      }
      return; // stays dirty: tried again at the next draw
    }
    envDirty = false;
    envTarget?.dispose();
    envTarget = null;
    uniforms.tEnv!.value = null;
    if (!source) return;
    pmrem ??= new PMREMGenerator(renderer);
    if (source.kind === 'image') {
      builtVersion = source.texture.version;
      envTarget = pmrem.fromEquirectangular(source.texture);
    } else {
      const o = source.o;
      if (!skyMat) {
        skyMat = new RawShaderMaterial({
          glslVersion: GLSL3,
          vertexShader: SKY_VERT,
          fragmentShader: SKY_FRAG,
          side: BackSide,
          depthWrite: false,
          uniforms: {
            uZenith: { value: new Color() },
            uHorizon: { value: new Color() },
            uGround: { value: new Color() },
            uSunDir: { value: new Vector3(0, 1, 0) },
            uSunColor: { value: new Color() },
            uSunSize: { value: 0.05 },
            uBoxCount: { value: 0 },
            uBoxDir: { value: Array.from({ length: 4 }, () => new Vector3()) },
            uBoxColor: { value: Array.from({ length: 4 }, () => new Color()) },
            uBoxSize: { value: [0, 0, 0, 0] },
          },
        });
        skyScene = new Scene();
        skyScene.add(new Mesh(new SphereGeometry(10, 48, 24), skyMat));
      }
      const u = skyMat.uniforms;
      const k = o.intensity ?? 1;
      toColor(o.zenith ?? [0.2, 0.25, 0.35], u.uZenith!.value).multiplyScalar(k);
      toColor(o.horizon ?? [0.4, 0.42, 0.45], u.uHorizon!.value).multiplyScalar(k);
      toColor(o.ground ?? [0.08, 0.08, 0.08], u.uGround!.value).multiplyScalar(k);
      if (o.sun) {
        (u.uSunDir!.value as Vector3).set(...o.sun.direction).normalize();
        toColor(o.sun.color ?? [1, 1, 1], u.uSunColor!.value).multiplyScalar((o.sun.intensity ?? 1) * k);
        u.uSunSize!.value = o.sun.size ?? 0.05;
      } else (u.uSunColor!.value as Color).setRGB(0, 0, 0);
      const boxes = (o.boxes ?? []).slice(0, 4);
      u.uBoxCount!.value = boxes.length;
      boxes.forEach((b, i) => {
        (u.uBoxDir!.value as Vector3[])[i]!.set(...b.direction).normalize();
        toColor(b.color ?? [1, 1, 1], (u.uBoxColor!.value as Color[])[i]!).multiplyScalar((b.intensity ?? 1) * k);
        (u.uBoxSize!.value as number[])[i] = b.size;
      });
      envTarget = pmrem.fromScene(skyScene!, 0, 0.1, 100, { size: ENV_SIZE });
    }
    uniforms.tEnv!.value = envTarget.texture;
    uniforms.uEnvMaxLod!.value = Math.log2(envTarget.width) - ENV_LOD_MIN;
  };

  const lights: Lights = {
    directional: [],
    points: [],
    ambient: new Color(0, 0, 0),
    fog: { color: new Color(0, 0, 0), density: 0 },
    env: { intensity: 1, rotation: 0 },
    uniforms,
    sun(o) {
      const l: DirectionalLight = {
        direction: new Vector3(...o.direction),
        color: toColor(o.color ?? [1, 1, 1]),
        intensity: o.intensity ?? 3,
      };
      lights.directional.push(l);
      return l;
    },
    point(o) {
      const l: PointLight = {
        position: new Vector3(...o.position),
        color: toColor(o.color ?? [1, 1, 1]),
        intensity: o.intensity ?? 10,
        range: o.range ?? 0,
        radius: o.radius ?? 0,
      };
      lights.points.push(l);
      return l;
    },
    clear() {
      lights.directional.length = 0;
      lights.points.length = 0;
      lights.ambient.setRGB(0, 0, 0);
      lights.fog.color.setRGB(0, 0, 0);
      lights.fog.density = 0;
      lights.env.intensity = 1;
      lights.env.rotation = 0;
      lights.sky(null);
    },
    sky(o) {
      source = o ? { kind: 'sky', o } : null;
      envDirty = true;
    },
    environment(texture) {
      source = texture ? { kind: 'image', texture } : null;
      envDirty = true;
    },
    preset(name, po = {}) {
      const k = po.intensity ?? 1;
      const r = po.rotation ?? 0;
      const sun = (d: V3, c: LightColor, i: number) => lights.sun({ direction: rotY(d, r), color: c, intensity: i * k });
      lights.clear();
      lights.env.rotation = 0; // the sky itself is built rotated
      switch (name) {
        case 'studio':
          sun([0.55, 0.75, 0.6], [1, 0.96, 0.9], 2.6); // key
          sun([-0.8, 0.3, 0.45], [0.8, 0.88, 1], 0.7); // fill
          sun([-0.25, 0.45, -1], [1, 1, 1], 1.4); // rim
          lights.sky({
            zenith: [0.32, 0.32, 0.33],
            horizon: [0.2, 0.2, 0.21],
            ground: [0.05, 0.05, 0.05],
            intensity: k,
            boxes: [
              { direction: rotY([0.6, 0.6, 0.55], r), size: 0.35, intensity: 5 },
              { direction: rotY([-0.7, 0.35, 0.4], r), size: 0.3, color: [0.85, 0.9, 1], intensity: 2 },
              { direction: rotY([0, 0.95, -0.3], r), size: 0.5, intensity: 1.5 },
            ],
          });
          break;
        case 'space':
          sun([1, 0.25, 0.35], [1, 0.96, 0.92], 4.5);
          lights.ambient.setRGB(0.006, 0.007, 0.012).multiplyScalar(k);
          lights.sky({ zenith: [0.006, 0.008, 0.016], horizon: [0.01, 0.012, 0.022], ground: [0.004, 0.005, 0.01], intensity: k });
          break;
        case 'sunset': {
          const d: V3 = [-0.8, 0.12, -0.55];
          sun(d, [1, 0.55, 0.3], 3);
          lights.sky({
            zenith: [0.09, 0.14, 0.32],
            horizon: [0.95, 0.42, 0.18],
            ground: [0.07, 0.05, 0.05],
            intensity: k,
            sun: { direction: rotY(d, r), color: [1, 0.5, 0.2], intensity: 6, size: 0.08 },
          });
          toColor([0.55, 0.32, 0.2], lights.fog.color);
          lights.fog.density = po.fog ?? 0.004;
          break;
        }
        case 'fog':
          sun([0.3, 1, 0.2], [0.95, 0.97, 1], 0.9);
          lights.sky({ zenith: [0.5, 0.52, 0.55], horizon: [0.46, 0.48, 0.5], ground: [0.2, 0.2, 0.21], intensity: k });
          toColor([0.46, 0.48, 0.5], lights.fog.color).multiplyScalar(k);
          lights.fog.density = po.fog ?? 0.02;
          break;
      }
    },
    update(renderer, origin) {
      // an image environment whose texture was updated (reloaded, replaced pixels) is built again
      if (source?.kind === 'image' && source.texture.version !== builtVersion) envDirty = true;
      if (envDirty) buildEnv(renderer);
      if (lights.directional.length > MAX_DIRECTIONAL && !warnedCap.directional) {
        warnedCap.directional = true;
        console.warn(`[world] ${lights.directional.length} directional lights: only the first ${MAX_DIRECTIONAL} are drawn`);
      }
      if (lights.points.length > MAX_POINTS && !warnedCap.points) {
        warnedCap.points = true;
        console.warn(`[world] ${lights.points.length} point lights: only the first ${MAX_POINTS} are drawn`);
      }
      const nd = Math.min(MAX_DIRECTIONAL, lights.directional.length);
      uniforms.uDirCount!.value = nd;
      for (let i = 0; i < nd; i++) {
        const l = lights.directional[i]!;
        dirDir[i]!.copy(l.direction).normalize();
        dirColor[i]!.set(l.color.r, l.color.g, l.color.b).multiplyScalar(l.intensity);
      }
      const np = Math.min(MAX_POINTS, lights.points.length);
      uniforms.uPointCount!.value = np;
      for (let i = 0; i < np; i++) {
        const l = lights.points[i]!;
        pointPos[i]!.copy(l.position).sub(origin);
        pointColor[i]!.set(l.color.r, l.color.g, l.color.b).multiplyScalar(l.intensity);
        pointSize[i]!.set(l.range, l.radius);
      }
      const a = lights.ambient;
      (uniforms.uAmbient!.value as Vector3).set(a.r, a.g, a.b);
      const f = lights.fog.color;
      (uniforms.uFogColor!.value as Vector3).set(f.r, f.g, f.b);
      uniforms.uFogDensity!.value = lights.fog.density;
      uniforms.uEnvIntensity!.value = envTarget ? lights.env.intensity : 0;
      uniforms.uEnvRotation!.value = lights.env.rotation;
    },
    restore() {
      if (source) envDirty = true;
    },
    dispose() {
      envTarget?.dispose();
      pmrem?.dispose();
      skyMat?.dispose();
      skyScene?.traverse((o) => (o as Mesh).geometry?.dispose());
      envTarget = null;
      pmrem = null;
    },
  };
  return lights;
}
