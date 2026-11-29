// Handoff: data a scene gives to the transition that takes it off or brings it
// on screen (a focus point, a quad, a mask of its main object, particles,
// depth, a palette). Every kind is optional: a transition must always work
// without it (fallback), and a provider that throws or returns garbage is
// logged once and treated as absent.
//
// Positions are logical stage units (1920x1080 frame, y down), like text and
// pointer coordinates; `fx.uv()` converts them for shaders.
import type { Texture } from 'three';
import { parseColor, type ColorLike, type Rgb } from '../core/color';
import type { SceneState } from '../core/beats';

export type Vec2 = readonly [number, number];

export interface HandoffPoint {
  x: number;
  y: number;
  /** Radius of the thing at the point, logical units (optional). */
  r?: number;
}

export interface HandoffQuad {
  /** Corners in logical units: top-left, top-right, bottom-right, bottom-left of the frame they show. */
  corners: readonly [Vec2, Vec2, Vec2, Vec2];
  /** 0..1, default 1. */
  alpha?: number;
}

export interface HandoffMask {
  /** Coverage in the red channel, same framing as the scene's output (any resolution). */
  texture: Texture;
}

export interface HandoffParticles {
  /** x, y pairs in logical units. */
  positions: Float32Array;
  count: number;
  /** Optional r, g, b per particle (display-referred). */
  colors?: Float32Array;
}

export interface HandoffDepth {
  texture: Texture;
  near: number;
  far: number;
}

export interface HandoffPalette {
  /** 1..8 display-referred colours, most characteristic first. */
  colors: readonly ColorLike[];
}

export interface Handoffs {
  point: HandoffPoint;
  quad: HandoffQuad;
  mask: HandoffMask;
  particles: HandoffParticles;
  depth: HandoffDepth;
  palette: HandoffPalette;
}

export type HandoffKind = keyof Handoffs;

/** What the transition reads: palettes come parsed. */
export interface HandoffValues extends Omit<Handoffs, 'palette'> {
  palette: { colors: Rgb[] };
}

export interface HandoffInfo {
  /** 'from' = the scene leaving the screen, 'to' = the one arriving. */
  role: 'from' | 'to';
  /** Transition id. */
  transition: string;
}

/** On a SceneInstance: one optional function per kind; return null when there is nothing to give. */
export type HandoffProvider = { [K in HandoffKind]?: (s: SceneState, info: HandoffInfo) => Handoffs[K] | null | undefined };

/** Transition side: 'a' and 'b' are the frame's A and B. */
export type Side = 'a' | 'b';

export interface HandoffReader {
  /** The value a side's scene gives, or null (no provider, failure, or handoffs off). */
  get<K extends HandoffKind>(kind: K, side: Side): HandoffValues[K] | null;
  /** First side (in the given order) that gives the kind. */
  first<K extends HandoffKind>(kind: K, ...sides: Side[]): { value: HandoffValues[K]; side: Side } | null;
}

const finite = (...v: number[]) => v.every(Number.isFinite);

/** Normalise and validate a provider's value; throws on garbage. */
export function checkHandoff<K extends HandoffKind>(kind: K, v: Handoffs[K]): HandoffValues[K] {
  switch (kind) {
    case 'point': {
      const p = v as HandoffPoint;
      if (!finite(p.x, p.y, p.r ?? 0)) throw new Error('point must have finite x, y (r)');
      break;
    }
    case 'quad': {
      const q = v as HandoffQuad;
      if (q.corners?.length !== 4 || !q.corners.every((c) => finite(c[0], c[1]))) throw new Error('quad needs 4 finite corners');
      break;
    }
    case 'mask':
    case 'depth':
      if (!(v as HandoffMask).texture) throw new Error(`${kind} needs a texture`);
      break;
    case 'particles': {
      const p = v as HandoffParticles;
      if (!(p.positions instanceof Float32Array) || p.count * 2 > p.positions.length) throw new Error('particles: positions too short');
      break;
    }
    case 'palette': {
      const p = v as HandoffPalette;
      if (!p.colors?.length) throw new Error('palette needs colours');
      return { colors: p.colors.map((c) => parseColor(c)) } as HandoffValues[K];
    }
  }
  return v as HandoffValues[K];
}
