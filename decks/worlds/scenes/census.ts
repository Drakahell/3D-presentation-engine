// 04 The census: six thousand known planets, every system drawn round one
// centre on a common (logarithmic) scale of orbit size, each dot moving at
// its own speed. Coloured by kind, the commonest turn out to be planets
// between Earth and Neptune — which our own system lacks; then the Solar
// System's orbits are laid over the crowd for comparison.
// The population is synthetic but follows the real mix and orbit ranges.
import { createWorld, ease, rng, type SceneDef } from '@engine';
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, Float32BufferAttribute, GLSL3, Group, LineBasicMaterial, LineSegments, Points, RawShaderMaterial, Vector3 } from 'three';
import { lin, orbitLine } from '../lib/bodies';
import { sky } from '../lib/sky';
import { DIM, FAINT, INK, type, X0 } from '../lib/ui';
import frag from './census.frag.glsl';
import vert from './census.vert.glsl';

const N = 6000;
/** Chart radius of an orbit of `au` astronomical units. */
const chart = (au: number) => 1.2 + 3.1 * Math.log10(au / 0.01);

const CLASSES = [
  { name: 'ГОРЯЧИЕ ЮПИТЕРЫ', color: '#ff8a5c', share: 0.08, a: [0.015, 0.1], r: [8, 16] },
  { name: 'ГАЗОВЫЕ ГИГАНТЫ', color: '#f1c27a', share: 0.14, a: [0.3, 8], r: [6, 13] },
  { name: 'МИНИ-НЕПТУНЫ', color: '#7fdcff', share: 0.36, a: [0.03, 1.2], r: [2, 4] },
  { name: 'СУПЕРЗЕМЛИ', color: '#8ff0b8', share: 0.3, a: [0.015, 0.8], r: [1.25, 2] },
  { name: 'РАЗМЕРОМ С ЗЕМЛЮ', color: '#dfe8ff', share: 0.12, a: [0.01, 0.6], r: [0.6, 1.25] },
] as const;

const SOLAR = [
  { name: 'МЕРКУРИЙ', au: 0.39 },
  { name: 'ВЕНЕРА', au: 0.72 },
  { name: 'ЗЕМЛЯ', au: 1 },
  { name: 'МАРС', au: 1.52 },
  { name: 'ЮПИТЕР', au: 5.2 },
  { name: 'САТУРН', au: 9.6 },
] as const;

export const census: SceneDef = {
  id: 'census',
  title: 'Перепись планет',
  enter: { use: 'morph', params: { duration: 2.6, swirl: 0.6 } },
  beats: [
    { dur: 3, hold: 4 },
    { dur: 2.4, hold: 6 },
    { dur: 2.6, hold: 6 },
  ],
  audio: {
    bed: { use: 'space', gain: 0.5 },
    music: { pad: 0.5, bass: 0.55, arp: 0.55, bells: 0.3 },
  },
  notes: [
    'Вот все известные сегодня экзопланеты — больше шести тысяч — на одной схеме. Каждая точка — планета, каждая на своей орбите; системы наложены друг на друга вокруг общего центра. Чем дальше от центра, тем шире орбита.',
    'Раскрасим их по типам. Горячие юпитеры, как первая находка, оказались редкостью: их просто легче найти. Самые частые планеты — промежуточные: суперземли, в полтора-два раза больше Земли, и мини-нептуны с толстой газовой оболочкой.',
    'А теперь положим сверху нашу Солнечную систему. У нас нет ни горячих юпитеров, ни суперземель, а большинство найденных планет теснятся ближе к своим звёздам, чем Меркурий к Солнцу. Отчасти это свойство методов: близкие планеты легче заметить. Но и наша система, похоже, не самая типичная.',
  ],
  create({ gfx, view, text, post }) {
    const world = createWorld(gfx, { fov: 32, view, msaaEncode: true, far: 2000 });
    world.focus = [1290, 540];
    const chain = post.chain('data', { taa: { on: true } }, { world });
    const heavens = sky({ seed: 57, count: 7000, bright: 0.45 });
    heavens.u.far.uSize.value = 1.3;
    heavens.u.far.uGain.value = 1.1;
    world.scene.add(heavens.group);

    // ---- the population
    const r = rng(404);
    const orb = new Float32Array(N * 4);
    const cls = new Float32Array(N * 3);
    const pos = new Float32Array(N * 3); // unused by the shader (bounds only)
    const counts: number[] = [];
    let i = 0;
    CLASSES.forEach((c, ci) => {
      const n = ci === CLASSES.length - 1 ? N - i : Math.round(N * c.share);
      counts.push(n);
      for (let k = 0; k < n; k++, i++) {
        const au = c.a[0] * Math.pow(c.a[1] / c.a[0], r() ** (ci === 1 ? 1 : 1.4));
        const rad = c.r[0] + (c.r[1] - c.r[0]) * r() ** 1.5;
        const R = chart(au);
        orb.set([R, r() * Math.PI * 2, 0.55 * Math.pow(au / 0.05, -0.75), (r() - 0.5) * 0.04], i * 4);
        cls.set([ci, 1.1 + 1.25 * Math.log2(rad + 1), r()], i * 3);
      }
    });
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('aOrb', new BufferAttribute(orb, 4));
    geo.setAttribute('aCls', new BufferAttribute(cls, 3));
    const u = {
      uPx: { value: 1 },
      uTime: { value: 0 },
      uReveal: { value: 0 },
      uColour: { value: 0 },
      uFocus: { value: [1, 1, 1, 1, 1] },
      uClass: { value: CLASSES.map((c) => lin(c.color, 1.6)) },
    };
    const points = new Points(geo, new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: frag, uniforms: u, blending: AdditiveBlending, transparent: true, depthWrite: false }));
    points.frustumCulled = false;
    const disc = new Group();
    disc.add(points);
    world.scene.add(disc);

    // faint orbits of one planet in fifteen
    const seg: number[] = [];
    const segCol: number[] = [];
    const tmp = new Color();
    for (let k = 0; k < N; k += 15) {
      const R = orb[k * 4]!;
      tmp.copy(lin(CLASSES[cls[k * 3]!]!.color)).multiplyScalar(0.06);
      const n = 96;
      for (let j = 0; j < n; j++) {
        const a0 = (j / n) * Math.PI * 2;
        const a1 = ((j + 1) / n) * Math.PI * 2;
        seg.push(Math.cos(a0) * R, 0, Math.sin(a0) * R, Math.cos(a1) * R, 0, Math.sin(a1) * R);
        segCol.push(tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b);
      }
    }
    const og = new BufferGeometry();
    og.setAttribute('position', new Float32BufferAttribute(seg, 3));
    og.setAttribute('color', new Float32BufferAttribute(segCol, 3));
    const orbitMat = new LineBasicMaterial({ vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0 });
    const orbits = new LineSegments(og, orbitMat);
    orbits.frustumCulled = false;
    disc.add(orbits);

    // the Solar System for comparison
    const solar = new Group();
    const solarLines = SOLAR.map((p) => {
      const l = orbitLine(chart(p.au), lin('#ffe6b0', 3), 1, 256);
      solar.add(l);
      return l;
    });
    disc.add(solar);
    // a centre star
    const centre = new Points(
      new BufferGeometry().setAttribute('position', new Float32BufferAttribute([0, 0, 0], 3)),
      new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: 'precision highp float; in vec3 position; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform float uPx; void main(){ gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position,1.); gl_PointSize = 90. * uPx; }',
        fragmentShader: 'precision highp float; out vec4 o; void main(){ float r = length(gl_PointCoord*2.-1.); float k = exp(-r*r*40.)*6. + exp(-r*6.)*.25; o = vec4(vec3(1., .86, .66)*k, 1.); }',
        uniforms: { uPx: { value: 1 } },
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    centre.frustumCulled = false;
    disc.add(centre);

    // ---- text
    const ty = type(text);
    ty.chapter(4, 'перепись', 'Шесть тысяч миров');
    const b0 = ty.body('Все известные экзопланеты на одной схеме: каждая точка — планета, системы наложены вокруг общего центра. Дальше от центра — шире орбита.', X0, 330, { width: 520 });
    ty.at(0, b0, { at: 0.9, until: 1 });
    const legend = CLASSES.map((c, k) => ty.label(`●  ${c.name}`, X0, 640 + k * 34, { size: 15, color: c.color }));
    const pct = CLASSES.map((_c, k) => ty.label(`${Math.round((counts[k]! / N) * 100)} %`, X0 + 360, 640 + k * 34, { size: 15, color: DIM, anchor: [1, 0] }));
    ty.at(1, [...legend, ...pct], { at: 0.3, by: 'block', fx: text.fx.fade(), stagger: 0.2 });
    const b1 = ty.body('Чаще всего встречаются планеты между Землёй и Нептуном — суперземли и мини-нептуны.', X0, 330, { width: 520, color: INK });
    ty.at(1, b1, { at: 0.2, until: 2 });
    const b2 = ty.body('В Солнечной системе таких нет. А большинство найденных планет ближе к своей звезде, чем Меркурий к Солнцу.', X0, 330, { width: 520, color: INK });
    ty.at(2, b2, { at: 0.3 });
    const note = ty.label('СХЕМА: РАССТОЯНИЯ В ЛОГАРИФМИЧЕСКОМ МАСШТАБЕ', X0, 1000, { size: 12, color: FAINT });
    ty.at(0, note, { at: 1.6, by: 'block', fx: text.fx.fade() });
    const solarLabels = SOLAR.map((p) => ty.label(p.name, 0, 0, { size: 13, color: '#ffe6b0', anchor: [0, 0.5], tracking: 0.2 }));
    ty.at(2, solarLabels, { at: 1, by: 'block', fx: text.fx.fade(), stagger: 0.15 });

    const v = new Vector3();
    const hand = new Float32Array(N * 3);
    const handCol = new Float32Array(N * 3);
    let lastT = 0;
    return {
      update(s) {
        world.shots(
          s,
          { pos: [0, 21, 30], look: [0, -1, 0], fov: 32 },
          [
            { beat: 0, pos: [2.5, 19, 27], ease: ease.out3, from: 0, to: 3 },
            { beat: 1, pos: [4, 17.5, 26] },
            { beat: 2, pos: [1, 24, 21], look: [0, -1.2, 0] },
          ],
          0.03,
        );
        heavens.follow(world.camera.position);
        heavens.sync(world.target.height, s.t, s.quality);
        const px = world.target.height / 1080;
        u.uPx.value = px;
        (centre.material as RawShaderMaterial).uniforms.uPx!.value = px;
        u.uTime.value = s.t;
        lastT = s.t;
        // the planets arrive with the transition (the star's light becomes them)
        u.uReveal.value = 1;
        u.uColour.value = s.k(1, 0, 1.4, ease.io2);
        const sub = 1 - 0.65 * s.k(1, 1.2, 2.4, ease.io2);
        const quiet = 1 - 0.55 * s.k(2, 0, 1.2, ease.io2);
        u.uFocus.value = [sub * quiet, sub * quiet, quiet, quiet, sub * quiet];
        orbitMat.opacity = s.k(0, 1, 3) * (1 - 0.5 * s.k(2, 0, 1));
        const so = s.k(2, 0.2, 2, ease.io2);
        solar.visible = so > 0;
        solarLines.forEach((l, k) => {
          (l.material as LineBasicMaterial).opacity = Math.min(1, Math.max(0, so * 1.6 - k * 0.1));
          (l.material as LineBasicMaterial).transparent = true;
        });
        disc.rotation.y = -0.15 * s.t * 0.05;
        chain.params.exposure = -0.3;
        ty.update(s);
        SOLAR.forEach((p, k) => {
          // along the near side of each orbit, fanned out so they never overlap
          const th = Math.PI / 2 + 0.55 - k * 0.19;
          world.project(v.set(Math.cos(th) * chart(p.au), 0, Math.sin(th) * chart(p.au)).applyMatrix4(disc.matrixWorld), v);
          solarLabels[k]!.x = v.x + 8;
          solarLabels[k]!.y = v.y + 12;
        });
      },
      handoff: {
        instances: () => {
          // current positions of every planet (what the vertex shader computes)
          for (let k = 0; k < N; k++) {
            const R = orb[k * 4]!;
            const a = orb[k * 4 + 1]! + orb[k * 4 + 2]! * lastT;
            v.set(Math.cos(a) * R, Math.sin(a + orb[k * 4 + 3]! * 7) * orb[k * 4 + 3]! * R, Math.sin(a) * R).applyMatrix4(disc.matrixWorld);
            hand.set([v.x, v.y, v.z], k * 3);
            const c = u.uClass.value[cls[k * 3]!]!;
            const m = u.uColour.value;
            handCol.set([0.75 + (c.r - 0.75) * m, 0.82 + (c.g - 0.82) * m, 1 + (c.b - 1) * m], k * 3);
          }
          return { positions: hand, count: N, colors: handCol, world };
        },
        palette: () => ({ colors: ['#7fdcff', '#8ff0b8', '#f1c27a'] }),
      },
      render(out) {
        world.draw();
        gfx.copy(world.target, chain.input);
        chain.render(out);
        text.draw(out, ty.all);
      },
      dispose() {
        heavens.dispose();
        geo.dispose();
        (points.material as RawShaderMaterial).dispose();
        og.dispose();
        orbitMat.dispose();
        solarLines.forEach((l) => {
          l.geometry.dispose();
          (l.material as LineBasicMaterial).dispose();
        });
        centre.geometry.dispose();
        (centre.material as RawShaderMaterial).dispose();
        world.dispose();
        chain.dispose();
      },
    };
  },
};
