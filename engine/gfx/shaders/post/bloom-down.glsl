// Bloom pyramid, downsample step: 13-tap filter (Jimenez, "Next generation post
// processing in Call of Duty: Advanced Warfare"). The first level also applies
// the soft threshold and a Karis average, which keeps single hot pixels from
// flickering into large blobs.
#include "color"

uniform sampler2D tSrc;
uniform float uFirst;     // 1 on the first level
uniform float uThreshold; // scene-linear luminance where bloom starts
uniform float uKnee;      // soft knee width, same units

vec3 tap(vec2 uv) {
  return texture(tSrc, uv).rgb;
}

vec3 prefilter(vec3 c) {
  float l = max(max(c.r, c.g), c.b);
  float k = max(uKnee, 1e-4);
  float soft = clamp(l - uThreshold + k, 0., 2. * k);
  soft = soft * soft / (4. * k);
  float w = max(soft, l - uThreshold) / max(l, 1e-4);
  return c * w;
}

float karis(vec3 c) {
  return 1. / (1. + luma(c));
}

void main() {
  vec2 t = 1. / vec2(textureSize(tSrc, 0));
  vec2 uv = vUv;
  vec3 a = tap(uv + t * vec2(-2, 2)), b = tap(uv + t * vec2(0, 2)), c = tap(uv + t * vec2(2, 2));
  vec3 d = tap(uv + t * vec2(-2, 0)), e = tap(uv), f = tap(uv + t * vec2(2, 0));
  vec3 g = tap(uv + t * vec2(-2, -2)), h = tap(uv + t * vec2(0, -2)), i = tap(uv + t * vec2(2, -2));
  vec3 j = tap(uv + t * vec2(-1, 1)), k = tap(uv + t * vec2(1, 1));
  vec3 l = tap(uv + t * vec2(-1, -1)), m = tap(uv + t * vec2(1, -1));

  vec3 res;
  if (uFirst > .5) {
    // Five 2x2 boxes, each weighted by its own Karis weight.
    vec3 g0 = (j + k + l + m) * .25, g1 = (a + b + d + e) * .25, g2 = (b + c + e + f) * .25;
    vec3 g3 = (d + e + g + h) * .25, g4 = (e + f + h + i) * .25;
    float w0 = karis(g0) * .5, w1 = karis(g1) * .125, w2 = karis(g2) * .125, w3 = karis(g3) * .125, w4 = karis(g4) * .125;
    res = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
    res = prefilter(res);
  } else {
    res = e * .125 + (a + c + g + i) * .03125 + (b + d + f + h) * .0625 + (j + k + l + m) * .125;
  }
  o = vec4(max(res, 0.), 1.);
}
