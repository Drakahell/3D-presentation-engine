// Shatter shards (logical stage units). Each shard spins about its centroid
// and bursts towards the viewer and outwards from the impact, the nearest
// first; it vanishes as it passes the eye. `uGather` plays the motion backwards
// for the incoming frame (its shards fly in from behind the viewer).
precision highp float;

in vec2 position;   // logical, y down
in vec2 center;     // shard centroid
in vec4 rand;       // xyz random, w = distance from the impact (0..1)

uniform float uK;       // 0..1 progress of the motion
uniform vec4 uView;     // x0, y0, w, h of the visible area
uniform vec2 uImpact;
uniform float uSpread;

out vec2 vUv;
out vec3 vN;
out float vK;

const float D = 2000.; // eye distance, logical units

mat3 axisAngle(vec3 a, float t) {
  float c = cos(t), s = sin(t), k = 1. - c;
  return mat3(
    c + a.x * a.x * k, a.y * a.x * k + a.z * s, a.z * a.x * k - a.y * s,
    a.x * a.y * k - a.z * s, c + a.y * a.y * k, a.z * a.y * k + a.x * s,
    a.x * a.z * k + a.y * s, a.y * a.z * k - a.x * s, c + a.z * a.z * k);
}

void main() {
  float k = clamp((uK - rand.w * .45) / .55, 0., 1.);
  float ke = k * k * (3. - 2. * k);
  vK = k;
  vec2 local = position - center;
  // the cracks open a hair before anything moves
  float ll = length(local);
  local -= ll > 1e-3 ? local / ll * min(smoothstep(0., .06, uK) * 1.4, ll * .4) : vec2(0.);
  vec3 axis = normalize(rand.xyz - .5);
  mat3 R = axisAngle(axis, ke * (1.5 + 3. * rand.x));
  vec3 lp = R * vec3(local.x, -local.y, 0.);
  vN = R * vec3(0., 0., 1.);
  vec2 away = center - uImpact;
  float al = length(away);
  away = al > 1e-3 ? away / al : vec2(0., -1.);
  vec3 c = vec3(center.x, -center.y, 0.);
  c.xy += vec2(away.x, -away.y) * ke * uSpread * (.6 + .8 * rand.y);
  c.z += ke * D * (1.05 + .5 * rand.z); // every shard is past the eye at the end
  vec3 w = c + lp;
  vec2 mid = vec2(uView.x + uView.z * .5, -(uView.y + uView.w * .5));
  float depth = D - w.z;
  float persp = D / max(depth, 1.);
  vec2 s = mid + (w.xy - mid) * persp;
  vec2 ndc = vec2((s.x - uView.x) / uView.z * 2. - 1., (-s.y - uView.y) / uView.w * -2. + 1.);
  // past the eye: out of the way
  gl_Position = depth < 60. ? vec4(2., 2., 2., 1.) : vec4(ndc, clamp(depth / (2. * D), 0., 1.) * 2. - 1., 1.);
  vUv = vec2((position.x - uView.x) / uView.z, 1. - (position.y - uView.y) / uView.w);
}
