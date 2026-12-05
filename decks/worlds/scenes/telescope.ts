// 06 The James Webb Space Telescope: what we look at these worlds with. A
// slow reveal of the craft at L2; the gold mirror up close (depth of field);
// the five-layer sunshield from below its edge, where the layers fan apart.
import { createWorld, ease, type SceneDef } from '@engine';
import { Vector3 } from 'three';
import { jwst } from '../lib/jwst';
import { sky } from '../lib/sky';
import { GOLD, type, X0 } from '../lib/ui';

export const telescope: SceneDef = {
  id: 'telescope',
  title: 'Джеймс Уэбб',
  enter: 'segments',
  beats: [
    { dur: 3, hold: 5 },
    { dur: 3, hold: 6, cues: [{ at: 0.6, sfx: 'figure' }] },
    { dur: 3.2, hold: 6, cues: [{ at: 0.8, sfx: 'figure' }] },
  ],
  audio: {
    bed: [{ use: 'hum', gain: 0.55, cutoff: 2400 }, { use: 'space', gain: 0.35 }],
    music: { pad: 0.55, bass: 0.7, arp: 0.45, bells: 0.2 },
  },
  notes: [
    'Чтобы разглядеть атмосферу планеты у другой звезды, нужен инфракрасный свет и очень большое зеркало — и всё это вдали от тёплой Земли. Это телескоп «Джеймс Уэбб», запущенный в Рождество 2021 года. Он работает в полутора миллионах километров от нас, в точке Лагранжа L2.',
    'Главное зеркало — шесть с половиной метров, 18 шестиугольных сегментов из бериллия. Их покрыли золотом толщиной около ста нанометров: золото лучше всего отражает инфракрасный свет. Целиком в ракету зеркало не помещалось — его сложили и раскрыли уже в космосе.',
    'Инфракрасный телескоп должен быть холодным, иначе он будет видеть собственное тепло. Пятислойный экран размером с теннисный корт закрывает его от Солнца, Земли и Луны: на солнечной стороне около +85 градусов, у зеркала — минус двести тридцать три.',
  ],
  create({ gfx, view, text, post }) {
    const world = createWorld(gfx, { fov: 30, view, msaaEncode: true, far: 3000, near: 0.05 });
    world.focus = [1260, 540];
    const chain = post.chain('night', { taa: { on: true } }, { world });
    const heavens = sky({ seed: 77, count: 11000, bright: 0.45 });
    world.scene.add(heavens.group);

    const { lights } = world;
    lights.clear();
    // key: the sun side lights the shield's edges and the bus from below and behind; a cool fill
    // from the front shows the gold (an artist's light: at L2 the mirror is in the shield's shade)
    lights.sun({ direction: [0.55, 0.75, 0.5], color: [1, 0.95, 0.88], intensity: 3.2 });
    lights.sun({ direction: [-0.45, -0.55, -0.7], color: [1, 0.86, 0.7], intensity: 1.6 });
    lights.ambient.setRGB(0.006, 0.007, 0.012);
    lights.sky({
      zenith: [0.03, 0.034, 0.06],
      horizon: [0.1, 0.085, 0.085],
      ground: [0.02, 0.016, 0.02],
      boxes: [
        // broad soft lights where the gold faces (it mirrors them back towards the camera)
        { direction: [-0.62, 0.42, 0.68], size: 0.3, color: [1, 0.93, 0.82], intensity: 0.75 },
        { direction: [0.35, 0.6, 1], size: 0.3, color: [1, 0.94, 0.86], intensity: 0.6 },
        { direction: [-1, 0.2, -0.1], size: 0.4, color: [0.55, 0.66, 1], intensity: 1.2 },
        { direction: [0.2, -0.8, -0.4], size: 0.6, color: [1, 0.85, 0.7], intensity: 0.8 },
      ],
    });
    lights.env.intensity = 1;

    const craft = jwst(world);
    craft.group.rotation.y = -0.5;
    world.scene.add(craft.group);
    world.shadows({ mode: 'static', size: 4096, margin: 0.5, softness: 2 });

    const ty = type(text);
    ty.chapter(6, 'телескоп', 'Джеймс Уэбб');
    const b0 = ty.body('Атмосферу планеты у другой звезды можно разглядеть только в инфракрасном свете — и только из холодного космоса.', X0, 330, { width: 520 });
    ty.at(0, b0, { at: 1.2, until: 1 });
    const l0 = ty.label('ТОЧКА L2  ·  1,5 МЛН КМ ОТ ЗЕМЛИ', X0, 520, { size: 13, color: GOLD });
    ty.at(0, l0, { at: 2, by: 'block', fx: text.fx.fade(), until: 1 });
    const f1 = ty.figure('6,5 м', 'главное зеркало: 18 бериллиевых сегментов под слоем золота в сотню нанометров — оно лучше всего отражает инфракрасный свет', X0, 330, { width: 480 });
    ty.at(1, f1, { at: 0.6, until: 2 });
    const f2 = ty.figure('−233 °C', 'у зеркала. Пять слоёв экрана размером с теннисный корт держат Солнце по другую сторону: там около +85 °C', X0, 330, { width: 480 });
    ty.at(2, f2, { at: 0.8 });
    const hot = ty.label('+85 °C  ·  СТОРОНА СОЛНЦА', 0, 0, { size: 13, color: '#ffb48a', anchor: [0.5, 0.5] });
    const cold = ty.label('−233 °C', 0, 0, { size: 13, color: '#9fdcff', anchor: [0.5, 0.5] });
    ty.at(2, [cold, hot], { at: 1.8, by: 'block', fx: text.fx.fade(), stagger: 0.4 });

    const v = new Vector3();
    const hotAt = new Vector3(0, -0.6, 4);
    const coldAt = new Vector3(0, 4.2, 3.2);
    return {
      update(s) {
        world.rig(
          s,
          { pos: [-21, 12, 31], look: [0, 3.4, 0], fov: 30 },
          [
            { beat: 0, pos: [-15, 7.6, 22.5], look: [0.5, 3.6, 0] },
            { beat: 1, pos: [-4.6, 7.4, 8.4], look: [-0.6, 5.9, -1.4], fov: 32 },
            { beat: 2, pos: [24, -2.2, 21], look: [-1.5, 2.4, 0], fov: 30 },
          ],
          0.04,
        );
        heavens.follow(world.camera.position);
        heavens.sync(world.target.height, s.t, s.quality);
        craft.group.rotation.y = -0.5 + 0.012 * s.t;
        craft.update();
        world.mat.time = s.t;

        const p = chain.params;
        const close = s.k(1, 0.5, 2.6, ease.io2) * (1 - s.k(2, 0, 1.6, ease.io2));
        p.dof.aperture = 0.03 * close;
        p.dof.maxBlur = 0.025;
        p.dof.samples = 32;
        p.dof.focus = null;
        p.exposure = -0.1;

        craft.group.localToWorld(v.copy(hotAt));
        world.project(v, v);
        hot.x = v.x;
        hot.y = v.y;
        craft.group.localToWorld(v.copy(coldAt));
        world.project(v, v);
        cold.x = v.x;
        cold.y = v.y;
        ty.update(s);
      },
      handoff: {
        point: () => {
          world.project(v.copy(craft.mirrorCentre), v);
          return { x: v.x, y: v.y, r: 120 };
        },
        palette: () => ({ colors: ['#f1c27a', '#c8c3d6', '#7fdcff'] }),
      },
      render(out) {
        world.draw();
        gfx.copy(world.target, chain.input);
        chain.render(out);
        text.draw(out, ty.all);
      },
      dispose() {
        heavens.dispose();
        craft.dispose();
        world.dispose();
        chain.dispose();
      },
    };
  },
};
