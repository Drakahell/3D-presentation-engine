// Shared helpers for the stardust scenes: stage coordinates and a starfield.
// Scenes set uC / uH every frame from ctx.fx (see lib/stage.ts).
#include "hash"
#include "noise"
#include "color"
#include "./heat.glsl"

uniform vec2 uC;  // uv of the stage centre
uniform float uH; // stage height as a fraction of the frame height

const float PI = 3.14159265;
const float TAU = 6.2831853;

// Position in stage heights: origin at the stage centre, y up, 1 = 1080 stage units.
vec2 stageP() {
  return (vUv - uC) * vec2(uRes.x / uRes.y, 1.) / uH;
}

// Stage units (1920x1080, y down) -> stageP space.
vec2 st(vec2 xy) {
  return vec2(xy.x - 960., 540. - xy.y) / 1080.;
}

// One pixel in stage heights.
float pxSize() {
  return 1. / (uRes.y * uH);
}

// One star candidate per grid cell; brightness is heavy-tailed (a few bright ones). Linear light.
vec3 starLayer(vec2 p, float cells, float seed, float t) {
  vec2 g = p * cells;
  vec2 id = floor(g);
  vec2 h = hash22(id + seed * 13.7);
  float b = hash12(id * 1.37 + seed * 7.1 + 3.1);
  vec2 pos = (id + .15 + .7 * h) / cells;
  float d = length(p - pos);
  float px = pxSize();
  float r = px * .9;
  float exists = step(.68, hash12(id * .91 + seed * 5.3));
  float bright = (.007 + 5. * pow(b, 14.)) * exists;
  float tw = .8 + .2 * sin(t * (.7 + 2.3 * h.x) + TAU * h.y);
  float core = exp(-d * d / (r * r));
  float halo = pow(b, 14.) * .05 * px / (d + px);
  vec3 tint = mix(vec3(1., .74, .52), vec3(.62, .78, 1.), hash12(id + seed * 3.3 + 9.));
  return tint * (core * bright + halo * exists) * tw;
}

vec3 stars(vec2 p, float t) {
  vec3 c = starLayer(p, 34., 1., t);
  c += starLayer(p, 70., 2., t) * .7;
  c += starLayer(p * 1.03 + .37, 140., 3., t) * .45;
  return c;
}
