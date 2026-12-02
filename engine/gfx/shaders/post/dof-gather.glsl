// Depth of field, step 2 (half resolution): scatter-as-gather on a golden-angle
// spiral. A sample counts where its own circle reaches this pixel; one behind
// the pixel may blur over it only as far as the pixel itself is blurred, so a
// sharp subject keeps its edge while the background melts and a blurred
// foreground spreads over it. Bright samples stay bright: highlights become
// bokeh discs.
// Output: rgb = blurred colour; a = how blurred this pixel ends up (its own
// circle, or a nearer one that covers it), half-resolution pixels.
#include "hash"

uniform sampler2D tCoc; // rgb, signed coc
uniform float uMaxCoc;
uniform float uSamples;
uniform float uFrame;

const int MAX_SAMPLES = 48;

void main() {
  vec4 c = textureLod(tCoc, vUv, 0.);
  float cc = c.a;
  vec3 acc = c.rgb;
  float tot = 1.;
  float cover = abs(cc);
  vec2 px = 1. / uRes;
  float rot = fract(hash12(gl_FragCoord.xy) + uFrame * .618034) * 6.2831853;
  int n = int(uSamples);
  // each tap reads a mip level as wide as the spacing between taps, so a
  // highlight smaller than that spacing still lands in every tap near it
  float lod = max(0., log2(uMaxCoc * 1.7725 / sqrt(float(n))) + .3);
  for (int i = 0; i < MAX_SAMPLES; i++) {
    if (i >= n) break;
    float r = uMaxCoc * sqrt((float(i) + .5) / float(n));
    float a = float(i) * 2.3999632 + rot;
    vec4 s = textureLod(tCoc, vUv + vec2(cos(a), sin(a)) * r * px, lod);
    float sc = s.a;
    float reach = abs(sc);
    if (sc > cc) reach = min(reach, abs(cc) * 2.); // behind this pixel
    float m = smoothstep(r - .5, r + .5, reach);
    acc += mix(acc / tot, s.rgb, m);
    tot += 1.;
    if (sc < cc) cover = max(cover, reach * m); // a nearer, blurred surface over this pixel
  }
  o = vec4(acc / tot, cover);
}
