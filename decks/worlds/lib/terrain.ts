// A coast as a heightfield: a few rocky masses (a headland, sea stacks, far
// islands and a ridge on the horizon) shaped by ridged noise, sunk below the
// water elsewhere. Built once on the CPU; the grid is finer near the camera
// (the origin) and coarser far away.
import { BufferAttribute, BufferGeometry } from 'three';

function hash(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy);
  const b = hash(ix + 1, iy);
  const c = hash(ix, iy + 1);
  const d = hash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm(x: number, y: number, oct = 5): number {
  let s = 0;
  let a = 0.5;
  for (let i = 0; i < oct; i++) {
    s += a * vnoise(x, y);
    x = x * 2.03 + 17.1;
    y = y * 2.03 - 9.3;
    a *= 0.5;
  }
  return s;
}
function ridged(x: number, y: number, oct = 5): number {
  let s = 0;
  let a = 0.5;
  for (let i = 0; i < oct; i++) {
    const n = 1 - Math.abs(vnoise(x, y) * 2 - 1);
    s += a * n * n;
    x = x * 2.1 + 5.3;
    y = y * 2.1 + 1.7;
    a *= 0.5;
  }
  return s;
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export interface Mass {
  x: number;
  z: number;
  /** Radii along x and z. */
  rx: number;
  rz: number;
  h: number;
}

export function height(x: number, z: number, masses: readonly Mass[]): number {
  let h = -6;
  for (const m of masses) {
    const dx = (x - m.x) / m.rx;
    const dz = (z - m.z) / m.rz;
    // a ragged outline: the distance is bent by noise
    const d = Math.sqrt(dx * dx + dz * dz) * (0.8 + 0.4 * fbm(x * 0.03 + m.x, z * 0.03 + m.z, 3));
    const body = smooth(1, 0.25, d);
    if (body <= 0) continue;
    const top = m.h * body * (0.55 + 0.6 * ridged(x * 0.035 + m.z, z * 0.035 - m.x, 5));
    h = Math.max(h, top - 2.5 + 2 * body);
  }
  // shelf and small boulders round the shores
  h += (fbm(x * 0.18, z * 0.18, 4) - 0.5) * 1.4;
  return h;
}

/** A grid from x0..x1, z0..z1 whose rows and columns crowd towards (0, 0) by `bias` (1: even). */
export function terrain(masses: readonly Mass[], o: { x0: number; x1: number; z0: number; z1: number; nx: number; nz: number; bias?: number }): BufferGeometry {
  const bias = o.bias ?? 1;
  const warp = (t: number) => Math.sign(t) * Math.pow(Math.abs(t), bias);
  const xs: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i <= o.nx; i++) {
    const t = (i / o.nx) * 2 - 1;
    const half = t < 0 ? -o.x0 : o.x1;
    xs.push(warp(t) * half);
  }
  for (let j = 0; j <= o.nz; j++) {
    const t = (j / o.nz) * 2 - 1;
    const half = t < 0 ? -o.z0 : o.z1;
    zs.push(warp(t) * half);
  }
  const pos = new Float32Array(xs.length * zs.length * 3);
  const uv = new Float32Array(xs.length * zs.length * 2);
  let k = 0;
  for (let j = 0; j < zs.length; j++) {
    for (let i = 0; i < xs.length; i++) {
      const x = xs[i]!;
      const z = zs[j]!;
      pos[k * 3] = x;
      pos[k * 3 + 1] = height(x, z, masses);
      pos[k * 3 + 2] = z;
      uv[k * 2] = x / 10;
      uv[k * 2 + 1] = z / 10;
      k++;
    }
  }
  const idx: number[] = [];
  const W = xs.length;
  for (let j = 0; j < zs.length - 1; j++) {
    for (let i = 0; i < W - 1; i++) {
      const a = j * W + i;
      idx.push(a, a + W, a + 1, a + 1, a + W, a + W + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A disc of rings for the sea, dense at the centre (r0) and stretching out to `far`. */
export function seaGrid(r0: number, far: number, rings: number, segments: number): BufferGeometry {
  const growth = Math.pow(far / r0, 1 / rings);
  const pos: number[] = [0, 0, 0];
  for (let r = 1; r <= rings; r++) {
    const rad = r0 * Math.pow(growth, r) - r0 * 0.99;
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      pos.push(Math.cos(a) * rad, 0, Math.sin(a) * rad);
    }
  }
  const idx: number[] = [];
  for (let s = 0; s < segments; s++) idx.push(0, 1 + ((s + 1) % segments), 1 + s);
  for (let r = 1; r < rings; r++) {
    const a = 1 + (r - 1) * segments;
    const b = 1 + r * segments;
    for (let s = 0; s < segments; s++) {
      const s1 = (s + 1) % segments;
      idx.push(a + s, a + s1, b + s, a + s1, b + s1, b + s);
    }
  }
  const g = new BufferGeometry();
  const p = new Float32Array(pos);
  g.setAttribute('position', new BufferAttribute(p, 3));
  const n = new Float32Array(p.length);
  for (let i = 1; i < n.length; i += 3) n[i] = 1;
  g.setAttribute('normal', new BufferAttribute(n, 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array((p.length / 3) * 2), 2));
  g.setIndex(idx);
  return g;
}
