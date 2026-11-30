// Dust: the frame crumbles into real grains — one per cell of a grid, each
// with its pixel's colour — that drift away on a swirling flow while the next
// scene settles in behind the front.
//
// Handoff: palette (A first — the dust is the old scene's —, then B; fallback: warm/cool).
// Params: dir [x, y] — drift direction in uv (default [1, 0.25]).
import { type TransitionDef } from '@engine';
import {
  BufferAttribute,
  BufferGeometry,
  GLSL3,
  NormalBlending,
  OrthographicCamera,
  Points,
  RawShaderMaterial,
  Scene,
  Vector2,
  Vector3,
} from 'three';
import grainsFrag from './dust-grains.frag.glsl';
import grainsVert from './dust-grains.vert.glsl';
import frag from './dust.frag.glsl';

const COLS = 360;
const ROWS = 203;

export const dust: TransitionDef = {
  id: 'dust',
  dur: 2.2,
  params: { dir: [1, 0.25] },
  audio: { sound: 'drift', at: 0.45 },
  needs: ['handoff:palette'],
  linked: { exit: [0, 0.7], enter: [0.3, 1] },
  create({ gfx }) {
    const pal = [new Vector3(1, 0.75, 0.5), new Vector3(0.6, 0.75, 1)];
    const dir = new Vector2(1, 0.25);
    const base = gfx.pass(frag, { tA: null, tB: null, p: 0, uDir: dir, uAspect: 16 / 9 });

    const n = COLS * ROWS;
    const uvs = new Float32Array(n * 2);
    const rnd = new Float32Array(n);
    let seed = 0x9e3779b9;
    for (let j = 0; j < ROWS; j++)
      for (let i = 0; i < COLS; i++) {
        const k = j * COLS + i;
        uvs[k * 2] = (i + 0.5) / COLS;
        uvs[k * 2 + 1] = (j + 0.5) / ROWS;
        seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) | 0;
        rnd[k] = ((seed >>> 8) & 0xffff) / 65535;
      }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aUv', new BufferAttribute(uvs, 2));
    geo.setAttribute('aRnd', new BufferAttribute(rnd, 1));
    const gu = { tA: { value: null as unknown }, p: { value: 0 }, uDir: { value: dir }, uAspect: { value: 16 / 9 }, uCell: { value: 4 }, uPal: { value: pal } };
    const grains = new Points(
      geo,
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: grainsVert, fragmentShader: grainsFrag, uniforms: gu, blending: NormalBlending, transparent: true, depthTest: false, depthWrite: false }),
    );
    grains.frustumCulled = false;
    const scene = new Scene();
    scene.add(grains);
    const camera = new OrthographicCamera();

    return {
      render({ A, B, out, p, params, handoff }) {
        const d = Array.isArray(params.dir) ? (params.dir as number[]) : [1, 0.25];
        dir.set(d[0] ?? 1, d[1] ?? 0);
        const colors = handoff.first('palette', 'a', 'b')?.value.colors;
        for (let i = 0; i < 2; i++) {
          const c = colors?.[i % colors.length] ?? (i ? [0.6, 0.75, 1] : [1, 0.75, 0.5]);
          pal[i]!.set(c[0]!, c[1]!, c[2]!);
        }
        const aspect = out.width / out.height;
        const bu = base.uniforms;
        bu.tA!.value = A.texture;
        bu.tB!.value = B.texture;
        bu.p!.value = p;
        bu.uAspect!.value = aspect;
        base.render(out);
        gu.tA.value = A.texture;
        gu.p.value = p;
        gu.uAspect.value = aspect;
        gu.uCell.value = out.width / COLS;
        gfx.draw(scene, camera, out, { clear: false });
      },
      dispose() {
        base.dispose();
        geo.dispose();
        grains.material.dispose();
      },
    };
  },
};
