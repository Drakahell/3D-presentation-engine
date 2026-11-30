// Galaxy point sprite: a soft round dot. Light adds; dust is multiplied as (1 - o).
precision highp float;

in vec3 vCol;
out vec4 o;

void main() {
  vec2 d = gl_PointCoord * 2. - 1.;
  float r2 = dot(d, d);
#ifdef DUST
  float f = max(0., 1. - r2) * max(0., 1. - r2);
  o = vec4(clamp(vCol * f, 0., .95), 1.);
#else
  o = vec4(vCol * exp(-r2 * 3.), 1.);
#endif
}
