// Camera motion blur: each pixel's screen motion over the shutter comes from
// its depth and two camera poses (uShutter: clip now -> clip `shutter`
// seconds earlier, world.ts); the image is averaged along that path, centred
// on the pixel. Objects that move on their own are not blurred (no velocity
// buffer). Motion is capped at uMaxLen of the frame height.
uniform sampler2D tSrc;
uniform sampler2D tDepth;
uniform mat4 uShutter;
uniform float uSamples;
uniform float uMaxLen;
uniform float uFrame;

const int MAX_SAMPLES = 32;

void main() {
  float d = texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r;
  vec4 q = uShutter * vec4(vec3(vUv, d) * 2. - 1., 1.);
  vec2 prev = q.xy / q.w * .5 + .5;
  vec2 v = vUv - prev;
  if (q.w <= 0.) v = vec2(0.);
  // in frame-height units: cap the length
  vec2 vh = v * vec2(uRes.x / uRes.y, 1.);
  float len = length(vh);
  if (len > uMaxLen) v *= uMaxLen / len;
  if (len * uRes.y < .5) {
    o = vec4(texture(tSrc, vUv).rgb, 1.);
    return;
  }
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))) + uFrame * .618034);
  int n = int(uSamples);
  vec3 acc = vec3(0.);
  for (int i = 0; i < MAX_SAMPLES; i++) {
    if (i >= n) break;
    float t = (float(i) + j) / float(n) - .5;
    acc += texture(tSrc, vUv + v * t).rgb;
  }
  o = vec4(acc / float(n), 1.);
}
