// Title, in 3D: the real Milky Way panorama around the camera, nearby stars
// drifting past with parallax, the deck's question.
import { createWorld, ease, type SceneDef } from '@engine';
import { Matrix3, Matrix4, Vector3 } from 'three';
import milkyUrl from '../assets/milkyway.webp?url';
import { disposeTree, refreshTextures, sky, starPoints, textures } from '../lib/bodies';
import { DIM, FAINT, INK, typesetter, WARM } from '../lib/ui';

export const opening: SceneDef = {
  id: 'opening',
  title: 'Звёздная пыль',
  beats: [
    { dur: 4, delay: 0.2, hold: 2 },
    { dur: 1.8, hold: 3 },
    { dur: 1.8, hold: 4, cues: [{ at: 0.2, sfx: 'chime' }] },
  ],
  audio: {
    bed: { use: 'void', gain: (s) => 0.5 + 0.5 * s.p[0]! },
    music: { pad: (s) => 0.35 + 0.35 * s.p[1]!, glow: (s) => 0.7 * s.p[2]! },
  },
  notes: [
    'Добрый вечер. Посмотрите на ночное небо — Млечный Путь, тысячи звёзд. Сегодня — история одной звезды: от облака газа до атомов, из которых состоим мы.',
    'Двадцать минут, тринадцать глав: рождение, жизнь, смерть — и то, что остаётся после.',
    'И вопрос, к которому мы вернёмся в самом конце: откуда в нашей крови железо?',
  ],
  create({ gfx, view, text, post, rng }) {
    const world = createWorld(gfx, { fov: 50, view, msaaEncode: true });
    const chain = post.chain('deep', { bloom: { strength: 0.4, threshold: 0.6 } });
    const ts = typesetter(text);
    const title = text.block('Звёздная пыль', {
      font: 'display',
      size: 150,
      tracking: -0.015,
      x: 960,
      y: 470,
      anchor: [0.5, 0.5],
      color: INK,
      glow: { radius: 0.12, color: '#7f9cff', strength: 0.35 },
    });
    const shadow = { radius: 0.2, color: '#000000', strength: 0.75 };
    const sub = text.block('как звёзды рождаются, живут и умирают', { font: 'text', size: 34, tracking: 0.04, x: 960, y: 590, anchor: [0.5, 0.5], color: DIM, glow: shadow });
    const meta = text.block('13 ГЛАВ  ·  ~20 МИНУТ', { font: 'mono', size: 16, tracking: 0.35, x: 960, y: 650, anchor: [0.5, 0.5], color: FAINT, glow: shadow });
    const question = text.block(['И откуда в нашей крови ', { text: 'железо', color: WARM }, '?'], {
      font: 'text',
      size: 40,
      x: 960,
      y: 860,
      anchor: [0.5, 0.5],
      color: INK,
      glow: shadow,
    });
    ts.all.push(title, sub, meta, question);
    ts.at(0, title, { at: 1.6, dur: 2.3, by: 'glyph', stagger: 0.75, fx: [text.fx.blurIn({ amount: 0.3 }), text.fx.fade()] });
    ts.at(1, sub, { by: 'word', stagger: 0.6 });
    ts.at(1, meta, { at: 0.9, fx: text.fx.fade(), by: 'block' });
    ts.at(2, question, { by: 'word', stagger: 0.5 });

    // the band runs diagonally across the frame
    const tilt = new Matrix3().setFromMatrix4(new Matrix4().makeRotationX(0.42));
    let parts: { sk: ReturnType<typeof sky>; near: ReturnType<typeof starPoints> } | null = null;
    const p = new Vector3();

    return {
      async init() {
        const t = await textures(gfx, { milky: milkyUrl });
        const sk = sky(t.milky, 0);
        sk.u.uRot.value.copy(tilt);
        const near = starPoints(6000, rng(1));
        world.scene.add(sk.mesh, near.points);
        parts = { sk, near };
      },
      update(s) {
        if (!parts) return;
        const { sk, near } = parts;
        const fly = s.reduced ? 0 : s.t * 0.25;
        world.shots(
          s,
          { pos: [fly, 0, 0], look: [fly + 10, 0.6, -1.6], fov: 50 },
          [{ beat: 2, look: [fly + 10, 0.2, -1.2], fov: 46 }],
        );
        sk.mesh.position.copy(world.camera.position);
        const k = s.k(0, 0, 3.4, ease.io2);
        sk.u.uI.value = 0.55 * k;
        near.u.uTime.value = s.t;
        near.u.uI.value = k;
        near.sync(world.camera, world.target.height);
        chain.params.exposure = -0.1 + 0.2 * k;
        ts.update(s);
        title.opacity = 1 - 0.35 * s.k(2, 0, 1.2, ease.io2);
      },
      handoff: {
        // warp flies on towards the galactic centre
        point: () => {
          world.project(p.copy(world.camera.position).add(new Vector3(10, 0.6, -1.6)), p);
          return { x: p.x, y: p.y, r: 40 };
        },
      },
      render(out) {
        world.draw();
        gfx.copy(world.target, chain.input);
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
