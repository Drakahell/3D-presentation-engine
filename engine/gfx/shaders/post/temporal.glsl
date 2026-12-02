// Temporal resolve (engine/gfx/temporal.ts): one new set of samples per frame
// is folded into a full-resolution history.
//
// The samples (tCur) are 1/n of the output size per axis. This frame, sample L
// was taken at output pixel L*n + uJit (uJit = cell inside the n x n block +
// a sub-pixel offset), so each output pixel is "hit" by an exact sample once
// every n*n frames and lives on its history in between (n = 1: plain TAA, every
// pixel hit every frame).
//
// History: rgb = linear colour, a = weight (samples averaged so far, capped at
// uMaxW live). A hit mixes the sample in with 1/weight; a pixel nobody has hit
// yet (weight 0) shows the current samples upsampled.
//
// Live (uConverge 0): the history is reprojected (REPROJECT: depth + uReproj,
// clip space now -> last frame), read with Catmull-Rom; a pixel hit this frame
// clips it to the current neighbourhood in YCoCg (mean ± uClamp·sigma) and
// blends on msaaEncode'd values so a lone bright sample cannot dominate: stable,
// but a highlight thinner than a pixel that only some jitter positions catch is
// smoothed away. Below full resolution a pixel without its own sample keeps its
// history unclipped while the camera is still (faint stars thinner than the
// sample spacing survive) and is clipped to the samples around it while the
// history moves (else it lags behind the pixels that just got theirs: a grid
// of n x n cells in motion). uClamp 0: no clip, a linear running mean like a converged
// capture (sub-pixel highlights keep their energy; what moves on its own ghosts).
// Converge (captures): no reprojection or clip, plain running mean in linear
// light, no cap: after N subframes the pixel is the exact mean of its samples.
#include "msaa"

uniform sampler2D tCur;
uniform sampler2D tHist;
uniform int uN;
uniform vec2 uJit;
uniform float uReset;
uniform float uConverge;
uniform float uMaxW;
uniform float uClamp;
uniform float uStill; // clip widening where the history did not move (1 = none)
#ifdef REPROJECT
uniform sampler2D tDepth;
uniform mat4 uReproj;
#endif

vec3 toYCoCg(vec3 c) {
  return vec3(.25 * c.r + .5 * c.g + .25 * c.b, .5 * c.r - .5 * c.b, -.25 * c.r + .5 * c.g - .25 * c.b);
}

vec3 fromYCoCg(vec3 c) {
  return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

vec3 sampleAt(ivec2 l, ivec2 hi) {
  return max(texelFetch(tCur, clamp(l, ivec2(0), hi), 0).rgb, vec3(0.));
}

/** Sample l, msaaEncode'd, in YCoCg. */
vec3 enc(ivec2 l, ivec2 hi) {
  return toYCoCg(msaaEncode(sampleAt(l, hi)));
}

/** Clip h (msaaEncode'd rgb) to the mean ± gam·sigma of five samples (enc). */
vec3 clipTo(float gam, vec3 h, vec3 c0, vec3 c1, vec3 c2, vec3 c3, vec3 c4) {
  vec3 m1 = (c0 + c1 + c2 + c3 + c4) * .2;
  vec3 m2 = (c0 * c0 + c1 * c1 + c2 * c2 + c3 * c3 + c4 * c4) * .2;
  vec3 sigma = sqrt(max(m2 - m1 * m1, vec3(0.)));
  vec3 ext = gam * sigma + 1e-4;
  vec3 v = toYCoCg(h) - m1;
  vec3 units = abs(v / ext);
  float k = max(units.x, max(units.y, units.z));
  return k > 1. ? fromYCoCg(m1 + v / k) : h;
}

// Catmull-Rom history in five bilinear taps (the four corner taps are dropped:
// their weight is tiny). Keeps a moving history sharp where bilinear would blur.
vec4 historyCR(vec2 uv) {
  vec2 size = vec2(textureSize(tHist, 0));
  vec2 p = uv * size - .5;
  vec2 c = floor(p) + .5;
  vec2 f = p - floor(p);
  vec2 w0 = f * (-.5 + f * (1. - .5 * f));
  vec2 w1 = 1. + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (.5 + f * (2. - 1.5 * f));
  vec2 w3 = f * f * (-.5 + .5 * f);
  vec2 w12 = w1 + w2;
  vec2 c0 = (c - 1.) / size;
  vec2 c3 = (c + 2.) / size;
  vec2 c12 = (c + w2 / w12) / size;
  vec4 r = texture(tHist, vec2(c12.x, c0.y)) * (w12.x * w0.y)
         + texture(tHist, vec2(c0.x, c12.y)) * (w0.x * w12.y)
         + texture(tHist, c12) * (w12.x * w12.y)
         + texture(tHist, vec2(c3.x, c12.y)) * (w3.x * w12.y)
         + texture(tHist, vec2(c12.x, c3.y)) * (w12.x * w3.y);
  float wsum = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return r / wsum;
}

void main() {
  ivec2 P = ivec2(gl_FragCoord.xy);
  ivec2 hi = textureSize(tCur, 0) - 1;
  float n = float(uN);
  // this pixel's centre on the sample grid (sample L sits at L*n + uJit)
  vec2 g = (vec2(P) + .5 - uJit) / n;
  ivec2 L = ivec2(floor(g + .5));
  vec2 d = vec2(P) + .5 - (vec2(L) * n + uJit);
  bool hit = abs(d.x) < .5 && abs(d.y) < .5;
  vec3 cur = sampleAt(L, hi);

  // ---- history ----
  vec4 hist = vec4(0.);
  float moved = 0.; // how far the history moved under this pixel, output pixels
  if (uReset < .5) {
    if (uConverge > .5) {
      hist = texelFetch(tHist, P, 0);
    } else {
      vec2 uv = (vec2(P) + .5) / vec2(textureSize(tHist, 0));
#ifdef REPROJECT
      float z = texelFetch(tDepth, P, 0).r;
      vec4 q = uReproj * vec4(vec3(uv, z) * 2. - 1., 1.);
      uv = q.xy / q.w * .5 + .5;
      if (q.w > 0. && all(greaterThanEqual(uv, vec2(0.))) && all(lessThanEqual(uv, vec2(1.)))) {
        moved = length(uv * vec2(textureSize(tHist, 0)) - (vec2(P) + .5));
        hist = historyCR(uv);
        hist.rgb = max(hist.rgb, vec3(0.));
        hist.a = texture(tHist, uv).a; // weights do not ring
      }
#else
      hist = texelFetch(tHist, P, 0);
#endif
    }
  }

  float w = hist.a;
  if (w <= 0.) {
    // nothing yet: the current samples, upsampled (bilinear between sample positions)
    vec3 up = hit ? cur : max(texture(tCur, (g + .5) / vec2(hi + 1)).rgb, vec3(0.));
    o = vec4(up, hit ? 1. : 0.);
    return;
  }

  if (uConverge > .5) {
    if (!hit) {
      o = hist;
      return;
    }
    float w2 = w + 1.;
    o = vec4(mix(hist.rgb, cur, 1. / w2), w2);
    return;
  }

  // ---- live: clip the history to what the samples around it say ----
  // Only where this pixel's own sample arrived: below full resolution the
  // neighbours were taken at other pixels and would erase anything thinner
  // than the sample spacing (faint stars); a pixel waits at most n*n frames.
  if (!hit) {
    // ...unless the history moved (camera motion, REPROJECT): then these pixels would only
    // resample their neighbours' history until their own sample arrives, and stand out against
    // the pixels that just got theirs (a grid of n x n cells in motion). Clip it to the samples
    // around the pixel: fine detail between samples is lost only while the camera moves.
    if (moved > .05 && uClamp > 0.) {
      ivec2 B = ivec2(floor(g));
      vec3 hc = clipTo(uClamp, msaaEncode(hist.rgb), enc(B, hi), enc(B + ivec2(1, 0), hi), enc(B + ivec2(0, 1), hi), enc(B + ivec2(1, 1), hi), enc(L, hi));
      o = vec4(msaaDecode(clamp(hc, 0., 1.)), hist.a);
      return;
    }
    o = hist;
    return;
  }
  float w2 = min(w + 1., uMaxW);
  if (uClamp <= 0.) {
    // no clip: plain accumulation in linear light, like a converged capture (keeps
    // sub-pixel highlights at full energy; anything that moves on its own ghosts)
    o = vec4(mix(hist.rgb, cur, 1. / w2), w2);
    return;
  }
  // uStill > 1 (held shots): where the history did not move, a clip uStill times wider and a
  // blend in linear light keep highlights thinner than a pixel that only some jitter positions
  // catch (the plain clip erases them: the current samples around do not show them); content
  // that changes on its own under a still camera ghosts more
  float still = 0.;
#ifdef REPROJECT
  if (uStill > 1.) still = 1. - smoothstep(.05, .5, moved);
#endif
  // the sample and its four neighbours (a 3x3 box costs twice as much for the same clip)
  vec3 h = clipTo(uClamp * mix(1., uStill, still), msaaEncode(hist.rgb), enc(L, hi), enc(L + ivec2(1, 0), hi), enc(L + ivec2(-1, 0), hi), enc(L + ivec2(0, 1), hi), enc(L + ivec2(0, -1), hi));
  vec3 blended = msaaDecode(clamp(mix(h, msaaEncode(cur), 1. / w2), 0., 1.));
  vec3 linear = mix(msaaDecode(clamp(h, 0., 1.)), cur, 1. / w2);
  o = vec4(mix(blended, linear, still), w2);
}
