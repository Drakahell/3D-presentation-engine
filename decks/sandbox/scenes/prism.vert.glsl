precision highp float;

in vec3 position;
in vec3 center; // centre of the face this vertex belongs to

uniform mat4 modelViewMatrix, projectionMatrix;
uniform float uScale, uExplode;

out vec3 vView;
out float vFace;

void main() {
  vec3 dir = normalize(center);
  vec3 p = (position - center) * (1. - .3 * uExplode) + center + dir * uExplode * .55;
  vec4 mv = modelViewMatrix * vec4(p * uScale, 1.);
  vView = mv.xyz;
  vFace = fract(sin(dot(center, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  gl_Position = projectionMatrix * mv;
}
