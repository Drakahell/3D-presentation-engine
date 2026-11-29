// Lens: a refracting bubble grows from a point. tA / tB are mipmapped.
#include "color"
#include "noise"

uniform sampler2D tA, tB;
uniform float p;        // eased progress
uniform vec2 uC;        // centre, uv
uniform float uR0;      // start radius, frame heights
uniform float uRmax;    // radius that covers the frame
uniform vec3 uPal[3];   // rim colours (display-referred)
uniform float uPower;

const float PI = 3.1415926;

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 q = (vUv - uC) * vec2(aspect, 1.);
  float d = length(q);
  vec2 dir = d > 1e-5 ? q / d : vec2(0.);
  float ang = atan(q.y, q.x);

  // wobbly radius: the bubble breathes a little while it grows
  float wob = (fbm(vec2(ang * 1.6, uTime * .4)) - .5) * .05 * sin(PI * p);
  float R = mix(uR0, uRmax, p) * (1. + wob);
  float x = d / max(R, 1e-4); // 0 at centre, 1 on the rim
  float life = sin(PI * p);   // effects fade in and out with the run
  float aa = fwidth(x) * 1.5;
  float inside = 1. - smoothstep(1. - aa, 1. + aa, x);

  // ---- inside: B through a thick lens (magnified towards the rim, dispersed)
  float cap = 1. - sqrt(max(0., 1. - min(x, 1.) * min(x, 1.)));  // 0 centre, 1 rim
  float k = .42 * uPower * (1. - p * .85);
  float lodB = 4.5 * pow(min(x, 1.), 6.) * (1. - p) * uPower;
  vec2 offs = (vUv - uC) * k * cap;
  vec3 b;
  b.r = textureLod(tB, vUv - offs * 1.00, lodB).r;
  b.g = textureLod(tB, vUv - offs * 1.06, lodB).g;
  b.b = textureLod(tB, vUv - offs * 1.13, lodB).b;
  b *= 1. - .25 * cap * (1. - p);                // darker near the edge of the glass

  // ---- outside: A pushed aside by the rim and going out of focus
  float shell = exp(-max(x - 1., 0.) * 3.5) * (1. - inside);
  vec2 push = dir / vec2(aspect, 1.) * .045 * shell * life * uPower;
  float lodA = 3.2 * p + 1.5 * shell * life;
  vec3 a = textureLod(tA, vUv - push, lodA).rgb;
  a *= 1. - .35 * p;                              // the old frame sinks back

  vec3 c = mix(a, b, inside);

  // ---- rim: a thin bright meniscus in the arriving scene's colours
  float t = fract(ang / (2. * PI) + .07 * uTime);
  vec3 pal = t < 1. / 3. ? mix(uPal[0], uPal[1], t * 3.) : t < 2. / 3. ? mix(uPal[1], uPal[2], t * 3. - 1.) : mix(uPal[2], uPal[0], t * 3. - 2.);
  float px = d - R;
  float ring = exp(-abs(px) * 260.) + .35 * exp(-abs(px) * 40.);
  c = toSrgb(toLin(c) + toLin(pal) * ring * life * 1.4);

  o = vec4(c, 1.);
}
