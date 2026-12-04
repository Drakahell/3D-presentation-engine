// 12 Elements, in 3D: the periodic table as 118 glass cells seen at a slight
// angle; origin by origin the cells rise and light up in the colour of where
// their atoms were made, and at the end gold lifts out of the table.
import { createWorld, ease, type SceneDef, type TextBlock } from '@engine';
import { BoxGeometry, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, RawShaderMaterial, Vector2, Vector3 } from 'three';
import milkyUrl from '../assets/milkyway.webp?url';
import { disposeTree, refreshTextures, sky, textures } from '../lib/bodies';
import { ELEMENTS, ORIGINS, type Origin } from '../lib/elements';
import { stagePass } from '../lib/stage';
import { typesetter, WARM } from '../lib/ui';
import legendFrag from './elements-legend.frag.glsl';
import frag from './elements.frag.glsl';
import vert from './elements.vert.glsl';

const LEGEND = new Vector2(120, 470);
const LEGEND_STEP = 50;
/** Beat in which each origin lights up. */
const BEAT: Record<Origin, number> = { bang: 1, rays: 1, small: 2, massive: 3, dwarf: 3, merger: 4, human: 4 };
const GOLD = 79;

const toLin = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return new Vector3(ch((n >> 16) & 255), ch((n >> 8) & 255), ch(n & 255));
};

/** Table position of a cell (world units, centred on the origin, y up). */
const cellAt = (col: number, row: number) => new Vector2(col - 8.5, -(row - 4.5) - (row >= 8 ? 0.15 : 0));

export const elements: SceneDef = {
  id: 'elements',
  title: 'Откуда атомы',
  enter: 'spectrum',
  beats: [
    { dur: 2, hold: 4 },
    { dur: 1.4, hold: 4, cues: [{ at: 0.1, sfx: { use: 'sparkle', sync: 'beat' } }] },
    { dur: 1.4, hold: 4, cues: [{ at: 0.1, sfx: { use: 'sparkle', sync: 'beat' } }] },
    { dur: 1.4, hold: 4, cues: [{ at: 0.1, sfx: { use: 'sparkle', sync: 'beat' } }] },
    { dur: 1.6, hold: 6, cues: [{ at: 0.1, sfx: { use: 'sparkle', sync: 'beat' } }] },
  ],
  audio: {
    bed: [{ use: 'void', gain: 0.6, cutoff: 1800 }, { use: 'choir', gain: (s) => 0.5 * s.p[4]! }],
    music: { pad: 0.7, arp: 0.8, glow: (s) => 0.4 + 0.6 * s.p[4]! },
  },
  notes: [
    'Соберём всё вместе. Вот таблица Менделеева — и для каждого элемента спросим: где он появился?',
    'Водород и гелий — почти целиком из Большого взрыва, первых минут Вселенной. Литий, бериллий и бор выбиты космическими лучами из более тяжёлых ядер.',
    'Углерод, азот и многие тяжёлые элементы вроде бария и свинца — из умирающих звёзд вроде Солнца: их выносит в космос красный гигант и планетарная туманность.',
    'Кислород, кремний, кальций — из массивных звёзд и сверхновых. Железо и никель в основном — из термоядерных взрывов белых карликов.',
    'А золото, платина, уран — в основном из столкновений нейтронных звёзд. Такое слияние впервые увидели в 2017 году — по гравитационным волнам. Серые клетки — элементы, полученные людьми. Упрощённо: у многих элементов несколько источников.',
  ],
  create({ gfx, fx, view, text, post }) {
    const world = createWorld(gfx, { fov: 20, view, far: 1000, msaaEncode: true });
    world.focus = [1290, 560];
    const chain = post.chain('chart', { bloom: { strength: 0.32, threshold: 0.8 } });

    const lit = ORIGINS.map(() => 0);
    const legendOn = ORIGINS.map(() => 0);
    const cols = ORIGINS.map((o) => toLin(o.color));
    const legend = stagePass(gfx, fx, legendFrag, { uCol: cols, uLegend: LEGEND, uLegendStep: LEGEND_STEP, uLegendOn: legendOn }, { blend: 'alpha' });

    // the cells: one box, instanced per element
    const box = new BoxGeometry(0.9, 0.9, 1).translate(0, 0, 0.5);
    const geo = new InstancedBufferGeometry().copy(box as unknown as InstancedBufferGeometry);
    box.dispose();
    const kinds = ELEMENTS.map((e) => ORIGINS.findIndex((o) => o.id === e.origin));
    const cells = ELEMENTS.map((e) => cellAt(e.col, e.row));
    geo.setAttribute('aCell', new InstancedBufferAttribute(new Float32Array(cells.flatMap((c) => [c.x, c.y])), 2));
    geo.setAttribute('aKind', new InstancedBufferAttribute(new Float32Array(kinds), 1));
    geo.setAttribute('aZ', new InstancedBufferAttribute(new Float32Array(ELEMENTS.map((e) => e.z)), 1));
    geo.instanceCount = ELEMENTS.length;
    const u = { uLit: { value: lit }, uCol: { value: cols }, uTime: { value: 0 }, uGrid: { value: 0 }, uPop: { value: 0 }, uPopZ: { value: GOLD } };
    const table = new Mesh(geo, new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: frag, uniforms: u }));
    table.frustumCulled = false;

    const ts = typesetter(text);
    ts.header(12, 'алхимия космоса', 'Откуда взялись элементы');
    const b0 = ts.body('Почти все атомы тяжелее гелия появились в звёздах.', 290, { width: 520 });
    const symbols: { block: TextBlock; kind: number; at: Vector2; z: number }[] = ELEMENTS.map((e, i) => ({
      kind: kinds[i]!,
      at: cells[i]!,
      z: e.z,
      block: text.block(e.symbol, { font: 'strong', size: 19, anchor: [0.5, 0.5], color: '#f2f4fa' }),
    }));
    ts.all.push(...symbols.map((s) => s.block));
    const labels = ORIGINS.map((o, i) => ts.label(o.label, LEGEND.x + 40, LEGEND.y + i * LEGEND_STEP + 11, { size: 19, color: '#d4d9e6', anchor: [0, 0.5] }));
    const gold = ts.body([{ text: 'Золото', color: WARM }, ' в обручальном кольце — осколок столкновения нейтронных звёзд.'], 860, { width: 560, size: 26 });
    ts.at(0, b0, { at: 0.6 });
    ORIGINS.forEach((o, i) => ts.at(BEAT[o.id], labels[i]!, { at: 0.15 + (i % 2) * 0.25, fx: text.fx.fade(), by: 'block' }));
    ts.at(4, gold, { at: 0.8 });

    let sk: ReturnType<typeof sky> | null = null;
    const p = new Vector3();
    const height = (kind: number, z: number, grid: number, pop: number) => {
      const l = lit[kind]!;
      return (0.06 + 0.3 * l + 0.25 * l * (1 - l) * 4 + (z === GOLD ? 0.9 * pop : 0)) * grid;
    };

    return {
      async init() {
        const t = await textures(gfx, { milky: milkyUrl });
        sk = sky(t.milky, 0.05);
        world.scene.add(sk.mesh, table);
      },
      update(s) {
        if (!sk) return;
        world.shots(
          s,
          { pos: [-6, -13, 55], look: [0, -0.3, 0], fov: 20 },
          [
            { beat: 1, pos: [-4.5, -12.5, 54.5] },
            { beat: 3, pos: [-1.5, -12, 54] },
            { beat: 4, pos: [1.5, -11, 53] },
          ],
          0.12,
        );
        sk.mesh.position.copy(world.camera.position);
        legend.sync(s);
        const grid = s.k(0, 0.2, 1.8, ease.io2);
        ORIGINS.forEach((o, i) => {
          const b = BEAT[o.id];
          const second = ORIGINS.findIndex((x) => BEAT[x.id] === b) !== i;
          lit[i] = s.k(b, second ? 0.4 : 0.1, second ? 1.4 : 1.1, ease.io2);
          legendOn[i] = s.k(b, 0.1 + (second ? 0.25 : 0), 0.6 + (second ? 0.25 : 0), ease.out2);
        });
        const pop = s.k(4, 0.8, 2.2, ease.out3);
        u.uTime.value = s.t;
        u.uGrid.value = grid;
        u.uPop.value = pop;
        ts.update(s);
        for (const sym of symbols) {
          world.project(p.set(sym.at.x, sym.at.y, height(sym.kind, sym.z, grid, pop) + 0.01), p);
          sym.block.x = p.x;
          sym.block.y = p.y + 1;
          sym.block.opacity = grid * (0.3 + 0.7 * lit[sym.kind]!);
        }
      },
      handoff: {
        point: () => {
          const e = ELEMENTS[GOLD - 1]!;
          const c = cellAt(e.col, e.row);
          world.project(p.set(c.x, c.y, 1), p);
          return { x: p.x, y: p.y, r: 30 };
        },
        palette: () => ({ colors: ORIGINS.slice(0, 6).map((o) => o.color) }),
      },
      render(out) {
        world.draw();
        gfx.copy(world.target, chain.input);
        legend.pass.render(chain.input);
        chain.render(out);
        text.draw(out, ts.all);
      },
      restore: () => refreshTextures(world.scene),
      dispose() {
        disposeTree(world.scene);
        world.dispose();
        legend.pass.dispose();
        chain.dispose();
      },
    };
  },
};
