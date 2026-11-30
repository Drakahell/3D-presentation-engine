// Warp: a jump to light speed. The old frame smears into radial star streaks
// rushing out of the focus point; at the peak the streaks are all there is;
// the new frame condenses out of them as the streaks shorten.
#include "color"
#include "hash"

uniform sampler2D tA, tB;
uniform float p;
uniform vec2 uC;      // focus, uv
uniform vec3 uTint;   // streak colour (display-referred)
uniform float uSteps;

// Radial smear of t towards / away from c: s > 0 streaks outward.
vec3 smear(sampler2D t, vec2 uv, vec2 c, float s, float zoom) {
  vec2 d = uv - c;
  vec3 acc = vec3(0.);
  float wsum = 0.;
  int n = int(uSteps);
  float j = hash12(gl_FragCoord.xy);
  for (int i = 0; i < 24; i++) {
    if (i >= n) break;
    float k = (float(i) + j) / float(n);
    float w = 1. - k * .7;
    vec2 q = c + d * (zoom - s * k);
    acc += toLin(texture(t, q).rgb) * w;
    wsum += w;
  }
  return acc / wsum;
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 d = (vUv - uC) * vec2(aspect, 1.);
  float r = length(d);
  float ang = atan(d.y, d.x);
  float life = sin(3.14159 * p);

  // A: zooms in (we fly towards the focus) and streaks; B: arrives from a smaller scale
  float pa = smoothstep(0., .62, p);
  float pb = smoothstep(.38, 1., p);
  vec3 a = smear(tA, vUv, uC, .55 * pa, 1. - .45 * pa);
  vec3 b = smear(tB, vUv, uC, .5 * (1. - pb), 1. + .6 * (1. - pb));
  float mixAB = smoothstep(.42, .62, p);
  vec3 c = mix(a, b, mixAB) * (1. - .88 * life * life);

  // star streaks: thin radial lines, moving outward, longest at the peak
  float lanes = 0.;
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float id = floor(ang * (90. + 70. * fk) / 6.2831853);
    float h = hash11(id + fk * 31.);
    if (h > .45) {
      float head = fract(h * 7.3 + p * (1.6 + h) * 1.4);
      float len = .05 + .5 * life * life;
      float rr = head * 1.6;
      float seg = smoothstep(rr - len, rr, r) * smoothstep(rr + .01, rr, r);
      float thin = 1. - abs(fract(ang * (90. + 70. * fk) / 6.2831853) - .5) * 2.;
      lanes += seg * pow(thin, 14.) * (.4 + h);
    }
  }
  vec3 tint = toLin(uTint);
  c += mix(vec3(.8, .88, 1.), tint, .5) * lanes * life * 1.3;
  // the peak: a soft white-blue bloom from the focus
  c += vec3(.75, .85, 1.) * exp(-r * 9.) * pow(life, 3.) * .35;
  o = vec4(toSrgb(c), 1.);
}
