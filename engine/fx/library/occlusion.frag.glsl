// Occlusion composite: the background switches from A to B along the line the
// foreground object's centre has crossed (so the cut happens behind it), the
// object — out of focus, smeared by its speed — goes over everything.
#include "./cine.glsl"

uniform sampler2D tA, tB, tOcc;
uniform vec2 uDir;        // camera motion on screen (aspect space, unit)
uniform float uLine;      // the object's centre along uDir (aspect space from the frame centre)
uniform float uSoft;      // half width of the switch, frame heights
uniform vec2 uOffA, uOffB;// 2D parallax slides (uv)
uniform vec2 uVel;        // object motion over the shutter (uv)
uniform float uShade;     // the object's shadow on the background
uniform int uTaps;

void main() {
  float asp = uRes.x / uRes.y;
  vec2 q = (vUv - .5) * vec2(asp, 1.);
  float along = dot(q, uDir);
  float toB = smoothstep(-uSoft, uSoft, along - uLine);
  vec3 a = toLin(texture(tA, mirrorUv(vUv + uOffA)).rgb);
  vec3 b = toLin(texture(tB, mirrorUv(vUv + uOffB)).rgb);
  vec3 bg = mix(a, b, toB);
  // the object darkens what is near it (light it blocks)
  bg *= 1. - uShade * exp(-abs(along - uLine) * 3.);
  // the object: premultiplied, smeared along its motion
  vec4 occ = vec4(0.);
  float j = hash12(gl_FragCoord.xy) - .5;
  for (int i = 0; i < 16; i++) {
    if (i >= uTaps) break;
    float f = (float(i) + .5 + j) / float(uTaps) - .5;
    occ += texture(tOcc, vUv - uVel * f);
  }
  occ /= float(uTaps);
  vec3 c = bg * (1. - occ.a) + toLin(occ.rgb);
  o = vec4(toSrgb(c), 1.);
}
