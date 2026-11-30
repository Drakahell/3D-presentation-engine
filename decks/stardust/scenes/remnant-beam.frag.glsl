// A pulsar's beam: an open cone from the star outwards (vLocal.y = distance
// along it, 0..uLen), brightest along its axis as seen, fading with distance.
// Additive, linear HDR.
precision highp float;

in vec3 vN;
in vec3 vP;
in vec3 vLocal;
in vec2 vUv;
out vec4 o;

uniform vec3 cameraPosition;
uniform vec3 uColor;
uniform float uI;
uniform float uLen;
uniform float uTime;

void main() {
  float t = clamp(abs(vLocal.y) / uLen, 0., 1.);
  vec3 vd = normalize(cameraPosition - vP);
  // a cone seen from the side: faces turned towards us are its middle
  float core = pow(abs(dot(normalize(vN), vd)), 2.);
  float fall = exp(-t * 2.6) * smoothstep(0., .04, t) * (1. - t);
  // particles streaming out along the beam
  float pulses = .75 + .25 * sin(t * 40. - uTime * 9.);
  o = vec4(uColor * core * fall * pulses * uI, 1.);
}
