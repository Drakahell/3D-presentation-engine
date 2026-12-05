// Screen-size markers at world points: thin rings around stars that have
// planets, and a reticle. `aMark`: x = radius (stage px), y = style
// (0 ring, 1 reticle with ticks), z = reveal delay 0..1 (staggers them).
precision highp float;
in vec3 position;
in vec3 aMark;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform float uPx;
uniform float uShow;     // 0..1 reveal
uniform float uFocus;    // reticle reveal
uniform float uSpin;
uniform float uTime;
uniform vec4 uAvoid;   // stage-space box (0..1, y down) where rings fade: the text column
out float vR;
out float vStyle;
out float vA;
out float vPx;
out float vPhase;
void main() {
  vec4 vp = viewMatrix * modelMatrix * vec4(position, 1.);
  gl_Position = projectionMatrix * vp;
  float k = aMark.y > .5 ? uFocus : clamp((uShow * 1.6 - aMark.z * .6), 0., 1.);
  k = k * k * (3. - 2. * k);
  vec2 sp = gl_Position.xy / gl_Position.w * vec2(.5, -.5) + .5;
  float inBox = step(uAvoid.x, sp.x) * step(sp.x, uAvoid.z) * step(uAvoid.y, sp.y) * step(sp.y, uAvoid.w);
  if (aMark.y < .5) k *= 1. - .85 * inBox;
  vA = k;
  vPhase = aMark.z * 37.7 + uTime * (.25 + fract(aMark.z * 13.1) * .5);
  float r = aMark.x * mix(1.8, 1., k);    // rings settle onto their star
  vR = r;
  vStyle = aMark.y;
  float px = (r + 14.) * 2. * uPx;
  gl_PointSize = px;
  vPx = px;
  if (k <= 0.) gl_PointSize = 0.;
}
