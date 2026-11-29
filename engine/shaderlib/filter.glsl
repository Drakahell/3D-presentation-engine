// Smooth texture filtering.

// Cubic B-spline sampling from 4 bilinear fetches. The result is C2-smooth, so
// fields upsampled from low-resolution targets (blurred masks, distance fields)
// have no texel-grid creases: iso-lines and fwidth() stay smooth.
vec4 textureBicubic(sampler2D t, vec2 uv) {
  vec2 size = vec2(textureSize(t, 0));
  vec2 px = uv * size - .5;
  vec2 f = fract(px);
  vec2 base = floor(px);
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1. - 3. * f + 3. * f2 - f3) / 6.;
  vec2 w1 = (4. - 6. * f2 + 3. * f3) / 6.;
  vec2 w2 = (1. + 3. * f + 3. * f2 - 3. * f3) / 6.;
  vec2 w3 = f3 / 6.;
  vec2 s0 = w0 + w1, s1 = w2 + w3;
  // texel i has its centre at uv (i + .5) / size; each fetch lands between two texels
  vec2 c0 = (base - .5 + w1 / s0) / size;  // texels base-1, base
  vec2 c1 = (base + 1.5 + w3 / s1) / size; // texels base+1, base+2
  return (texture(t, vec2(c0.x, c0.y)) * s0.x + texture(t, vec2(c1.x, c0.y)) * s1.x) * s0.y
       + (texture(t, vec2(c0.x, c1.y)) * s0.x + texture(t, vec2(c1.x, c1.y)) * s1.x) * s1.y;
}
