precision highp float;
in float vR;
in float vStyle;
in float vA;
in float vPx;
in float vPhase;
out vec4 o;
uniform vec3 uColor;
uniform vec3 uFocusColor;
uniform float uSpin;
void main() {
  // distance from the centre in sprite pixels -> stage-ish units
  vec2 q = (gl_PointCoord * 2. - 1.) * vPx * .5;
  float px = vPx / ((vR + 14.) * 2.);         // device pixels per unit
  float d = length(q) / px;
  float w = 1.1 / px + .35;                    // ~1 device pixel line
  float ring = 1. - smoothstep(w * .5, w * .5 + 1. / px, abs(d - vR));
  vec3 c = uColor;
  // a planet on the ring
  vec2 pp = vec2(cos(vPhase), sin(vPhase)) * vR;
  float planet = exp(-dot(q / px - pp, q / px - pp) * .5) * 2.5 * (1. - step(.5, vStyle));
  ring = max(ring * .8, planet);
  if (vStyle > .5) {
    // reticle: a broken ring and four ticks
    float a = atan(q.y, q.x) + uSpin;
    float gaps = step(.18, abs(fract(a / 1.5708) - .5));
    ring *= gaps;
    vec2 aq = abs(q / px);
    float tick = (1. - smoothstep(w * .5, w * .5 + 1. / px, min(aq.x, aq.y))) * step(vR + 4., max(aq.x, aq.y)) * step(max(aq.x, aq.y), vR + 12.);
    ring = max(ring, tick);
    c = uFocusColor;
  }
  float a = ring * vA;
  if (a < .003) discard;
  o = vec4(c * a, 1.);
}
