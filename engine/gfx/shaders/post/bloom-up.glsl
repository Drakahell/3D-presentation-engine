// Bloom pyramid, upsample step: 3x3 tent of the smaller level, added onto the
// current one (additive blending) with weight uWeight.
uniform sampler2D tSrc;
uniform float uWeight;

void main() {
  vec2 t = 1. / vec2(textureSize(tSrc, 0));
  vec3 s = texture(tSrc, vUv).rgb * 4.;
  s += (texture(tSrc, vUv + vec2(t.x, 0.)).rgb + texture(tSrc, vUv - vec2(t.x, 0.)).rgb +
        texture(tSrc, vUv + vec2(0., t.y)).rgb + texture(tSrc, vUv - vec2(0., t.y)).rgb) * 2.;
  s += texture(tSrc, vUv + t).rgb + texture(tSrc, vUv - t).rgb +
       texture(tSrc, vUv + vec2(t.x, -t.y)).rgb + texture(tSrc, vUv + vec2(-t.x, t.y)).rgb;
  o = vec4(s / 16. * uWeight, 1.);
}
