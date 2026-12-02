// Vertex shader of engine materials (engine/world/materials.ts): plain meshes,
// three's InstancedMesh (INSTANCED) and InstanceSet levels (INSTANCE_SET, set
// by world.instances). A custom vertex hook (mat.custom) runs first, on the
// object-space position, normal and uv:
//
//   void vertex(inout vec3 position, inout vec3 normal, inout vec2 uv) { position.y += sin(uTime + position.x) * .1; }
precision highp float;
precision highp int;

#ifdef INSTANCE_SET
#include "instance"
#endif
#ifdef INSTANCE_IMPOSTOR
// The 'impostor' level (engine/world/impostor.ts): the quad turns to the eye
// in object space; each corner gets its uv in the four nearest baked views.
#include "impostor"
uniform float uImpostorViews;
uniform float uImpostorRadius;
out vec2 vImpUv[4]; // where the ray meets each view, in view units (0..1: inside its frame)
flat out vec4 vImpCell01, vImpCell23; // the four views' cells in the grid
flat out vec4 vImpW;
flat out vec3 vImpX, vImpY, vImpZ; // object -> render-space rotation (normals)

vec3 impostorRotate(vec4 q, vec3 v) {
  return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}
#endif

in vec3 position;
in vec3 normal;
in vec2 uv;
#ifdef INSTANCED
in mat4 instanceMatrix;
#endif
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;

out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
flat out uint vRef;

#ifdef PBR_VERTEX_HOOK
void vertex(inout vec3 position, inout vec3 normal, inout vec2 uv);
#endif

void main() {
  vec3 p = position;
  vec3 n = normal;
  vec2 t = uv;
#ifdef PBR_VERTEX_HOOK
  vertex(p, n, t);
#endif
  vUv = t;
  vRef = 0u;
#ifdef INSTANCE_SET
  Instance it = instance();
  vRef = it.ref;
#ifdef INSTANCE_IMPOSTOR
  {
    // object -> render space rotation: set root and group, then the instance (no scale)
    mat3 m3 = mat3(uInstanceModel);
#ifdef INSTANCE_GROUPS
    m3 = m3 * mat3(uInstanceGroups[it.group]);
#endif
    vec3 ax = normalize(m3 * impostorRotate(it.quat, vec3(1., 0., 0.)));
    vec3 ay = normalize(m3 * impostorRotate(it.quat, vec3(0., 1., 0.)));
    vec3 az = normalize(m3 * impostorRotate(it.quat, vec3(0., 0., 1.)));
    mat3 rot = mat3(ax, ay, az);
    vImpX = ax;
    vImpY = ay;
    vImpZ = az;
    // towards the eye, in object space (orthographic views, e.g. a shadow map: the view axis)
    vec3 c = (uInstanceModel * vec4(instanceGrouped(it, it.pos), 1.)).xyz;
    vec3 toEye = uInstanceOrtho > .5 ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : uInstanceEye - c;
    vec3 dO = normalize(transpose(rot) * toEye);
    vec3 rb, ub;
    impostorBasis(dO, rb, ub);
    float R = uImpostorRadius;
    vec3 q = (p.x * rb + p.y * ub) * 2. * R;
    // the four views around dO on the octahedral grid, bilinear weights
    float N = uImpostorViews;
    vec2 g = (octEncode(dO) * .5 + .5) * N - .5;
    vec2 i0 = floor(g);
    vec2 f = g - i0;
    vImpW = vec4((1. - f.x) * (1. - f.y), f.x * (1. - f.y), (1. - f.x) * f.y, f.x * f.y);
    vec2 cells[4];
    for (int k = 0; k < 4; k++) {
      vec2 cell = i0 + vec2(k & 1, k >> 1);
      // past the edge of the octahedral square the grid continues mirrored about
      // the edge's midpoint (the edge is one line of directions, folded)
      if (cell.x < 0. || cell.x > N - 1.) {
        cell.x = clamp(cell.x, 0., N - 1.);
        cell.y = N - 1. - cell.y;
      }
      if (cell.y < 0. || cell.y > N - 1.) {
        cell.y = clamp(cell.y, 0., N - 1.);
        cell.x = N - 1. - cell.x;
      }
      cells[k] = cell;
      vec3 dk = octDecode((cell + .5) / N * 2. - 1.);
      vec3 rk, uk;
      impostorBasis(dk, rk, uk);
      // where the ray along dO through this corner meets view k's plane
      vec3 qk = q - dO * dot(q, dk) / max(dot(dO, dk), .2);
      vImpUv[k] = vec2(dot(qk, rk), dot(qk, uk)) / (2. * R) + .5;
    }
    vImpCell01 = vec4(cells[0], cells[1]);
    vImpCell23 = vec4(cells[2], cells[3]);
    p = q;
    n = dO;
  }
#endif
  p = instanceApply(it, p);
  n = instanceNormal(it, n);
#endif
  mat4 m = modelMatrix;
#ifdef INSTANCED
  m = m * instanceMatrix;
#endif
  vec4 w = m * vec4(p, 1.);
  vWorld = w.xyz;
  // uniform scale assumed for meshes and InstancedMesh (an InstanceSet's own scale is handled by instanceNormal)
  vNormal = mat3(m) * n;
  vec4 v = viewMatrix * w;
  gl_Position = projectionMatrix * v;
#if defined(INSTANCE_SET) && defined(INSTANCE_POINTS)
  gl_PointSize = instancePointSize(it, -v.z);
#endif
}
