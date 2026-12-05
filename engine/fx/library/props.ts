// Props: geometry a transition draws itself, in front of (or around) the
// scenes — the pillar that crosses the lens in `occlusion`, the ring the
// camera flies through in `fly-through`. Any BufferGeometry works; a few
// shapes are built in, and a scene's own object ('mesh' handoff) can stand in.
// The layer is drawn by a camera the transition places to match the scene's
// (fov, aspect), into a half-resolution RGBA target (premultiplied, alpha =
// coverage) that the transition composites — the scenes' worlds are untouched.
import {
  BufferGeometry,
  CylinderGeometry,
  BoxGeometry,
  ExtrudeGeometry,
  GLSL3,
  Mesh,
  Path,
  PerspectiveCamera,
  RawShaderMaterial,
  Scene,
  Shape,
  TorusGeometry,
  Vector3,
} from 'three';
import type { Gfx, RenderTarget } from '../../gfx/gfx';

export type PropShape = 'pillar' | 'wall' | 'ring' | 'arch' | 'frame';
export const PROP_SHAPES: readonly PropShape[] = ['pillar', 'wall', 'ring', 'arch', 'frame'];

/** A built-in shape, about 1 unit across, centred, facing +z (openings along z). */
export function propGeometry(shape: PropShape): BufferGeometry {
  switch (shape) {
    case 'pillar':
      return new CylinderGeometry(0.5, 0.5, 1, 48, 1);
    case 'wall':
      return new BoxGeometry(1, 1, 0.15);
    case 'ring':
      return new TorusGeometry(0.5, 0.09, 32, 128);
    case 'arch': {
      // a gate: outer block with a round-topped opening
      const s = new Shape();
      s.moveTo(-0.5, -0.5).lineTo(0.5, -0.5).lineTo(0.5, 0.5).lineTo(-0.5, 0.5).lineTo(-0.5, -0.5);
      const h = new Path();
      h.moveTo(-0.3, -0.5).lineTo(0.3, -0.5).lineTo(0.3, 0.1).absarc(0, 0.1, 0.3, 0, Math.PI, false).lineTo(-0.3, -0.5);
      s.holes.push(h);
      return center(new ExtrudeGeometry(s, { depth: 0.18, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, curveSegments: 32 }));
    }
    case 'frame': {
      const s = new Shape();
      s.moveTo(-0.5, -0.5).lineTo(0.5, -0.5).lineTo(0.5, 0.5).lineTo(-0.5, 0.5).lineTo(-0.5, -0.5);
      const h = new Path();
      h.moveTo(-0.38, -0.38).lineTo(0.38, -0.38).lineTo(0.38, 0.38).lineTo(-0.38, 0.38).lineTo(-0.38, -0.38);
      s.holes.push(h);
      return center(new ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01, curveSegments: 4 }));
    }
  }
}

function center(g: BufferGeometry): BufferGeometry {
  g.computeBoundingBox();
  const c = g.boundingBox!.getCenter(new Vector3());
  g.translate(-c.x, -c.y, -c.z);
  g.computeVertexNormals();
  return g;
}

/** A geometry from a param: a BufferGeometry, a built-in shape name, else null. */
export function geometryParam(v: unknown): BufferGeometry | PropShape | null {
  if (v && typeof v === 'object' && (v as BufferGeometry).isBufferGeometry) return v as BufferGeometry;
  if (typeof v === 'string' && (PROP_SHAPES as readonly string[]).includes(v)) return v as PropShape;
  return null;
}

const VERT = `precision highp float;
in vec3 position;
in vec3 normal;
uniform mat4 modelViewMatrix, projectionMatrix;
uniform mat3 normalMatrix;
out vec3 vN;
out vec3 vV;
void main() {
  vec4 v = modelViewMatrix * vec4(position, 1.);
  vN = normalize(normalMatrix * normal);
  vV = -v.xyz;
  gl_Position = projectionMatrix * v;
}`;

// Lit in view space: a soft key from above left, a fill, a rim of `uRim`
// (the next scene's light, say), emission; display-referred out, premultiplied.
const FRAG = `precision highp float;
in vec3 vN;
in vec3 vV;
uniform vec3 uColor, uRim, uGlow;
out vec4 o;
void main() {
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(vV);
  vec3 l = normalize(vec3(-.5, .7, .6));
  float key = max(dot(n, l), 0.);
  float fill = .35 + .25 * n.y;
  float rim = pow(1. - max(dot(n, v), 0.), 3.);
  vec3 c = uColor * (key * .9 + fill * .35) + uRim * rim * .9 + uGlow;
  c = c / (1. + c);
  o = vec4(pow(c, vec3(1. / 2.2)), 1.);
}`;

export class PropLayer {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(35, 16 / 9, 0.02, 400);
  readonly mesh: Mesh;
  private readonly material: RawShaderMaterial;
  private readonly owned = new Map<PropShape, BufferGeometry>();
  private target: RenderTarget | null = null;

  constructor(
    private readonly gfx: Gfx,
    private readonly label: string,
  ) {
    this.material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uColor: { value: new Vector3(0.05, 0.05, 0.06) }, uRim: { value: new Vector3(0.5, 0.6, 0.8) }, uGlow: { value: new Vector3() } },
      side: 2, // DoubleSide: open shapes and scenes' meshes seen from inside
    });
    this.mesh = new Mesh(propGeometry('pillar'), this.material);
    this.owned.set('pillar', this.mesh.geometry);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  /** Draw this geometry (a shape name: built in and kept; a geometry: the caller's). */
  use(geo: BufferGeometry | PropShape): BufferGeometry {
    let g: BufferGeometry;
    if (typeof geo === 'string') {
      g = this.owned.get(geo) ?? propGeometry(geo);
      this.owned.set(geo, g);
    } else g = geo;
    this.mesh.geometry = g;
    return g;
  }

  /** Linear colours: base, rim light, emission. */
  look(color: readonly number[], rim: readonly number[], glow: readonly number[] = [0, 0, 0]): void {
    const u = this.material.uniforms;
    (u.uColor!.value as Vector3).set(color[0]!, color[1]!, color[2]!);
    (u.uRim!.value as Vector3).set(rim[0]!, rim[1]!, rim[2]!);
    (u.uGlow!.value as Vector3).set(glow[0]!, glow[1]!, glow[2]!);
  }

  /** Render the prop with `camera` as posed by the caller; aspect from `out`. Returns the layer. */
  render(out: RenderTarget): RenderTarget {
    this.target ??= this.gfx.target({ scale: 0.5, depth: true, samples: 4, label: this.label });
    this.camera.aspect = out.width / Math.max(1, out.height);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.mesh.updateMatrixWorld();
    this.gfx.draw(this.scene, this.camera, this.target, { color: [0, 0, 0, 0], label: this.label });
    return this.target;
  }

  dispose(): void {
    for (const g of this.owned.values()) g.dispose();
    this.owned.clear();
    this.material.dispose();
    if (this.target) this.gfx.free(this.target);
    this.target = null;
  }
}
