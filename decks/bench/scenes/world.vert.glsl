// Lit instanced objects of the world-core scene: data from the InstanceSet
// texture, a slow spin in the shader, the 'points' LOD level as round dots.
precision highp float;
#include "instance"

in vec3 position;
in vec3 normal;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform float uTime;
uniform float uSpin;
out vec3 vN;
out vec3 vW;
flat out uint vRef;

mat3 rotY(float a) {
  float c = cos(a), s = sin(a);
  return mat3(c, 0., -s, 0., 1., 0., s, 0., c);
}

void main() {
  Instance it = instance();
  vRef = it.ref;
  mat3 r = rotY(uTime * uSpin + float(it.id) * .37);
  vec4 w = modelMatrix * vec4(instanceApply(it, r * position), 1.);
  vW = w.xyz;
  vN = mat3(modelMatrix) * instanceNormal(it, r * normal);
  vec4 v = viewMatrix * w;
  gl_Position = projectionMatrix * v;
#ifdef INSTANCE_POINTS
  gl_PointSize = instancePointSize(it, -v.z);
#endif
}
