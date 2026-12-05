// 02 51 Pegasi b (1995): a hot Jupiter on a four-day orbit tugs its star round
// their common centre of mass. Seen from Earth the star comes and goes along
// the line of sight, so the dark lines of its spectrum slide to the blue and
// to the red (exaggerated) — the radial-velocity method. The curve under it
// is the same motion over time.
import { createWorld, ease, type SceneDef } from '@engine';
import { Color, Group, Vector3 } from 'three';
import { lin, orbitLine, planetBody, starBody } from '../lib/bodies';
import { sky } from '../lib/sky';
import { CYAN, DIM, FAINT, GOLD, INK, presence, ROSE, type, X0 } from '../lib/ui';
import dataFrag from './wobble-data.frag.glsl';

const R = 4.4;          // planet orbit (not to scale)
const K = 0.075;        // star's share of the separation (hugely exaggerated)
const OMEGA = (Math.PI * 2) / 7;   // one orbit in 7 s of the talk
const THETA0 = 2.1;
const SPEC = [700, 940, 1060, 26] as const;   // spectrum strip: x, y, w, h (stage px)
const PLOT = [700, 800, 1060, 96] as const;

export const wobble: SceneDef = {
  id: 'wobble',
  title: '51 Пегаса b',
  enter: { use: 'dolly-zoom', params: { amount: -2.2, duration: 2 } },
  beats: [
    { dur: 2.6, hold: 4 },
    { dur: 2.2, hold: 7 },
    { dur: 2.2, hold: 5, cues: [{ at: 0.2, sfx: 'figure' }] },
  ],
  audio: {
    bed: { use: 'space', gain: 0.6 },
    music: { pad: 0.5, bass: 0.6, pulse: (s) => 0.6 * s.p[1]!, bells: 0.2 },
  },
  notes: [
    '1995 год, Женевская обсерватория. Мишель Майор и Дидье Кело находят у 51 Пегаса планету — газовый гигант вроде Юпитера. Но увидеть её саму они не могли: планета в миллиарды раз тусклее звезды.',
    'Её нашли по звезде. Планета и звезда вращаются вокруг общего центра масс, и звезда описывает крошечный круг: то приближается к нам, то удаляется. Из-за эффекта Доплера тёмные линии в её спектре чуть сдвигаются — к синему, когда звезда идёт к нам, к красному — когда от нас. Скорость — десятки метров в секунду, со скоростью бегуна.',
    'Сюрприз был в другом: планета размером с Юпитер обращается вокруг звезды за 4,2 дня — в двадцать раз ближе, чем Земля к Солнцу. Таких «горячих юпитеров» никто не ожидал. За это открытие — Нобелевская премия 2019 года.',
  ],
  create({ gfx, view, text, post, fx }) {
    const world = createWorld(gfx, { fov: 34, view, msaaEncode: true, far: 2000 });
    world.focus = [1330, 470];
    const chain = post.chain('star', { taa: { on: true } }, { world });
    const heavens = sky({ seed: 23, count: 9000, bright: 0.7 });
    heavens.u.far.uSize.value = 1.4;
    heavens.u.far.uGain.value = 1.4;
    world.scene.add(heavens.group);

    const sys = new Group();
    world.scene.add(sys);
    const star = starBody({ kelvin: 5200, radius: 1, bright: 2.2, cells: 34, spots: 0.4, glow: 0.35, reach: 0.6, spikes: 0.25 });
    sys.add(star.group);
    const planet = planetBody(gfx, { kind: 'gas', colors: ['#2a1810', '#8a4a2a', '#e0a878'], seed: 4, atmo: '#ffb070', atmoAmount: 0.7, radius: 0.36, res: 2048 });
    sys.add(planet.mesh);
    const orbit = orbitLine(R * (1 - K), lin(CYAN, 0.22));
    sys.add(orbit);
    const wobblePath = orbitLine(R * K, lin(GOLD, 0.9), 1, 96);
    sys.add(wobblePath);
    const sunCol = new Color().copy(star.u.uColor.value).multiplyScalar(4.5);

    const data = gfx.pass(
      dataFrag,
      {
        uStage: [0, 0, 1, 1],
        uSpec: [...SPEC],
        uPlot: [...PLOT],
        uShift: 0,
        uShowSpec: 0,
        uShowPlot: 0,
        uClock: 0,
        uOmega: OMEGA,
        uPhase: 0,
        uAmp: 0.8,
        uSpan: 10,
        uAlpha: 1,
      },
      { blend: 'alpha', label: 'wobble data' },
    );
    const du = data.uniforms;

    const ty = type(text);
    ty.chapter(2, '1995  ·  первая', 'Планета, которая раскачивает звезду');
    const b0 = ty.body('Саму планету не видно: она в миллиарды раз тусклее звезды. Её нашли по звезде.', X0, 330, { width: 520 });
    ty.at(0, b0, { at: 0.9, until: 1 });
    const b1 = ty.body('Звезда и планета кружат вокруг общего центра. Когда звезда идёт к нам, линии её спектра сдвигаются к синему, от нас — к красному.', X0, 330, { width: 520, color: INK });
    ty.at(1, b1, { at: 0.2, until: 2 });
    const lBlue = ty.label('← К НАМ: СИНИЙ СДВИГ', SPEC[0], SPEC[1] + SPEC[3] + 22, { size: 13, color: CYAN });
    const lRed = ty.label('ОТ НАС: КРАСНЫЙ СДВИГ →', SPEC[0] + SPEC[2], SPEC[1] + SPEC[3] + 22, { size: 13, color: ROSE, anchor: [1, 0] });
    const lPlot = ty.label('СКОРОСТЬ ЗВЕЗДЫ ВДОЛЬ ЛУЧА ЗРЕНИЯ', PLOT[0], PLOT[1] - 30, { size: 13, color: FAINT });
    const lKm = ty.label('±56 м/с', PLOT[0] + PLOT[2] + 22, PLOT[1] + PLOT[3] / 2, { size: 14, color: DIM, anchor: [0, 0.5] });
    ty.at(1, [lPlot, lBlue, lRed, lKm], { at: 0.6, by: 'block', fx: text.fx.fade() });
    const f2 = ty.figure('4,2 дня', 'год на 51 Пегаса b — газовом гиганте в 20 раз ближе к звезде, чем Земля к Солнцу', X0, 470, { width: 500 });
    const n2 = ty.label('НОБЕЛЕВСКАЯ ПРЕМИЯ 2019  ·  М. МАЙОР, Д. КЕЛО', X0, 700, { size: 13, color: GOLD });
    ty.at(2, f2, { at: 0.2 });
    ty.at(2, n2, { at: 1.2, by: 'block', fx: text.fx.fade() });

    const pPos = new Vector3();
    const sPos = new Vector3();
    const los = new Vector3();
    return {
      update(s) {
        world.shots(
          s,
          { pos: [3.6, 3.8, 12.8], look: [0, 0, 0], fov: 34 },
          [
            { beat: 0, pos: [2.9, 3.3, 11.6], ease: ease.out3, from: 0, to: 2.6 },
            { beat: 1, pos: [1.6, 2.4, 12], look: [0, 0.1, 0] },
            { beat: 2, pos: [-1.2, 1.8, 11.2], look: [0, 0, 0] },
          ],
          0.03,
        );
        heavens.follow(world.camera.position);
        heavens.sync(world.target.height, s.t, s.quality);
        const th = THETA0 + OMEGA * s.t;
        pPos.set(Math.cos(th), 0, Math.sin(th)).multiplyScalar(R * (1 - K));
        sPos.copy(pPos).multiplyScalar(-K / (1 - K));
        planet.mesh.position.copy(pPos);
        planet.mesh.rotation.y = s.t * 0.4;
        star.group.position.copy(sPos);
        star.update(s.t, s.quality);
        planet.u.uSunPos.value.copy(sPos);
        planet.u.uSunColor.value.copy(sunCol);
        planet.u.uTime.value = s.t;
        // the line of sight: horizontal direction to the base camera (fixed, so the curve is a clean sine)
        los.set(3.6, 0, 12.8).normalize();
        const delta = Math.atan2(los.z, -los.x);
        const vAway = Math.sin(th + delta);
        const show1 = s.k(1, 0.3, 1.6, ease.io2);
        du.uShift!.value = 0.016 * vAway;
        du.uShowSpec!.value = show1;
        du.uAlpha!.value = presence(s);
        du.uShowPlot!.value = s.k(1, 0.5, 2.2, ease.io2);
        du.uClock!.value = s.t;
        du.uPhase!.value = THETA0 + delta;
        const a = fx.uv(0, 0);
        const b = fx.uv(1920, 1080);
        du.uStage!.value = [a[0], a[1], b[0], b[1]];
        wobblePath.visible = s.p[1]! > 0;
        wobblePath.scale.setScalar(0.4 + 0.6 * show1);
        chain.params.exposure = -0.6;
        ty.update(s);
      },
      handoff: {
        mesh: () => ({ geometry: star.disc.geometry, matrix: star.disc.matrixWorld, world }),
        palette: () => ({ colors: ['#fff0d8', '#e0a878', '#7fdcff'] }),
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
        orbit.geometry.dispose();
        (orbit.material as { dispose(): void }).dispose();
        wobblePath.geometry.dispose();
        (wobblePath.material as { dispose(): void }).dispose();
        data.dispose();
        world.dispose();
        chain.dispose();
      },
    };
  },
};
