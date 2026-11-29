// Colour helpers. All shading happens in linear light; convert at the edges.

vec3 toLin(vec3 c) {
  return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c));
}

vec3 toSrgb(vec3 c) {
  c = max(c, 0.);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
}

float luma(vec3 c) {
  return dot(c, vec3(.2126, .7152, .0722));
}
