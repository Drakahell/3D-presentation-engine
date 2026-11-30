// Blackbody-ish ramp, k = 0 (dull red) .. 1 (hot blue-white). Linear light.
vec3 heat(float k) {
  k = clamp(k, 0., 1.);
  vec3 a = vec3(1., .18, .03);
  vec3 b = vec3(1., .62, .22);
  vec3 c = vec3(1., .93, .8);
  vec3 d = vec3(.62, .74, 1.);
  return k < .33 ? mix(a, b, k / .33) : k < .66 ? mix(b, c, (k - .33) / .33) : mix(c, d, (k - .66) / .34);
}
