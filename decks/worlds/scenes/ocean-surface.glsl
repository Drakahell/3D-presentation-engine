// Fragment hook of the ocean (see ocean.glsl for the waves).
#include "noise"
uniform vec3 uSunDir;
uniform vec3 uSunTint;
uniform vec2 uEye;
uniform float uTime;
in float vCrest;

float ripple(vec2 p, float t) {
  return vnoise(p * .9 + vec2(.31, .12) * t) * .5
       + vnoise(p * 2.3 - vec2(.21, .36) * t) * .25
       + vnoise(p * 5.9 + vec2(-.4, .27) * t) * .12
       + vnoise(p * 13. + vec2(.5, -.3) * t) * .05;
}

void surface(inout Surface s) {
  float d = length(s.position.xz - uEye);
  vec2 p = s.position.xz;
  float e = .05;
  float h0 = ripple(p, uTime);
  vec2 g = vec2(ripple(p + vec2(e, 0.), uTime) - h0, ripple(p + vec2(0., e), uTime) - h0) / e;
  float near = exp(-d / 140.);
  s.normal = normalize(s.normal + vec3(-g.x, 0., -g.y) * .32 * near);
  // deep water: almost black, a trace of teal
  s.albedo = vec3(.004, .011, .014);
  s.metalness = 0.;
  // the far sea is a mirror roughened by waves too small to see
  s.roughness = mix(.035, .2, smoothstep(40., 900., d));
  // light through the thin top of backlit crests
  float back = pow(max(dot(-s.view, uSunDir), 0.), 4.);
  float thin = smoothstep(.05, .4, vCrest);
  s.emission += uSunTint * vec3(.12, .32, .26) * back * thin * .05 * near;
}
