// A transition's 3D stage over a scene image (engine/fx/stage.ts): the stage
// world's linear colour (premultiplied by MSAA coverage) is exposed and tone
// mapped like a post chain does, then laid over the display-referred base.
// With the scene's depth (its 'hdr' handoff) and a stage camera that follows
// that scene's camera, stage objects behind the scene's own geometry are hidden
// (both depths linearised to eye distance; a soft edge, relative to distance).
#include "color"
#include "tonemap"

uniform sampler2D tBase, tStage, tStageDepth, tSceneDepth;
uniform float uExposure, uOpacity;
uniform vec2 uStageNF, uSceneNF;   // near, far
uniform int uOcclude;              // 1: compare with the scene's depth
uniform int uTonemap;              // 0 agx, 1 aces, 2 soft, 3 none

float eyeZ(float d, vec2 nf) {
  float z = d * 2. - 1.;
  return 2. * nf.x * nf.y / (nf.y + nf.x - z * (nf.y - nf.x));
}

void main() {
  vec4 base = texture(tBase, vUv);
  vec4 s = texture(tStage, vUv);
  float a = clamp(s.a, 0., 1.);
  if (a > 0. && uOcclude == 1) {
    float zs = eyeZ(texture(tStageDepth, vUv).r, uStageNF);
    float zc = eyeZ(texture(tSceneDepth, vUv).r, uSceneNF);
    a *= smoothstep(-.004, .004, (zc - zs) / max(zs, 1e-4));
  }
  vec3 c = s.rgb / max(s.a, 1e-4) * uExposure;
  if (uTonemap == 0) c = tonemapAgx(c);
  else if (uTonemap == 1) c = tonemapAces(c);
  else if (uTonemap == 2) c = tonemapSoft(c);
  c = clamp(c, 0., 1.);
  vec3 b = toLin(base.rgb);
  o = vec4(toSrgb(mix(b, c, a * uOpacity)), 1.);
}
