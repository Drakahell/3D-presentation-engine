// Protostar particles. Disk grains: a diffuse cloud (uForm 0) that flattens
// into a Keplerian disk (uForm 1), inner grains orbiting faster, hotter near the
// star. Jet grains (aKind = 1): streams along both poles. Pure functions of the
// seed and uniforms (reproducible frames).
precision highp float;
#include "../lib/heat.glsl"

in vec3 position; // unused
in vec4 seed;
in float aKind;

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uForm;
uniform float uJet;
uniform float uIgnite;
uniform float uPx;

out vec3 vCol;

const float TAU = 6.2831853;

void main() {
  float t = uTime;
  vec3 p;
  vec3 col;
  float size;
  if (aKind < .5) {
    // disk radius: dense inside, a few grains far out
    float r = .25 + pow(seed.x, 1.6) * 2.5;
    float a0 = seed.y * TAU;
    float omega = .9 * pow(r, -1.5);
    // spiral structure: grains bunch along two arms
    float arm = sin(2. * (a0 - log(r) * 1.8)) * .5 + .5;
    float a = a0 + t * omega + arm * .15;
    float h = (seed.z - .5) * (.04 + .06 * r) * (1. + .5 * arm);
    vec3 disk = vec3(cos(a) * r, h, sin(a) * r);
    // the cloud before: a lumpy sphere, slowly turning
    vec3 dir = normalize(vec3(seed.z - .5, seed.w - .5, seed.y - .5) + 1e-3);
    float R = 1.2 + seed.x * 3.;
    float ca = t * .08;
    vec3 cloud = vec3(dir.x * cos(ca) - dir.z * sin(ca), dir.y, dir.x * sin(ca) + dir.z * cos(ca)) * R;
    p = mix(cloud, disk, uForm);
    float temp = clamp(1.05 - r * .32, 0., 1.) * mix(.5, 1., uForm) + uIgnite * .12;
    col = heat(temp) * (.3 + 1.2 * arm) * mix(.5, 1., uForm);
    col *= mix(.12, 1., pow(seed.w, 4.)) * .38;
    size = .012 + .02 * seed.w;
  } else {
    // jets: grains leave the poles and stream outwards, slightly flaring
    float life = fract(seed.x + t * (.18 + .12 * seed.y));
    float dirY = seed.z < .5 ? 1. : -1.;
    float y = life * 3.6 * uJet;
    float spread = .02 + y * .045;
    float a = seed.w * TAU;
    float knots = .6 + .4 * sin(y * 9. - t * 4.);
    p = vec3(cos(a) * spread * seed.y, y * dirY, sin(a) * spread * seed.y);
    col = vec3(.5, .68, 1.) * knots * (1. - life) * .7 * uJet;
    size = .015;
  }
  vec4 mv = viewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  float px = size * uPx / max(-mv.z, .1);
  gl_PointSize = clamp(px, 1., 8.);
  // tiny grains keep their brightness instead of shrinking below a pixel
  vCol = col * min(1., px);
}
