// Morph background: A gives way to the swarm, B forms under it.
uniform sampler2D tA, tB;
uniform float uA, uB;

void main() {
  o = vec4(texture(tA, vUv).rgb * uA + texture(tB, vUv).rgb * uB, 1.);
}
