// The zone disc: a flat square in the orbital plane; the fragment shader draws
// the rings from the distance to the centre.
precision highp float;
in vec3 position;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
out vec2 vP;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.);
  vP = wp.xz;     // the disc sits at the system's centre, unrotated
  gl_Position = projectionMatrix * viewMatrix * wp;
}
