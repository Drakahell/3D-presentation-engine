// Spheres: stars, planets, atmosphere shells.
precision highp float;
in vec3 position;
in vec3 normal;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
out vec3 vN;     // world normal
out vec3 vP;     // world position
out vec3 vL;     // object-space position (unit sphere)
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.);
  vP = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vL = position;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
