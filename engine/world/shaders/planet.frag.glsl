// Planet, per pixel (engine/world/planet.ts). The proxy mesh marks the pixels;
// here each one casts its own ray at the exact sphere, so the limb is sharp at
// any size and the surface is as fine as the baked maps (plus procedural
// detail when the camera comes closer than they reach).
//   default: the surface (opaque, writes its true depth) — ground lit through
//            the air, ocean glint, clouds and their shadows, night lights or
//            molten glow, the air between the eye and the ground.
//   SHELL:   the atmosphere seen against space (blended, premultiplied:
//            colour = scattered light, alpha = what it hides of the background).
// All in object space, in planet radii; the planet's spin is its model matrix.
precision highp float;
#include "atmosphere"
#include "noise"

in vec3 vObj;
out vec4 o;

uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform vec3 uCamObj;       // camera, object space
uniform vec3 uSunObj;       // towards the sun, object space (unit)
uniform vec3 uSunColor;     // linear irradiance
uniform float uAtmo;        // 1: has an atmosphere
uniform int uSteps;
uniform float uTime;
uniform float uFade;        // 0 hidden .. 1 shown (dims to black, the air thins out)

#ifndef SHELL
uniform sampler2D tSurf, tMisc;
uniform vec2 uTexel;        // 1 / map size
uniform float uRelief;      // bump strength (height 0..1 → planet radii)
uniform float uCloudSpin;   // radians per second of the cloud layer relative to the ground
uniform vec3 uGlow;         // night-light / lava colour (linear)
uniform float uGlowDay;     // 0: glow only on the night side (cities), 1: always (lava)
uniform float uSea;         // 1: water is shiny
uniform float uAmbient;     // light from nowhere (keeps the night side from pure black)
uniform vec3 uRing;         // inner, outer radius, opacity scale (0: no ring)
uniform sampler2D tRing;
#endif

const float PI = 3.14159265;

#ifndef SHELL
vec2 uvOf(vec3 n) {
  return vec2(atan(-n.z, n.x) / (2. * PI) + .5, asin(clamp(n.y, -1., 1.)) / PI + .5);   // east towards -z (planet-bake)
}

// Equirect sampling without the seam: derivatives from whichever of u and u+0.5 is continuous here.
vec4 sampleEq(sampler2D t, vec2 uv) {
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec2 uv2 = vec2(fract(uv.x + .5), uv.y);
  vec2 dx2 = dFdx(uv2), dy2 = dFdy(uv2);
  if (abs(dx2.x) + abs(dy2.x) < abs(dx.x) + abs(dy.x)) {
    dx = dx2;
    dy = dy2;
  }
  return textureGrad(t, uv, dx, dy);
}

vec3 rotY(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}

float cloudAt(vec3 n) {
  // the cloud layer drifts over the ground (faster at the equator, like the trade winds)
  float spin = uTime * uCloudSpin * (1. + .35 * (1. - n.y * n.y));
  return sampleEq(tMisc, uvOf(rotY(n, spin))).r;
}

float ringShadow(vec3 p, vec3 L) {
  if (uRing.y <= 0. || abs(L.y) < 1e-4) return 1.;
  float t = -p.y / L.y;
  if (t <= 0.) return 1.;
  vec3 q = p + L * t;
  float r = length(q.xz);
  if (r < uRing.x || r > uRing.y) return 1.;
  float a = texture(tRing, vec2((r - uRing.x) / (uRing.y - uRing.x), .5)).a * uRing.z;
  return 1. - a;
}
#endif

void main() {
  vec3 ro = uCamObj;
  vec3 rd = normalize(vObj - uCamObj);
  vec3 L = uSunObj;
  float jitter = hash12(gl_FragCoord.xy);   // per pixel, steady (no crawl in stills)

#ifdef SHELL
  vec2 a = sphereHit(ro, rd, uTop);
  if (a.y <= 0.) discard;
  vec2 g = sphereHit(ro, rd, 1.);
  if (g.x > 0.) discard;   // the surface pass draws this pixel, air included
  float t0 = max(a.x, 0.);
  vec3 trans;
  vec3 ins = inscatter(ro, rd, t0, a.y, L, uSteps, jitter, trans);
  float alpha = 1. - dot(trans, vec3(.3333));
  o = vec4(ins * uSunColor, alpha) * uFade;
#else
  vec2 hit = sphereHit(ro, rd, 1.);
  if (hit.x <= 0.) discard;
  vec3 p = ro + rd * hit.x;
  vec3 n = normalize(p);
  vec3 V = -rd;
  vec2 uv = uvOf(n);
  vec4 surf = sampleEq(tSurf, uv);
  vec4 misc = sampleEq(tMisc, uv);
  vec3 alb = surf.rgb * surf.rgb;
  float ocean = misc.g * uSea;

  // relief: the height map's slope tilts the normal (land only)
  vec3 east = normalize(cross(vec3(0., 1., 0.), n) + vec3(1e-5, 0., 0.));
  vec3 north = cross(n, east);
  float lat = asin(clamp(n.y, -1., 1.));
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  float hE = textureGrad(tSurf, uv + vec2(uTexel.x, 0.), dx, dy).a;
  float hW = textureGrad(tSurf, uv - vec2(uTexel.x, 0.), dx, dy).a;
  float hN = textureGrad(tSurf, uv + vec2(0., uTexel.y), dx, dy).a;
  float hS = textureGrad(tSurf, uv - vec2(0., uTexel.y), dx, dy).a;
  float gx = (hE - hW) / (2. * uTexel.x * 2. * PI * max(cos(lat), .05));
  float gy = (hN - hS) / (2. * uTexel.y * PI);
  vec3 nb = normalize(n - uRelief * (gx * east + gy * north) * (1. - ocean));

  // closer than the maps reach: fine procedural grain on albedo and normal
  float foot = length(fwidth(uv)) / max(uTexel.x, 1e-6);
  float near = smoothstep(1.2, .3, foot);
  if (near > 0.) {
    vec3 q = n / max(uTexel.x, 1e-6) * .35;
    float g1 = vnoise(q) - .5, g2 = vnoise(q * 3.1) - .5;
    alb *= 1. + (g1 * .22 + g2 * .12) * near * (1. - ocean);
    nb = normalize(nb + (vec3(vnoise(q * 2.), vnoise(q * 2. + 5.), vnoise(q * 2. + 9.)) - .5) * .12 * near * (1. - ocean));
  }

  float mu = dot(n, L);
  vec3 sunT = uAtmo > .5 ? sunTransmit(1.0005, mu) : vec3(1.);
  float day = smoothstep(-.06, .12, mu);
  float cloud = cloudAt(n);
  float cloudSh = cloudAt(normalize(n + L * .012));
  float rs = ringShadow(p, L);
  vec3 sunIn = uSunColor * sunT * rs;

  // ground
  float ndl = max(dot(nb, L), 0.) * day;
  vec3 col = alb * sunIn * ndl * (1. - .6 * cloudSh) / PI;
  // skylight: the lit air fills shadows with blue; twilight glow past the terminator
  vec3 sky = uAtmo > .5 ? (vec3(1.) - exp(-uTauR * 3.)) * uSunColor * smoothstep(-.25, .3, mu) * .03 : vec3(0.);
  col += alb * (sky + uAmbient);

  // water: a sharp glint widened by waves, Fresnel at grazing angles
  if (ocean > 0.) {
    vec3 H = normalize(L + V);
    float nh = max(dot(n, H), 0.), nv = max(dot(n, V), 1e-3), nl = max(dot(n, L), 0.);
    float rough = .06;
    float a2 = rough * rough;
    float D = a2 / (PI * pow(nh * nh * (a2 - 1.) + 1., 2.));
    float F = .02 + .98 * pow(1. - max(dot(H, V), 0.), 5.);
    float spec = D * F * nl / (4. * nv * max(nl, 1e-3)) * nl;
    col += sunIn * spec * ocean * (1. - cloud) * (1. - cloudSh * .7) * .9;
    // the sky's reflection on the water near the limb
    col += sky * ocean * F * 2.;
  }
  // ice is glossy too, a little
  col += sunIn * pow(max(dot(reflect(-L, nb), V), 0.), 24.) * misc.a * .15 * day;

  // clouds: lit from the front, darker underneath when thick; a soft terminator
  vec3 cl = vec3(.96) * uSunColor * sunT * rs * clamp(mu * .7 + .3, 0., 1.) * smoothstep(-.12, .05, mu) / PI;
  cl *= mix(1., .72, smoothstep(.6, 1., cloud));
  // relief of the cloud tops: thicker cloud towards the sun shades this side (towers cast soft shade)
  cl *= 1. - .45 * clamp(cloudSh - cloud, 0., 1.) * smoothstep(.0, .3, mu);
  cl += vec3(.9) * (sky + uAmbient);
  col = mix(col, cl, cloud);

  // glow: city lights on the night side under the clouds, or molten rock everywhere
  float night = 1. - smoothstep(-.12, .08, mu);
  float gl = misc.b;
  col += uGlow * gl * mix(night, 1., uGlowDay) * (1. - .85 * cloud) * (uGlowDay > .5 ? (.35 + .65 * night) : 1.);

  // the air between the eye and the ground
  if (uAtmo > .5) {
    vec2 a = sphereHit(ro, rd, uTop);
    float t0 = max(a.x, 0.);
    vec3 trans;
    // short path through the air: mid-step samples, no dither (it would read as grain on the ground)
    vec3 ins = inscatter(ro, rd, t0, hit.x, L, uSteps, .5, trans);
    col = col * trans + ins * uSunColor;
  }

  vec4 clip = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.);
  gl_FragDepth = clamp(clip.z / clip.w * .5 + .5, 0., 1.);
  o = vec4(max(col, 0.) * uFade, 1.);
#endif
}
