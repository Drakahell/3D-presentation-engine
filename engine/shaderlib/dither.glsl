// Triangular-PDF dither of ±1/255 against banding in 8-bit output (sRGB values in, sRGB out).
#include "hash"

vec3 dither8(vec3 srgb, vec2 fragCoord, float time) {
  float n = hash13(vec3(fragCoord, fract(time) * 61.)) + hash13(vec3(fragCoord, fract(time) * 61. + 7.)) - 1.;
  return srgb + n / 255.;
}
