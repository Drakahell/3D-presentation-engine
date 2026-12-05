// Prism refraction: the frame is seen through cut glass. Each facet bends the
// picture its own way (a tilt that shifts it, a wedge that magnifies or
// shrinks it, a little turn), and light is split by wavelength: the picture is
// sampled at several wavelengths with a refraction that grows towards blue and
// recombined with spectral weights — rainbow fringes where the image has edges,
// not a fixed RGB offset. Facet edges catch light (Fresnel) and show a thin
// dark line. Facets pass from A to B one by one along the sweep, each bending
// hardest as it passes.
#include "./cine.glsl"
#include "sdf"

uniform sampler2D tA, tB;
uniform float p;
uniform float uShape;     // 0 facets (Voronoi), 1 bars (ribbed glass), 2 radial (sectors)
uniform float uCells;     // facets across the frame height
uniform float uStrength;  // refraction (uv at full)
uniform float uDisp;      // dispersion
uniform vec2 uDir;        // sweep direction (uv, unit)
uniform vec2 uC;          // centre (radial shape, sweep origin), uv
uniform float uSeed;
uniform int uWaves;       // wavelengths sampled

struct Facet { vec2 id; vec2 centre; float edge; };

// Voronoi cell of p (cell units): id, centre and distance to the nearest edge
Facet voronoi(vec2 q) {
  vec2 n = floor(q);
  vec2 f = fract(q);
  vec2 mg, mr;
  float md = 8.;
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(i, j);
      vec2 r = g + hash22(n + g + uSeed) * .9 + .05 - f;
      float d = dot(r, r);
      if (d < md) { md = d; mr = r; mg = g; }
    }
  md = 8.;
  for (int j = -2; j <= 2; j++)
    for (int i = -2; i <= 2; i++) {
      vec2 g = mg + vec2(i, j);
      vec2 r = g + hash22(n + g + uSeed) * .9 + .05 - f;
      if (dot(mr - r, mr - r) > 1e-5) md = min(md, dot(.5 * (mr + r), normalize(r - mr)));
    }
  return Facet(n + mg, q + mr, md);
}

// spectral weight of wavelength t (0 red .. 1 violet) in r, g, b
vec3 spectrum(float t) {
  return vec3(
    exp(-pow((t - .1) / .2, 2.)) + .25 * exp(-pow((t - .95) / .1, 2.)),
    exp(-pow((t - .45) / .2, 2.)),
    exp(-pow((t - .82) / .18, 2.))
  );
}

void main() {
  float asp = uRes.x / uRes.y;
  vec2 q = vUv * vec2(asp, 1.);
  vec2 cq = uC * vec2(asp, 1.);
  vec2 id, centre;
  float edge;
  vec2 tilt;     // shift direction of the facet
  float wedge;   // magnification of the facet
  float turn;
  if (uShape < .5) {
    Facet f = voronoi(q * uCells);
    id = f.id;
    centre = f.centre / uCells;
    edge = f.edge / uCells;
    vec2 h = hash22(id * 1.7 + uSeed);
    tilt = normalize(h - .5 + 1e-4);
    wedge = mix(.82, 1.22, hash12(id + 3.1 + uSeed));
    turn = (hash12(id + 7.3) - .5) * .25;
  } else if (uShape < 1.5) {
    // ribbed glass: strips across the sweep, each a wedge whose shift ramps across it
    vec2 n = uDir;
    float s = dot(q, n) * uCells;
    float k = floor(s);
    float fr = fract(s);
    id = vec2(k, 0.);
    centre = q - n * (fr - .5) / uCells;
    edge = min(fr, 1. - fr) / uCells;
    tilt = n * (fr - .5) * 2.;
    wedge = mix(.9, 1.12, hash11(k + uSeed));
    turn = 0.;
  } else {
    // sectors about the centre, like a kaleidoscope prism
    vec2 d = q - cq;
    float n = max(3., floor(uCells * 1.5));
    float a = atan(d.y, d.x) / 6.28318 * n;
    float k = floor(a);
    float fr = fract(a);
    id = vec2(k, 1.);
    float am = (k + .5) / n * 6.28318;
    centre = cq + vec2(cos(am), sin(am)) * length(d);
    edge = min(fr, 1. - fr) * length(d) * 6.28318 / n;
    tilt = vec2(cos(am), sin(am)) * (hash11(k + uSeed) - .3);
    wedge = mix(.85, 1.15, hash11(k + 5. + uSeed));
    turn = (fr - .5) * .15;
  }

  // this facet's moment: along the sweep from the origin, with a little scatter
  float order = dot(centre - cq, uDir) / (asp + 1.) + .5;
  order = clamp(order * .8 + hash12(id + 11.) * .2, 0., 1.);
  float t = .18 + order * .5;                    // switch moment of the facet
  float sw = smoothstep(t - .06, t + .06, p);     // A -> B inside the facet
  float bend = exp(-pow((p - t) / .2, 2.));       // strongest as it passes
  float env = sin(3.14159 * clamp(p, 0., 1.));
  float k = uStrength * mix(.35, 1., bend) * env;

  // refracted position: a turn and scale about the facet centre plus the tilt shift
  vec2 d = q - centre;
  float sc = mix(1., wedge, env);
  d = rot2(turn * env) * d / sc;
  vec2 base = (centre + d) / vec2(asp, 1.);
  vec2 shift = tilt * k / vec2(asp, 1.);

  vec3 sum = vec3(0.);
  vec3 wsum = vec3(0.);
  for (int i = 0; i < 12; i++) {
    if (i >= uWaves) break;
    float w = (float(i) + .5) / float(uWaves);
    vec3 sp = spectrum(w);
    vec2 uv = mirrorUv(base + shift * (1. + uDisp * (w - .5) * 1.6));
    vec3 a = toLin(texture(tA, uv).rgb);
    vec3 b = toLin(texture(tB, uv).rgb);
    sum += mix(a, b, sw) * sp;
    wsum += sp;
  }
  vec3 c = sum / wsum;

  // glass: light caught at the facet edges, a thin dark line on them
  float px = 1. / uRes.y;
  float glass = env * env;
  float rim = exp(-edge / (4. * px)) * glass;
  float line = 1. - smoothstep(.6 * px, 1.6 * px, edge);
  c += rim * .2 * (.3 + c);
  c *= 1. - line * .45 * glass;
  o = vec4(toSrgb(c), 1.);
}
