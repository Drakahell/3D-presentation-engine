// Planet ring (engine/world/planet.ts): a flat annulus in the planet's XZ plane.
precision highp float;
in vec3 position;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
out vec3 vObj;   // object space, planet radii
void main() {
  vObj = position;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.);
}
