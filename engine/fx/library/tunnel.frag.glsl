// Dimensional tunnel: A tears open at its centre and the camera dives into a
// procedural tunnel — a round or polygonal tube whose walls carry rings, a
// grid, hex cells or a stream, plus streaks of light — accelerating, twisting
// and bending, then the far end opens on B, which grows until it is the frame.
// The tube is analytic (a wall at radius 1 seen from its axis: depth = focal /
// radius), so it costs a few pattern evaluations per pixel, one per blur tap
// along the depth.
#include "./cine.glsl"
#include "noise"

uniform sampler2D tA, tB, tDepthA, tDepthB;
uniform mat4 uRA, uRB;
uniform vec3 uCamA, uCamB;
uniform float uZ;          // distance travelled down the tube
uniform float uSpeed;      // depth travelled over the shutter (blur)
uniform float uStyle;      // 0 rings, 1 grid, 2 hex, 3 stream
uniform float uSides;      // 0 round, else polygon sides
uniform float uTwist, uDensity, uGlow;
uniform vec2 uBend;        // vanishing point offset (aspect space)
uniform float uHole;       // radius of the opening in A (frame heights); A outside it
uniform float uZoomA;      // A pushed towards the opening
uniform float uExit;       // radius of the far end showing B (frame heights)
uniform vec3 uColA, uColB; // linear wall colours (A's, B's)
uniform float uMixCol;
uniform float uSeed;
uniform int uTaps;

const float F = .6; // focal length in frame heights

// the wall pattern at (around, along); returns light
float pattern(float u, float z) {
  float d = uDensity;
  if (uStyle < .5) {
    // segmented light rings and faint ribs along the tube
    float r = abs(fract(z * .5 * d) - .5);
    float seg = smoothstep(.08, .14, abs(fract(u * 8. * d + floor(z * .5 * d) * .37) - .5));
    float rib = exp(-abs(fract(u * 16. * d) - .5) * 60.) * .25;
    return exp(-r * 50.) * 1.6 * seg + rib + .04;
  }
  if (uStyle < 1.5) {
    vec2 g = abs(fract(vec2(u * 12. * d, z * .8 * d)) - .5);
    return exp(-min(g.x, g.y) * 30.) * .9 + .04;
  }
  if (uStyle < 2.5) {
    vec2 p = vec2(u * 10. * d, z * .7 * d);
    vec2 a = mod(p, vec2(1., 1.732)) - vec2(.5, .866);
    vec2 b = mod(p + vec2(.5, .866), vec2(1., 1.732)) - vec2(.5, .866);
    vec2 h = dot(a, a) < dot(b, b) ? a : b;
    float e = .5 - max(abs(h.x), dot(abs(h), vec2(.5, .866)));
    float cell = hash12(floor(p) + uSeed);
    return exp(-e * 25.) * .8 + .1 * cell;
  }
  // stream: flowing bands of light
  float f = fbm(vec2(u * 6. * d, z * .3 * d + uSeed));
  return pow(f, 3.) * 2.5;
}

// streaks: sparse cells along (around, along) light up as dashes
float streaks(float u, float z) {
  vec2 cell = vec2(floor(u * 40. * uDensity), floor(z * .25 * uDensity));
  float h = hash12(cell + uSeed * 7.);
  float on = step(.88, h);
  float fz = fract(z * .25 * uDensity);
  float fu = fract(u * 40. * uDensity);
  return on * exp(-abs(fu - .5) * 18.) * smoothstep(0., .1, fz) * smoothstep(.6, .2, fz) * (1. + 2. * hash12(cell + 3.));
}

void main() {
  float asp = uRes.x / uRes.y;
  vec2 q = (vUv - .5) * vec2(asp, 1.);
  // the vanishing point drifts with the bend; nearer walls follow less
  vec2 qc = q - uBend;
  float r = length(qc);
  float a = atan(qc.y, qc.x);
  float rad = 1.;
  if (uSides > 2.5) {
    float s = 6.28318 / uSides;
    rad = cos(s * .5) / cos(mod(a + s * .5, s) - s * .5);
  }
  float zw = F * rad / max(r, 1e-4);        // depth of the wall at this pixel
  float u = a / 6.28318 + uTwist * zw * .05;
  vec3 wall = vec3(0.);
  float j = hash12(gl_FragCoord.xy) - .5;
  for (int i = 0; i < 16; i++) {
    if (i >= uTaps) break;
    float f = (float(i) + .5 + j) / float(uTaps) - .5;
    float z = zw + uZ - uSpeed * f;
    float l = pattern(u, z) + streaks(u, z) * 1.5;
    wall += vec3(l);
  }
  wall /= float(uTaps);
  vec3 tint = mix(uColA, uColB, smoothstep(0., 1., uMixCol + (zw - 3.) * .03));
  float fog = exp(-zw * .09) * smoothstep(0., .08, r);                 // far walls fade into the dark
  vec3 c = wall * tint * fog * uGlow;
  // the light at the end of the tube
  c += tint * .6 * exp(-r * 6.) * max(0., 1. - uExit * 3.);

  // A: torn open from its centre, pushed in
  if (uHole < 5.) {
    float edge = uHole + .03 * (fbm(vec2(a * 3., uSeed)) - .5);
    float showA = smoothstep(edge - .004, edge + .004, length(q));
    if (showA > 0.) {
      vec2 uvA = .5 + (vUv - .5) / uZoomA;
      vec3 ca = moving(tA, uvA, tDepthA, uRA, uCamA, (vUv - .5) * (1. - 1. / uZoomA) * .3, 1., uTaps);
      c = mix(c, ca, showA);
    }
    c += tint * exp(-abs(length(q) - edge) * 80.) * .8 * step(.001, uHole);
  }
  // B: the far end opens and grows to the frame
  if (uExit > 0.) {
    float showB = 1. - smoothstep(uExit - .004, uExit + .004, r);
    if (showB > 0.) {
      // B is the whole frame shrunk into the opening (its corners on the rim)
      float k = clamp(uExit / (length(vec2(asp, 1.)) * .5), 1e-3, 1.);
      vec2 uvB = .5 + qc / k / vec2(asp, 1.);
      vec3 cb = moving(tB, uvB, tDepthB, uRB, uCamB, (vUv - .5) * .05 * (1. - min(uExit, 1.)), 1., uTaps);
      // outside B's own frame (the opening is round): dark, not a mirrored copy
      vec2 eB = abs(uvB - .5);
      cb *= 1. - .9 * smoothstep(.49, .53, max(eB.x, eB.y));
      c = mix(c, cb, showB);
    }
    c += tint * exp(-abs(r - uExit) * 60.) * .6 * (1. - smoothstep(.6, 1., uExit / (length(vec2(asp, 1.)) * .5)));
  }
  o = vec4(toSrgb(c), 1.);
}
