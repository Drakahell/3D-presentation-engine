// Disintegrate: the frame comes apart into grains — one per cell of a grid
// over A's frame, each with its pixel's colour — that fly off on a drift,
// swirl about the origin and are stirred by noise; the void behind them is
// filled as B's grains arrive on the same flow and settle into B. Fronts decide
// when each place goes: a sweep, rings from a point, noise, or the object
// first (from the subject outwards; a 'mask' of A makes its object go first
// too). When A gives a 'mesh', points on that object's surface burst outwards
// in its own world as well (object grains, projected with A's camera), so a
// 3D object falls apart as a 3D object.
// GPU only: grains are computed in the vertex shader from gl_VertexID (one
// draw, no per-frame CPU work); the grid follows the quality profile
// (`particles`), mesh samples are taken once per geometry.
// A function of p (mirror reverse: the grains fly back).
// Handoffs: point (origin), mesh, camera (object grains), mask, palette (void and rim).
// Params: front ('auto': object when A has a subject, else 'radial' from a
// point, else 'sweep'; 'sweep' | 'radial' | 'noise' | 'object'), direction
// (drift, 'right'), drift (1), swirl (0.6), turbulence (1), density (grid
// columns at full quality, 220), samples (object grains, 12000), origin,
// target, seed, intensity, duration (2.2 s), ease.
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
import type { TransitionDef } from '../transition';
import { direction, duration, eased, intensity, num, particleShare, subject, subject2d } from './cine';
import bgFrag from './disintegrate-bg.frag.glsl';
import meshVert from './disintegrate-mesh.vert.glsl';
import frag from './disintegrate.frag.glsl';
import vert from './disintegrate.vert.glsl';
import { sampleSurface } from './morph';
import { lin, paletteLinear } from './util';

const MODES: Record<string, number> = { sweep: 0, radial: 1, noise: 2, object: 3 };
const TEX_W = 1024;

const blend = {
  blending: CustomBlending,
  blendSrc: OneFactor,
  blendDst: OneMinusSrcAlphaFactor,
  blendSrcAlpha: OneFactor,
  blendDstAlpha: OneMinusSrcAlphaFactor,
  depthTest: false,
  depthWrite: false,
  transparent: true,
} as const;

/** Front uniforms (disintegrate-front.glsl), one object shared by every material. */
function frontUniforms() {
  return {
    uMode: { value: 0 },
    uFDir: { value: [1, 0] },
    uC: { value: [0.5, 0.5] },
    uR: { value: 0.2 },
    uAsp: { value: 16 / 9 },
    uSeed: { value: 0 },
    uStart: { value: 0.02 },
    uSpan: { value: 0.5 },
    uGap: { value: 0.33 },
    tMask: { value: null as unknown },
    uHasMask: { value: 0 },
  };
}

/** Points with one vertex per item (the shader reads gl_VertexID); grows, never shrinks. */
function pointsGeometry(): { geo: BufferGeometry; ensure(n: number): void } {
  const geo = new BufferGeometry();
  geo.boundingSphere = new Sphere(new Vector3(), 1e6);
  let cap = 0;
  return {
    geo,
    ensure(n) {
      if (n > cap) {
        cap = Math.ceil(n * 1.25);
        geo.dispose(); // frees the old buffer on the GPU; the geometry is reusable
        geo.setAttribute('position', new BufferAttribute(new Float32Array(cap * 3), 3));
      }
      geo.setDrawRange(0, n);
    },
  };
}

export const disintegrate: TransitionDef = {
  id: 'disintegrate',
  dur: duration(2.2),
  params: { front: 'auto', direction: 'right', drift: 1, swirl: 0.6, turbulence: 1, density: 220, samples: 12000, seed: 0, intensity: 1 },
  needs: ['handoff:point', 'handoff:mesh', 'handoff:camera', 'handoff:mask', 'handoff:palette'],
  linked: { exit: [0, 0.6], enter: [0.45, 1] },
  create({ gfx, fx }) {
    const front = frontUniforms();
    const voidCol = new Vector3();
    const glow = new Vector3();
    const bg = gfx.pass(bgFrag, { tA: null, tB: null, p: 0, uVoid: voidCol, uGlow: glow, ...front }, { label: 'disintegrate.bg' });

    const grid = pointsGeometry();
    const gridMat = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: { ...front, tA: { value: null }, tB: { value: null }, uP: { value: 0 }, uCols: { value: 1 }, uRows: { value: 1 }, uN: { value: 1 }, uLife: { value: 0.35 }, uDrift: { value: [0.6, 0] }, uSwirl: { value: 0.6 }, uTurb: { value: 0.3 }, uPx: { value: 4 } },
      ...blend,
    });
    const gridPts = new Points(grid.geo, gridMat);
    gridPts.frustumCulled = false;

    const surf = pointsGeometry();
    const blank = new DataTexture(new Float32Array(4), 1, 1, RGBAFormat, FloatType);
    blank.needsUpdate = true;
    const meshMat = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: meshVert,
      fragmentShader: frag,
      uniforms: {
        tPos: { value: blank },
        tA: { value: null },
        uModel: { value: new Matrix4() },
        uVP: { value: new Matrix4() },
        uCentre: { value: new Vector3() },
        uDriftW: { value: new Vector3() },
        uP: { value: 0 },
        uStart: { value: 0.04 },
        uLife: { value: 0.45 },
        uSpread: { value: 1 },
        uPxW: { value: 4 },
        uSeed: { value: 0 },
      },
      ...blend,
    });
    const meshPts = new Points(surf.geo, meshMat);
    meshPts.frustumCulled = false;
    const scene = new Scene();
    scene.add(gridPts, meshPts);
    const cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    let samples: { key: string; tex: DataTexture; count: number } | null = null;
    const right = new Vector3();
    const up = new Vector3();

    return {
      render({ A, B, out, p, params, handoff }) {
        const e = eased(p, params);
        const amp = intensity(params);
        const asp = out.width / Math.max(1, out.height);
        const dir = direction(params.direction, [1, 0]);
        const seed = num(params.seed, 0);

        // ---- fronts
        const subjA = subject(handoff, 'a', params);
        const meshA = subjA?.from === 'mesh' ? handoff.get('mesh', 'a') : null;
        const s2 = subject2d(handoff, fx, 'a', params, 0.2);
        const hasPoint = !!handoff.get('point', 'a') || !!params.origin;
        let mode = MODES[String(params.front)];
        if (mode === undefined) mode = subjA && subjA.from !== 'look' ? 3 : hasPoint ? 1 : 0;
        const mask = handoff.get('mask', 'a');
        front.uMode.value = mode;
        front.uFDir.value = dir;
        front.uC.value = s2.c;
        front.uR.value = s2.r;
        front.uAsp.value = asp;
        front.uSeed.value = seed;
        front.tMask.value = mask?.texture ?? A.texture;
        front.uHasMask.value = mask ? 1 : 0;

        // the pass may hold its own uniform objects: copy the front into it
        for (const [k, v] of Object.entries(front)) bg.uniforms[k]!.value = v.value;

        // ---- background
        const pal = handoff.first('palette', 'b', 'a')?.value.colors;
        const dark = pal ? pal[pal.length - 1]! : ([0.02, 0.02, 0.03] as const);
        voidCol.set(lin(dark[0]), lin(dark[1]), lin(dark[2])).multiplyScalar(0.6);
        paletteLinear(handoff, ['a', 'b'], 0, [1, 0.6, 0.3], glow);
        bg.uniforms.tA!.value = A.texture;
        bg.uniforms.tB!.value = B.texture;
        bg.uniforms.p!.value = e;
        bg.render(out);

        // ---- frame grains (both sets in one draw)
        const share = particleShare(gfx);
        const cols = Math.max(24, Math.round(num(params.density, 220, 16, 600) * Math.sqrt(share)));
        const rows = Math.max(8, Math.round(cols / asp));
        const n = cols * rows;
        grid.ensure(2 * n);
        const g = gridMat.uniforms;
        g.tA!.value = A.texture;
        g.tB!.value = B.texture;
        g.uP!.value = e;
        g.uCols!.value = cols;
        g.uRows!.value = rows;
        g.uN!.value = n;
        const drift = num(params.drift, 1, 0, 5) * amp;
        g.uDrift!.value = [dir[0] * 0.9 * drift, dir[1] * 0.9 * drift];
        g.uSwirl!.value = num(params.swirl, 0.6, -6, 6) * amp;
        g.uTurb!.value = 0.35 * num(params.turbulence, 1, 0, 5) * amp;
        g.uPx!.value = (out.height / rows) * 1.08;

        // ---- object grains: A's mesh surface in its world
        let objects = 0;
        if (meshA && subjA) {
          const count = Math.max(500, Math.round(num(params.samples, 12000, 0, 100000) * share));
          const key = `${meshA.geometry.uuid}:${count}:${seed}`;
          if (samples?.key !== key) {
            samples?.tex.dispose();
            const h = Math.ceil(count / TEX_W);
            const data = new Float32Array(TEX_W * h * 4);
            data.set(sampleSurface(meshA.geometry, count, seed + 7));
            const tex = new DataTexture(data, TEX_W, h, RGBAFormat, FloatType);
            tex.minFilter = tex.magFilter = NearestFilter;
            tex.needsUpdate = true;
            samples = { key, tex, count };
          }
          objects = samples.count;
          const m = meshMat.uniforms;
          const c = subjA.cam;
          c.world.camera.updateMatrixWorld();
          (m.uVP!.value as Matrix4).multiplyMatrices(c.world.camera.projectionMatrix, c.world.camera.matrixWorldInverse);
          (m.uModel!.value as Matrix4).copy(meshA.matrix ?? new Matrix4());
          (m.uCentre!.value as Vector3).copy(subjA.center);
          right.set(1, 0, 0).applyQuaternion(c.quat);
          up.set(0, 1, 0).applyQuaternion(c.quat);
          (m.uDriftW!.value as Vector3).copy(right).multiplyScalar(dir[0]).addScaledVector(up, dir[1]).multiplyScalar(subjA.radius * 3 * drift);
          m.tPos!.value = samples.tex;
          m.tA!.value = A.texture;
          m.uP!.value = e;
          m.uSpread!.value = subjA.radius * 1.2 * amp;
          m.uPxW!.value = ((subjA.radius * 0.03 * out.height) / 2) * c.world.camera.projectionMatrix.elements[5]!;
          m.uSeed!.value = seed;
        }
        surf.ensure(Math.max(1, objects));
        meshPts.visible = objects > 0;
        gfx.draw(scene, cam, out, { clear: false, label: 'disintegrate' });
      },
      dispose() {
        bg.dispose();
        grid.geo.dispose();
        surf.geo.dispose();
        gridMat.dispose();
        meshMat.dispose();
        blank.dispose();
        samples?.tex.dispose();
        samples = null;
      },
    };
  },
};
