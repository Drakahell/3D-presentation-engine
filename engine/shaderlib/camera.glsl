// Camera helpers for passes made with world.pass(): rebuild view rays and
// world positions from screen uv and the world's depth texture.

uniform sampler2D tScene;   // the world's linear HDR colour
uniform sampler2D tDepth;   // its depth, 0..1
uniform mat4 uInvViewProj;
uniform vec3 uCamPos;
uniform float uNear, uFar;

// World position of the point at screen uv and depth d (0..1).
vec3 worldAt(vec2 uv, float d) {
  vec4 p = uInvViewProj * vec4(vec3(uv, d) * 2. - 1., 1.);
  return p.xyz / p.w;
}

// Normalised view ray through screen uv.
vec3 viewRay(vec2 uv) {
  return normalize(worldAt(uv, 1.) - uCamPos);
}

// Distance from the camera to the nearest surface at uv (far plane when empty).
float sceneDist(vec2 uv) {
  return length(worldAt(uv, texture(tDepth, uv).r) - uCamPos);
}

// Ray / sphere: entry and exit distances along the ray (x > y: missed).
vec2 sphereHits(vec3 ro, vec3 rd, vec3 c, float r) {
  vec3 oc = ro - c;
  float b = dot(oc, rd);
  float h = b * b - dot(oc, oc) + r * r;
  if (h < 0.) return vec2(1e9, -1e9);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}
