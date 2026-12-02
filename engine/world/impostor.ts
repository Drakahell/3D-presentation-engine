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
import {
  DoubleSide,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  OrthographicCamera,
  RawShaderMaterial,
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
  /** Pixels per view (default 64). */
  size?: number;
}

export interface ImpostorAtlas {
  readonly views: number;
  /** Premultiplied albedo (rgb) and coverage (a). */
  readonly albedo: Texture;
  /** Object-space normal * 0.5 + 0.5, premultiplied by coverage. */
  readonly normal: Texture;
  readonly baked: boolean;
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

export function createImpostorAtlas(o: ImpostorOptions = {}): ImpostorAtlas {
  const N = Math.max(2, Math.min(16, Math.round(o.views ?? 8)));
  const size = Math.max(16, Math.round(o.size ?? 64));
  const rt = new WebGLRenderTarget(N * size, N * size, {
    count: 2,
    type: HalfFloatType,
    depthBuffer: true,
    stencilBuffer: false,
    generateMipmaps: true,
    minFilter: LinearMipmapLinearFilter,
    magFilter: LinearFilter,
  });
  for (const t of rt.textures) {
    t.generateMipmaps = true;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
  }
  let baked = false;
  const dir = new Vector3();
  const up = new Vector3();
  return {
    views: N,
    albedo: rt.textures[0]!,
    normal: rt.textures[1]!,
    get baked() {
      return baked;
    },
    bake(renderer, geometry, material, radius) {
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
      rt.viewport.set(0, 0, N * size, N * size);
      rt.scissor.set(0, 0, N * size, N * size);
      rt.scissorTest = false;
      renderer.setRenderTarget(prev);
      renderer.autoClear = prevAuto;
      mat.dispose();
      baked = true;
    },
    invalidate() {
      baked = false;
    },
    dispose() {
      rt.dispose();
    },
  };
}
