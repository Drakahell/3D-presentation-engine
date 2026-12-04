// Shatter background: the frame behind the shards, coming up from dark (burst)
// or going down to dark (gather).
uniform sampler2D tSrc;
uniform float uLight;

void main() {
  o = vec4(texture(tSrc, vUv).rgb * uLight, 1.);
}
