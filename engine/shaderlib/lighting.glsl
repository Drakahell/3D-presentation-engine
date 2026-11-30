// pbr-lite: physically based shading for one light at a time (metal/roughness
// workflow, as glTF). GGX distribution, height-correlated Smith visibility,
// Schlick Fresnel, Lambert diffuse; an energy factor for sphere lights (a lamp
// of radius r widens the highlight instead of a pinpoint).
//
//   #include "lighting"
//   Surface s = surfaceDefault(worldPos, normal, normalize(cameraPosition - worldPos));
//   s.albedo = vec3(.8); s.roughness = .4; s.metalness = 0.;
//   vec3 c = lightDirect(s, L, radiance);                     // a directional light
//   c += lightPoint(s, lampPos, lampColor * intensity, range, radius);
//
// Units follow three's physical lights: a directional light's radiance is its
// colour x intensity (irradiance at normal incidence; ~π gives a white
// Lambert surface its albedo), a point light's intensity is candela with
// inverse-square falloff and a smooth window to zero at `range` (0: none).
// Engine materials (engine/world/materials.ts) call these for every light of
// the world; custom shaders can use them directly.
#ifndef SHADERLIB_LIGHTING
#define SHADERLIB_LIGHTING

#ifndef PI
#define PI 3.141592653589793
#endif

struct Surface {
  /** Render-space position, unit normal (facing the viewer), unit vector to the eye. */
  vec3 position;
  vec3 normal;
  vec3 view;
  /** The surface's own normal, before normal maps and hooks: shadow lookups offset along it. */
  vec3 geometric;
  /** Base colour (linear): diffuse colour of dielectrics, reflectance of metals. */
  vec3 albedo;
  float alpha;
  /** Perceptual roughness 0..1 (clamped to 0.03 for the highlight) and metalness 0..1. */
  float roughness;
  float metalness;
  /** Ambient occlusion 0..1 (indirect light only). */
  float occlusion;
  /** Light the surface emits (linear HDR), added unlit. */
  vec3 emission;
};

Surface surfaceDefault(vec3 position, vec3 normal, vec3 view) {
  Surface s;
  s.position = position;
  s.normal = normal;
  s.view = view;
  s.geometric = normal;
  s.albedo = vec3(.8);
  s.alpha = 1.;
  s.roughness = .5;
  s.metalness = 0.;
  s.occlusion = 1.;
  s.emission = vec3(0.);
  return s;
}

/** Reflectance at normal incidence: 4 % for dielectrics, the albedo for metals. */
vec3 surfaceF0(Surface s) {
  return mix(vec3(.04), s.albedo, s.metalness);
}

float brdfD(float NoH, float a) {
  float a2 = a * a;
  float f = (NoH * a2 - NoH) * NoH + 1.;
  return a2 / (PI * f * f);
}

/** Height-correlated Smith visibility (includes the 1 / (4 NoL NoV) of the microfacet BRDF). */
float brdfV(float NoV, float NoL, float a) {
  float a2 = a * a;
  float gv = NoL * sqrt(NoV * NoV * (1. - a2) + a2);
  float gl = NoV * sqrt(NoL * NoL * (1. - a2) + a2);
  return .5 / max(gv + gl, 1e-5);
}

vec3 brdfF(vec3 f0, float VoH) {
  float f = pow(1. - VoH, 5.);
  return f0 + (1. - f0) * f;
}

/**
 * The BRDF for light from unit direction `l`: diffuse and specular parts, and
 * NoL as the result (<= 0: the light is behind and the parts are not set).
 * `widen` >= 0 grows the highlight's roughness for a light of finite size,
 * energy-normalised (Karis 2013).
 */
float lightTerms(Surface s, vec3 l, float widen, out vec3 diffuse, out vec3 spec) {
  vec3 n = s.normal;
  float NoL = dot(n, l);
  if (NoL <= 0.) return NoL;
  vec3 h = normalize(l + s.view);
  float NoV = max(dot(n, s.view), 1e-4);
  float NoH = max(dot(n, h), 0.);
  float VoH = max(dot(s.view, h), 0.);
  float r = max(s.roughness, .03);
  float a = r * r;
  float aw = clamp(a + widen, 0., 1.);
  vec3 F = brdfF(surfaceF0(s), VoH);
  float norm = (a / aw) * (a / aw);
  spec = brdfD(NoH, aw) * brdfV(NoV, NoL, a) * F * norm;
  diffuse = (1. - F) * (1. - s.metalness) * s.albedo / PI;
  return NoL;
}

/** Reflected radiance for light from unit direction `l` with radiance `radiance` (already attenuated). */
vec3 lightBrdf(Surface s, vec3 l, vec3 radiance, float widen) {
  vec3 diffuse, spec;
  float NoL = lightTerms(s, l, widen, diffuse, spec);
  if (NoL <= 0.) return vec3(0.);
  return (diffuse + spec) * radiance * NoL;
}

/** lightBrdf with its diffuse and specular parts added to `d` and `sp` (premultiplied transparency). */
void lightBrdfSplit(Surface s, vec3 l, vec3 radiance, float widen, inout vec3 d, inout vec3 sp) {
  vec3 diffuse, spec;
  float NoL = lightTerms(s, l, widen, diffuse, spec);
  if (NoL <= 0.) return;
  d += diffuse * radiance * NoL;
  sp += spec * radiance * NoL;
}

/** A directional light: `l` points towards the light. */
vec3 lightDirect(Surface s, vec3 l, vec3 radiance) {
  return lightBrdf(s, l, radiance, 0.);
}

/** Inverse-square falloff with a smooth window to zero at `range` (0: no window). */
float lightFalloff(float d, float range) {
  float att = 1. / max(d * d, 1e-4);
  if (range > 0.) {
    float x = d / range;
    float w = clamp(1. - x * x * x * x, 0., 1.);
    att *= w * w;
  }
  return att;
}

/** A point (or sphere, `radius` > 0) light of intensity `intensity` (candela, colour included). */
vec3 lightPoint(Surface s, vec3 pos, vec3 intensity, float range, float radius) {
  vec3 d = pos - s.position;
  float dist = length(d);
  if (range > 0. && dist >= range) return vec3(0.);
  vec3 l = d / max(dist, 1e-6);
  float widen = radius > 0. ? radius / (2. * max(dist, 1e-4)) : 0.;
  return lightBrdf(s, l, intensity * lightFalloff(dist, range), widen);
}

/** lightPoint, split as lightBrdfSplit. */
void lightPointSplit(Surface s, vec3 pos, vec3 intensity, float range, float radius, inout vec3 d, inout vec3 sp) {
  vec3 dv = pos - s.position;
  float dist = length(dv);
  if (range > 0. && dist >= range) return;
  vec3 l = dv / max(dist, 1e-6);
  float widen = radius > 0. ? radius / (2. * max(dist, 1e-4)) : 0.;
  lightBrdfSplit(s, l, intensity * lightFalloff(dist, range), widen, d, sp);
}

#endif
