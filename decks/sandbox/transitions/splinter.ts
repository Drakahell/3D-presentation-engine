// Splinter: the leaving frame cracks around an impact point into convex
// shards (fx polyClip), which tumble away into depth — nearest the impact
// first — while the next scene comes up behind them. Shards catch a glint as
// they turn.
//
// Handoff: point (A side first, then B; fallback: slightly off centre).
// Reverse: 'own' — going back, the current frame shatters again (A = leaving).
// Params: cuts — radial cracks (default 9), seed.
import { polyArea, polyCentroid, polyClip, rng, type TransitionDef, type Vec2 } from '@engine';
import { BufferAttribute, BufferGeometry, DoubleSide, GLSL3, Mesh, RawShaderMaterial, Scene, Sphere, Vector2, Vector3, Vector4 } from 'three';
import bgFrag from './splinter-bg.frag.glsl';
import frag from './splinter.frag.glsl';
import vert from './splinter.vert.glsl';

function shatter(view: { x0: number; y0: number; x1: number; y1: number }, at: Vec2, cuts: number, seed: number): Vec2[][] {
  const r = rng(seed);
  const pad = 4;
  let pieces: Vec2[][] = [
    [
      [view.x0 - pad, view.y0 - pad],
      [view.x1 + pad, view.y0 - pad],
      [view.x1 + pad, view.y1 + pad],
      [view.x0 - pad, view.y1 + pad],
    ],
  ];
  // radial cracks through the impact point
  for (let i = 0; i < cuts; i++) {
    const a = (i / cuts) * Math.PI + (r() - 0.5) * (Math.PI / cuts) * 0.8;
    const n: Vec2 = [Math.cos(a), Math.sin(a)];
    pieces = pieces.flatMap((poly) => polyClip(poly, at, n).filter((p) => p.length));
  }
  // concentric-ish cracks: split shards across their radial direction, more often far out
  const out: Vec2[][] = [];
  const stack = pieces.map((p) => ({ p, depth: 0 }));
  while (stack.length) {
    const { p, depth } = stack.pop()!;
    const c = polyCentroid(p);
    const dist = Math.hypot(c[0] - at[0], c[1] - at[1]);
    const area = polyArea(p);
    if (depth >= 4 || area < 9000 + dist * 15) {
      out.push(p);
      continue;
    }
    const rad = Math.atan2(c[1] - at[1], c[0] - at[0]) + (r() - 0.5) * 0.9;
    const n: Vec2 = [Math.cos(rad), Math.sin(rad)];
    const shift = (r() - 0.5) * Math.sqrt(area) * 0.4;
    const [f, b] = polyClip(p, [c[0] + n[0] * shift, c[1] + n[1] * shift], n);
    for (const q of [f, b]) if (q.length) stack.push({ p: q, depth: depth + 1 });
  }
  return out;
}

function build(shards: Vec2[][], at: Vec2, seed: number): BufferGeometry {
  const r = rng(seed ^ 0x5bd1e995);
  let tris = 0;
  for (const s of shards) tris += s.length - 2;
  const pos = new Float32Array(tris * 3 * 2);
  const center = new Float32Array(tris * 3 * 2);
  const rand = new Float32Array(tris * 3 * 4);
  let maxDist = 1;
  for (const s of shards) {
    const c = polyCentroid(s);
    maxDist = Math.max(maxDist, Math.hypot(c[0] - at[0], c[1] - at[1]));
  }
  let v = 0;
  for (const s of shards) {
    const c = polyCentroid(s);
    const delay = Math.hypot(c[0] - at[0], c[1] - at[1]) / maxDist;
    const seeds = [r(), r(), r(), delay];
    for (let i = 1; i < s.length - 1; i++) {
      for (const p of [s[0]!, s[i]!, s[i + 1]!]) {
        pos.set(p, v * 2);
        center.set(c, v * 2);
        rand.set(seeds, v * 4);
        v++;
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 2));
  g.setAttribute('center', new BufferAttribute(center, 2));
  g.setAttribute('rand', new BufferAttribute(rand, 4));
  // three cannot derive bounds from 2-component positions; the mesh is never culled anyway
  g.boundingSphere = new Sphere(new Vector3(), 1e6);
  return g;
}

export const splinter: TransitionDef = {
  id: 'splinter',
  dur: 2,
  reverse: 'own',
  reverseScale: 0.7,
  // the crack lands as the frame breaks; going back ('own') it plays forwards again
  audio: { sound: 'crack', at: 0.1 },
  needs: ['handoff:point'],
  params: { cuts: 9, seed: 7 },
  linked: { exit: [0, 0.3], enter: [0.25, 1] },
  create({ gfx, view }) {
    const scratch = gfx.target({ type: 'half', depth: true, samples: 4 }); // MSAA: clean shard edges
    const bg = gfx.pass(bgFrag, { tB: null, p: 0 });
    const uView = new Vector4();
    const uImpact = new Vector2();
    const material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: { tA: { value: null }, tB: { value: null }, p: { value: 0 }, uView: { value: uView }, uImpact: { value: uImpact } },
      side: DoubleSide,
      depthTest: true,
      depthWrite: true,
    });
    const mesh = new Mesh(new BufferGeometry(), material);
    mesh.frustumCulled = false;
    const scene = new Scene();
    scene.add(mesh);
    let built = '';
    let params = { cuts: 9, seed: 7 };
    /** Impact point, read once per run: a point that moves mid-run must not re-crack the frame. */
    let at: Vec2 | null = null;

    return {
      start(info) {
        params = { cuts: Number(info.params.cuts) || 9, seed: Number(info.params.seed) || 7 };
        at = null; // latched on the first frame, when the handoff is readable
      },
      render({ A, B, out, p, handoff }) {
        if (!at) {
          const pt = handoff.first('point', 'a', 'b')?.value;
          at = [pt?.x ?? 1010, pt?.y ?? 500];
        }
        // Rebuild only for a new run or a resized frame.
        const key = `${params.cuts}:${params.seed}:${at[0]}:${at[1]}:${view.x0.toFixed(1)}:${view.y0.toFixed(1)}`;
        if (key !== built) {
          built = key;
          mesh.geometry.dispose();
          mesh.geometry = build(shatter(view, at, params.cuts, params.seed), at, params.seed);
        }
        uView.set(view.x0, view.y0, view.w, view.h);
        uImpact.set(at[0], at[1]);
        bg.uniforms.tB!.value = B.texture;
        bg.uniforms.p!.value = p;
        gfx.clear(scratch);
        bg.render(scratch);
        const u = material.uniforms;
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.p!.value = p;
        gfx.draw(scene, view.camera, scratch, { clear: false });
        gfx.copy(scratch, out);
      },
      dispose() {
        mesh.geometry.dispose();
        material.dispose();
        bg.dispose();
        gfx.free(scratch);
      },
    };
  },
};
