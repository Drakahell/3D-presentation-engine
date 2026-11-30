// Legend swatches for the elements scene, in stage units, alpha-blended over
// the 3D table.
#include "../lib/space.glsl"
#include "sdf"

uniform vec3 uCol[7];   // linear colours
uniform vec2 uLegend;   // first swatch, stage units (top-left)
uniform float uLegendStep;
uniform float uLegendOn[7];

void main() {
  vec2 sp = stageP();
  vec2 xy = vec2(sp.x * 1080. + 960., 540. - sp.y * 1080.);
  float px = 1080. * pxSize();
  vec3 c = vec3(0.);
  float a = 0.;
  for (int i = 0; i < 7; i++) {
    float on = uLegendOn[i];
    if (on <= 0.) continue;
    vec2 f = xy - (uLegend + vec2(11., 11. + float(i) * uLegendStep));
    float d = sdRoundBox2(f, vec2(11.), 4.);
    float m = smoothstep(px, -px, d) * on;
    c = mix(c, uCol[i] * .9, m);
    a = max(a, m);
  }
  o = vec4(c / max(a, 1e-4), a);
}
