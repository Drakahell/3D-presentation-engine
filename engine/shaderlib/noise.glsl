// Value noise with quintic fade and fbm, 2D and 3D. Output ~0..1.
#include "hash"

float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
}

float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(
    mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

float fbm(vec2 p) {
  float a = .5, s = 0.;
  mat2 m = mat2(.8, .6, -.6, .8);
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = m * p * 2.03; a *= .5; }
  return s / .96875;
}

float fbm(vec3 p) {
  float a = .5, s = 0.;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; }
  return s / .96875;
}

// fbm along an angle without a seam at ±PI: samples a circle of radius k in 3D noise
// (k ~ features per radian, like fbm(vec2(a * k, y)) but periodic in a).
float fbmRing(float a, float k, float y) {
  return fbm(vec3(cos(a) * k, sin(a) * k, y));
}
