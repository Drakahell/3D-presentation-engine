// Dust grain sprite: a soft square-ish speck (alpha blended over the base).
precision highp float;

in vec4 vCol;
out vec4 o;

void main() {
  vec2 d = abs(gl_PointCoord * 2. - 1.);
  float m = max(d.x, d.y);
  float f = 1. - smoothstep(.55, 1., m);
  o = vec4(vCol.rgb, vCol.a * f);
}
