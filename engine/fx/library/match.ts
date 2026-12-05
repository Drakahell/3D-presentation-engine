// Match geometry (a match cut that transforms): the subject of A and the
// subject of B are brought to the same place, size and composition, and the
// one turns into the other; the viewer finds the next scene around it.
//   1. Framing [0, 0.35]: A's camera moves to frame its subject centred at a
//      set size (`frame`, share of the frame height its radius spans), turning
//      onto it; B's camera starts from the same framing of its own subject
//      and leaves it in [0.65, 1]. Flat sides zoom onto their 2D subject.
//   2. Morph [0.3, 0.7]: both subjects as dense splats — points on a mesh's
//      surface (area-weighted), an instance set's items, or (no object: a flat
//      scene, a world with only a look target) a disc over the subject — each
//      coloured from its frame, so they first sit invisibly on A's object.
//      Points are paired by their place in the matched framing (sorted along a
//      Z-order curve), so the shape changes in place, whatever the topology
//      or vertex counts of the two objects: no correspondence is assumed.
//   3. The splats settle onto B's object and give way to its real pixels,
//      while A's surroundings dissolve into B's under them.
// The splat morph is the universal path; it is not a true surface morph (no
// shared topology is needed and none is built): shading comes from the frames.
// A function of p (mirror reverse). Handoffs: mesh, instances, camera, point, palette.
// Params: frame (0.3), samples (splats per side at full quality, 24000),
// bulge (0.06), target, radius, origin, seed, intensity, duration (2.4 s), ease.
import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DataTexture,
  FloatType,
  GLSL3,
  Matrix4,
  NearestFilter,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  Points,
  RawShaderMaterial,
  RGBAFormat,
  Scene,
  Sphere,
  Vector3,
} from 'three';
import { ease, rng } from '../../core/math';
import type { HandoffReader, Side } from '../handoff';
import type { TransitionDef, TransitionParams } from '../transition';
import { phase } from '../timeline';
import { copyPose, duration, eased, intensity, lookQuat, newPose, num, particleShare, steer, subject, subject2d, viewProj, type Pose, type Subject } from './cine';
import bgFrag from './match-bg.frag.glsl';
import frag from './match.frag.glsl';
import vert from './match.vert.glsl';
import { sampleSurface } from './morph';

const TEX_W = 1024;

interface Items {
  key: string;
  tex: DataTexture;
  /** 0 world, 1 uv. */
  mode: number;
  order: Uint32Array;
}

/** 10-bit interleave for a Z-order key. */
function part(x: number): number {
  x &= 0x3ff;
  x = (x | (x << 16)) & 0x030000ff;
  x = (x | (x << 8)) & 0x0300f00f;
  x = (x | (x << 4)) & 0x030c30c3;
  x = (x | (x << 2)) & 0x09249249;
  return x;
}
const morton = (x: number, y: number) => part(x) | (part(y) << 1);

export const match: TransitionDef = {
  id: 'match',
  dur: duration(2.4),
  params: { frame: 0.3, samples: 24000, bulge: 0.06, seed: 0, intensity: 1 },
  needs: ['handoff:mesh', 'handoff:instances', 'handoff:camera', 'handoff:point'],
  linked: { exit: [0, 0.6], enter: [0.4, 1] },
  create({ gfx, fx }) {
    const bg = gfx.pass(bgFrag, { tA: null, tB: null, uXfA: [0.5, 0.5, 1], uXfB: [0.5, 0.5, 1], uMix: 0 }, { label: 'match.bg' });
    const blank = new DataTexture(new Float32Array(4), 1, 1, RGBAFormat, FloatType);
    blank.needsUpdate = true;
    const material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        tPosA: { value: blank },
        tPosB: { value: blank },
        tA: { value: null },
        tB: { value: null },
        uModeA: { value: 1 },
        uModeB: { value: 1 },
        uVPA: { value: new Matrix4() },
        uVPB: { value: new Matrix4() },
        uXfA: { value: [0.5, 0.5, 1] },
        uXfB: { value: [0.5, 0.5, 1] },
        uP: { value: 0 },
        uPx: { value: 3 },
        uBulge: { value: 0.06 },
      },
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
    const ortho = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const sides: Record<Side, Items | null> = { a: null, b: null };
    // a few point sets per side (the run's and the warm-up's fallback), oldest dropped
    const cache: Record<Side, Items[]> = { a: [], b: [] };
    let pairKey = '';
    const cur = { a: newPose(), b: newPose() };
    const matched = newPose();
    const vp = new Matrix4();
    const v = new Vector3();

    /** The pose that frames `s` centred, its radius `frame` of the frame height. */
    const framing = (s: Subject, frame: number, out: Pose): Pose => {
      copyPose(s.cam, out);
      const d = s.radius / (2 * frame * Math.tan((s.cam.fov * Math.PI) / 360));
      v.subVectors(s.cam.pos, s.center);
      if (v.lengthSq() < 1e-12) v.set(0, 0, 1);
      out.pos.copy(s.center).addScaledVector(v.normalize(), d);
      lookQuat(out.pos, s.center, out.quat);
      return out;
    };

    /** A side's camera between its own pose (t = 0) and the matched framing (t = 1). */
    const pose = (s: Subject, frame: number, t: number, out: Pose): Pose => {
      framing(s, frame, matched);
      copyPose(s.cam, out);
      out.pos.lerp(matched.pos, t);
      out.quat.slerp(matched.quat, t);
      return out;
    };
    /** Share of the framing per side at eased e. */
    const toward = (side: Side, e: number) => (side === 'a' ? ease.io3(phase(e, 0, 0.35)) : 1 - ease.io3(phase(e, 0.65, 1)));

    /** Flat side's framing transform (centre, scale) at t. */
    const flatXf = (c: readonly [number, number], r: number, frame: number, t: number): [number, number, number] => {
      const s = frame / Math.max(1e-3, r);
      return [0.5 + (c[0] - 0.5) * t, 0.5 + (c[1] - 0.5) * t, 1 + (s - 1) * t];
    };

    /** A side's points (cached), sorted along a Z curve in the matched framing. */
    const items = (handoff: HandoffReader, side: Side, params: TransitionParams, n: number, asp: number, s: Subject | null): Items => {
      const frame = num(params.frame, 0.3, 0.05, 0.6);
      const seed = num(params.seed, 0) + (side === 'b' ? 1 : 0);
      const mesh = s?.from === 'mesh' ? handoff.get('mesh', side) : null;
      const inst = s?.from === 'instances' ? handoff.get('instances', side) : null;
      const s2 = s ? null : subject2d(handoff, fx, side, params, 0.2);
      const src = mesh ? `m:${mesh.geometry.uuid}` : inst ? `i:${inst.count}:${inst.positions.length}` : s2 ? `f:${s2.c.join()}:${s2.r}` : 'd';
      const key = `${src}:${n}:${seed}:${frame}:${asp.toFixed(3)}`;
      const hit = cache[side].find((x) => x.key === key);
      if (hit) return (sides[side] = hit);
      const h = Math.ceil(n / TEX_W);
      const data = new Float32Array(TEX_W * h * 4);
      let mode = 1;
      if (mesh) {
        mode = 0;
        data.set(sampleSurface(mesh.geometry, n, seed));
      } else if (inst) {
        mode = 0;
        const st = inst.stride ?? 3;
        for (let i = 0; i < n; i++) {
          const j = Math.floor((i * inst.count) / n) * st;
          data[i * 4] = inst.positions[j]!;
          data[i * 4 + 1] = inst.positions[j + 1]!;
          data[i * 4 + 2] = inst.positions[j + 2]!;
        }
      } else {
        // a disc over the subject: the flat side's 2D subject, or the frame centre
        // (a world side with no object is framed on its look target)
        const c = s2?.c ?? [0.5, 0.5];
        const r = s2?.r ?? frame;
        const rnd = rng(seed ^ 0x2545f491);
        for (let i = 0; i < n; i++) {
          const a = rnd() * Math.PI * 2;
          const d = Math.sqrt(rnd()) * r;
          data[i * 4] = c[0] + (Math.cos(a) * d) / asp;
          data[i * 4 + 1] = c[1] + Math.sin(a) * d;
        }
      }
      // where each point lands in the matched framing (ndc / frame), for the pairing
      const keys = new Float64Array(n);
      const ndc = (x: number, y: number) => morton(Math.round(((x / (2 * frame / asp)) * 0.33 + 0.5) * 1023), Math.round(((y / (2 * frame)) * 0.33 + 0.5) * 1023));
      if (mode === 0 && s) {
        viewProj(s.cam.world, framing(s, frame, matched), vp);
        const m = mesh?.matrix ?? inst?.matrix;
        if (m) vp.multiply(m);
        for (let i = 0; i < n; i++) {
          v.set(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!).applyMatrix4(vp);
          keys[i] = ndc(v.x, v.y);
        }
      } else {
        const xf = s2 ? flatXf(s2.c, s2.r, frame, 1) : [0.5, 0.5, 1];
        for (let i = 0; i < n; i++) keys[i] = ndc(((data[i * 4]! - xf[0]!) * xf[2]!) * 2, ((data[i * 4 + 1]! - xf[1]!) * xf[2]!) * 2);
      }
      const order = new Uint32Array(n);
      for (let i = 0; i < n; i++) order[i] = i;
      order.sort((x, y) => keys[x]! - keys[y]!);
      const tex = new DataTexture(data, TEX_W, h, RGBAFormat, FloatType);
      tex.minFilter = tex.magFilter = NearestFilter;
      tex.needsUpdate = true;
      const it: Items = { key, tex, mode, order };
      cache[side].push(it);
      if (cache[side].length > 3) cache[side].shift()!.tex.dispose();
      sides[side] = it;
      return it;
    };

    const frameOf = (params: TransitionParams) => num(params.frame, 0.3, 0.05, 0.6);

    return {
      before({ p, params, handoff }) {
        const e = eased(p, params);
        const frame = frameOf(params);
        for (const side of ['a', 'b'] as const) {
          const s = subject(handoff, side, params);
          if (s) steer(s.cam, pose(s, frame, toward(side, e), cur[side]));
        }
      },
      render({ A, B, out, p, params, handoff }) {
        const e = eased(p, params);
        const frame = frameOf(params);
        const asp = out.width / Math.max(1, out.height);
        const n = Math.max(2000, Math.round(num(params.samples, 24000, 500, 200000) * particleShare(gfx)));
        const u = material.uniforms;
        for (const side of ['a', 'b'] as const) {
          const tag = side === 'a' ? 'A' : 'B';
          const s = subject(handoff, side, params);
          const it = items(handoff, side, params, n, asp, s);
          const t = toward(side, e);
          let xf: [number, number, number] = [0.5, 0.5, 1];
          if (s) {
            pose(s, frame, t, cur[side]);
            const m = u[`uVP${tag}`]!.value as Matrix4;
            viewProj(s.cam.world, cur[side], m);
            const mm = s.from === 'mesh' ? handoff.get('mesh', side)?.matrix : s.from === 'instances' ? handoff.get('instances', side)?.matrix : null;
            if (mm) m.multiply(mm);
          } else {
            const s2 = subject2d(handoff, fx, side, params, 0.2);
            xf = flatXf(s2.c, s2.r, frame, t);
          }
          u[`tPos${tag}`]!.value = it.tex;
          u[`uMode${tag}`]!.value = it.mode;
          u[`uXf${tag}`]!.value = xf;
          // the background takes the inverse (display -> uv): same numbers
          bg.uniforms[`uXf${tag}`]!.value = xf;
        }
        const a = sides.a!;
        const b = sides.b!;
        const key = `${a.key}|${b.key}`;
        if (key !== pairKey) {
          pairKey = key;
          geo.dispose(); // frees the previous buffers on the GPU
          const pair = new Float32Array(n * 2);
          for (let k = 0; k < n; k++) {
            pair[k * 2] = a.order[k]!;
            pair[k * 2 + 1] = b.order[k]!;
          }
          geo.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
          geo.setAttribute('pair', new BufferAttribute(pair, 2));
          geo.setDrawRange(0, n);
        }
        bg.uniforms.tA!.value = A.texture;
        bg.uniforms.tB!.value = B.texture;
        bg.uniforms.uMix!.value = ease.smooth((e - 0.38) / 0.26);
        bg.render(out);
        u.tA!.value = A.texture;
        u.tB!.value = B.texture;
        u.uP!.value = e;
        // splats overlap enough to read as a surface: ~2.2 spacings across
        const discPx = frame * out.height;
        u.uPx!.value = Math.max(1.5, Math.min(24, (2.2 * discPx * Math.sqrt(Math.PI)) / Math.sqrt(n)));
        u.uBulge!.value = num(params.bulge, 0.06, 0, 1) * intensity(params);
        gfx.draw(scene, ortho, out, { clear: false, label: 'match' });
      },
      dispose() {
        for (const it of [...cache.a, ...cache.b]) it.tex.dispose();
        cache.a.length = cache.b.length = 0;
        sides.a = sides.b = null;
        blank.dispose();
        geo.dispose();
        material.dispose();
        bg.dispose();
      },
    };
  },
};
