// Fragment shader of engine materials (engine/world/materials.ts): a Surface
// from the material's values and maps, an optional custom hook (mat.custom),
// then every light of the world (shaderlib/lights.glsl) and fog. Linear HDR out.
//
//   void surface(inout Surface s) { s.albedo *= .5 + .5 * sin(s.position.x); }
//
// SHADOW_DEPTH (the shadow-map variant): only coverage — LOD fade, alpha test
// and the hook's discards — no light. PBR_PREMULTIPLIED (transparent
// materials): premultiplied output; reflections and emission keep full strength.
precision highp float;
precision highp int;

#include "instance-fade"
#include "lights"

in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
flat in uint vRef;

uniform vec3 cameraPosition;
uniform vec3 uColor;
uniform float uOpacity;
uniform float uRoughness;
uniform float uMetalness;
uniform vec3 uEmissive;
uniform float uAlphaTest;
uniform float uNormalScale;
#ifdef USE_MAP
uniform sampler2D tMap;
#endif
#ifdef USE_ORM
/** glTF layout: occlusion (r), roughness (g), metalness (b). */
uniform sampler2D tOrm;
#endif
#ifdef USE_NORMALMAP
uniform sampler2D tNormalMap;
#endif
#ifdef USE_EMISSIVEMAP
uniform sampler2D tEmissiveMap;
#endif
#ifdef INSTANCE_IMPOSTOR
uniform sampler2D tImpostorAlbedo; // premultiplied albedo, coverage
uniform sampler2D tImpostorNormal; // object-space normal * .5 + .5, premultiplied
uniform float uImpostorViews;
uniform float uImpostorSize; // texels per view at level 0
uniform float uImpostorMaxLod; // the last mip level (4 x 4 texels per view)
in vec2 vImpUv[4];
flat in vec4 vImpCell01, vImpCell23;
flat in vec4 vImpW;
flat in vec3 vImpX, vImpY, vImpZ;
#endif

out vec4 o;

#ifdef PBR_SURFACE_HOOK
void surface(inout Surface s);
#endif

#ifdef USE_NORMALMAP
/** Tangent-space normal -> world, with a cotangent frame from derivatives (no tangent attribute). */
vec3 pbrPerturb(vec3 n, vec3 p, vec2 uv, vec3 t) {
  vec3 dp1 = dFdx(p), dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, n), dp1perp = cross(n, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float inv = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  return normalize(mat3(T * inv, B * inv, n) * t);
}
#endif

void main() {
  instanceFade(vRef);
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  Surface s = surfaceDefault(vWorld, n, normalize(cameraPosition - vWorld));
  s.albedo = uColor;
  s.alpha = uOpacity;
  s.roughness = uRoughness;
  s.metalness = uMetalness;
  s.emission = uEmissive;
#ifdef USE_MAP
  vec4 a = texture(tMap, vUv);
  s.albedo *= a.rgb;
  s.alpha *= a.a;
#endif
#ifdef USE_ORM
  vec3 orm = texture(tOrm, vUv).rgb;
  s.occlusion = orm.r;
  s.roughness *= orm.g;
  s.metalness *= orm.b;
#endif
#ifdef USE_NORMALMAP
  vec3 tn = texture(tNormalMap, vUv).xyz * 2. - 1.;
  tn.xy *= uNormalScale;
  s.normal = pbrPerturb(s.normal, vWorld, vUv, tn);
#endif
#ifdef USE_EMISSIVEMAP
  s.emission *= texture(tEmissiveMap, vUv).rgb;
#endif
#ifdef INSTANCE_IMPOSTOR
  // the baked views (albedo already holds the material's colour and map)
  vec4 ia = vec4(0.);
  vec4 inn = vec4(0.);
  for (int k = 0; k < 4; k++) {
    vec2 l = vImpUv[k];
    vec2 cell = k == 0 ? vImpCell01.xy : k == 1 ? vImpCell01.zw : k == 2 ? vImpCell23.xy : vImpCell23.zw;
    // explicit LOD: the clamp below would flatten the derivatives at the cell edge
    vec2 dx = dFdx(l) * uImpostorSize, dy = dFdy(l) * uImpostorSize;
    float lod = clamp(.5 * log2(max(max(dot(dx, dx), dot(dy, dy)), 1e-8)), 0., uImpostorMaxLod);
    // half a texel of the coarser level read: trilinear filtering stays in this view
    float h = .5 * exp2(ceil(lod)) / uImpostorSize;
    vec2 uv = (cell + clamp(l, h, 1. - h)) / uImpostorViews;
    // a ray that leaves the view's frame misses what the view holds: empty
    float wk = all(greaterThanEqual(l, vec2(0.))) && all(lessThanEqual(l, vec2(1.))) ? vImpW[k] : 0.;
    ia += textureLod(tImpostorAlbedo, uv, lod) * wk;
    inn += textureLod(tImpostorNormal, uv, lod) * wk;
  }
  // coverage of the four views; the mip levels keep their area under this test
  if (ia.a < .5) discard;
  s.albedo = ia.rgb / ia.a;
  s.alpha = uOpacity; // maps were read at the quad's uv: not this surface's
  s.normal = normalize(mat3(vImpX, vImpY, vImpZ) * (inn.xyz / max(inn.a, 1e-3) * 2. - 1.));
  s.geometric = s.normal;
#endif
#ifdef INSTANCE_POINTS
  // the last LOD level: a round dot lit like the side of a sphere facing the eye
  vec2 pc = gl_PointCoord * 2. - 1.;
  if (dot(pc, pc) > 1.) discard;
  s.normal = s.view;
  s.geometric = s.view; // a point has no normal attribute
#endif
#ifdef PBR_SURFACE_HOOK
  surface(s);
#endif
  if (s.alpha < uAlphaTest) discard;
#ifdef SHADOW_DEPTH
  o = vec4(0.);
#elif defined(PBR_PREMULTIPLIED)
  // transparent: the body's light fades with alpha, reflections and emission do not (premultiplied blending)
  vec3 d, sp;
  lightsShadeSplit(s, d, sp);
  vec3 c = d * s.alpha + sp + s.emission;
#ifndef NO_FOG
  float f = lightsFogAmount(vWorld, cameraPosition);
  c = c * (1. - f) + uFogColor * f * s.alpha;
#endif
  o = vec4(c, s.alpha);
#else
  vec3 c = lightsShade(s);
#ifndef NO_FOG
  c = lightsFog(c, vWorld, cameraPosition);
#endif
  o = vec4(c, s.alpha);
#endif
}
