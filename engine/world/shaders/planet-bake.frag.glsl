// Planet maps, baked once (engine/world/planet.ts): an equirectangular pass
// over longitude (u) and latitude (v) that builds a whole world from noise.
//   stage 0 → tSurf: rgb = sqrt(albedo) (linear albedo, square-root encoded
//             for precision in the darks), a = height 0..1 (sea level at .5
//             for kinds with a sea)
//   stage 1 → tMisc: r = cloud cover, g = ocean (specular water), b = glow
//             (city lights, molten rock), a = ice (bright, glossy)
// Kinds (KIND): 0 gas giant, 1 rocky / cratered, 2 ocean world, 3 ice,
// 4 lava, 5 terran (continents, biomes, ice caps, cities).
// Palette uC0..uC5 (linear), by kind:
//   terran / ocean  deep sea, shallow sea, lowland, dry land, highland rock, snow
//   rock            dark plains, mid, highland, bright dust, crater rims, frost
//   ice             cracks, dark ice, mid, bright, blue ice, frost
//   lava            crust, cooled flow, ash, —, —, (glow colour is uniform uGlow)
//   gas             band dark, band mid, band light, belt warm, zone pale, storm
#include "simplex"
#include "hash"

// STAGE (0, 1) and KIND come in as defines: each planet compiles only its own
// generator (one shader with every branch takes the D3D compiler ages to unroll).

uniform float uSeed;
uniform float uSea;        // sea level on the continent field (0..1); higher = more ocean
uniform float uIce;        // polar caps 0..1
uniform float uCover;      // cloud cover 0..1
uniform float uCities;     // city lights 0..1
uniform float uBands;      // gas: number of bands
uniform float uCraters;    // rock: crater density 0..1
uniform vec3 uC0, uC1, uC2, uC3, uC4, uC5;
uniform sampler2D tSurf;   // stage 1 reads stage 0
#ifdef MAPS
// real maps (equirectangular, west edge at -180°, north up): albedo (sRGB
// texture), water mask (1 = water), night lights (grey, sRGB)
uniform sampler2D tDay, tWater, tNight;
#endif

const float PI = 3.14159265;

// Longitude grows eastwards towards -z (seen from outside, north up, east is to
// the right; a positive spin about +y turns the surface eastwards, like the Earth's).
vec3 dirOf(vec2 uv) {
  float lon = (uv.x - .5) * 2. * PI;
  float lat = (uv.y - .5) * PI;
  return vec3(cos(lat) * cos(lon), sin(lat), -cos(lat) * sin(lon));
}

vec3 seedOff(float k) {
  return vec3(hash11(uSeed * 1.37 + k) * 97., hash11(uSeed * 2.71 + k + 3.) * 97., hash11(uSeed * 0.93 + k + 7.) * 97.);
}

// ---------------------------------------------------------------- craters
// One octave of craters: cells of a 3D grid hold at most one crater each; a
// bowl, a raised rim and a little ejecta apron; `rim` returns the rim brightness.
float craters(vec3 p, float scale, float density, out float rim) {
  vec3 q = p * scale;
  vec3 i = floor(q), f = fract(q);
  float h = 0.;
  rim = 0.;
  for (int z = -1; z <= 1; z++)
    for (int y = -1; y <= 1; y++)
      for (int x = -1; x <= 1; x++) {
        vec3 g = vec3(x, y, z);
        vec3 id = i + g;
        if (hash13(id + 11.1) > density) continue;
        vec3 c = g + vec3(hash13(id), hash13(id + 3.3), hash13(id + 7.7));
        float r = .18 + .3 * pow(hash13(id + 5.5), 2.);
        float d = length(f - c) / r;
        if (d > 3.2) continue;
        float bowl = (d * d - 1.) * .6;
        float lip = exp(-pow((d - 1.) * 4.5, 2.)) * .35;
        float apron = exp(-(d - 1.) * 3.) * .08 * step(1., d);
        float v = d < 1. ? mix(bowl, 0., smoothstep(.75, 1., d)) + lip : lip + apron;
        h += v * r;
        // only young craters are bright (fresh rim, ejecta, rays); old ones are shape only
        float young = step(.82, hash13(id + 9.9));
        float rays = pow(.5 + .5 * sin(atan(f.y - c.y, f.x - c.x) * 9. + hash13(id) * 6.), 6.) * exp(-(d - 1.) * 1.2) * step(1., d);
        rim = max(rim, young * (exp(-pow((d - 1.05) * 5., 2.)) * .8 + exp(-max(d - 1., 0.) * 2.5) * .35 + rays * .4));
      }
  return h;
}

// ---------------------------------------------------------------- terran
float continent(vec3 n, out float mountains, out float warpd) {
  vec3 S = seedOff(1.);
  vec3 w = swarp(n * 1.4 + S) * .32 + swarp(n * 4.1 + S * 1.3) * .06;
  vec3 q = n + w;
  warpd = length(w);
  float c = sfbm(q * 1.15 + S, 10, .52);
  c += (sfbm(n * 22. + S * 2., 6, .55) - .5) * .06;       // ragged coasts
  float land = c - uSea;
  float inland = smoothstep(0., .14, land);
  mountains = sridged(q * 3.4 + S * .7, 10) * inland * (.45 + .9 * sfbm(n * 1.7 + S * 3., 4, .5));
  return land;
}

void terran(vec3 n, out vec3 alb, out float h01) {
  float m, wd;
  float land = continent(n, m, wd);
  float lat = asin(clamp(n.y, -1., 1.));
  vec3 S = seedOff(2.);
  float elev = land > 0. ? land * .9 + m * .55 : land;
  // climate: colder poleward and upward, wetter near the equator, at storm-track latitudes and near coasts
  float temp = 1. - pow(abs(lat) / (PI * .5), 1.25) * 1.08 - max(elev, 0.) * 1.4 + (sfbm(n * 3. + S, 5, .5) - .5) * .25;
  float wet = sfbm(n * 2.3 + S * 1.7, 7, .55) + .22 * exp(-pow(lat / .2, 2.)) + .12 * exp(-pow((abs(lat) - .95) / .25, 2.)) - .3 * exp(-pow((abs(lat) - .45) / .16, 2.)) + .25 * exp(-max(land, 0.) * 9.);
  if (land < 0.) {
    float depth = -land;
    alb = mix(uC1, uC0, smoothstep(0., .1, depth));
    alb *= .9 + .2 * sfbm(n * 9. + S, 5, .5);
    // shelves and reefs: a lighter rim along the coast
    alb = mix(alb, uC1 * 1.25, exp(-depth * 60.) * .45);
  } else {
    vec3 forest = uC2 * (.8 + .4 * sfbm(n * 30. + S, 6, .55));
    vec3 dry = uC3 * (.85 + .3 * sfbm(n * 18. + S * 2., 6, .55));
    vec3 rock = uC4 * (.75 + .45 * sfbm(n * 40. + S * 3., 6, .55));
    vec3 tundra = mix(uC4, uC2, .35) * .9;
    alb = mix(dry, forest, smoothstep(.42, .58, wet));
    alb = mix(alb, tundra, smoothstep(.38, .2, temp));
    alb = mix(alb, rock, smoothstep(.2, .55, m));
    // dunes and salt pans in the driest places
    alb = mix(alb, dry * 1.18, smoothstep(.38, .3, wet) * smoothstep(.5, .7, temp) * .5);
    // snow: cold places and high peaks
    float snow = smoothstep(.16, .05, temp) + smoothstep(.62, .8, m) * smoothstep(.55, .3, temp);
    alb = mix(alb, uC5, clamp(snow, 0., 1.));
  }
  // polar ice (on land and sea), with a ragged edge
  float cap = smoothstep(1. - uIce * .35, 1. - uIce * .35 + .06, abs(n.y) + (sfbm(n * 8. + S, 6, .55) - .5) * .08);
  alb = mix(alb, uC5, cap * step(.001, uIce));
  h01 = clamp(.5 + elev * .9, 0., 1.);
}

// ---------------------------------------------------------------- rock
void rocky(vec3 n, out vec3 alb, out float h01, out float rimOut) {
  vec3 S = seedOff(3.);
  vec3 w = swarp(n * 1.2 + S) * .25;
  float base = sfbm((n + w) * 1.6 + S, 9, .55);
  float hi = sridged(n * 3. + S * .6 + w, 8);
  float h = base * .7 + hi * .25;
  float rim = 0., r1, r2, r3, r4;
  float d = uCraters;
  h += craters(n, 3., d * .5, r1) * .9;
  h += craters(n, 7., d * .6, r2) * .55;
  h += craters(n, 16., d * .7, r3) * .35;
  h += craters(n, 40., d * .8, r4) * .2;
  rim = max(max(r1, r2 * .8), max(r3 * .6, r4 * .4));
  rimOut = rim;
  float t = smoothstep(.35, .7, base);
  alb = mix(uC0, uC1, t);
  alb = mix(alb, uC2, smoothstep(.5, .8, hi) * .7);
  alb = mix(alb, uC3, smoothstep(.55, .75, sfbm(n * 5. + S * 2., 6, .5)) * .5);   // dust fields
  alb = mix(alb, uC4, clamp(rim, 0., 1.) * .55);
  alb *= .85 + .3 * sfbm(n * 60. + S, 5, .6);
  float cap = smoothstep(1. - uIce * .3, 1. - uIce * .3 + .05, abs(n.y) + (sfbm(n * 7. + S, 5, .5) - .5) * .06);
  alb = mix(alb, uC5, cap * step(.001, uIce));
  h01 = clamp(h, 0., 1.);
}

// ---------------------------------------------------------------- ice
void icy(vec3 n, out vec3 alb, out float h01) {
  vec3 S = seedOff(4.);
  float base = sfbm(n * 2. + S, 8, .55);
  vec3 w = swarp(n * 2.5 + S) * .2;
  // long lineae: thin dark double ridges crossing the surface
  float lin1 = 1. - abs(snoise((n + w) * 3.2 + S));
  float lin2 = 1. - abs(snoise((n + w * .5) * 7.5 + S * 1.3));
  float lines = smoothstep(.93, .99, lin1) + smoothstep(.95, .995, lin2) * .7;
  float chaos = smoothstep(.62, .75, sfbm(n * 4. + S * 2., 7, .55));     // broken, refrozen terrain
  alb = mix(uC2, uC3, smoothstep(.35, .7, base));
  alb = mix(alb, uC4, chaos * .6);
  alb = mix(alb, uC1, chaos * smoothstep(.5, .8, sfbm(n * 30. + S, 5, .6)) * .5);
  alb = mix(alb, uC0, clamp(lines, 0., 1.) * .75);
  alb *= .9 + .15 * sfbm(n * 80. + S, 4, .6);
  alb = mix(alb, uC5, smoothstep(.6, .9, abs(n.y)) * .5);
  h01 = clamp(.5 + (base - .5) * .4 + lines * .08 - chaos * .05, 0., 1.);
}

// ---------------------------------------------------------------- lava
float lavaCracks(vec3 n) {
  vec3 S = seedOff(5.);
  vec3 w = swarp(n * 2. + S) * .2;
  float c1 = 1. - abs(snoise((n + w) * 6. + S));
  float c2 = 1. - abs(snoise((n + w) * 15. + S * 1.7));
  float c3 = 1. - abs(snoise((n + w * .5) * 38. + S * 2.3));
  float lakes = smoothstep(.69, .76, sfbm(n * 2.2 + S * 3., 7, .55));
  return clamp(smoothstep(.93, .992, c1) + smoothstep(.955, .995, c2) * .55 + smoothstep(.97, .998, c3) * .3 + lakes * .8, 0., 1.);
}

void lava(vec3 n, out vec3 alb, out float h01) {
  vec3 S = seedOff(6.);
  float base = sfbm(n * 2.5 + S, 9, .55);
  float flows = sfbm(n * 7. + swarp(n * 3. + S) * .4, 8, .58);
  float cr = lavaCracks(n);
  alb = mix(uC0, uC1, smoothstep(.4, .7, flows));
  alb = mix(alb, uC2, smoothstep(.6, .8, base) * .5);
  alb *= .8 + .4 * sfbm(n * 50. + S, 5, .6);
  alb *= 1. - cr * .7;
  h01 = clamp(base * .8 - cr * .15 + .1, 0., 1.);
}

// ---------------------------------------------------------------- gas
void gas(vec3 n, out vec3 alb, out float h01) {
  vec3 S = seedOff(7.);
  float lat = asin(clamp(n.y, -1., 1.));
  float lon = atan(n.z, n.x);
  // storms: a few vortices that twist the flow round them (anticyclones)
  vec3 p = n;
  float spot = 0.;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float la = (hash11(uSeed + fi * 7.1) - .5) * 1.7;
    float lo = hash11(uSeed + fi * 3.7) * 6.2832;
    vec3 c = vec3(cos(la) * cos(lo), sin(la), cos(la) * sin(lo));
    float sz = (i == 0 ? .22 : .06 + .08 * hash11(uSeed + fi));
    float d = length(n - c);
    float k = exp(-pow(d / sz, 2.));
    float a = k * 4. * sign(la + .001);
    p = p * cos(a) + cross(c, p) * sin(a) + c * dot(c, p) * (1. - cos(a));
    spot = max(spot, exp(-pow(d / (sz * .75), 2.)) * (i == 0 ? 1. : .6));
  }
  // zonal flow: noise stretched along longitude, sheared differently in each band
  float shear = sin(lat * uBands * .5) * 1.3;
  vec3 q = vec3(p.x * cos(shear) - p.z * sin(shear), p.y, p.x * sin(shear) + p.z * cos(shear));
  vec3 w = swarp(q * vec3(2., 8., 2.) + S) * .25;
  float turb = sfbm(q * vec3(3., 18., 3.) + w * 2. + S, 8, .55);
  float fine = sfbm(q * vec3(8., 70., 8.) + w * 4. + S * 2., 6, .6);
  float b = lat * uBands + (turb - .5) * 2.2 + (fine - .5) * .5;
  float t = .5 + .5 * sin(b);
  float t2 = .5 + .5 * sin(b * 2.3 + 1.7);
  alb = mix(uC0, uC1, smoothstep(.15, .6, t));
  alb = mix(alb, uC2, smoothstep(.6, .95, t) * .9);
  alb = mix(alb, uC3, smoothstep(.55, .9, t2) * .45 * (1. - smoothstep(.6, .9, t)));
  alb = mix(alb, uC4, smoothstep(.7, .95, fine) * .25);
  alb = mix(alb, uC5, spot * .85);
  alb *= .92 + .16 * fine;
  // darker, hazier poles
  alb *= mix(1., .7, smoothstep(.65, 1.2, abs(lat)));
  h01 = .5;
}

// ---------------------------------------------------------------- clouds
float cloudField(vec3 n) {
  vec3 S = seedOff(8.);
  float lat = asin(clamp(n.y, -1., 1.));
  vec3 p = n;
  float cyc = 0., arms = 1.;
  // cyclones: spirals in the storm-track latitudes, turning opposite ways in each hemisphere
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float hemi = hash11(uSeed * 3. + fi) < .5 ? -1. : 1.;
    float la = hemi * (.35 + .6 * hash11(uSeed + fi * 5.3));
    float lo = hash11(uSeed + fi * 2.9) * 6.2832;
    vec3 c = vec3(cos(la) * cos(lo), sin(la), cos(la) * sin(lo));
    float d = acos(clamp(dot(n, c), -1., 1.));
    float sz = .09 + .1 * hash11(uSeed + fi * 1.9);
    float k = exp(-pow(d / sz, 2.));
    // twist falls off as 1/d outside the core (a vortex), not as a ring: spiral arms, no circles
    float a = hemi * 1.35 * sz / (d + sz * .7) * smoothstep(sz * 3.5, sz * 1.2, d);
    p = p * cos(a) + cross(c, p) * sin(a) + c * dot(c, p) * (1. - cos(a));
    float kc = exp(-pow(d / (sz * 1.6), 2.));
    if (kc > cyc) {
      // two log-spiral arms wound into the centre, a clear eye
      vec3 t1 = normalize(cross(c, vec3(0., 1., 0.)) + vec3(1e-4));
      vec3 t2 = cross(c, t1);
      float th = atan(dot(n, t2), dot(n, t1));
      float sp = .5 + .5 * sin(2. * th * hemi + 5. * log(max(d, 1e-3) / sz) + fi);
      arms = mix(1., mix(.25, 1.25, smoothstep(.25, .75, sp)), kc) * (1. - exp(-pow(d / (sz * .12), 2.)) * .9);
      cyc = kc;
    }
  }
  vec3 w = swarp(p * 2.2 + S) * .35;
  vec3 r = p * vec3(1., 1.6, 1.) + w;
  vec3 r0 = mix(n, p, .25) * vec3(1., 1.6, 1.) + w;   // fine detail half-twisted: wisps, not engraved rings
  float big = sfbm(r * 2.4 + S, 6, .55);
  float mid = sfbm(r * 8. + w * 2. + S * 1.3, 6, .55);
  float fine = sfbm(r0 * 28. + S * 1.7, 5, .6);
  // the climate's belts: wet equator, dry subtropics, stormy mid-latitudes
  float belts = .1 * exp(-pow(lat / .12, 2.)) - .14 * exp(-pow((abs(lat) - .42) / .13, 2.)) + .08 * exp(-pow((abs(lat) - .9) / .2, 2.));
  float c = big * .78 + mid * .26 + fine * .08 + belts + cyc * .1 - .06;
  float th = 1. - uCover;
  float cov = smoothstep(th * .75 + .12, th * .75 + .38, c) * arms;
  cov *= .7 + .4 * fine;
  // streaks stretched along the winds
  cov += smoothstep(.64, .8, sfbm(mix(n, p, .3) * vec3(4., 18., 4.) + w + S, 5, .6)) * .14 * uCover;
  // a clear eye in the strongest cyclones
  return clamp(cov, 0., 1.);
}

float cityLights(vec3 n, float h01) {
  vec3 S = seedOff(9.);
  float land = smoothstep(.5, .505, h01);
  float low = smoothstep(.75, .55, h01);
  float lat = asin(clamp(n.y, -1., 1.));
  float habitable = smoothstep(1.25, .9, abs(lat)) * land * low;
  float regions = smoothstep(.48, .7, sfbm(n * 3. + S, 6, .55));
  // metro areas: sharp-peaked clusters, broken into blocks and roads at the texel scale
  float clusters = pow(smoothstep(.56, .8, sfbm(n * 70. + S * 2., 7, .62)), 1.6);
  float grain = hash13(floor(n * 1100.) + S);
  float roads = smoothstep(.62, .7, sridged(n * 160. + S, 3));
  vec3 cell = floor(n * 520.);
  float towns = step(.988, hash13(cell + S)) * (.3 + .7 * hash13(cell + 1.7));
  float lit = clusters * (.25 + .75 * grain) + roads * .35 * smoothstep(.15, .5, clusters + regions * .3);
  return clamp((lit * regions + towns * (regions * .5 + .15)) * habitable, 0., 1.);
}

void main() {
  vec3 n = dirOf(vUv);
#if STAGE == 0
  vec3 alb;
  float h01 = .5, rim = 0.;
#if KIND == 0
  gas(n, alb, h01);
#elif KIND == 1
  rocky(n, alb, h01, rim);
#elif KIND == 2 || KIND == 5
  terran(n, alb, h01);
#elif KIND == 3
  icy(n, alb, h01);
#else
  lava(n, alb, h01);
#endif
#ifdef MAPS
  {
    // a map replaces the albedo; the water mask sets sea level, the generated relief stays on land
    float wm = texture(tWater, vUv).r;
    alb = texture(tDay, vUv).rgb;
    h01 = wm > .5 ? mix(.45, .499, 1. - wm) : max(h01, .505);
  }
#endif
  o = vec4(sqrt(clamp(alb, 0., 1.)), h01);
#else
  vec4 sf = texture(tSurf, vUv);
  float h01 = sf.a;
  float ocean = (KIND == 2 || KIND == 5) ? smoothstep(.5, .496, h01) : 0.;
#ifdef MAPS
  ocean = smoothstep(.3, .7, texture(tWater, vUv).r);
#endif
  float cloud = uCover > 0. ? cloudField(n) : 0.;
  float glow = 0.;
#if KIND == 4
  glow = lavaCracks(n);
#elif KIND == 5
  if (uCities > 0.) glow = cityLights(n, h01) * uCities;
#endif
#ifdef MAPS
  // measured night lights: the faint glow of empty land cut off, the cities kept
  glow = smoothstep(.012, .5, texture(tNight, vUv).r) * max(uCities, step(uCities, 0.));
#endif
  float ice = KIND == 3 ? .6 : 0.;
  vec3 a = sf.rgb;
  ice = max(ice, smoothstep(.8, .95, min(a.r, min(a.g, a.b))));    // bright white = snow and ice
  o = vec4(cloud, ocean, glow, ice);
#endif
}
