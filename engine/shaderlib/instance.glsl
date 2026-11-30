// Vertex side of an InstanceSet material (engine/world/instances.ts). Instance
// data lives in a float texture; each draw gets a list of references (one per
// instance it may draw: id + LOD fade), so culling and LOD only rewrite that list.
//
//   #include "instance"
//   flat out uint vRef;
//   void main() {
//     Instance it = instance();
//     vec3 p = instanceApply(it, position);            // set space; then modelMatrix
//     vec3 n = instanceNormal(it, normal);
//     vec4 extra = instanceData(it, 0);                 // custom data (`data` floats)
//     vRef = it.ref;                                    // for instanceFade() in the fragment
//     gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
//   #ifdef INSTANCE_POINTS                              // the 'points' LOD level
//     gl_PointSize = instancePointSize(it, -(modelViewMatrix * vec4(p, 1.)).z);
//   #endif
//   }
//
// Layout per instance (uInstanceStride texels): pos.xyz + group, rotation
// quaternion, scale.xyz + unused, then the custom data, 4 floats per texel.
//
// The CPU sends most instances to exactly one level. Instances near a level
// threshold are sent to every level they might belong to, marked "decide
// here": instance() then computes the projected size itself and either keeps
// the instance (with its fade) or culls it — scale 0 collapses its triangles,
// and its reference tells instanceFade() to discard (points).

#ifndef SHADERLIB_INSTANCE
#define SHADERLIB_INSTANCE
precision highp sampler2D;

uniform sampler2D tInstances;
uniform int uInstanceStride;
/** Object-space radius of the set's geometry (bounding sphere). */
uniform float uInstanceRadius;
/** Pixels per world unit at distance 1 (render height / 2 / tan(fov / 2)), for point sizes. */
uniform float uInstancePixels;
/** uInstancePixels x the set's detail: the LOD measure. */
uniform float uInstanceDetail;
/** Set space -> render space, and the eye in render space (for the LOD decided here). */
uniform mat4 uInstanceModel;
uniform vec3 uInstanceEye;
/** 1: an orthographic view (shadow map): sizes do not shrink with distance. */
uniform float uInstanceOrtho;
/** The level this draw is, and the band edges of the set's thresholds (engine/world/lod.ts). */
uniform int uInstanceLevel;
uniform int uInstanceBands;
uniform float uInstanceHi[8];
uniform float uInstanceLo[8];
uniform float uInstanceSteps[8];
#ifdef INSTANCE_GROUPS
/** Group transforms (set.groups), applied after the instance's own transform. */
uniform mat4 uInstanceGroups[INSTANCE_GROUPS];
#endif

/** Instance id (bits 0–23), LOD fade (24–30; 127 = decide here) and fade side (31). */
in uint aInstance;

struct Instance {
  uint id;
  vec3 pos;
  vec4 quat;
  vec3 scale;
  int group;
  /** Reference for instanceFade(): id, fade, side (fade 127: culled). */
  uint ref;
};

vec4 instanceTexel(int n) {
  int w = textureSize(tInstances, 0).x;
  return texelFetch(tInstances, ivec2(n % w, n / w), 0);
}

vec3 instanceGrouped(Instance it, vec3 w) {
#ifdef INSTANCE_GROUPS
  w = (uInstanceGroups[it.group] * vec4(w, 1.)).xyz;
#endif
  return w;
}

/**
 * Largest axis scale of set space -> render space for the instance's group
 * (root and group transforms): the CPU side's getMaxScaleOnAxis, so both sides
 * measure the same projected size.
 */
float instanceSetScale(Instance it) {
  mat3 m = mat3(uInstanceModel);
#ifdef INSTANCE_GROUPS
  m = m * mat3(uInstanceGroups[it.group]);
#endif
  return sqrt(max(dot(m[0], m[0]), max(dot(m[1], m[1]), dot(m[2], m[2]))));
}

/** Bounding radius of the instance in render-space units. */
float instanceRadius(Instance it) {
  return uInstanceRadius * max(abs(it.scale.x), max(abs(it.scale.y), abs(it.scale.z))) * instanceSetScale(it);
}

/** The level choice of engine/world/lod.ts for this draw's level: the reference to keep, or culled. */
uint instanceDecide(Instance it) {
  vec3 w = (uInstanceModel * vec4(instanceGrouped(it, it.pos), 1.)).xyz;
  float r = instanceRadius(it);
  float d = uInstanceOrtho > .5 ? 1. : max(distance(w, uInstanceEye), 1e-6);
  float px = r * uInstanceDetail / d;
  int t = 0;
  for (; t < 8; t++) {
    if (t >= uInstanceBands || px > uInstanceLo[t]) break; // inside or above band t
  }
  uint culled = it.id | (127u << 24u);
  if (t >= uInstanceBands || px >= uInstanceHi[t]) return t == uInstanceLevel ? it.id : culled;
  float q = floor((uInstanceHi[t] - px) * uInstanceSteps[t] + .5);
  if (q <= 0.) return t == uInstanceLevel ? it.id : culled;
  if (q >= 127.) return t + 1 == uInstanceLevel ? it.id : culled;
  if (t == uInstanceLevel) return it.id | (uint(q) << 24u);
  if (t + 1 == uInstanceLevel) return it.id | (uint(q) << 24u) | 0x80000000u;
  return culled;
}

Instance instance() {
  Instance it;
  it.id = aInstance & 0xFFFFFFu;
  int base = int(it.id) * uInstanceStride;
  vec4 a = instanceTexel(base);
  it.pos = a.xyz;
  it.group = int(a.w);
  it.quat = instanceTexel(base + 1);
  it.scale = instanceTexel(base + 2).xyz;
  it.ref = aInstance;
  if (((aInstance >> 24u) & 127u) == 127u) {
    it.ref = instanceDecide(it);
    if (((it.ref >> 24u) & 127u) == 127u) it.scale = vec3(0.); // collapse: no triangles
  }
  return it;
}

/** Custom data texel k (floats 4k..4k+3 of the set's `data`). */
vec4 instanceData(Instance it, int k) {
  return instanceTexel(int(it.id) * uInstanceStride + 3 + k);
}

vec3 instanceRotate(vec4 q, vec3 v) {
  return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}

/** Object-space point -> set space (scale, rotate, translate, then the group transform). */
vec3 instanceApply(Instance it, vec3 p) {
  return instanceGrouped(it, it.pos + instanceRotate(it.quat, p * it.scale));
}

/** Object-space normal -> set space (inverse-transpose of the scale). */
vec3 instanceNormal(Instance it, vec3 n) {
  vec3 r = instanceRotate(it.quat, n / it.scale); // (culled: scale 0, no triangle is drawn)
#ifdef INSTANCE_GROUPS
  r = mat3(uInstanceGroups[it.group]) * r;
#endif
  return normalize(r);
}

/** Point size (pixels) covering the instance's bounding sphere (with the root and group scale) at view depth `depth`. */
float instancePointSize(Instance it, float depth) {
  return max(1., 2. * instanceRadius(it) * uInstancePixels / max(depth, 1e-3));
}
#endif
