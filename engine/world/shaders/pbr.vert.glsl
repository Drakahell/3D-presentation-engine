// Vertex shader of engine materials (engine/world/materials.ts): plain meshes,
// three's InstancedMesh (INSTANCED) and InstanceSet levels (INSTANCE_SET, set
// by world.instances). A custom vertex hook (mat.custom) runs first, on the
// object-space position, normal and uv:
//
//   void vertex(inout vec3 position, inout vec3 normal, inout vec2 uv) { position.y += sin(uTime + position.x) * .1; }
precision highp float;
precision highp int;

#ifdef INSTANCE_SET
#include "instance"
#endif

in vec3 position;
in vec3 normal;
in vec2 uv;
#ifdef INSTANCED
in mat4 instanceMatrix;
#endif
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;

out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
flat out uint vRef;

#ifdef PBR_VERTEX_HOOK
void vertex(inout vec3 position, inout vec3 normal, inout vec2 uv);
#endif

void main() {
  vec3 p = position;
  vec3 n = normal;
  vec2 t = uv;
#ifdef PBR_VERTEX_HOOK
  vertex(p, n, t);
#endif
  vUv = t;
  vRef = 0u;
#ifdef INSTANCE_SET
  Instance it = instance();
  vRef = it.ref;
  p = instanceApply(it, p);
  n = instanceNormal(it, n);
#endif
  mat4 m = modelMatrix;
#ifdef INSTANCED
  m = m * instanceMatrix;
#endif
  vec4 w = m * vec4(p, 1.);
  vWorld = w.xyz;
  // uniform scale assumed for meshes and InstancedMesh (an InstanceSet's own scale is handled by instanceNormal)
  vNormal = mat3(m) * n;
  vec4 v = viewMatrix * w;
  gl_Position = projectionMatrix * v;
#if defined(INSTANCE_SET) && defined(INSTANCE_POINTS)
  gl_PointSize = instancePointSize(it, -v.z);
#endif
}
