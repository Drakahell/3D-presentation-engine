// Fly-through composite: each side smeared by its forward motion (world: the
// camera's real motion, radial with depth; flat: a zoom about its point), the
// structure flown through drawn over (its own zoom smear), and a flash of the
// next scene's light at the crossing where the cut happens.
#include "./cine.glsl"

uniform sampler2D tA, tB, tDepthA, tDepthB, tProp;
uniform mat4 uRA, uRB;
uniform vec3 uCamA, uCamB;
uniform vec4 uZoomA, uZoomB;   // flat sides: centre uv, zoom, zoom a shutter earlier
uniform float uMix, uGain, uFlash, uSplit, uHasProp;
uniform vec3 uTint;            // linear
uniform vec2 uPropC;           // centre of the structure's zoom smear (uv)
uniform float uPropZ;          // its zoom change over the shutter
uniform int uTaps;

vec3 side(sampler2D img, sampler2D depth, mat4 R, vec3 cam, vec4 z) {
  if (cam.x > .5) return moving(img, vUv, depth, R, cam, vec2(0.), uGain, uTaps);
  vec2 uv = z.xy + (vUv - z.xy) / z.z;
  vec2 up = z.xy + (vUv - z.xy) / z.w;
  return smear(img, uv, (uv - up) * uGain, uTaps);
}

void main() {
  vec3 c = vec3(0.);
  if (uMix < .999) c += (1. - uMix) * side(tA, tDepthA, uRA, uCamA, uZoomA);
  if (uMix > .001) c += uMix * side(tB, tDepthB, uRB, uCamB, uZoomB);
  // the structure (premultiplied), smeared outwards with its approach
  if (uHasProp > .5) {
    vec4 pr = vec4(0.);
    float j = hash12(gl_FragCoord.xy) - .5;
    vec2 m = (vUv - uPropC) * uPropZ * uGain;
    for (int i = 0; i < 16; i++) {
      if (i >= uTaps) break;
      float f = (float(i) + .5 + j) / float(uTaps) - .5;
      pr += texture(tProp, vUv - m * f);
    }
    pr /= float(uTaps);
    c = c * (1. - pr.a) + toLin(pr.rgb);
  }
  // speed: colour fringes outwards and a tunnel of darkness at the edges, then the flash
  vec2 d = vUv - .5;
  float r = length(d * vec2(uRes.x / uRes.y, 1.));
  c *= 1. - uSplit * .5 * smoothstep(.3, 1., r);
  c += uTint * uFlash * (1. + 2. * exp(-r * 3.));
  o = vec4(toSrgb(c), 1.);
}
