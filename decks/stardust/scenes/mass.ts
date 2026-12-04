// 07 Mass, in 3D: a red dwarf, the Sun and a blue giant side by side, each a
// real star surface; under each a glowing bar of its lifetime on a log scale.
import { createWorld, ease, type SceneDef } from '@engine';
import { BoxGeometry, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import milkyUrl from '../assets/milkyway.webp?url';
import { disposeTree, lin, refreshTextures, sky, star, textures } from '../lib/bodies';
import coronaFrag from '../lib/corona.frag.glsl';
import { DIM, INK, typesetter } from '../lib/ui';

interface Kind {
  name: string;
  mass: string;
  life: string;
  /** log10 of the lifetime in years. */
  log: number;
  x: number;
  r: number;
  temp: number;
  cells: number;
  color: string;
}

const KINDS: Kind[] = [
  { name: 'Красный карлик', mass: '0,2 массы Солнца', life: '~ 1 трлн лет', log: 12, x: -2.4, r: 0.3, temp: 0.05, cells: 26, color: '#ff5a2a' },
  { name: 'Солнце', mass: '1 масса Солнца', life: '~ 10 млрд лет', log: 10, x: 0, r: 0.55, temp: 0.36, cells: 36, color: '#ffc070' },
  { name: 'Голубой гигант', mass: '20 масс Солнца', life: '~ 10 млн лет', log: 7, x: 2.8, r: 1.15, temp: 0.95, cells: 44, color: '#8fb0ff' },
];
const BAR_Y = -2.05;
/** Bar length per decade beyond 10^6 years. */
const PER_DECADE = 0.36;

export const mass: SceneDef = {
  id: 'mass',
  title: 'Судьба решает масса',
  enter: 'dust',
  beats: [
    { dur: 2.2, hold: 4 },
    { dur: 2, hold: 4, cues: [{ at: 0.2, sfx: 'chime' }] },
    { dur: 2.4, hold: 5, cues: [{ at: 0.2, sfx: 'rise' }] },
  ],
  audio: {
    bed: { use: 'void', gain: 0.7, cutoff: 1500 },
    music: { pad: 0.7, arp: 0.6, glow: 0.5 },
  },
  notes: [
    'Звёзды бывают разные, и почти всё в судьбе звезды решает одно число — масса при рождении. Красные карлики легче Солнца в несколько раз — и это самые многочисленные звёзды.',
    'А вот голубой гигант — в двадцать раз тяжелее Солнца и в десятки тысяч раз ярче.',
    'Чем тяжелее звезда, тем жарче ядро и тем быстрее она сжигает топливо. Карлик будет тлеть триллион лет, Солнце проживёт десять миллиардов, а гигант сгорит за десять миллионов.',
  ],
  create({ gfx, view, text, post }) {
    const world = createWorld(gfx, { fov: 30, view, msaaEncode: true });
    world.focus = [1060, 520];
    const chain = post.chain('hot', { bloom: { strength: 0.35, threshold: 1 } });
    const glows = KINDS.map((k, i) =>
      world.pass(coronaFrag, { uStar: new Vector3(k.x, 0, 0), uR: k.r, uColor: lin(k.color, 0.5), uAmount: 0, uReach: 0.9, uStreak: 0.5, uBase: i === 0 ? 1 : 0 }, { blend: i === 0 ? 'none' : 'add' }),
    );

    const stars = KINDS.map((k) => {
      const s = star({ temp: k.temp, cells: k.cells, bright: 1.5, spots: k.temp < 0.5 ? 0.6 : 0, boil: k.temp < 0.1 ? 0.6 : 0, detail: 64 });
      s.mesh.position.set(k.x, 0, 0);
      return s;
    });
    const bars = KINDS.map((k) => {
      const m = new Mesh(new BoxGeometry(1, 0.05, 0.05), new MeshBasicMaterial({ color: lin(k.color, 2.2) }));
      m.position.set(k.x - 0.7, BAR_Y, 0);
      return m;
    });
    const tracks = KINDS.map((k) => {
      const m = new Mesh(new BoxGeometry(6 * PER_DECADE, 0.012, 0.012), new MeshBasicMaterial({ color: lin('#8fa2c8', 0.08) }));
      m.position.set(k.x - 0.7 + 3 * PER_DECADE, BAR_Y, 0);
      return m;
    });

    const ts = typesetter(text);
    ts.header(7, 'масса', 'Судьба решается при рождении');
    const labels = KINDS.map((k) => {
      const name = text.block(k.name, { font: 'strong', size: 26, color: INK });
      const sub = text.block(k.mass, { font: 'text', size: 20, color: DIM });
      const life = text.block(k.life, { font: 'mono', size: 19, tracking: 0.06, color: DIM });
      ts.all.push(name, sub, life);
      return { name, sub, life };
    });
    const b2 = ts.body('Чем тяжелее звезда, тем жарче горит — и тем быстрее сгорает.', 960, { width: 1200, size: 32, color: '#dfe3ee' });
    ts.at(0, [labels[0]!.name, labels[0]!.sub], { at: 0.6 });
    ts.at(0, [labels[1]!.name, labels[1]!.sub], { at: 1.1 });
    ts.at(1, [labels[2]!.name, labels[2]!.sub], { at: 0.5 });
    labels.forEach((l, i) => ts.at(2, l.life, { at: 0.5 + i * 0.3, fx: text.fx.fade(), by: 'block' }));
    ts.at(2, b2, { at: 1.2 });

    let sk: ReturnType<typeof sky> | null = null;
    const p = new Vector3();

    return {
      async init() {
        const t = await textures(gfx, { milky: milkyUrl });
        sk = sky(t.milky, 0.08);
        world.scene.add(sk.mesh, ...stars.map((s) => s.mesh), ...bars, ...tracks);
      },
      update(s) {
        if (!sk) return;
        world.shots(s, { pos: [0.3, 0.4, 11.5], look: [0.3, -0.55, 0], fov: 30 }, [{ beat: 1, pos: [0.6, 0.3, 10.8] }, { beat: 2, pos: [0.2, 0.1, 10.6] }], 0.04);
        sk.mesh.position.copy(world.camera.position);
        const show = [s.k(0, 0.2, 1.4, ease.out3), s.k(0, 0.7, 1.9, ease.out3), s.k(1, 0, 1.6, ease.out3)];
        const grow = s.k(2, 0, 2, ease.io3);
        KINDS.forEach((k, i) => {
          const st = stars[i]!;
          st.mesh.visible = show[i]! > 0;
          st.mesh.scale.setScalar(k.r * ease.outBack(show[i]!, 1.4));
          st.mesh.rotation.y = s.t * (0.3 - i * 0.08);
          st.u.uTime.value = s.t * (1 + i * 0.5);
          glows[i]!.uniforms.uAmount!.value = show[i]!;
          const len = Math.max(0.001, (k.log - 6) * PER_DECADE * grow);
          bars[i]!.scale.x = len;
          bars[i]!.position.x = k.x - 0.7 + len / 2;
          bars[i]!.visible = grow > 0;
          tracks[i]!.visible = show[i]! > 0;
          // labels under each star, bar caption under the bar
          world.project(p.set(k.x - 0.7, -1.28, 0), p);
          const l = labels[i]!;
          l.name.x = l.sub.x = p.x;
          l.name.y = p.y;
          l.sub.y = p.y + 38;
          world.project(p.set(k.x - 0.7, BAR_Y - 0.12, 0), p);
          l.life.x = p.x;
          l.life.y = p.y;
        });
        chain.params.exposure = -0.4;
        ts.update(s);
      },
      handoff: {
        // the Sun: it is the one that turns into a red giant next
        point: () => {
          world.project(p.set(0, 0, 0), p);
          return { x: p.x, y: p.y, r: 60 };
        },
        palette: () => ({ colors: ['#ffb060', '#ff5a2a', '#7fa0ff'] }),
      },
      render(out) {
        world.draw();
        // the first glow composites over the world, the others add to it
        for (const g of glows) g.render(chain.input);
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
