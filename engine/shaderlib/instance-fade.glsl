// Fragment side of an InstanceSet material: the dithered cross-fade between LOD
// levels. Call first in main() with the instance's reference (it.ref, passed flat):
//
//   #include "instance-fade"
//   flat in uint vRef;
//   void main() { instanceFade(vRef); ... }
//
// Required in every level's material: it also discards instances the vertex
// shader culled (fade 127), which a GL point cannot collapse.
//
// Inside a fade band an instance is drawn by both levels; the finer one keeps
// the pixels whose hash is >= f, the coarser one the others. Same hash on both
// sides -> no holes, no doubled pixels. The hash depends on the pixel and the
// instance id only, so a frame is a pure function of the camera (seek-safe).

#ifndef SHADERLIB_INSTANCE_FADE
#define SHADERLIB_INSTANCE_FADE
uint instanceHash(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z;
  return v.x;
}

void instanceFade(uint ref) {
  uint q = (ref >> 24u) & 127u;
  if (q == 0u) return;
  if (q == 127u) discard; // culled by the LOD decided in the vertex shader
  float f = float(q) / 127.;
  float h = float(instanceHash(uvec3(uvec2(gl_FragCoord.xy), ref & 0xFFFFFFu)) >> 8u) / 16777216.;
  bool coarse = (ref >> 31u) != 0u;
  if (coarse ? h >= f : h < f) discard;
}
#endif
