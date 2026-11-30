// Nucleons (instanced spheres): per-instance transform and colour.
precision highp float;

in vec3 position;
in vec3 normal;
in mat4 instanceMatrix;
in vec3 aColor;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

out vec3 vN;
out vec3 vP;
out vec3 vCol;

void main() {
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.);
  vP = wp.xyz;
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vCol = aColor;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
