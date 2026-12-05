uniform sampler2D tA, tB;
uniform float k;
void main() { o = mix(texture(tA, vUv), texture(tB, vUv), k); }
