// Disintegrate grains: little squares (pixels of the frame) with soft edges,
// premultiplied over.
precision highp float;

in vec3 vCol;
in float vA;
out vec4 o;

void main() {
  vec2 d = abs(gl_PointCoord * 2. - 1.);
  float a = (1. - smoothstep(.75, 1., max(d.x, d.y))) * vA;
  o = vec4(vCol * a, a);
}
