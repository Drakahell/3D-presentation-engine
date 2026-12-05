// Voyager transition: B opens from the dish's centre (uC, uv) in a soft circle
// of radius uR (frame heights), hidden behind the dish while it is small.
uniform sampler2D tA, tB;
uniform vec2 uC;
uniform float uR;
void main() {
  float asp = uRes.x / uRes.y;
  float d = length((vUv - uC) * vec2(asp, 1.));
  float k = 1. - smoothstep(uR - .12, uR, d);
  o = mix(texture(tA, vUv), texture(tB, vUv), k * step(1e-4, uR));
}
