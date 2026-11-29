uniform sampler2D tSrc;

void main() {
  o = texture(tSrc, vUv);
}
