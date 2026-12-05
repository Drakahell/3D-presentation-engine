// Scattered sunlight in a camera that looks back almost at the Sun (as on the
// Voyager frame): long, nearly parallel bands of light fanning from a source
// just outside the frame, with faint colour fringes. One band is centred on
// the Earth (uEarth) so the dot sits in a ray of sunlight. Linear HDR, additive.
precision highp float;
#include "noise"
in vec2 vNdc;
out vec4 o;
uniform vec2 uSource;   // ndc, off-frame
uniform vec2 uEarth;    // ndc
uniform float uAspect;
uniform float uAmount;
uniform float uTime;

void main() {
  vec2 p = vNdc * vec2(uAspect, 1.);
  vec2 s = uSource * vec2(uAspect, 1.);
  vec2 e = uEarth * vec2(uAspect, 1.);
  vec2 d = p - s;
  float dist = length(d);
  float a = atan(d.y, d.x);
  vec2 de = e - s;
  float ae = atan(de.y, de.x);
  // the bands: noise over the angle, sharpened; the Earth's own band
  float bands = pow(vnoise(vec2(a * 46., 3.1)), 3.) * .7 + pow(vnoise(vec2(a * 17. + 4., 8.)), 2.) * .5;
  float mine = exp(-pow((a - ae) * 55., 2.)) * 1.6;
  float b = bands + mine;
  // they fade away from the source, with grain along their length
  float fall = exp(-dist * .4) * (.75 + .25 * vnoise(vec2(a * 300., dist * 3. - uTime * .05)));
  // colour: warm brown-orange, fringed with violet and teal at their edges
  float fr = vnoise(vec2(a * 46. + .6, 3.1)) - vnoise(vec2(a * 46. - .6, 3.1));
  vec3 col = vec3(.62, .4, .28) + vec3(-.12, .05, .22) * fr * 2.;
  vec3 c = col * b * fall * uAmount * .14;
  // the glare round the source itself
  c += vec3(1., .78, .55) * exp(-dist * 2.2) * uAmount * .05;
  o = vec4(max(c, 0.), 1.);
}
