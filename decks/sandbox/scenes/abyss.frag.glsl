// Heavy test scene A: raymarched gyroid tunnel, scene-linear HDR out (for the
// post chain). Cost scales with uDetail (s.quality) and uLoad (?load= / sandboxLoad stress × s.profile.raymarch).
#include "hash"

uniform float uIn;     // fly-in, 0..1
uniform float uIgnite; // emissive veins, 0..1
uniform float uWarm;   // light colour shift, 0..1
uniform float uDetail; // s.quality
uniform float uLoad;   // stress multiplier

float gyroid(vec3 p) {
  return dot(sin(p), cos(p.yzx));
}

vec2 bend(float z) {
  return vec2(sin(z * .31) * .7, cos(z * .23) * .5);
}

float map(vec3 p) {
  vec3 q = p;
  q.xy -= bend(p.z);
  float tube = 1.55 - length(q.xy); // > 0 inside the carved tunnel
  float shell = abs(gyroid(p * 1.7)) / 1.7 - .07;
  return max(shell, tube) * .7;
}

vec3 normalAt(vec3 p) {
  const vec2 k = vec2(1., -1.) * .0015;
  return normalize(k.xyy * map(p + k.xyy) + k.yyx * map(p + k.yyx) + k.yxy * map(p + k.yxy) + k.xxx * map(p + k.xxx));
}

void main() {
  vec2 uv = (vUv - .5) * vec2(uRes.x / uRes.y, 1.);
  float z = uTime * 1.2 + (1. - uIn) * -6.;
  vec3 ro = vec3(bend(z), z);
  vec3 ta = vec3(bend(z + 2.), z + 2.);
  vec3 fw = normalize(ta - ro);
  vec3 rt = normalize(cross(vec3(sin(uTime * .1) * .3, 1., 0.), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(uv.x * rt + uv.y * up + 1.3 * fw);

  int steps = int(mix(70., 190., uDetail) * uLoad);
  float t = .02 + hash12(gl_FragCoord.xy) * .05;
  float glow = 0.;
  bool hit = false;
  for (int i = 0; i < 1200; i++) {
    if (i >= steps) break;
    vec3 p = ro + rd * t;
    float d = map(p);
    // veins: a finer gyroid's zero set, accumulated as volumetric glow along the ray
    float v = abs(gyroid(p * 5.3 + vec3(0., 0., uTime * .4)));
    glow += .0009 / (.015 + v * v * 60.) * exp(-t * .22);
    if (d < .0008 * t) {
      hit = true;
      break;
    }
    t += d;
    if (t > 28.) break;
  }

  // stress (?load, sandboxLoad): rays above stop early, so more steps cost little; this adds
  // field evaluations in proportion to the load, invisible, none at load 1 (glow + 0.)
  int extra = int(max(0., uLoad - 1.) * 96.);
  float burn = 0.;
  for (int i = 0; i < 8192; i++) {
    if (i >= extra) break;
    burn += map(ro + rd * (.05 + float(i) * .003));
  }
  glow += burn * 1e-12;
  vec3 warm = mix(vec3(.35, .55, 1.), vec3(1., .55, .22), uWarm);
  vec3 col = vec3(.004, .005, .012);
  if (hit) {
    vec3 p = ro + rd * t;
    vec3 n = normalAt(p);
    vec3 lp = vec3(bend(z + 3.5), z + 3.5);
    vec3 l = lp - p;
    float ld = length(l);
    l /= ld;
    float dif = max(dot(n, l), 0.) / (1. + ld * ld * .08);
    float rim = pow(1. - max(dot(n, -rd), 0.), 4.);
    vec3 base = mix(vec3(.12, .13, .16), vec3(.2, .16, .13), uWarm);
    col = base * (dif * 3.5 * warm + .02) + rim * .08 * warm;
  }
  col = mix(col, vec3(.002, .003, .008), 1. - exp(-t * .09)); // fog
  col += glow * uIgnite * warm * 2.5;
  col *= uIn;
  o = vec4(col, 1.);
}
