// A camera-facing quad around a planet (uSize: half-width, world units).
precision highp float;
in vec3 position;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform float uSize;
out vec2 vQ;
void main() {
  vQ = position.xy;
  vec4 c = viewMatrix * modelMatrix * vec4(0., 0., 0., 1.);
  c.xy += position.xy * uSize;
  gl_Position = projectionMatrix * c;
}
