// Planetary atmosphere, single scattering, in units of the planet radius
// (ground at r = 1, top of the air at r = ATMO_TOP). Rayleigh (wavelength-
// dependent, blue sky / red sunsets), Mie (haze, forward glow round the sun)
// and an absorbing ozone-like layer; densities fall off exponentially with
// height. Light reaching a point is attenuated along the sun ray with
// Chapman's grazing-incidence function (closed form, no inner loop), and
// points in the planet's shadow get none (twilight comes for free).
//
// Uniforms (set by engine/world/planet.ts):
//   uTauR  vertical optical depth of Rayleigh per channel (Earth ≈ .047 .108 .266)
//   uTauM  vertical optical depth of Mie (haze, grey)
//   uTauO  vertical absorption of the ozone-like layer per channel
//   uHR, uHM  scale heights of Rayleigh and Mie (planet radii)
//   uG     Mie asymmetry (forward scattering, .76 typical)
//   uTop   top of the atmosphere (planet radii)
#ifndef ATMOSPHERE_GLSL
#define ATMOSPHERE_GLSL

uniform vec3 uTauR;
uniform float uTauM;
uniform vec3 uTauO;
uniform float uHR, uHM, uG, uTop;

/** Ray (o, d unit) against a sphere of radius r at the origin: (t near, t far), or (-1, -1) for a miss. */
vec2 sphereHit(vec3 o, vec3 d, float r) {
  float b = dot(o, d);
  float c = dot(o, o) - r * r;
  float h = b * b - c;
  if (h < 0.) return vec2(-1.);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

/**
 * Chapman function (Schüler's approximation): column density from a point at
 * height h (in scale heights) towards space at zenith cosine mu, in units of
 * the vertical column from the ground. X = planet radius / scale height.
 */
float chapman(float X, float h, float mu) {
  float c = sqrt(X + h);
  if (mu >= 0.) return c / (c * mu + 1.) * exp(-h);
  float x0 = sqrt(max(1. - mu * mu, 0.)) * (X + h);
  float c0 = sqrt(x0);
  return 2. * c0 * exp(min(X - x0, 40.)) - c / (1. - c * mu) * exp(-h);
}

/** Transmittance from a point (radius r, zenith cosine mu towards the light) to space. */
vec3 sunTransmit(float r, float mu) {
  float h = max(r - 1., 0.);
  float cR = min(chapman(1. / uHR, h / uHR, mu), 60.);
  float cM = min(chapman(1. / uHM, h / uHM, mu), 80.);
  float cO = min(chapman(1. / (uHR * 2.5), h / (uHR * 2.5), mu), 60.);
  return exp(-uTauR * cR - vec3(uTauM * 1.1 * cM) - uTauO * cO);
}

float phaseRayleigh(float c) { return .0596831 * (1. + c * c); }
float phaseMie(float c, float g) {
  float g2 = g * g;
  return .1193662 * (1. - g2) * (1. + c * c) / ((2. + g2) * pow(max(1. + g2 - 2. * g * c, 1e-4), 1.5));
}

/** Soft planet shadow at point p for the sun direction L: 1 lit, 0 in the shadow (penumbra over `soft` radii). */
float planetShadow(vec3 p, vec3 L, float soft) {
  float b = dot(p, L);
  if (b > 0.) return 1.;
  float d = length(p - L * b);  // distance of the sun ray from the centre
  return smoothstep(1. - soft, 1. + soft, d);
}

/**
 * Light scattered towards the eye along the ray o + d t, t in [t0, t1]
 * (inside the shell), per unit sun irradiance; `trans` gets the
 * transmittance of the segment (for what lies behind it).
 */
vec3 inscatter(vec3 o, vec3 d, float t0, float t1, vec3 L, int steps, float jitter, out vec3 trans) {
  float dt = (t1 - t0) / float(steps);
  vec3 sum = vec3(0.);
  vec3 od = vec3(0.);   // optical depth so far (per channel)
  vec3 bR = uTauR / uHR;
  vec3 bO = uTauO / (uHR * 2.5);
  float bM = uTauM / uHM;
  float c = dot(d, L);
  float pR = phaseRayleigh(c);
  float pM = phaseMie(c, uG);
  for (int i = 0; i < 64; i++) {
    if (i >= steps) break;
    float t = t0 + (float(i) + jitter) * dt;
    vec3 p = o + d * t;
    float r = length(p);
    float h = max(r - 1., 0.);
    float dR = exp(-h / uHR);
    float dM = exp(-h / uHM);
    float dO = exp(-h / (uHR * 2.5));
    vec3 step_ = (bR * dR + vec3(bM * 1.1 * dM) + bO * dO) * dt;
    vec3 tView = exp(-(od + step_ * .5));
    od += step_;
    float sh = planetShadow(p, L, .004);
    if (sh <= 0.) continue;
    vec3 tSun = sunTransmit(r, dot(p, L) / r);
    sum += sh * tView * tSun * (bR * dR * pR + vec3(bM * dM * pM)) * dt;
  }
  trans = exp(-od);
  return sum;
}

#endif
