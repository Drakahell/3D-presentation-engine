// Silhouette: B opens inside A's object mask, then the opening grows over the frame.
#include "color"
#include "noise"
#include "filter"

uniform sampler2D tA, tB, tNear, tFar;
uniform float uHasMask;
uniform float p;
uniform vec3 uSeam;

const float PI = 3.1415926;

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 q = (vUv - .5) * vec2(aspect, 1.);

  // Field: ~1 inside the object, falling off around it, a gentle slope over the whole frame
  float field;
  if (uHasMask > .5) {
    // bicubic: the low-resolution fields upsample without texel creases (no stair-stepped seam)
    float near = textureBicubic(tNear, vUv).r;
    float far = textureBicubic(tFar, vUv).r;
    field = .62 * near + .38 * min(1., far * 1.6);
  } else {
    // fallback: an organic blob in the middle of the frame
    field = 1. - smoothstep(.05, .5, length(q) + (fbm(q * 3.) - .5) * .25);
  }
  field += .3 * (1. - smoothstep(0., 1.1, length(q)));   // reach every corner by the end

  float n = (fbm(q * 5. + vec2(0., uTime * .15)) - .5) * .16;
  float g = field + n * (.4 + .6 * (1. - field));
  // threshold sweeps from above the object (nothing open) to below the frame's minimum (all open)
  float th = mix(1.42, -.25, p);
  // edge width in pixels, whatever the slope of the field
  float px = max(fwidth(g), 1e-4);
  float e = (g - th) / px;
  float open = smoothstep(-1.5, 1.5, e);

  // B gently settles from a slight zoom inside the window; A shrinks away from the edge
  vec2 zb = .5 + (vUv - .5) * (1. - .05 * (1. - p));
  vec3 b = texture(tB, zb).rgb;
  vec3 a = texture(tA, vUv).rgb * (1. - .25 * p);

  vec3 c = mix(a, b, open);
  // a hot line on the edge plus a short glow spilling into the old frame
  float life = sin(PI * p);
  float seam = exp(-abs(e) / 1.8) * 1.4 + exp(-max(-e, 0.) / 14.) * (1. - open) * .35;
  c = toSrgb(toLin(c) + toLin(uSeam) * seam * life);
  o = vec4(c, 1.);
}
