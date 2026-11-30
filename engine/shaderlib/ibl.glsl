// Image-based light from a prefiltered environment (engine/world/lights.ts makes
// it with three's PMREMGenerator: a cube map whose mip level k holds radiance
// filtered for roughness 1 - sqrt(1 - k / maxLod)). Diffuse light is read at
// the roughest level along the normal, specular along the reflection at the
// level of the surface's roughness, scaled by an analytic split-sum term
// (Karis, "Physically Based Shading on Mobile") — no lookup texture.
//
//   #include "ibl"
//   vec3 c = iblLight(s);   // s: a Surface of "lighting"; 0 without an environment
#ifndef SHADERLIB_IBL
#define SHADERLIB_IBL

#include "lighting"

uniform samplerCube tEnv;
/** Strength of the environment (0: none), and its last mip level. */
uniform float uEnvIntensity;
uniform float uEnvMaxLod;
/** Rotation of the environment about Y (radians). */
uniform float uEnvRotation;

vec3 iblDir(vec3 d) {
  float c = cos(uEnvRotation), s = sin(uEnvRotation);
  return vec3(c * d.x + s * d.z, d.y, -s * d.x + c * d.z);
}

/** Radiance of the environment towards -dir, prefiltered for `roughness`. */
vec3 iblRadiance(vec3 dir, float roughness) {
  float r = clamp(roughness, 0., 1.);
  float lod = uEnvMaxLod * (1. - (1. - r) * (1. - r));
  return textureLod(tEnv, iblDir(dir), lod).rgb;
}

/** Split-sum scale and bias of f0 (analytic fit). */
vec3 iblSpecularScale(vec3 f0, float roughness, float NoV) {
  const vec4 c0 = vec4(-1., -.0275, -.572, .022);
  const vec4 c1 = vec4(1., .0425, 1.04, -.04);
  vec4 r = roughness * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * NoV)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
  return f0 * ab.x + ab.y;
}

/** iblLight with its diffuse and specular parts added to `d` and `sp` (premultiplied transparency). */
void iblLightSplit(Surface s, inout vec3 d, inout vec3 sp) {
  if (uEnvIntensity <= 0.) return;
  vec3 n = s.normal;
  float NoV = max(dot(n, s.view), 1e-4);
  vec3 f0 = surfaceF0(s);
  vec3 spec = iblRadiance(reflect(-s.view, n), s.roughness) * iblSpecularScale(f0, s.roughness, NoV);
  vec3 diff = iblRadiance(n, 1.) * s.albedo * (1. - s.metalness) * (1. - f0);
  float so = clamp(pow(NoV + s.occlusion, exp2(-16. * s.roughness - 1.)) - 1. + s.occlusion, 0., 1.);
  d += diff * s.occlusion * uEnvIntensity;
  sp += spec * so * uEnvIntensity;
}

/** Diffuse and specular light of the environment on `s` (occlusion applied). */
vec3 iblLight(Surface s) {
  if (uEnvIntensity <= 0.) return vec3(0.);
  vec3 n = s.normal;
  float NoV = max(dot(n, s.view), 1e-4);
  vec3 f0 = surfaceF0(s);
  vec3 spec = iblRadiance(reflect(-s.view, n), s.roughness) * iblSpecularScale(f0, s.roughness, NoV);
  vec3 diff = iblRadiance(n, 1.) * s.albedo * (1. - s.metalness) * (1. - f0);
  // specular occlusion: a cheap fit of occlusion seen along the reflection
  float so = clamp(pow(NoV + s.occlusion, exp2(-16. * s.roughness - 1.)) - 1. + s.occlusion, 0., 1.);
  return (diff * s.occlusion + spec * so) * uEnvIntensity;
}

#endif
