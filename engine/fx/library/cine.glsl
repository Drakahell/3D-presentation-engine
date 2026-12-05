// Shared pieces of the cinematic transitions (see cine.ts): camera motion blur
// from a clip -> clip reprojection, smears along a uv motion, small helpers.
#include "color"
#include "hash"

// uv motion of the pixel at `uv` (now minus `shutter` earlier) for a clip -> clip
// reprojection R (CamBlur.R); z: its ndc depth (-1..1). Clamped to `cap` uv.
vec2 reprojMotion(mat4 R, vec2 uv, float z, float cap) {
  vec4 q = R * vec4(uv * 2. - 1., z, 1.);
  if (q.w <= 1e-5) return vec2(0.);
  vec2 prev = q.xy / q.w * .5 + .5;
  vec2 m = uv - prev;
  float l = length(m);
  return l > cap ? m * (cap / l) : m;
}

// ndc depth of a pixel: the scene's depth buffer when it gives one, else `z`.
float sceneZ(sampler2D depth, float hasDepth, vec2 uv, float z) {
  return hasDepth > .5 ? texture(depth, uv).r * 2. - 1. : z;
}

// uv mirrored back into 0..1 (no clamped streaks at the edges).
vec2 mirrorUv(vec2 uv) {
  return 1. - abs(1. - mod(uv, 2.));
}

// Linear colour averaged along the segment [uv - m/2, uv + m/2] with n taps
// (display-referred input; jittered per pixel so few taps band less).
vec3 smear(sampler2D t, vec2 uv, vec2 m, int n) {
  if (n <= 1 || dot(m, m) < 1e-10) return toLin(texture(t, mirrorUv(uv)).rgb);
  float j = hash12(gl_FragCoord.xy) - .5;
  vec3 s = vec3(0.);
  for (int i = 0; i < 48; i++) {
    if (i >= n) break;
    float f = (float(i) + .5 + j) / float(n) - .5;
    s += toLin(texture(t, mirrorUv(uv - m * f)).rgb);
  }
  return s / float(n);
}

// The same along a curve towards a centre (zoom blur): samples uv scaled about c.
vec3 radial(sampler2D t, vec2 uv, vec2 c, float k, int n) {
  return smear(t, uv, (uv - c) * k, n);
}


// One side of a moving-camera transition, smeared by its motion: the camera's
// (cam.x > .5: reprojection R, cam.y > .5: the scene's depth, else ndc depth cam.z)
// plus a flat uv motion `drift` (2D fallbacks), times `gain`. Linear colour.
vec3 moving(sampler2D img, vec2 uv, sampler2D depth, mat4 R, vec3 cam, vec2 drift, float gain, int n) {
  vec2 m = drift;
  if (cam.x > .5) m += reprojMotion(R, uv, sceneZ(depth, cam.y, uv, cam.z), .35);
  return smear(img, uv, m * gain, n);
}
