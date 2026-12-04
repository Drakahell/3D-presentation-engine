// Liquid, one simulation step at a fraction of the resolution. State: r = ink
// (how much of the next scene), gb = velocity (frame heights per step).
// Semi-Lagrangian advection; forces: a push out of the source, a swirl from
// curl noise that drifts with the step, a slight pull down; ink is poured at
// the source with a growing radius.
#include "noise"

uniform sampler2D tState;
uniform vec2 uSrc;    // uv
uniform float uT;     // step / steps
uniform float uSeed;

vec2 curl(vec2 q, float t) {
  const float e = .03;
  float a = fbm(vec3(q + vec2(0., e), t)), b = fbm(vec3(q - vec2(0., e), t));
  float c = fbm(vec3(q + vec2(e, 0.), t)), d = fbm(vec3(q - vec2(e, 0.), t));
  return vec2(a - b, -(c - d)) / (2. * e);
}

void main() {
  float asp = uRes.x / uRes.y;
  vec2 px = 1. / uRes;
  vec2 vel = texture(tState, vUv).gb;
  vec2 back = vUv - vel * vec2(1. / asp, 1.);
  vec4 s = texture(tState, back);
  float ink = s.r;
  // a little spreading, so the edge stays soft at this resolution
  float nb = .25 * (texture(tState, back + vec2(px.x, 0.)).r + texture(tState, back - vec2(px.x, 0.)).r
                  + texture(tState, back + vec2(0., px.y)).r + texture(tState, back - vec2(0., px.y)).r);
  ink = mix(ink, nb, .12);
  vec2 d = (vUv - uSrc) * vec2(asp, 1.);
  float r = length(d);
  vec2 dir = r > 1e-4 ? d / r : vec2(0.);
  vec2 v = s.gb * .92;
  v += dir * .0007 * exp(-r * 2.);
  v += curl(vUv * vec2(asp, 1.) * 2.2 + uSeed, uT * 3. + uSeed) * .0006;
  v.y -= .0001;
  v = clamp(v, vec2(-.012), vec2(.012));
  // poured at the source, the pool widening; curl-noise fingers run ahead of it
  float R = .02 + .55 * uT * uT + .25 * uT;
  float wob = .06 * (fbm(vec3(dir * 2.5 + uSeed, uT * 2.)) - .5);
  ink = max(ink, smoothstep(R + wob, (R + wob) * .7, r));
  o = vec4(clamp(ink, 0., 1.), v, 1.);
}
