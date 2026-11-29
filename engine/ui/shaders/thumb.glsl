// Thumbnail: the 1920x1080 safe frame of a display-referred target, box-filtered
// down to a small 8-bit image (4x4 bilinear taps per output pixel ~ 8x8 texels).
uniform sampler2D tSrc;
uniform vec4 uRect; // safe frame in source uv: x0, y0, width, height
uniform vec2 uTap;  // source uv between taps

void main() {
  vec2 uv = uRect.xy + vUv * uRect.zw;
  vec3 c = vec3(0.);
  for (int y = 0; y < 4; y++)
    for (int x = 0; x < 4; x++) c += texture(tSrc, uv + (vec2(x, y) - 1.5) * uTap).rgb;
  o = vec4(clamp(c / 16., 0., 1.), 1.);
}
