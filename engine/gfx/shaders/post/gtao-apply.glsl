// Ambient occlusion onto the HDR image at full resolution: the four nearest
// half-resolution values, weighted bilinearly and by how close their depth is
// to this pixel's (a joint bilateral upsample: no halo along silhouettes).
uniform sampler2D tSrc;
uniform sampler2D tAo;    // half resolution: r = visibility, g = view depth
uniform sampler2D tDepth; // full resolution
uniform mat4 uInvProj;
uniform float uStrength;

void main() {
  vec3 c = texture(tSrc, vUv).rgb;
  float d = texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r;
  if (d >= 1.) {
    o = vec4(c, 1.);
    return;
  }
  vec4 vp = uInvProj * vec4(vec3(vUv, d) * 2. - 1., 1.);
  float z = -vp.z / vp.w;
  vec2 size = vec2(textureSize(tAo, 0));
  vec2 g = vUv * size - .5;
  ivec2 b = ivec2(floor(g));
  vec2 f = fract(g);
  ivec2 hi = ivec2(size) - 1;
  float sum = 0.;
  float wsum = 0.;
  for (int j = 0; j < 2; j++) {
    for (int i = 0; i < 2; i++) {
      vec2 s = texelFetch(tAo, clamp(b + ivec2(i, j), ivec2(0), hi), 0).rg;
      float wb = (i == 0 ? 1. - f.x : f.x) * (j == 0 ? 1. - f.y : f.y) + 1e-4;
      float wd = 1. / (1. + abs(s.g - z) / max(z, 1e-3) * 40.);
      sum += s.r * wb * wd;
      wsum += wb * wd;
    }
  }
  // none of the four is at this depth (a surface thinner than a half-resolution texel): no occlusion
  float ao = wsum > .05 ? sum / wsum : 1.;
  o = vec4(c * mix(1., ao, uStrength), 1.);
}
