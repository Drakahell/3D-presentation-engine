// Dust transition: when each spot of the frame crumbles (0..1), and how long
// ago it did at progress p (> 0: already gone). Shared by the base and the grains.
#include "noise"

uniform vec2 uDir;    // sweep direction (uv)
uniform float uAspect;

float dustFront(vec2 uv) {
  float along = dot(.5 - uv, normalize(uDir)) + .5; // the side the grains fly to goes first
  float n = fbm(uv * vec2(uAspect, 1.) * 3.5);
  return clamp(along * .62 + n * .38, 0., 1.);
}

// Seconds-like age of the crumble at progress p (grains live 1 of it).
float dustAge(vec2 uv, float p) {
  return p * 2.2 - dustFront(uv) * 1.2;
}
