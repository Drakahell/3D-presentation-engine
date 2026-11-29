uniform sampler2D tA, tB;
uniform float p;

void main() {
  o = vec4(mix(texture(tA, vUv).rgb, texture(tB, vUv).rgb, p), 1.);
}
