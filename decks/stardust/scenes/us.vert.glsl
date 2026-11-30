// Stardust in 3D: a swirling disk of dust around the Earth's place that falls
// onto the sphere. Positions are pure functions of the seed and uniforms.
precision highp float;
#include "../lib/heat.glsl"

in vec3 position; // unused (three needs it)
in vec4 seed;

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uGather; // 0 swirl .. 1 on the sphere
uniform float uPx;     // pixels per world unit at distance 1
uniform float uIn;

out vec3 vCol;
out float vA;

const float TAU = 6.2831853;

void main() {
  float t = uTime;
  // swirl: two loose arms in a tilted disk, inner parts orbit faster
  float r = 1.4 + pow(seed.x, .8) * 7.;
  float arm = floor(seed.y * 2.) * 3.14159 + (fract(seed.y * 2.) - .5) * (.35 + .08 * r);
  float ang = arm + t * .35 / sqrt(r) - log(r) * 2.;
  vec3 swirl = vec3(cos(ang) * r, (seed.z - .5) * (.15 + .06 * r), sin(ang) * r);
  float ct = cos(.35), st = sin(.35);
  swirl.yz = mat2(ct, -st, st, ct) * swirl.yz;

  // the sphere: each grain has its own place on it
  float lon = seed.z * TAU;
  float lat = acos(2. * seed.w - 1.);
  vec3 sph = vec3(sin(lat) * cos(lon), cos(lat), sin(lat) * sin(lon)) * 1.01;

  // each grain falls at its own moment, spiralling in
  float g = clamp(uGather * 1.6 - seed.x * .6, 0., 1.);
  g = g * g * (3. - 2. * g);
  vec3 p = mix(swirl, sph, g);
  float twist = (1. - g) * g * 4.;
  float c = cos(twist), s = sin(twist);
  p.xz = mat2(c, -s, s, c) * p.xz;

  vec3 dust = heat(.3 + .6 * fract(seed.y * 7.31));
  float b = .25 + 1.5 * pow(fract(seed.x * 13.7), 6.);
  vCol = dust * b * mix(1., .6, g);
  vA = uIn * (1. - smoothstep(.85, 1., uGather));  // grains vanish as the planet forms

  vec4 mv = viewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(.02 * uPx / max(-mv.z, .1), 1.5, 6.);
}
