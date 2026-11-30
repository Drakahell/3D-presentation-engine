// Atmosphere halo: a slightly larger shell drawn additively (back faces), its
// glow strongest at the edge and on the side facing the star.
precision highp float;

in vec3 vN;
in vec3 vP;
in vec3 vLocal;
in vec2 vUv;
out vec4 o;

uniform vec3 cameraPosition;
uniform vec3 uSunPos;
uniform vec3 uColor;   // linear
uniform float uAmount;

void main() {
  vec3 n = normalize(vN);
  vec3 vd = normalize(cameraPosition - vP);
  vec3 l = normalize(uSunPos - vP);
  float edge = 1. - abs(dot(n, vd));          // back faces: 1 at the silhouette
  float glow = pow(edge, 6.) * 1.5 + pow(edge, 2.) * .08;
  float lit = smoothstep(-.4, .6, dot(-n, l));  // back face: -n points outward
  o = vec4(uColor * glow * (.15 + .85 * lit) * uAmount, 1.);
}
