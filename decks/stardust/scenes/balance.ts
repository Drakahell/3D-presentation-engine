// 06 Balance, in 3D: a star with a wedge cut out towards us, its inside lit by
// temperature (core, radiative zone, convective shell). Gravity: blue streaks
// fall onto it from every side. Pressure: orange streaks rise from the core
// inside the cut. The star breathes until both act, then settles.
import { createWorld, ease, type SceneDef } from '@engine';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  DoubleSide,
  GLSL3,
  Group,
  Mesh,
  Points,
  RawShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import milkyUrl from '../assets/milkyway.webp?url';
import vert from '../lib/body.vert.glsl';
import { disposeTree, lin, refreshTextures, sky, star, textures } from '../lib/bodies';
import coronaFrag from '../lib/corona.frag.glsl';
import { COOL, typesetter, WARM } from '../lib/ui';
import cutFrag from './balance-cut.frag.glsl';
import flowVert from './balance.vert.glsl';
import grainFrag from './protostar.frag.glsl';

const R0 = 0.8;
/** Half-width of the wedge, radians. */
const HALF = 0.72;
/** Wedge centre in the star's frame: SphereGeometry leaves the gap at azimuths π .. π + 2·HALF. */
const GAP = Math.PI + HALF;
const CAM: [number, number, number] = [0.6, 1.7, 8];
const GRAV = 900;
const PRESS = 600;
const TRAIL = 10;

export const balance: SceneDef = {
  id: 'balance',
  title: 'Равновесие',
  enter: 'eclipse',
  beats: [
    { dur: 2, hold: 4 },
    { dur: 2, hold: 4 },
    { dur: 1.6, hold: 5 },
  ],
  audio: {
    bed: { use: 'furnace', gain: (s) => 0.3 + 0.4 * s.p[1]!, cutoff: (s) => 400 + 800 * s.p[1]! },
    music: { pad: 0.6, bass: 0.7, pulse: (s) => 0.5 + 0.5 * s.p[1]! },
  },
  notes: [
    'Почему звезда не схлопывается под собственным весом? Гравитация тянет каждый грамм вещества к центру — сжимает звезду.',
    'А навстречу давит горячий газ и излучение: энергия синтеза в ядре не даёт звезде сжаться. Чем сильнее сожмётся — тем жарче ядро и тем сильнее отпор.',
    'Это равновесие саморегулируется и держится миллиарды лет — около девяноста процентов жизни звезды, пока в ядре не кончится водород.',
  ],
  create({ gfx, view, text, post, rng }) {
    const world = createWorld(gfx, { fov: 30, view, msaaEncode: true });
    world.focus = [1330, 560];
    const chain = post.chain('hot', { bloom: { strength: 0.35, threshold: 1 }, halation: { amount: 0.2 } });
    const corona = world.pass(coronaFrag, { uStar: new Vector3(), uR: R0, uColor: lin('#ffa860', 0.5), uAmount: 0, uReach: 0.7, uStreak: 0.5, uBase: 1 });

    // the star, opened up: a sphere minus a wedge, closed by two cut faces
    const body = star({ cells: 34, bright: 0.9, temp: 0.3, spots: 0.4, detail: 96 });
    body.mesh.geometry.dispose();
    body.mesh.geometry = new SphereGeometry(1, 192, 96, 0, Math.PI * 2 - HALF * 2);
    const cutU = { uTime: { value: 0 }, uPress: { value: 0 }, uBright: { value: 1 } };
    const cutMat = new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: cutFrag, uniforms: cutU, side: DoubleSide });
    const half = new CircleGeometry(1, 96, -Math.PI / 2, Math.PI);
    const faces = [Math.PI, Math.PI + HALF * 2].map((az) => {
      const m = new Mesh(half, cutMat);
      m.rotation.y = -az;
      return m;
    });

    // streaks: one point per trail step, all moving in the vertex shader
    const n = (GRAV + PRESS) * TRAIL;
    const r = rng(6);
    const seeds = new Float32Array(n * 4);
    const kind = new Float32Array(n);
    const trail = new Float32Array(n);
    for (let i = 0; i < GRAV + PRESS; i++) {
      const sd = [r(), r(), r(), r()];
      for (let k = 0; k < TRAIL; k++) {
        const j = i * TRAIL + k;
        seeds.set(sd, j * 4);
        kind[j] = i < GRAV ? 0 : 1;
        trail[j] = k / TRAIL;
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('seed', new BufferAttribute(seeds, 4));
    geo.setAttribute('aKind', new BufferAttribute(kind, 1));
    geo.setAttribute('aTrail', new BufferAttribute(trail, 1));
    const fu = { uTime: { value: 0 }, uGrav: { value: 0 }, uPress: { value: 0 }, uPx: { value: 500 }, uGap: { value: GAP }, uHalf: { value: HALF } };
    const flows = new Points(
      geo,
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: flowVert, fragmentShader: grainFrag, uniforms: fu, blending: AdditiveBlending, transparent: true, depthWrite: false }),
    );
    flows.frustumCulled = false;

    const group = new Group();
    group.add(body.mesh, ...faces, flows);
    // turn the wedge towards the camera (rotation.y = ρ moves azimuth α to α − ρ)
    group.rotation.y = GAP - Math.atan2(CAM[2], CAM[0]) - 0.35;

    const ts = typesetter(text);
    ts.header(6, 'равновесие', 'Тяжесть против жара');
    const b0 = ts.body([{ text: 'Гравитация', color: COOL }, ' сжимает звезду к центру.'], 290);
    const b1 = ts.body([{ text: 'Давление', color: WARM }, ' горячего газа и света толкает наружу.'], 400);
    const b2 = ts.body('Равновесие держится миллиарды лет — около 90 % жизни звезды, пока в ядре есть водород.', 560, { color: '#dfe3ee' });
    const lg = ts.label('ГРАВИТАЦИЯ', 0, 0, { color: COOL, anchor: [0.5, 1] });
    const lp = ts.label('ДАВЛЕНИЕ', 0, 0, { color: WARM, anchor: [0.5, 0.5], size: 16 });
    const lc = ts.label('ЯДРО', 0, 0, { color: '#fff2dc', anchor: [0, 0.5], size: 14 });
    ts.at(0, [b0, lg], { at: 0.5 });
    ts.at(1, [b1, lp], { at: 0.4 });
    ts.at(1, lc, { at: 1.2, fx: text.fx.fade(), by: 'block' });
    ts.at(2, b2);

    let sk: ReturnType<typeof sky> | null = null;
    const p = new Vector3();
    const gapDir = new Vector3();

    return {
      async init() {
        const t = await textures(gfx, { milky: milkyUrl });
        sk = sky(t.milky, 0.07);
        world.scene.add(sk.mesh, group);
      },
      update(s) {
        if (!sk) return;
        world.shots(s, { pos: CAM, look: [0, -0.05, 0], fov: 30 }, [{ beat: 1, pos: [0.2, 1.4, 7.4] }, { beat: 2, pos: [-0.3, 1.5, 7.7] }], 0.04);
        sk.mesh.position.copy(world.camera.position);
        const inn = s.k(0, 0, 1.2, ease.out2);
        const grav = s.k(0, 0.3, 2, ease.io2);
        const press = s.k(1, 0, 2, ease.io2);
        // out of balance the star breathes; gravity alone squeezes it
        const wob = s.reduced ? 0 : (1 - Math.min(grav, press)) * 0.05 * Math.sin(s.t * 2.6);
        const R = R0 * (1 + wob - 0.1 * grav * (1 - press)) * ease.out3(inn);
        group.scale.setScalar(Math.max(1e-3, R));
        group.visible = inn > 0;
        body.u.uTime.value = s.t;
        body.u.uBright.value = 0.9 * inn;
        cutU.uTime.value = s.t;
        cutU.uPress.value = press;
        cutU.uBright.value = inn;
        fu.uTime.value = s.t;
        fu.uGrav.value = grav;
        fu.uPress.value = press;
        fu.uPx.value = (world.target.height / (2 * Math.tan((world.camera.fov * Math.PI) / 360))) * R;
        const cu = corona.uniforms;
        cu.uR!.value = R;
        cu.uAmount!.value = inn;

        world.project(p.set(0, R * 2.1, 0), p);
        lg.x = p.x;
        lg.y = p.y;
        // labels inside the wedge: pressure halfway out, the core at the centre
        gapDir.set(Math.cos(GAP), 0, Math.sin(GAP)).applyAxisAngle(new Vector3(0, 1, 0), group.rotation.y);
        world.project(p.copy(gapDir).multiplyScalar(R * 0.62).setY(R * 0.32), p);
        lp.x = p.x;
        lp.y = p.y;
        world.project(p.set(0, 0, 0), p);
        lc.x = p.x + 26;
        lc.y = p.y + 4;
        chain.params.exposure = -0.35;
        ts.update(s);
      },
      handoff: {
        point: () => {
          world.project(p.set(0, 0, 0), p);
          return { x: p.x, y: p.y, r: 200 };
        },
        palette: () => ({ colors: ['#ffc070', '#7fa8ff', '#ff8a4a'] }),
      },
      render(out) {
        world.draw();
        corona.render(chain.input);
        chain.render(out);
        text.draw(out, ts.all);
      },
      restore: () => refreshTextures(world.scene),
      dispose() {
        disposeTree(world.scene);
        world.dispose();
        chain.dispose();
      },
    };
  },
};
