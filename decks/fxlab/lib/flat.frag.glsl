// Flat looks for the transition lab: four procedural pictures with strong
// shapes and colour (transitions read well over them). uLook picks one.
#include "color"
#include "hash"
#include "noise"

uniform float uLook;
uniform float uK;     // build-up 0..1
uniform float uShift; // second beat 0..1
uniform vec2 uSun;    // uv of the focal point

void main() {
  float asp = uRes.x / uRes.y;
  vec2 q = vec2((vUv.x - .5) * asp, vUv.y - .5);
  vec3 c;
  if (uLook < .5) {
    // dawn: sky gradient, a sun on the horizon, haze bands
    float y = vUv.y;
    c = mix(vec3(.95, .45, .2), vec3(.08, .12, .35), smoothstep(.25, .95, y));
    c = mix(c, vec3(.03, .03, .06), smoothstep(.32, .2, y));
    vec2 d = (vUv - uSun) * vec2(asp, 1.);
    float r = length(d);
    c += vec3(1., .75, .4) * (smoothstep(.09, .085, r) * 1.6 + exp(-r * 6.) * .6) * uK;
    c *= .85 + .15 * fbm(vec2(vUv.x * 3., vUv.y * 40. + uShift));
  } else if (uLook < 1.5) {
    // tide: layered waves
    c = vec3(.02, .06, .1);
    for (int i = 0; i < 6; i++) {
      float fi = float(i);
      float h = .2 + fi * .1 + .03 * sin(q.x * (4. + fi) + fi * 1.7 + uShift * 2.) * uK;
      c = mix(c, mix(vec3(.05, .45, .55), vec3(.85, .95, .9), fi / 6.), smoothstep(h + .004, h - .004, vUv.y) * .35);
    }
  } else if (uLook < 2.5) {
    // dots: a lattice of glowing dots, sized by distance to the focal point
    c = vec3(.015, .02, .05);
    vec2 g = vUv * vec2(asp, 1.) * 14.;
    vec2 cell = floor(g);
    vec2 f = fract(g) - .5;
    float d = length((cell + .5) / 14. - uSun * vec2(asp, 1.));
    float rad = .08 + .3 * smoothstep(.8, 0., d) * uK + .05 * hash12(cell) * uShift;
    vec3 col = mix(vec3(.3, .55, 1.), vec3(1., .45, .65), hash12(cell + 3.));
    c += col * smoothstep(rad, rad - .04, length(f));
  } else {
    // bands: diagonal colour bands
    float t = (q.x + q.y * .6) * 4. + uShift;
    float b = floor(t);
    vec3 pal[4] = vec3[4](vec3(.9, .3, .2), vec3(.95, .8, .3), vec3(.15, .35, .7), vec3(.08, .08, .12));
    c = pal[int(mod(b, 4.))];
    c *= .75 + .25 * smoothstep(0., .1, fract(t)) * uK;
  }
  o = vec4(toSrgb(c), 1.);
}
