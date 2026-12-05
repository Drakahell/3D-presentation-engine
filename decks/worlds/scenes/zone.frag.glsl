// The habitable zone in the orbital plane (additive, linear light): a soft
// green band between uIn and uOut with crisp edges; a faint warm wash inside it
// (too hot) and a cold one outside (too cold). Distances in world units.
precision highp float;
in vec2 vP;
out vec4 o;
uniform float uIn, uOut;
uniform float uShow;      // band
uniform float uSides;     // hot / cold washes
uniform float uTime;
uniform vec3 uBand, uHot, uCold;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void main() {
  float r = length(vP);
  float w = fwidth(r);
  float span = uOut - uIn;
  // band: brighter towards its edges, a gentle shimmer along it
  float inside = smoothstep(uIn - w, uIn + w, r) * (1. - smoothstep(uOut - w, uOut + w, r));
  float x = clamp((r - uIn) / span, 0., 1.);
  float fill = .55 + .45 * pow(abs(x * 2. - 1.), 3.);
  float ang = atan(vP.y, vP.x);
  float shimmer = .94 + .06 * sin(ang * 9. + r / span * 7. - uTime * .3) * sin(ang * 4. - uTime * .17);
  float edge = exp(-abs(r - uIn) / (w * 1.4)) + exp(-abs(r - uOut) / (w * 1.4));
  float band = inside * fill * shimmer * .075 + edge * .5;
  // the washes fade with distance from the band
  float hot = (1. - smoothstep(uIn - w, uIn, r)) * pow(clamp(r / uIn, 0., 1.), 2.);
  float cold = smoothstep(uOut, uOut + w, r) * exp(-(r - uOut) / (span * .7));
  vec3 c = uBand * band * uShow + (uHot * hot * .018 + uCold * cold * .014) * uSides;
  // break up banding in the long gradients
  c += (hash(gl_FragCoord.xy) - .5) / 255. * step(1e-4, c.g + c.r);
  if (max(c.r, max(c.g, c.b)) < 1e-4) discard;
  o = vec4(c, 1.);
}
