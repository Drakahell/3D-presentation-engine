// The sky: an equirectangular panorama (galactic coordinates) on a sphere
// around the camera. Linear HDR out.
precision highp float;

in vec3 vN;
in vec3 vP;
in vec3 vLocal;
in vec2 vUv;
out vec4 o;

uniform vec3 cameraPosition;
uniform sampler2D uSky;
uniform mat3 uRot;
uniform float uI;

const float PI = 3.14159265;

void main() {
  vec3 d = uRot * normalize(vP - cameraPosition);
  vec2 uv = vec2(atan(d.z, d.x) / (2. * PI) + .5, asin(clamp(d.y, -1., 1.)) / PI + .5);
  // derivatives without the jump where the longitude wraps (no seam line)
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  if (abs(dx.x) > .5) dx.x -= sign(dx.x);
  if (abs(dy.x) > .5) dy.x -= sign(dy.x);
  vec3 c = textureGrad(uSky, uv, dx, dy).rgb;
  // lift the faint band a little, keep the black black
  c = c * c * 1.6 + c * .2;
  o = vec4(c * uI, 1.);
}
