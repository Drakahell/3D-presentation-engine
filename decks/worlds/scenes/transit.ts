// 03 The transit method. The orbit seen almost edge-on: once per orbit the
// planet crosses the star's disc and the star dims a little; the light curve
// under the star is drawn by the same geometry as the 3D view (phase driven by
// the beats, so the dip always lands while its text is on screen).
import { createWorld, ease, type SceneDef, type SceneState } from '@engine';
import { Color, Group } from 'three';
import { lin, orbitLine, planetBody, starBody } from '../lib/bodies';
import { sky } from '../lib/sky';
import { CYAN, FAINT, GOLD, INK, presence, type, X0 } from '../lib/ui';
import dataFrag from './transit-data.frag.glsl';

const RS = 1.6;            // star radius
const R = 6.2;             // orbit radius
const KP = 0.2;            // planet radius in star radii (exaggerated: the dip shows)
const TILT = 0.075;        // orbit inclination from edge-on (radians) -> impact parameter
const PLOT = [700, 830, 1080, 150] as const;
const PHI_A = -0.42;
const PHI_B = 0.42;

export const transit: SceneDef = {
  id: 'transit',
  title: 'Метод транзитов',
  enter: { use: 'orbit', params: { direction: 'down', angle: 55, duration: 2.2 } },
  beats: [
    { dur: 2.4, hold: 4 },
    { dur: 6, hold: 4, cues: [{ at: 0.75, sfx: 'tick' }, { at: 5.25, sfx: 'tick' }] },
    { dur: 2.2, hold: 6, cues: [{ at: 0.2, sfx: 'figure' }] },
  ],
  audio: {
    bed: { use: 'space', gain: 0.55 },
    music: { pad: 0.45, bass: 0.6, pulse: 0.7, arp: (s) => 0.35 * s.p[2]! },
  },
  notes: [
    'Второй способ — тень. Если нам повезло и орбита планеты видна почти с ребра, то раз за оборот планета проходит по диску звезды.',
    'В это время звезда чуть тускнеет. По глубине провала узнают размер планеты, по промежутку между провалами — длину её года. Нужна очень точная фотометрия: Юпитер ослабил бы Солнце на процент, а Земля — на сотую долю процента.',
    'Космический телескоп Kepler девять лет смотрел на одно поле из 150 тысяч звёзд и нашёл больше двух тысяч шестисот планет. Сейчас его дело продолжает TESS, который осматривает почти всё небо.',
  ],
  create({ gfx, view, text, post, fx }) {
    const world = createWorld(gfx, { fov: 30, view, msaaEncode: true, far: 2000 });
    world.focus = [1240, 430];
    const chain = post.chain('star', { taa: { on: true } }, { world });
    const heavens = sky({ seed: 41, count: 9000, bright: 0.6 });
    heavens.u.far.uSize.value = 1.4;
    heavens.u.far.uGain.value = 1.3;
    world.scene.add(heavens.group);

    const star = starBody({ kelvin: 5000, radius: RS, bright: 2.2, cells: 34, spots: 0.5, glow: 0.4, reach: 0.6, spikes: 0.2 });
    world.scene.add(star.group);
    const orbitGroup = new Group();
    orbitGroup.rotation.x = TILT;
    world.scene.add(orbitGroup);
    const planet = planetBody(gfx, { kind: 'gas', colors: ['#1d2236', '#4a5a8a', '#b8c4e0'], seed: 9, atmo: '#9ab8ff', atmoAmount: 0.6, radius: KP * RS, res: 2048 });
    orbitGroup.add(planet.mesh);
    const orbit = orbitLine(R, lin(CYAN, 0.25));
    orbitGroup.add(orbit);
    const sunCol = new Color().copy(star.u.uColor.value).multiplyScalar(4.5);

    const data = gfx.pass(
      dataFrag,
      { uStage: [0, 0, 1, 1], uPlot: [...PLOT], uR: R / RS, uK: KP, uB: (R * Math.sin(TILT)) / RS, uPhiA: PHI_A, uPhiB: PHI_B, uPhi: PHI_A, uDepth: 1, uShow: 0 },
      { blend: 'alpha', label: 'transit curve' },
    );
    const du = data.uniforms;

    const ty = type(text);
    ty.chapter(3, 'метод транзитов', 'Тень на диске звезды');
    const b0 = ty.body('Если орбита видна почти с ребра, раз за оборот планета проходит по диску звезды.', X0, 330, { width: 500 });
    ty.at(0, b0, { at: 0.8, until: 2 });
    const b1 = ty.body('Звезда чуть тускнеет. Глубина провала — размер планеты, промежуток между провалами — длина её года.', X0, 540, { width: 500, color: INK });
    ty.at(1, b1, { at: 0.4, until: 2 });
    const lPlot = ty.label('ЯРКОСТЬ ЗВЕЗДЫ', PLOT[0], PLOT[1] - 34, { size: 13, color: FAINT });
    const lTime = ty.label('ВРЕМЯ →', PLOT[0] + PLOT[2], PLOT[1] + PLOT[3] + 18, { size: 13, color: FAINT, anchor: [1, 0] });
    ty.at(1, [lPlot, lTime], { at: 0.1, by: 'block', fx: text.fx.fade() });
    const fJ = ty.figure('1 %', 'столько света Солнца заслонил бы Юпитер', X0, 330, { width: 420, size: 84 });
    const fE = ty.figure('0,008 %', 'а столько — Земля', X0, 560, { width: 420, size: 84, color: CYAN });
    const kep = ty.label('KEPLER  ·  2009–2018  ·  150 000 ЗВЁЗД  ·  2 600+ ПЛАНЕТ', X0, 742, { size: 13, color: GOLD });
    const tess = ty.label('TESS  ·  С 2018 ГОДА  ·  ПОЧТИ ВСЁ НЕБО', X0, 770, { size: 13, color: GOLD });
    ty.at(2, fJ, { at: 0.2 });
    ty.at(2, fE, { at: 0.8 });
    ty.at(2, [kep, tess], { at: 1.4, by: 'block', fx: text.fx.fade() });

    // phase: beat 0 approaches, beat 1 crosses the disc, beat 2 leaves
    const phase = (s: SceneState) =>
      -1.1 + 0.68 * s.k(0, 0, 2.4, ease.out2) + (PHI_B - PHI_A) * s.k(1, 0, 6) + 0.6 * s.k(2, 0, 2.2, ease.in2);

    return {
      update(s) {
        world.shots(
          s,
          { pos: [0.4, 0.2, 21], look: [0, 0, 0], fov: 30 },
          [
            { beat: 0, pos: [0, 0.05, 19.5], ease: ease.out3, from: 0, to: 2.4 },
            { beat: 2, pos: [-0.6, 0.15, 20.5], look: [0, 0, 0] },
          ],
          0.02,
        );
        heavens.follow(world.camera.position);
        heavens.sync(world.target.height, s.t, s.quality);
        star.update(s.t, s.quality);
        const phi = phase(s);
        // phi = 0: in front of the star (towards the camera, +z)
        planet.mesh.position.set(R * Math.sin(phi), 0, R * Math.cos(phi));
        planet.mesh.rotation.y = s.t * 0.3;
        planet.u.uSunPos.value.set(0, 0, 0);
        planet.u.uSunColor.value.copy(sunCol);
        planet.u.uTime.value = s.t;
        du.uPhi!.value = phi;
        du.uShow!.value = s.k(1, 0, 0.8, ease.io2) * presence(s);
        const a = fx.uv(0, 0);
        const b = fx.uv(1920, 1080);
        du.uStage!.value = [a[0], a[1], b[0], b[1]];
        chain.params.exposure = -0.6;
        ty.update(s);
      },
      handoff: {
        mesh: () => ({ geometry: star.disc.geometry, matrix: star.disc.matrixWorld, world }),
        palette: () => ({ colors: ['#ffe2b8', '#b8c4e0', '#f1c27a'] }),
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
        data.dispose();
        world.dispose();
        chain.dispose();
      },
    };
  },
};
