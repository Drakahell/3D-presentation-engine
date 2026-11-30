// Periodic table cells: one instanced box per element (the box's back face at
// z = 0, depth 1). A cell rises when its origin lights up and pops as it does;
// uPop raises one extra cell (gold, at the end).
precision highp float;

in vec3 position;
in vec3 normal;
in vec2 uv;
in vec2 aCell;   // table position, world units (centre)
in float aKind;  // origin index
in float aZ;     // atomic number

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uLit[7];
uniform float uGrid;  // the table fades in, 0..1
uniform float uPop;   // gold's extra lift
uniform float uPopZ;  // which element pops

out vec3 vN;
out vec2 vUv;
out float vLit;
out float vKind;
out float vZ;
out float vH;

void main() {
  int k = int(aKind + .5);
  float lit = uLit[k];
  float flare = lit * (1. - lit) * 4.;
  float pop = abs(aZ - uPopZ) < .5 ? uPop : 0.;
  float h = (.06 + .3 * lit + .25 * flare + .9 * pop) * uGrid;
  vec3 p = vec3(position.xy + aCell, position.z * h);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
  vN = normal;
  vUv = uv;
  vLit = lit;
  vKind = aKind;
  vZ = aZ;
  vH = h;
}
