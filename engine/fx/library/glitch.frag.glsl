// Chromatic glitch: the old frame breaks up in horizontal bands that slip
// sideways, its colour channels part, macroblocks of a broken stream flash,
// rows flip to the next frame one by one, and the new frame settles with a few
// aftershocks. Everything changes in discrete steps (a stream decoding badly),
// seeded by the step number: a pure function of p.
#include "./cine.glsl"

uniform sampler2D tA, tB;
uniform float p;        // eased progress
uniform float uAmp;     // intensity
uniform float uFreq;    // band density
uniform float uSplit;   // channel separation
uniform float uBlocks;  // macroblock artefacts
uniform float uRate;    // pattern steps over the whole run
uniform float uSeed;

vec3 fetch(bool b, vec2 uv) {
  uv = clamp(uv, vec2(0.), vec2(1.));
  return b ? texture(tB, uv).rgb : texture(tA, uv).rgb;
}

void main() {
  vec2 uv = vUv;
  float asp = uRes.x / uRes.y;
  float step_ = floor(p * uRate);
  float s = step_ * 7.31 + uSeed * 19.7;
  // envelope: builds over A, peaks at the switch, decays over B with aftershocks
  float env = smoothstep(.02, .46, p) * (1. - smoothstep(.54, .9, p));
  env = env * env * (3. - 2. * env);
  float burst = env * mix(.35, 1., step(.3, hash11(s + 1.)));
  float k = burst * uAmp;

  // whole-frame jolt: a few steps jump vertically
  float jolt = step(.8, hash11(s + 3.)) * (hash11(s + 4.) - .5) * .06 * k;
  uv.y = fract(uv.y + jolt);

  // coarse bands of random heights: rows of a grid whose phase moves per step
  float nRows = 9. * uFreq;
  float rowF = uv.y * nRows + hash11(s + 5.) * 3.;
  float row = floor(rowF + .5 * sin(floor(rowF) * 3.1 + s));
  float hb = hash12(vec2(row, s));
  float slip = step(1. - .75 * k, hb); // more bands slip as it builds
  float sgn = hash12(vec2(row, s + 2.)) - .5;
  float shift = (sgn + .25 * sign(sgn)) * .2 * k * slip;
  // thin tears: single lines thrown far
  float line = floor(uv.y * uRes.y / 3.);
  float tear = step(1. - .06 * k, hash12(vec2(line, s + 9.)));
  shift += (hash12(vec2(line, s + 11.)) - .5) * .5 * tear * k;
  vec2 suv = vec2(uv.x + shift, uv.y);

  // which frame: each coarse band flips to B at its own (quantised) moment
  float pq = (step_ + .5) / uRate;
  float flip = .36 + .28 * hash12(vec2(row, uSeed + .5));
  bool useB = pq > flip;

  // macroblocks: 16 px tiles that show a wrong tile, the other frame or a stale colour
  vec2 tile = floor(gl_FragCoord.xy / (16. * max(1., uRes.y / 1080.)));
  // they come in clusters (a damaged run of the stream), mostly inside slipping bands
  vec2 cl = floor(tile / vec2(6., 2.));
  float cluster = step(1. - (.12 + .25 * slip) * k * uBlocks, hash12(cl + vec2(s * 1.3, 7.)));
  float blockOn = cluster * step(.35, hash12(tile + vec2(s, s * 1.7)));
  if (blockOn > .5) {
    float kind = hash12(tile + vec2(s + 3., 1.));
    if (kind < .4) suv += (hash22(tile + s) - .5) * vec2(.25, .05);       // a tile from elsewhere
    else if (kind < .7) useB = !useB;                                      // the other frame shows through
    else suv = (floor(suv * uRes / 16.) + .5) * 16. / uRes;                 // a stale flat tile
  }

  // channels part along the band's slip (and a little everywhere)
  float sep = (.004 + .03 * abs(shift) * 6. + .012 * slip) * k * uSplit;
  vec3 c;
  c.r = fetch(useB, suv + vec2(sep, 0.)).r;
  c.g = fetch(useB, suv).g;
  c.b = fetch(useB, suv - vec2(sep, sep * .3)).b;

  // stale tiles are posterised, slipped bands a little brighter, scanlines over all
  if (blockOn > .5) c = floor(c * 6.) / 6.;
  c *= 1. + .25 * slip * k;
  float scan = .5 + .5 * sin(gl_FragCoord.y * 3.14159 * .5);
  c *= 1. - .18 * k * scan;
  // a faint bright noise line where a tear is
  c += tear * k * .35 * vec3(.8, .9, 1.);
  o = vec4(clamp(c, 0., 1.), 1.);
}
