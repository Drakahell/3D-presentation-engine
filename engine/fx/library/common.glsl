// Shared pieces of the library transitions. A and B arrive display-referred
// (sRGB-encoded); mixing that has to look like light happens in linear.
#include "color"
#include "tonemap"

// Scene-linear estimate of a pixel: from an 'hdr' handoff when there is one
// (exposure applied: what the chain tone-maps), else undone from the display
// value (an inverse of a soft tone curve: highlights come back brighter than
// they look, never as bright as they were).
vec3 sceneLinear(sampler2D disp, sampler2D hdr, float hasHdr, float exposure, vec2 uv) {
  if (hasHdr > .5) return texture(hdr, uv).rgb * exposure;
  vec3 c = toLin(texture(disp, uv).rgb);
  float m = max(max(c.r, c.g), c.b);
  return c / max(1. - min(m, .94), .06);
}

// Extra display-linear light when the scene's light is multiplied by `gain`:
// AgX(hdr * gain) - AgX(hdr). Bright parts flare, dark parts barely change.
vec3 flare(vec3 lin, float gain) {
  return max(tonemapAgx(lin * gain) - tonemapAgx(lin), 0.);
}
