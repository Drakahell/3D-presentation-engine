// Tone mapping: scene-linear HDR (Rec.709 primaries) -> display-linear 0..1.
// Encode with toSrgb() afterwards.

// AgX (Troy Sobotka), polynomial fit of the base contrast curve (Benjamin Wrensch).
vec3 agxCurve(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + .4298 * x2 + .1191 * x - .00232;
}

vec3 tonemapAgx(vec3 c) {
  const mat3 inset = mat3(.842479062253094, .0423282422610123, .0423756549057051,
                          .0784335999999992, .878468636469772, .0784336,
                          .0792237451477643, .0791661274605434, .879142973793104);
  const mat3 outset = mat3(1.19687900512017, -.0528968517574562, -.0529716355144438,
                           -.0980208811401368, 1.15190312990417, -.0980434501171241,
                           -.0990297440797205, -.0989611768448433, 1.15107367264116);
  const float minEv = -12.47393, maxEv = 4.026069;
  c = inset * max(c, 0.);
  c = clamp((log2(max(c, 1e-10)) - minEv) / (maxEv - minEv), 0., 1.);
  c = agxCurve(c);
  c = outset * c;
  // AgX output is display-encoded (~gamma 2.2); return display-linear like the others.
  return pow(max(c, 0.), vec3(2.2));
}

// ACES fitted (Stephen Hill), RRT + ODT approximation.
vec3 tonemapAces(vec3 c) {
  const mat3 inM = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777);
  const mat3 outM = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602);
  c = inM * c;
  vec3 a = c * (c + .0245786) - .000090537;
  vec3 b = c * (.983729 * c + .4329510) + .238081;
  return clamp(outM * (a / b), 0., 1.);
}

// Luminance-preserving Reinhard on max channel: gentle, keeps hues.
vec3 tonemapSoft(vec3 c) {
  float m = max(max(c.r, c.g), c.b);
  return c / (1. + m);
}
