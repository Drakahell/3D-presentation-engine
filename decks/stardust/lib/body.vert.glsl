// Shared vertex shader for spheres and shells (stars, planets, atmospheres, sky).
precision highp float;

in vec3 position;
in vec3 normal;
in vec2 uv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

out vec3 vN;     // world normal
out vec3 vP;     // world position
out vec3 vLocal; // object-space position
out vec2 vUv;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.);
  vP = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vLocal = position;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
