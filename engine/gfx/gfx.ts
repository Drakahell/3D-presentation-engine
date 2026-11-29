// Minimal graphics layer (stage 0): a three.js renderer on our own WebGL2
// context and a fullscreen-pass helper. Render targets, post-processing and
// quality control arrive in later stages.
import {
  BufferAttribute,
  BufferGeometry,
  GLSL3,
  Mesh,
  OrthographicCamera,
  RawShaderMaterial,
  Scene,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderer,
  type IUniform,
  type WebGLRenderTarget,
} from 'three';

const VERT = `precision highp float;
in vec2 position;
out vec2 vUv;
void main() { vUv = position * .5 + .5; gl_Position = vec4(position, 0., 1.); }`;

/** Prepended to every pass fragment shader. */
const FRAG_PROLOGUE = `precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 vUv;
out vec4 o;
uniform vec2 uRes;
uniform float uTime;
`;

export type Uniforms = Record<string, IUniform>;

export interface Pass {
  readonly uniforms: Uniforms;
  render(target?: WebGLRenderTarget | null): void;
  dispose(): void;
}

export interface Gfx {
  readonly renderer: WebGLRenderer;
  readonly gl: WebGL2RenderingContext;
  /** Drawing-buffer size in pixels. */
  readonly size: Readonly<Vector2>;
  resize(width: number, height: number): void;
  /** Fullscreen pass. `uniforms` values may be raw values or `{ value }`. */
  pass(fragment: string, uniforms?: Record<string, unknown>): Pass;
  dispose(): void;
}

export function createGfx(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext): Gfx {
  const renderer = new WebGLRenderer({ canvas, context: gl, antialias: false, alpha: false });
  renderer.autoClear = false;
  renderer.setPixelRatio(1); // we size the drawing buffer in pixels ourselves

  // One triangle covering the screen: no diagonal seam, fewer fragments than a quad.
  const triangle = new BufferGeometry();
  triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2));
  // three cannot derive bounds from 2-component positions; the pass is never culled anyway.
  triangle.boundingSphere = new Sphere(new Vector3(), 1e6);
  const camera = new OrthographicCamera();
  const size = new Vector2(2, 2);
  const passes = new Set<Pass>();

  function pass(fragment: string, extra: Record<string, unknown> = {}): Pass {
    const uniforms: Uniforms = { uRes: { value: new Vector2() }, uTime: { value: 0 } };
    for (const [k, v] of Object.entries(extra)) {
      uniforms[k] = v !== null && typeof v === 'object' && 'value' in v ? (v as IUniform) : { value: v };
    }
    const material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: VERT,
      fragmentShader: FRAG_PROLOGUE + fragment,
      uniforms,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new Mesh(triangle, material);
    mesh.frustumCulled = false;
    const scene = new Scene();
    scene.add(mesh);
    scene.matrixWorldAutoUpdate = false;

    const p: Pass = {
      uniforms,
      render(target = null) {
        (uniforms.uRes!.value as Vector2).set(target ? target.width : size.x, target ? target.height : size.y);
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
      },
      dispose() {
        material.dispose();
        passes.delete(p);
      },
    };
    passes.add(p);
    return p;
  }

  return {
    renderer,
    gl,
    size,
    resize(width, height) {
      size.set(width, height);
      renderer.setSize(width, height, false);
    },
    pass,
    dispose() {
      for (const p of [...passes]) p.dispose();
      triangle.dispose();
      renderer.dispose();
    },
  };
}
