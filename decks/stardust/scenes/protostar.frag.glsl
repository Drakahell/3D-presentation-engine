// Protostar grain sprite: soft round dot, additive.
precision highp float;

in vec3 vCol;
out vec4 o;

void main() {
  vec2 d = gl_PointCoord * 2. - 1.;
  float f = exp(-dot(d, d) * 3.);
  o = vec4(vCol * f, 1.);
}
