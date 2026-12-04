// 11 Remnants, in 3D: a pulsar — a tiny hot sphere turning about its spin
// axis, two lighthouse beams along the tilted magnetic axis, dipole field
// loops — that collapses into a black hole: a pass traces photons round it,
// through its accretion disk, out to the lensed Milky Way.
import { createWorld, ease, type SceneDef } from '@engine';
import {
  AdditiveBlending,
  BufferGeometry,
  ConeGeometry,
  DoubleSide,
  Float32BufferAttribute,
  GLSL3,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  RawShaderMaterial,
  Vector3,
} from 'three';
import milkyUrl from '../assets/milkyway.webp?url';
import vert from '../lib/body.vert.glsl';
import { disposeTree, lin, refreshTextures, sky, star, textures } from '../lib/bodies';
import coronaFrag from '../lib/corona.frag.glsl';
import { COOL, typesetter, X0 } from '../lib/ui';
import beamFrag from './remnant-beam.frag.glsl';
import holeFrag from './remnant-hole.frag.glsl';

const NS = 0.12;
const TILT = 0.55;
const BEAM = 3.2;
/** World units per horizon radius. */
const HOLE = 0.25;

export const remnant: SceneDef = {
  id: 'remnant',
  title: 'Что остаётся',
  enter: 'dust',
  beats: [
    { dur: 1.8, hold: 4 },
    { dur: 1.6, hold: 5, cues: [{ at: 0.2, sfx: 'chime' }] },
    { dur: 3, hold: 4, cues: [{ at: 0.1, sfx: 'drop' }] },
    { dur: 1.6, hold: 5 },
  ],
  audio: {
    bed: [
      { use: 'pulsar', gain: (s) => 0.7 * (1 - s.p[2]!) * s.p[0]! },
      { use: 'void', gain: (s) => 0.4 + 0.6 * s.p[2]!, cutoff: (s) => 1500 - 1100 * s.p[2]! },
    ],
    music: { pad: 0.4, bass: (s) => 0.5 * (1 - s.p[2]!), glow: (s) => 0.4 + 0.4 * s.p[2]! },
  },
  notes: [
    'Что остаётся от ядра сверхновой? Чаще всего — нейтронная звезда: полторы-две массы Солнца в шаре размером с город. Протоны и электроны вдавлены друг в друга и стали нейтронами.',
    'Около двадцати километров в поперечнике. Многие вращаются с бешеной скоростью и бьют лучами из магнитных полюсов, как маяк, — это пульсары. Рекордсмен делает 716 оборотов в секунду.',
    'Если остаток тяжелее примерно трёх Солнц, сжатие не остановит уже ничто. Рождается чёрная дыра.',
    'Из-за горизонта событий не может вырваться даже свет. Мы видим только раскалённый газ вокруг — его изображение изогнуто гравитацией: верх диска виден и над дырой, и под ней.',
  ],
  create({ gfx, view, text, post, audio }) {
    const world = createWorld(gfx, { fov: 30, view, msaaEncode: true });
    world.focus = [1330, 540];
    const chain = post.chain('deep', { bloom: { strength: 0.45 } });
    const hole = world.pass(holeFrag, { uHole: new Vector3(), uS: HOLE, uAmount: 0, uDetail: 1, tSky: null, uSkyI: 0.08 });
    const glow = world.pass(coronaFrag, { uStar: new Vector3(), uR: NS, uColor: lin('#b8ccff', 0.8), uAmount: 0, uReach: 2.5, uStreak: 0.2, uBase: 0 }, { blend: 'add' });

    // the neutron star (drawn far larger than to scale) and its magnetosphere
    const ns = star({ cells: 14, bright: 3, temp: 1, spots: 0, detail: 48 });
    ns.mesh.scale.setScalar(NS);
    const beamU = { uColor: { value: lin('#9ab8ff', 1.4) }, uI: { value: 0 }, uLen: { value: BEAM }, uTime: { value: 0 } };
    const beamMat = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vert,
      fragmentShader: beamFrag,
      uniforms: beamU,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    // an open cone, apex at the star, opening along +y
    const cone = new ConeGeometry(0.3, BEAM, 48, 1, true).rotateX(Math.PI).translate(0, BEAM / 2, 0);
    const beams = [0, Math.PI].map((rz) => {
      const m = new Mesh(cone, beamMat);
      m.rotation.z = rz;
      return m;
    });
    const fieldMat = new LineBasicMaterial({ color: lin('#7f9cff', 0.9), transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false });
    const lines: Line[] = [];
    for (const L of [0.36, 0.6, 0.95, 1.45]) {
      for (let k = 0; k < 6; k++) {
        const phi = (k / 6) * Math.PI * 2 + L;
        const pts: number[] = [];
        for (let i = 0; i <= 96; i++) {
          // a dipole field line: r = L sin²θ, θ from the magnetic axis
          const th = 0.02 + (i / 96) * (Math.PI - 0.04);
          const r = L * Math.sin(th) ** 2;
          if (r < NS * 1.02) continue;
          pts.push(r * Math.sin(th) * Math.cos(phi), r * Math.cos(th), r * Math.sin(th) * Math.sin(phi));
        }
        const g = new BufferGeometry();
        g.setAttribute('position', new Float32BufferAttribute(pts, 3));
        lines.push(new Line(g, fieldMat));
      }
    }
    const magnetic = new Group();
    magnetic.rotation.z = TILT;
    magnetic.add(...beams, ...lines);
    const pulsar = new Group();
    pulsar.add(ns.mesh, magnetic);

    const ts = typesetter(text);
    ts.header(11, 'что остаётся', 'Звёздные останки');
    const b0 = ts.body([{ text: 'Нейтронная звезда', color: COOL }, ': полторы массы Солнца в шаре размером с город.'], 270);
    const f1 = ts.fact('20 км', 'в поперечнике', X0, 400, { width: 240 });
    const f2 = ts.fact('716 об/с', 'у самого быстрого из известных пульсаров', X0 + 300, 400, { width: 320 });
    const b2 = ts.body('Если остаток тяжелее ~3 Солнц, сжатие не остановить: рождается чёрная дыра.', 270, { color: '#dfe3ee' });
    const f3 = ts.fact('даже свет', 'не вырвется из-за горизонта событий. Видно лишь раскалённый газ вокруг', X0, 400, { size: 80 });
    const note = ts.label('НЕЙТРОННАЯ ЗВЕЗДА НЕ В МАСШТАБЕ', 0, 0, { size: 13, anchor: [0.5, 0] });
    ts.at(0, b0, { at: 0.5, until: 2 });
    ts.at(0, note, { at: 1, fx: text.fx.fade(), by: 'block', until: 2, alpha: 0.8 });
    ts.at(1, [...f1, ...f2], { until: 2 });
    ts.at(2, b2, { at: 1 });
    ts.at(3, f3);

    let sk: ReturnType<typeof sky> | null = null;
    const p = new Vector3();
    const axis = new Vector3();
    const toCam = new Vector3();

    return {
      async init() {
        const t = await textures(gfx, { milky: milkyUrl });
        sk = sky(t.milky, 0.08);
        hole.uniforms.tSky!.value = t.milky;
        world.scene.add(sk.mesh, pulsar);
      },
      update(s) {
        if (!sk) return;
        world.shots(
          s,
          { pos: [0.4, 0.7, 5.4], look: [0, 0, 0], fov: 30 },
          [
            { beat: 1, pos: [0.9, 0.5, 4.8] },
            { beat: 2, from: 0.3, to: 3, pos: [0, 0.62, 7.5], look: [0, 0, 0] },
          ],
          s.p[2]! > 0 ? 0.02 : 0.04,
        );
        sk.mesh.position.copy(world.camera.position);
        const inn = s.k(0, 0, 1.8, ease.out2);
        const fall = s.k(2, 0, 2.6, ease.io3);
        // a slow, readable spin (the real ones turn up to hundreds of times a second)
        const spin = s.t * (s.reduced ? 0.8 : 2.4);
        pulsar.rotation.y = spin;
        // the star shrinks into the hole; the beams and loops go out first
        const left = 1 - fall;
        pulsar.visible = left > 0.02;
        pulsar.scale.setScalar(Math.max(1e-3, 1 - 0.9 * ease.in2(fall)));
        // a beam swinging past us makes the star flash
        axis.set(0, 1, 0).applyEuler(magnetic.rotation).applyAxisAngle(p.set(0, 1, 0), spin);
        toCam.copy(world.camera.position).normalize();
        const facing = Math.abs(axis.dot(toCam)) ** 10;
        // each time a beam sweeps past us the star flashes: a zap with it, fading as the star falls in
        const lit = inn * left * Math.max(0, 1 - fall * 2.5);
        // (the axis never points straight at us: the closest pass is when it lines up with us seen from above)
        const pass = Math.abs(axis.x * toCam.x + axis.z * toCam.z) / (Math.hypot(axis.x, axis.z) * Math.hypot(toCam.x, toCam.z) + 1e-6);
        audio.when('beam', lit > 0.2 && pass > 0.97, 'beam', { gain: lit });
        ns.u.uTime.value = s.t;
        ns.u.uBright.value = 3 * inn * (1 + 3 * facing) * left;
        beamU.uI.value = inn * (0.8 + 1.5 * facing) * Math.max(0, 1 - fall * 2.5);
        beamU.uTime.value = s.t;
        fieldMat.opacity = 0.3 * inn * Math.max(0, 1 - fall * 3);
        const gu = glow.uniforms;
        gu.uR!.value = NS * pulsar.scale.x;
        gu.uAmount!.value = inn * (0.5 + 2 * facing) * left;
        hole.uniforms.uAmount!.value = fall;
        hole.uniforms.uDetail!.value = s.quality;
        world.project(p.set(0, -NS - 0.9, 0), p);
        note.x = p.x;
        note.y = p.y;
        chain.params.exposure = -0.15;
        ts.update(s);
      },
      handoff: {
        point: () => {
          world.project(p.set(0, 0, 0), p);
          return { x: p.x, y: p.y, r: 60 };
        },
        palette: () => ({ colors: ['#ffb060', '#8fb0ff', '#fff0d8'] }),
      },
      render(out) {
        world.draw();
        hole.render(chain.input);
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
