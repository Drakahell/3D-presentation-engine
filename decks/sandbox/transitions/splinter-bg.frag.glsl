// Splinter background: the next scene, dim and slightly zoomed at first.
uniform sampler2D tB;
uniform float p;

void main() {
  float k = smoothstep(.1, 1., p);
  vec2 uv = .5 + (vUv - .5) * (1. - .04 * (1. - k));
  o = vec4(texture(tB, uv).rgb * mix(.25, 1., k), 1.);
}
