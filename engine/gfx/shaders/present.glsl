// Final output to the canvas. Input is display-referred (sRGB-encoded) colour
// in a half-float target at the render size; here it is brought to the canvas
// size, faded to black if asked and dithered to 8 bit.
//
// Below render scale 1 the upscale is edge-directed (in the manner of FSR 1's
// EASU, one pass): the luma gradients of the 2x2 texels around the pixel give
// an edge direction and how edge-like the area is; 12 texels are weighted by a
// Lanczos-2-like kernel stretched along the edge and narrowed across it, then
// clamped to the 2x2 texels' range so the negative lobes cannot ring. uSharpen
// adds clamped contrast on top (more at lower scales). At scale 1 it is a copy.
#include "dither"

uniform sampler2D tSrc;
uniform float uBlack;
uniform float uSharpen; // 0 = off
uniform float uUpscale; // 1 = source smaller than the canvas

float lumaOf(vec3 c) {
  return c.g + .5 * (c.r + c.b);
}

vec3 tap(ivec2 p, ivec2 hi) {
  return texelFetch(tSrc, clamp(p, ivec2(0), hi), 0).rgb;
}

// Direction and edge length contributed by one of the four inner texels:
// centre c, horizontal neighbours l/r, vertical u/d, bilinear weight w.
void edge(inout vec2 dir, inout float len, float w, float c, float l, float r, float u, float d) {
  float dx = r - l;
  float lx = abs(dx) / max(max(abs(r - c), abs(c - l)), 1e-5);
  float dy = d - u;
  float ly = abs(dy) / max(max(abs(d - c), abs(c - u)), 1e-5);
  dir += vec2(dx, dy) * w;
  lx = clamp(lx, 0., 1.);
  ly = clamp(ly, 0., 1.);
  len += (lx * lx + ly * ly) * w;
}

void accumulate(inout vec3 acc, inout float wsum, vec2 off, vec2 dir, vec2 len2, float lob, float clp, vec3 c) {
  // into the edge frame: x across the edge (kernel narrowed: sharp), y along it (widened: smooth)
  vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x))) * len2;
  float d2 = min(dot(v, v), clp);
  // Lanczos-2 approximation: (25/16 (2/5 x^2 - 1)^2 - 9/16) (lob x^2 - 1)^2
  float b = .4 * d2 - 1.;
  float a = lob * d2 - 1.;
  float w = (1.5625 * b * b - .5625) * (a * a);
  acc += c * w;
  wsum += w;
}

vec3 upscale(vec2 uv) {
  ivec2 size = textureSize(tSrc, 0);
  ivec2 hi = size - 1;
  vec2 p = uv * vec2(size) - .5;
  vec2 fp = floor(p);
  vec2 f = p - fp;
  ivec2 o = ivec2(fp);
  //    b c
  //  e f g h
  //  i j k l
  //    n o
  vec3 cb = tap(o + ivec2(0, -1), hi), cc = tap(o + ivec2(1, -1), hi);
  vec3 ce = tap(o + ivec2(-1, 0), hi), cf = tap(o, hi), cg = tap(o + ivec2(1, 0), hi), ch = tap(o + ivec2(2, 0), hi);
  vec3 ci = tap(o + ivec2(-1, 1), hi), cj = tap(o + ivec2(0, 1), hi), ck = tap(o + ivec2(1, 1), hi), cl = tap(o + ivec2(2, 1), hi);
  vec3 cn = tap(o + ivec2(0, 2), hi), co = tap(o + ivec2(1, 2), hi);
  float lb = lumaOf(cb), lc = lumaOf(cc), le = lumaOf(ce), lf = lumaOf(cf), lg = lumaOf(cg), lh = lumaOf(ch);
  float li = lumaOf(ci), lj = lumaOf(cj), lk = lumaOf(ck), ll = lumaOf(cl), ln = lumaOf(cn), lo = lumaOf(co);

  vec2 dir = vec2(0.);
  float len = 0.;
  edge(dir, len, (1. - f.x) * (1. - f.y), lf, le, lg, lb, lj);
  edge(dir, len, f.x * (1. - f.y), lg, lf, lh, lc, lk);
  edge(dir, len, (1. - f.x) * f.y, lj, li, lk, lf, ln);
  edge(dir, len, f.x * f.y, lk, lj, ll, lg, lo);

  // dir = the gradient, across the edge.
  float d2 = dot(dir, dir);
  dir = d2 < 1. / 32768. ? vec2(1., 0.) : dir * inversesqrt(d2);
  len = len * .5;
  len *= len;
  // Diagonal edges stretch further (the 2x2 footprint is longer that way).
  float stretch = 1. / max(abs(dir.x), abs(dir.y));
  vec2 len2 = vec2(1. + (stretch - 1.) * len, 1. - .5 * len);
  float lob = .5 - .29 * len; // flatter negative lobe in flat areas, stronger on edges
  float clp = 1. / lob;

  vec3 acc = vec3(0.);
  float wsum = 0.;
  accumulate(acc, wsum, vec2(0., -1.) - f, dir, len2, lob, clp, cb);
  accumulate(acc, wsum, vec2(1., -1.) - f, dir, len2, lob, clp, cc);
  accumulate(acc, wsum, vec2(-1., 0.) - f, dir, len2, lob, clp, ce);
  accumulate(acc, wsum, vec2(0., 0.) - f, dir, len2, lob, clp, cf);
  accumulate(acc, wsum, vec2(1., 0.) - f, dir, len2, lob, clp, cg);
  accumulate(acc, wsum, vec2(2., 0.) - f, dir, len2, lob, clp, ch);
  accumulate(acc, wsum, vec2(-1., 1.) - f, dir, len2, lob, clp, ci);
  accumulate(acc, wsum, vec2(0., 1.) - f, dir, len2, lob, clp, cj);
  accumulate(acc, wsum, vec2(1., 1.) - f, dir, len2, lob, clp, ck);
  accumulate(acc, wsum, vec2(2., 1.) - f, dir, len2, lob, clp, cl);
  accumulate(acc, wsum, vec2(0., 2.) - f, dir, len2, lob, clp, cn);
  accumulate(acc, wsum, vec2(1., 2.) - f, dir, len2, lob, clp, co);

  vec3 lo4 = min(min(cf, cg), min(cj, ck));
  vec3 hi4 = max(max(cf, cg), max(cj, ck));
  vec3 c = clamp(acc / max(wsum, 1e-5), lo4, hi4);
  if (uSharpen > 0.) {
    // Extra contrast against the bilinear value, adaptive: none where the 2x2 range is flat,
    // and never outside it.
    vec3 bil = mix(mix(cf, cg, f.x), mix(cj, ck, f.x), f.y);
    c = clamp(c + (c - bil) * uSharpen * 2., lo4, hi4);
  }
  return c;
}

void main() {
  vec3 c = uUpscale > .5 ? upscale(vUv) : texture(tSrc, vUv).rgb;
  c = clamp(c * (1. - uBlack), 0., 1.);
  vec3 d = dither8(c, gl_FragCoord.xy, uTime);
  // Keep pure white and pure black exact.
  if (all(greaterThan(c, vec3(.9985)))) d = vec3(1.);
  if (all(lessThan(c, vec3(.0015)))) d = vec3(0.);
  o = vec4(d, 1.);
}
