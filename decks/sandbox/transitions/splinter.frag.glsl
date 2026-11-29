// Splinter shard surface: the old frame, lit as the shard turns, fading into B as it falls away.
precision highp float;
#include "color"

uniform sampler2D tA, tB;
uniform vec4 uView;

in vec2 vUv;
in vec3 vN;
in float vK;
out vec4 o;

void main() {
  vec3 n = normalize(vN) * (gl_FrontFacing ? 1. : -1.);
  vec3 a = toLin(texture(tA, vUv).rgb);
  vec3 l = normalize(vec3(-.4, .6, .7));
  float diff = .55 + .45 * max(dot(n, l), 0.);
  float glint = pow(max(dot(reflect(-l, n), vec3(0., 0., 1.)), 0.), 40.) * smoothstep(0., .15, vK);
  vec3 c = a * mix(1., diff, smoothstep(0., .2, vK)) + vec3(1., .9, .8) * glint * 1.2;
  // late in its fall a shard melts into what is behind it, so the run ends exactly on B
  vec2 suv = gl_FragCoord.xy / vec2(textureSize(tB, 0));
  vec3 b = toLin(texture(tB, suv).rgb);
  c = mix(c, b, smoothstep(.55, 1., vK));
  o = vec4(toSrgb(c), 1.);
}
