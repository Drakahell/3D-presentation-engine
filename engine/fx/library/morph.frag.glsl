precision highp float;

in vec3 vCol;
in float vA;
out vec4 o;

void main() {
  float r = length(gl_PointCoord * 2. - 1.);
  float a = smoothstep(1., .25, r) * vA;
  o = vec4(min(vCol, vec3(1.)) * a, a * .95);
}
