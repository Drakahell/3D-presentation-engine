// Planetary nebula grains, in the nebula's frame (shell radius 1, the long
// axis along y). aKind 0: glowing oxygen filling the inside (teal). 1: the
// bright rim of hydrogen and nitrogen (red), in filaments. 2: a faint outer
// halo from an earlier puff. 3: cometary knots, dense droplets near the rim.
// Pure functions of the seed and uniforms (reproducible frames).
precision highp float;
#include "noise"

in vec3 position; // unused
in vec4 seed;
in float aKind;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uGrow; // 0..1 expansion
uniform float uPx;
uniform float uI;

out vec3 vCol;

const vec3 TEAL = vec3(.16, .75, .85);
const vec3 RED = vec3(1., .2, .24);
const vec3 PINK = vec3(1., .42, .5);

void main() {
  vec3 dir = normalize(vec3(seed.x - .5, seed.y - .5, seed.z - .5) + 1e-3);
  // a prolate shell pinched at the waist: brighter, denser lobes towards the poles
  float shape = 1. + .28 * dir.y * dir.y - .08 * (1. - abs(dir.y));
  float fil = fbm(dir * 3.2 + 2.) * .65 + fbm(dir * 9. - 1.) * .35;
  float r, b, size;
  vec3 col;
  if (aKind < .5) {
    r = pow(seed.w, .5) * .82;
    b = smoothstep(.3, .7, fbm(dir * 2.5 + r * 3.)) * (1. - r * .4);
    col = TEAL * .4;
    size = .012;
  } else if (aKind < 1.5) {
    r = .93 + (seed.w - .5) * .07 + (fil - .5) * .1;
    b = smoothstep(.45, .72, fil) * (.4 + .6 * seed.w);
    col = mix(RED, PINK, smoothstep(.85, .95, r)) * .75;
    size = .01;
  } else if (aKind < 2.5) {
    r = 1.45 + (seed.w - .5) * .3;
    b = .15 + .35 * smoothstep(.4, .75, fbm(dir * 5. + 7.));
    col = RED * .35;
    size = .014;
  } else {
    r = .82 + .1 * seed.w;
    b = smoothstep(.55, .7, fbm(dir * 14.)) * 1.5;
    col = vec3(1., .55, .45);
    size = .009;
  }
  // the nebula expands; the outer parts slightly faster
  r *= shape * mix(.12, 1., uGrow) * (1. + .04 * sin(uTime * .1 + seed.x * 6.));
  vec3 p = dir * r;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  float px = size * uPx / max(-mv.z, .1);
  gl_PointSize = clamp(px, 1., 5.);
  vCol = col * b * min(1., px) * uI * .6;
}
