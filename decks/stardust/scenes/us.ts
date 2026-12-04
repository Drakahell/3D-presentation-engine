// 13 Us, in 3D: star dust swirls in a disk, falls together and becomes the
// Earth — oceans, clouds, city lights, atmosphere. Credits on the last beat.
import { createWorld, ease, type SceneDef } from '@engine';
import { AdditiveBlending, BufferAttribute, BufferGeometry, GLSL3, Points, RawShaderMaterial, Vector3 } from 'three';
import cloudsUrl from '../assets/earth-clouds.webp?url';
import dayUrl from '../assets/earth-day.webp?url';
import nightUrl from '../assets/earth-night.webp?url';
import milkyUrl from '../assets/milkyway.webp?url';
import { disposeTree, planet, refreshTextures, sky, starPoints, textures } from '../lib/bodies';
import { FAINT, INK, typesetter, WARM, X0 } from '../lib/ui';
import frag from './us.frag.glsl';
import vert from './us.vert.glsl';

const COUNT = 60000;
const SUN = new Vector3(-40, 12, 25);

export const us: SceneDef = {
  id: 'us',
  title: 'Мы',
  enter: 'warp',
  beats: [
    { dur: 3, hold: 5 },
    { dur: 5.5, hold: 5, cues: [{ at: 0.3, sfx: 'gather' }] },
    { dur: 2, hold: 6, cues: [{ at: 0.2, sfx: 'chime' }] },
    { dur: 1.8, hold: 8 },
  ],
  audio: {
    bed: [{ use: 'choir', gain: (s) => 0.5 + 0.5 * s.p[1]! }, { use: 'void', gain: 0.4 }],
    music: { pad: 1, bass: 0.8, arp: (s) => 0.5 + 0.5 * s.p[1]!, glow: 1, pulse: 0.4 },
  },
  notes: [
    'Помните вопрос из начала? Водород в нашем теле — ровесник Вселенной, он из Большого взрыва. А почти всё остальное — кислород, которым мы дышим, углерод в каждой клетке, кальций в костях, железо в крови — выковано в звёздах.',
    'Солнечная система собралась четыре с половиной миллиарда лет назад из облака, которое до этого засеяли поколения погибших звёзд. Из этой пыли — Земля.',
    'Так что это не метафора. Мы — звёздная пыль, которая научилась смотреть на звёзды и понимать, откуда она взялась.',
    'Спасибо! Теперь — ваши вопросы.',
  ],
  create({ gfx, view, text, post, rng }) {
    const world = createWorld(gfx, { fov: 30, view, msaaEncode: true });
    world.focus = [1320, 540];
    const chain = post.chain('deep', { bloom: { strength: 0.4, threshold: 0.7 } });

    const r = rng(5);
    const seeds = new Float32Array(COUNT * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = r();
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(COUNT * 3), 3));
    geo.setAttribute('seed', new BufferAttribute(seeds, 4));
    const mu = { uTime: { value: 0 }, uGather: { value: 0 }, uPx: { value: 500 }, uIn: { value: 0 } };
    const dust = new Points(
      geo,
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: frag, uniforms: mu, blending: AdditiveBlending, transparent: true, depthWrite: false }),
    );
    dust.frustumCulled = false;

    const ts = typesetter(text);
    ts.header(13, 'мы', 'Из чего мы сделаны');
    const b0 = ts.body(
      ['Водород в нас — ровесник Вселенной. А кислород в каждом вдохе, углерод в каждой клетке, кальций в костях и ', { text: 'железо в крови', color: WARM }, ' выкованы в звёздах.'],
      270,
      { width: 600 },
    );
    const b1 = ts.body('Земля собралась из облака, которое засеяли поколения погибших звёзд.', 490, { width: 560 });
    const big = text.block('Мы — звёздная пыль,', { font: 'display', size: 84, x: X0, y: 290, color: INK, glow: { radius: 0.1, color: '#7f9cff', strength: 0.3 } });
    const cap = ts.body('которая научилась смотреть на звёзды.', 410, { size: 38, color: '#d6dbea', width: 760 });
    const thanks = text.block('Спасибо!', { font: 'display', size: 110, x: X0, y: 680, color: INK });
    const q = ts.label('ВОПРОСЫ?', X0 + 6, 820, { size: 18, color: '#8d96ad' });
    const credits = text.block('Текстуры: Solar System Scope (CC BY 4.0) · Панорама Млечного Пути: ESO/S. Brunier (CC BY 4.0)', {
      font: 'text',
      size: 15,
      x: X0,
      y: 1010,
      color: FAINT,
    });
    ts.all.push(big, thanks, credits);
    ts.at(0, b0, { at: 0.8, until: 2 });
    ts.at(1, b1, { at: 1.2, until: 2 });
    ts.at(2, big, { at: 0.4, by: 'word', stagger: 0.6, dur: 1.4 });
    ts.at(2, cap, { at: 1.2, by: 'word' });
    ts.at(3, thanks, { at: 0.2, by: 'glyph', stagger: 0.6 });
    ts.at(3, [q, credits], { at: 0.9, fx: text.fx.fade(), by: 'block' });

    let parts: { earth: ReturnType<typeof planet>; sk: ReturnType<typeof sky>; stars: ReturnType<typeof starPoints> } | null = null;
    const p = new Vector3();

    return {
      async init() {
        const t = await textures(gfx, { day: dayUrl, night: nightUrl, clouds: cloudsUrl, milky: milkyUrl });
        const earth = planet({ day: t.day, night: t.night, clouds: t.clouds, ocean: 1, atmo: '#5c9dff', atmoAmount: 1.4, detail: 96 });
        earth.u.uSunPos.value.copy(SUN);
        earth.group.rotation.z = 0.41; // axial tilt
        const sk = sky(t.milky, 0.15);
        const stars = starPoints(3000, rng(2));
        world.scene.add(sk.mesh, stars.points, earth.group, dust);
        parts = { earth, sk, stars };
      },
      update(s) {
        if (!parts) return;
        const { earth, sk, stars } = parts;
        world.shots(
          s,
          { pos: [0, 3.2, 17], look: [0, 0, 0], fov: 30 },
          [
            { beat: 1, pos: [1.2, 0.9, 6.2], look: [0, 0, 0], from: 0.5 },
            { beat: 2, pos: [2.4, 0.6, 5.4] },
          ],
          0.06,
        );
        sk.mesh.position.copy(world.camera.position);
        const g = s.k(1, 0, 5.5, ease.io2);
        const inn = s.k(0, 0, 2.5, ease.io2);
        mu.uTime.value = s.t;
        mu.uGather.value = g;
        mu.uIn.value = inn;
        mu.uPx.value = world.target.height / (2 * Math.tan((world.camera.fov * Math.PI) / 360));
        earth.u.uFade.value = s.k(1, 3, 5.5, ease.io2);
        earth.group.visible = earth.u.uFade.value > 0.002;
        earth.u.uAtmoAmt.value = 1.4 * earth.u.uFade.value;
        earth.u.uTime.value = s.t;
        earth.surface.rotation.y = s.t * 0.05;
        sk.u.uI.value = 0.15 * inn;
        stars.u.uTime.value = s.t;
        stars.u.uI.value = inn;
        stars.sync(world.camera, world.target.height);
        ts.update(s);
      },
      handoff: {
        point: () => {
          world.project(p.set(0, 0, 0), p);
          return { x: p.x, y: p.y, r: 200 };
        },
        palette: () => ({ colors: ['#3a6dff', '#ffd6a0', '#8fe0a8'] }),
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
