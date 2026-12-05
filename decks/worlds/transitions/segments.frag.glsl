// Segments: the frame opens from its centre into hexagonal tiles that turn gold
// and fall away; in the cleared middle eighteen gold segments lock into a
// honeycomb (the Webb mirror: two rings round an empty centre), then the
// camera dives through the empty centre, where the next scene waits, and the
// segments fly out past the edges of the frame.
#include "color"
#include "hash"

uniform sampler2D tA, tB;
uniform float p;
uniform vec3 uGold;    // linear
uniform vec3 uVoid;    // linear

const vec2 S = vec2(1., 1.7320508);

// nearest hex centre for a grid with neighbour distance 1: (local xy, centre xy)
vec4 hexCell(vec2 q) {
  vec4 hc = floor(vec4(q, q - vec2(.5, .8660254)) / S.xyxy) + .5;
  vec4 h = vec4(q - hc.xy * S, q - (hc.zw + .5) * S);
  return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hc.xy * S) : vec4(h.zw, (hc.zw + .5) * S);
}
// hex "radius": .5 at the edge (inradius)
float hexD(vec2 l) {
  l = abs(l);
  return max(dot(l, vec2(.5, .8660254)), l.x);
}

vec3 goldLook(vec2 local, vec2 id, float t, vec3 behind) {
  // a brushed gold plate: a tilt gradient, a sheen sweeping over, a faint reflection
  float tilt = .55 + .45 * dot(normalize(local + 1e-4), normalize(vec2(.6, .8))) * length(local) * 2.;
  float a = hash12(id + 3.1) * .9 + .3;
  vec2 dir = vec2(cos(a), sin(a));
  float sweep = fract(t * .7 + hash12(id) * .8) * 3. - 1.5;
  float sheen = exp(-pow(dot(local, dir) * 2. - sweep, 2.) * 10.) * (.6 + .4 * hash12(id + 9.));
  float lum = dot(behind, vec3(.2126, .7152, .0722));
  return uGold * (.18 + .35 * tilt + 1.6 * sheen) + uGold * lum * .35;
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 q = (vUv - .5) * vec2(aspect, 1.);   // frame-height units, centred
  float aa = 1.5 / uRes.y;
  vec3 A = toLin(texture(tA, vUv).rgb);
  vec3 B = toLin(texture(tB, vUv).rgb);
  vec3 c = uVoid;

  // ---- A comes apart into tiles, from the centre outwards
  if (p < .62) {
    float ua = .075;
    vec4 h = hexCell(q / ua);
    float far = length(h.zw * ua) / (length(vec2(aspect, 1.)) * .5);
    float t0 = .02 + .4 * far + .05 * hash12(h.zw);
    float k = smoothstep(t0, t0 + .2, p);
    float scale = 1. - k;
    float d = hexD(h.xy);
    float edge = .5 * scale - .02 * smoothstep(0., .08, k);
    float inside = smoothstep(edge + aa / ua, edge - aa / ua, d);
    float tint = smoothstep(t0 - .03, t0 + .12, p);
    vec3 tile = mix(A, goldLook(h.xy, h.zw, p * 3., A), tint * .85);
    tile += uGold * exp(-abs(d - edge) * ua / aa * .6) * tint * .8;  // a hot rim
    c = mix(c, tile, inside);
  }

  // ---- the eighteen segments gather, then the dive
  float z = smoothstep(.55, 1., p);
  float zz = z * z * (3. - 2. * z);
  float unit = .12 * exp(3.4 * zz);
  vec2 m = q / unit;
  vec4 g = hexCell(m);
  float r = length(g.zw);
  // the empty centre: a window onto B, opening as the dive begins
  float open = smoothstep(.5, .78, p);
  if (r < .5) c = mix(c, B, open * smoothstep(.5 + aa / unit, .5 - .025 - aa / unit, hexD(g.xy)) * smoothstep(.2, .4, p));
  if (r > .5 && r < 2.1) {
    float order = hash12(g.zw * 7.1);
    float t0 = .28 + .22 * order;
    float k = smoothstep(t0, t0 + .12, p);            // it flies in and locks
    float sc = mix(.2, 1., k);
    float gap = .025;
    float d = hexD(g.xy / sc);
    float inside = smoothstep(.5 - gap + aa / unit, .5 - gap - aa / unit, d) * smoothstep(0., .25, k);
    float reveal = smoothstep(.7, .95, p) * .5;
    vec3 seg = mix(goldLook(g.xy, g.zw, p * 2.4, B * .4), B * .6, reveal);
    // the lock: a flash along the edge
    float lock = exp(-pow((p - (t0 + .12)) * 30., 2.));
    seg += uGold * exp(-abs(d - (.5 - gap)) * unit / aa * .5) * (.5 * (1. - reveal) + 2. * lock);
    c = mix(c, seg, inside);
  }
  // the gaps (and the empty centre) give way to B at the end
  c = mix(c, B, smoothstep(.9, 1., p));
  o = vec4(toSrgb(c), 1.);
}
