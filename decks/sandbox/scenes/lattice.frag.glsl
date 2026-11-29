// Lattice: dots appear (beat 1), fold into rings (beat 2), light up (beat 3).
#include "color"
#include "hash"

uniform float uAppear, uWarp, uGlow, uExit;
uniform vec2 uMouse; // logical-space pointer, normalised to -0.5..0.5 height units

void main() {
  vec2 p = (gl_FragCoord.xy - .5 * uRes) / uRes.y;
  p *= 1. + .35 * uExit;
  float r = length(p);

  // Cartesian grid -> polar grid with a whole number of cells around the circle.
  const float CELLS = 18.;
  const float AROUND = 40.;
  vec2 polar = vec2(atan(p.y, p.x) / 6.2831853 * AROUND / CELLS, r);
  vec2 q = mix(p, polar, uWarp);
  q += (uMouse - p) * .04 * exp(-length(uMouse - p) * 6.);

  vec2 g = q * CELLS;
  vec2 id = floor(g);
  vec2 f = fract(g) - .5;
  float h = hash12(id + 7.);

  float delay = h * .55 + clamp(length(id) / CELLS, 0., 1.) * .35;
  float a = smoothstep(delay, delay + .3, uAppear * 1.25);
  float rad = (.05 + .17 * a) * (.75 + .25 * sin(uTime * 1.3 + h * 6.2831853));
  float d = length(f) - rad;
  float aa = fwidth(d) * .75;
  float dot_ = (1. - smoothstep(-aa, aa, d)) * a;

  vec3 cool = vec3(.10, .16, .55), warm = vec3(1., .42, .18);
  vec3 col = mix(cool, warm, smoothstep(-.7, .9, p.x + .25 * sin(uTime * .2 + p.y * 2.)));
  col *= 1. + 3. * uGlow * exp(-r * 2.6);

  vec3 c = vec3(.006, .007, .012) + col * dot_;
  c += col * uGlow * .22 * exp(-max(d, 0.) * 18.) * a;
  c *= 1. - .35 * dot(p, p);

  o = vec4(toSrgb(c), 1.);
}
