// Geometry helpers for transition authors (pure, no GPU).
import { Matrix3 } from 'three';
import type { Vec2 } from './handoff';

/**
 * Projective map from the unit square to a quad: (0,0)->q[0], (1,0)->q[1],
 * (1,1)->q[2], (0,1)->q[3] (Heckbert's closed form). Column-major Matrix3,
 * ready for a `mat3` uniform; apply with `hgMap` from shaderlib "homography".
 */
export function squareToQuad(q: readonly [Vec2, Vec2, Vec2, Vec2], into = new Matrix3()): Matrix3 {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;
  let a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number;
  if (Math.abs(sx) < 1e-12 && Math.abs(sy) < 1e-12) {
    // affine
    a = x1 - x0; b = x2 - x1; c = x0;
    d = y1 - y0; e = y2 - y1; f = y0;
    g = 0; h = 0;
  } else {
    const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
    const den = dx1 * dy2 - dx2 * dy1;
    g = (sx * dy2 - dx2 * sy) / den;
    h = (dx1 * sy - sx * dy1) / den;
    a = x1 - x0 + g * x1; b = x3 - x0 + h * x3; c = x0;
    d = y1 - y0 + g * y1; e = y3 - y0 + h * y3; f = y0;
  }
  // Matrix3.set takes row-major arguments.
  return into.set(a, b, c, d, e, f, g, h, 1);
}

/**
 * Projective map from a quad back to the unit square: for a screen position
 * inside the quad, where in the source frame it shows. Null for a degenerate quad.
 */
export function quadToSquare(q: readonly [Vec2, Vec2, Vec2, Vec2], into = new Matrix3()): Matrix3 | null {
  squareToQuad(q, into);
  if (Math.abs(into.determinant()) < 1e-12) return null;
  return into.invert();
}

/**
 * Split a convex polygon by the line through `at` with normal `n`.
 * Returns [front (dot(p - at, n) >= 0), back]; either may be empty.
 */
export function polyClip(poly: readonly Vec2[], at: Vec2, n: Vec2): [Vec2[], Vec2[]] {
  const front: Vec2[] = [];
  const back: Vec2[] = [];
  const side = (p: Vec2) => (p[0] - at[0]) * n[0] + (p[1] - at[1]) * n[1];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const sp = side(p);
    const sq = side(q);
    (sp >= 0 ? front : back).push(p);
    if ((sp >= 0) !== (sq >= 0)) {
      const t = sp / (sp - sq);
      const x: Vec2 = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      front.push(x);
      back.push(x);
    }
  }
  return [front.length >= 3 ? front : [], back.length >= 3 ? back : []];
}

export function polyArea(poly: readonly Vec2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

export function polyCentroid(poly: readonly Vec2[]): Vec2 {
  let x = 0;
  let y = 0;
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const c = p[0] * q[1] - q[0] * p[1];
    a += c;
    x += (p[0] + q[0]) * c;
    y += (p[1] + q[1]) * c;
  }
  if (Math.abs(a) < 1e-9) return poly[0] ?? [0, 0];
  return [x / (3 * a), y / (3 * a)];
}
