// Pixelate: the old frame breaks into blocks that grow to `uMax` pixels; each
// block flips to the next scene at its own moment (later farther from the
// point, with a hash), the colours lean towards a palette while blocky, and
// the blocks shrink back to pixels of the new frame.
#include "hash"

uniform sampler2D tA, tB; // mipmapped
uniform float p;
uniform vec2 uC;
uniform float uMax;
uniform vec3 uPal[5];
uniform float uPalN, uQuant;

void main() {
  float k = 1. - abs(p * 2. - 1.);
  float bs = max(1., floor(exp2(log2(uMax) * smoothstep(0., 1., k)) + .5));
  vec2 cell = floor(vUv * uRes / bs);
  vec2 cuv = (cell + .5) * bs / uRes;
  float dist = length((cuv - uC) * vec2(uRes.x / uRes.y, 1.));
  float h = hash12(cell + vec2(bs * 7.31, bs * 1.7));
  float sw = step(.5, smoothstep(.35, .65, p + (h - .5) * .2 - (dist - .6) * .25));
  float lod = log2(bs);
  vec3 c = mix(textureLod(tA, cuv, lod).rgb, textureLod(tB, cuv, lod).rgb, sw);
  if (uPalN > .5) {
    vec3 best = c;
    float bd = 1e9;
    for (int i = 0; i < 5; i++) {
      if (float(i) >= uPalN) break;
      float dd = dot(c - uPal[i], c - uPal[i]);
      if (dd < bd) { bd = dd; best = uPal[i]; }
    }
    c = mix(c, best, uQuant * smoothstep(.3, 1., k));
  }
  // a dark seam between blocks while they are big
  vec2 f = fract(vUv * uRes / bs);
  float seam = smoothstep(3., 6., bs) * (1. - smoothstep(0., 1.5 / bs, min(min(f.x, f.y), min(1. - f.x, 1. - f.y))));
  o = vec4(c * (1. - .35 * seam), 1.);
}
