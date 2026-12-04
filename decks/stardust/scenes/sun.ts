// 05 The Sun, in 3D: a boiling photosphere over the real Sun's map, plasma
// loops standing on the limb, a streaming corona, and the Earth to scale.
import { createWorld, ease, type SceneDef } from '@engine';
import { Vector3 } from 'three';
import milkyUrl from '../assets/milkyway.webp?url';
import sunUrl from '../assets/sun.webp?url';
import earthUrl from '../assets/earth-day.webp?url';
import earthNightUrl from '../assets/earth-night.webp?url';
import { disposeTree, lin, planet, prominences, refreshTextures, sky, star, textures } from '../lib/bodies';
import coronaFrag from '../lib/corona.frag.glsl';
import { COOL, typesetter, X0 } from '../lib/ui';

const EARTH_POS = new Vector3(-1.55, -0.62, 1.1);

export const sun: SceneDef = {
  id: 'sun',
  title: 'Наше Солнце',
  enter: 'spectrum',
  beats: [
    { dur: 2.6, hold: 3 },
    { dur: 2.2, hold: 5, cues: [{ at: 0.4, sfx: 'chime' }] },
    { dur: 3.2, hold: 5 },
  ],
  audio: {
    bed: { use: 'furnace', gain: 0.6, cutoff: 700 },
    music: { pad: 0.6, bass: 0.8, arp: 0.7, pulse: 0.6, glow: 0.3 },
  },
  notes: [
    'Так выглядит обычная звезда вблизи — наше Солнце. Его поверхность кипит: каждая «гранула» — пузырь горячей плазмы размером с Францию. Над краем стоят протуберанцы — петли плазмы вдоль магнитного поля.',
    'В поперечник Солнца уложится сто девять Земель — вот эта синяя точка. Солнцу четыре и шесть десятых миллиарда лет: оно примерно в середине жизни.',
    'Энергия из ядра пробирается наружу медленно — десятки тысяч лет. А с поверхности до нас свет долетает за восемь минут двадцать секунд.',
  ],
  create({ gfx, view, text, post, rng }) {
    const world = createWorld(gfx, { fov: 28, view, msaaEncode: true });
    world.focus = [1330, 540];
    const chain = post.chain('hot', { bloom: { strength: 0.5, threshold: 1.2 } });
    const corona = world.pass(coronaFrag, { uStar: new Vector3(), uR: 1, uColor: lin('#ffb46a', 0.9), uAmount: 0, uReach: 1.2, uStreak: 1, uBase: 1 });

    const ts = typesetter(text);
    ts.header(5, 'наше солнце', 'Обычная звезда');
    const b0 = ts.body('99,8 % массы всей Солнечной системы — в одной звезде.', 270);
    const f1 = ts.fact('109', 'Земель уложится в поперечник Солнца', X0, 360, { width: 300 });
    const f2 = ts.fact('4,6 млрд лет', 'возраст Солнца — середина его жизни', X0 + 330, 360, { width: 300, size: 64 });
    const earthLabel = ts.label('ЗЕМЛЯ', 0, 0, { size: 15, color: COOL, anchor: [0, 0.5] });
    const b2 = ts.body('Свет из ядра пробивается наружу десятки тысяч лет — и долетает до Земли за 8 минут 20 секунд.', 580, { width: 560 });
    ts.at(0, b0, { at: 0.8 });
    ts.at(1, [...f1, ...f2]);
    ts.at(1, earthLabel, { at: 1, fx: text.fx.fade(), by: 'block' });
    ts.at(2, b2);

    let parts: {
      sunStar: ReturnType<typeof star>;
      loops: ReturnType<typeof prominences>;
      earth: ReturnType<typeof planet>;
      sk: ReturnType<typeof sky>;
    } | null = null;
    const p = new Vector3();

    return {
      async init() {
        const t = await textures(gfx, { milky: milkyUrl, sun: sunUrl, earth: earthUrl, night: earthNightUrl });
        const sunStar = star({ tex: t.sun, cells: 40, bright: 1.6, temp: 0.3, spots: 1, detail: 96 });
        const loops = prominences(1, 11, rng(3));
        const earth = planet({ day: t.earth, night: t.night, ocean: 1, atmo: '#6aa8ff', detail: 32 });
        earth.group.scale.setScalar(1 / 109);
        earth.group.position.copy(EARTH_POS);
        const sk = sky(t.milky, 0.12);
        world.scene.add(sk.mesh, sunStar.mesh, loops.group, earth.group);
        parts = { sunStar, loops, earth, sk };
      },
      update(s) {
        if (!parts) return;
        const { sunStar, loops, earth, sk } = parts;
        world.shots(
          s,
          { pos: [0.2, 0.25, 5.4], look: [0, 0, 0], fov: 28 },
          [
            { beat: 0, pos: [0, 0.15, 4.7], ease: ease.out3 },
            { beat: 1, pos: [-0.35, 0.05, 4.9], look: [-0.25, -0.1, 0] },
            { beat: 2, pos: [0.7, 0.35, 4.1], look: [0.12, 0.1, 0] },
          ],
          0.03,
        );
        sk.mesh.position.copy(world.camera.position);
        const k = s.k(0, 0, 2.2, ease.io2);
        sunStar.u.uTime.value = s.t;
        sunStar.u.uBright.value = 1.6 * k;
        sunStar.mesh.rotation.y = s.t * 0.015;
        loops.group.rotation.y = s.t * 0.015;
        loops.u.uTime.value = s.t;
        loops.u.uI.value = k;
        earth.u.uSunPos.value.set(0, 0, 0);
        earth.u.uTime.value = s.t;
        earth.u.uFade.value = s.k(1, 0.3, 1.3, ease.out2);
        earth.group.rotation.y = s.t * 0.1;
        corona.uniforms.uAmount!.value = k;
        // the label follows the Earth on screen
        world.project(p.copy(EARTH_POS), p);
        earthLabel.x = p.x + 14;
        earthLabel.y = p.y;
        chain.params.exposure = -0.6;
        chain.params.grade.saturation = 1.35;
        ts.update(s);
      },
      handoff: {
        point: () => {
          world.project(p.set(0, 0, 0), p);
          return { x: p.x, y: p.y, r: 380 };
        },
        palette: () => ({ colors: ['#ffb24a', '#ff6a2a', '#ffe2b0'] }),
      },
      render(out) {
        world.draw();
        corona.render(chain.input);
        chain.render(out);
        text.draw(out, ts.all);
      },
      restore() {
        refreshTextures(world.scene);
      },
      dispose() {
        disposeTree(world.scene);
        world.dispose();
        chain.dispose();
      },
    };
  },
};
