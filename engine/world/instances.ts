// InstanceSet: tens of thousands of objects from a few meshes, with chunk
// culling and screen-size LOD. No Object3D per instance.
//
//   const rocks = world.instances({
//     lods: [{ geometry: rockHi }, { geometry: rockMid, below: 24 }, { geometry: rockLo, below: 8 }, { geometry: 'points', below: 2 }],
//     count: 40_000,
//     material: rockMat,          // a RawShaderMaterial using #include "instance" / "instance-fade"
//     data: 4,                    // custom floats per instance -> instanceData(it, 0)
//   });
//   rocks.write(i, { pos: [x, y, z], rot: [a, b, c], scale: 1.5, data: [r, g, b, phase] });
//   rocks.fill(await generate('cluster', { count: 40_000, ... }));   // bulk, from a generator
//
// Storage: positions, rotations, scales and custom data sit in one float
// texture (written in place; only changed rows are uploaded). Each LOD level is
// one instanced draw whose per-instance attribute is a list of references to
// that texture; every frame, world.draw() culls the set's chunks against the
// camera, picks the levels and rewrites those lists (front-to-back by chunk).
// Animation of many instances belongs in the vertex shader (uniforms, custom
// data); writes are for placement and occasional changes — moving an instance
// rebuilds the chunk grid (O(n log n): a sort by radius) before the next draw.
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DynamicDrawUsage,
  Euler,
  FloatType,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  NearestFilter,
  Object3D,
  Points,
  Quaternion,
  RGBAFormat,
  Sphere,
  Vector3,
  type Camera,
  type Material,
  type OrthographicCamera,
  type ShaderMaterial,
  type WebGLRenderer,
} from 'three';
import { buildGrid, type ChunkGrid } from './grid';
import { createImpostorAtlas, type ImpostorAtlas, type ImpostorOptions } from './impostor';
import { DECIDE, FADE_SHIFT, ID_MASK, levelRange, lodBands, MAX_BANDS, type LodBands } from './lod';

export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];

export interface LodLevel {
  /**
   * Mesh geometry; 'points': one GL point per instance (the material gets
   * INSTANCE_POINTS defined); 'impostor': one camera-facing quad per instance
   * textured from views of `impostor.source` baked at warm-up (engine
   * materials only; engine/world/impostor.ts).
   */
  geometry: BufferGeometry | 'points' | 'impostor';
  /** For 'impostor': the mesh to bake (default: the first level's) and the atlas layout. */
  impostor?: ImpostorOptions & { source?: BufferGeometry };
  /** Switch to this level when the projected radius drops below this many pixels (every level but the first). */
  below?: number;
  /** Material of this level (default: the set's; for 'points' a copy of it with INSTANCE_POINTS, sharing its uniforms). */
  material?: ShaderMaterial;
}

export interface InstanceSetOptions {
  /** LOD chain, finest first; a single geometry = one level. */
  lods: readonly LodLevel[] | BufferGeometry;
  /** Capacity (instances). `set.count` says how many are drawn: it grows with write/fill and may be set lower. */
  count: number;
  /** Uses #include "instance" (vertex) and "instance-fade" (fragment). Shared materials must agree on `groups`. */
  material: ShaderMaterial;
  /** Custom floats per instance (default 0), read with instanceData(it, k) as vec4s. */
  data?: number;
  /** Chunk size in world units (default 64): the unit of culling. */
  chunk?: number;
  /** Group transforms (0..16, default 0): animate `set.groups[g]` to move whole groups. */
  groups?: number;
  /** Do not draw instances smaller than this many pixels (radius; default 0 = always draw). */
  hide?: number;
  /** Width of the LOD cross-fade bands, as a fraction of each threshold (default 0.15). */
  fade?: number;
  /** Object-space radius (default: bounding sphere of the levels' geometries, around the origin). */
  radius?: number;
  /** World units added to chunk bounds, for displacement done in the vertex shader (default 0). */
  margin?: number;
  /** Set space origin in world units (float64): instance positions are relative to it. */
  origin?: Vec3;
  name?: string;
}

/** One instance. Omitted fields keep their value (new instances: identity, scale 1). */
export interface InstanceWrite {
  pos?: Vec3;
  /** Rotation quaternion (x, y, z, w). */
  quat?: Quat;
  /** Rotation as XYZ Euler angles, radians (instead of `quat`). */
  rot?: Vec3;
  scale?: number | Vec3;
  /** Custom data, up to the set's `data` floats. */
  data?: ArrayLike<number>;
  group?: number;
}

/** Bulk data (structure of arrays), as generators produce it. */
export interface InstanceBuffers {
  count: number;
  /** xyz per instance. */
  pos: Float32Array;
  /** xyzw per instance. */
  quat?: Float32Array;
  /** One uniform scale, or xyz, per instance. */
  scale?: Float32Array;
  /** `data` floats per instance (the set's stride). */
  data?: Float32Array;
  group?: Uint8Array;
}

export interface InstanceStats {
  chunks: number;
  visibleChunks: number;
  /** Instances sent to each level (one the vertex shader decides on is sent to each level it may be in). */
  drawn: number[];
  /** Instances near a level threshold, whose level and fade the vertex shader decides. */
  deciding: number;
}

export interface InstanceSet {
  readonly name: string;
  readonly capacity: number;
  /** Instances drawn: 0..count-1 (grows to cover writes; set it to show fewer). */
  count: number;
  /** Holds the level meshes; added to the world's scene. Its transform moves the whole set. */
  readonly root: Group;
  /** Group transforms (set space); not in the scene graph: set position/quaternion/scale, track() them. */
  readonly groups: readonly Object3D[];
  /** Multiplies projected sizes for the LOD choice (< 1: coarser levels sooner). Default 1. */
  detail: number;
  visible: boolean;
  /** Draw into the world's shadow map (world.shadows); mesh levels only, never 'points'. Default false. */
  castShadow: boolean;
  /** Grows with every change of instance data or count (write, fill, count): shadows re-render on it. */
  readonly version: number;
  /**
   * Bounding box of instances 0..count-1 in set space (before the root and
   * group transforms), radii included; empty when count is 0.
   */
  bounds(out?: Box3): Box3;
  write(i: number, w: InstanceWrite): void;
  /** Copy `b.count` instances starting at `offset`; count grows to cover them. */
  fill(b: InstanceBuffers, offset?: number): void;
  /** World position of instance i (with the root and group transforms). */
  position(i: number, out?: Vector3): Vector3;
  /** Last frame's culling and LOD numbers. */
  readonly stats: InstanceStats;
  /**
   * Cull and choose levels for `camera` (world.draw does this). `height`: render
   * height in pixels. An orthographic camera (a shadow map) measures sizes
   * without perspective: pixels per world unit of its view. `bias` multiplies
   * projected sizes on top of `detail` (the quality profile's LOD bias; default 1).
   */
  prepare(camera: Camera, height: number, bias?: number): void;
  /** The GPU copy is gone (context restored): upload everything on the next draw (world does this). */
  restore(): void;
  /** Bake the impostor atlases that are not baked yet (world.draw and warm-up do this). */
  bake(renderer: WebGLRenderer): void;
  dispose(): void;
}

const MAX_GROUPS = 16;
/** Chunk indices below this; sort keys are distance * CHUNK_SPAN + index (exact in float64). */
const CHUNK_SPAN = 2 ** 21;
const DECIDE_FLAG = (DECIDE << FADE_SHIFT) >>> 0;

const IDENTITY = new Matrix4();
const isIdentity = (m: Matrix4) => m.equals(IDENTITY);

/** First k in [a, b) with r[k] <= x (r decreasing). */
function firstAtMost(r: Float32Array, a: number, b: number, x: number): number {
  while (a < b) {
    const m = (a + b) >>> 1;
    if (r[m]! <= x) b = m;
    else a = m + 1;
  }
  return a;
}

/** First k in [a, b) with r[k] < x (r decreasing). */
function firstBelow(r: Float32Array, a: number, b: number, x: number): number {
  while (a < b) {
    const m = (a + b) >>> 1;
    if (r[m]! < x) b = m;
    else a = m + 1;
  }
  return a;
}
const TEX_WIDTH = 2048;
/** Impostor views frame the bounding sphere with this much room. */
const IMPOSTOR_MARGIN = 1.02;

export function createInstanceSet(o: InstanceSetOptions, maxTextureSize: number): InstanceSet {
  const capacity = Math.max(0, Math.floor(o.count));
  if (capacity > ID_MASK + 1) throw new Error(`instance set: at most ${ID_MASK + 1} instances`);
  const dataFloats = Math.max(0, Math.floor(o.data ?? 0));
  const stride = 3 + Math.ceil(dataFloats / 4); // texels per instance
  const F = stride * 4; // floats per instance
  const nGroups = Math.max(0, Math.min(MAX_GROUPS, Math.floor(o.groups ?? 0)));
  const chunk = o.chunk ?? 64;
  if (!(chunk > 0)) throw new Error('instance set: chunk must be > 0');
  const margin = o.margin ?? 0;
  const name = o.name ?? 'instances';

  const levelDefs: readonly LodLevel[] = Array.isArray(o.lods) ? o.lods : [{ geometry: o.lods as BufferGeometry }];
  if (!levelDefs.length) throw new Error('instance set: no LOD levels');
  const thresholds = levelDefs.slice(1).map((l, i) => {
    if (!(l.below! > 0)) throw new Error(`instance set "${name}": level ${i + 1} needs below > 0`);
    return l.below!;
  });
  if (o.hide && o.hide > 0) thresholds.push(o.hide);
  const bands: LodBands = lodBands(thresholds, o.fade ?? 0.15);
  const L = levelDefs.length;

  // ---- data texture ----
  const texels = Math.max(1, capacity * stride);
  const W = Math.min(TEX_WIDTH, maxTextureSize, texels);
  const H = Math.ceil(texels / W);
  if (H > maxTextureSize) throw new Error(`instance set "${name}": ${capacity} instances x ${stride} texels do not fit a ${maxTextureSize}² texture`);
  const data = new Float32Array(W * H * 4);
  for (let i = 0; i < capacity; i++) {
    data[i * F + 7] = 1; // quat w
    data[i * F + 8] = data[i * F + 9] = data[i * F + 10] = 1; // scale
  }
  const tex = new DataTexture(data, W, H, RGBAFormat, FloatType);
  tex.minFilter = tex.magFilter = NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  // A whole upload is owed until three reports one done: three applies update
  // ranges even when it first allocates the texture, so ranges added before
  // that (prepare without a render, or after a context restore) would leave
  // the other rows empty.
  let full = true;
  tex.onUpdate = () => {
    full = false;
  };
  let dirtyLo = Infinity; // texels
  let dirtyHi = -Infinity;
  const touch = (i0: number, i1: number) => {
    dirtyLo = Math.min(dirtyLo, i0 * stride);
    dirtyHi = Math.max(dirtyHi, i1 * stride);
  };

  // ---- radii ----
  let baseRadius = o.radius ?? 0;
  if (o.radius === undefined) {
    for (const l of levelDefs) {
      if (typeof l.geometry === 'string') continue;
      l.geometry.computeBoundingSphere();
      const s = l.geometry.boundingSphere!;
      baseRadius = Math.max(baseRadius, s.center.length() + s.radius);
    }
    if (!baseRadius) baseRadius = 1;
  }
  const rad = new Float32Array(capacity).fill(baseRadius);
  let grid: ChunkGrid | null = null;
  let gridDirty = true;

  // ---- groups ----
  const groups = Array.from({ length: nGroups }, () => new Object3D());
  const groupMats = Array.from({ length: Math.max(1, nGroups) }, () => new Matrix4());

  // ---- levels ----
  let pixels = 1;
  /** LOD bias of the last prepare (quality profile). */
  let lodBias = 1;
  /** The last prepare() was for an orthographic camera (sizes without distance). */
  let ortho = false;
  let version = 0;
  const owned: Material[] = [];
  const prepareMaterial = (m: ShaderMaterial) => {
    const defs = (m.defines ??= {});
    const want = nGroups ? String(nGroups) : undefined;
    const have = defs.INSTANCE_GROUPS === undefined ? undefined : String(defs.INSTANCE_GROUPS);
    if (have !== want && m.userData.instanceSet) {
      throw new Error(`instance set "${name}": material "${m.name || m.type}" is shared with a set that has ${have ?? 0} groups (this one: ${nGroups})`);
    }
    m.userData.instanceSet = true;
    if (want) defs.INSTANCE_GROUPS = want;
    // engine materials (world.mat) switch to the instance path on this
    if (defs.INSTANCE_SET === undefined) {
      defs.INSTANCE_SET = '';
      m.needsUpdate = true;
    }
    const u = m.uniforms;
    u.uInstanceOrtho ??= { value: 0 };
    u.tInstances ??= { value: null };
    u.uInstanceStride ??= { value: 0 };
    u.uInstanceRadius ??= { value: 0 };
    u.uInstancePixels ??= { value: 0 };
    u.uInstanceDetail ??= { value: 0 };
    u.uInstanceModel ??= { value: new Matrix4() };
    u.uInstanceEye ??= { value: new Vector3() };
    u.uInstanceLevel ??= { value: 0 };
    u.uInstanceBands ??= { value: 0 };
    u.uInstanceHi ??= { value: new Float32Array(MAX_BANDS) };
    u.uInstanceLo ??= { value: new Float32Array(MAX_BANDS) };
    u.uInstanceSteps ??= { value: new Float32Array(MAX_BANDS) };
    u.tImpostorAlbedo ??= { value: null };
    u.tImpostorNormal ??= { value: null };
    u.uImpostorViews ??= { value: 8 };
    u.uImpostorRadius ??= { value: 1 };
    u.uImpostorSize ??= { value: 64 };
    u.uImpostorMaxLod ??= { value: 0 };
    if (nGroups) u.uInstanceGroups ??= { value: [] };
  };
  const bandHi = new Float32Array(MAX_BANDS);
  const bandLo = new Float32Array(MAX_BANDS);
  const bandSteps = new Float32Array(MAX_BANDS);
  bandHi.set(bands.hi);
  bandLo.set(bands.lo);
  bandSteps.set(bands.steps);
  const groupList = groupMats.slice(0, nGroups);
  /** Per draw (onBeforeRender): the set's values into a material that may be shared with other sets or levels. */
  const bind = (m: ShaderMaterial, level: number, obj: Object3D, camera: Camera) => {
    const u = m.uniforms;
    u.tInstances!.value = tex;
    u.uInstanceStride!.value = stride;
    u.uInstanceRadius!.value = baseRadius;
    u.uInstancePixels!.value = pixels;
    u.uInstanceDetail!.value = pixels * set.detail * lodBias;
    u.uInstanceOrtho!.value = ortho ? 1 : 0;
    (u.uInstanceModel!.value as Matrix4).copy(obj.matrixWorld);
    (u.uInstanceEye!.value as Vector3).setFromMatrixPosition(camera.matrixWorld);
    u.uInstanceLevel!.value = level;
    u.uInstanceBands!.value = bands.hi.length;
    u.uInstanceHi!.value = bandHi;
    u.uInstanceLo!.value = bandLo;
    u.uInstanceSteps!.value = bandSteps;
    if (nGroups) u.uInstanceGroups!.value = groupList;
    const atlas = atlases[level];
    if (atlas) {
      u.tImpostorAlbedo!.value = atlas.albedo;
      u.tImpostorNormal!.value = atlas.normal;
      u.uImpostorViews!.value = atlas.views;
      u.uImpostorRadius!.value = baseRadius * IMPOSTOR_MARGIN;
      u.uImpostorSize!.value = atlas.size;
      u.uImpostorMaxLod!.value = atlas.levels - 1;
    }
    m.uniformsNeedUpdate = true;
  };

  /** Per level: its impostor atlas, or null. */
  const atlases: (ImpostorAtlas | null)[] = levelDefs.map((d) => (d.geometry === 'impostor' ? createImpostorAtlas(d.impostor) : null));
  const firstMesh = levelDefs.find((d) => typeof d.geometry !== 'string')?.geometry as BufferGeometry | undefined;
  const root = new Group();
  root.name = name;
  if (o.origin) root.position.set(...o.origin);
  interface Level {
    list: Uint32Array;
    attr: InstancedBufferAttribute;
    geo: InstancedBufferGeometry;
    obj: Mesh | Points;
    n: number;
  }
  const levels: Level[] = levelDefs.map((def, i) => {
    const geo = new InstancedBufferGeometry();
    if (def.geometry === 'points') {
      geo.setAttribute('position', new BufferAttribute(new Float32Array(3), 3));
    } else if (def.geometry === 'impostor') {
      // a unit quad facing +z; the vertex shader turns it to the eye
      geo.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
      geo.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
      geo.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
      geo.setIndex([0, 1, 2, 0, 2, 3]);
    } else {
      const src = def.geometry;
      geo.index = src.index;
      for (const [k, a] of Object.entries(src.attributes)) geo.setAttribute(k, a);
      geo.drawRange = src.drawRange;
    }
    const list = new Uint32Array(Math.max(1, capacity));
    const attr = new InstancedBufferAttribute(list, 1);
    attr.setUsage(DynamicDrawUsage);
    geo.setAttribute('aInstance', attr);
    geo.instanceCount = 0;
    geo.boundingSphere = new Sphere(new Vector3(), Infinity);
    let mat = def.material;
    if (!mat && (def.geometry === 'points' || def.geometry === 'impostor')) {
      prepareMaterial(o.material); // the uniforms the copy shares
      mat = o.material.clone();
      mat.defines = { ...mat.defines, [def.geometry === 'points' ? 'INSTANCE_POINTS' : 'INSTANCE_IMPOSTOR']: '' };
      mat.uniforms = o.material.uniforms; // one set of values: updating the set's material updates its points too
      owned.push(mat);
    }
    mat ??= o.material;
    prepareMaterial(mat);
    const obj = def.geometry === 'points' ? new Points(geo, mat) : new Mesh(geo, mat);
    obj.name = `${name}:lod${i}`;
    obj.frustumCulled = false; // culled by chunk here
    obj.visible = false;
    obj.onBeforeRender = (_r, _s, camera, _g, m) => bind(m as ShaderMaterial, i, obj, camera);
    obj.userData.instanceLevel = true; // shadows.ts: the set decides, not the level mesh
    root.add(obj);
    return { list, attr, geo, obj, n: 0 };
  });

  // ---- per-frame scratch ----
  const frustum = new Frustum();
  const viewProj = new Matrix4();
  const planes = new Float64Array(24);
  const toWorld = Array.from({ length: Math.max(1, nGroups) }, () => new Matrix4());
  const scaleOf = new Float64Array(Math.max(1, nGroups));
  const ident = new Array<boolean>(Math.max(1, nGroups)).fill(true);
  const cam = new Vector3();
  let visOrder = new Float64Array(0);
  let visDmin = new Float64Array(0);
  let visDmax = new Float64Array(0);
  const stats: InstanceStats = { chunks: 0, visibleChunks: 0, drawn: levels.map(() => 0), deciding: 0 };
  const ns = new Int32Array(L);

  const q = new Quaternion();
  const eul = new Euler();
  const bmin = new Vector3();
  const bmax = new Vector3();
  let count = 0;
  let castShadow = false;

  function rebuild(): void {
    grid = buildGrid(count, data, F, rad, chunk, margin);
    gridDirty = false;
    if (grid.count > CHUNK_SPAN) throw new Error(`instance set "${name}": more than ${CHUNK_SPAN} chunks (use a larger chunk)`);
    if (visOrder.length < grid.count) {
      visOrder = new Float64Array(grid.count);
      visDmin = new Float64Array(grid.count);
      visDmax = new Float64Array(grid.count);
    }
  }

  const radiusOf = (i: number) => {
    const o = i * F;
    return baseRadius * Math.max(Math.abs(data[o + 8]!), Math.abs(data[o + 9]!), Math.abs(data[o + 10]!));
  };

  const upload = () => {
    if (full) {
      tex.clearUpdateRanges();
      tex.needsUpdate = true;
    } else if (dirtyHi > dirtyLo) {
      // three uploads each range as one row: split at row ends
      if (dirtyHi - dirtyLo > texels / 2) tex.clearUpdateRanges();
      else {
        for (let t = dirtyLo; t < dirtyHi; ) {
          const end = Math.min(dirtyHi, (Math.floor(t / W) + 1) * W);
          tex.addUpdateRange(t * 4, (end - t) * 4);
          t = end;
        }
      }
      tex.needsUpdate = true;
    }
    dirtyLo = Infinity;
    dirtyHi = -Infinity;
  };

  const set: InstanceSet = {
    name,
    capacity,
    get count() {
      return count;
    },
    set count(n: number) {
      const c = Math.max(0, Math.min(capacity, Math.floor(n)));
      if (c !== count) {
        count = c;
        gridDirty = true;
        version++;
      }
    },
    root,
    groups,
    detail: 1,
    visible: true,
    get castShadow() {
      return castShadow;
    },
    set castShadow(on: boolean) {
      castShadow = on;
      // impostors cast as quads turned to the light, cut out by the atlas
      for (const l of levels) l.obj.castShadow = on && !(l.obj as Points).isPoints;
    },
    get version() {
      return version;
    },
    bounds(out = new Box3()) {
      out.makeEmpty();
      if (count === 0) return out;
      if (gridDirty || !grid) rebuild();
      const { ctr, ext } = grid!;
      for (let c = 0; c < grid!.count; c++) {
        bmin.set(ctr[c * 3]! - ext[c * 3]!, ctr[c * 3 + 1]! - ext[c * 3 + 1]!, ctr[c * 3 + 2]! - ext[c * 3 + 2]!);
        bmax.set(ctr[c * 3]! + ext[c * 3]!, ctr[c * 3 + 1]! + ext[c * 3 + 1]!, ctr[c * 3 + 2]! + ext[c * 3 + 2]!);
        out.expandByPoint(bmin).expandByPoint(bmax);
      }
      return out;
    },
    stats,
    write(i, w) {
      if (!(i >= 0 && i < capacity)) throw new RangeError(`instance set "${name}": write(${i}) outside 0..${capacity - 1}`);
      const o = i * F;
      if (w.pos) {
        data[o] = w.pos[0];
        data[o + 1] = w.pos[1];
        data[o + 2] = w.pos[2];
        gridDirty = true;
      }
      if (w.group !== undefined) {
        if (!(w.group >= 0 && w.group < Math.max(1, nGroups))) throw new RangeError(`instance set "${name}": group ${w.group} (groups: ${nGroups})`);
        data[o + 3] = w.group;
        gridDirty = true;
      }
      if (w.quat) {
        data[o + 4] = w.quat[0];
        data[o + 5] = w.quat[1];
        data[o + 6] = w.quat[2];
        data[o + 7] = w.quat[3];
      } else if (w.rot) {
        q.setFromEuler(eul.set(w.rot[0], w.rot[1], w.rot[2]));
        data[o + 4] = q.x;
        data[o + 5] = q.y;
        data[o + 6] = q.z;
        data[o + 7] = q.w;
      }
      if (w.scale !== undefined) {
        const s = w.scale;
        data[o + 8] = typeof s === 'number' ? s : s[0];
        data[o + 9] = typeof s === 'number' ? s : s[1];
        data[o + 10] = typeof s === 'number' ? s : s[2];
        rad[i] = radiusOf(i);
        gridDirty = true;
      }
      if (w.data) {
        const n = Math.min(dataFloats, w.data.length);
        for (let k = 0; k < n; k++) data[o + 12 + k] = w.data[k]!;
      }
      touch(i, i + 1);
      version++;
      if (i >= count) {
        count = i + 1;
        gridDirty = true;
      }
    },
    fill(b, offset = 0) {
      const n = b.count;
      if (!(offset >= 0 && offset + n <= capacity)) throw new RangeError(`instance set "${name}": fill ${offset}..${offset + n} outside capacity ${capacity}`);
      const uni = b.scale && b.scale.length < n * 3;
      for (let k = 0; k < n; k++) {
        const i = offset + k;
        const o = i * F;
        data[o] = b.pos[k * 3]!;
        data[o + 1] = b.pos[k * 3 + 1]!;
        data[o + 2] = b.pos[k * 3 + 2]!;
        data[o + 3] = b.group ? Math.min(b.group[k]!, Math.max(0, nGroups - 1)) : 0;
        if (b.quat) {
          data[o + 4] = b.quat[k * 4]!;
          data[o + 5] = b.quat[k * 4 + 1]!;
          data[o + 6] = b.quat[k * 4 + 2]!;
          data[o + 7] = b.quat[k * 4 + 3]!;
        }
        if (b.scale) {
          data[o + 8] = uni ? b.scale[k]! : b.scale[k * 3]!;
          data[o + 9] = uni ? b.scale[k]! : b.scale[k * 3 + 1]!;
          data[o + 10] = uni ? b.scale[k]! : b.scale[k * 3 + 2]!;
        }
        rad[i] = radiusOf(i);
        if (b.data) for (let d = 0; d < dataFloats; d++) data[o + 12 + d] = b.data[k * dataFloats + d]!;
      }
      touch(offset, offset + n);
      version++;
      if (offset + n > count) count = offset + n;
      gridDirty = true;
    },
    position(i, out = new Vector3()) {
      const o = i * F;
      out.set(data[o]!, data[o + 1]!, data[o + 2]!);
      const g = data[o + 3]! | 0;
      if (nGroups) {
        groups[g]!.updateMatrix();
        out.applyMatrix4(groups[g]!.matrix);
      }
      root.updateWorldMatrix(true, false);
      return out.applyMatrix4(root.matrixWorld);
    },
    prepare(camera, height, bias = 1) {
      lodBias = bias;
      stats.visibleChunks = 0;
      stats.deciding = 0;
      for (const l of levels) l.n = 0;
      if (!set.visible || !root.visible || count === 0) {
        finish();
        return;
      }
      upload();
      if (gridDirty || !grid) rebuild();
      const gr = grid!;
      stats.chunks = gr.count;

      // set space -> world, per group
      root.updateWorldMatrix(true, false);
      for (let g = 0; g < Math.max(1, nGroups); g++) {
        if (nGroups) {
          const obj = groups[g]!;
          obj.updateMatrix();
          groupMats[g]!.copy(obj.matrix);
          toWorld[g]!.multiplyMatrices(root.matrixWorld, obj.matrix);
        } else toWorld[g]!.copy(root.matrixWorld);
        scaleOf[g] = toWorld[g]!.getMaxScaleOnAxis();
        ident[g] = isIdentity(toWorld[g]!);
      }
      camera.updateMatrixWorld();
      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(viewProj);
      cam.setFromMatrixPosition(camera.matrixWorld);
      ortho = (camera as OrthographicCamera).isOrthographicCamera === true;
      pixels = (camera.projectionMatrix.elements[5]! * height) / 2;
      const K = pixels * set.detail * lodBias;

      // visible chunks, nearest first, with their distance range
      const pl = planes;
      for (let i = 0; i < 6; i++) {
        const p = frustum.planes[i]!;
        pl[i * 4] = p.normal.x;
        pl[i * 4 + 1] = p.normal.y;
        pl[i * 4 + 2] = p.normal.z;
        pl[i * 4 + 3] = p.constant;
      }
      const { ctr, ext } = gr;
      const ex = cam.x, ey = cam.y, ez = cam.z;
      let nv = 0;
      for (let c = 0; c < gr.count; c++) {
        let x = ctr[c * 3]!, y = ctr[c * 3 + 1]!, z = ctr[c * 3 + 2]!;
        let hx = ext[c * 3]!, hy = ext[c * 3 + 1]!, hz = ext[c * 3 + 2]!;
        const g = gr.group[c]!;
        if (!ident[g]) {
          // box of the transformed box: centre by M, half extents by |M|
          const m = toWorld[g]!.elements;
          const tx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
          const ty = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
          const tz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
          const ux = Math.abs(m[0]!) * hx + Math.abs(m[4]!) * hy + Math.abs(m[8]!) * hz;
          const uy = Math.abs(m[1]!) * hx + Math.abs(m[5]!) * hy + Math.abs(m[9]!) * hz;
          const uz = Math.abs(m[2]!) * hx + Math.abs(m[6]!) * hy + Math.abs(m[10]!) * hz;
          x = tx; y = ty; z = tz; hx = ux; hy = uy; hz = uz;
        }
        let out = false;
        for (let i = 0; i < 24; i += 4) {
          const nx = pl[i]!, ny = pl[i + 1]!, nz = pl[i + 2]!;
          if (nx * x + ny * y + nz * z + pl[i + 3]! + Math.abs(nx) * hx + Math.abs(ny) * hy + Math.abs(nz) * hz < 0) {
            out = true;
            break;
          }
        }
        if (out) continue;
        const ax = Math.abs(ex - x), ay = Math.abs(ey - y), az = Math.abs(ez - z);
        const qx = Math.max(0, ax - hx), qy = Math.max(0, ay - hy), qz = Math.max(0, az - hz);
        const dist = Math.sqrt(qx * qx + qy * qy + qz * qz);
        // orthographic: projected size does not depend on distance (sizes measured as at distance 1)
        visDmin[c] = ortho ? 1 : Math.max(1e-6, dist);
        visDmax[c] = ortho ? 1 : Math.sqrt((ax + hx) ** 2 + (ay + hy) ** 2 + (az + hz) ** 2);
        // sort key: distance in 1/16 units above the chunk index (a native numeric sort, no comparator)
        visOrder[nv++] = Math.min(Math.floor(dist * 16), 2 ** 31) * CHUNK_SPAN + c;
      }
      const vis = visOrder.subarray(0, nv).sort();
      stats.visibleChunks = nv;

      ns.fill(0);
      let deciding = 0;
      const { ids, start, rad: srad } = gr;
      const { hi, lo } = bands;
      const T = hi.length;
      const push = (l: number, a: number, b: number, flag: number) => {
        const list = levels[l]!.list;
        let n = ns[l]!;
        for (let x = a; x < b; x++) list[n++] = ids[x]! | flag;
        ns[l] = n;
      };
      for (let k = 0; k < nv; k++) {
        const c = vis[k]! % CHUNK_SPAN;
        const sc = scaleOf[gr.group[c]!]! * K;
        const dmin = visDmin[c]!;
        const dmax = visDmax[c]!;
        // An instance of radius r projects to r*sc/d pixels with d in [dmin, dmax].
        // It is surely in level l when that whole range lies between the band of
        // threshold l-1 and the band of threshold l. Radii decrease along the
        // chunk, so those instances form one run: find it by binary search and
        // copy it. The instances between runs go to every level they may be in,
        // and the vertex shader decides (lod.ts).
        const b = start[c + 1]!;
        let j = start[c]!;
        const whole = levelRange(bands, (gr.rmin[c]! * sc) / dmax, (gr.rmax[c]! * sc) / dmin);
        if ((whole & 0xff) === whole >> 8) {
          // every instance of the chunk in one level
          if (whole >> 8 < L) push(whole >> 8, j, b, 0);
          continue;
        }
        for (let l = 0; l <= T && j < b; l++) {
          const rTop = l === 0 ? Infinity : (lo[l - 1]! * dmin) / sc; // r <= rTop: under band l-1
          const rBot = l === T ? 0 : (hi[l]! * dmax) / sc; // r >= rBot: over band l
          const s0 = firstAtMost(srad, j, b, rTop);
          if (s0 > j) {
            const range = levelRange(bands, (srad[s0 - 1]! * sc) / dmax, (srad[j]! * sc) / dmin);
            const top = Math.min(range >> 8, L - 1);
            for (let x = range & 0xff; x <= top; x++) push(x, j, s0, DECIDE_FLAG);
            deciding += s0 - j;
          }
          const s1 = rBot > 0 ? firstBelow(srad, s0, b, rBot) : b;
          if (s1 > s0 && l < L) push(l, s0, s1, 0);
          j = Math.max(s0, s1);
        }
      }
      levels.forEach((l, i) => (l.n = ns[i]!));
      stats.deciding = deciding;
      finish();
    },
    restore() {
      full = true;
      for (const a of atlases) a?.invalidate();
    },
    bake(renderer) {
      atlases.forEach((a, i) => {
        if (!a || a.baked) return;
        const src = levelDefs[i]!.impostor?.source ?? firstMesh;
        if (!src) throw new Error(`instance set "${name}": an impostor level needs a mesh level or impostor.source`);
        a.bake(renderer, src, o.material, baseRadius * IMPOSTOR_MARGIN);
      });
    },
    dispose() {
      root.removeFromParent();
      for (const a of atlases) a?.dispose();
      for (const l of levels) l.geo.dispose();
      for (const m of owned) m.dispose();
      tex.dispose();
    },
  };

  function finish() {
    levels.forEach((l, i) => {
      stats.drawn[i] = l.n;
      l.geo.instanceCount = l.n;
      l.obj.visible = l.n > 0;
      if (l.n > 0) {
        l.attr.clearUpdateRanges();
        l.attr.addUpdateRange(0, l.n);
        l.attr.needsUpdate = true;
      }
    });
  }

  return set;
}
