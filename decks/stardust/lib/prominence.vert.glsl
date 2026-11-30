// Prominence loop: a tube with its length coordinate (uv.x) and a seed per loop.
precision highp float;

in vec3 position;
in vec3 normal;
in vec2 uv;
in float seed;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 cameraPosition;

out vec2 vUv;
out float vSeed;
out float vFacing;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.);
  vec3 n = normalize(mat3(modelMatrix) * normal);
  vFacing = abs(dot(n, normalize(cameraPosition - wp.xyz)));
  vUv = uv;
  vSeed = seed;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
