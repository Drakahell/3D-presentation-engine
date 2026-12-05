// The sky of TRAPPIST-1e (linear HDR): a dusky atmosphere lit by a red dwarf
// that hangs just over the horizon. Deep violet overhead, a mauve ring at the
// horizon, an orange glow round the star (forward scattering), the star's disc
// (2.2° across: four times the Sun's from Earth) reddened at its lower edge.
precision highp float;
in vec3 vDir;
out vec4 o;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunSize;     // angular radius (rad)
uniform float uDisc;        // disc brightness
uniform float uTime;

#include "noise"

void main() {
  vec3 d = normalize(vDir);
  float el = d.y;
  float mu = dot(d, uSunDir);
  // the air: thicker towards the horizon
  float h = clamp(el, -.2, 1.);
  float horizon = exp(-max(h, 0.) * 9.);
  vec3 zenith = vec3(.006, .006, .022);
  vec3 band = vec3(.06, .03, .045);
  vec3 c = mix(zenith, band, horizon);
  // forward scattering round the star, wider along the horizon
  float ang = acos(clamp(mu, -1., 1.));
  float glow = exp(-ang * 2.6) * .12 + exp(-ang * 10.) * .5 + exp(-ang * 45.) * 2.2;
  float azi = length(d.xz) > 0. ? dot(normalize(d.xz), normalize(uSunDir.xz)) : 0.;
  float skirt = exp(-max(h, 0.) * 16.) * pow(max(azi, 0.), 4.) * .5;
  c += uSunColor * (glow * mix(.6, 1., horizon) + skirt) * .1;
  // thin high cloud streaks catching the light
  vec2 cp = d.xz / max(d.y + .08, .02) * .6;
  float cloud = smoothstep(.55, .9, fbm(cp * vec2(1., 3.) + vec2(uTime * .004, 0.))) * smoothstep(.0, .12, el) * (1. - smoothstep(.35, .7, el));
  c += uSunColor * cloud * (.02 + .25 * exp(-ang * 3.)) * .35;
  // the star's disc: limb-darkened, the lower rim dimmed and reddened by the long path through the air
  float r = ang / uSunSize;
  float disc = 1. - smoothstep(.96, 1.02, r);
  float limb = pow(max(1. - r * r, 0.), .35);
  float extinction = smoothstep(-.005, .05, el);
  c += uSunColor * disc * limb * uDisc * mix(.25, 1., extinction) * mix(vec3(1., .55, .45), vec3(1.), extinction);
  // under the horizon (hidden by the sea, seen only at its edge)
  c = mix(c, band * .6, smoothstep(0., -.03, el));
  o = vec4(c, 1.);
}
