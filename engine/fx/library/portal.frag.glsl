// Portal composite: the next scene seen through a window in the old one — a
// projected quad (the 'portal' handoff, flown into), or a growing iris — with
// a rim of the next scene's light (its 'hdr' when given) spilling out.
#include "./common.glsl"
#include "homography"

uniform sampler2D tA, tB, tHdrB;
uniform float uHasHdr, uExposure;
uniform float uMode;    // 0: quad, 1: iris, 2: all B
uniform mat3 uH;        // uv -> portal square (quad mode)
uniform vec2 uC;        // iris centre, uv
uniform float uR;       // iris radius, frame heights
uniform float uOpen;    // 0..1: the window shows B (it starts as part of A)
uniform vec2 uZoomC;
uniform float uZoom;    // 2D push into A (no camera to fly)
uniform vec3 uRimCol;   // linear
uniform float uRim;     // rim strength
uniform float uRimPx;   // rim width, pixels

void main() {
  float asp = uRes.x / uRes.y;
  float inside = 1.;
  float edgePx = 1e4;
  if (uMode < .5) {
    vec2 st = hgMap(uH, vUv);
    inside = st.x < -.5 ? 0. : hgCover(st);
    vec2 w = max(fwidth(st), vec2(1e-6));
    vec2 e = min(st, 1. - st) / w;
    edgePx = st.x < -.5 ? 1e4 : abs(min(e.x, e.y));
  } else if (uMode < 1.5) {
    float r = length((vUv - uC) * vec2(asp, 1.));
    float px = 1. / uRes.y;
    inside = 1. - smoothstep(uR - px, uR + px, r);
    edgePx = abs(r - uR) * uRes.y;
  }
  inside *= uOpen;
  vec2 uvA = uZoomC + (vUv - uZoomC) / uZoom;
  vec3 a = toLin(texture(tA, uvA).rgb);
  vec3 b = toLin(texture(tB, vUv).rgb);
  vec3 c = mix(a, b, inside);
  vec3 lb = sceneLinear(tB, tHdrB, uHasHdr, uExposure, vUv);
  float rim = exp(-edgePx / uRimPx) * uRim;
  c += (uRimCol + flare(lb, 4.)) * rim;
  o = vec4(toSrgb(c), 1.);
}
