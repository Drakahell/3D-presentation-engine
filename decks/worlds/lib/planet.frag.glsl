// A procedural planet lit by one star. Kinds (uKind):
//   0 gas giant  — latitude bands warped by turbulence, a few oval storms
//   1 rocky      — continents/maria from fbm, craters, dusty colours
//   2 ocean      — deep water with a sun glint, islands, white clouds
//   3 ice        — bright plains crossed by dark cracks
//   4 lava       — dark crust, glowing cracks on the night side too
// Colours uA (dark), uB (mid), uC (light) are linear. Soft terminator,
// atmosphere rim lit from the star's side, night side nearly black.
// Linear HDR out.
precision highp float;
#include "noise"

in vec3 vN;
in vec3 vP;
in vec3 vL;
out vec4 o;

uniform vec3 cameraPosition;
uniform vec3 uSunPos;
uniform vec3 uSunColor;     // linear, includes intensity
uniform float uKind;
uniform vec3 uA, uB, uC;
uniform float uSeed;
uniform vec3 uAtmo;         // rim colour (linear)
uniform float uAtmoAmount;
uniform float uClouds;
uniform float uTime;
uniform float uAmbient;
uniform float uFade;        // 0 hidden .. 1 shown (dims to black)

float crater(vec3 q, float scale) {
  vec3 p = q * scale;
  vec3 i = floor(p), f = fract(p);
  float k = 0.;
  for (int z = 0; z <= 1; z++)
    for (int y = 0; y <= 1; y++)
      for (int x = 0; x <= 1; x++) {
        vec3 g = vec3(x, y, z);
        vec3 c = g + vec3(hash13(i + g + uSeed), hash13(i + g + uSeed + 5.), hash13(i + g + uSeed + 9.)) * .8;
        float r = .15 + .25 * hash13(i + g + uSeed + 13.);
        float d = length(f - c) / r;
        k += smoothstep(1.05, .9, d) * (smoothstep(.4, 1., d) - .5) * step(.55, hash13(i + g + 3.));
      }
  return k;
}

void main() {
  vec3 n = normalize(vN);
  vec3 L = normalize(uSunPos - vP);
  vec3 V = normalize(cameraPosition - vP);
  vec3 q = normalize(vL);
  float lat = q.y;
  vec3 alb;
  float spec = 0.;
  float emit = 0.;
  vec3 emitCol = vec3(0.);
  float cloud = 0.;

  if (uKind < .5) {
    float w = fbm(q * vec3(2., 6., 2.) + uSeed) * 1.4 + fbm(q * 9. + uSeed * 2.) * .35;
    float b = sin(lat * 18. + w * 3.2 + uSeed);
    float b2 = sin(lat * 41. + w * 5.);
    float t = .5 + .35 * b + .15 * b2;
    alb = mix(uA, uB, smoothstep(.2, .6, t));
    alb = mix(alb, uC, smoothstep(.62, .95, t) * .9);
    // storms: ovals at a few latitudes
    vec2 sc = vec2(atan(q.z, q.x) * 1.6, lat * 9.);
    float st = smoothstep(.78, .92, fbm(vec3(sc, uSeed + 3.)));
    alb = mix(alb, uC * 1.05, st * .7);
  } else if (uKind < 1.5) {
    float h = fbm(q * 2.6 + uSeed) * .7 + fbm(q * 9. + uSeed) * .3;
    alb = mix(uA, uB, smoothstep(.35, .65, h));
    alb = mix(alb, uC, smoothstep(.7, .9, fbm(q * 20. + uSeed)) * .35);
    float c = crater(q, 7.) + crater(q, 17.) * .6;
    alb *= 1. + .45 * c;
    n = normalize(n + (vec3(fbm(q * 30.), fbm(q * 30. + 4.), fbm(q * 30. + 8.)) - .5) * .25);
  } else if (uKind < 2.5) {
    float h = fbm(q * 2.2 + uSeed) * .75 + fbm(q * 8. + uSeed) * .25;
    float land = smoothstep(.6, .63, h);
    alb = mix(uA, uB, land);
    alb = mix(alb, uC, land * smoothstep(.72, .8, h));
    spec = 1. - land;
    float cw = fbm(q * vec3(3., 6., 3.) + vec3(uTime * .01, 0., 0.) + uSeed * 3.);
    cloud = smoothstep(.5, .75, cw + .15 * fbm(q * 14.)) * uClouds;
  } else if (uKind < 3.5) {
    float h = fbm(q * 3. + uSeed);
    alb = mix(uB, uC, smoothstep(.3, .7, h));
    float cr = 1. - abs(fbm(q * 5. + uSeed * 2.) * 2. - 1.);
    alb = mix(alb, uA, smoothstep(.9, .97, cr) * .8);
    spec = .25;
  } else {
    float h = fbm(q * 4. + uSeed);
    float cr = 1. - abs(fbm(q * 6. + uSeed * 2.) * 2. - 1.);
    alb = mix(uA, uB, smoothstep(.4, .7, h) * .5);
    emit = smoothstep(.86, .97, cr);
    emitCol = uC * (2.5 + 1.5 * fbm(q * 20. + uTime * .2));
  }

  float nl = dot(n, L);
  float diff = smoothstep(-.08, .45, nl) * max(nl, 0.) * .65 + max(nl, 0.) * .35;
  vec3 c = alb * uSunColor * diff;
  // a wet glint
  vec3 H = normalize(L + V);
  c += uSunColor * spec * pow(max(dot(n, H), 0.), 90.) * .9 * step(0., nl);
  // clouds over everything, lit the same way
  c = mix(c, vec3(.92) * uSunColor * diff, cloud);
  c += alb * uAmbient;
  c += emitCol * emit * (1. - .5 * cloud);
  // atmosphere: a rim on the lit side, deepening towards the terminator
  float mu = clamp(dot(n, V), 0., 1.);
  float rim = pow(1. - mu, 3.) * uAtmoAmount;
  float lit = smoothstep(-.3, .5, nl);
  c = c * (1. - rim * .6) + uAtmo * rim * lit * length(uSunColor) * .5;
  o = vec4(c * uFade, 1.);
}
