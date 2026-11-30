// The lights of a world (engine/world/lights.ts) in a shader: up to 4
// directional lights (the first may cast the world's shadow), up to 8 point or
// sphere lights, a flat ambient, the image-based environment and fog.
// Engine materials (world.mat) use it; a hand-written material gets the same
// light by including it and taking the world's shared uniforms:
//
//   #include "lights"
//   new RawShaderMaterial({ ..., uniforms: { ...world.lights.uniforms, ...mine } });
//   // fragment: vec3 c = lightsShade(s); c = lightsFog(c, s.position);
//
// Positions are render space (world.origin subtracted), as everything a shader sees.
#ifndef SHADERLIB_LIGHTS
#define SHADERLIB_LIGHTS

#include "lighting"
#include "ibl"
#include "shadow"

#define LIGHTS_MAX_DIRECTIONAL 4
#define LIGHTS_MAX_POINTS 8

uniform int uDirCount;
/** Unit vectors towards each light, and radiance (colour x intensity). */
uniform vec3 uDirDir[LIGHTS_MAX_DIRECTIONAL];
uniform vec3 uDirColor[LIGHTS_MAX_DIRECTIONAL];
uniform int uPointCount;
uniform vec3 uPointPos[LIGHTS_MAX_POINTS];
/** Colour x intensity (candela). */
uniform vec3 uPointColor[LIGHTS_MAX_POINTS];
/** Range (0: unlimited), sphere radius (0: a point). */
uniform vec2 uPointSize[LIGHTS_MAX_POINTS];
/** Flat ambient light (radiance, linear), added to the environment. */
uniform vec3 uAmbient;
/** Exponential fog: colour (linear) and density per world unit (0: none). */
uniform vec3 uFogColor;
uniform float uFogDensity;

/** Direct light of every light (with the shadow of the first directional), the environment, ambient and emission. */
vec3 lightsShade(Surface s) {
  vec3 c = vec3(0.);
  for (int i = 0; i < LIGHTS_MAX_DIRECTIONAL; i++) {
    if (i >= uDirCount) break;
    vec3 l = uDirDir[i];
    float sh = i == 0 ? shadowFactor(s.position, s.geometric, l) : 1.;
    if (sh > 0.) c += lightDirect(s, l, uDirColor[i]) * sh;
  }
  for (int i = 0; i < LIGHTS_MAX_POINTS; i++) {
    if (i >= uPointCount) break;
    c += lightPoint(s, uPointPos[i], uPointColor[i], uPointSize[i].x, uPointSize[i].y);
  }
  c += iblLight(s);
  c += uAmbient * s.albedo * (1. - s.metalness) * s.occlusion;
  return c + s.emission;
}

/**
 * lightsShade split for premultiplied transparency: light scattered by the
 * body of the surface (`diffuse`, to be scaled by alpha) and reflected at it
 * (`specular`, not scaled: glass keeps its highlights). Emission is the caller's.
 */
void lightsShadeSplit(Surface s, out vec3 diffuse, out vec3 specular) {
  diffuse = vec3(0.);
  specular = vec3(0.);
  for (int i = 0; i < LIGHTS_MAX_DIRECTIONAL; i++) {
    if (i >= uDirCount) break;
    vec3 l = uDirDir[i];
    float sh = i == 0 ? shadowFactor(s.position, s.geometric, l) : 1.;
    if (sh > 0.) lightBrdfSplit(s, l, uDirColor[i] * sh, 0., diffuse, specular);
  }
  for (int i = 0; i < LIGHTS_MAX_POINTS; i++) {
    if (i >= uPointCount) break;
    lightPointSplit(s, uPointPos[i], uPointColor[i], uPointSize[i].x, uPointSize[i].y, diffuse, specular);
  }
  iblLightSplit(s, diffuse, specular);
  diffuse += uAmbient * s.albedo * (1. - s.metalness) * s.occlusion;
}

/** Fraction of fog between `pos` and `eye` (render space). */
float lightsFogAmount(vec3 pos, vec3 eye) {
  if (uFogDensity <= 0.) return 0.;
  return 1. - exp(-uFogDensity * distance(pos, eye));
}

/** Fog towards the eye: `eye` and `pos` in render space. */
vec3 lightsFog(vec3 c, vec3 pos, vec3 eye) {
  if (uFogDensity <= 0.) return c;
  float f = 1. - exp(-uFogDensity * distance(pos, eye));
  return mix(c, uFogColor, f);
}

#endif
