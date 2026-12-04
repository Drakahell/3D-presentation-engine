// Fold: the frame as an accordion of `uStrips` vertical strips hinged at the
// folding edge. The strips zigzag in depth as they fold (angle uFold), the
// pleated stack swings away about the hinge like a door (angle uSwing) and
// shows the paper's back. Logical units; perspective about the view centre.
precision highp float;

in vec2 position; // x = edge index 0..strips, y = 0 top / 1 bottom

uniform vec4 uView;    // x0, y0, w, h
uniform float uStrips;
uniform float uFold;   // radians, 0 = flat
uniform float uSwing;  // radians about the hinge
uniform float uFlip;   // 1: hinge on the right

out vec2 vUv;
out vec3 vW;

const float D = 2400.;

void main() {
  float W = uView.z / uStrips;
  float j = position.x;
  float dx = j * W * cos(uFold);
  float z = mod(j, 2.) > .5 ? W * sin(uFold) : 0.;
  // swing the pleats away from the viewer about the hinge
  float c = cos(uSwing), s = sin(uSwing);
  float x2 = dx * c + z * s;
  float z2 = -dx * s + z * c;
  float y = uView.y + position.y * uView.w;
  float x = uView.x + x2;
  // the hinge on the right: mirror the whole construction
  float u = j / uStrips;
  if (uFlip > .5) { x = uView.x + uView.z - x2; u = 1. - u; }
  vec3 w = vec3(x, -y, z2);
  vW = w;
  vec2 mid = vec2(uView.x + uView.z * .5, -(uView.y + uView.w * .5));
  float persp = D / max(D - w.z, 1.);
  vec2 sp = mid + (w.xy - mid) * persp;
  vec2 ndc = vec2((sp.x - uView.x) / uView.z * 2. - 1., (-sp.y - uView.y) / uView.w * -2. + 1.);
  gl_Position = vec4(ndc, clamp((D - w.z) / (2. * D), 0., 1.) * 2. - 1., 1.);
  vUv = vec2(u, 1. - position.y);
}
