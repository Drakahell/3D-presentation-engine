// A star's image: a tight core plus a faint wing (the lens' point spread).
precision highp float;
in vec3 vCol;
in float vSharp;
out vec4 o;
void main() {
  vec2 d = (gl_PointCoord * 2. - 1.) * 2.5;  // in units of the core radius... scaled to the sprite
  float r2 = dot(d, d);
  float core = exp(-r2 * 2.2);
  float wing = exp(-sqrt(r2) * 2.6) * .06;
  float k = core + wing;
  if (k < .002) discard;
  o = vec4(vCol * k, 1.);
}
