// Handoff: data a scene gives to the transition that takes it off or brings it
// on screen (a focus point, a quad, a mask of its main object, particles,
// depth, a palette). Every kind is optional: a transition must always work
// without it (fallback), and a provider that throws or returns garbage is
// logged once and treated as absent.
//
// Positions of the 2D kinds are logical stage units (1920x1080 frame, y down),
// like text and pointer coordinates; `fx.uv()` converts them for shaders.
//
// 3D kinds (stage 16) live in a scene's world and carry it, so a transition can
// project them with that world's camera and steer the camera (World.steer, in
// TransitionInstance.before):
//   camera     the world whose camera shows the scene (given automatically for a
//              scene's first world)
//   instances  world positions (+ colours, sizes) of many things: particles, an
//              instance set (instanceHandoff)
//   hdr        the scene's linear colour before tone mapping (+ depth) — given
//              automatically from its post chain
//   portal     a quad in the world through which another world is seen
//   mesh       one object's geometry and placement: its surface can be sampled
import { Matrix4, Quaternion, Vector3, type BufferGeometry, type Texture } from 'three';
import { parseColor, type ColorLike, type Rgb } from '../core/color';
import type { SceneState } from '../core/beats';
import type { World } from '../gfx/world';
import type { InstanceSet } from '../world/instances';

export type Vec3 = readonly [number, number, number];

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

export interface HandoffCamera {
  world: World;
  /** World point the camera looks at (default: along its view, at the distance shots / rig keep). */
  look?: Vec3;
}

export interface HandoffInstances {
  /** World positions: `stride` floats per item (default 3), xyz first. */
  positions: Float32Array;
  stride?: number;
  count: number;
  /** Optional linear r, g, b per item. */
  colors?: Float32Array;
  /** Optional radius per item, world units. */
  sizes?: Float32Array;
  /** Their space: the world whose camera sees them. */
  world: World;
  /** Positions are in this space (default: world space). */
  matrix?: Matrix4;
}

export interface HandoffHdr {
  /** Linear colour (Rec.709, before exposure, bloom and tone mapping) at the scene's framing. */
  texture: Texture;
  /** Exposure the scene's chain applies before tone mapping (multiplier, default 1). */
  exposure?: number;
  /** Depth of the same pixels (0..1 buffer depth) and its camera range. */
  depth?: Texture;
  near?: number;
  far?: number;
}

export interface HandoffPortal {
  /** Corners in world units: top-left, top-right, bottom-right, bottom-left as seen from the front. */
  corners: readonly [Vec3, Vec3, Vec3, Vec3];
  world: World;
}

export interface HandoffMesh {
  geometry: BufferGeometry;
  /** Object to world (default identity), e.g. `mesh.matrixWorld`. */
  matrix?: Matrix4;
  world: World;
  /** Linear colour of the surface (default light grey). */
  color?: Vec3;
}

export interface Handoffs {
  point: HandoffPoint;
  quad: HandoffQuad;
  mask: HandoffMask;
  particles: HandoffParticles;
  depth: HandoffDepth;
  palette: HandoffPalette;
  camera: HandoffCamera;
  instances: HandoffInstances;
  hdr: HandoffHdr;
  portal: HandoffPortal;
  mesh: HandoffMesh;
}

export type HandoffKind = keyof Handoffs;

/** The camera as the transition reads it: its pose this frame, before any steering. */
export interface HandoffCameraValue {
  world: World;
  pos: Vector3;
  quat: Quaternion;
  fov: number;
  near: number;
  far: number;
  /** Look target (world units). */
  look: Vector3;
}

/** What the transition reads: palettes come parsed, the camera as a pose. */
export interface HandoffValues extends Omit<Handoffs, 'palette' | 'camera'> {
  palette: { colors: Rgb[] };
  camera: HandoffCameraValue;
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
    case 'camera': {
      const c = v as HandoffCamera;
      if (!c.world?.camera) throw new Error('camera needs a world');
      const cam = c.world.camera;
      cam.updateMatrixWorld();
      const pos = new Vector3().setFromMatrixPosition(cam.matrixWorld);
      const quat = cam.getWorldQuaternion(new Quaternion());
      let look: Vector3;
      if (c.look) {
        if (!finite(...c.look)) throw new Error('camera look must be finite');
        look = new Vector3(...c.look);
      } else {
        const d = c.world.lookDist ?? 10;
        look = new Vector3(0, 0, -d).applyQuaternion(quat).add(pos);
      }
      if (!finite(pos.x, pos.y, pos.z, cam.fov)) throw new Error('camera pose is not finite');
      return { world: c.world, pos, quat, fov: cam.fov, near: cam.near, far: cam.far, look } as HandoffValues[K];
    }
    case 'instances': {
      const p = v as HandoffInstances;
      const stride = p.stride ?? 3;
      if (!(p.positions instanceof Float32Array) || stride < 3 || p.count * stride > p.positions.length) throw new Error('instances: positions too short');
      if (p.colors && p.colors.length < p.count * 3) throw new Error('instances: colors too short');
      if (p.sizes && p.sizes.length < p.count) throw new Error('instances: sizes too short');
      if (!p.world?.camera) throw new Error('instances need a world');
      break;
    }
    case 'hdr':
      if (!(v as HandoffHdr).texture) throw new Error('hdr needs a texture');
      break;
    case 'portal': {
      const p = v as HandoffPortal;
      if (p.corners?.length !== 4 || !p.corners.every((c) => finite(c[0], c[1], c[2]))) throw new Error('portal needs 4 finite corners');
      if (!p.world?.camera) throw new Error('portal needs a world');
      break;
    }
    case 'mesh': {
      const m = v as HandoffMesh;
      if (!m.geometry?.getAttribute('position')) throw new Error('mesh needs a geometry with positions');
      if (!m.world?.camera) throw new Error('mesh needs a world');
      break;
    }
  }
  return v as HandoffValues[K];
}

/**
 * An instances handoff from an InstanceSet: world positions of up to `max`
 * of its instances (evenly picked), with an optional colour per instance.
 * Built on the CPU (set.position): call it from the provider, which runs once
 * per transition frame — cache by `set.version` when the set is large.
 */
export function instanceHandoff(
  set: InstanceSet,
  world: World,
  o: { max?: number; color?: (i: number, out: [number, number, number]) => void; size?: number } = {},
): HandoffInstances {
  const n = Math.min(set.count, Math.max(1, Math.floor(o.max ?? 20000)));
  const step = set.count / n;
  const positions = new Float32Array(n * 3);
  const colors = o.color ? new Float32Array(n * 3) : undefined;
  const sizes = o.size !== undefined ? new Float32Array(n).fill(o.size) : undefined;
  const p = new Vector3();
  const c: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < n; k++) {
    const i = Math.floor(k * step);
    set.position(i, p);
    positions[k * 3] = p.x;
    positions[k * 3 + 1] = p.y;
    positions[k * 3 + 2] = p.z;
    if (colors) {
      o.color!(i, c);
      colors.set(c, k * 3);
    }
  }
  return { positions, count: n, colors, sizes, world };
}

/** Matrix4 identity shared by readers of handoffs without a matrix. */
export const IDENTITY = new Matrix4();
