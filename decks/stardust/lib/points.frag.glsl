// Star sprite: a tight core with a faint halo (the sprite is 3x the core size). Additive.
precision highp float;

in vec3 vCol;
out vec4 o;

void main() {
  vec2 d = gl_PointCoord * 2. - 1.;
  float r2 = dot(d, d) * 9.; // in core radii
  float f = exp(-r2 * 1.2) + .04 / (1. + r2 * 2.);
  o = vec4(vCol * f * 2., 1.);
}
