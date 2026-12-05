// Disintegrate: when each place of the frame comes apart (A) and comes
// together (B) — shared by the background pass and the particles, so a grain
// leaves exactly when its place opens.
#include "hash"
#include "noise"

uniform float uMode;     // 0 sweep, 1 radial, 2 noise, 3 object (from the subject outwards)
uniform vec2 uFDir;      // sweep direction (aspect space, unit)
uniform vec2 uC;         // origin / subject centre, uv
uniform float uR;        // subject radius, frame heights
uniform float uAsp;
uniform float uSeed;
uniform float uStart, uSpan, uGap;
uniform sampler2D tMask;
uniform float uHasMask;

float frontOf(vec2 uv) {
  vec2 q = (uv - .5) * vec2(uAsp, 1.);
  vec2 cq = (uC - .5) * vec2(uAsp, 1.);
  float reach = length(vec2(uAsp, 1.)) * .5 + length(cq);
  float f;
  if (uMode < .5) f = (dot(q, uFDir) / (abs(uFDir.x) * uAsp + abs(uFDir.y)) + .5);
  else if (uMode < 1.5) f = length(q - cq) / reach;
  else if (uMode < 2.5) f = fbm(vec3(q * 2.5, uSeed));
  else f = max(length(q - cq) - uR * .8, 0.) / max(reach - uR * .8, 1e-3);
  float n = fbm(vec3(q * 6., uSeed + 3.)) - .5;
  f = f * .85 + .15 + n * .25;
  if (uHasMask > .5) f -= .35 * texture(tMask, uv).r;
  return clamp(f, 0., 1.);
}

float departA(vec2 uv) { return uStart + frontOf(uv) * uSpan; }
float arriveB(vec2 uv) { return departA(uv) + uGap; }
