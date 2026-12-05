// Match splats: round, soft-edged, premultiplied over.
precision highp float;

in vec3 vCol;
in float vA;
out vec4 o;

void main() {
  float r = length(gl_PointCoord * 2. - 1.);
  float a = (1. - smoothstep(.7, 1., r)) * vA;
  o = vec4(vCol * a, a);
}
