// 10 Supernova, in 3D: a cut-away onion star (H, He, C, O, Si, Fe shells), the
// iron core collapses, then a shock front and 120 000 grains of every layer fly out.
import { createWorld, ease, type SceneDef } from '@engine';
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  GLSL3,
  Mesh,
  Points,
  RawShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import milkyUrl from '../assets/milkyway.webp?url';
import vert from '../lib/body.vert.glsl';
import { disposeTree, lin, refreshTextures, sky, textures } from '../lib/bodies';
import coronaFrag from '../lib/corona.frag.glsl';
import { typesetter, WARM, X0 } from '../lib/ui';
import debrisFrag from './protostar.frag.glsl';
import debrisVert from './supernova-debris.vert.glsl';
import shellFrag from './supernova-shell.frag.glsl';
import shockFrag from './supernova-shock.frag.glsl';

const LAYERS: [string, number, string][] = [
  ['H', 1, '#6f95ff'],
  ['He', 0.8, '#b48cff'],
  ['C', 0.62, '#ff6a4a'],
  ['O', 0.47, '#ffb347'],
  ['Si', 0.32, '#8ee07a'],
  ['Fe', 0.17, '#9aa0b0'],
];
const DEBRIS = 120000;
const CUT_DIR = 1.15; // towards the camera

export const supernova: SceneDef = {
  id: 'supernova',
  title: 'Сверхновая',
  enter: 'eclipse',
  beats: [
    { dur: 2.6, hold: 5 },
    { dur: 1.4, hold: 4, cues: [{ at: 0.1, sfx: 'implode' }] },
    { dur: 6, hold: 5, cues: [{ at: 0, sfx: 'boom' }] },
  ],
  audio: {
    bed: [
      { use: 'void', gain: (s) => 0.8 - 0.6 * s.p[1]! + 0.5 * s.p[2]! },
      { use: 'nebula', gain: (s) => 0.8 * s.p[2]! },
    ],
    music: {
      // tension builds while the core fails; the explosion cuts the music, then only bells drift in
      pad: (s) => 0.7 * (1 - s.k(2, 0, 0.3)),
      bass: (s) => (0.5 + 0.5 * s.p[1]!) * (1 - s.k(2, 0, 0.3)),
      pulse: (s) => (0.4 + 0.6 * s.p[1]!) * (1 - s.k(2, 0, 0.3)),
      glow: (s) => 0.6 * s.k(2, 2, 6),
    },
  },
  notes: [
    'У звезды в десять и больше раз тяжелее Солнца путь другой. В её ядре синтез идёт дальше: гелий в углерод, дальше кислород, неон, кремний — слоями, как луковица. И наконец железо.',
    'На железе синтез останавливается: из него энергию уже не получить. Ядро теряет опору и рушится под собственным весом — меньше чем за секунду.',
    'Падающие слои отскакивают от сверхплотного ядра — взрыв сверхновой. На несколько недель одна звезда светит ярче всей своей галактики и разбрасывает по космосу новые элементы.',
  ],
  create({ gfx, view, text, post, rng }) {
    const world = createWorld(gfx, { fov: 32, view, msaaEncode: true });
    world.focus = [1330, 540];
    const chain = post.chain('hot', { bloom: { threshold: 1 } });
    const flash = world.pass(coronaFrag, { uStar: new Vector3(), uR: 0.05, uColor: lin('#cfe0ff', 1), uAmount: 0, uReach: 6, uStreak: 0.5, uBase: 1 });

    // the onion: nested shells, each with the wedge cut out
    const geo = new SphereGeometry(1, 96, 48);
    const shells = LAYERS.map(([, r, col], i) => {
      const u = { uColor: { value: lin(col, 1) }, uBright: { value: 1 }, uCut: { value: 0 }, uCutDir: { value: CUT_DIR }, uTime: { value: 0 }, uSeed: { value: i * 7 } };
      const m = new Mesh(geo, new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: shellFrag, uniforms: u, side: DoubleSide }));
      m.scale.setScalar(r);
      return { mesh: m, u, r };
    });
    const shockU = { uI: { value: 0 }, uTime: { value: 0 } };
    const shock = new Mesh(
      new SphereGeometry(1, 64, 32),
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: shockFrag, uniforms: shockU, blending: AdditiveBlending, transparent: true, depthWrite: false, side: BackSide }),
    );

    const r = rng(9);
    const seeds = new Float32Array(DEBRIS * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = r();
    const dgeo = new BufferGeometry();
    dgeo.setAttribute('position', new BufferAttribute(new Float32Array(DEBRIS * 3), 3));
    dgeo.setAttribute('seed', new BufferAttribute(seeds, 4));
    const du = { uBlast: { value: 0 }, uTime: { value: 0 }, uPx: { value: 500 }, uLayerCol: { value: LAYERS.map(([, , c]) => new Vector3(...lin(c, 1).toArray())) } };
    const debris = new Points(
      dgeo,
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: debrisVert, fragmentShader: debrisFrag, uniforms: du, blending: AdditiveBlending, transparent: true, depthWrite: false }),
    );
    debris.frustumCulled = false;

    const ts = typesetter(text);
    ts.header(10, 'сверхновая', 'Смерть гиганта');
    const b0 = ts.body('В массивной звезде синтез идёт дальше — слоями, как луковица. До железа.', 270);
    const b1 = ts.body('Железо не горит. Ядро теряет опору и рушится — меньше чем за секунду.', 400, { color: '#dfe3ee' });
    const f = ts.fact('ярче галактики', 'несколько недель светит одна звезда — и разбрасывает новые элементы', X0, 560, { size: 76, color: WARM });
    const tags = LAYERS.map(([name]) =>
      text.block(name, { font: 'strong', size: 22, anchor: [0.5, 0.5], color: '#ffffff', outline: { width: 0.07, color: '#05060a' } }),
    );
    ts.all.push(...tags);
    ts.at(0, b0, { at: 0.5, until: 2 });
    ts.at(0, tags, { at: 1.6, by: 'block', fx: text.fx.pop(), dur: 0.5, until: 1 });
    ts.at(1, b1, { at: 0.2, until: 2 });
    ts.at(2, f, { at: 1.2 });

    let sk: ReturnType<typeof sky> | null = null;
    const p = new Vector3();
    // tags on one face of the wedge, a little above the equator
    const face = new Vector3(Math.cos(CUT_DIR - 0.75), 0.36, Math.sin(CUT_DIR - 0.75)).normalize();

    return {
      async init() {
        const t = await textures(gfx, { milky: milkyUrl });
        sk = sky(t.milky, 0.1);
        world.scene.add(sk.mesh, ...shells.map((s) => s.mesh), shock, debris);
      },
      update(s) {
        if (!sk) return;
        world.shots(
          s,
          { pos: [1.5, 1.4, 4.6], look: [0, 0, 0], fov: 32 },
          [
            { beat: 0, pos: [1.6, 1.25, 4.2] },
            { beat: 1, pos: [1.2, 0.9, 3.6], ease: ease.in2 },
            { beat: 2, pos: [2.6, 1.9, 9], from: 0.1, to: 4 },
          ],
          0.03,
        );
        sk.mesh.position.copy(world.camera.position);
        const open = s.k(0, 0.6, 2.4, ease.io3);
        const fall = s.k(1, 0, 1.2, ease.in3);
        const blast = s.k(2, 0, 6, ease.out2);
        const gone = Math.min(1, blast * 12);
        shells.forEach((sh, i) => {
          sh.u.uCut.value = open * 0.75;
          sh.u.uTime.value = s.t;
          // everything sinks a little as the core falls; the iron core collapses to a point
          const k = i === 5 ? 1 - 0.95 * fall : 1 - 0.06 * fall * (6 - i) / 6;
          sh.mesh.scale.setScalar(sh.r * k);
          sh.mesh.visible = gone < 1;
          sh.u.uBright.value = (i === 0 ? 0.55 : 0.85) * (1 - gone);
        });
        shockU.uI.value = blast > 0 ? 2.2 * (1 - blast) : 0;
        shockU.uTime.value = s.t;
        shock.scale.setScalar(0.3 + blast * 3.1);
        shock.visible = blast > 0;
        du.uBlast.value = blast;
        du.uTime.value = s.t;
        du.uPx.value = world.target.height / (2 * Math.tan((world.camera.fov * Math.PI) / 360));
        const peak = blast > 0 ? Math.exp(-blast * 7) * (s.reduced ? 0.3 : 1) : 0;
        flash.uniforms.uAmount!.value = 3 * fall * (1 - gone) + 40 * peak;
        chain.params.exposure = -0.3 + 0.8 * peak;
        // layer tags sit on the cut face, along its centre line
        LAYERS.forEach(([, ro], i) => {
          const inner = LAYERS[i + 1]?.[1] ?? 0;
          world.project(p.copy(face).multiplyScalar(((ro + inner) / 2) * (1 - 0.06 * fall)), p);
          tags[i]!.x = p.x;
          tags[i]!.y = p.y;
        });
        ts.update(s);
      },
      handoff: {
        point: () => {
          world.project(p.set(0, 0, 0), p);
          return { x: p.x, y: p.y, r: 30 };
        },
        palette: () => ({ colors: ['#cfe0ff', '#ff7a4a', '#ffd070'] }),
      },
      render(out) {
        world.draw();
        flash.render(chain.input);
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
