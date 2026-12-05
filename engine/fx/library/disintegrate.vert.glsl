// Disintegrate grains. Vertex k < N is a cell of A's frame leaving when its
// place opens; k >= N a cell of B's frame arriving when its place closes. All
// from gl_VertexID: no per-grain data on the CPU. A grain flies along the
// drift, swirls about the origin and is stirred by noise; B's grains do the
// same motion into their places (the flow keeps its direction).
precision highp float;
precision highp sampler2D;
#include "./disintegrate-front.glsl"

in vec3 position; // unused

uniform sampler2D tA, tB;
uniform float uP, uCols, uRows, uN, uLife;
uniform vec2 uDrift;   // aspect space at the end of a flight
uniform float uSwirl, uTurb, uPx;

out vec3 vCol;
out float vA;

vec2 flight(vec2 q, vec2 cq, float age, vec2 h, float s) {
  vec2 d = uDrift * (age * age * .8 + age * .2) * (.6 + .8 * h.x);
  vec2 t = vec2(fbm(vec3(q * 4., age * 2. + s)), fbm(vec3(q * 4. + 7.1, age * 2. + s))) - .5;
  float a = uSwirl * age * (.4 + h.y);
  vec2 r = q - cq;
  vec2 sw = mat2(cos(a), sin(a), -sin(a), cos(a)) * r - r;
  return d + t * uTurb * age + sw;
}

void main() {
  int id = gl_VertexID;
  bool isB = id >= int(uN);
  int i = isB ? id - int(uN) : id;
  int cols = int(uCols);
  vec2 cell = vec2(float(i % cols), float(i / cols));
  vec2 uv = (cell + .5) / vec2(uCols, uRows);
  float age = isB ? (arriveB(uv) - uP) / uLife : (uP - departA(uv)) / uLife;
  if (age <= 0. || age >= 1.) {
    gl_Position = vec4(2., 2., 2., 1.);
    gl_PointSize = 0.;
    vA = 0.;
    vCol = vec3(0.);
    return;
  }
  vec2 h = hash22(cell * 1.37 + (isB ? 91. : 0.) + uSeed);
  vec2 q = (uv - .5) * vec2(uAsp, 1.);
  vec2 cq = (uC - .5) * vec2(uAsp, 1.);
  vec2 off = flight(q, cq, age, h, uSeed + (isB ? 5. : 0.));
  if (isB) off = -off;
  vec2 pq = q + off;
  gl_Position = vec4(pq.x / uAsp * 2., pq.y * 2., 0., 1.);
  gl_PointSize = max(1., uPx * (1. - .6 * age));
  vCol = isB ? texture(tB, uv).rgb : texture(tA, uv).rgb;
  vA = 1. - smoothstep(.65, 1., age);
}
