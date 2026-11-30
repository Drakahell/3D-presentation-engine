// Corona around a star in a world: soft glow plus radial streamers, computed
// from the view ray's closest approach to the star, hidden where something is
// in front of it. Composites over the world's colour (world.pass). Linear HDR.
#include "camera"
#include "noise"

uniform vec3 uStar;    // centre, world
uniform float uR;      // radius
uniform vec3 uColor;   // linear
uniform float uAmount;
uniform float uReach;  // falloff, in radii (bigger = wider corona)
uniform float uStreak;
uniform float uBase;   // 1: composite over the world's colour; 0: glow only (additive passes)

void main() {
  vec3 base = uBase > .5 ? texture(tScene, vUv).rgb : vec3(0.);
  vec3 rd = viewRay(vUv);
  vec3 oc = uStar - uCamPos;
  float b = dot(oc, rd);
  vec3 cp = uCamPos + rd * b;          // closest point to the centre on the ray
  float d = length(cp - uStar) / uR;   // in radii
  float h = max(d - 1., 0.);
  vec3 dir = normalize(cp - uStar + 1e-5);
  // streamers: noise on the direction only, so it streaks radially
  float s = fbm(dir * 2.6 + vec3(0., 0., uTime * .015)) * fbm(dir * 7.1 - vec3(uTime * .01));
  float glow = exp(-h * 9. / uReach) * .55 + exp(-h * 2.4 / uReach) * (.25 + uStreak * 1.6 * s * s);
  // hidden behind the star itself, and by anything nearer than the star's front
  float behind = smoothstep(1.02, .98, d);
  float occluded = step(sceneDist(vUv), b - uR * 1.05);
  glow *= (1. - behind) * (1. - occluded);
  o = vec4(base + uColor * glow * uAmount, 1.);
}
