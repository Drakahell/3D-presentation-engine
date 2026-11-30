// A planet lit by a star: day map, optional city lights and moving clouds,
// ocean glint, an atmospheric rim, and scorching when the star gets too close.
// Linear HDR out.
precision highp float;
#include "color"

in vec3 vN;
in vec3 vP;
in vec3 vLocal;
in vec2 vUv;
out vec4 o;

uniform vec3 cameraPosition;
uniform sampler2D uDay;
uniform sampler2D uNight;
uniform sampler2D uClouds;
uniform float uHasNight;
uniform float uHasClouds;
uniform float uOcean;    // glint strength (0 for rocky planets)
uniform vec3 uSunPos;    // world
uniform vec3 uSunCol;    // linear, intensity included
uniform vec3 uAtmo;      // rim colour (linear)
uniform float uAtmoAmt;
uniform float uTime;
uniform float uScorch;   // 0..1: glowing, molten surface
uniform float uFade;     // 0..1

void main() {
  vec3 n = normalize(vN);
  vec3 l = normalize(uSunPos - vP);
  vec3 vd = normalize(cameraPosition - vP);
  float ndl = dot(n, l);
  float mu = clamp(dot(n, vd), 0., 1.);

  vec3 day = texture(uDay, vUv).rgb;
  float cl = uHasClouds > .5 ? texture(uClouds, vUv + vec2(uTime * .004, 0.)).r : 0.;
  vec3 albedo = mix(day, vec3(.95), cl * .85);
  float diff = max(ndl, 0.);
  // soft terminator: a little light wraps round
  float wrap = smoothstep(-.12, .25, ndl);
  vec3 col = albedo * uSunCol * mix(diff, wrap * .35, .15);

  // ocean glint: where the day map is blue and there are no clouds
  float water = smoothstep(.02, .12, day.b - max(day.r, day.g)) * (1. - cl) * uOcean;
  vec3 h = normalize(l + vd);
  col += uSunCol * water * (pow(max(dot(n, h), 0.), 300.) * .5 + pow(max(dot(n, h), 0.), 40.) * .05) * step(0., ndl);

  // city lights on the night side
  if (uHasNight > .5) col += texture(uNight, vUv).rgb * vec3(1., .75, .45) * smoothstep(.05, -.25, ndl) * (1. - cl) * 1.4;

  // atmosphere: brighter towards the limb on the lit side
  float rim = pow(1. - mu, 3.) * smoothstep(-.35, .5, ndl);
  col += uAtmo * rim * uAtmoAmt;

  // scorch: molten red glow from the surface
  col = mix(col, vec3(1., .22, .05) * (1.2 + .8 * diff) * (.6 + .4 * luma(day)), uScorch);
  o = vec4(col * uFade, 1.);
}
