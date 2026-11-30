// HDR-safe MSAA resolve (world option `msaaEncode`).
//
// A hardware resolve averages samples in linear light: a star edge whose
// covered sample is 50 and the others black resolves to 12.5, still white after
// the tonemap, so the edge shows as steps. Opaque materials write
// msaaEncode(c) instead (an invertible tonemap, every channel below 1), the
// resolve averages those, and msaaDecode restores linear light: the edge
// pixel is now weighted by coverage in a perceptual space.
//
// WebGL2 has no sampler2DMS, so the encode happens in the materials (the world
// patches every opaque material itself) and the decode in one pass right after
// the resolve. Additive and blended materials are drawn afterwards in linear
// light: blending encoded values would be wrong.
#ifndef MSAA_GLSL
#define MSAA_GLSL

vec3 msaaEncode(vec3 c) {
  c = max(c, vec3(0.));
  return c / (1. + max(c.r, max(c.g, c.b)));
}

vec3 msaaDecode(vec3 e) {
  // Half floats step by 2^-11 below 1: keep a step of headroom so 1 - m never
  // reaches 0 (the brightest value that survives is ~2000).
  float m = min(max(e.r, max(e.g, e.b)), 1. - 1. / 2048.);
  return max(e, vec3(0.)) / (1. - m);
}

#endif
