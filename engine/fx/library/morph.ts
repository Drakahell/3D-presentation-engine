// Morph: what is in scene A becomes what is in scene B. Each side is a set of
// items — the first it gives of 'instances' (particles, an instance set: world
// positions), 'mesh' (its surface, sampled), 'particles' (stage positions),
// else a grid over its frame — and item k of A flies to a partner in B
// (paired by a seeded shuffle), so A's particles land on B's geometry. World
// items are projected with their own scene's camera every frame: the camera
// may move, the items follow. Colours: given, else taken from the side's
// frame. A function of p: mirror reverse, scrubbing, hurry.
// Params: max (items, default 40000), samples (points on a mesh, default
// 16000), grid (columns of the frame grid, default 160), seed, swirl, gain
// (brightness of the points).
import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FloatType,
  GLSL3,
  CustomBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Matrix4,
  NearestFilter,
  Points,
  RawShaderMaterial,
  RGBAFormat,
  Scene,
  Sphere,
  Vector3,
  Vector4,
} from 'three';
import { rng } from '../../core/math';
import type { View } from '../../gfx/view';
import type { HandoffReader, HandoffValues, Side } from '../handoff';
import type { TransitionDef } from '../transition';
import bgFrag from './morph-bg.frag.glsl';
import frag from './morph.frag.glsl';
import vert from './morph.vert.glsl';
import { hashInt } from './util';

const TEX_W = 1024;

/** One side's items, uploaded once per distinct source. */
interface Items {
  key: unknown;
  count: number;
  pos: DataTexture;
  col: DataTexture | null;
  /** 0: world, 1: stage. */
  mode: number;
  /** 0: from the frame, 1: linear colours, 2: display colours. */
  colMode: number;
  /** World items: model matrix and the world whose camera projects them. */
  matrix: Matrix4 | null;
  world: HandoffValues['instances']['world'] | null;
}

function floatTexture(n: number): DataTexture {
  const h = Math.max(1, Math.ceil(n / TEX_W));
  const t = new DataTexture(new Float32Array(TEX_W * h * 4), TEX_W, h, RGBAFormat, FloatType);
  t.minFilter = t.magFilter = NearestFilter;
  t.needsUpdate = true;
  return t;
}

/** Points on a mesh surface, area-weighted (object space; xyz + 0). */
export function sampleSurface(geo: HandoffValues['mesh']['geometry'], n: number, seed: number): Float32Array {
  const pos = geo.getAttribute('position');
  const idx = geo.index;
  const tris = idx ? idx.count / 3 : pos.count / 3;
  const vi = (t: number, k: number) => (idx ? idx.getX(t * 3 + k) : t * 3 + k);
  const cum = new Float64Array(tris);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  let total = 0;
  for (let t = 0; t < tris; t++) {
    a.fromBufferAttribute(pos, vi(t, 0));
    b.fromBufferAttribute(pos, vi(t, 1)).sub(a);
    c.fromBufferAttribute(pos, vi(t, 2)).sub(a);
    total += b.cross(c).length() / 2;
    cum[t] = total;
  }
  const out = new Float32Array(n * 4);
  const r = rng(seed ^ 0x51ed270b);
  for (let i = 0; i < n; i++) {
    const x = r() * total;
    let lo = 0;
    let hi = tris - 1;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (cum[m]! < x) lo = m + 1;
      else hi = m;
    }
    let u = r();
    let v = r();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    a.fromBufferAttribute(pos, vi(lo, 0));
    b.fromBufferAttribute(pos, vi(lo, 1));
    c.fromBufferAttribute(pos, vi(lo, 2));
    out[i * 4] = a.x + (b.x - a.x) * u + (c.x - a.x) * v;
    out[i * 4 + 1] = a.y + (b.y - a.y) * u + (c.y - a.y) * v;
    out[i * 4 + 2] = a.z + (b.z - a.z) * u + (c.z - a.z) * v;
  }
  return out;
}

export const morph: TransitionDef = {
  id: 'morph',
  dur: 2.6,
  needs: ['handoff:instances', 'handoff:mesh', 'handoff:particles'],
  params: { max: 40000, samples: 16000, grid: 160, seed: 11, swirl: 0.6, gain: 1 },
  linked: { exit: [0, 0.45], enter: [0.55, 1] },
  create({ gfx, view }) {
    const sides: Record<Side, Items | null> = { a: null, b: null };
    const blank = floatTexture(1);
    const uView = new Vector4();
    const vpA = new Matrix4();
    const vpB = new Matrix4();
    const material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        tPosA: { value: blank },
        tPosB: { value: blank },
        tColA: { value: blank },
        tColB: { value: blank },
        tImgA: { value: null },
        tImgB: { value: null },
        uModeA: { value: 1 },
        uModeB: { value: 1 },
        uColA: { value: 0 },
        uColB: { value: 0 },
        uVPA: { value: vpA },
        uVPB: { value: vpB },
        uPxA: { value: 1 },
        uPxB: { value: 1 },
        uView: { value: uView },
        uRes: { value: [1, 1] },
        uP: { value: 0 },
        uDefaultPx: { value: 2 },
        uSwirl: { value: 0.6 },
        uGain: { value: 1 },
      },
      // premultiplied 'over' with a little alpha held back: dense swarms read as
      // a solid of their own colour with a faint glow, not a white-out
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: OneFactor,
      blendDstAlpha: OneMinusSrcAlphaFactor,
      depthTest: false,
      depthWrite: false,
      transparent: true,
    });
    const geo = new BufferGeometry();
    geo.boundingSphere = new Sphere(new Vector3(), 1e6);
    const points = new Points(geo, material);
    points.frustumCulled = false;
    const scene = new Scene();
    scene.add(points);
    const bg = gfx.pass(bgFrag, { tA: null, tB: null, uA: 1, uB: 0 }, { label: 'morph.bg' });
    let pairKey = '';

    return {
      render({ A, B, out, p, params, handoff }) {
        const max = Math.max(256, Math.min(200000, Math.round(Number(params.max) || 40000)));
        const seed = Number(params.seed) || 0;
        const a = (sides.a = items(view, handoff, 'a', sides.a, params, seed, max));
        const b = (sides.b = items(view, handoff, 'b', sides.b, params, seed + 1, max));
        const n = Math.min(max, Math.max(a.count, b.count));
        const k = `${a.count}:${b.count}:${n}:${seed}`;
        if (k !== pairKey) {
          pairKey = k;
          pairUp(geo, a.count, b.count, n, seed);
        }
        const u = material.uniforms;
        for (const [s, it, vp, tag] of [['a', a, vpA, 'A'], ['b', b, vpB, 'B']] as const) {
          u[`tPos${tag}`]!.value = it.pos;
          u[`tCol${tag}`]!.value = it.col ?? blank;
          u[`uMode${tag}`]!.value = it.mode;
          u[`uCol${tag}`]!.value = it.colMode;
          u[`tImg${tag}`]!.value = (s === 'a' ? A : B).texture;
          if (it.world) {
            const cam = it.world.camera;
            cam.updateMatrixWorld();
            vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
            if (it.matrix) vp.multiply(it.matrix);
            u[`uPx${tag}`]!.value = (cam.projectionMatrix.elements[5]! * out.height) / 2;
          }
        }
        uView.set(view.x0, view.y0, view.w, view.h);
        u.uRes.value = [out.width, out.height];
        u.uP.value = p;
        u.uDefaultPx.value = Math.max(1, (1.6 * out.height) / 1080);
        u.uSwirl.value = Number(params.swirl ?? 0.6);
        u.uGain.value = Number(params.gain ?? 1);
        const sm = (x: number, e0: number, e1: number) => {
          const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
          return t * t * (3 - 2 * t);
        };
        bg.uniforms.tA!.value = A.texture;
        bg.uniforms.tB!.value = B.texture;
        bg.uniforms.uA!.value = 1 - sm(p, 0.08, 0.42);
        bg.uniforms.uB!.value = sm(p, 0.62, 0.96);
        bg.render(out);
        gfx.draw(scene, view.camera, out, { clear: false, label: 'morph' });
      },
      dispose() {
        for (const s of [sides.a, sides.b]) {
          s?.pos.dispose();
          s?.col?.dispose();
        }
        blank.dispose();
        geo.dispose();
        material.dispose();
        bg.dispose();
      },
    };
  },
};

/** Pair item k with A's item k mod nA and a shuffled B item; one vertex per item. */
function pairUp(geo: BufferGeometry, nA: number, nB: number, n: number, seed: number): void {
  const perm = new Uint32Array(nB);
  for (let i = 0; i < nB; i++) perm[i] = i;
  const r = rng(seed ^ 0x6a09e667);
  for (let i = nB - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const t = perm[i]!;
    perm[i] = perm[j]!;
    perm[j] = t;
  }
  const pair = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) {
    pair[k * 4] = k % nA;
    pair[k * 4 + 1] = perm[k % nB]!;
    pair[k * 4 + 2] = (hashInt(k * 2 + seed) & 0xffff) / 0xffff;
    pair[k * 4 + 3] = (hashInt(k * 2 + 1 + seed) & 0xffff) / 0xffff;
  }
  geo.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
  geo.setAttribute('pair', new BufferAttribute(pair, 4));
  geo.setDrawRange(0, n);
}

const nonEmpty = <T extends { count: number }>(x: T | null): T | null => (x && x.count > 0 ? x : null);

/** The items a side gives (cached by their source), else a grid over its frame. */
function items(view: View, handoff: HandoffReader, side: Side, prev: Items | null, params: Record<string, unknown>, seed: number, max: number): Items {
  const inst = nonEmpty(handoff.get('instances', side));
  const mesh = inst ? null : handoff.get('mesh', side);
  const parts = inst || mesh ? null : nonEmpty(handoff.get('particles', side));
  const grid = Math.max(16, Math.min(400, Math.round(Number(params.grid) || 160)));
  const samples = Math.max(64, Math.min(max, Math.round(Number(params.samples) || 16000)));
  const key = inst ? inst.positions : mesh ? `${mesh.geometry.uuid}:${samples}:${seed}` : parts ? parts.positions : `grid:${grid}:${view.x0.toFixed(1)}:${view.y0.toFixed(1)}`;
  const keyN = inst ? inst.count : parts ? parts.count : 0;
  if (prev && prev.key === key && (keyN === 0 || prev.count === Math.min(keyN, max))) {
    if (inst) prev.matrix = inst.matrix ?? null;
    if (mesh) prev.matrix = mesh.matrix ?? null;
    prev.world = inst?.world ?? mesh?.world ?? null;
    return prev;
  }
  prev?.pos.dispose();
  prev?.col?.dispose();
  let count: number;
  let pos: DataTexture;
  let col: DataTexture | null = null;
  let colMode = 0;
  let mode = 0;
  if (inst) {
    count = Math.min(inst.count, max);
    pos = floatTexture(count);
    const d = pos.image.data as Float32Array;
    const st = inst.stride ?? 3;
    for (let i = 0; i < count; i++) {
      d[i * 4] = inst.positions[i * st]!;
      d[i * 4 + 1] = inst.positions[i * st + 1]!;
      d[i * 4 + 2] = inst.positions[i * st + 2]!;
      d[i * 4 + 3] = inst.sizes ? inst.sizes[i]! : 0;
    }
    if (inst.colors) {
      col = floatTexture(count);
      const c = col.image.data as Float32Array;
      for (let i = 0; i < count; i++) c.set([inst.colors[i * 3]!, inst.colors[i * 3 + 1]!, inst.colors[i * 3 + 2]!, 1], i * 4);
      colMode = 1;
    }
  } else if (mesh) {
    count = samples;
    pos = floatTexture(count);
    (pos.image.data as Float32Array).set(sampleSurface(mesh.geometry, count, seed));
    if (mesh.color) {
      col = floatTexture(count);
      const c = col.image.data as Float32Array;
      for (let i = 0; i < count; i++) c.set([mesh.color[0], mesh.color[1], mesh.color[2], 1], i * 4);
      colMode = 1;
    }
  } else if (parts) {
    mode = 1;
    count = Math.min(parts.count, max);
    pos = floatTexture(count);
    const d = pos.image.data as Float32Array;
    for (let i = 0; i < count; i++) {
      d[i * 4] = parts.positions[i * 2]!;
      d[i * 4 + 1] = parts.positions[i * 2 + 1]!;
    }
    if (parts.colors) {
      col = floatTexture(count);
      const c = col.image.data as Float32Array;
      for (let i = 0; i < count; i++) c.set([parts.colors[i * 3]!, parts.colors[i * 3 + 1]!, parts.colors[i * 3 + 2]!, 1], i * 4);
      colMode = 2;
    }
  } else {
    // the frame itself as a grid of points (colours picked from it)
    mode = 1;
    const rows = Math.max(1, Math.round((grid * view.h) / view.w));
    count = Math.min(max, grid * rows);
    pos = floatTexture(count);
    const d = pos.image.data as Float32Array;
    const cell = view.w / grid;
    for (let i = 0; i < count; i++) {
      const x = i % grid;
      const y = Math.floor(i / grid);
      d[i * 4] = view.x0 + (x + 0.5) * cell;
      d[i * 4 + 1] = view.y0 + ((y + 0.5) * view.h) / rows;
      d[i * 4 + 3] = cell * 0.45;
    }
  }
  return {
    key,
    count,
    pos,
    col,
    mode,
    colMode,
    matrix: inst?.matrix ?? mesh?.matrix ?? null,
    world: inst?.world ?? mesh?.world ?? null,
  };
}

