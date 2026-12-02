// Directional shadow lookup for engine/world/shadows.ts: one map, or 2–3
// cascades side by side in one atlas. Hardware depth comparison (bilinear PCF
// per tap) over a rotated Poisson disc; the rotation comes from the pixel
// position only, so a frame stays a pure function of the scene (seek-safe).
//
//   #include "shadow"
//   float lit = shadowFactor(worldPos, normal, L);   // 1 lit .. 0 shadowed; 1 without shadows
#ifndef SHADERLIB_SHADOW
#define SHADERLIB_SHADOW

precision highp sampler2DShadow;

uniform sampler2DShadow tShadow;
/** Cascades in the atlas (0: no shadows). */
uniform int uShadowCascades;
/** Render space -> shadow uv (0..1 within the cascade) and depth, per cascade. */
uniform mat4 uShadowMatrix[3];
/** View depth where each cascade ends (the last one: where shadows fade out). */
uniform vec3 uShadowSplits;
/** Depth bias and normal offset (world units) per cascade. */
uniform vec3 uShadowBias;
uniform vec3 uShadowNormal;
/** 1 / atlas width, 1 / atlas height (texels); Poisson radius in texels; 0..1 strength. */
uniform vec2 uShadowTexel;
uniform float uShadowSoftness;
uniform float uShadowStrength;
/** Render space -> the world camera's view, for the cascade choice (any pass: a shadow map draw has its own viewMatrix). */
uniform mat4 uShadowView;

const vec2 SHADOW_POISSON[12] = vec2[](
  vec2(-.326, -.406), vec2(-.840, -.074), vec2(-.696, .457), vec2(-.203, .621),
  vec2(.962, -.195), vec2(.473, -.480), vec2(.519, .767), vec2(.185, -.893),
  vec2(.507, .064), vec2(.896, .412), vec2(-.322, -.933), vec2(-.792, -.598)
);

/** Interleaved gradient noise (Jimenez 2014): rotation per pixel. */
float shadowNoise(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715))));
}

/** Light 0..1 from cascade `c`, or -1 when `pos` lies outside it. */
float shadowCascade(int c, vec3 pos, vec3 n, vec3 l) {
  float NoL = clamp(dot(n, l), 0., 1.);
  // offset along the normal, more where the light grazes (texel-sized, per cascade)
  vec3 p = pos + n * uShadowNormal[c] * (1. - NoL * .5);
  vec4 sc = uShadowMatrix[c] * vec4(p, 1.);
  vec3 q = sc.xyz;
  if (q.x < 0. || q.x > 1. || q.y < 0. || q.y > 1.) return -1.; // outside this cascade
  float slope = sqrt(max(1. - NoL * NoL, 0.)) / max(NoL, .2);
  float z = q.z - uShadowBias[c] * (1. + slope);
  float n_ = float(uShadowCascades);
  float a = shadowNoise(gl_FragCoord.xy) * 6.2831853;
  mat2 rot = mat2(cos(a), sin(a), -sin(a), cos(a));
  vec2 lo = vec2(.5 * uShadowTexel.x * n_, .5 * uShadowTexel.y);
  float sum = 0.;
  for (int k = 0; k < 12; k++) {
    vec2 o = rot * SHADOW_POISSON[k] * uShadowSoftness * vec2(uShadowTexel.x * n_, uShadowTexel.y);
    vec2 uv = clamp(q.xy + o, lo, 1. - lo);
    sum += texture(tShadow, vec3((float(c) + uv.x) / n_, uv.y, z));
  }
  return sum / 12.;
}

/** Light reaching `pos` (render space) from the shadowed light in direction `l`: 0..1. */
float shadowFactor(vec3 pos, vec3 n, vec3 l) {
  if (uShadowCascades == 0) return 1.;
  float depth = -(uShadowView * vec4(pos, 1.)).z;
  int last = uShadowCascades - 1;
  float end = uShadowSplits[last];
  if (depth >= end) return 1.;
  int c = 0;
  if (last > 0 && depth >= uShadowSplits.x) c = 1;
  if (last > 1 && depth >= uShadowSplits.y) c = 2;
  float s = shadowCascade(c, pos, n, l);
  if (s < 0.) s = 1.; // beyond the map: nothing there casts
  // over the last tenth of a cascade, blend into the next one: no seam where the texel size jumps
  if (c < last) {
    float from = c == 0 ? 0. : uShadowSplits[c - 1];
    float to = uShadowSplits[c];
    float band = (to - from) * .1;
    float t = clamp((depth - (to - band)) / max(band, 1e-6), 0., 1.);
    if (t > 0.) {
      // the next cascade may not reach the frame corners just before its start: blend only where it does
      float s2 = shadowCascade(c + 1, pos, n, l);
      if (s2 >= 0.) s = mix(s, s2, t);
    }
  }
  // fade out over the last tenth of the shadow distance
  float fade = clamp((end - depth) / (end * .1), 0., 1.);
  return mix(1., s, fade * uShadowStrength);
}

/**
 * Light reaching a point in the air (no surface: no normal offset, one
 * hardware-filtered tap): for raymarched volumes, which take many per pixel.
 */
float shadowVolume(vec3 pos) {
  if (uShadowCascades == 0) return 1.;
  float depth = -(uShadowView * vec4(pos, 1.)).z;
  int last = uShadowCascades - 1;
  float end = uShadowSplits[last];
  if (depth >= end) return 1.;
  int c = 0;
  if (last > 0 && depth >= uShadowSplits.x) c = 1;
  if (last > 1 && depth >= uShadowSplits.y) c = 2;
  vec3 q = (uShadowMatrix[c] * vec4(pos, 1.)).xyz;
  if (q.x < 0. || q.x > 1. || q.y < 0. || q.y > 1. || q.z > 1.) return 1.;
  float n_ = float(uShadowCascades);
  float s = texture(tShadow, vec3((float(c) + q.x) / n_, q.y, q.z - uShadowBias[c]));
  float fade = clamp((end - depth) / (end * .1), 0., 1.);
  return mix(1., s, fade * uShadowStrength);
}

#endif
