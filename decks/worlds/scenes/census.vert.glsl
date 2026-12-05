// Planets of the census, each on its own circular orbit about one shared
// centre (every system drawn on the same scale). aOrb: x = radius on the chart,
// y = phase, z = angular speed, w = tilt. aCls: x = class 0..4, y = size (stage
// px), z = reveal order 0..1.
precision highp float;
in vec3 position;
in vec4 aOrb;
in vec3 aCls;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform float uPx;
uniform float uTime;
uniform float uReveal;
uniform float uColour;          // 0 neutral .. 1 class colours
uniform float uFocus[5];        // per class emphasis (1 normal, <1 dimmed)
uniform vec3 uClass[5];         // linear class colours
out vec3 vCol;
void main() {
  float a = aOrb.y + aOrb.z * uTime;
  vec3 p = vec3(cos(a), 0., sin(a)) * aOrb.x;
  p.y = sin(a + aOrb.w * 7.) * aOrb.w * aOrb.x;
  vec4 vp = viewMatrix * modelMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * vp;
  float on = clamp((uReveal * 1.3 - aCls.z) / .3, 0., 1.);
  int c = int(aCls.x + .5);
  float f = uFocus[c];
  vec3 neutral = vec3(.75, .82, 1.);
  vCol = mix(neutral, uClass[c], uColour) * on * (.25 + .75 * f) * (.6 + .4 * f);
  float s = aCls.y * uPx * mix(.7, 1.15, f);
  gl_PointSize = max(s, 1.5) * 3.;
  vCol *= min(1., s * s / 2.25) * on;
  if (on <= 0.) gl_PointSize = 0.;
}
