// 03 Protostar, in 3D: 150 000 grains of a collapsing cloud flatten into a
// Keplerian disk, jets stream from the poles, and the star in the middle ignites.
import { createWorld, ease, type SceneDef } from '@engine';
import { AdditiveBlending, BufferAttribute, BufferGeometry, GLSL3, Points, RawShaderMaterial, Vector3 } from 'three';
import milkyUrl from '../assets/milkyway.webp?url';
import { disposeTree, lin, refreshTextures, sky, star, textures } from '../lib/bodies';
import coronaFrag from '../lib/corona.frag.glsl';
import { typesetter, WARM, X0 } from '../lib/ui';
import frag from './protostar.frag.glsl';
import vert from './protostar.vert.glsl';

const DISK = 150000;
const JET = 24000;

export const protostar: SceneDef = {
  id: 'protostar',
  title: 'Рождение звезды',
  enter: 'accrete',
  beats: [
    { dur: 4, hold: 3 },
    { dur: 2.6, hold: 4, cues: [{ at: 0.2, sfx: 'jet' }] },
    { dur: 3, hold: 4, cues: [{ at: 0.05, sfx: 'ignite' }] },
  ],
  audio: {
    bed: [
      { use: 'nebula', gain: (s) => 0.8 - 0.5 * s.p[2]! },
      { use: 'furnace', gain: (s) => 0.6 * s.p[2]!, cutoff: (s) => 300 + 900 * s.p[2]! },
    ],
    music: { pad: 0.6, arp: (s) => 0.6 * s.p[1]!, bass: (s) => s.p[2]!, pulse: (s) => 0.7 * s.p[2]! },
  },
  notes: [
    'Сжимаясь, сгусток раскручивается — как фигурист, прижимающий руки к телу. Вещество, падающее на центр, собирается в плоский вращающийся диск.',
    'Часть газа не падает, а выбрасывается вдоль оси вращения — узкими струями, джетами, со скоростью сотни километров в секунду.',
    'В центре растут давление и температура. При десяти миллионах градусов начинается термоядерный синтез — и звезда зажигается. Из диска потом соберутся планеты.',
  ],
  create({ gfx, view, text, post, rng }) {
    const world = createWorld(gfx, { fov: 34, view, msaaEncode: true });
    world.focus = [1300, 540];
    const chain = post.chain('hot', { halation: { amount: 0.2 }, bloom: { threshold: 0.8 } });
    const glow = world.pass(coronaFrag, { uStar: new Vector3(), uR: 0.06, uColor: lin('#ffc890', 1), uAmount: 0, uReach: 4, uStreak: 0.3, uBase: 1 });

    const n = DISK + JET;
    const r = rng(7);
    const seeds = new Float32Array(n * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = r();
    const kind = new Float32Array(n);
    kind.fill(1, DISK);
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('seed', new BufferAttribute(seeds, 4));
    geo.setAttribute('aKind', new BufferAttribute(kind, 1));
    const mu = { uTime: { value: 0 }, uForm: { value: 0 }, uJet: { value: 0 }, uIgnite: { value: 0 }, uPx: { value: 500 } };
    const grains = new Points(
      geo,
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: frag, uniforms: mu, blending: AdditiveBlending, transparent: true, depthWrite: false }),
    );
    grains.frustumCulled = false;
    const core = star({ cells: 30, bright: 0.6, temp: 0.2, spots: 0, detail: 48 });
    core.mesh.scale.setScalar(0.06);

    const ts = typesetter(text);
    ts.header(3, 'гравитация', 'Рождение звезды');
    const b0 = ts.body('Сжимаясь, сгусток раскручивается — как фигурист, прижимающий руки. Газ собирается в диск.', 270);
    const b1 = ts.body('Часть вещества выбрасывается вдоль оси — джетами, со скоростью сотни км/с.', 440);
    const f = ts.fact('10 млн °C', 'в центре — и зажигается термоядерный синтез. Звезда родилась.', X0, 580, { color: WARM });
    ts.at(0, b0, { at: 0.8 });
    ts.at(1, b1);
    ts.at(2, f, { at: 0.6 });

    let sk: ReturnType<typeof sky> | null = null;
    const p = new Vector3();

    return {
      async init() {
        const t = await textures(gfx, { milky: milkyUrl });
        sk = sky(t.milky, 0.08);
        world.scene.add(sk.mesh, core.mesh, grains);
      },
      update(s) {
        if (!sk) return;
        world.shots(
          s,
          { pos: [0, 4.5, 9], look: [0, 0, 0], fov: 34 },
          [
            { beat: 0, pos: [0, 2.2, 7.4] },
            { beat: 1, pos: [2.6, 1.6, 7.6], look: [0, 0.3, 0] },
            { beat: 2, pos: [1.9, 1.1, 7], look: [0, 0, 0] },
          ],
          0.05,
        );
        sk.mesh.position.copy(world.camera.position);
        const form = s.k(0, 0, 4, ease.io3);
        const ig = s.k(2, 0, 3, ease.out2) * (s.reduced ? 0.6 : 1);
        mu.uTime.value = s.t;
        mu.uForm.value = form;
        mu.uJet.value = s.k(1, 0, 2.6, ease.out3);
        mu.uIgnite.value = ig;
        mu.uPx.value = world.target.height / (2 * Math.tan((world.camera.fov * Math.PI) / 360));
        core.u.uTime.value = s.t;
        core.u.uTemp.value = 0.2 + 0.45 * ig;
        core.u.uBright.value = (0.4 + 0.8 * form) * (1 + 3 * ig + 10 * ig * Math.exp(-ig * 4));
        glow.uniforms.uAmount!.value = 0.3 * form + 2.5 * ig;
        chain.params.exposure = -0.4 + 0.25 * ig;
        ts.update(s);
      },
      handoff: {
        point: () => {
          world.project(p.set(0, 0, 0), p);
          return { x: p.x, y: p.y, r: 30 };
        },
        palette: () => ({ colors: ['#ffd9a8', '#ff7a3a', '#8fb0ff'] }),
      },
      render(out) {
        world.draw();
        glow.render(chain.input);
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
