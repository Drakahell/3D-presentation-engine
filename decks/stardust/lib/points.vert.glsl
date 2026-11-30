// Star points in 3D: size falls off with distance (in pixels), a gentle
// twinkle, colour per star. `aData`: x = brightness, y = temperature 0..1, z = twinkle phase.
precision highp float;
#include "./heat.glsl"

in vec3 position;
in vec3 aData;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uPx;    // pixels per world unit at distance 1 (render height / (2 tan(fov/2)))
uniform float uSize;  // world size of a star
uniform float uI;

out vec3 vCol;

void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.);
  gl_Position = projectionMatrix * mv;
  float dist = max(-mv.z, 1e-3);
  float px = uSize * uPx / dist * (.6 + 1.4 * aData.x);
  float tw = .8 + .2 * sin(uTime * (1. + 2. * aData.z) + aData.z * 40.);
  // below ~1.5 px a star cannot shrink further: it dims instead (no flicker)
  float dim = clamp(px / 1.5, 0., 1.);
  gl_PointSize = max(px, 1.5) * 3.;
  vCol = mix(heat(.35 + .6 * aData.y), vec3(1.), .25) * aData.x * dim * dim * tw * uI;
}
