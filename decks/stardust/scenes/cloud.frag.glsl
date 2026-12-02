// Cloud: a raymarched molecular cloud — dark dust, glowing hydrogen, a young
// star lighting it from inside, and (uClump) collapsing knots that warm up.
// Cost scales with uDetail (s.quality). Drawn as a temporal pass (cloud.ts):
// uFrame moves the march's start offset every frame so the history averages
// the step noise away.
#include "../lib/space.glsl"

uniform float uIn;
uniform float uClump;
uniform float uDetail;
uniform float uFrame;

const vec3 STAR = vec3(.75, .18, 1.6);

void main() {
  vec2 p = stageP();
  float tt = uTime;
  vec3 ro = vec3(0., 0., -2.2 + tt * .025);
  vec3 rd = normalize(vec3(p, 1.25));

  vec3 bgc = stars(p + vec2(tt * .002, 0.), tt) * .8;
  int steps = int(mix(22., 48., uDetail));
  float len = 4.2;
  float dt = len / float(steps);
  float t = .3 + dt * hash12(gl_FragCoord.xy + fract(tt + uFrame * .618034) * 61.);
  vec3 acc = vec3(0.);
  float T = 1.;
  float Tstar = 1.;
  for (int i = 0; i < 48; i++) {
    if (i >= steps || T < .02) break;
    vec3 pos = ro + rd * t;
    vec3 w = pos * .8 + vec3(tt * .01, 0., 0.);
    float n = fbm(w);
    float d = smoothstep(.56, .84, n);
    // knots: compact dense regions that shrink and heat up with uClump
    float knot = 0.;
    if (uClump > 0. && d > .05) knot = smoothstep(mix(.86, .76, uClump), .9, fbm(pos * 2.1 + 17.)) * uClump;
    d += knot * 1.8;
    if (d > .003) {
      vec3 ls = STAR - pos;
      float dl2 = dot(ls, ls);
      vec3 ha = mix(vec3(.9, .18, .28), vec3(1., .45, .35), n);   // hydrogen glow
      vec3 refl = vec3(.35, .55, 1.) * 1.2 / (1. + dl2 * 22.);       // starlight on dust
      vec3 em = d * (ha * (.03 + 1.1 * smoothstep(.62, .82, n)) + refl * .6) + knot * vec3(1., .32, .12) * 7.;
      acc += T * em * dt;
      T *= exp(-d * 4.5 * dt);
    }
    if (pos.z < STAR.z) Tstar = T;
    t += dt;
  }
  // the young star itself, seen through the dust in front of it
  vec2 sp = STAR.xy / (STAR.z - ro.z) * 1.25;
  float r = length(p - sp);
  vec3 star = vec3(.75, .85, 1.) * (exp(-r * r * 9000.) * 6. + .012 / (r + .01));
  vec3 c = bgc * T + acc + star * Tstar;
  o = vec4(c * uIn, 1.);
}
