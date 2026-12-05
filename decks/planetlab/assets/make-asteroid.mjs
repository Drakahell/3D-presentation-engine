// Writes asteroid.glb: a lumpy rock (subdivided icosahedron, displaced by
// layered value noise and a few crater dents), one PBR material. A test model
// for engine/fx/gltf.ts; the glTF is written by hand (positions, normals,
// indices in one buffer). Run: node decks/planetlab/assets/make-asteroid.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), 'asteroid.glb');

// icosahedron
const t = (1 + Math.sqrt(5)) / 2;
let verts = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map((v) => norm(v));
let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
function norm(v) { const l = Math.hypot(...v); return v.map((x) => x / l); }
for (let level = 0; level < 4; level++) {
  const cache = new Map();
  const mid = (a, b) => {
    const k = a < b ? `${a},${b}` : `${b},${a}`;
    if (!cache.has(k)) { verts.push(norm(verts[a].map((x, i) => (x + verts[b][i]) / 2))); cache.set(k, verts.length - 1); }
    return cache.get(k);
  };
  faces = faces.flatMap(([a, b, c]) => { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]; });
}
// displacement
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
const smooth = (f) => f * f * (3 - 2 * f);
function vnoise(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = smooth(x - ix), fy = smooth(y - iy), fz = smooth(z - iz);
  const l = (a, b, f) => a + (b - a) * f;
  const h = (dx, dy, dz) => hash(ix + dx, iy + dy, iz + dz);
  return l(l(l(h(0, 0, 0), h(1, 0, 0), fx), l(h(0, 1, 0), h(1, 1, 0), fx), fy), l(l(h(0, 0, 1), h(1, 0, 1), fx), l(h(0, 1, 1), h(1, 1, 1), fx), fy), fz);
}
const craters = Array.from({ length: 14 }, () => ({ c: norm([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]), r: 0.12 + rnd() * 0.3 }));
verts = verts.map((v) => {
  let d = 0, a = 0.5, f = 1.6;
  for (let i = 0; i < 6; i++) { d += a * (vnoise(v[0] * f + 3, v[1] * f + 7, v[2] * f + 1) - 0.5); a *= 0.5; f *= 2.1; }
  for (const k of craters) {
    const dist = Math.hypot(v[0] - k.c[0], v[1] - k.c[1], v[2] - k.c[2]) / k.r;
    if (dist < 1.3) d += dist < 1 ? (dist * dist - 1) * 0.12 * k.r : Math.exp(-(((dist - 1) * 6) ** 2)) * 0.04 * k.r;
  }
  const s = 1 + d * 0.55;
  return [v[0] * s * 1.25, v[1] * s * 0.85, v[2] * s];
});
// normals
const n = verts.map(() => [0, 0, 0]);
for (const [a, b, c] of faces) {
  const u = verts[b].map((x, i) => x - verts[a][i]), w = verts[c].map((x, i) => x - verts[a][i]);
  const cr = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  for (const i of [a, b, c]) for (let k = 0; k < 3; k++) n[i][k] += cr[k];
}
const normals = n.map(norm);
// buffer: positions, normals, indices
const P = new Float32Array(verts.flat()), N = new Float32Array(normals.flat()), I = new Uint32Array(faces.flat());
const bin = Buffer.concat([Buffer.from(P.buffer), Buffer.from(N.buffer), Buffer.from(I.buffer)]);
const min = [0, 1, 2].map((k) => Math.min(...verts.map((v) => v[k]))), max = [0, 1, 2].map((k) => Math.max(...verts.map((v) => v[k])));
const gltf = {
  asset: { version: '2.0', generator: 'make-asteroid.mjs' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: 'asteroid' }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
  materials: [{ name: 'rock', pbrMetallicRoughness: { baseColorFactor: [0.34, 0.3, 0.27, 1], metallicFactor: 0, roughnessFactor: 0.92 } }],
  buffers: [{ byteLength: bin.length }],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: P.byteLength, target: 34962 },
    { buffer: 0, byteOffset: P.byteLength, byteLength: N.byteLength, target: 34962 },
    { buffer: 0, byteOffset: P.byteLength + N.byteLength, byteLength: I.byteLength, target: 34963 },
  ],
  accessors: [
    { bufferView: 0, componentType: 5126, count: verts.length, type: 'VEC3', min, max },
    { bufferView: 1, componentType: 5126, count: verts.length, type: 'VEC3' },
    { bufferView: 2, componentType: 5125, count: I.length, type: 'SCALAR' },
  ],
};
const pad = (b, c) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, c)]);
const json = pad(Buffer.from(JSON.stringify(gltf)), 0x20), body = pad(bin, 0);
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + json.length + 8 + body.length, 8);
const chunk = (b, type) => { const h = Buffer.alloc(8); h.writeUInt32LE(b.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, b]); };
writeFileSync(out, Buffer.concat([header, chunk(json, 0x4e4f534a), chunk(body, 0x004e4942)]));
console.log(`${out}: ${verts.length} vertices, ${faces.length} triangles`);
