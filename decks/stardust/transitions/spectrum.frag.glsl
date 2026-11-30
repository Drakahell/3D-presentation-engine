// Spectrum: the frame goes through a spectroscope. Its colours are pulled
// apart sideways (red one way, violet the other) in horizontal bands until
// the frame is a rainbow crossed by dark absorption lines; then the bands
// close up again on the new frame.
#include "color"
#include "hash"

uniform sampler2D tA, tB;
uniform float p;
uniform float uLines[6]; // absorption line positions, 0..1 across the frame

// Rough visible spectrum, x 0 (red) .. 1 (violet). Linear light.
vec3 rainbow(float x) {
  vec3 c = clamp(vec3(
    1.5 - abs(x * 4. - 1.) ,
    1.5 - abs(x * 4. - 2.),
    1.5 - abs(x * 4. - 3.)), 0., 1.);
  c.r += .45 * smoothstep(.75, 1., x); // violet has some red
  return c * smoothstep(0., .06, x) * smoothstep(1., .9, x);
}

vec3 dispersed(sampler2D t, vec2 uv, float k, float band) {
  float s = k * (.06 + .05 * band);
  vec3 c;
  c.r = toLin(texture(t, uv + vec2(s, 0.)).rgb).r;
  c.g = toLin(texture(t, uv).rgb).g;
  c.b = toLin(texture(t, uv - vec2(s, 0.)).rgb).b;
  return c;
}

void main() {
  float bands = 14.;
  float bid = floor(vUv.y * bands);
  float bh = hash11(bid * 7.1);
  // each band moves on its own schedule
  float lag = bh * .2;
  float pa = clamp((p - lag) / .55, 0., 1.);
  float pb = clamp((p - .45 + lag) / .55, 0., 1.);
  float ka = pa * pa;
  float kb = (1. - pb) * (1. - pb);
  float side = mod(bid, 2.) * 2. - 1.;
  vec2 ua = vUv + vec2(side * ka * .08 * (.5 + bh), 0.);
  vec2 ub = vUv - vec2(side * kb * .08 * (.5 + bh), 0.);
  vec3 a = dispersed(tA, ua, ka, bh);
  vec3 b = dispersed(tB, ub, kb, bh);

  // the pure spectrum: brightness from the frame, colour from position
  float mid = 1. - abs(p - .5) * 2.;
  float sp = smoothstep(.45, 1., mid) * .8;
  vec3 src = p < .5 ? a : b;
  float lum = .35 + .65 * luma(src);
  vec3 spec = rainbow(vUv.x) * lum * .55;
  float lines = 1.;
  for (int i = 0; i < 6; i++) lines *= 1. - .92 * exp(-pow((vUv.x - uLines[i]) * uRes.x / 3.5, 2.));
  spec *= lines;

  vec3 c = mix(a, b, smoothstep(.42, .58, p));
  c = mix(c, spec, sp);
  // thin dark seams between the bands while they slide
  float seam = smoothstep(.0, .012, abs(fract(vUv.y * bands) - .5) * 2. - .97);
  float kv = p < .5 ? ka : kb;
  c *= 1. - .6 * seam * kv;
  o = vec4(toSrgb(c), 1.);
}
