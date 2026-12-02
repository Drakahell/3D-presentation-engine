// Depth of field, step 3 (full resolution): the sharp image where the gathered
// blur is under a pixel wide, the blurred one beyond.
uniform sampler2D tSrc;
uniform sampler2D tBlur; // half resolution: rgb, a = blur radius (half-resolution pixels)

void main() {
  vec3 sharp = texture(tSrc, vUv).rgb;
  vec4 b = texture(tBlur, vUv);
  float t = smoothstep(.35, 1.1, b.a);
  o = vec4(mix(sharp, b.rgb, t), 1.);
}
