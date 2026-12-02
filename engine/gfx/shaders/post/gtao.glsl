// Ground-truth ambient occlusion (after Jimenez et al. 2016 / XeGTAO), at half
// resolution from the world's depth alone: positions from depth, the normal
// from depth differences (the side with the smaller step, so silhouettes do not
// smear), 2 slice directions x 4 steps each way, cosine-weighted visibility.
// Slice angle and step offsets follow a 4x4 pattern that moves every frame:
// gtao-blur removes the pattern, TAA (or a converged capture) the rest.
// Output: r = visibility (1 = open), g = view depth (for the bilateral blur).
uniform sampler2D tDepth;
uniform mat4 uInvProj;
uniform float uProjScale; // pixels per view unit at distance 1 (this target)
uniform float uRadius;    // view units
uniform float uFrame;

const float PI = 3.14159265;
const float HALF_PI = 1.5707963;
const float SKY = 6e4; // view depth written for empty pixels

vec3 viewAt(vec2 uv) {
  float d = textureLod(tDepth, uv, 0.).r;
  vec4 p = uInvProj * vec4(vec3(uv, d) * 2. - 1., 1.);
  return p.xyz / p.w;
}

float bayer4(ivec2 p) {
  int i = (p.x & 3) + 4 * (p.y & 3);
  int b[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(b[i]) + .5) / 16.;
}

float acosFast(float x) {
  float r = -.156583 * abs(x) + HALF_PI;
  r *= sqrt(1. - abs(x));
  return x >= 0. ? r : PI - r;
}

void main() {
  float d = textureLod(tDepth, vUv, 0.).r;
  if (d >= 1.) {
    o = vec4(1., SKY, 0., 1.); // finite in half float (1e6 would be inf, and inf - inf = NaN in the blurs)
    return;
  }
  vec2 px = 1. / uRes;
  vec3 P = viewAt(vUv);
  vec3 l = viewAt(vUv - vec2(px.x, 0.));
  vec3 r = viewAt(vUv + vec2(px.x, 0.));
  vec3 b = viewAt(vUv - vec2(0., px.y));
  vec3 t = viewAt(vUv + vec2(0., px.y));
  vec3 dx = abs(r.z - P.z) < abs(P.z - l.z) ? r - P : P - l;
  vec3 dy = abs(t.z - P.z) < abs(P.z - b.z) ? t - P : P - b;
  vec3 N = normalize(cross(dx, dy));
  vec3 V = normalize(-P);
  if (dot(N, V) < 0.) N = -N;

  float radiusPx = uRadius * uProjScale / max(-P.z, 1e-4);
  if (radiusPx < 1.) {
    o = vec4(1., -P.z, 0., 1.);
    return;
  }
  radiusPx = min(radiusPx, uRes.y * .3);

  ivec2 ip = ivec2(gl_FragCoord.xy);
  float f = mod(uFrame, 16.);
  float n1 = fract(bayer4(ip) + f * .618034);
  float n2 = fract(bayer4(ip.yx + 1) + f * .754877);

  // falloff: full weight to 38 % of the radius, none at the radius
  float falloffRange = .615 * uRadius;
  float falloffMul = -1. / falloffRange;
  float falloffAdd = (uRadius - falloffRange) / falloffRange + 1.;

  float vis = 0.;
  for (int s = 0; s < 2; s++) {
    float phi = (float(s) + n1) * PI * .5;
    vec2 dir = vec2(cos(phi), sin(phi));
    vec3 dir3 = vec3(dir, 0.);
    vec3 ortho = dir3 - dot(dir3, V) * V;
    vec3 axis = normalize(cross(dir3, V));
    vec3 projN = N - axis * dot(N, axis);
    float projLen = length(projN);
    float cosN = clamp(dot(projN, V) / max(projLen, 1e-5), -1., 1.);
    float n = sign(dot(ortho, projN)) * acosFast(cosN);
    float lo0 = cos(n + HALF_PI);
    float lo1 = cos(n - HALF_PI);
    float hc0 = lo0;
    float hc1 = lo1;
    for (int j = 0; j < 4; j++) {
      float k = (float(j) + n2) / 4.;
      k *= k; // denser near the centre
      vec2 off = dir * max(k * radiusPx, 1.) * px;
      vec3 s0 = viewAt(vUv + off) - P;
      vec3 s1 = viewAt(vUv - off) - P;
      float l0 = length(s0);
      float l1 = length(s1);
      float w0 = clamp(l0 * falloffMul + falloffAdd, 0., 1.);
      float w1 = clamp(l1 * falloffMul + falloffAdd, 0., 1.);
      hc0 = max(hc0, mix(lo0, dot(s0 / max(l0, 1e-5), V), w0));
      hc1 = max(hc1, mix(lo1, dot(s1 / max(l1, 1e-5), V), w1));
    }
    float h0 = -acosFast(hc1);
    float h1 = acosFast(hc0);
    h0 = n + clamp(h0 - n, -HALF_PI, HALF_PI);
    h1 = n + clamp(h1 - n, -HALF_PI, HALF_PI);
    float sn = sin(n);
    float a0 = (cosN + 2. * h0 * sn - cos(2. * h0 - n)) * .25;
    float a1 = (cosN + 2. * h1 * sn - cos(2. * h1 - n)) * .25;
    vis += projLen * (a0 + a1);
  }
  vis = clamp(vis * .5, 0., 1.);
  o = vec4(vis, -P.z, 0., 1.);
}
