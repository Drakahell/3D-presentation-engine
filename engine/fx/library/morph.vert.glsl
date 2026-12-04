// Morph points: item k flies from where it is in A to where its partner is in
// B. Each side's items come from a float texture: world positions projected
// with that side's camera (mode 0), or logical stage positions (mode 1).
// Colours: given (texture), or picked from the side's frame where the item sits.
precision highp float;
precision highp sampler2D;
#include "color"

in vec3 position;  // unused: one vertex per item
in vec4 pair;      // index in A, index in B, two randoms

uniform sampler2D tPosA, tPosB, tColA, tColB, tImgA, tImgB;
uniform float uModeA, uModeB, uColA, uColB; // uCol: 0 = from the frame, 1 = linear colours, 2 = display colours
uniform mat4 uVPA, uVPB;                    // world -> clip, model matrix included
uniform float uPxA, uPxB;                   // pixels per (world unit / clip w)
uniform vec4 uView;                         // visible logical area x0, y0, w, h
uniform vec2 uRes;
uniform float uP, uDefaultPx, uSwirl, uGain;

out vec3 vCol;
out float vA;

vec4 fetch(sampler2D t, float i) {
  int w = textureSize(t, 0).x;
  int ii = int(i + .5);
  return texelFetch(t, ivec2(ii % w, ii / w), 0);
}

// clip-space position and point radius (pixels) of item i of a side
vec4 place(sampler2D tp, float i, float mode, mat4 vp, float pxs, out float px) {
  vec4 d = fetch(tp, i);
  if (mode < .5) {
    vec4 c = vp * vec4(d.xyz, 1.);
    px = d.w > 0. ? d.w * pxs / max(c.w, 1e-4) : uDefaultPx;
    return c;
  }
  px = d.w > 0. ? d.w * uRes.y / uView.w : uDefaultPx;
  return vec4((d.x - uView.x) / uView.z * 2. - 1., 1. - (d.y - uView.y) / uView.w * 2., .5, 1.);
}

vec3 colour(sampler2D tc, sampler2D img, float mode, float i, vec4 clip) {
  if (mode > 1.5) return fetch(tc, i).rgb;
  if (mode > .5) return toSrgb(fetch(tc, i).rgb);
  vec2 uv = clip.xy / max(clip.w, 1e-4) * .5 + .5;
  return texture(img, clamp(uv, 0., 1.)).rgb;
}

void main() {
  float pa, pb;
  vec4 ca = place(tPosA, pair.x, uModeA, uVPA, uPxA, pa);
  vec4 cb = place(tPosB, pair.y, uModeB, uVPB, uPxB, pb);
  // behind a camera: hidden on that side
  float okA = step(1e-4, ca.w), okB = step(1e-4, cb.w);
  vec3 na = ca.xyz / max(ca.w, 1e-4), nb = cb.xyz / max(cb.w, 1e-4);
  // each item leaves at its own moment; the swarm is airborne in the middle
  float start = .12 + pair.z * .3;
  float f = clamp((uP - start) / .45, 0., 1.);
  f = f * f * (3. - 2. * f);
  vec2 dir = nb.xy - na.xy;
  vec2 side = vec2(-dir.y, dir.x);
  float arc = sin(3.14159 * f);
  vec2 xy = mix(na.xy, nb.xy, f) + side * (pair.w - .5) * .7 * arc;
  // a swirl about the frame centre while airborne
  float a = uSwirl * arc * (pair.w - .3);
  xy = mat2(cos(a), sin(a), -sin(a), cos(a)) * xy;
  float z = mix(na.z, nb.z, f);
  gl_Position = vec4(xy, clamp(z, -1., 1.), 1.);
  float px = mix(pa, pb, f) * (1. + .8 * arc);
  gl_PointSize = clamp(px * 1.5, 1., 40.);
  vec3 cA = colour(tColA, tImgA, uColA, pair.x, ca);
  vec3 cB = colour(tColB, tImgB, uColB, pair.y, cb);
  vCol = mix(cA, cB, smoothstep(.3, .7, f)) * (1. + .12 * arc) * uGain;
  float vis = mix(okA, okB, step(.5, f));
  // fade in over A as it dissolves into points, out as B forms under them
  vA = vis * smoothstep(.02, .16, uP) * (1. - smoothstep(.84, .98, uP));
}
