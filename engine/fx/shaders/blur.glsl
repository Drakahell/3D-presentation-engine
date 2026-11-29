// fx.blur: one direction of a 9-tap gaussian (sigma = 2 steps), 5 bilinear fetches.
uniform sampler2D tSrc;
uniform vec2 uStep; // uv per step

void main() {
  // weights for offsets 0, 1, 2, 3, 4 (sigma 2), pairs merged into bilinear fetches
  const float w0 = .2026, w12 = .1790 + .1210, w34 = .0648 + .0270;
  const float o12 = 1. + .1210 / w12, o34 = 3. + .0270 / w34;
  vec4 c = texture(tSrc, vUv) * w0;
  c += (texture(tSrc, vUv + uStep * o12) + texture(tSrc, vUv - uStep * o12)) * w12;
  c += (texture(tSrc, vUv + uStep * o34) + texture(tSrc, vUv - uStep * o34)) * w34;
  o = c / (w0 + 2. * (w12 + w34));
}
