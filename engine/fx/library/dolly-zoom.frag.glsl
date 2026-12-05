// Dolly zoom composite. A world side arrives already drawn from the moving
// camera (subject held, space stretching): it is only smeared by that motion.
// A flat side gets the same look as a warp: its subject region keeps its size,
// the space around it is scaled away from (or towards) it, more with distance.
#include "./cine.glsl"

uniform sampler2D tA, tB, tDepthA, tDepthB;
uniform mat4 uRA, uRB;
uniform vec3 uCamA, uCamB;
uniform vec4 uSubA, uSubB;   // 2D: centre uv, radius (frame heights), background scale
uniform float uDsA, uDsB;    // 2D: change of the background scale over the shutter
uniform float uMix, uGain, uPeak;
uniform int uTaps;

// warp of a flat side: sample position for uv
vec2 warp(vec2 uv, vec4 sub, float asp, out float g) {
  vec2 d = uv - sub.xy;
  float rho = length(d * vec2(asp, 1.));
  g = mix(1., sub.w, smoothstep(sub.z * .8, sub.z * 3., rho));
  return sub.xy + d * g;
}

vec3 side(sampler2D img, sampler2D depth, mat4 R, vec3 cam, vec4 sub, float ds, float asp) {
  if (cam.x > .5) return moving(img, vUv, depth, R, cam, vec2(0.), uGain, uTaps);
  float g;
  vec2 uv = warp(vUv, sub, asp, g);
  // motion: the background scale changes by ds (weighted like g)
  float w = (g - 1.) / max(abs(sub.w - 1.), 1e-4);
  vec2 m = (vUv - sub.xy) * ds * abs(w);
  return smear(img, uv, m * uGain, uTaps);
}

void main() {
  float asp = uRes.x / uRes.y;
  vec3 c = vec3(0.);
  if (uMix < .999) c += (1. - uMix) * side(tA, tDepthA, uRA, uCamA, uSubA, uDsA, asp);
  if (uMix > .001) c += uMix * side(tB, tDepthB, uRB, uCamB, uSubB, uDsB, asp);
  // the strain shows: a slight darkening of the stretched edges at the peak
  vec2 e = (vUv - .5) * vec2(asp, 1.);
  c *= 1. - .25 * uPeak * smoothstep(.35, 1.1, length(e));
  o = vec4(toSrgb(c), 1.);
}
