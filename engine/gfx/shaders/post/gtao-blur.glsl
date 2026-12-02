// GTAO denoise at half resolution: a 5x5 window centred on the pixel whose edge
// rows and columns weigh 1/2 (each phase of the 4x4 noise pattern counts exactly
// once, and the result is not shifted), weighted by depth similarity so
// occlusion does not bleed across edges.
uniform sampler2D tAo; // r = visibility, g = view depth

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 hi = textureSize(tAo, 0) - 1;
  vec2 c = texelFetch(tAo, p, 0).rg;
  float sum = 0.;
  float wsum = 0.;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      vec2 s = texelFetch(tAo, clamp(p + ivec2(x, y), ivec2(0), hi), 0).rg;
      float tent = (abs(x) == 2 ? .5 : 1.) * (abs(y) == 2 ? .5 : 1.);
      float w = tent / (1. + abs(s.g - c.g) / max(c.g, 1e-3) * 40.);
      sum += s.r * w;
      wsum += w;
    }
  }
  o = vec4(sum / wsum, c.g, 0., 1.);
}
