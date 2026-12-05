// A full-screen quad straight in clip space (no camera).
precision highp float;
in vec3 position;
out vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, .99999, 1.);
}
