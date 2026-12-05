// Basalt shores of TRAPPIST-1e (pbr hook): dark rock with rusty dust on the
// flats, wet and darker near the waterline, fine relief from noise.
#include "noise"
void surface(inout Surface s) {
  vec3 p = s.position;
  float e = .08;
  float h0 = fbm(p.xz * .9) * .6 + vnoise(p * 3.1) * .25;
  float hx = fbm((p.xz + vec2(e, 0.)) * .9) * .6 + vnoise((p + vec3(e, 0., 0.)) * 3.1) * .25;
  float hz = fbm((p.xz + vec2(0., e)) * .9) * .6 + vnoise((p + vec3(0., 0., e)) * 3.1) * .25;
  vec3 n = normalize(s.normal - vec3(hx - h0, 0., hz - h0) / e * .35);
  s.normal = n;
  float flat_ = smoothstep(.72, .92, n.y);
  vec3 basalt = mix(vec3(.028, .026, .027), vec3(.05, .045, .044), vnoise(p * .7));
  vec3 dust = mix(vec3(.16, .07, .04), vec3(.22, .11, .06), vnoise(p.xz * 1.7));
  s.albedo = mix(basalt, dust, flat_ * (.6 + .4 * fbm(p.xz * .35)));
  float wet = 1. - smoothstep(.1, .9, p.y);
  s.albedo *= mix(1., .45, wet);
  s.roughness = mix(.78, .28, wet);
}
