// Deterministic placement generators: (params incl. seed) -> instance buffers.
// Pure functions of their parameters, run in a worker by generate() (or on the
// main thread with generateNow()); the same parameters give the same floats.
//
//   scatter   uniform in a box, sphere or disc
//   clusters  gaussian clumps around random centres (asteroid fields, crowds)
//   ring      a belt or spiral around the Y axis
//   noise     density from 3D fractal noise (nebula-like fields), rejection sampled
//   poisson   blue-noise (Poisson disk) in a box: no two closer than `spacing`
//
// Every generator shares the instance options: `scale` (size range and skew),
// `stretch` (non-uniform scale) and `spin` (random rotation, default on).
import { rng } from '../core/math';
import type { InstanceBuffers } from './instances';

type V3 = readonly [number, number, number];

export interface InstanceLook {
  seed?: number;
  /** Size range [min, max] and skew (> 1: mostly small). Default [1, 1, 1]. */
  scale?: readonly [number, number, number?];
  /** Non-uniform scale: each axis multiplied by 1 - stretch * random (0..1, default 0). */
  stretch?: number;
  /** Random orientation (default true). */
  spin?: boolean;
  /** Number of groups: instances get group = i % groups (default: no group buffer). */
  groups?: number;
}

export interface ScatterParams extends InstanceLook {
  count: number;
  shape?: 'box' | 'sphere' | 'disc';
  /** Half extents (box), radii (sphere: x; disc: x radius, y half height). */
  size: V3;
  center?: V3;
}

export interface ClusterParams extends InstanceLook {
  count: number;
  clusters: number;
  /** Half extents of the box holding cluster centres. */
  size: V3;
  /** Standard deviation of a clump (world units); y is multiplied by `flat` (default 1). */
  spread: number;
  flat?: number;
  center?: V3;
}

export interface RingParams extends InstanceLook {
  count: number;
  radius: number;
  /** Radial width (gaussian sigma) and vertical thickness. */
  width: number;
  height: number;
  /** Spiral arms (0 = a plain ring) and their twist (radians per unit radius). */
  arms?: number;
  twist?: number;
  /** Tilt about X, radians. */
  tilt?: number;
  center?: V3;
}

export interface NoiseParams extends InstanceLook {
  count: number;
  size: V3;
  /** Noise frequency (per world unit) and threshold 0..1: density = smooth(noise - threshold). */
  frequency: number;
  threshold?: number;
  octaves?: number;
  center?: V3;
}

export interface PoissonParams extends InstanceLook {
  /** Upper bound on instances. */
  count: number;
  size: V3;
  spacing: number;
  center?: V3;
}

export interface Generators {
  scatter: ScatterParams;
  clusters: ClusterParams;
  ring: RingParams;
  noise: NoiseParams;
  poisson: PoissonParams;
}
export type GeneratorName = keyof Generators;

// ---------- shared ----------

class Out {
  readonly pos: Float32Array;
  readonly quat: Float32Array;
  readonly scale: Float32Array;
  readonly group: Uint8Array | null;
  n = 0;
  constructor(
    readonly cap: number,
    private readonly look: InstanceLook,
    private readonly r: () => number,
  ) {
    this.pos = new Float32Array(cap * 3);
    this.quat = new Float32Array(cap * 4);
    this.scale = new Float32Array(cap * 3);
    this.group = look.groups ? new Uint8Array(cap) : null;
  }
  push(x: number, y: number, z: number): void {
    const i = this.n++;
    const r = this.r;
    this.pos.set([x, y, z], i * 3);
    if (this.look.spin !== false) {
      // uniform random rotation (Shoemake)
      const u1 = r(), u2 = r() * Math.PI * 2, u3 = r() * Math.PI * 2;
      const a = Math.sqrt(1 - u1), b = Math.sqrt(u1);
      this.quat.set([a * Math.sin(u2), a * Math.cos(u2), b * Math.sin(u3), b * Math.cos(u3)], i * 4);
    } else this.quat[i * 4 + 3] = 1;
    const [lo, hi, skew] = this.look.scale ?? [1, 1, 1];
    const s = lo + (hi - lo) * r() ** (skew ?? 1);
    const st = this.look.stretch ?? 0;
    this.scale.set([s * (1 - st * r()), s * (1 - st * r()), s * (1 - st * r())], i * 3);
    if (this.group) this.group[i] = i % this.look.groups!;
  }
  done(): InstanceBuffers {
    const n = this.n;
    const b: InstanceBuffers = { count: n, pos: this.pos.slice(0, n * 3), quat: this.quat.slice(0, n * 4), scale: this.scale.slice(0, n * 3) };
    if (this.group) b.group = this.group.slice(0, n);
    return b;
  }
}

const gauss = (r: () => number) => {
  // Box-Muller (one value)
  const u = Math.max(1e-12, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(Math.PI * 2 * r());
};

const at = (c: V3 | undefined, i: number) => c?.[i] ?? 0;

// ---------- generators ----------

function scatter(p: ScatterParams): InstanceBuffers {
  const r = rng(p.seed ?? 1);
  const out = new Out(p.count, p, r);
  const [sx, sy, sz] = p.size;
  for (let i = 0; i < p.count; i++) {
    let x: number, y: number, z: number;
    if (p.shape === 'sphere') {
      const u = r() * 2 - 1, a = r() * Math.PI * 2, d = sx * Math.cbrt(r());
      const s = Math.sqrt(1 - u * u);
      [x, y, z] = [Math.cos(a) * s * d, u * d, Math.sin(a) * s * d];
    } else if (p.shape === 'disc') {
      const a = r() * Math.PI * 2, d = sx * Math.sqrt(r());
      [x, y, z] = [Math.cos(a) * d, (r() * 2 - 1) * sy, Math.sin(a) * d];
    } else [x, y, z] = [(r() * 2 - 1) * sx, (r() * 2 - 1) * sy, (r() * 2 - 1) * sz];
    out.push(x + at(p.center, 0), y + at(p.center, 1), z + at(p.center, 2));
  }
  return out.done();
}

function clusters(p: ClusterParams): InstanceBuffers {
  const r = rng(p.seed ?? 1);
  const cs: number[] = [];
  for (let c = 0; c < p.clusters; c++) cs.push((r() * 2 - 1) * p.size[0], (r() * 2 - 1) * p.size[1], (r() * 2 - 1) * p.size[2]);
  const out = new Out(p.count, p, r);
  const flat = p.flat ?? 1;
  for (let i = 0; i < p.count; i++) {
    const c = Math.floor(r() * p.clusters) * 3;
    out.push(
      cs[c]! + gauss(r) * p.spread + at(p.center, 0),
      cs[c + 1]! + gauss(r) * p.spread * flat + at(p.center, 1),
      cs[c + 2]! + gauss(r) * p.spread + at(p.center, 2),
    );
  }
  return out.done();
}

function ring(p: RingParams): InstanceBuffers {
  const r = rng(p.seed ?? 1);
  const out = new Out(p.count, p, r);
  const arms = p.arms ?? 0;
  const ct = Math.cos(p.tilt ?? 0), st = Math.sin(p.tilt ?? 0);
  for (let i = 0; i < p.count; i++) {
    const rad = Math.max(0, p.radius + gauss(r) * p.width);
    let a = r() * Math.PI * 2;
    if (arms > 0) {
      // pull the angle towards the nearest arm, twisted with radius
      const arm = Math.floor(r() * arms);
      a = (arm / arms) * Math.PI * 2 + rad * (p.twist ?? 0) + gauss(r) * 0.35;
    }
    const x = Math.cos(a) * rad;
    const y0 = gauss(r) * p.height;
    const z0 = Math.sin(a) * rad;
    out.push(x + at(p.center, 0), y0 * ct - z0 * st + at(p.center, 1), y0 * st + z0 * ct + at(p.center, 2));
  }
  return out.done();
}

// 3D value noise on an integer lattice (hash of the corner), quintic interpolation.
function hash3(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f) ^ seed;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
const fade5 = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
function valueNoise(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = fade5(x - ix), fy = fade5(y - iy), fz = fade5(z - iz);
  let v = 0;
  for (let c = 0; c < 8; c++) {
    const dx = c & 1, dy = (c >> 1) & 1, dz = (c >> 2) & 1;
    const w = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
    v += w * hash3(ix + dx, iy + dy, iz + dz, seed);
  }
  return v;
}
export function fbm(x: number, y: number, z: number, octaves: number, seed: number): number {
  let v = 0, a = 0.5, f = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    v += a * valueNoise(x * f, y * f, z * f, seed + o * 1013);
    norm += a;
    a *= 0.5;
    f *= 2.03;
  }
  return v / norm;
}

function noise(p: NoiseParams): InstanceBuffers {
  const seed = p.seed ?? 1;
  const r = rng(seed);
  const out = new Out(p.count, p, r);
  const th = p.threshold ?? 0.5;
  const oct = p.octaves ?? 4;
  // rejection sampling with a bounded number of tries
  for (let tries = 0; out.n < p.count && tries < p.count * 200; tries++) {
    const x = (r() * 2 - 1) * p.size[0], y = (r() * 2 - 1) * p.size[1], z = (r() * 2 - 1) * p.size[2];
    const n = fbm(x * p.frequency, y * p.frequency, z * p.frequency, oct, seed);
    const d = Math.min(1, Math.max(0, (n - th) / Math.max(1e-6, 1 - th)) * 3);
    if (r() < d) out.push(x + at(p.center, 0), y + at(p.center, 1), z + at(p.center, 2));
  }
  return out.done();
}

function poisson(p: PoissonParams): InstanceBuffers {
  // Bridson's algorithm in 3D (flat boxes work: y extent may be 0)
  const r = rng(p.seed ?? 1);
  const out = new Out(p.count, p, r);
  const [sx, sy, sz] = p.size;
  const d = p.spacing;
  const cell = d / Math.sqrt(3);
  const nx = Math.max(1, Math.ceil((2 * sx) / cell)), ny = Math.max(1, Math.ceil((2 * sy) / cell)), nz = Math.max(1, Math.ceil((2 * sz) / cell));
  if (nx * ny * nz > 64e6) throw new Error('poisson: spacing too small for the box');
  const grid = new Int32Array(nx * ny * nz).fill(-1);
  const pts: number[] = [];
  const active: number[] = [];
  const idx = (x: number, y: number, z: number) => {
    const gx = Math.min(nx - 1, Math.floor((x + sx) / cell));
    const gy = Math.min(ny - 1, Math.floor((y + sy) / cell));
    const gz = Math.min(nz - 1, Math.floor((z + sz) / cell));
    return [gx, gy, gz] as const;
  };
  const ok = (x: number, y: number, z: number) => {
    if (Math.abs(x) > sx || Math.abs(y) > sy || Math.abs(z) > sz) return false;
    const [gx, gy, gz] = idx(x, y, z);
    for (let k = Math.max(0, gz - 2); k <= Math.min(nz - 1, gz + 2); k++)
      for (let j = Math.max(0, gy - 2); j <= Math.min(ny - 1, gy + 2); j++)
        for (let i = Math.max(0, gx - 2); i <= Math.min(nx - 1, gx + 2); i++) {
          const q = grid[(k * ny + j) * nx + i]!;
          if (q < 0) continue;
          const ddx = pts[q * 3]! - x, ddy = pts[q * 3 + 1]! - y, ddz = pts[q * 3 + 2]! - z;
          if (ddx * ddx + ddy * ddy + ddz * ddz < d * d) return false;
        }
    return true;
  };
  const add = (x: number, y: number, z: number) => {
    const n = pts.length / 3;
    pts.push(x, y, z);
    const [gx, gy, gz] = idx(x, y, z);
    grid[(gz * ny + gy) * nx + gx] = n;
    active.push(n);
  };
  add((r() * 2 - 1) * sx, (r() * 2 - 1) * sy, (r() * 2 - 1) * sz);
  while (active.length && pts.length / 3 < p.count) {
    const ai = Math.floor(r() * active.length);
    const a = active[ai]!;
    let placed = false;
    for (let t = 0; t < 30; t++) {
      const u = r() * 2 - 1, ang = r() * Math.PI * 2, rr = d * (1 + r());
      const s = Math.sqrt(1 - u * u);
      const x = pts[a * 3]! + Math.cos(ang) * s * rr;
      const y = sy > 0 ? pts[a * 3 + 1]! + u * rr : 0;
      const z = pts[a * 3 + 2]! + Math.sin(ang) * s * rr;
      if (ok(x, y, z)) {
        add(x, y, z);
        placed = true;
        break;
      }
    }
    if (!placed) {
      active[ai] = active[active.length - 1]!;
      active.pop();
    }
  }
  for (let i = 0; i < pts.length; i += 3) out.push(pts[i]! + at(p.center, 0), pts[i + 1]! + at(p.center, 1), pts[i + 2]! + at(p.center, 2));
  return out.done();
}

export const generators: { [K in GeneratorName]: (p: Generators[K]) => InstanceBuffers } = { scatter, clusters, ring, noise, poisson };
