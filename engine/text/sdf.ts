// Coverage bitmap -> signed distance field, by exact Euclidean distance
// transform (Felzenszwalb & Huttenlocher, separable 1D lower envelopes).
//
// Partially covered pixels seed a sub-pixel distance from their coverage, so
// the antialiased edge Canvas2D draws is kept instead of being re-quantised.
//
// Output encoding: 0.5 = edge, 1 = `spread` texels inside, 0 = `spread` outside.

const INF = 1e20;

export class SdfBuilder {
  private outer = new Float64Array(0);
  private inner = new Float64Array(0);
  private f = new Float64Array(0);
  private z = new Float64Array(0);
  private v = new Uint16Array(0);

  /**
   * `rgba` is ImageData of size w*h (only alpha is read). Writes w*h bytes into
   * `out` starting at `offset`, rows `stride` bytes apart.
   */
  build(rgba: Uint8ClampedArray, w: number, h: number, spread: number, out: Uint8Array, offset: number, stride: number): void {
    const n = w * h;
    this.reserve(n, Math.max(w, h));
    const { outer, inner } = this;
    for (let i = 0; i < n; i++) {
      const a = rgba[i * 4 + 3]! / 255;
      // outer: squared distance to ink; inner: squared distance to background.
      if (a >= 1) {
        outer[i] = 0;
        inner[i] = INF;
      } else if (a <= 0) {
        outer[i] = INF;
        inner[i] = 0;
      } else {
        const d = 0.5 - a;
        outer[i] = d > 0 ? d * d : 0;
        inner[i] = d < 0 ? d * d : 0;
      }
    }
    this.edt(outer, w, h);
    this.edt(inner, w, h);
    const k = 0.5 / spread;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const d = Math.sqrt(outer[i]!) - Math.sqrt(inner[i]!); // > 0 outside
        const v = 0.5 - d * k;
        out[offset + y * stride + x] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
      }
    }
  }

  private reserve(n: number, line: number): void {
    if (this.outer.length < n) {
      this.outer = new Float64Array(n);
      this.inner = new Float64Array(n);
    }
    if (this.f.length < line) {
      this.f = new Float64Array(line);
      this.z = new Float64Array(line + 1);
      this.v = new Uint16Array(line);
    }
  }

  private edt(grid: Float64Array, w: number, h: number): void {
    for (let x = 0; x < w; x++) this.edt1d(grid, x, w, h);
    for (let y = 0; y < h; y++) this.edt1d(grid, y * w, 1, w);
  }

  /** In-place 1D squared distance transform of `len` samples `stride` apart. */
  private edt1d(grid: Float64Array, start: number, stride: number, len: number): void {
    const { f, z, v } = this;
    for (let q = 0; q < len; q++) f[q] = grid[start + q * stride]!;
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s: number;
      // z[0] = -INF, and INF is finite, so the loop always stops at k >= 0.
      for (;;) {
        const r = v[k]!;
        s = (f[q]! - f[r]! + q * q - r * r) / (2 * (q - r));
        if (s > z[k]!) break;
        k--;
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1]! < q) k++;
      const r = v[k]!;
      grid[start + q * stride] = f[r]! + (q - r) * (q - r);
    }
  }
}
