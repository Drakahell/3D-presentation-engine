// Disintegrate, object grains: points sampled on the surface of A's subject
// ('mesh' handoff), in its world; they burst outwards from its centre, drift
// and fall apart before the frame around them goes. Coloured from A's frame
// where they sat.
precision highp float;
precision highp sampler2D;
#include "hash"
#include "noise"

in vec3 position; // unused

uniform sampler2D tPos, tA;
uniform mat4 uModel, uVP;
uniform vec3 uCentre, uDriftW;
uniform float uP, uStart, uLife, uSpread, uPxW, uSeed;

out vec3 vCol;
out float vA;

void main() {
  int i = gl_VertexID;
  int w = textureSize(tPos, 0).x;
  vec3 p0 = (uModel * vec4(texelFetch(tPos, ivec2(i % w, i / w), 0).xyz, 1.)).xyz;
  float h = hash11(float(i) * .173 + uSeed);
  float age = (uP - (uStart + h * .12)) / uLife;
  vec4 c0 = uVP * vec4(p0, 1.);
  if (age <= 0. || age >= 1. || c0.w <= 1e-4) {
    gl_Position = vec4(2., 2., 2., 1.);
    gl_PointSize = 0.;
    vA = 0.;
    vCol = vec3(0.);
    return;
  }
  vec3 out_ = normalize(p0 - uCentre + 1e-5);
  vec3 n = vec3(vnoise(p0 * 3. + uSeed), vnoise(p0 * 3. + 9.), vnoise(p0 * 3. + 17.)) - .5;
  vec3 p = p0 + (out_ * uSpread * (.5 + h) + n * uSpread) * age + uDriftW * age * age;
  vec4 c = uVP * vec4(p, 1.);
  gl_Position = c;
  gl_PointSize = clamp(uPxW / max(c.w, 1e-3) * (1. - .5 * age), 1., 24.);
  vCol = texture(tA, clamp(c0.xy / c0.w * .5 + .5, 0., 1.)).rgb;
  vA = (1. - smoothstep(.6, 1., age)) * step(1e-4, c.w);
}
