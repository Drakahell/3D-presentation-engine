// Octahedral impostors: the 'impostor' LOD level of an InstanceSet draws one
// camera-facing quad per instance, textured from an atlas of the mesh seen from
// N x N directions spread over the sphere (octahedral layout, y up).
//
// The atlas holds albedo and object-space normals (not lit colour), so the
// impostor is lit at run time by the world's lights like the mesh — rotated
// instances, moving lights and shadows stay right. Each pixel blends the four
// nearest views (bilinear over the octahedral grid), each read where the ray
// through the pixel meets that view's plane, so turning around an object
// morphs between views instead of popping; what remains is smoothed by TAA
// and by the dithered cross-fade to the neighbouring LOD levels.
//
// Baked once (warm-up, or the first draw) from the level's source geometry
// with the set material's colour and albedo map; custom vertex or surface
// hooks are not baked. Engine materials only (world.mat: pbr.vert / pbr.frag
// with INSTANCE_IMPOSTOR).
//
// Mip levels are built per view, on the CPU, so that every view keeps to its
// own cell at every distance:
// - a view is a power of two in size, so each texel of level L averages a
//   block of one view only; the chain stops at 4 x 4 texels per view: below
//   that, a view's texels all average the middle of the object alike, the
//   silhouette has no shape left to keep (the coverage test turns the whole
//   view on or off), and further down whole views mix;
// - albedo and normal are premultiplied by coverage and box-filtered, so no
//   colour bleeds in from empty texels (the shader divides by coverage), and no
//   edge dilation is needed;
// - coverage is preserved: the alpha test (coverage >= .5) of a blurred
//   silhouette shrinks it, thin parts first, so each view of each level is
//   scaled (all four channels of both textures: albedo and normal are the same
//   after the division) until the area that passes the test under bilinear
//   reconstruction matches the area of the full-size view;
// - the shader reads each view with an explicit LOD, clamped half a texel of
//   that level inside its cell (never a neighbour's texels), treats a ray that
//   leaves a view's frame as empty, and takes the neighbours across the
//   octahedral border from the mirrored side of the grid.
import {
  ClampToEdgeWrapping,
  DataTexture,
  DoubleSide,
  FloatType,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  RawShaderMaterial,
  RGBAFormat,
  Scene,
  Vector3,
  WebGLRenderTarget,
  type BufferGeometry,
  type Color,
  type ShaderMaterial,
  type Texture,
  type WebGLRenderer,
} from 'three';

export interface ImpostorOptions {
  /** Views per side of the octahedral grid (default 8: 64 views). */
  views?: number;
  /** Pixels per view (default 64; rounded to a power of two, 16..256). */
  size?: number;
}

export interface ImpostorAtlas {
  readonly views: number;
  /** Pixels per view at level 0 (a power of two). */
  readonly size: number;
  /** Mip levels (the last one has 4 x 4 texels per view). */
  readonly levels: number;
  /** Premultiplied albedo (rgb) and coverage (a). */
  readonly albedo: Texture;
  /** Object-space normal * 0.5 + 0.5, premultiplied by coverage. */
  readonly normal: Texture;
  readonly baked: boolean;
  /** The last bake, in ms: rendering the views and reading them back, building and uploading the mip chain. */
  readonly bakeMs: { render: number; mips: number };
  /** Render the views of `geometry` (each view frames a sphere of `radius`) with the colour and map of `material`. */
  bake(renderer: WebGLRenderer, geometry: BufferGeometry, material: ShaderMaterial, radius: number): void;
  /** Context lost: bake again before the next draw. */
  invalidate(): void;
  dispose(): void;
}

const BAKE_VERT = `precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelViewMatrix, projectionMatrix;
out vec3 vN;
out vec2 vUv;
void main() {
  vN = normal;
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}`;

const BAKE_FRAG = `precision highp float;
in vec3 vN;
in vec2 vUv;
uniform vec3 uColor;
#ifdef USE_MAP
uniform sampler2D tMap;
#endif
layout(location = 0) out vec4 oAlbedo;
layout(location = 1) out vec4 oNormal;
void main() {
  vec3 a = uColor;
#ifdef USE_MAP
  a *= texture(tMap, vUv).rgb;
#endif
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  oAlbedo = vec4(a, 1.);
  oNormal = vec4(n * .5 + .5, 1.);
}`;

/** Octahedral decode (y up) of p in [-1, 1]²: the direction of a grid cell. Same as impostor.glsl. */
export function octDecode(px: number, py: number, out = new Vector3()): Vector3 {
  let x = px;
  let z = py;
  const y = 1 - Math.abs(px) - Math.abs(py);
  if (y < 0) {
    const sx = x >= 0 ? 1 : -1;
    const sz = z >= 0 ? 1 : -1;
    const ox = (1 - Math.abs(z)) * sx;
    z = (1 - Math.abs(x)) * sz;
    x = ox;
  }
  return out.set(x, y, z).normalize();
}

/** Coverage samples per view side when finding a level's scale (at most). */
const SAMPLES_MAX = 32;

/** The k-th largest of a[0..n) (1-based k; reorders a): quickselect. */
function kthLargest(a: Float32Array, n: number, k: number): number {
  let lo = 0;
  let hi = n - 1;
  const want = k - 1; // index in descending order
  while (lo < hi) {
    const pivot = a[(lo + hi) >> 1]!;
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (a[i]! > pivot) i++;
      while (a[j]! < pivot) j--;
      if (i <= j) {
        const t = a[i]!;
        a[i++] = a[j]!;
        a[j--] = t;
      }
    }
    if (want <= j) hi = j;
    else if (want >= i) lo = i;
    else return a[want]!;
  }
  return a[want]!;
}

/** Coverage scale of a view: never below this (a blur that grows the area) nor above (a view that is nearly empty). */
const SCALE_MIN = 0.25;
const SCALE_MAX = 16;

/**
 * The mip chain of an atlas, built view by view (see the top of this file).
 * `albedo`, `normal`: level 0, RGBA, N * size texels square, coverage in the
 * albedo's alpha. Returns [albedo, normal] per level, log2(size) - 1 levels
 * (the last with 4 x 4 texels per view); level 0 is the input itself.
 */
export function buildImpostorMips(albedo: Float32Array, normal: Float32Array, N: number, size: number): [Float32Array, Float32Array][] {
  const levels = Math.max(1, Math.log2(size) - 1);
  const W0 = N * size;
  // level-0 coverage of each view: the fraction of its texels that pass the test
  const target = new Float64Array(N * N);
  for (let cj = 0; cj < N; cj++) {
    for (let ci = 0; ci < N; ci++) {
      let n = 0;
      for (let y = 0; y < size; y++) {
        const row = ((cj * size + y) * W0 + ci * size) * 4 + 3;
        for (let x = 0; x < size; x++) if (albedo[row + x * 4]! >= 0.5) n++;
      }
      target[cj * N + ci] = n / (size * size);
    }
  }
  const out: [Float32Array, Float32Array][] = [[albedo, normal]];
  let pa = albedo; // unscaled: each level filters the one above as it was
  let pn = normal;
  let field = new Float32Array(0);
  for (let L = 1; L < levels; L++) {
    const Wp = W0 >> (L - 1);
    const Wl = W0 >> L;
    const a = new Float32Array(Wl * Wl * 4);
    const nn = new Float32Array(Wl * Wl * 4);
    for (let y = 0; y < Wl; y++) {
      for (let x = 0; x < Wl; x++) {
        const o = (y * Wl + x) * 4;
        const i00 = (2 * y * Wp + 2 * x) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + Wp * 4;
        const i11 = i01 + 4;
        for (let c = 0; c < 4; c++) {
          a[o + c] = (pa[i00 + c]! + pa[i10 + c]! + pa[i01 + c]! + pa[i11 + c]!) * 0.25;
          nn[o + c] = (pn[i00 + c]! + pn[i10 + c]! + pn[i01 + c]! + pn[i11 + c]!) * 0.25;
        }
      }
    }
    // Per view: its coverage as the shader reconstructs it (bilinear, clamped to
    // the view), sampled 4 x 4 per texel, at most 32 x 32 per view (at the fine
    // levels, where the scale stays near 1, that is still one per texel); the
    // scale that makes the k-th largest sample reach .5 lets k samples pass, as at level 0.
    const n = size >> L; // texels per view side
    const m = Math.min(SAMPLES_MAX, n * 4); // samples per view side
    if (field.length < m * m) field = new Float32Array(m * m);
    const sa = a.slice();
    const sn = nn.slice();
    for (let cj = 0; cj < N; cj++) {
      for (let ci = 0; ci < N; ci++) {
        const k = Math.round(target[cj * N + ci]! * m * m);
        if (k === 0) continue;
        const ox = ci * n;
        const oy = cj * n;
        let f = 0;
        for (let sy = 0; sy < m; sy++) {
          const ty = Math.min(n - 1, Math.max(0, ((sy + 0.5) / m) * n - 0.5));
          const y0 = Math.floor(ty);
          const y1 = Math.min(n - 1, y0 + 1);
          const fy = ty - y0;
          const r0 = ((oy + y0) * Wl + ox) * 4 + 3;
          const r1 = ((oy + y1) * Wl + ox) * 4 + 3;
          for (let sx = 0; sx < m; sx++) {
            const tx = Math.min(n - 1, Math.max(0, ((sx + 0.5) / m) * n - 0.5));
            const x0 = Math.floor(tx);
            const x1 = Math.min(n - 1, x0 + 1);
            const fx = tx - x0;
            const top = a[r0 + x0 * 4]! * (1 - fx) + a[r0 + x1 * 4]! * fx;
            const bot = a[r1 + x0 * 4]! * (1 - fx) + a[r1 + x1 * 4]! * fx;
            field[f++] = top * (1 - fy) + bot * fy;
          }
        }
        const v = kthLargest(field, m * m, k);
        const s = v > 1e-6 ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, 0.5 / v)) : 1;
        if (s === 1) continue;
        for (let y = 0; y < n; y++) {
          const r = ((oy + y) * Wl + ox) * 4;
          for (let i = r; i < r + n * 4; i++) {
            sa[i] = sa[i]! * s;
            sn[i] = sn[i]! * s;
          }
        }
      }
    }
    out.push([sa, sn]);
    pa = a;
    pn = nn;
  }
  return out;
}

export function createImpostorAtlas(o: ImpostorOptions = {}): ImpostorAtlas {
  const N = Math.max(2, Math.min(16, Math.round(o.views ?? 8)));
  const size = 2 ** Math.round(Math.log2(Math.max(16, Math.min(256, o.size ?? 64))));
  const W = N * size;
  const levels = Math.log2(size) - 1;
  /** A sampled texture: float data stored as RGBA16F, the chain uploaded by hand. */
  const make = () => {
    const t = new DataTexture(null, W, W, RGBAFormat, FloatType);
    t.internalFormat = 'RGBA16F';
    t.generateMipmaps = false;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.wrapS = t.wrapT = ClampToEdgeWrapping;
    return t;
  };
  // Each bake makes new textures: three allocates a texture's levels once, at its first
  // upload, and after a context loss these may already have been bound empty.
  let albedo = make();
  let normal = make();
  let uploaded = false;
  let baked = false;
  const bakeMs = { render: 0, mips: 0 };
  const dir = new Vector3();
  const up = new Vector3();
  return {
    views: N,
    size,
    levels,
    get albedo() {
      return albedo;
    },
    get normal() {
      return normal;
    },
    bakeMs,
    get baked() {
      return baked;
    },
    bake(renderer, geometry, material, radius) {
      const t0 = performance.now();
      // level 0: every view rendered into a float target (freed again), read back
      const rt = new WebGLRenderTarget(W, W, {
        count: 2,
        type: HalfFloatType,
        depthBuffer: true,
        stencilBuffer: false,
        generateMipmaps: false,
        minFilter: NearestFilter,
        magFilter: NearestFilter,
      });
      const color = (material.uniforms.uColor?.value as Color | undefined) ?? null;
      const map = (material.uniforms.tMap?.value as Texture | null | undefined) ?? null;
      const mat = new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: BAKE_VERT,
        fragmentShader: BAKE_FRAG,
        defines: map ? { USE_MAP: '' } : {},
        uniforms: { uColor: { value: color ? color.clone() : new Vector3(1, 1, 1) }, tMap: { value: map } },
        side: DoubleSide,
      });
      const mesh = new Mesh(geometry, mat);
      mesh.frustumCulled = false;
      const scene = new Scene();
      scene.add(mesh);
      const R = radius;
      const cam = new OrthographicCamera(-R, R, R, -R, R * 0.01, R * 4);
      const prev = renderer.getRenderTarget();
      const prevAuto = renderer.autoClear;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const data = [new Float32Array(W * W * 4), new Float32Array(W * W * 4)] as const;
      try {
        renderer.autoClear = false;
        renderer.setRenderTarget(rt);
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, true, false);
        for (let j = 0; j < N; j++) {
          for (let i = 0; i < N; i++) {
            octDecode(((i + 0.5) / N) * 2 - 1, ((j + 0.5) / N) * 2 - 1, dir);
            // the same frame as impostorBasis() in impostor.glsl: y up unless looking along it
            if (Math.abs(dir.y) > 0.999) up.set(0, 0, 1);
            else up.set(0, 1, 0);
            cam.position.copy(dir).multiplyScalar(R * 2);
            cam.up.copy(up);
            cam.lookAt(0, 0, 0);
            cam.updateMatrixWorld();
            rt.viewport.set(i * size, j * size, size, size);
            rt.scissor.set(i * size, j * size, size, size);
            rt.scissorTest = true;
            renderer.setRenderTarget(rt); // applies the viewport and scissor
            renderer.render(scene, cam);
          }
        }
        rt.scissorTest = false;
        rt.viewport.set(0, 0, W, W);
        rt.scissor.set(0, 0, W, W);
        renderer.setRenderTarget(rt);
        // RGBA/FLOAT reads of a float colour buffer: EXT_color_buffer_float (gfx enables it)
        for (let k = 0; k < 2; k++) {
          gl.readBuffer(gl.COLOR_ATTACHMENT0 + k);
          gl.readPixels(0, 0, W, W, gl.RGBA, gl.FLOAT, data[k]);
        }
        gl.readBuffer(gl.COLOR_ATTACHMENT0);
      } finally {
        renderer.setRenderTarget(prev);
        renderer.autoClear = prevAuto;
        mat.dispose();
        rt.dispose();
      }
      const t1 = performance.now();
      const mips = buildImpostorMips(data[0], data[1], N, size);
      if (uploaded) {
        albedo.dispose();
        normal.dispose();
        albedo = make();
        normal = make();
      }
      uploaded = true;
      [albedo, normal].forEach((t, k) => {
        t.image = { data: mips[0]![k], width: W, height: W };
        t.mipmaps = mips.map((l, L) => ({ data: l[k], width: W >> L, height: W >> L }));
        t.needsUpdate = true;
        // upload now and let the arrays go (after a context loss the atlas bakes again)
        renderer.initTexture(t);
        t.mipmaps = [];
        t.image = { data: null, width: W, height: W };
      });
      bakeMs.render = t1 - t0;
      bakeMs.mips = performance.now() - t1;
      baked = true;
    },
    invalidate() {
      baked = false;
    },
    dispose() {
      albedo.dispose();
      normal.dispose();
    },
  };
}
