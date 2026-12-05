// 3D simplex noise (gradient noise on a simplex grid: no axis-aligned blocks,
// smooth derivatives), output -1..1, and the fractal sums planets are made of.
// snoise: after Ian McEwan / Ashima Arts (MIT licence), github.com/ashima/webgl-noise.
#ifndef SIMPLEX_GLSL
#define SIMPLEX_GLSL

vec3 snMod289(vec3 x) { return x - floor(x * (1. / 289.)) * 289.; }
vec4 snMod289(vec4 x) { return x - floor(x * (1. / 289.)) * 289.; }
vec4 snPermute(vec4 x) { return snMod289(((x * 34.) + 10.) * x); }

float snoise(vec3 v) {
  const vec2 C = vec2(1. / 6., 1. / 3.);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1. - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - .5;
  i = snMod289(i);
  vec4 p = snPermute(snPermute(snPermute(i.z + vec4(0., i1.z, i2.z, 1.)) + i.y + vec4(0., i1.y, i2.y, 1.)) + i.x + vec4(0., i1.x, i2.x, 1.));
  vec4 j = p - 49. * floor(p * (1. / 49.));
  vec4 x_ = floor(j * (1. / 7.));
  vec4 y_ = floor(j - 7. * x_);
  vec4 x = (x_ * 2. + .5) / 7. - 1.;
  vec4 y = (y_ * 2. + .5) / 7. - 1.;
  vec4 h = 1. - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2. + 1.;
  vec4 s1 = floor(b1) * 2. + 1.;
  vec4 sh = -step(h, vec4(0.));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = inversesqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;
  vec4 m = max(.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.);
  m = m * m;
  return 105. * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

/** Fractal sum, 0..1-ish; `oct` octaves, lacunarity 2.07, gain `gain`. */
float sfbm(vec3 p, int oct, float gain) {
  float s = 0., a = .5, n = 0.;
  for (int i = 0; i < 16; i++) {
    if (i >= oct) break;
    s += a * snoise(p);
    n += a;
    p = p * 2.07 + vec3(19.1, 7.3, 31.7);
    a *= gain;
  }
  return .5 + .5 * s / n;
}

/** Ridged multifractal: sharp crests (mountain ranges, cracks), 0..1; each octave weighted by the last. */
float sridged(vec3 p, int oct) {
  float s = 0., a = .5, w = 1., n = 0.;
  for (int i = 0; i < 16; i++) {
    if (i >= oct) break;
    float v = 1. - abs(snoise(p));
    v *= v;
    v *= w;
    w = clamp(v * 2., 0., 1.);
    s += a * v;
    n += a;
    p = p * 2.13 + vec3(5.3, 11.7, 3.1);
    a *= .52;
  }
  return s / n;
}

/** Domain warp: a smooth vector field to bend coordinates with (-1..1 per axis). */
vec3 swarp(vec3 p) {
  return vec3(snoise(p + vec3(1.7, 9.2, 4.1)), snoise(p + vec3(8.3, 2.8, 7.7)), snoise(p + vec3(5.2, 6.4, 1.3)));
}

#endif
