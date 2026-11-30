// Material factory of a world (world.mat): RawShaderMaterials built from the
// engine's own GLSL (shaderlib lighting / ibl / shadow / lights, instancing,
// LOD fade), so they keep hot reload, msaaEncode and custom fragments — not
// three's MeshStandardMaterial.
//
//   const steel = world.mat.pbr({ color: 0x8a8f99, metalness: 1, roughness: 0.3 });
//   const rock  = world.mat.pbr({ map: albedo, orm, normalMap, instanced: true });   // a three InstancedMesh
//   const glow  = world.mat.custom(waveGlsl, { color: [0.2, 0.5, 1], uniforms: { uAmp: 0.3 } });
//   world.instances({ lods, count, material: world.mat.pbr({ ... }) });             // InstanceSet path is automatic
//   update(s) { world.mat.time = s.t; }                                              // uTime of every material
//
// A custom material is the pbr one plus GLSL hooks (imported .glsl files keep
// hot reload: the source appears verbatim in the shader):
//   fragment: void surface(inout Surface s) { ... }   — change albedo, roughness, normal, emission, alpha (discard allowed)
//   vertex:   void vertex(inout vec3 position, inout vec3 normal, inout vec2 uv) { ... }   — object space, before instancing
// Hooks may declare their own uniforms (pass values in `uniforms`) and use
// uTime, the shaderlib (#include) and the Surface helpers of "lighting".
// Every material of the world shares the light, shadow and time uniforms.
import { BackSide, Color, DoubleSide, FrontSide, GLSL3, RawShaderMaterial, type IUniform, type Texture } from 'three';
import pbrFrag from './shaders/pbr.frag.glsl';
import pbrVert from './shaders/pbr.vert.glsl';
import { toColor, type LightColor } from './lights';

export interface PbrOptions {
  /** Base colour (default 0.8 grey; numbers/strings are sRGB). */
  color?: LightColor;
  /** Albedo texture (sRGB: load with { srgb: true }); its alpha multiplies opacity. */
  map?: Texture | null;
  /** 0..1 (default 0.5) and 0..1 (default 0); multiplied by `orm` when given. */
  roughness?: number;
  metalness?: number;
  /** glTF occlusion-roughness-metalness texture (r, g, b; linear). */
  orm?: Texture | null;
  /** Tangent-space normal map (linear) and its strength (default 1). */
  normalMap?: Texture | null;
  normalScale?: number;
  /** Emitted light (linear HDR; default none) and an emission texture multiplying it. */
  emissive?: LightColor;
  emissiveIntensity?: number;
  emissiveMap?: Texture | null;
  /** Opacity; below 1 needs `transparent`. */
  opacity?: number;
  /** Blend over what is behind (drawn after the opaque part, no depth write); reflections and emission keep full strength. */
  transparent?: boolean;
  /** Discard where alpha is below this (cut-outs; works in shadows). */
  alphaTest?: number;
  side?: 'front' | 'back' | 'double';
  /** For three's InstancedMesh (instanceMatrix). InstanceSets need nothing. */
  instanced?: boolean;
  /** Apply the world's fog (default true). */
  fog?: boolean;
  /** Extra uniforms for custom hooks: raw values or { value }. */
  uniforms?: Record<string, unknown>;
  name?: string;
}

export interface PbrUniforms {
  uColor: { value: Color };
  uOpacity: { value: number };
  uRoughness: { value: number };
  uMetalness: { value: number };
  uEmissive: { value: Color };
  uAlphaTest: { value: number };
  uNormalScale: { value: number };
  uTime: { value: number };
}

export interface PbrMaterial extends RawShaderMaterial {
  uniforms: PbrUniforms & Record<string, IUniform>;
}

export interface CustomGlsl {
  /** Defines `void vertex(inout vec3 position, inout vec3 normal, inout vec2 uv)`. */
  vertex?: string;
  /** Defines `void surface(inout Surface s)`. */
  fragment?: string;
}

export interface Materials {
  pbr(o?: PbrOptions): PbrMaterial;
  /** pbr plus GLSL hooks; a string is the fragment hook. */
  custom(glsl: string | CustomGlsl, o?: PbrOptions): PbrMaterial;
  /** Seconds in uTime, shared by every material of the world: set it in update(). */
  time: number;
}

const SIDES = { front: FrontSide, back: BackSide, double: DoubleSide } as const;
const HAS_SURFACE = /\bvoid\s+surface\s*\(/;
const HAS_VERTEX = /\bvoid\s+vertex\s*\(/;

/** `shared`: the world's light and shadow uniforms (one object each, referenced by every material). */
export function createMaterials(shared: Readonly<Record<string, IUniform>>): Materials {
  const time: IUniform<number> = { value: 0 };

  const make = (o: PbrOptions, hooks: CustomGlsl): PbrMaterial => {
    const defines: Record<string, string> = {};
    if (o.map) defines.USE_MAP = '';
    if (o.orm) defines.USE_ORM = '';
    if (o.normalMap) defines.USE_NORMALMAP = '';
    if (o.emissiveMap) defines.USE_EMISSIVEMAP = '';
    if (o.instanced) defines.INSTANCED = '';
    if (o.fog === false) defines.NO_FOG = '';
    if (o.transparent) defines.PBR_PREMULTIPLIED = '';
    let vert = pbrVert;
    let frag = pbrFrag;
    if (hooks.vertex) {
      if (!HAS_VERTEX.test(hooks.vertex)) throw new Error('mat.custom: the vertex hook must define void vertex(inout vec3 position, inout vec3 normal, inout vec2 uv)');
      defines.PBR_VERTEX_HOOK = '';
      vert = `${pbrVert}\n${hooks.vertex}\n`;
    }
    if (hooks.fragment) {
      if (!HAS_SURFACE.test(hooks.fragment)) throw new Error('mat.custom: the fragment hook must define void surface(inout Surface s)');
      defines.PBR_SURFACE_HOOK = '';
      frag = `${pbrFrag}\n${hooks.fragment}\n`;
    }
    const emissive = toColor(o.emissive ?? [0, 0, 0]).multiplyScalar(o.emissiveIntensity ?? 1);
    const uniforms: Record<string, IUniform> = {
      ...shared,
      uTime: time,
      uColor: { value: toColor(o.color ?? [0.8, 0.8, 0.8]) },
      uOpacity: { value: o.opacity ?? 1 },
      uRoughness: { value: o.roughness ?? 0.5 },
      uMetalness: { value: o.metalness ?? 0 },
      uEmissive: { value: emissive },
      uAlphaTest: { value: o.alphaTest ?? 0 },
      uNormalScale: { value: o.normalScale ?? 1 },
      tMap: { value: o.map ?? null },
      tOrm: { value: o.orm ?? null },
      tNormalMap: { value: o.normalMap ?? null },
      tEmissiveMap: { value: o.emissiveMap ?? null },
    };
    for (const [k, v] of Object.entries(o.uniforms ?? {})) {
      uniforms[k] = v !== null && typeof v === 'object' && 'value' in (v as object) ? (v as IUniform) : { value: v };
    }
    // What can change the material's coverage in a shadow map (shadows.ts re-draws a
    // static map when one of these changes): the vertex hook's uniforms, alpha and
    // its map, and the fragment hook's uniforms only when it may discard or set alpha.
    const mentioned = (src: string | undefined) => (src ? Object.keys(uniforms).filter((k) => new RegExp(`\\b${k}\\b`).test(src)) : []);
    const coverage = hooks.fragment && /\bdiscard\b|\.alpha\b/.test(hooks.fragment) ? hooks.fragment : undefined;
    const depthUniforms = [...new Set(['uOpacity', 'uAlphaTest', ...(o.map ? ['tMap'] : []), ...mentioned(hooks.vertex), ...mentioned(coverage)])];
    const m = new RawShaderMaterial({
      name: o.name ?? (hooks.vertex || hooks.fragment ? 'custom' : 'pbr'),
      glslVersion: GLSL3,
      vertexShader: vert,
      fragmentShader: frag,
      defines,
      uniforms,
      side: SIDES[o.side ?? 'front'],
      transparent: o.transparent ?? false,
      // premultiplied output (pbr.frag): reflections on glass do not fade with opacity
      premultipliedAlpha: o.transparent ?? false,
      depthWrite: !(o.transparent ?? false),
    });
    m.userData.depthUniforms = depthUniforms;
    return m as PbrMaterial;
  };

  return {
    pbr: (o = {}) => make(o, {}),
    custom: (glsl, o = {}) => make(o, typeof glsl === 'string' ? { fragment: glsl } : glsl),
    get time() {
      return time.value;
    },
    set time(t: number) {
      time.value = t;
    },
  };
}
