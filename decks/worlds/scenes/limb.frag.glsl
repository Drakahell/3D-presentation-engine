// The atmosphere of a planet seen against its star: a thin ring of starlight
// scattered and filtered on its way through the limb (additive, linear HDR).
// uR: the planet's radius as a share of the quad's half-width; uH: the
// atmosphere's scale height in the same units. Brighter where the star is
// behind (uBias: the side towards the star's centre, in quad space).
precision highp float;
in vec2 vQ;
out vec4 o;
uniform float uR, uH, uGain;
uniform vec2 uBias;
uniform vec3 uColor, uDeep;
uniform float uTime;
void main() {
  float r = length(vQ);
  float h = (r - uR) / uH;              // heights above the surface, in scale heights
  if (h < -.3 || h > 9.) discard;
  float body = smoothstep(-.3, .05, h);  // the solid planet hides what is under it
  float dens = exp(-max(h, 0.));        // the air thins with height
  // thin bright shell + a soft halo; deeper air reddens what passes
  float shell = dens * body;
  float halo = exp(-max(h, 0.) * .45) * .25 * body;
  vec2 d = vQ / max(r, 1e-4);
  float side = .55 + .45 * dot(d, normalize(uBias + 1e-4));
  float a = atan(vQ.y, vQ.x);
  float flick = .92 + .08 * sin(a * 23. + uTime * .4) * sin(a * 7. - uTime * .23);
  vec3 c = mix(uColor, uDeep, clamp(dens * 1.2, 0., 1.)) * (shell + halo) * side * flick * uGain;
  o = vec4(c, 1.);
}
