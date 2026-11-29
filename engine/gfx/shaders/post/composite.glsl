// Post chain, final pass: scene-linear HDR in, display-referred sRGB out.
//   CA -> bloom + halation -> exposure / white balance -> tonemap
//   -> encode -> grade (lift/gamma/gain, contrast, saturation) -> 3D LUT
//   -> vignette -> grain -> fade
// Every stage is driven by uniforms (0 = off), so all chains share one program.
#include "color"
#include "hash"
#include "tonemap"

uniform sampler2D tSrc;
uniform sampler2D tBloom;
uniform highp sampler3D tLut;

uniform float uCa;          // chromatic aberration at the frame corner, fraction of height
uniform float uBloom;       // bloom strength
uniform vec4 uHalation;     // rgb tint, amount
uniform float uExposure;    // linear multiplier (2^EV)
uniform vec3 uWhite;        // white-balance gains
uniform int uTonemap;       // 0 none, 1 agx, 2 aces, 3 soft
uniform vec3 uLift, uGamma, uGain;
uniform float uContrast, uSaturation;
uniform float uLutAmount, uLutSize;
uniform vec3 uVignette;     // amount, softness, roundness (0 = frame-shaped, 1 = circle)
uniform vec2 uGrain;        // amount, size in canvas pixels
uniform float uScale;       // render scale (keeps grain size constant on screen)
uniform vec4 uFade;         // rgb, amount

vec3 sampleCa(vec2 uv) {
  vec3 c = texture(tSrc, uv).rgb;
  if (uCa > 0.) {
    vec2 d = uv - .5;
    d.x *= uRes.x / uRes.y;
    // radial, grows towards the edges; red and blue sampled apart
    vec2 off = d * dot(d, d) * uCa * 2. / vec2(uRes.x / uRes.y, 1.);
    c.r = texture(tSrc, uv - off).r;
    c.b = texture(tSrc, uv + off).b;
  }
  return c;
}

vec3 tonemap(vec3 c) {
  vec3 r = clamp(c, 0., 1.);
  if (uTonemap == 1) r = tonemapAgx(c);
  else if (uTonemap == 2) r = tonemapAces(c);
  else if (uTonemap == 3) r = tonemapSoft(c);
  return r;
}

void main() {
  vec3 c = sampleCa(vUv);
  if (uBloom > 0. || uHalation.a > 0.) {
    vec3 b = texture(tBloom, vUv).rgb;
    c += b * uBloom;
    // Halation: light scattered back from the film base, tinted, strongest where the frame is dark.
    c += uHalation.rgb * luma(b) * uHalation.a / (1. + luma(c));
  }
  c *= uExposure * uWhite;
  c = tonemap(c);
  c = toSrgb(c);

  // grade, in display-encoded space (perceptual)
  c = c * uGain + uLift * (1. - c);
  c = pow(max(c, 0.), 1. / max(uGamma, vec3(1e-3)));
  c = (c - .5) * uContrast + .5;
  c = mix(vec3(luma(c)), c, uSaturation);
  c = clamp(c, 0., 1.);

  if (uLutAmount > 0.) {
    vec3 uvw = c * ((uLutSize - 1.) / uLutSize) + .5 / uLutSize;
    c = mix(c, texture(tLut, uvw).rgb, uLutAmount);
  }

  if (uVignette.x > 0.) {
    // r = 1 at the frame corners; full darkening there, none inside 1 - softness
    vec2 d = vUv - .5;
    d.x *= mix(1., uRes.x / uRes.y, uVignette.z);
    float r = length(d) / length(vec2(mix(.5, .5 * uRes.x / uRes.y, uVignette.z), .5));
    c *= 1. - uVignette.x * smoothstep(1. - uVignette.y, 1., r);
  }

  if (uGrain.x > 0.) {
    vec2 p = floor(gl_FragCoord.xy / (max(uGrain.y, 1.) * uScale));
    float f = floor(uTime * 24.);
    float n = hash13(vec3(p, f)) + hash13(vec3(p + 17.3, f)) - 1.; // triangular, -1..1
    float l = luma(c);
    c += n * uGrain.x * (.25 + l * (1. - l) * 3.); // strongest in the mid-tones
  }

  c = mix(c, uFade.rgb, uFade.a);
  o = vec4(clamp(c, 0., 1.), 1.);
}
