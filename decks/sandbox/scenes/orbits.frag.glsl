// Orbits: one body appears (beat 1), sheds seven moons (beat 2), they fuse into a ring (beat 3).
#include "color"
#include "sdf"

uniform sampler2D uPalette;
uniform float uIn, uSplit, uRing, uEnter;

void main() {
  vec2 p = (gl_FragCoord.xy - .5 * uRes) / uRes.y;
  p *= 1.25 - .25 * uEnter;

  float core = .2 * uIn * (1. - .45 * uSplit) * (1. - .7 * uRing);
  float d = sdCircle(p, core);

  float R = mix(0., .3, uSplit) + .04 * uRing;
  float k = mix(.08, .22, uRing);
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float on = smoothstep(fi / 7. * .7, fi / 7. * .7 + .3, uSplit);
    float ang = fi / 7. * 6.2831853 + uTime * (.25 + .15 * uRing);
    vec2 c = R * vec2(cos(ang), sin(ang));
    float size = .075 * on * (1. - .25 * uRing);
    d = smin(d, sdCircle(p - c, size), k * on + 1e-3);
  }
  d = mix(d, abs(length(p) - R) - .035, uRing * .8);

  float aa = fwidth(d);
  float fill = 1. - smoothstep(-aa, aa, d);
  float depth = clamp(-d * 6., 0., 1.);
  vec3 body = toLin(texture(uPalette, vec2(.35 + .6 * depth, .5)).rgb);
  vec3 rim = toLin(texture(uPalette, vec2(.95, .5)).rgb) * exp(-abs(d) * 90.);
  vec3 bg = toLin(texture(uPalette, vec2(.02, .5)).rgb) * (1. - .6 * length(p));
  vec3 halo = toLin(texture(uPalette, vec2(.6, .5)).rgb) * .25 * exp(-max(d, 0.) * 9.) * uIn;

  vec3 c = mix(bg + halo, body, fill) + rim * .8 * uIn;
  o = vec4(toSrgb(c), 1.);
}
