// Resolved stars as points. `aStar`: x = flux (linear, 1 = a bright star),
// y = seed. Far stars (uFar = 1) sit on a sphere around the camera; near ones
// are real 3D positions (parallax). A point never gets smaller than ~1.6 px:
// below that its light is spread over the bigger disc (same total energy), so
// faint stars stay round and steady instead of flickering.
precision highp float;
in vec3 position;
in vec3 color;
in vec2 aStar;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform float uPx;      // pixels per stage pixel (render height / 1080)
uniform float uFar;
uniform float uGain;
uniform float uSize;    // disc size of a flux-1 star, stage px
uniform float uTime;
uniform float uTwinkle;
out vec3 vCol;
out float vSharp;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.);
  vec4 vp = viewMatrix * wp;
  if (uFar > .5) vp = vec4(mat3(viewMatrix) * normalize(position) * 1000., 1.);
  gl_Position = projectionMatrix * vp;
  if (uFar > .5) gl_Position.z = gl_Position.w * .99998;
  float flux = aStar.x;
  // apparent size grows slowly with flux (the eye and a lens both do this)
  float s = uSize * pow(flux, .35) * uPx;
  float tw = 1. + uTwinkle * .25 * sin(uTime * (2. + 5. * aStar.y) + aStar.y * 40.);
  float px = max(s, 1.6);
  // energy kept when the disc is clamped
  float e = flux * uGain * tw * (s * s) / (px * px);
  gl_PointSize = px * 2.5;               // the sprite holds a core and a soft wing
  vCol = color * e;
  vSharp = px;
}
