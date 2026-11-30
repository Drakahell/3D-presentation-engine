// Galaxy points: a star (additive light) or, with DUST, an absorbing grain
// (multiplied over the light). The disk turns with a flat rotation curve:
// angle = uSpin * t / r. aData: x = brightness, y = temperature, z = size, w = 1 for pink knots.
precision highp float;
#include "./heat.glsl"

in vec3 position;
in vec4 aData;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uSpin;
uniform float uPx;   // pixels per world unit at distance 1
uniform float uSize; // world size of a point
uniform float uI;
uniform float uNear; // points nearer than this fade out (the camera flies through the disk)

out vec3 vCol;

void main() {
  vec3 p = position;
  float a = uSpin * uTime / max(length(p.xz), 1.5);
  float c = cos(a), s = sin(a);
  p.xz = mat2(c, s, -s, c) * p.xz;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  float dist = max(-mv.z, 1e-4);
  float px = uSize * aData.z * uPx / dist;
  float near = smoothstep(uNear * .3, uNear, dist);
#ifdef DUST
  // dust sprites stay big and soft; the amount fades when they get tiny
  gl_PointSize = clamp(px, 1., 16.);
  vCol = vec3(.55, .62, .72) * aData.x * clamp(px / 3., 0., 1.) * near * uI;
#else
  // below ~1.2 px a point dims instead of shrinking (no shimmer)
  float dim = clamp(px / 1.2, 0., 1.);
  gl_PointSize = clamp(px, 1.2, 7.);
  vec3 col = aData.w > .5 ? vec3(1., .3, .5) * 1.4 : mix(heat(aData.y), vec3(1.), .2);
  vCol = col * aData.x * dim * near * uI;
#endif
}
