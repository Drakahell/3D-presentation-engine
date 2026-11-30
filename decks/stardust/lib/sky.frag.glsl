// The sky: an equirectangular panorama (galactic coordinates) on a sphere
// around the camera. Linear HDR out.
//
// The panorama has ~0.0015 rad per texel: magnified 5-10x on screen. A
// procedural layer adds what the texture cannot hold, sized by the pixel
// footprint (fwidth of the direction) so it never shimmers:
//   - fine mottling of the band, faded out where it would be smaller than a pixel;
//   - faint point stars in two cell sizes, denser where the panorama is
//     brighter, each ~1.5 px across at any resolution; a set fades out when its
//     cells get too few pixels (the finer one shows from about 4K).
precision highp float;
#include "hash"
#include "noise"

in vec3 vN;
in vec3 vP;
in vec3 vLocal;
in vec2 vUv;
out vec4 o;

uniform vec3 cameraPosition;
uniform sampler2D uSky;
uniform mat3 uRot;
uniform float uI;

const float PI = 3.14159265;

// Stars of one cell size: cube-face cells (n per face side), one candidate
// per cell kept with probability `density` (scaled by z^3 so the density per
// steradian is the same towards the face corners). A star is a point source:
// ~0.75 px gaussian wherever it is; its centre stays 0.3 cell from the cell
// edge, so the layer fades out before stars grow to the edge (px in cells > .12).
float stars(vec3 d, float n, float density, float px) {
  vec3 a = abs(d);
  vec2 uv;
  float z, face;
  if (a.x >= a.y && a.x >= a.z) {
    uv = d.yz / a.x; z = a.x; face = d.x > 0. ? 1. : 2.;
  } else if (a.y >= a.z) {
    uv = d.xz / a.y; z = a.y; face = d.y > 0. ? 3. : 4.;
  } else {
    uv = d.xy / a.z; z = a.z; face = d.z > 0. ? 5. : 6.;
  }
  vec2 g = (uv * .5 + .5) * n;
  vec2 cell = floor(g);
  vec3 key = vec3(cell, face * 131. + n);
  if (hash13(key) > density * z * z * z) return 0.;
  vec2 c = cell + .3 + .4 * vec2(hash13(key + 1.7), hash13(key + 4.3));
  float pc = px / (z * z) * .5 * n; // pixel size in cells (gnomonic: uv per radian = 1 / z^2)
  float r = .75 * pc;
  vec2 dv = g - c;
  float fade = 1. - smoothstep(.08, .12, r);
  return exp(-dot(dv, dv) / (r * r)) * fade * (.35 + .65 * hash13(key + 5.9));
}

void main() {
  vec3 d = uRot * normalize(vP - cameraPosition);
  vec2 uv = vec2(atan(d.z, d.x) / (2. * PI) + .5, asin(clamp(d.y, -1., 1.)) / PI + .5);
  // derivatives without the jump where the longitude wraps (no seam line)
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  if (abs(dx.x) > .5) dx.x -= sign(dx.x);
  if (abs(dy.x) > .5) dy.x -= sign(dy.x);
  vec3 c = textureGrad(uSky, uv, dx, dy).rgb;
  float px = max(length(fwidth(d)), 1e-6); // radians per pixel

  // mottling: two octaves finer than a texel, each faded as it nears pixel size
  float lum = dot(c, vec3(.2126, .7152, .0722));
  float m = 0.;
  m += (vnoise(d * 900.) - .5) * clamp(1. - px * 900. * 1.5, 0., 1.);
  m += (vnoise(d * 2600.) - .5) * .6 * clamp(1. - px * 2600. * 1.5, 0., 1.);
  c *= 1. + .55 * m;

  // lift the faint band a little, keep the black black
  c = c * c * 1.6 + c * .2;

  float band = smoothstep(.02, .35, lum);
  float s = stars(d, 200., .12 + .3 * band, px) * 2.;
  s += stars(d, 600., .05 + .2 * band, px);
  c += s * vec3(.95, .97, 1.) * (.6 + .8 * band);

  o = vec4(c * uI, 1.);
}
