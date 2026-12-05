// Orbit composite. World sides arrive drawn from their orbiting cameras and
// are smeared by that motion; a flat side is a card turning about its subject
// (a plane rotated about an axis through it, seen in perspective). B comes in
// from the side the camera travels towards: a soft, curved front crosses the
// frame against the motion, like the far side of the orbit coming round.
#include "./cine.glsl"
#include "noise"

uniform sampler2D tA, tB, tDepthA, tDepthB;
uniform mat4 uRA, uRB;
uniform vec3 uCamA, uCamB;
uniform vec3 uCardA, uCardB;   // flat sides: centre uv, turn (radians)
uniform float uPrevA, uPrevB;  // flat sides: turn a shutter earlier
uniform vec2 uDir;             // camera motion on screen (unit)
uniform float uFront;          // the front's position along uDir (aspect space)
uniform float uGain;
uniform int uTaps;

const float D = 1.6; // card distance, frame heights

// where a turned card shows its picture at uv (aspect-space maths); w = 0 behind
vec2 card(vec2 uv, vec2 c, float a, float asp, out float w) {
  vec2 q = (uv - .5) * vec2(asp, 1.);
  vec2 cq = (c - .5) * vec2(asp, 1.);
  // rotate about the axis across the motion: work in (along, across, depth)
  vec2 perp = vec2(-uDir.y, uDir.x);
  float x = dot(q, uDir), y = dot(q, perp), cx = dot(cq, uDir);
  vec3 n = vec3(sin(a), 0., -cos(a));
  vec3 C = vec3(cx, 0., D);
  vec3 r = vec3(x, y, D);
  float den = dot(r, n);
  float t = dot(C, n) / (abs(den) < 1e-5 ? 1e-5 : den);
  w = step(0., t) * step(0., -den);
  vec3 h = r * t;
  float lx = dot(h - C, vec3(cos(a), 0., sin(a))) + cx;
  vec2 lq = uDir * lx + perp * h.y;
  return lq / vec2(asp, 1.) + .5;
}

vec3 side(sampler2D img, sampler2D depth, mat4 R, vec3 cam, vec3 crd, float prev, float asp) {
  if (cam.x > .5) return moving(img, vUv, depth, R, cam, vec2(0.), uGain, uTaps);
  float w, wp;
  vec2 uv = card(vUv, crd.xy, crd.z, asp, w);
  vec2 up = card(vUv, crd.xy, prev, asp, wp);
  vec3 c = smear(img, uv, (uv - up) * uGain, uTaps);
  // the card's edge: outside it, the picture repeats darkly (no hard border)
  vec2 e = abs(uv - .5);
  float inside = 1. - smoothstep(.5, .56, max(e.x, e.y));
  return c * mix(.35, 1., inside) * w;
}

void main() {
  float asp = uRes.x / uRes.y;
  vec2 q = (vUv - .5) * vec2(asp, 1.);
  float x = dot(q, uDir);
  float y = dot(q, vec2(-uDir.y, uDir.x));
  // curved, slightly ragged front
  float f = x - uFront + .22 * y * y + .08 * (fbm(vec2(y * 3., uFront * 2.)) - .5);
  float toB = smoothstep(-.18, .18, f);
  vec3 c = vec3(0.);
  if (toB < .999) c += (1. - toB) * side(tA, tDepthA, uRA, uCamA, uCardA, uPrevA, asp);
  if (toB > .001) c += toB * side(tB, tDepthB, uRB, uCamB, uCardB, uPrevB, asp);
  o = vec4(toSrgb(c), 1.);
}
