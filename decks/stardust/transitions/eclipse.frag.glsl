// Eclipse: a dark disc glides in across the frame and grows until it covers
// everything (totality); a corona of streamers flares round its edge, a bead
// of light flashes at second contact; the scene behind it has changed when the
// disc glides away.
#include "color"
#include "noise"

uniform sampler2D tA, tB;
uniform float p;
uniform vec2 uFrom, uTo;  // disc centre path, frame-height units from the frame centre
uniform vec3 uCorona;     // corona colour (display-referred)

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 q = (vUv - .5) * vec2(aspect, 1.);
  float cover = length(vec2(aspect, 1.)) * .5 + .05; // radius that hides the whole frame
  // the disc moves along its path and swells to totality in the middle
  float bump = sin(3.14159 * p);
  vec2 c0 = mix(uFrom, uTo, smoothstep(0., 1., p));
  float R = mix(.18, cover + length(c0) + .02, smoothstep(.3, .97, bump * bump));
  vec2 d = q - c0;
  float r = length(d);
  float a = atan(d.y, d.x);

  vec3 scene = p < .5 ? toLin(texture(tA, vUv).rgb) : toLin(texture(tB, vUv).rgb);
  float aa = 2. / uRes.y;
  float disc = smoothstep(R + aa, R - aa, r);
  // earthshine: the disc is not perfectly black
  vec3 c = mix(scene * (1. - .25 * bump), vec3(.006, .007, .012), disc);

  // corona: soft glow and streamers outside the edge, strongest near totality
  float h = max(r - R, 0.);
  float streak = fbmRing(a, 5., h * 6. - p * 2.) * fbmRing(a, 13., 4. + p);
  float glow = exp(-h * 14.) * .7 + exp(-h * 4.) * streak * 1.2;
  vec3 col = toLin(uCorona);
  c += col * glow * (1. - disc) * bump * 1.4;
  // the inner rim
  c += vec3(1., .95, .9) * exp(-abs(r - R) * 400.) * bump * .8;
  // diamond ring: a bead of light at the point the disc is about to cover
  vec2 dir = normalize(uTo - uFrom + 1e-4);
  vec2 bead = c0 - dir * R;
  float bd = length(q - bead);
  float diamond = exp(-pow((p - .3) * 14., 2.)) + exp(-pow((p - .7) * 14., 2.));
  c += vec3(1., .97, .9) * diamond * (.004 / (bd + .004) + exp(-bd * bd * 2000.) * 3.);
  o = vec4(toSrgb(c), 1.);
}
