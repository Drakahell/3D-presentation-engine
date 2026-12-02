// Depth of field, step 1 (half resolution): colour (the 2x2 average) and the
// signed circle of confusion in half-resolution pixels (< 0 in front of the
// focus, > 0 behind). Thin-lens shape: coc = aperture * (1 - focus / z),
// clamped to ±uMaxCoc. The nearest of the 2x2 depths wins, so a sharp edge in
// front keeps its full extent.
uniform sampler2D tSrc;
uniform sampler2D tDepth;
uniform mat4 uInvProj;
uniform float uFocus;    // view units
uniform float uAperture; // coc at infinity, half-resolution pixels
uniform float uMaxCoc;   // half-resolution pixels

float viewZ(float d, vec2 uv) {
  vec4 p = uInvProj * vec4(vec3(uv, d) * 2. - 1., 1.);
  return max(-p.z / p.w, 1e-4);
}

void main() {
  vec3 c = texture(tSrc, vUv).rgb; // linear filter: the 2x2 average
  ivec2 p = ivec2(gl_FragCoord.xy) * 2;
  ivec2 hi = textureSize(tDepth, 0) - 1;
  float d = min(
    min(texelFetch(tDepth, min(p, hi), 0).r, texelFetch(tDepth, min(p + ivec2(1, 0), hi), 0).r),
    min(texelFetch(tDepth, min(p + ivec2(0, 1), hi), 0).r, texelFetch(tDepth, min(p + ivec2(1, 1), hi), 0).r)
  );
  float coc = d >= 1. ? uAperture : uAperture * (1. - uFocus / viewZ(d, vUv));
  o = vec4(c, clamp(coc, -uMaxCoc, uMaxCoc));
}
