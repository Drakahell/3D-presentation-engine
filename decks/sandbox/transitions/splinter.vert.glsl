// Splinter shards: positions in logical stage units; each shard tumbles about
// its centroid and falls away from the viewer, the ones near the impact first.
precision highp float;

in vec2 position;   // logical, y down
in vec2 center;     // shard centroid
in vec4 rand;       // xyz random, w = distance from impact (0..1)

uniform float p;
uniform vec4 uView;    // x0, y0, w, h of the visible area
uniform vec2 uImpact;

out vec2 vUv;          // where the fragment was in the original frame
out vec3 vN;
out float vK;

const float D = 1800.; // camera distance in logical units

mat3 axisAngle(vec3 a, float t) {
  float c = cos(t), s = sin(t), k = 1. - c;
  return mat3(
    c + a.x * a.x * k, a.y * a.x * k + a.z * s, a.z * a.x * k - a.y * s,
    a.x * a.y * k - a.z * s, c + a.y * a.y * k, a.z * a.y * k + a.x * s,
    a.x * a.z * k + a.y * s, a.y * a.z * k - a.x * s, c + a.z * a.z * k);
}

void main() {
  float k = clamp((p - rand.w * .42) / .58, 0., 1.);
  vK = k;
  float kk = k * k;

  vec2 local = position - center;
  // hairline cracks open first, so the pattern reads before anything moves
  float crack = smoothstep(0., .08, p) * 1.6;
  float ll = length(local);
  local -= ll > 1e-3 ? local / ll * min(crack, ll * .5) : vec2(0.);

  vec3 axis = normalize(rand.xyz - .5 + vec3(0., 0., .15));
  mat3 R = axisAngle(axis, kk * (2.5 + 4. * rand.x));
  vec3 lp = R * vec3(local.x, -local.y, 0.);   // y up for the 3D part
  vN = R * vec3(0., 0., 1.);

  vec2 away = center - uImpact;
  float al = length(away);
  away = al > 1e-3 ? away / al : vec2(0., 1.);
  vec3 c = vec3(center.x, -center.y, 0.);
  c.xy += vec2(away.x, -away.y) * kk * (260. + 380. * rand.y);
  c.y -= kk * kk * 900.;                      // gravity
  c.z -= kk * (1200. + 1800. * rand.z);       // into depth
  vec3 w = c + lp;

  // perspective about the visible area's centre
  vec2 mid = vec2(uView.x + uView.z * .5, -(uView.y + uView.w * .5));
  float persp = D / max(D - w.z, 1.);
  vec2 s = mid + (w.xy - mid) * persp;
  vec2 ndc = vec2((s.x - uView.x) / uView.z * 2. - 1., (-s.y - uView.y) / uView.w * -2. + 1.);
  gl_Position = vec4(ndc, clamp(-w.z / 6000., 0., 1.) * 2. - 1., 1.);

  vUv = vec2((position.x - uView.x) / uView.z, 1. - (position.y - uView.y) / uView.w);
}
