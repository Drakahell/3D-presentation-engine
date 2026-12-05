// Shadows of a world's first directional light (lights.ts): one depth map, or
// 2–3 cascades side by side in one atlas (CSM), sampled by shaderlib "shadow"
// (rotated Poisson PCF over hardware comparison).
//
//   world.shadows({ mode: 'static', size: 2048 });           // default: re-drawn only when it would change
//   world.shadows({ mode: 'csm', cascades: 3, distance: 300 });
//   mesh.castShadow = true;  rocks.castShadow = true;        // casters opt in, as in three
//
// The map is re-drawn only when something it shows changed — the light
// direction, the region (the casters' bounds, or the camera for cascades), or
// a caster: its transform, visibility, geometry, instance data (InstanceSet
// version), or a uniform its shaders read (shader animation re-draws every
// frame it moves). So a static scene renders its shadow once, a frame stays a
// pure function of the scene (seek and reverse are unaffected), and nothing
// needs to be told. `invalidate()` covers what cannot be seen from here (a
// render-target texture a caster's vertex shader reads).
//
// Casters draw with a depth variant of their material (same shaders, defined
// SHADOW_DEPTH, no colour). InstanceSets are culled and LOD-chosen for the
// light, sized by shadow-map texels; their 'points' level never casts.
import {
  Box3,
  LessEqualCompare,
  LinearFilter,
  Matrix4,
  MeshDepthMaterial,
  NoBlending,
  OrthographicCamera,
  RawShaderMaterial,
  RedFormat,
  ShaderMaterial,
  Sphere,
  Texture,
  Vector3,
  type Camera,
  type DepthTexture,
  type InstancedMesh,
  type IUniform,
  type Material,
  type BufferGeometry,
  type Mesh,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
  type Side,
} from 'three';
import type { Gfx, RenderTarget } from '../gfx/gfx';
import type { InstanceSet } from './instances';
import type { DirectionalLight } from './lights';

type V3 = readonly [number, number, number];

export interface ShadowOptions {
  /** 'static' (default): one map over the casters (or `bounds`); 'csm': cascades following the camera. */
  mode?: 'static' | 'csm';
  /** Texels per side of one map / cascade (default 2048). */
  size?: number;
  /** csm: 2 or 3 (default 3). */
  cascades?: number;
  /** csm: shadows end this far from the camera (default: camera far, at most 500). */
  distance?: number;
  /** csm: split placement, 0 uniform .. 1 logarithmic (default 0.6). */
  split?: number;
  /** csm: casters this far beyond a cascade towards the light still cast (default: the cascade's diameter). */
  reach?: number;
  /** static: the region the map covers, world units (default: bounds of the casters). */
  bounds?: { center: V3; radius: number };
  /**
   * static, automatic bounds: world units added around the casters, for what
   * their vertex shaders move beyond their geometry's bounds (default 0).
   */
  margin?: number;
  /** Depth bias and normal offset, in texels of the map (defaults 0.5 and 1.5). */
  bias?: number;
  normal?: number;
  /** Filter radius in texels (default 1.5). */
  softness?: number;
  /** 0..1: how dark full shadow is (1: no direct light). */
  strength?: number;
}

export interface Shadows {
  readonly mode: 'static' | 'csm';
  readonly size: number;
  readonly cascades: number;
  /** How many times the map has been drawn: a static scene draws it once. */
  readonly renders: number;
  /** The depth atlas (compare sampler). */
  readonly map: DepthTexture;
  /** Draw the map again at the next draw. */
  invalidate(): void;
  dispose(): void;
}

/** Engine side of a Shadows (world.ts). */
export interface ShadowsImpl extends Shadows {
  /** Before the world's draws, in render space. `sets`: the world's instance sets in `scene`. */
  render(scene: Scene, camera: PerspectiveCamera, sets: readonly InstanceSet[], light: DirectionalLight | undefined): void;
  /** Compile the depth variants of the casters (warm-up). */
  compile(scene: Scene): void;
}

/** Shadow uniforms with "no shadows"; shared by every material of a world. */
export function createShadowUniforms(): Record<string, IUniform> {
  return {
    tShadow: { value: null },
    uShadowCascades: { value: 0 },
    uShadowMatrix: { value: [new Matrix4(), new Matrix4(), new Matrix4()] },
    uShadowSplits: { value: new Vector3(1e30, 1e30, 1e30) },
    uShadowBias: { value: new Vector3() },
    uShadowNormal: { value: new Vector3() },
    uShadowTexel: { value: [0, 0] },
    uShadowSoftness: { value: 1.5 },
    uShadowStrength: { value: 1 },
    uShadowView: { value: new Matrix4() },
  };
}

const BIAS = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

// ---------- depth variants ----------

const variants = new WeakMap<Material, Material>();
const builtinDepth = new Map<Side, MeshDepthMaterial>();

const definesKey = (d: Record<string, unknown> | undefined) =>
  d
    ? Object.keys(d)
        .sort()
        .map((k) => `${k}=${String(d[k])}`)
        .join(';')
    : '';

/** The material a caster draws with into the shadow map. */
function depthOf(m: Material): Material {
  const sm = m as ShaderMaterial;
  if (!sm.isShaderMaterial) {
    let d = builtinDepth.get(m.side);
    if (!d) builtinDepth.set(m.side, (d = new MeshDepthMaterial({ side: m.side })));
    return d;
  }
  let v = variants.get(m) as ShaderMaterial | undefined;
  if (!v) {
    v = (m as RawShaderMaterial).isRawShaderMaterial ? new RawShaderMaterial() : new ShaderMaterial();
    v.name = `${m.name || m.type}:shadow`;
    v.uniforms = sm.uniforms; // one set of values: the caster's own
    v.colorWrite = false;
    v.blending = NoBlending;
    v.transparent = false;
    v.userData.shadowVariant = true;
    variants.set(m, v);
  }
  // follow the source: hot reload, defines added later (world.instances), side
  const want = { ...sm.defines, SHADOW_DEPTH: '' };
  if (
    v.vertexShader !== sm.vertexShader ||
    v.fragmentShader !== sm.fragmentShader ||
    v.glslVersion !== sm.glslVersion ||
    definesKey(v.defines) !== definesKey(want)
  ) {
    v.vertexShader = sm.vertexShader;
    v.fragmentShader = sm.fragmentShader;
    v.glslVersion = sm.glslVersion;
    v.defines = want;
    v.needsUpdate = true;
  }
  v.side = sm.side;
  v.uniforms = sm.uniforms;
  return v;
}

const isDrawable = (o: Object3D) => (o as Mesh).isMesh === true;

// ---------- change detection ----------
//
// Every draw the casters' state is written into one buffer, compared with what
// the buffer held (the last state) value by value as it is written: no arrays
// are built and nothing is allocated per frame. Objects carry their transform
// and the ids of their geometry and material; each distinct geometry and
// material of the pass is described once after them (a material shared by
// 10 000 meshes costs one uniform snapshot, not 10 000).

const ids = new WeakMap<object, number>();
let nextId = 1;
const idOf = (o: object) => {
  let i = ids.get(o);
  if (i === undefined) ids.set(o, (i = nextId++));
  return i;
};

/** Signature writer: overwrites the last state in place and notes the first difference. */
class Signature {
  private buf = new Float64Array(4096);
  private n = 0;
  private last = -1;
  private diff = false;
  begin(): void {
    this.n = 0;
    this.diff = false;
  }
  push(x: number): void {
    if (this.n === this.buf.length) {
      const b = new Float64Array(this.buf.length * 2);
      b.set(this.buf);
      this.buf = b;
    }
    const y = this.buf[this.n]!;
    if (!this.diff && y !== x && !(x !== x && y !== y)) this.diff = true;
    this.buf[this.n++] = x;
  }
  pushAll(a: ArrayLike<number>): void {
    for (let i = 0; i < a.length; i++) this.push(a[i]!);
  }
  /** True when this state differs from the last one. */
  end(): boolean {
    const changed = this.diff || this.n !== this.last;
    this.last = this.n;
    return changed;
  }
}

/** Uniform names that can change a material's coverage in the map. */
const readCache = new WeakMap<Material, { version: number; names: string[] }>();
function readUniforms(m: ShaderMaterial, skip: ReadonlySet<IUniform>): string[] {
  const c = readCache.get(m);
  if (c && c.version === m.version) return c.names;
  const src = `${m.vertexShader}\n${m.fragmentShader}`;
  // engine materials list what can change their coverage (materials.ts); others: every uniform their shaders mention
  const listed = m.userData.depthUniforms as string[] | undefined;
  const names = Object.keys(m.uniforms).filter((n) => {
    const u = m.uniforms[n]!;
    if (skip.has(u) || n.startsWith('uInstance') || n === 'tInstances') return false; // world-wide light, per-draw set values
    return listed ? listed.includes(n) : new RegExp(`\\b${n}\\b`).test(src);
  });
  readCache.set(m, { version: m.version, names });
  return names;
}

type Valued = {
  isColor?: boolean;
  isVector2?: boolean;
  isVector3?: boolean;
  isVector4?: boolean;
  isQuaternion?: boolean;
  isMatrix3?: boolean;
  isMatrix4?: boolean;
  r: number;
  g: number;
  b: number;
  x: number;
  y: number;
  z: number;
  w: number;
  elements: ArrayLike<number>;
};

function pushValue(s: Signature, v: unknown, depth = 0): void {
  if (v === null || v === undefined) s.push(-1.5e308);
  else if (typeof v === 'number') s.push(v);
  else if (typeof v === 'boolean') s.push(v ? 1 : 0);
  else if (v instanceof Texture) {
    s.push(idOf(v));
    s.push(v.version);
  } else if (ArrayBuffer.isView(v)) {
    const a = v as unknown as ArrayLike<number>;
    s.push(a.length);
    s.pushAll(a);
  } else if (Array.isArray(v)) {
    s.push(v.length);
    if (depth < 3) for (const x of v) pushValue(s, x, depth + 1);
  } else {
    const o = v as Valued;
    if (o.isColor) {
      s.push(o.r);
      s.push(o.g);
      s.push(o.b);
    } else if (o.isVector2) {
      s.push(o.x);
      s.push(o.y);
    } else if (o.isVector3) {
      s.push(o.x);
      s.push(o.y);
      s.push(o.z);
    } else if (o.isVector4 || o.isQuaternion) {
      s.push(o.x);
      s.push(o.y);
      s.push(o.z);
      s.push(o.w);
    } else if (o.isMatrix3 || o.isMatrix4) s.pushAll(o.elements);
    else s.push(idOf(v as object));
  }
}

function pushMaterial(s: Signature, m: Material, skip: ReadonlySet<IUniform>): void {
  s.push(idOf(m));
  s.push(m.version);
  s.push(m.side);
  s.push(m.visible ? 1 : 0);
  s.push(m.alphaTest);
  const sm = m as ShaderMaterial;
  if (!sm.isShaderMaterial) return;
  for (const n of readUniforms(sm, skip)) pushValue(s, sm.uniforms[n]!.value);
}

function pushGeometry(s: Signature, g: BufferGeometry): void {
  s.push(g.id);
  s.push(g.index ? g.index.version : -1);
  s.push(g.drawRange.start);
  s.push(g.drawRange.count);
  for (const k in g.attributes) {
    const a = g.attributes[k]! as { version?: number; data?: { version: number } };
    s.push(a.version ?? a.data?.version ?? -1);
  }
}

// ---------- shadows ----------

export function createShadows(gfx: Gfx, uniforms: Record<string, IUniform>, skip: ReadonlySet<IUniform>, o: ShadowOptions = {}): ShadowsImpl {
  const mode = o.mode ?? 'static';
  const size = Math.max(64, Math.floor(o.size ?? 2048));
  const n = mode === 'csm' ? Math.max(2, Math.min(3, Math.floor(o.cascades ?? 3))) : 1;
  const max = gfx.renderer.capabilities.maxTextureSize;
  if (size * n > max) throw new Error(`world.shadows: ${n} x ${size} texels exceed the ${max} texture limit`);
  const target: RenderTarget = gfx.target({ width: size * n, height: size, depthTexture: true, label: 'shadow map' });
  target.texture.format = RedFormat; // colour is never written: one byte per texel
  const map = target.depthTexture!;
  map.compareFunction = LessEqualCompare;
  map.minFilter = map.magFilter = LinearFilter;
  map.name = 'world:shadow';

  const cams = Array.from({ length: n }, () => new OrthographicCamera(-1, 1, 1, -1, 0, 2));
  const L = new Vector3();
  const up = new Vector3();
  const tmp = new Vector3();
  const center = new Vector3();
  const fwd = new Vector3();
  const box = new Box3();
  const box2 = new Box3();
  const sphere = new Sphere();
  const mat = new Matrix4();
  const ndc = new Vector3();
  const radii = [0, 0, 0];
  const depths = [0, 0, 0];
  const sig = new Signature();
  const passMats = new Set<Material>();
  const passGeos = new Set<BufferGeometry>();
  let invalid = true;
  let renders = 0;

  const u = uniforms;
  u.uShadowCascades!.value = 0; // until the first draw
  (u.uShadowTexel!.value as number[])[0] = 1 / (size * n);
  (u.uShadowTexel!.value as number[])[1] = 1 / size;
  u.uShadowSoftness!.value = o.softness ?? 1.5;
  u.uShadowStrength!.value = o.strength ?? 1;

  /** Point a light camera along -L at `c`, `r` around it, `back` units of depth behind towards the light. */
  const aim = (cam: OrthographicCamera, c: Vector3, r: number, back: number, snap: boolean) => {
    up.set(0, 1, 0);
    if (Math.abs(L.y) > 0.99) up.set(1, 0, 0);
    cam.up.copy(up);
    cam.position.copy(c);
    cam.lookAt(tmp.copy(c).sub(L));
    cam.updateMatrixWorld();
    if (snap) {
      // move the centre to whole texels in light space: the cascade does not shimmer as the camera moves
      const texel = (2 * r) / size;
      ndc.copy(c).applyMatrix4(cam.matrixWorldInverse);
      const dx = Math.round(ndc.x / texel) * texel - ndc.x;
      const dy = Math.round(ndc.y / texel) * texel - ndc.y;
      tmp.set(dx, dy, 0).transformDirection(cam.matrixWorld).multiplyScalar(Math.hypot(dx, dy));
      c.add(tmp);
    }
    cam.position.copy(c).addScaledVector(L, r + back);
    cam.lookAt(tmp.copy(c).sub(L));
    Object.assign(cam, { left: -r, right: r, top: r, bottom: -r, near: 0, far: 2 * r + back });
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  };

  /** Bounds of everything that casts (render space). */
  const casterBounds = (scene: Scene, sets: readonly InstanceSet[]): Sphere => {
    box.makeEmpty();
    scene.traverseVisible((obj) => {
      if (!isDrawable(obj) || !obj.castShadow || obj.userData.instanceLevel) return;
      const im = obj as InstancedMesh;
      if (im.isInstancedMesh) {
        im.computeBoundingBox();
        box2.copy(im.boundingBox!);
      } else {
        const g = (obj as Mesh).geometry;
        if (!g.boundingBox) g.computeBoundingBox();
        box2.copy(g.boundingBox!);
      }
      box.union(box2.applyMatrix4(obj.matrixWorld));
    });
    for (const s of sets) {
      if (!s.castShadow || !s.visible || s.count === 0) continue;
      s.bounds(box2);
      const gs = s.groups.length ? s.groups : [null];
      for (const g of gs) {
        mat.copy(s.root.matrixWorld);
        if (g) mat.multiply(g.matrix);
        box.union(box2.clone().applyMatrix4(mat));
      }
    }
    if (box.isEmpty()) return sphere.set(center.set(0, 0, 0), 1);
    return box.getBoundingSphere(sphere);
  };

  const pushCaster = (obj: Object3D) => {
    if (!isDrawable(obj) || !obj.castShadow || obj.userData.instanceLevel) return;
    const m = obj as Mesh;
    sig.push(obj.id);
    sig.pushAll(obj.matrixWorld.elements);
    sig.push(m.geometry.id);
    passGeos.add(m.geometry);
    const im = obj as InstancedMesh;
    if (im.isInstancedMesh) {
      sig.push(im.count);
      sig.push(im.instanceMatrix.version);
    }
    const mat = m.material;
    if (Array.isArray(mat)) {
      sig.push(mat.length);
      for (const x of mat) {
        sig.push(idOf(x));
        passMats.add(x);
      }
    } else {
      sig.push(idOf(mat));
      passMats.add(mat);
    }
  };

  /** Write the state the map depends on; true when it differs from the last draw's. */
  const changed = (scene: Scene, camera: PerspectiveCamera, sets: readonly InstanceSet[]): boolean => {
    sig.begin();
    passMats.clear();
    passGeos.clear();
    sig.push(L.x);
    sig.push(L.y);
    sig.push(L.z);
    if (mode === 'csm') {
      sig.pushAll(camera.matrixWorld.elements);
      sig.pushAll(camera.projectionMatrix.elements);
    }
    scene.traverseVisible(pushCaster);
    for (const set of sets) {
      if (!set.castShadow) continue;
      let vis = set.visible;
      for (let p: Object3D | null = set.root; p && vis; p = p.parent) vis = p.visible;
      sig.push(idOf(set));
      sig.push(vis ? 1 : 0);
      sig.push(set.version);
      sig.push(set.count);
      sig.push(set.detail);
      if (!vis) continue;
      sig.pushAll(set.root.matrixWorld.elements);
      for (const g of set.groups) {
        g.updateMatrix();
        sig.pushAll(g.matrix.elements);
      }
      for (const c of set.root.children) {
        const m = (c as Mesh).material;
        if (m && !Array.isArray(m)) passMats.add(m);
      }
    }
    for (const m of passMats) pushMaterial(sig, m, skip);
    for (const g of passGeos) pushGeometry(sig, g);
    return sig.end();
  };

  /** Fit the cascades (or the static map) and set their uniforms. */
  const fit = (scene: Scene, camera: PerspectiveCamera, sets: readonly InstanceSet[]) => {
    const splits = u.uShadowSplits!.value as Vector3;
    const bias = u.uShadowBias!.value as Vector3;
    const nb = u.uShadowNormal!.value as Vector3;
    const mats = u.uShadowMatrix!.value as Matrix4[];
    const biasT = o.bias ?? 0.5;
    const normalT = o.normal ?? 1.5;
    if (mode === 'static') {
      if (o.bounds) sphere.set(center.set(...o.bounds.center), o.bounds.radius);
      else casterBounds(scene, sets);
      center.copy(sphere.center);
      const r = (Math.max(sphere.radius, 1e-3) + (o.bounds ? 0 : Math.max(0, o.margin ?? 0))) * 1.01;
      aim(cams[0]!, center, r, 0, false);
      radii[0] = r;
      depths[0] = 2 * r;
      splits.set(1e30, 1e30, 1e30);
    } else {
      const near = camera.near;
      const far = Math.min(o.distance ?? Math.min(camera.far, 500), camera.far);
      const lambda = o.split ?? 0.6;
      const tanY = Math.tan((camera.fov * Math.PI) / 360);
      const tanX = tanY * camera.aspect;
      const k2 = tanX * tanX + tanY * tanY;
      camera.getWorldDirection(fwd);
      let d0 = near;
      for (let c = 0; c < n; c++) {
        const t = (c + 1) / n;
        const d1 = lambda * near * Math.pow(far / near, t) + (1 - lambda) * (near + (far - near) * t);
        // smallest sphere around the slice d0..d1 of the view frustum (stable while the camera turns)
        let z = 0.5 * (d0 + d1) * (1 + k2);
        let r: number;
        if (z >= d1) {
          z = d1;
          r = d1 * Math.sqrt(k2);
        } else r = Math.sqrt((d1 - z) ** 2 + d1 * d1 * k2);
        r *= 1.02;
        center.copy(camera.position).addScaledVector(fwd, z);
        const back = o.reach ?? 2 * r;
        aim(cams[c]!, center, r, back, true);
        radii[c] = r;
        depths[c] = 2 * r + back;
        splits.setComponent(c, d1);
        d0 = d1;
      }
      for (let c = n; c < 3; c++) splits.setComponent(c, far);
    }
    for (let c = 0; c < n; c++) {
      const cam = cams[c]!;
      mats[c]!.multiplyMatrices(BIAS, cam.projectionMatrix).multiply(cam.matrixWorldInverse);
      const texel = (2 * radii[c]!) / size;
      bias.setComponent(c, (biasT * texel) / depths[c]!);
      nb.setComponent(c, normalT * texel);
    }
  };

  const draw = (scene: Scene, sets: readonly InstanceSet[]) => {
    const r = gfx.renderer;
    const shadowTex = u.tShadow!.value;
    u.tShadow!.value = null; // a caster's variant may sample it: never while drawing into it
    target.viewport.set(0, 0, size * n, size);
    r.setRenderTarget(target);
    r.clear(false, true, false);
    const swaps: [Mesh, Material | Material[], boolean][] = [];
    try {
      for (let c = 0; c < n; c++) {
        const cam = cams[c]!;
        for (const s of sets) if (s.castShadow) s.prepare(cam, size);
        scene.traverse((obj) => {
          if (!isDrawable(obj) && !(obj as { isPoints?: boolean }).isPoints && !(obj as { isLine?: boolean }).isLine && !(obj as { isSprite?: boolean }).isSprite) return;
          const m = obj as Mesh;
          swaps.push([m, m.material, m.visible]);
          if (!isDrawable(obj) || !obj.castShadow) {
            m.visible = false;
            return;
          }
          m.material = Array.isArray(m.material) ? m.material.map(depthOf) : depthOf(m.material);
        });
        target.viewport.set(c * size, 0, size, size);
        gfx.draw(scene, cam, target, { clear: false, label: `cascade ${c}` });
        for (const [m, mat0, vis] of swaps) {
          m.material = mat0;
          m.visible = vis;
        }
        swaps.length = 0;
      }
    } finally {
      for (const [m, mat0, vis] of swaps) {
        m.material = mat0;
        m.visible = vis;
      }
      target.viewport.set(0, 0, size * n, size);
      u.tShadow!.value = shadowTex;
    }
    renders++;
  };

  const shadows: ShadowsImpl = {
    mode,
    size,
    cascades: n,
    get renders() {
      return renders;
    },
    map,
    invalidate() {
      invalid = true;
    },
    render(scene, camera, sets, light) {
      if (!light) {
        u.uShadowCascades!.value = 0;
        return;
      }
      L.copy(light.direction).normalize();
      scene.updateMatrixWorld();
      camera.updateMatrixWorld();
      (u.uShadowView!.value as Matrix4).copy(camera.matrixWorldInverse);
      // always evaluated, so the stored state is this frame's even when invalidated
      const diff = changed(scene, camera, sets);
      if (invalid || diff) {
        gfx.profiler.push('world:shadow');
        try {
          fit(scene, camera, sets);
          draw(scene, sets);
        } finally {
          gfx.profiler.pop();
        }
        invalid = false;
      }
      u.tShadow!.value = map;
      u.uShadowCascades!.value = n;
    },
    compile(scene) {
      const swaps: [Mesh, Material | Material[]][] = [];
      scene.traverse((obj) => {
        if (!isDrawable(obj) || !obj.castShadow) return;
        const m = obj as Mesh;
        swaps.push([m, m.material]);
        m.material = Array.isArray(m.material) ? m.material.map(depthOf) : depthOf(m.material);
      });
      try {
        if (swaps.length) gfx.renderer.compile(scene, cams[0] as Camera);
      } finally {
        for (const [m, mat0] of swaps) m.material = mat0;
      }
    },
    dispose() {
      u.uShadowCascades!.value = 0;
      u.tShadow!.value = null;
      gfx.free(target);
    },
  };
  return shadows;
}
