// Liquid portal: a living membrane opens from a point and fills the frame. Its
// shape is a signed distance: a core blob whose radius ripples with angular
// noise, domain-warped by flowing fbm, stretched along a direction, with
// satellite droplets running ahead and merging into it (smooth union). Across
// the boundary the picture is pulled like a meniscus (refraction from the SDF
// gradient), the rim catches a highlight and a dark film line, the inside is
// slightly lensed. B shows inside.
#include "./cine.glsl"
#include "noise"
#include "sdf"

uniform sampler2D tA, tB;
uniform float p;
uniform vec2 uC;         // origin, uv
uniform float uR;        // core radius, frame heights
uniform vec2 uDir;       // stretch direction (unit, aspect space)
uniform float uStretch;  // elongation along uDir
uniform float uWobble;   // boundary noise
uniform float uScale;    // noise frequency
uniform float uVisc;     // smooth-union radius (share of uR)
uniform float uLobes;    // satellite droplets
uniform float uRim;      // meniscus strength
uniform float uSeed;
uniform vec3 uTint;      // linear rim tint

float membrane(vec2 q) {
  vec2 d = q;
  // stretch along the direction, with the leading side running ahead
  float along = dot(d, uDir);
  vec2 perp = d - uDir * along;
  float lead = along / (1. + uStretch * (.5 + .5 * sign(along)));
  d = perp + uDir * lead;
  // flowing domain warp
  float t = p * 1.6 + uSeed;
  vec2 w = vec2(fbm(vec3(q * uScale, t)), fbm(vec3(q * uScale + 7.3, t + 3.1))) - .5;
  d += w * uWobble * .5 * uR;
  // the core: a circle whose radius ripples with the angle
  float a = atan(d.y, d.x);
  float rip = fbmRing(a, .4 * uScale, t * .7) - .5;
  float s = length(d) - uR * (1. + uWobble * .35 * rip);
  // satellites ahead of the front, merging as it reaches them
  float k = uVisc * uR + 1e-4;
  for (int i = 0; i < 12; i++) {
    if (float(i) >= uLobes) break;
    float fi = float(i) + uSeed * 13.;
    float ang = hash11(fi * 1.31) * 6.28318;
    vec2 dir = vec2(cos(ang), sin(ang));
    dir = normalize(dir + uDir * uStretch * .8);
    float dist = uR * (1.15 + .5 * hash11(fi * 2.7));
    float rad = uR * (.18 + .2 * hash11(fi * 4.1));
    s = smin(s, length(q - dir * dist) - rad, k);
  }
  return s;
}

void main() {
  float asp = uRes.x / uRes.y;
  vec2 q = (vUv - uC) * vec2(asp, 1.);
  float d = membrane(q);
  float px = 1. / uRes.y;
  // gradient by central differences (exact per pixel; the warp is not analytic)
  float e = 1.5 * px;
  vec2 n = vec2(membrane(q + vec2(e, 0.)) - membrane(q - vec2(e, 0.)), membrane(q + vec2(0., e)) - membrane(q - vec2(0., e))) / (2. * e);
  // the warp stretches distances: divide by the gradient for a true band width
  float gl = length(n);
  d /= clamp(gl, .25, 4.);
  n = n / max(gl, 1e-6);
  float band = min(.05 * max(uR, .05), .03) * uRim + 2. * px;
  float near = exp(-abs(d) / band);
  // meniscus: the picture is pulled towards the boundary from both sides
  vec2 pull = -n * near * band * .9 / vec2(asp, 1.);
  float inside = 1. - smoothstep(-px, px, d);
  vec2 uvA = vUv + pull * step(0., d);
  // inside, a soft lens that relaxes as the portal opens
  vec2 lens = (vUv - uC) * (1. - smoothstep(-uR * .6, 0., d)) * .08 * (1. - p);
  vec2 uvB = vUv - pull * (1. - step(0., d)) - lens;
  vec3 a = toLin(texture(tA, mirrorUv(uvA)).rgb);
  vec3 b = toLin(texture(tB, mirrorUv(uvB)).rgb);
  vec3 c = mix(a, b, inside);
  // the film: a highlight on the side facing the light, a dark line at the edge
  float spec = pow(max(dot(n, normalize(vec2(-.6, .8))), 0.), 6.);
  float live = smoothstep(0., .04, p) * smoothstep(1., .9, p);
  c += uTint * (near * .25 + spec * near * 1.2) * uRim * live;
  c *= 1. - (1. - smoothstep(0., 2.5 * px, abs(d))) * .5 * live;
  o = vec4(toSrgb(c), 1.);
}
