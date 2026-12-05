// A star's photosphere: boiling granulation (cells of 3D noise that drift),
// supergranule brightness waves, a few spots, limb darkening that also reddens
// the edge. Colour from the star's temperature (uColor, linear, max 1).
// Linear HDR out.
precision highp float;
#include "noise"

in vec3 vN;
in vec3 vP;
in vec3 vL;
out vec4 o;

uniform vec3 cameraPosition;
uniform vec3 uColor;
uniform float uBright;
uniform float uTime;
uniform float uCells;   // granules across a radius
uniform float uSpots;
uniform float uDetail;

// cellular-looking granulation: bright cell centres, dark lanes between
float granules(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  float d1 = 9., d2 = 9.;
  for (int z = -1; z <= 1; z++)
    for (int y = -1; y <= 1; y++)
      for (int x = -1; x <= 1; x++) {
        vec3 g = vec3(x, y, z);
        vec3 h = vec3(hash13(i + g), hash13(i + g + 17.), hash13(i + g + 41.));
        h = .5 + .45 * sin(uTime * .35 + 6.2831 * h);
        float d = length(g + h - f);
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      }
  return clamp(d2 - d1, 0., 1.);
}

void main() {
  vec3 n = normalize(vN);
  vec3 vd = normalize(cameraPosition - vP);
  float mu = clamp(dot(n, vd), 0., 1.);
  vec3 q = normalize(vL);
  float g = uDetail > .5 ? granules(q * uCells) : .5;
  float sg = fbm(q * 3.5 + uTime * .02);
  float fine = fbm(q * uCells * 2.5 - uTime * .05);
  // dark, narrow intergranular lanes; cells brighten slightly towards their centres
  float lane = smoothstep(.0, .12, g);
  float lum = .74 + .2 * lane + .1 * smoothstep(.1, .6, g) + .14 * (sg - .5) + .06 * (fine - .5);
  // spots: dark umbra in noise valleys at mid latitudes
  float sp = smoothstep(.72, .8, fbm(q * 2.2 + 31.)) * smoothstep(.75, .3, abs(q.y)) * uSpots;
  lum *= 1. - .75 * sp;
  // limb darkening (quadratic law) and a redder, dimmer edge
  float limb = 1. - .56 * (1. - mu) - .2 * (1. - mu) * (1. - mu);
  vec3 c = uColor * mix(vec3(1., .62, .38), vec3(1., .97, .92), pow(mu, .5));
  o = vec4(c * lum * limb * uBright, 1.);
}
