// A planet dot: a solid core (a third of the sprite) and a soft halo.
precision highp float;
in vec3 vCol;
out vec4 o;
void main() {
  float r = length(gl_PointCoord * 2. - 1.) * 3.;   // 1 = the dot's edge
  float core = 1. - smoothstep(.75, 1.05, r);
  float halo = exp(-r * r * .45) * .35;
  float k = core + halo;
  if (k < .004) discard;
  o = vec4(vCol * k, 1.);
}
