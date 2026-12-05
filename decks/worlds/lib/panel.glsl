// Solar array cells (a pbr hook): dark blue cells in a silver grid.
uniform float uCells;
void surface(inout Surface s) {
  vec2 c = fract(vUv * vec2(uCells, uCells * 2.));
  vec2 d = min(c, 1. - c);
  float grid = 1. - smoothstep(.02, .05, min(d.x, d.y));
  s.albedo = mix(vec3(.012, .02, .06), vec3(.55, .56, .6), grid);
  s.metalness = mix(.25, 1., grid);
  s.roughness = mix(.22, .4, grid);
}
