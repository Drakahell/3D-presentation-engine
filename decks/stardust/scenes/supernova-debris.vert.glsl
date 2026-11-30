// Supernova debris: grains of every layer thrown outwards, fast ones first,
// in ragged plumes; colour by the layer they come from, cooling as they fly.
precision highp float;
#include "noise"
#include "../lib/heat.glsl"

in vec3 position; // unused
in vec4 seed;

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uBlast;  // 0..1
uniform float uTime;
uniform float uPx;
uniform vec3 uLayerCol[6];

out vec3 vCol;

void main() {
  vec3 dir = normalize(vec3(seed.x - .5, seed.y - .5, seed.z - .5) + 1e-3);
  // plumes: some directions throw matter further (Rayleigh–Taylor fingers)
  float plume = vnoise(dir * 4.) * .6 + vnoise(dir * 11.) * .4;
  int layer = int(seed.w * 6.);
  float fil = pow(plume, 3.);
  float speed = (.35 + 1.3 * fil) * (1.2 - float(layer) * .1);
  float r = .25 + uBlast * 2.4 * speed;
  vec3 p = dir * r;
  float hot = exp(-uBlast * 6.);
  vec3 col = mix(uLayerCol[layer] * 1.6, heat(.9) * 3., hot);
  col *= (1. - smoothstep(.6, 1., uBlast) * .5) * step(.001, uBlast) * (.15 + 1.6 * fil);
  vec4 mv = viewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  float px = .02 * uPx / max(-mv.z, .1);
  gl_PointSize = clamp(px, 1., 6.);
  vCol = col * min(1., px) * .35;
}
