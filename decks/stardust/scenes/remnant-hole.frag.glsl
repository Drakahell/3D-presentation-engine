// A black hole in the world: photons traced from the camera bend round the
// hole (acceleration -1.5 h² r / |r|⁵, Schwarzschild-like), cross the accretion
// disk (y = 0 in the hole's frame) — so its far side shows above and below the
// shadow — and finally sample the Milky Way panorama in their bent direction.
// Composites over the world's colour by uAmount. Units: horizon radius = uS world units.
#include "camera"
#include "noise"
#include "../lib/heat.glsl"

uniform vec3 uHole;   // centre, world
uniform float uS;     // world units per horizon radius
uniform float uAmount;
uniform float uDetail;
uniform sampler2D tSky;
uniform float uSkyI;

const float PI = 3.14159265;

// Disk emission where a photon crosses y = 0 at p (horizon units).
vec3 disk(vec3 p, vec3 rd, float tt) {
  float r = length(p.xz);
  if (r < 2.6 || r > 9.) return vec3(0.);
  float a = atan(p.z, p.x);
  float rot = tt * 3.6 * pow(r, -1.5);
  float n = fbmRing(a + rot, 3., r * 1.6) * .7 + .3;
  float T = pow(2.6 / r, .75);
  float edge = smoothstep(9., 6., r) * smoothstep(2.6, 3.1, r);
  // Doppler beaming: the side moving towards us is brighter and bluer
  vec3 v = normalize(vec3(-p.z, 0., p.x));
  float dop = 1. + .55 * dot(v, -rd);
  return heat(T * .85 * dop) * n * edge * T * 3.2 * dop * dop * dop;
}

vec3 sky(vec3 d) {
  vec2 uv = vec2(atan(d.z, d.x) / (2. * PI) + .5, asin(clamp(d.y, -1., 1.)) / PI + .5);
  vec3 c = textureLod(tSky, uv, 1.).rgb;
  return (c * c * 1.6 + c * .2) * uSkyI;
}

void main() {
  vec3 base = texture(tScene, vUv).rgb;
  if (uAmount <= 0.) {
    o = vec4(base, 1.);
    return;
  }
  vec3 rd = viewRay(vUv);
  vec3 pos = (uCamPos - uHole) / uS;
  vec3 col = vec3(0.);
  float alpha = 0.;
  vec3 h = cross(pos, rd);
  float h2 = dot(h, h);
  int steps = int(mix(70., 140., uDetail));
  float dt = 2.2 * length(pos) / float(steps);
  bool captured = false;
  for (int i = 0; i < 140; i++) {
    if (i >= steps) break;
    vec3 prev = pos;
    float r2 = dot(pos, pos);
    float st = dt * clamp(sqrt(r2) * .12, .15, 1.);
    rd += -1.5 * h2 * pos / pow(r2, 2.5) * st;
    pos += rd * st;
    if (dot(pos, pos) < 1.) {
      captured = true;
      break;
    }
    if (prev.y * pos.y < 0.) {
      vec3 hit = mix(prev, pos, prev.y / (prev.y - pos.y));
      vec3 e = disk(hit, normalize(rd), uTime);
      col += e * (1. - alpha);
      alpha += (1. - alpha) * clamp(dot(e, vec3(.33)) * .8, 0., 1.);
    }
  }
  if (!captured) col += sky(normalize(rd)) * (1. - alpha);
  o = vec4(mix(base, col, uAmount), 1.);
}
