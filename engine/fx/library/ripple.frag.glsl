// Ripple: a ring wave runs out from a point; inside the front the next scene,
// seen through the trailing rings, outside the old one bending as the front
// passes. Mixed in linear light; the crests catch the next scene's colour.
#include "./common.glsl"

uniform sampler2D tA, tB;
uniform float p;
uniform vec2 uC;       // centre, uv
uniform float uReach;  // radius (frame heights) that covers the whole frame
uniform float uRings;  // rings in the train behind the front
uniform float uAmp;    // bend, frame heights
uniform vec3 uTint;    // linear

void main() {
  float asp = uRes.x / uRes.y;
  vec2 d = (vUv - uC) * vec2(asp, 1.);
  float r = length(d);
  vec2 dir = r > 1e-5 ? d / r : vec2(0.);
  float R = uReach * 1.06 * smoothstep(0., 1., p);
  float x = r - R; // > 0: not reached yet (A); < 0: inside (B)
  float w = .05 + .05 * p;
  float env = exp(-max(-x, 0.) / (w * uRings)) * exp(-max(x, 0.) / (w * .5));
  float wave = sin(x / w * 3.14159) * env;
  float life = sin(3.14159 * clamp(p * 1.15, 0., 1.));
  vec2 off = dir * wave * uAmp * life / vec2(asp, 1.);
  float inB = 1. - smoothstep(-.004, .004, x);
  vec3 a = toLin(texture(tA, vUv + off).rgb);
  vec3 b = toLin(texture(tB, vUv + off * 1.5).rgb);
  vec3 c = mix(a, b, inB);
  float crest = max(wave, 0.);
  c += uTint * crest * crest * .3 * life;
  // exactly A at the start and B at the end: no ring left over
  c = mix(toLin(texture(tA, vUv).rgb), c, smoothstep(0., .04, p));
  c = mix(c, toLin(texture(tB, vUv).rgb), smoothstep(.9, 1., p));
  o = vec4(toSrgb(c), 1.);
}
