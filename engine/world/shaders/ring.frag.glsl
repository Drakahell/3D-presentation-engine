// Planet ring (engine/world/planet.ts): a radial profile (tRing: rgb = linear
// albedo, a = opacity) lit by the sun on whichever face it falls; seen from
// the dark face it glows by the light it lets through, brightest towards the
// sun (ice grains scatter forward). The planet's shadow crosses it.
// Premultiplied, drawn after the opaque world.
precision highp float;
in vec3 vObj;
out vec4 o;
uniform sampler2D tRing;
uniform vec3 uRing;        // inner, outer radius, opacity scale
uniform vec3 uCamObj, uSunObj, uSunColor;
uniform float uAmbient;
uniform float uFade;
const float PI = 3.14159265;
void main() {
  float r = length(vObj.xz);
  float u = (r - uRing.x) / (uRing.y - uRing.x);
  if (u < 0. || u > 1.) discard;
  vec4 t = texture(tRing, vec2(u, .5));
  // fine ringlets the profile is too coarse for, faded out where they would alias
  float w = fwidth(u) * 4096.;
  float fine = .85 + .3 * sin(u * 5400.) * sin(u * 2300. + 1.3);
  t.a *= mix(fine, 1., smoothstep(.3, 1.5, w));
  float a = clamp(t.a * uRing.z, 0., 1.);
  if (a < .002) discard;
  vec3 L = uSunObj;
  vec3 V = normalize(uCamObj - vObj);
  // the planet's shadow (unit sphere), slightly soft
  float b = dot(vObj, L);
  float d = length(vObj - L * b);
  float sh = b > 0. ? 1. : smoothstep(.985, 1.015, d);
  float sunSide = sign(L.y + 1e-6), eyeSide = sign(V.y + 1e-6);
  float mu = abs(L.y);
  float front = sunSide == eyeSide ? 1. : 0.;
  // lit face: Lambert on a thin layer; dark face: what passes through, forward-scattered
  float g = .55, c = dot(-V, L);
  float phase = (1. - g * g) / pow(1. + g * g - 2. * g * c, 1.5);
  // Lommel-Seeliger for the lit face (a thin layer of grains stays bright at grazing sun)
  float muV = max(abs(V.y), .02);
  float lit = front * mu / (mu + muV) * (.6 + .4 * phase) * .9 + (1. - front) * (1. - a) * (.15 + .85 * mu / (mu + muV)) * phase * .35;
  vec3 col = t.rgb * uSunColor * lit * sh + t.rgb * uAmbient;
  o = vec4(col * a, a) * uFade;
}
