// Heavy test scene B: volumetric cloud with light marching, scene-linear HDR
// out. Cost scales with uDetail (s.quality) and uLoad (?load= stress).
#include "hash"
#include "noise"

uniform float uForm;   // cloud forms, 0..1
uniform float uSun;    // sun rises behind, 0..1
uniform float uBreak;  // cloud thins out, 0..1
uniform float uDetail;
uniform float uLoad;

float fbm3(vec3 p) {
  float a = .5, s = 0.;
  for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; }
  return s / .875;
}

float shapeOf(vec3 p) {
  return 1.25 - length(p * vec3(.75, 1.1, .85)) - .95 + (1. - uForm) * -1.3 - uBreak * .55;
}

vec3 drift(vec3 p) {
  return p * 1.3 + vec3(uTime * .16, 0., uTime * .065);
}

// full detail for the view ray, a cheap version for the shadow rays
float density(vec3 p) {
  float sh = shapeOf(p);
  if (sh < -1.5) return 0.; // noise cannot reach above zero here: skip it
  return clamp((sh + fbm(drift(p)) * 1.15 + vnoise(drift(p) * 2.9) * .3) * 2.2, 0., 1.);
}
float densityLo(vec3 p) {
  float sh = shapeOf(p);
  if (sh < -1.35) return 0.;
  return clamp((sh + fbm3(drift(p)) * 1.15 + .15) * 2.2, 0., 1.);
}

void main() {
  vec2 uv = (vUv - .5) * vec2(uRes.x / uRes.y, 1.);
  vec3 ro = vec3(0., 0., -4.2);
  vec3 rd = normalize(vec3(uv, 1.6));
  vec3 sunDir = normalize(vec3(-.35, mix(-.55, .3, uSun), 1.));
  vec3 sunCol = vec3(1., .78, .52) * (2. + 26. * uSun);

  // sky behind: dark gradient + HDR sun disk
  vec3 sky = mix(vec3(.006, .007, .014), vec3(.03, .02, .03), smoothstep(-.4, .5, uv.y));
  float s = max(dot(rd, sunDir), 0.);
  sky += sunCol * (pow(s, 900.) * 4. + pow(s, 40.) * .08);

  int steps = int(mix(28., 64., uDetail) * uLoad);
  int lsteps = int(mix(2., 4., uDetail));
  float t0 = 2.2, t1 = 6.4;
  float dt = (t1 - t0) / float(steps);
  float t = t0 + dt * hash12(gl_FragCoord.xy);
  vec3 acc = vec3(0.);
  float trans = 1.;
  for (int i = 0; i < 1200; i++) {
    if (i >= steps || trans < .01) break;
    vec3 p = ro + rd * t;
    float d = density(p);
    if (d > .001) {
      // light march towards the sun
      float od = 0.;
      for (int j = 0; j < 12; j++) {
        if (j >= lsteps) break;
        od += densityLo(p + sunDir * (float(j) + .5) * .35);
      }
      float shadow = exp(-od * .35 * 2.6);
      float phase = .3 + 1.4 * pow(max(dot(rd, sunDir), 0.), 6.);
      vec3 lit = sunCol * shadow * phase * .35 + vec3(.05, .06, .1) * (1. + uSun);
      float a = 1. - exp(-d * dt * 7.);
      acc += trans * a * lit;
      trans *= 1. - a;
    }
    t += dt;
  }
  o = vec4(sky * trans + acc, 1.);
}
