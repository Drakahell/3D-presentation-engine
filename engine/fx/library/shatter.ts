// Shatter: the frame breaks into Voronoi cells, denser around an impact point
// (the 'point' handoff: A's, then B's; else a little off centre), and the
// shards burst towards the viewer and past them, revealing the next scene.
// Params: cells (default 42), seed, spread (logical units the shards fly
// outwards, default 700), mode 'burst' (A breaks away) or 'gather' (B's shards
// fly in from behind the viewer and lock together over A). Reverse: mirror
// (the shards fly back together) — a function of p throughout.
import { BufferAttribute, BufferGeometry, DoubleSide, GLSL3, Mesh, RawShaderMaterial, Scene, Sphere, Vector2, Vector3, Vector4 } from 'three';
import { rng } from '../../core/math';
import { polyArea, polyCentroid, polyClip } from '../geom';
import type { Vec2 } from '../handoff';
import type { TransitionDef } from '../transition';
import bgFrag from './shatter-bg.frag.glsl';
import frag from './shatter.frag.glsl';
import vert from './shatter.vert.glsl';

/** Voronoi cells of `n` sites over the visible area (+ margin), a share of them gathered around `at`. */
export function voronoiCells(view: { x0: number; y0: number; x1: number; y1: number }, at: Vec2, n: number, seed: number): Vec2[][] {
  const r = rng(seed);
  const pad = 4;
  const frame: Vec2[] = [
    [view.x0 - pad, view.y0 - pad],
    [view.x1 + pad, view.y0 - pad],
    [view.x1 + pad, view.y1 + pad],
    [view.x0 - pad, view.y1 + pad],
  ];
  const w = view.x1 - view.x0;
  const h = view.y1 - view.y0;
  const sites: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    if (i < n * 0.4) {
      // around the impact: radius grows with the index, so the finest shards are at its heart
      const a = r() * Math.PI * 2;
      const d = h * (0.03 + 0.35 * (i / (n * 0.4)) ** 1.3) * (0.6 + 0.4 * r());
      sites.push([at[0] + Math.cos(a) * d, at[1] + Math.sin(a) * d]);
    } else sites.push([view.x0 + r() * w, view.y0 + r() * h]);
  }
  const cells: Vec2[][] = [];
  for (let i = 0; i < n; i++) {
    let poly: Vec2[] = frame;
    const si = sites[i]!;
    for (let j = 0; j < n && poly.length; j++) {
      if (j === i) continue;
      const sj = sites[j]!;
      const mid: Vec2 = [(si[0] + sj[0]) / 2, (si[1] + sj[1]) / 2];
      poly = polyClip(poly, mid, [si[0] - sj[0], si[1] - sj[1]])[0];
    }
    if (poly.length >= 3 && polyArea(poly) > 1) cells.push(poly);
  }
  return cells;
}

function build(cells: Vec2[][], at: Vec2, seed: number): BufferGeometry {
  const r = rng(seed ^ 0x2c1b3c6d);
  let tris = 0;
  for (const s of cells) tris += s.length - 2;
  const pos = new Float32Array(tris * 6);
  const center = new Float32Array(tris * 6);
  const rand = new Float32Array(tris * 12);
  let maxDist = 1;
  for (const s of cells) {
    const c = polyCentroid(s);
    maxDist = Math.max(maxDist, Math.hypot(c[0] - at[0], c[1] - at[1]));
  }
  let v = 0;
  for (const s of cells) {
    const c = polyCentroid(s);
    const seeds = [r(), r(), r(), Math.hypot(c[0] - at[0], c[1] - at[1]) / maxDist];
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
  g.boundingSphere = new Sphere(new Vector3(), 1e6); // 2-component positions: no derived bounds; never culled
  return g;
}

export const shatter: TransitionDef = {
  id: 'shatter',
  dur: 1.8,
  needs: ['handoff:point', 'handoff:palette'],
  params: { cells: 42, seed: 5, spread: 700, mode: 'burst' },
  linked: { exit: [0, 0.4], enter: [0.3, 1] },
  create({ gfx, view }) {
    const scratch = gfx.target({ type: 'half', depth: true, samples: 4, label: 'shatter scratch' });
    const bg = gfx.pass(bgFrag, { tSrc: null, uLight: 1 }, { label: 'shatter.bg' });
    const uView = new Vector4();
    const uImpact = new Vector2();
    const uEdge = new Vector3(1, 0.95, 0.9);
    const material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: { tSrc: { value: null }, uK: { value: 0 }, uView: { value: uView }, uImpact: { value: uImpact }, uSpread: { value: 700 }, uEdge: { value: uEdge } },
      side: DoubleSide,
    });
    const mesh = new Mesh(new BufferGeometry(), material);
    mesh.frustumCulled = false;
    const scene = new Scene();
    scene.add(mesh);
    let built = '';
    return {
      render({ A, B, out, p, params, handoff }) {
        const pt = handoff.first('point', 'a', 'b')?.value;
        const at: Vec2 = [pt?.x ?? 1060, pt?.y ?? 480];
        const cells = Math.max(6, Math.min(160, Math.round(Number(params.cells) || 42)));
        const seed = Number(params.seed) || 0;
        const key = `${cells}:${seed}:${at[0].toFixed(1)}:${at[1].toFixed(1)}:${view.x0.toFixed(1)}:${view.y0.toFixed(1)}`;
        if (key !== built) {
          built = key;
          mesh.geometry.dispose();
          mesh.geometry = build(voronoiCells(view, at, cells, seed), at, seed);
        }
        const gather = params.mode === 'gather';
        const k = gather ? 1 - p : p;
        uView.set(view.x0, view.y0, view.w, view.h);
        uImpact.set(at[0], at[1]);
        const u = material.uniforms;
        u.tSrc.value = (gather ? B : A).texture;
        u.uK.value = k;
        u.uSpread.value = Number(params.spread ?? 700);
        const pal = handoff.first('palette', 'b', 'a')?.value.colors[0];
        if (pal) uEdge.set(pal[0], pal[1], pal[2]).multiplyScalar(1.5).addScalar(0.4);
        else uEdge.set(1, 0.95, 0.9);
        // what lies behind the shards: the other frame, lit up as they clear
        bg.uniforms.tSrc!.value = (gather ? A : B).texture;
        bg.uniforms.uLight!.value = 0.2 + 0.8 * Math.min(1, k * 1.3) ** 2;
        gfx.clear(scratch);
        bg.render(scratch);
        gfx.draw(scene, view.camera, scratch, { clear: false, label: 'shatter' });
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
