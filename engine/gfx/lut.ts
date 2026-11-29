// 3D colour lookup tables for the post chain's grade stage. A LUT maps
// display-encoded (sRGB) colour to display-encoded colour.
import { ClampToEdgeWrapping, Data3DTexture, FloatType, LinearFilter, RGBAFormat } from 'three';

export interface Lut {
  readonly texture: Data3DTexture;
  /** Entries per axis. */
  readonly size: number;
  dispose(): void;
}

function make(size: number, data: Float32Array): Lut {
  const t = new Data3DTexture(data, size, size, size);
  t.format = RGBAFormat;
  t.type = FloatType;
  t.minFilter = t.magFilter = LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return { texture: t, size, dispose: () => t.dispose() };
}

/** LUT from a function of (r, g, b) in 0..1 returning [r, g, b]. */
export function lutFromFunction(size: number, fn: (r: number, g: number, b: number) => readonly [number, number, number]): Lut {
  const data = new Float32Array(size * size * size * 4);
  const k = 1 / (size - 1);
  let i = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const c = fn(r * k, g * k, b * k);
        data[i++] = c[0];
        data[i++] = c[1];
        data[i++] = c[2];
        data[i++] = 1;
      }
    }
  }
  return make(size, data);
}

/** Identity LUT (also the placeholder bound when a chain has none). */
export const identityLut = (size = 2): Lut => lutFromFunction(size, (r, g, b) => [r, g, b]);

/**
 * Parse an Adobe/Resolve `.cube` 3D LUT (import the file with `?raw`).
 * Supports LUT_3D_SIZE and comments; red varies fastest. The input domain must be 0..1.
 */
export function parseCube(text: string): Lut {
  let size = 0;
  let min = [0, 0, 0];
  let max = [1, 1, 1];
  const values: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const key = parts[0]!.toUpperCase();
    if (key === 'LUT_3D_SIZE') size = Number(parts[1]);
    else if (key === 'DOMAIN_MIN') min = parts.slice(1, 4).map(Number);
    else if (key === 'DOMAIN_MAX') max = parts.slice(1, 4).map(Number);
    else if (key === 'TITLE' || key === 'LUT_1D_SIZE' || key.startsWith('LUT_')) {
      if (key === 'LUT_1D_SIZE') throw new Error('.cube: 1D LUTs are not supported');
    } else if (/^[-+.\d]/.test(key)) {
      if (parts.length < 3) throw new Error(`.cube: bad line "${line}"`);
      values.push(Number(parts[0]), Number(parts[1]), Number(parts[2]));
    }
  }
  if (!(size >= 2)) throw new Error('.cube: missing LUT_3D_SIZE');
  if (values.length !== size * size * size * 3) {
    throw new Error(`.cube: expected ${size ** 3} entries, found ${values.length / 3}`);
  }
  if (values.some((v) => Number.isNaN(v))) throw new Error('.cube: not a number in the table');
  if (min.some((v) => v !== 0) || max.some((v) => v !== 1)) throw new Error('.cube: only a 0..1 input domain is supported');
  const data = new Float32Array(size ** 3 * 4);
  for (let i = 0, j = 0; i < values.length; i += 3, j += 4) {
    data[j] = values[i]!;
    data[j + 1] = values[i + 1]!;
    data[j + 2] = values[i + 2]!;
    data[j + 3] = 1;
  }
  return make(size, data);
}
