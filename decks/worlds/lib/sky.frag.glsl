// The night sky behind everything: a procedural Milky Way on a sphere around
// the camera — a band of star clouds along a great circle, brighter and warmer
// towards the galactic centre, cut by filamentary dust lanes, with emission
// nebulae and a dense grain of stars too faint to resolve (two scales, crowding
// into the band and the clouds). Resolved stars are separate points. Linear HDR.
precision highp float;
#include "noise"

in vec3 vDir;
out vec4 o;

uniform mat3 uGal;      // world -> galactic frame (x: towards the centre, z: galactic pole)
uniform float uBright;
uniform float uDetail;

float ridged(vec3 p) {
  return 1. - abs(fbm(p) * 2. - 1.);
}

// sub-pixel stars hashed on cells of the sphere: density 0..1 per cell
float grain(vec3 d, float scale, float dens, float seed) {
  vec3 q = d * scale;
  vec3 cell = floor(q);
  float h = hash13(cell + seed);
  float on = step(1. - dens, h);
  vec3 c = vec3(hash13(cell + seed + 1.3), hash13(cell + seed + 2.7), hash13(cell + seed + 5.1));
  float dist = length(fract(q) - c);
  return on * (.25 + pow(hash13(cell + seed + 9.), 4.) * 3.) * exp(-dist * dist * 40.);
}

void main() {
  vec3 d = normalize(uGal * normalize(vDir));
  float lat = asin(clamp(d.z, -1., 1.));
  float lon = atan(d.y, d.x);
  float core = exp(-lon * lon * .9);
  float warp = (fbm(d * 2.1) - .5) * .1 + (fbm(d * 6.) - .5) * .03;
  float h = .07 + .07 * core;
  float y = (lat + warp) / h;
  float band = exp(-y * y);
  float inner = exp(-y * y * 4.);
  float halo = exp(-pow(lat / (h * 3.5), 2.));
  float bulge = exp(-(lon * lon) / .12 - (lat * lat) / .03);

  // star clouds: the band breaks into bright patches at several scales
  float c1 = fbm(d * 6.5);
  float c2 = fbm(d * 17. + 4.);
  float c3 = fbm(d * 45. + 9.);
  float clouds = smoothstep(.32, .85, c1 * .55 + c2 * .3 + c3 * .15);
  float glow = band * (.18 + 1.25 * clouds) + inner * .5 * clouds + halo * .06 + bulge * 1.6 * (.6 + .6 * c2);
  glow *= .55 + .8 * core;

  // dust: long filaments along the plane (stretched ridged noise) plus patchy clouds
  vec3 ds = d * vec3(3.2, 3.2, 14.);
  float fil = smoothstep(.62, .95, ridged(ds + vec3(0., 0., fbm(d * 5.) * 1.5)));
  float fil2 = smoothstep(.7, .97, ridged(ds * 2.3 + 5.)) * .6;
  float patches = smoothstep(.55, .78, fbm(d * vec3(8., 8., 20.) + 2.)) * .55;
  float laneMask = exp(-pow((lat - .01 + warp * .5) / (h * .75), 2.));
  float dust = clamp((fil + fil2 + patches) * laneMask * (.6 + .5 * core), 0., .95);
  glow *= 1. - dust;

  vec3 warm = vec3(1., .8, .58);
  vec3 cool = vec3(.66, .76, 1.);
  vec3 col = mix(cool, warm, clamp(core * 1.1 + bulge * .8, 0., 1.));
  col = mix(col, vec3(1., .62, .4), dust * .6);
  vec3 c = col * glow * .075;

  // emission nebulae: sparse glowing patches along the band (H-alpha pink, a little teal)
  float nebN = fbm(d * 9. + 11.);
  float neb = smoothstep(.6, .86, nebN) * band * (1. - dust * .7);
  c += vec3(1., .3, .42) * .045 * neb * (.6 + fbm(d * 30.));
  c += vec3(.25, .62, .7) * .012 * smoothstep(.66, .9, fbm(d * 11. + 3.)) * band;

  // faint unresolved stars: dense in the band and its clouds, sparse elsewhere
  if (uDetail > .3) {
    float dens = .05 + .5 * band * (.4 + clouds) + .5 * bulge;
    float g = grain(d, 520., dens * (1. - dust * .8), 0.) + grain(d, 1100., dens * .8 * (1. - dust), 17.) * .6;
    vec3 gc = mix(vec3(.85, .9, 1.), vec3(1., .88, .72), hash13(floor(d * 520.)));
    c += gc * g * .055;
  }

  c += vec3(.0016, .002, .0034);
  o = vec4(c * uBright, 1.);
}
