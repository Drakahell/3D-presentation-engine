// Accrete: the old frame is wound into a vortex around the focus and falls in,
// reddening as it goes; a dark core swallows the centre; then the new frame
// unwinds out of it, with a hot ring at the boundary between the two.
#include "color"
#include "noise"

uniform sampler2D tA, tB;
uniform float p;
uniform vec2 uC;      // focus, uv
uniform float uTurns; // vortex strength
uniform vec3 uHot;    // ring colour (display-referred)

vec2 vortex(vec2 d, float k, float pull) {
  float r = length(d);
  // angular speed grows towards the centre (like an accretion disk)
  float a = k * uTurns * 6.2831853 / (1. + r * 6.);
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c) * d * (1. + pull);
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 d = (vUv - uC) * vec2(aspect, 1.);
  float r = length(d);
  float life = sin(3.14159 * p);

  // A: wound and pulled in (sampling outward = the image shrinks into the focus)
  float ka = smoothstep(0., .6, p);
  vec2 da = vortex(d, ka, ka * ka * 2.5);
  vec3 a = toLin(texture(tA, uC + da / vec2(aspect, 1.)).rgb);
  a *= mix(vec3(1.), vec3(1.25, .55, .35), ka); // redshift as it falls
  // B: unwinds out of the centre
  float kb = 1. - smoothstep(.4, 1., p);
  vec2 db = vortex(d, -kb, kb * kb * 3.);
  vec3 b = toLin(texture(tB, uC + db / vec2(aspect, 1.)).rgb);

  // the boundary: a ring that grows from the centre; B inside, A outside
  float R = smoothstep(.42, 1., p) * 2.2;
  float ragged = (fbmRing(atan(d.y, d.x), 2., p * 3.) - .5) * .12 * life;
  float inside = smoothstep(R + .02, R - .02, r + ragged) * smoothstep(0., .05, R);
  vec3 c = mix(a, b, inside);
  // the dark core while A falls in
  float core = smoothstep(.0, .3, p) * (1. - smoothstep(.45, .6, p));
  c *= 1. - core * smoothstep(.16 * core + .02, .0, r);
  // hot ring and a swirl of light at the event
  float ring = exp(-abs(r + ragged - R) * 55.) * step(.001, R) * life;
  float spiral = pow(.5 + .5 * sin(atan(d.y, d.x) * 3. + log(r + .01) * 6. - p * 12.), 6.) * exp(-r * 4.) * life;
  vec3 hot = toLin(uHot);
  c += hot * (ring * 2.4 + spiral * .35 * ka * (1. - inside));
  o = vec4(toSrgb(c), 1.);
}
