// Shared pieces of the stress scenes: a cheap lit material for instanced and
// plain meshes (one directional light + ambient, linear HDR out), deterministic
// placement, a scene shell (world + post chain + caption) and disposal.
import { createWorld, type PostChain, type PostPreset, type RenderTarget, type SceneContext, type SceneState, type World } from '@engine';
import { GLSL3, type Mesh, type Object3D, RawShaderMaterial, Vector3 } from 'three';

const VERT = `precision highp float;
in vec3 position;
in vec3 normal;
#ifdef INSTANCED
in mat4 instanceMatrix;
#endif
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform float uTime;
uniform float uSpin;
out vec3 vN;
out vec3 vW;
mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0., -s, 0., 1., 0., s, 0., c); }
void main() {
  mat4 m = modelMatrix;
#ifdef INSTANCED
  m = m * instanceMatrix;
#endif
  // per-object spin in the shader: animation without touching instance data
  vec3 origin = m[3].xyz;
  mat3 r = rotY(uTime * uSpin + origin.x * .37 + origin.z * .11);
  vec4 w = m * vec4(r * position, 1.);
  vW = w.xyz;
  vN = normalize(mat3(m) * (r * normal));
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = `precision highp float;
in vec3 vN;
in vec3 vW;
uniform vec3 uColor;
uniform vec3 uLight;
uniform vec3 uCam;
uniform float uFog;
out vec4 o;
void main() {
  vec3 n = normalize(vN);
  float d = max(dot(n, uLight), 0.);
  vec3 v = normalize(uCam - vW);
  float spec = pow(max(dot(reflect(-uLight, n), v), 0.), 32.) * .5;
  vec3 c = uColor * (.08 + d * 1.2) + spec;
  float fog = 1. - exp(-uFog * length(uCam - vW));
  o = vec4(mix(c, vec3(.004, .006, .012), fog), 1.);
}`;

export interface LitMaterial extends RawShaderMaterial {
  uniforms: {
    uTime: { value: number };
    uSpin: { value: number };
    uColor: { value: Vector3 };
    uLight: { value: Vector3 };
    uCam: { value: Vector3 };
    uFog: { value: number };
  };
}

export function lit(color: [number, number, number], o: { instanced?: boolean; spin?: number; fog?: number } = {}): LitMaterial {
  return new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERT,
    fragmentShader: FRAG,
    defines: o.instanced ? { INSTANCED: '' } : {},
    uniforms: {
      uTime: { value: 0 },
      uSpin: { value: o.spin ?? 0.4 },
      uColor: { value: new Vector3(...color) },
      uLight: { value: new Vector3(0.5, 0.8, 0.3).normalize() },
      uCam: { value: new Vector3() },
      uFog: { value: o.fog ?? 0 },
    },
  }) as LitMaterial;
}

/** Point in a disc of radius r and height h (deterministic). */
export function inDisc(r: () => number, radius: number, height: number, out: Vector3): Vector3 {
  const a = r() * Math.PI * 2;
  const d = radius * Math.sqrt(r());
  return out.set(Math.cos(a) * d, (r() - 0.5) * height, Math.sin(a) * d);
}

export function disposeTree(root: Object3D): void {
  root.traverse((o) => {
    const m = o as Mesh;
    m.geometry?.dispose();
    const mat = m.material;
    if (Array.isArray(mat)) for (const x of mat) x.dispose();
    else mat?.dispose();
  });
}

export interface Shell {
  world: World;
  /** Per-frame: time and camera uniforms of the given materials. */
  sync(s: SceneState, mats: readonly LitMaterial[]): void;
  /** world.draw -> post chain -> caption into out. */
  render(out: RenderTarget): void;
  dispose(): void;
}

export interface ShellOptions {
  /** Post params over the 'bench' preset; the chain knows the world (taa, ao, dof, motion blur). */
  post?: PostPreset;
  msaaEncode?: boolean;
  /** Draws over the HDR image before the chain (volumes, glows). */
  over?: (input: RenderTarget) => void;
  far?: number;
  /** MSAA samples of the world (default 4; 0 = off). */
  samples?: number;
  /** Clear colour of the world (linear RGBA; default near-black blue). */
  background?: [number, number, number, number];
}

/** A 3D stress scene: world (HDR MSAA x4) + 'bench' post chain + a small caption per beat. */
export function shell(ctx: SceneContext, captions: readonly string[], fov = 50, so: ShellOptions = {}): Shell & { chain: PostChain } {
  const world = createWorld(ctx.gfx, { fov, far: so.far ?? 5000, view: ctx.view, background: so.background ?? [0.004, 0.006, 0.012, 1], msaaEncode: so.msaaEncode, samples: so.samples });
  const chain = so.post ? ctx.post.chain('bench', so.post, { world }) : ctx.post.chain('bench');
  const blocks = captions.map((c) =>
    ctx.text.block(c, { font: 'mono', size: 22, x: 60, y: 1020, anchor: [0, 1], color: '#9fb0d0' }),
  );
  let beat = 0;
  return {
    world,
    chain,
    sync(s, mats) {
      beat = s.beat;
      for (const m of mats) {
        m.uniforms.uTime.value = s.t;
        m.uniforms.uCam.value.copy(world.camera.position);
      }
    },
    render(out) {
      world.draw();
      ctx.gfx.copy(world.target, chain.input);
      so.over?.(chain.input);
      chain.render(out);
      const b = blocks[Math.min(beat, blocks.length - 1)];
      if (b) ctx.text.draw(out, b);
    },
    dispose() {
      disposeTree(world.scene);
      world.dispose();
      chain.dispose();
    },
  };
}
