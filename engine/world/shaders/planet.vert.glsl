// Planet proxy (engine/world/planet.ts): a coarse sphere that only marks the
// pixels to shade; the fragment shader intersects the exact sphere itself.
precision highp float;
in vec3 position;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform float uProxy;   // proxy radius in planet radii (covers the exact silhouette)
out vec3 vObj;          // object-space point on the proxy (planet radii)
void main() {
  vObj = position * uProxy;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(vObj, 1.);
}
