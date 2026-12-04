// Liquid, composite: the ink field is the mask of the next scene; its edge
// refracts both frames and carries a wet sheen tinted by the next scene.
#include "./common.glsl"

uniform sampler2D tA, tB, tState;
uniform float p;
uniform vec3 uTint;

void main() {
  vec2 px = 1. / vec2(textureSize(tState, 0));
  float ink = texture(tState, vUv).r;
  float m = clamp(ink + smoothstep(.6, 1., p) * 1.1, 0., 1.);
  float mask = smoothstep(.42, .58, m);
  vec2 g = vec2(texture(tState, vUv + vec2(px.x, 0.)).r - texture(tState, vUv - vec2(px.x, 0.)).r,
                texture(tState, vUv + vec2(0., px.y)).r - texture(tState, vUv - vec2(0., px.y)).r);
  float rim = 1. - abs(mask * 2. - 1.);
  vec3 a = toLin(texture(tA, vUv - g * .02).rgb);
  vec3 b = toLin(texture(tB, vUv + g * .04 * rim).rgb);
  vec3 c = mix(a, b, mask);
  vec3 n = normalize(vec3(-g * 5., 1.));
  float spec = pow(max(dot(reflect(normalize(vec3(.35, -.55, -1.)), n), vec3(0., 0., 1.)), 0.), 30.);
  c += (uTint * .3 + spec * .8) * rim;
  c = mix(toLin(texture(tA, vUv).rgb), c, smoothstep(0., .03, p));
  c = mix(c, toLin(texture(tB, vUv).rgb), smoothstep(.94, 1., p));
  o = vec4(toSrgb(c), 1.);
}
