// Match splats: item k is A's point pair.x and B's point pair.y (paired by
// their place in the matched framing, so the shape changes in place). A point
// is a world position projected with its side's (steered) camera, or a uv of a
// flat side shown through that side's framing transform. Coloured from each
// frame where the point sits; dense enough to read as a surface.
precision highp float;
precision highp sampler2D;

in vec3 position; // unused
in vec2 pair;

uniform sampler2D tPosA, tPosB, tA, tB;
uniform float uModeA, uModeB;    // 0 world, 1 uv
uniform mat4 uVPA, uVPB;         // world -> clip (model matrix included)
uniform vec3 uXfA, uXfB;         // flat sides: uv -> display: .5 + (uv - c) * s  (c.xy, s)
uniform float uP, uPx, uBulge;

out vec3 vCol;
out float vA;

vec4 fetch(sampler2D t, float i) {
  int w = textureSize(t, 0).x;
  int ii = int(i + .5);
  return texelFetch(t, ivec2(ii % w, ii / w), 0);
}

// display ndc of a point, and the uv its colour comes from
vec2 place(sampler2D tp, float i, float mode, mat4 vp, vec3 xf, out vec2 src, out float ok) {
  vec4 d = fetch(tp, i);
  ok = 1.;
  if (mode < .5) {
    vec4 c = vp * vec4(d.xyz, 1.);
    ok = step(1e-4, c.w);
    vec2 n = c.xy / max(c.w, 1e-4);
    src = n * .5 + .5;
    return n;
  }
  src = d.xy;
  return (.5 + (d.xy - xf.xy) * xf.z) * 2. - 1.;
}

void main() {
  vec2 sa, sb;
  float oka, okb;
  vec2 na = place(tPosA, pair.x, uModeA, uVPA, uXfA, sa, oka);
  vec2 nb = place(tPosB, pair.y, uModeB, uVPB, uXfB, sb, okb);
  float h = fract(sin(dot(pair, vec2(12.9898, 78.233))) * 43758.5453);
  float f = clamp((uP - .32 - .08 * h) / .28, 0., 1.);
  f = f * f * (3. - 2. * f);
  vec2 n = mix(na, nb, f);
  // the shape breathes out a little while it is between forms
  n *= 1. + uBulge * sin(3.14159 * f) * (.6 + .4 * h);
  gl_Position = vec4(n, 0., 1.);
  gl_PointSize = uPx * (1. + .35 * sin(3.14159 * f));
  vec3 ca = texture(tA, clamp(sa, 0., 1.)).rgb;
  vec3 cb = texture(tB, clamp(sb, 0., 1.)).rgb;
  vCol = mix(ca, cb, smoothstep(.25, .75, f));
  // appear over A's object, give way to B's
  vA = smoothstep(.22, .32, uP) * (1. - smoothstep(.7, .8, uP)) * mix(oka, okb, step(.5, f));
}
