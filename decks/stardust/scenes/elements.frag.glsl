// Periodic table cell: the top face glows in the colour of the element's
// origin with a bright rim; the sides are darker glass of the same colour.
// Unlit cells are dim slate. Linear HDR out.
precision highp float;

in vec3 vN;
in vec2 vUv;
in float vLit;
in float vKind;
in float vZ;
in float vH;
out vec4 o;

uniform vec3 uCol[7];
uniform float uTime;
uniform float uGrid;
uniform float uPopZ;
uniform float uPop;

void main() {
  int k = int(vKind + .5);
  vec3 col = uCol[k];
  float lit = vLit;
  float shimmer = .85 + .15 * sin(uTime * 1.3 + vZ * 1.7);
  vec2 e = min(vUv, 1. - vUv);
  float rim = smoothstep(.07, .0, min(e.x, e.y));
  vec3 dim = vec3(.035, .04, .055);
  vec3 c;
  if (vN.z > .5) {
    // the top face
    c = mix(dim, col * .32 * shimmer, lit);
    c += mix(vec3(.09, .1, .13), col * 1.3, lit) * rim;
    c += col * lit * (1. - lit) * 1.6;
  } else {
    // the sides: darker, lit a little from the upper left
    float side = .45 + .35 * dot(vN, normalize(vec3(-.5, .7, .3)));
    c = mix(dim * .7, col * .16, lit) * side;
    c += mix(vec3(.05), col * .6, lit) * rim * .5;
  }
  float gold = abs(vZ - uPopZ) < .5 ? uPop : 0.;
  c += col * gold * (.6 + .4 * sin(uTime * 3.)) * 1.2;
  o = vec4(c * uGrid, 1.);
}
