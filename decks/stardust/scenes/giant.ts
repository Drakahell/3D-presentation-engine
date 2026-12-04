// 08 Red giant, in 3D: the inner planets on their orbits; the Sun swells,
// cools and reddens, scorching and then swallowing Mercury and Venus.
import { createWorld, ease, type SceneDef } from '@engine';
import { Vector3 } from 'three';
import earthUrl from '../assets/earth-day.webp?url';
import marsUrl from '../assets/mars.webp?url';
import mercuryUrl from '../assets/mercury.webp?url';
import milkyUrl from '../assets/milkyway.webp?url';
import venusUrl from '../assets/venus.webp?url';
import { disposeTree, lin, orbit, planet, refreshTextures, sky, star, textures } from '../lib/bodies';
import coronaFrag from '../lib/corona.frag.glsl';
import { DIM, typesetter, WARM } from '../lib/ui';

// not to scale: orbits and sizes chosen to read on one screen
const PLANETS = [
  { name: 'Меркурий', orbit: 1.25, size: 0.055, angle: -2.2, atmo: undefined },
  { name: 'Венера', orbit: 1.85, size: 0.1, angle: -2.75, atmo: '#ffd9a0' },
  { name: 'Земля', orbit: 2.55, size: 0.105, angle: -2.3, atmo: '#6aa8ff' },
  { name: 'Марс', orbit: 3.5, size: 0.07, angle: -2.6, atmo: '#ffb090' },
] as const;
const R0 = 0.42;
const R1 = 2.45; // just inside the Earth's orbit
const TX = 1250;
const CORONA = lin('#ffa050', 0.6);
const CORONA_RED = lin('#ff6a2a', 0.6);
const SUNLIGHT = lin('#fff0e0', 1);

export const giant: SceneDef = {
  id: 'giant',
  title: 'Красный гигант',
  enter: 'spectrum',
  beats: [
    { dur: 2.2, hold: 4 },
    { dur: 6, hold: 4, cues: [{ at: 0.3, sfx: 'swell' }] },
    { dur: 2, hold: 5 },
  ],
  audio: {
    bed: [
      { use: 'void', gain: 0.6 },
      { use: 'furnace', gain: (s) => 0.2 + 0.6 * s.p[1]!, cutoff: (s) => 900 - 600 * s.p[1]! },
    ],
    music: { pad: 0.8, bass: (s) => 0.7 - 0.3 * s.p[1]!, glow: 0.3 },
  },
  notes: [
    'Вернёмся к Солнцу. Примерно через пять миллиардов лет водород в его ядре закончится. Равновесие нарушится.',
    'Ядро сожмётся и разогреется, а внешние слои раздуются и остынут: Солнце станет красным гигантом — в двести с лишним раз больше нынешнего. Меркурий и Венера окажутся внутри.',
    'Судьба Земли спорна — она окажется у самой границы. Но океаны выкипят гораздо раньше: Солнце понемногу ярчает, и через миллиард лет на Земле станет слишком жарко.',
  ],
  create({ gfx, view, text, post }) {
    const world = createWorld(gfx, { fov: 32, view, msaaEncode: true });
    world.focus = [640, 560];
    const chain = post.chain('hot', { halation: { amount: 0.25 } });
    const corona = world.pass(coronaFrag, { uStar: new Vector3(), uR: R0, uColor: lin('#ff9a50', 0.6), uAmount: 1, uReach: 0.8, uStreak: 0.6, uBase: 1 });

    const ts = typesetter(text);
    ts.header(8, 'старость', 'Красный гигант', TX);
    const b0 = ts.body('Через ~5 млрд лет водород в ядре Солнца закончится.', 270, { x: TX, width: 560 });
    const f = ts.fact('× 200', 'Солнце раздуется и поглотит Меркурий и Венеру', TX, 400, { color: WARM, width: 520 });
    const b2 = ts.body('Земля окажется у самой границы — а океаны выкипят задолго до этого.', 640, { x: TX, width: 560, color: '#e8d6c8' });
    const labels = PLANETS.map((pl) => ts.label(pl.name.toUpperCase(), 0, 0, { size: 14, color: DIM, anchor: [0.5, 1] }));
    const note = ts.label('ОРБИТЫ И РАЗМЕРЫ НЕ В МАСШТАБЕ', TX, 1010, { size: 13 });
    ts.at(0, b0, { at: 0.4 });
    ts.at(0, [...labels, note], { at: 1, fx: text.fx.fade(), by: 'block', alpha: 0.85 });
    ts.at(1, f, { at: 0.4 });
    ts.at(2, b2);

    let parts: {
      sun: ReturnType<typeof star>;
      bodies: ReturnType<typeof planet>[];
      sk: ReturnType<typeof sky>;
    } | null = null;
    const p = new Vector3();
    const pos = PLANETS.map((pl) => new Vector3(Math.cos(pl.angle) * pl.orbit, 0, Math.sin(pl.angle) * pl.orbit));

    return {
      async init() {
        const t = await textures(gfx, { mercury: mercuryUrl, venus: venusUrl, earth: earthUrl, mars: marsUrl, milky: milkyUrl });
        const maps = [t.mercury, t.venus, t.earth, t.mars];
        const sun = star({ cells: 40, bright: 1.6, temp: 0.32, spots: 0.5, detail: 96 });
        const bodies = PLANETS.map((pl, i) => {
          const b = planet({ day: maps[i]!, atmo: pl.atmo, atmoAmount: 0.8, ocean: i === 2 ? 1 : 0, detail: 48 });
          b.group.scale.setScalar(pl.size);
          b.group.position.copy(pos[i]!);
          b.u.uSunPos.value.set(0, 0, 0);
          return b;
        });
        const sk = sky(t.milky, 0.1);
        world.scene.add(sk.mesh, sun.mesh, ...bodies.map((b) => b.group), ...PLANETS.map((pl) => orbit(pl.orbit)));
        parts = { sun, bodies, sk };
      },
      update(s) {
        if (!parts) return;
        const { sun, bodies, sk } = parts;
        world.shots(
          s,
          { pos: [-0.4, 6.2, 7.6], look: [0.9, 0, 0.3], fov: 32 },
          [
            { beat: 0, pos: [-0.3, 5.2, 7], ease: ease.out3 },
            { beat: 1, pos: [-0.6, 7.2, 9], look: [0.8, 0, 0.3] },
          ],
          0.05,
        );
        sk.mesh.position.copy(world.camera.position);
        const sw = s.k(1, 0, 6, ease.io2);
        const R = R0 + (R1 - R0) * sw;
        sun.mesh.scale.setScalar(R);
        sun.mesh.rotation.y = s.t * 0.03;
        sun.u.uTime.value = s.t * (1 - 0.6 * sw);
        sun.u.uTemp.value = 0.32 - 0.26 * sw;
        sun.u.uCells.value = 40 - 32 * sw;
        sun.u.uBoil.value = sw;
        sun.u.uBright.value = (1.6 - 0.9 * sw) * s.k(0, 0, 1.2, ease.out2);
        const cu = corona.uniforms;
        cu.uR!.value = R;
        cu.uColor!.value = sw > 0.5 ? CORONA_RED : CORONA;
        PLANETS.forEach((pl, i) => {
          const b = bodies[i]!;
          // scorched as the surface comes near, gone once it passes the orbit
          const gap = pl.orbit - R;
          b.u.uScorch.value = Math.min(1, Math.max(0, 1 - gap / 0.5));
          b.group.visible = gap > -0.05;
          b.u.uTime.value = s.t;
          b.u.uSunCol.value.copy(SUNLIGHT).multiplyScalar(3 - 1.2 * sw);
          b.surface.rotation.y = s.t * 0.2;
          world.project(p.copy(pos[i]!).setY(pl.size * 1.6), p);
          const l = labels[i]!;
          l.x = p.x;
          l.y = p.y - 6;
        });
        chain.params.exposure = -0.45;
        ts.update(s);
        PLANETS.forEach((pl, i) => (labels[i]!.opacity *= Math.min(1, Math.max(0, (pl.orbit - R) / 0.25))));
      },
      handoff: {
        point: () => {
          world.project(p.set(0, 0, 0), p);
          return { x: p.x, y: p.y, r: 200 };
        },
        palette: () => ({ colors: ['#ff6a2a', '#ffb070', '#8fb0ff'] }),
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
