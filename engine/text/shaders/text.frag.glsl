// Glyph fill from the shared atlas: distance texels (crisp at any scale, with
// blur / dilate / outline / glow) or coverage texels (small text, pixel exact).
//
// Defines: LINEAR (write linear light instead of sRGB), FIELD (write the
// encoded distance for block.drawField), SHADE (user colour function).
precision highp float;
#include "color"

uniform sampler2D tAtlas;
uniform vec2 uAtlasSize;
uniform float uSpread; // distance range in em on each side of the edge
uniform float uEm;     // atlas texels per em (distance glyphs; fine ones have uEmHd)
uniform float uEmHd;
uniform vec3 uColor;
uniform float uOpacity;
uniform vec4 uOutline; // rgb, width (em)
uniform vec4 uGlow;    // rgb, radius (em)
uniform float uGlowStrength;
uniform vec2 uBlockSize;

in vec2 vUv;
in vec2 vLocal;
in vec4 vMeta;
in vec3 vTint;
in vec4 vColor;
in vec4 vLook;

out vec4 o;

#ifdef SHADE
// vec3 shade(vec3 color, vec2 p /* block-local, rest */, vec2 size /* block */, vec4 meta)
SHADE
#endif

void main() {
  float t = texture(tAtlas, vUv / uAtlasSize).r;
  bool coverage = abs(vLook.w - 1.) < .5;
  float em = vLook.w > 1.5 ? uEmHd : uEm;
  float sdRaw = (t - .5) * 2. * uSpread;
  float sd = sdRaw + vLook.z;
  // em per screen pixel, from the atlas texel footprint (outside any branch: derivatives)
  float px = max(length(fwidth(vUv)) * .70710678 / em, 1e-5);

#ifdef FIELD
  float f = coverage ? t : clamp(.5 + sd / (2. * uSpread), 0., 1.);
  o = vec4(vec3(f * step(.004, vLook.x)), 1.);
  return;
#endif

  vec3 fill = mix(uColor, vColor.rgb, vColor.a) * vTint;
#ifdef SHADE
  fill = shade(fill, vLocal, uBlockSize, vMeta);
#endif

  vec3 col = fill;
  float alpha;
  if (coverage) {
    alpha = t;
  } else {
    float w = px + vLook.y;
    float a = clamp(sd / w + .5, 0., 1.);
    alpha = vLook.y > 0. ? mix(a, smoothstep(0., 1., a), min(1., vLook.y / px)) : a;
    if (uOutline.w > 0.) {
      float ring = clamp((sd + uOutline.w) / w + .5, 0., 1.);
      col = mix(uOutline.rgb, fill, alpha / max(ring, 1e-4));
      alpha = ring;
    }
    if (uGlowStrength > 0.) {
      float d = max(-(sd + uOutline.w), 0.);
      float g = uGlowStrength * exp(-2. * d / max(uGlow.w, 1e-4)) * smoothstep(-uSpread, -.6 * uSpread, sdRaw);
      float a2 = alpha + g * (1. - alpha);
      col = (col * alpha + uGlow.rgb * g * (1. - alpha)) / max(a2, 1e-4);
      alpha = a2;
    }
  }

  alpha *= vLook.x * uOpacity;
  if (alpha < 1. / 512.) discard;
#ifdef LINEAR
  col = toLin(col);
#endif
  o = vec4(col, alpha);
}
