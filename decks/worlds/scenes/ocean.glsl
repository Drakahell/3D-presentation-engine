// The ocean of TRAPPIST-1e (pbr hooks). Vertex: a sum of Gerstner waves
// (crests sharpen, troughs widen) moving the flat grid in the xz plane, with
// their analytic normal; they calm with distance from the camera, where the
// grid is coarse. Fragment: wind ripples (moving noise, its gradient tilts the
// normal), fading with distance so the far sea becomes a smooth, rougher
// mirror; the colour of deep water; a little light through backlit crests.
uniform vec2 uEye;        // camera xz (the waves calm away from it)
uniform float uTime;

const int NW = 6;
const vec4 W[NW] = vec4[NW](
  // direction xz (normalised in code), wavelength (m), amplitude (m)
  vec4(1., .3, 31., .34),
  vec4(.62, 1., 17.5, .2),
  vec4(-.45, 1., 9.4, .11),
  vec4(1., -.7, 5.6, .055),
  vec4(.2, -1., 3.3, .03),
  vec4(-1., .25, 2.1, .018)
);

out float vCrest;

void vertex(inout vec3 position, inout vec3 normal, inout vec2 uv) {
  vec2 xz = position.xz;
  float far = exp(-length(xz - uEye) / 420.);
  vec3 p = vec3(xz.x, 0., xz.y);
  vec3 n = vec3(0., 1., 0.);
  float crest = 0.;
  for (int i = 0; i < NW; i++) {
    vec2 d = normalize(W[i].xy);
    float k = 6.28318 / W[i].z;
    float c = sqrt(7.6 / k);              // a little less gravity than Earth's
    float a = W[i].w * far;
    float q = .55 / (k * W[i].w * float(NW));
    float f = k * dot(d, xz) - c * k * uTime;
    float cf = cos(f), sf = sin(f);
    p.x += q * a * d.x * cf;
    p.z += q * a * d.y * cf;
    p.y += a * sf;
    n.x -= d.x * k * a * cf;
    n.z -= d.y * k * a * cf;
    n.y -= q * k * a * sf;
    crest += a * sf;
  }
  position = p;
  normal = normalize(n);
  vCrest = crest;
}
