// 07 Transmission spectroscopy: during a transit a little starlight passes
// through the planet's atmosphere; each gas takes out its own wavelengths, so
// at those wavelengths the planet looks slightly bigger. The close-up shows the
// lit ring of air around the dark planet; the plot below builds the spectrum
// point by point, with the bands of methane and carbon dioxide that JWST found
// at K2-18 b (2023). The plotted data are schematic, shaped after that result.
import { createWorld, ease, type SceneDef } from '@engine';
import { AdditiveBlending, Color, GLSL3, Mesh, PlaneGeometry, RawShaderMaterial, Vector3 } from 'three';
import { lin, planetBody, starBody } from '../lib/bodies';
import { sky } from '../lib/sky';
import { CYAN, FAINT, GOLD, INK, presence, type, X0 } from '../lib/ui';
import vert from './limb.vert.glsl';
import frag from './limb.frag.glsl';
import dataFrag from './spectrum-data.frag.glsl';

const PLOT = [760, 770, 1000, 200] as const;
const STRIP = [760, 996, 1000, 22] as const;
const L0 = 0.8;
const L1 = 5.2;
const PR = 1.6;           // planet radius (world)
const STAR = new Vector3(0.6, 3.2, -40);

const xOf = (l: number) => PLOT[0] + ((l - L0) / (L1 - L0)) * PLOT[2];

export const spectrum: SceneDef = {
  id: 'spectrum',
  title: 'Спектр атмосферы',
  enter: { use: 'prism', params: { shape: 'facets', cells: 5, dispersion: 1.2, duration: 1.7 } },
  beats: [
    { dur: 3, hold: 5 },
    { dur: 4.2, hold: 7 },
    { dur: 2.6, hold: 7, cues: [{ at: 0.3, sfx: 'figure' }] },
  ],
  audio: {
    bed: { use: 'space', gain: 0.5 },
    music: { pad: 0.5, bass: 0.5, pulse: 0.6, bells: 0.3 },
  },
  notes: [
    'Как узнать, из чего состоит воздух планеты, которую мы даже не видим? Во время транзита крошечная доля света звезды проходит сквозь кольцо её атмосферы. Газы поглощают свет каждый на своих длинах волн.',
    'Там, где газ поглощает, атмосфера непрозрачна — и планета на этой длине волны кажется чуть больше, транзит чуть глубже. Разница — сотые доли процента. Измеряя глубину транзита на сотнях длин волн, мы получаем спектр — отпечатки молекул.',
    'K2-18 b — планета в восемь с половиной раз массивнее Земли, в зоне обитаемости красного карлика, в 124 световых годах от нас. В 2023 году «Уэбб» нашёл в её атмосфере метан и углекислый газ. Возможно, под водородной атмосферой там океан — это пока гипотеза, её проверяют.',
  ],
  create({ gfx, view, text, post, fx }) {
    const world = createWorld(gfx, { fov: 30, view, msaaEncode: true, far: 3000 });
    world.focus = [1370, 420];
    const chain = post.chain('night', { taa: { on: true } }, { world });
    const heavens = sky({ seed: 18, count: 7000, bright: 0.45 });
    world.scene.add(heavens.group);

    const star = starBody({ kelvin: 3500, radius: 10.8, bright: 1.7, cells: 40, spots: 0.5, glow: 0.22, reach: 0.35, spikes: 0 });
    star.group.position.copy(STAR);
    world.scene.add(star.group);
    const sunCol = new Color().copy(star.u.uColor.value).multiplyScalar(3.5);

    const planet = planetBody(gfx, { kind: 'ocean', colors: ['#0a1c34', '#1d3550', '#cfd8e6'], seed: 9, atmo: '#9cc4ff', atmoAmount: 1, clouds: 0.7, radius: PR, res: 2048, ambient: 0.002 });
    world.scene.add(planet.mesh);

    const lu = {
      uSize: { value: PR * 1.25 },
      uR: { value: 1 / 1.25 },
      uH: { value: 0.016 },
      uGain: { value: 0 },
      uBias: { value: [0, 1] },
      uColor: { value: lin('#a9c9ff', 1) },
      uDeep: { value: lin('#ff9a5a', 1) },
      uTime: { value: 0 },
    };
    const ring = new Mesh(
      new PlaneGeometry(2, 2),
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: frag, uniforms: lu, blending: AdditiveBlending, transparent: true, depthWrite: false }),
    );
    ring.frustumCulled = false;
    ring.renderOrder = 6;
    world.scene.add(ring);

    const data = gfx.pass(
      dataFrag,
      { uStage: [0, 0, 1, 1], uPlot: [...PLOT], uStrip: [...STRIP], uReveal: 0, uLines: 0, uShow: 0, uFocusCO2: 0, uFocusCH4: 0 },
      { blend: 'alpha', label: 'spectrum data' },
    );
    const du = data.uniforms;

    const ty = type(text);
    ty.chapter(7, 'спектр', 'Свет сквозь чужой воздух');
    const b0 = ty.body('Во время транзита немного света звезды проходит сквозь атмосферу планеты. Каждый газ поглощает свои длины волн.', X0, 330, { width: 520 });
    ty.at(0, b0, { at: 1.1, until: 1 });
    const b1 = ty.body('Где газ поглощает, планета кажется чуть больше, а транзит — глубже. Из таких долей процента складывается состав атмосферы.', X0, 330, { width: 520, color: INK });
    ty.at(1, b1, { at: 0.2, until: 2 });
    const f2 = ty.figure('K2-18 b', 'в 124 световых годах, в зоне обитаемости красного карлика. В 2023 году «Уэбб» нашёл в её атмосфере метан и углекислый газ', X0, 330, { width: 500 });
    ty.at(2, f2, { at: 0.3 });

    const axisY = ty.label('ГЛУБИНА ТРАНЗИТА', PLOT[0], PLOT[1] - 26, { size: 12, color: FAINT });
    const ticks = [1, 2, 3, 4, 5].map((k) => ty.label(k === 5 ? '5 МКМ' : String(k), xOf(k), PLOT[1] + PLOT[3] * 0.88 + 14, { size: 12, color: FAINT, anchor: [0.5, 0] }));
    const ir = ty.label('ДЛИНА ВОЛНЫ  ·  ИНФРАКРАСНЫЙ СВЕТ В УСЛОВНЫХ ЦВЕТАХ', PLOT[0], STRIP[1] + STRIP[3] + 14, { size: 11, color: FAINT });
    ty.at(1, [axisY, ...ticks, ir], { at: 0.4, by: 'block', fx: text.fx.fade(), stagger: 0.04 });
    const mol = [
      ty.label('CH₄', xOf(3.32), PLOT[1] + (0.88 - 1.0 * 0.72) * PLOT[3] - 26, { size: 15, color: CYAN, anchor: [0.5, 1] }),
      ty.label('CH₄', xOf(2.3), PLOT[1] + (0.88 - 0.75 * 0.72) * PLOT[3] - 26, { size: 15, color: CYAN, anchor: [0.5, 1] }),
      ty.label('CO₂', xOf(4.3), PLOT[1] + (0.88 - 0.78 * 0.72) * PLOT[3] - 26, { size: 15, color: GOLD, anchor: [0.5, 1] }),
    ];
    ty.at(1, mol[1]!, { at: 2.0, by: 'block', fx: text.fx.fade() });
    ty.at(1, mol[0]!, { at: 2.7, by: 'block', fx: text.fx.fade() });
    ty.at(1, mol[2]!, { at: 3.4, by: 'block', fx: text.fx.fade() });
    const note = ty.label('СХЕМА ПО ДАННЫМ JWST, 2023', PLOT[0] + PLOT[2], STRIP[1] + STRIP[3] + 14, { size: 11, color: FAINT, anchor: [1, 0] });
    ty.at(2, note, { at: 1, by: 'block', fx: text.fx.fade() });

    const v = new Vector3();
    return {
      update(s) {
        world.shots(
          s,
          { pos: [0, 0, 16], look: [0, 0, 0], fov: 30 },
          [
            { beat: 0, pos: [0.2, 0.1, 15], ease: ease.out3, from: 0, to: 3 },
            { beat: 1, pos: [0.6, 0.3, 13.2], look: [0.1, 0.15, 0] },
            { beat: 2, pos: [-0.2, 0.1, 14.4], look: [0, 0, 0] },
          ],
          0.02,
        );
        heavens.follow(world.camera.position);
        heavens.sync(world.target.height, s.t, s.quality);
        star.update(s.t, s.quality);
        // the transit: the planet drifts across the disc
        planet.mesh.position.set(-0.9 + 0.035 * s.t, 0, 0);
        planet.mesh.rotation.y = s.t * 0.05;
        planet.u.uSunPos.value.copy(STAR);
        planet.u.uSunColor.value.copy(sunCol);
        planet.u.uTime.value = s.t;
        ring.position.copy(planet.mesh.position);
        lu.uTime.value = s.t;
        // the ring brightens as the talk turns to it
        lu.uGain.value = (3 + 4 * s.k(0, 1, 3, ease.io2)) * (0.7 + 0.3 * presence(s));
        lu.uH.value = 0.014 + 0.006 * s.k(1, 0, 2, ease.io2);

        const show = presence(s);
        du.uShow!.value = show * s.k(1, 0, 1, ease.io2);
        du.uReveal!.value = s.k(1, 0.6, 4.2, ease.linear);
        du.uLines!.value = s.k(1, 1.6, 4.2, ease.io2);
        du.uFocusCH4!.value = s.k(1, 2, 3.4, ease.io2) * (1 - 0.6 * s.k(2, 0, 1));
        du.uFocusCO2!.value = s.k(1, 3, 4.2, ease.io2);
        const a = fx.uv(0, 0);
        const b = fx.uv(1920, 1080);
        du.uStage!.value = [a[0], a[1], b[0], b[1]];
        chain.params.exposure = -0.45;
        ty.update(s);
      },
      handoff: {
        point: () => {
          world.project(v.copy(planet.mesh.position), v);
          return { x: v.x, y: v.y, r: 200 };
        },
        mesh: () => ({ geometry: planet.surface.geometry, matrix: planet.surface.matrixWorld, world }),
        palette: () => ({ colors: ['#a9c9ff', '#ffb07a', '#7fdcff'] }),
      },
      render(out) {
        world.draw();
        gfx.copy(world.target, chain.input);
        chain.render(out);
        data.render(out);
        text.draw(out, ty.all);
      },
      dispose() {
        heavens.dispose();
        star.dispose();
        planet.dispose();
        ring.geometry.dispose();
        (ring.material as RawShaderMaterial).dispose();
        data.dispose();
        world.dispose();
        chain.dispose();
      },
    };
  },
};
