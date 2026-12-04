// 09 Planetary nebula, in 3D: 240 000 grains of glowing gas — teal oxygen
// inside, a red filamentary rim, a faint outer halo, cometary knots — expand
// around the white dwarf; the camera slowly circles so the shells read as shells.
import { createWorld, ease, type SceneDef } from '@engine';
import { AdditiveBlending, BufferAttribute, BufferGeometry, GLSL3, Group, type LineBasicMaterial, Points, RawShaderMaterial, Vector3 } from 'three';
import milkyUrl from '../assets/milkyway.webp?url';
import { disposeTree, lin, orbit, refreshTextures, sky, star, textures } from '../lib/bodies';
import coronaFrag from '../lib/corona.frag.glsl';
import { COOL, typesetter, X0 } from '../lib/ui';
import grainFrag from './protostar.frag.glsl';
import vert from './planetary.vert.glsl';

const COUNTS = [90000, 110000, 28000, 14000];
const SIZE = 1.05;
const DWARF = 0.035;

export const planetary: SceneDef = {
  id: 'planetary',
  title: 'Последний выдох',
  enter: 'accrete',
  beats: [
    { dur: 4, hold: 4 },
    { dur: 1.6, hold: 4, cues: [{ at: 0.2, sfx: 'chime' }] },
    { dur: 1.6, hold: 5 },
  ],
  audio: {
    bed: [{ use: 'nebula', gain: 0.7 }, { use: 'choir', gain: (s) => 0.4 * s.p[0]! }],
    music: { pad: 0.8, glow: 1 },
  },
  notes: [
    'Красный гигант нестабилен: он пульсирует и сбрасывает внешние оболочки. Газ разлетается и светится — это планетарная туманность. С планетами она ничего общего не имеет, просто в старые телескопы была похожа на диск планеты.',
    'В центре остаётся ядро — белый карлик. Примерно масса Солнца, сжатая в шар размером с Землю. Синтеза в нём больше нет: он просто остывает миллиарды лет.',
    'Плотность чудовищная: чайная ложка вещества белого карлика весила бы несколько тонн. А газ туманности уносит в космос углерод и азот, выплавленные звездой.',
  ],
  create({ gfx, view, text, post, rng }) {
    const world = createWorld(gfx, { fov: 30, view, msaaEncode: true });
    world.focus = [1320, 540];
    const chain = post.chain('deep', { bloom: { strength: 0.42, threshold: 0.7 } });
    const glow = world.pass(coronaFrag, { uStar: new Vector3(), uR: DWARF, uColor: lin('#cfdcff', 1), uAmount: 0, uReach: 3, uStreak: 0.2, uBase: 1 });

    const n = COUNTS.reduce((a, b) => a + b, 0);
    const r = rng(4);
    const seeds = new Float32Array(n * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = r();
    const kind = new Float32Array(n);
    let at = 0;
    COUNTS.forEach((c, k) => {
      kind.fill(k, at, at + c);
      at += c;
    });
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('seed', new BufferAttribute(seeds, 4));
    geo.setAttribute('aKind', new BufferAttribute(kind, 1));
    const nu = { uTime: { value: 0 }, uGrow: { value: 0 }, uPx: { value: 500 }, uI: { value: 0 } };
    const gas = new Points(geo, new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: grainFrag, uniforms: nu, blending: AdditiveBlending, transparent: true, depthWrite: false }));
    gas.frustumCulled = false;
    const nebula = new Group();
    nebula.add(gas);
    nebula.scale.setScalar(SIZE);
    // the long axis leans, like most real ones
    nebula.rotation.set(0.35, 0, -0.55);

    const dwarf = star({ cells: 20, bright: 4, temp: 1, spots: 0, detail: 32 });
    dwarf.mesh.scale.setScalar(DWARF);
    // a marker ring around the dwarf, always facing the camera
    const ring = orbit(0.16, '#a9c8ff', 0, 96);
    ring.rotation.x = Math.PI / 2;
    const marker = new Group();
    marker.add(ring);

    const ts = typesetter(text);
    ts.header(9, 'последний выдох', 'Планетарная туманность');
    const b0 = ts.body('Звезда сбрасывает внешние слои. Газ уносит углерод и азот, выплавленные внутри.', 270);
    const b1 = ts.body([{ text: 'Белый карлик', color: COOL }, ': масса Солнца в шаре размером с Землю.'], 440);
    const f = ts.fact('≈ 5 тонн', 'весила бы чайная ложка вещества белого карлика', X0, 560, { width: 440 });
    const wd = ts.label('БЕЛЫЙ КАРЛИК', 0, 0, { size: 15, color: COOL });
    ts.at(0, b0, { at: 1 });
    ts.at(1, [b1, wd]);
    ts.at(2, f);

    let sk: ReturnType<typeof sky> | null = null;
    const p = new Vector3();

    return {
      async init() {
        const t = await textures(gfx, { milky: milkyUrl });
        sk = sky(t.milky, 0.06);
        world.scene.add(sk.mesh, nebula, dwarf.mesh, marker);
      },
      update(s) {
        if (!sk) return;
        // a slow arc around the nebula: parallax shows the shells' depth
        const arc = s.reduced ? 0 : s.t * 0.035;
        const d = 9;
        world.shots(
          s,
          { pos: [Math.sin(arc) * d, 1.2, Math.cos(arc) * d], look: [0, 0, 0], fov: 30 },
          [{ beat: 1, pos: [Math.sin(arc) * 7.4, 0.9, Math.cos(arc) * 7.4] }],
        );
        sk.mesh.position.copy(world.camera.position);
        const inn = s.k(0, 0, 1, ease.out2);
        const grow = s.k(0, 0, 4, ease.out3) + (s.reduced ? 0 : 0.002 * s.t);
        const focus = s.k(1, 0, 1.4, ease.io2);
        nu.uTime.value = s.t;
        nu.uGrow.value = grow;
        nu.uI.value = inn * (1 - 0.25 * focus);
        nu.uPx.value = (world.target.height / (2 * Math.tan((world.camera.fov * Math.PI) / 360))) * SIZE;
        nebula.rotation.y = s.t * 0.02;
        dwarf.u.uTime.value = s.t;
        dwarf.u.uBright.value = 4 * inn * (0.7 + 0.6 * focus);
        glow.uniforms.uAmount!.value = inn * (0.6 + 0.8 * focus);
        marker.lookAt(world.camera.position);
        (ring.material as LineBasicMaterial).opacity = 0.6 * focus * (1 - s.k(2, 0, 1));
        world.project(p.set(0, 0, 0), p);
        wd.x = p.x + 48;
        wd.y = p.y - 52;
        chain.params.exposure = -0.1;
        ts.update(s);
      },
      handoff: {
        point: () => {
          world.project(p.set(0, 0, 0), p);
          return { x: p.x, y: p.y, r: 20 };
        },
        palette: () => ({ colors: ['#3fd0d8', '#ff3a44', '#d8e4ff'] }),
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
