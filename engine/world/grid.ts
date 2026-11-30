// Sparse chunk grid for an instance set: instances are bucketed by the cell of
// their position (cubes of `size` world units, per group), each chunk keeps a
// bounding box and the range of its instances' radii. Built in O(n) with a
// counting sort; only occupied cells exist (a hash map), so empty space costs
// nothing. Culling tests chunk boxes against the camera frustum: hundreds of
// boxes per frame, far cheaper than testing instances. Within a chunk the
// instances are sorted by radius, so the LOD pass finds the runs that surely
// share a level with a binary search instead of testing each instance.

export interface ChunkGrid {
  /** Number of chunks. */
  readonly count: number;
  /** Instances of chunk c: ids[start[c] .. start[c + 1]), largest radius first. */
  readonly start: Uint32Array;
  readonly ids: Uint32Array;
  /** Radius of ids[k] (same order: descending within a chunk). */
  readonly rad: Float32Array;
  /** Bounds (set space, before the group transform) as centre and half extents: xyz per chunk. */
  readonly ctr: Float32Array;
  readonly ext: Float32Array;
  /** Smallest and largest instance radius in the chunk. */
  readonly rmin: Float32Array;
  readonly rmax: Float32Array;
  /** Group of the chunk's instances. */
  readonly group: Uint8Array;
}

/**
 * Instances by decreasing radius (ties: by index). The bits of a non-negative
 * float32 sort like its value, so (inverted bits, index) packed into one exact
 * float64 sorts natively, without a comparator (~10x faster); past 2²¹
 * instances the index does not fit and a comparator sort is used.
 */
function byRadius(n: number, rad: Float32Array): Uint32Array {
  const order = new Uint32Array(n);
  if (n > 2 ** 21) {
    for (let i = 0; i < n; i++) order[i] = i;
    return order.sort((a, b) => rad[b]! - rad[a]! || a - b);
  }
  const bits = new Uint32Array(rad.buffer, rad.byteOffset, rad.length);
  const keys = new Float64Array(n);
  for (let i = 0; i < n; i++) keys[i] = (0x7fffffff - (bits[i]! & 0x7fffffff)) * 2 ** 21 + i;
  keys.sort();
  for (let k = 0; k < n; k++) order[k] = keys[k]! % 2 ** 21;
  return order;
}

const OFF = 32768; // cell coordinates are stored offset into 16 bits each
const MAX_CELL = 32767;

/**
 * Bucket instances 0..n-1. Instance i has its position at data[i * stride + 0..2]
 * and its group at data[i * stride + 3]; `rad[i]` is its radius. `margin` grows
 * every box (displacement done in the shader).
 */
export function buildGrid(n: number, data: Float32Array, stride: number, rad: Float32Array, size: number, margin: number): ChunkGrid {
  const keys = new Map<number, number>();
  const cell = new Uint32Array(n);
  const inv = 1 / size;
  const counts: number[] = [];
  const groups: number[] = [];
  let warned = false;
  for (let i = 0; i < n; i++) {
    const o = i * stride;
    let cx = Math.floor(data[o]! * inv);
    let cy = Math.floor(data[o + 1]! * inv);
    let cz = Math.floor(data[o + 2]! * inv);
    if (Math.abs(cx) > MAX_CELL || Math.abs(cy) > MAX_CELL || Math.abs(cz) > MAX_CELL || cx !== cx || cy !== cy || cz !== cz) {
      if (!warned) {
        warned = true;
        console.warn(`[world] instance ${i} lies outside the chunk grid (±${MAX_CELL} chunks of ${size}); clamped. Use a larger chunk or the set's origin`);
      }
      cx = Math.max(-MAX_CELL, Math.min(MAX_CELL, cx || 0));
      cy = Math.max(-MAX_CELL, Math.min(MAX_CELL, cy || 0));
      cz = Math.max(-MAX_CELL, Math.min(MAX_CELL, cz || 0));
    }
    const g = data[o + 3]! | 0;
    // 53-bit key: group (5 bits) | x | y | z (16 bits each)
    const key = g * 2 ** 48 + (cx + OFF) * 2 ** 32 + (cy + OFF) * 65536 + (cz + OFF);
    let c = keys.get(key);
    if (c === undefined) {
      c = counts.length;
      keys.set(key, c);
      counts.push(0);
      groups.push(g);
    }
    counts[c]!++;
    cell[i] = c;
  }

  const count = counts.length;
  const start = new Uint32Array(count + 1);
  for (let c = 0; c < count; c++) start[c + 1] = start[c]! + counts[c]!;
  const fill = start.slice(0, count);
  const ids = new Uint32Array(n);
  // visit instances by decreasing radius: the counting sort is stable, so
  // every chunk ends up sorted that way
  const order = byRadius(n, rad);
  for (let k = 0; k < n; k++) {
    const i = order[k]!;
    ids[fill[cell[i]!]!++] = i;
  }
  const srad = new Float32Array(n);
  for (let k = 0; k < n; k++) srad[k] = rad[ids[k]!]!;

  const min = new Float32Array(count * 3).fill(Infinity);
  const max = new Float32Array(count * 3).fill(-Infinity);
  const rmin = new Float32Array(count).fill(Infinity);
  const rmax = new Float32Array(count);
  for (let i = 0; i < n; i++) {
    const c = cell[i]!;
    const o = i * stride;
    const r = rad[i]! + margin;
    for (let a = 0; a < 3; a++) {
      const p = data[o + a]!;
      if (p - r < min[c * 3 + a]!) min[c * 3 + a] = p - r;
      if (p + r > max[c * 3 + a]!) max[c * 3 + a] = p + r;
    }
    if (rad[i]! < rmin[c]!) rmin[c] = rad[i]!;
    if (rad[i]! > rmax[c]!) rmax[c] = rad[i]!;
  }
  const ctr = new Float32Array(count * 3);
  const ext = new Float32Array(count * 3);
  for (let k = 0; k < count * 3; k++) {
    ctr[k] = (min[k]! + max[k]!) / 2;
    ext[k] = (max[k]! - min[k]!) / 2;
  }
  return { count, start, ids, rad: srad, ctr, ext, rmin, rmax, group: Uint8Array.from(groups) };
}
