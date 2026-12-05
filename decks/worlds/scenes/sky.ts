// 01 The sky. Drifting through nearby stars under the Milky Way: the title;
// then rings appear around stars that have planets (most do); then the view
// settles on one ordinary yellow star — 51 Pegasi — where it all began.
import { createWorld, ease, type SceneDef } from '@engine';
import { Color, type RawShaderMaterial, Vector3 } from 'three';
import { marks } from '../lib/marks';
import { sky } from '../lib/sky';
import { CYAN, DIM, FAINT, GOLD, INK, type, X0 } from '../lib/ui';

/** 51 Pegasi in this scene's space (the next scene's star). */
export const PEG = new Vector3(14, 5, -38);
const lin = (hex: string, k = 1) => new Color(hex).convertSRGBToLinear().multiplyScalar(k);

export const skyScene: SceneDef = {
  id: 'sky',
  title: 'Другие миры',
  beats: [
    { dur: 3.2, hold: 4 },
    { dur: 3, hold: 5, cues: [{ at: 1.1, sfx: 'figure' }] },
    { dur: 3.4, hold: 4, cues: [{ at: 1.6, sfx: 'ping' }] },
  ],
  audio: {
    bed: { use: 'space', gain: 0.8 },
    music: { pad: (s) => 0.25 + 0.3 * s.p[0]!, bells: (s) => 0.25 + 0.4 * s.p[1]! },
  },
  notes: [
    'Посмотрите на ночное небо. Каждая из этих точек — солнце. Вопрос, который люди задавали тысячи лет: есть ли у них свои планеты? Свои миры?',
    'Ещё тридцать лет назад мы не знали ни одной планеты у другой звезды. Сегодня известно больше шести тысяч, и статистика говорит: в среднем у каждой звезды есть хотя бы одна планета. В нашей Галактике их сотни миллиардов.',
    'Начнём с одной звезды. 51 Пегаса — обычная жёлтая звезда, похожая на Солнце, в пятидесяти световых годах от нас. В 1995 году у неё нашли планету — первую у звезды вроде нашей.',
  ],
  create({ gfx, view, text, post }) {
    const world = createWorld(gfx, { fov: 42, view, msaaEncode: true, far: 2000 });
    const chain = post.chain('night', { taa: { on: true } }, { world });
    const heavens = sky({ seed: 11, count: 14000, near: 2600, nearSize: 260, centre: new Vector3(0.9, -0.35, -0.7), pole: new Vector3(0.35, 1, 0.1) });
    heavens.u.far.uSize.value = 1.5;
    heavens.u.far.uGain.value = 2.2;
    heavens.u.near!.uSize.value = 2.4;
    heavens.u.near!.uGain.value = 3;
    world.scene.add(heavens.group);

    // the stars that get rings: bright near ones in front of the camera's path
    const near = heavens.near!.geometry;
    const np = near.getAttribute('position');
    const ns = near.getAttribute('aStar');
    const picks: { pos: [number, number, number]; r: number; delay: number }[] = [];
    const v = new Vector3();
    for (let i = 0; i < np.count && picks.length < 46; i++) {
      v.fromBufferAttribute(np, i);
      if (v.z > 40 || v.z < -120 || Math.abs(v.x) > 90 || Math.abs(v.y) > 50 || ns.getX(i) < 0.12) continue;
      picks.push({ pos: [v.x, v.y, v.z], r: 9 + 7 * Math.min(1, ns.getX(i)), delay: ((i * 0.618) % 1) * 0.9 });
    }
    // 51 Pegasi itself: a bright yellow point with a reticle
    const pegStar = sky({ seed: 3, count: 1 });
    pegStar.dome.visible = false;
    const pegGeo = pegStar.far.geometry;
    pegGeo.getAttribute('position').setXYZ(0, PEG.x, PEG.y, PEG.z);
    const pc = lin('#fff1d6');
    const pcol = pegGeo.getAttribute('color');
    pcol.setXYZ(0, pc.r, pc.g, pc.b);
    pegGeo.getAttribute('aStar').setXY(0, 1.4, 0.3);
    (pegStar.far.material as RawShaderMaterial).uniforms.uFar!.value = 0;
    pegStar.u.far.uSize.value = 3.4;
    pegStar.u.far.uGain.value = 9;
    world.scene.add(pegStar.far);
    const rings = marks([...picks, { pos: [PEG.x, PEG.y, PEG.z], r: 30, reticle: true }], lin(CYAN, 0.55), lin(GOLD, 1.6));
    world.scene.add(rings.points);
    rings.u.uAvoid.value = [0, 0.5, 0.4, 1];

    const ty = type(text);
    const kick = ty.label('ЭКЗОПЛАНЕТЫ  ·  1995 — 2025', X0, 548, { size: 16, color: FAINT, tracking: 0.34 });
    const title = text.block('Другие миры', { font: 'title', size: 128, tracking: -0.01, x: X0 - 6, y: 580, color: INK });
    const sub = text.block('Как мы ищем вторую Землю', { font: 'display', weight: 400, size: 40, x: X0, y: 752, color: DIM });
    ty.all.push(title, sub);
    ty.at(0, kick, { at: 0.3, by: 'block', fx: text.fx.fade(), until: 1 });
    ty.at(0, title, { at: 0.6, dur: 1.8, by: 'glyph', stagger: 0.7, until: 1 });
    ty.at(0, sub, { at: 1.4, dur: 1.3, until: 1 });

    const b1 = ty.body('Тридцать лет назад мы не знали ни одной планеты у другой звезды.', X0, 610, { width: 560 });
    const f1 = ty.figure('6 000+', 'известных экзопланет сегодня — и в среднем хотя бы одна у каждой звезды', X0, 740, { width: 520 });
    ty.at(1, b1, { at: 0.2, until: 2 });
    ty.at(1, f1, { at: 1.1, until: 2 });

    const pegLabel = ty.label('51 ПЕГАСА', 0, 0, { size: 16, color: GOLD, anchor: [0, 0.5], tracking: 0.28 });
    const pegSub = ty.label('ЖЁЛТЫЙ КАРЛИК  ·  50 СВ. ЛЕТ', 0, 0, { size: 13, color: DIM, anchor: [0, 0.5] });
    const b2 = ty.body('Начнём с одной звезды, очень похожей на Солнце.', X0, 840, { width: 560, color: INK });
    ty.at(2, [pegLabel, pegSub], { at: 1.6, by: 'block', fx: text.fx.fade() });
    ty.at(2, b2, { at: 0.8 });

    const p = new Vector3();
    return {
      update(s) {
        // drift forward through the near stars, then turn to 51 Pegasi
        world.rig(
          s,
          { pos: [-6, 3, 96], look: [6, 1, 0], fov: 42 },
          [
            { beat: 0, pos: [-3, 3.5, 78], look: [5, 1.5, -10], from: 0, to: 3.2 },
            { beat: 1, pos: [2, 4, 58], look: [3, 2, -30], from: 0, to: 3 },
            { beat: 2, pos: [6, 4.2, 30], look: [PEG.x, PEG.y, PEG.z], fov: 36, from: 0, to: 3.4 },
          ],
          0.02,
        );
        heavens.follow(world.camera.position);
        heavens.sync(world.target.height, s.t, s.quality);
        pegStar.sync(world.target.height, s.t, s.quality);
        heavens.u.near!.uTwinkle.value = 0;
        rings.u.uPx.value = world.target.height / 1080;
        rings.u.uShow.value = s.k(1, 0.4, 3, ease.io2) * (1 - s.k(2, 0, 1.2));
        rings.u.uFocus.value = s.k(2, 1.2, 3, ease.out3);
        rings.u.uTime.value = s.t;
        rings.u.uSpin.value = (1 - s.k(2, 1.2, 3.4, ease.out3)) * 1.4;
        chain.params.exposure = -0.2;
        ty.update(s);
        world.project(p.copy(PEG), p);
        pegLabel.x = p.x + 52;
        pegLabel.y = p.y - 11;
        pegSub.x = p.x + 52;
        pegSub.y = p.y + 13;
      },
      handoff: {
        point: () => {
          world.project(p.copy(PEG), p);
          return { x: p.x, y: p.y, r: 60 };
        },
        palette: () => ({ colors: ['#fff1d6', '#7fdcff', '#f1c27a'] }),
      },
      render(out) {
        world.draw();
        gfx.copy(world.target, chain.input);
        chain.render(out);
        text.draw(out, ty.all);
      },
      dispose() {
        heavens.dispose();
        pegStar.dispose();
        rings.dispose();
        world.dispose();
        chain.dispose();
      },
    };
  },
};
