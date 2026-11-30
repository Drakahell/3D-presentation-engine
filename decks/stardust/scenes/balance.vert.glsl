// Balance flows, in the star's frame (radius 1). aKind 0: gravity — blue
// streaks falling from far out onto the surface from every direction. aKind 1:
// pressure — orange streaks rising from the core to the surface inside the
// cut-away wedge. Each streak is a few points one behind the other (aTrail).
// Pure functions of the seed and time (reproducible frames).
precision highp float;

in vec3 position; // unused
in vec4 seed;
in float aKind;
in float aTrail;  // 0 = head .. 1 = tail

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uGrav;
uniform float uPress;
uniform float uPx;
uniform float uGap;   // wedge centre angle, atan(z, x), star frame
uniform float uHalf;  // wedge half-width, radians

out vec3 vCol;

const float TAU = 6.2831853;

void main() {
  float t = uTime;
  vec3 dir;
  float r;
  vec3 col;
  float amount;
  if (aKind < .5) {
    dir = normalize(vec3(seed.x - .5, seed.y - .5, seed.z - .5) + 1e-3);
    // falling: slow far out, faster near the surface
    float life = fract(seed.w * 7.3 + t * (.2 + .08 * seed.x) - aTrail * .05);
    r = 1.03 + .95 * (1. - life * life);
    col = vec3(.35, .55, 1.) * 1.3;
    amount = uGrav * smoothstep(0., .15, life) * smoothstep(1., .9, life);
  } else {
    // a direction inside the wedge (with a margin from its faces), any latitude
    float a = uGap + (seed.x * 2. - 1.) * uHalf * .8;
    float y = seed.y * 1.8 - .9;
    dir = normalize(vec3(cos(a) * sqrt(1. - y * y), y, sin(a) * sqrt(1. - y * y)));
    float life = fract(seed.w * 5.1 + t * (.22 + .08 * seed.z) - aTrail * .05);
    r = .12 + .85 * life;
    col = vec3(1., .66, .3) * 2.2;
    amount = uPress * smoothstep(0., .1, life) * smoothstep(1., .85, life);
  }
  vec3 p = dir * r;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  float px = .022 * uPx / max(-mv.z, .1);
  gl_PointSize = clamp(px, 1., 4.);
  vCol = col * amount * (1. - aTrail) * min(1., px) * .5;
}
