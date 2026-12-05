// A camera-facing quad just behind the star, scaled so that 1 unit of vQ is
// the star's silhouette radius as seen from the camera: the glow starts exactly
// at the limb, the disc hides the part behind it (depth test), and planets in
// front of the star hide the glow too.
precision highp float;
in vec3 position;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform float uSize;
uniform float uRadius;
out vec2 vQ;
void main() {
  vec3 c = (viewMatrix * modelMatrix * vec4(0., 0., 0., 1.)).xyz;
  float d = max(length(c), uRadius * 1.001);
  float a = asin(clamp(uRadius / d, 0., .999));
  float D = d + uRadius * 1.02;
  float rs = D * tan(a);
  vQ = position.xy * uSize;
  vec3 vp = c * (D / d) + vec3(position.xy * uSize * rs, 0.);
  gl_Position = projectionMatrix * vec4(vp, 1.);
}
