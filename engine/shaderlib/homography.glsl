// Projective mapping helpers (see engine/fx/geom.ts: squareToQuad / quadToSquare).

// Apply a 3x3 projective map. Returns vec2(-1) when the point maps behind the projection.
vec2 hgMap(mat3 H, vec2 p) {
  vec3 q = H * vec3(p, 1.);
  return q.z > 1e-6 ? q.xy / q.z : vec2(-1.);
}

// Coverage of the unit square at st with an analytic, pixel-wide antialiased edge.
float hgCover(vec2 st) {
  vec2 w = max(fwidth(st), vec2(1e-6));
  vec2 e = min(st, 1. - st) / w + .5;
  vec2 a = clamp(e, 0., 1.);
  return a.x * a.y;
}
