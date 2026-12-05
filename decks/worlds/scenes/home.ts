// 10 Home. After nine scenes of other worlds, ours: the Earth close by, lit
// from the side, the Moon beyond; then the camera falls back six billion
// kilometres in one move (the world shrinks about the Earth, which is the
// same as flying away) until the Earth is less than a pixel, caught in a band
// of scattered sunlight — the "pale blue dot" Voyager 1 took in 1990. The end.
import { createWorld, ease, type SceneDef } from '@engine';
import { AdditiveBlending, Color, GLSL3, Group, Mesh, PlaneGeometry, RawShaderMaterial, Vector3 } from 'three';
import { lin, planetBody } from '../lib/bodies';
import { earthMaps } from '../lib/maps';
import { sky } from '../lib/sky';
import { DIM, GOLD, INK, type, X0 } from '../lib/ui';
import beamsFrag from './beams.frag.glsl';
import beamsVert from './beams.vert.glsl';

const SUN = new Vector3(1, 0.3, 0.08).normalize().multiplyScalar(1e6);
const MOON_DIR = new Vector3(-0.3, -0.26, -0.92).normalize();
/** Earth radius at the end of the pull-back (the camera stays ~3.5 away): well under a pixel. */
const FAR = 0.0007;

export const home: SceneDef = {
  id: 'home',
  title: 'Бледная голубая точка',
  enter: 'voyager',
  beats: [
    { dur: 3.4, hold: 6 },
    { dur: 7, hold: 8, cues: [{ at: 0.2, sfx: 'recede' }] },
    { dur: 4, hold: 10, cues: [{ at: 2.4, sfx: 'resolve' }] },
  ],
  audio: {
    bed: { use: 'space', gain: (s) => 0.75 - 0.35 * s.p[2]! },
    music: { pad: (s) => 0.55 - 0.25 * s.p[1]! + 0.3 * s.p[2]!, bass: (s) => 0.45 * (1 - s.p[1]!), bells: 0.45 },
  },
  notes: [
    'Мы побывали у чужих звёзд. Теперь — домой. Это Земля: океан, облака, тонкая голубая плёнка воздуха.',
    '14 февраля 1990 года «Вояджер-1», улетая из Солнечной системы, развернул камеру и снял Землю с расстояния шести миллиардов километров. На снимке она — меньше пикселя, точка в луче рассеянного солнечного света.',
    'Из шести тысяч известных миров жизнь мы пока знаем только на одном — на этом. Но впервые в истории у нас есть инструменты, чтобы искать её на других. Спасибо.',
  ],
  create({ gfx, view, text, post }) {
    const world = createWorld(gfx, { fov: 28, view, msaaEncode: true, far: 3000, near: 0.02 });
    world.focus = [1300, 540];
    const chain = post.chain('night', { taa: { on: true } }, { world });

    const heavens = sky({ seed: 91, count: 7000, bright: 0.1 });
    heavens.u.far.uGain.value = 0.7;
    world.scene.add(heavens.group);

    // scattered sunlight, seen when the camera is far out and looking back towards the Sun
    const bu = {
      uSource: { value: [2.1, 1.5] },
      uEarth: { value: [0, 0] },
      uAspect: { value: 16 / 9 },
      uAmount: { value: 0 },
      uTime: { value: 0 },
    };
    const beamGeo = new PlaneGeometry(2, 2);
    const beams = new Mesh(
      beamGeo,
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: beamsVert, fragmentShader: beamsFrag, uniforms: bu, blending: AdditiveBlending, transparent: true, depthTest: false, depthWrite: false }),
    );
    beams.frustumCulled = false;
    beams.renderOrder = -8;
    world.scene.add(beams);

    // the Earth and the Moon, in a group that shrinks about the Earth
    const system = new Group();
    world.scene.add(system);
    const sunCol = new Color(1, 0.97, 0.92).multiplyScalar(3.2);
    // the Earth from NASA's maps (assets/, see SCRIPT.md): Blue Marble NG albedo, a water mask, Black Marble lights;
    // clouds, air and light are the engine's. The maps arrive in init(); until then the generated world stands in.
    const earth = planetBody(gfx, { kind: 'ocean', colors: ['#061a3a', '#4a4630', '#b9ae90'], seed: 5, clouds: 0.5, cities: 1, radius: 1, res: 4096, relief: 0.015, ambient: 0.0015, atmosphere: {} });
    const moon = planetBody(gfx, { kind: 'rock', colors: ['#3a3836', '#7a7672', '#bdb8b0'], seed: 17, radius: 0.273, res: 2048, craters: 0.9, ambient: 0.001 });
    moon.mesh.position.copy(MOON_DIR).multiplyScalar(60);
    for (const b of [earth, moon]) {
      b.u.uSunPos.value.copy(SUN);
      b.u.uSunColor.value.copy(sunCol);
      system.add(b.mesh);
    }
    earth.mesh.rotation.z = 0.41;

    // the dot itself once the Earth is smaller than a pixel: one star-like point
    const dot = sky({ seed: 5, count: 1 });
    dot.dome.visible = false;
    const dg = dot.far.geometry;
    dg.getAttribute('position').setXYZ(0, 0, 0, 0);
    const dc = lin('#bcd6ff');
    dg.getAttribute('color').setXYZ(0, dc.r, dc.g, dc.b);
    dg.getAttribute('aStar').setXY(0, 1.4, 0.3);
    (dot.far.material as RawShaderMaterial).uniforms.uFar!.value = 0;
    dot.u.far.uSize.value = 3.4;
    dot.u.far.uGain.value = 0;
    world.scene.add(dot.far);

    // ---- text
    const ty = type(text);
    ty.chapter(10, 'дом', 'Бледная голубая точка');
    const b0 = ty.body('Мы побывали у чужих звёзд. Теперь посмотрим на свой мир.', X0, 330, { width: 470 });
    ty.at(0, b0, { at: 1.2, until: 1 });
    const b1 = ty.body('1990 год. «Вояджер-1» оборачивается и снимает Землю с расстояния 6 миллиардов километров.', X0, 330, { width: 520, color: INK });
    ty.at(1, b1, { at: 0.3, until: 2 });
    const f1 = ty.figure('0,12', 'пикселя — столько Земля заняла на том снимке', X0, 620, { width: 460 });
    ty.at(1, f1, { at: 5.4, until: 2 });
    const dotLabel = ty.label('ЗЕМЛЯ', 0, 0, { size: 13, color: DIM, anchor: [0, 0.5], tracking: 0.3 });
    ty.at(1, dotLabel, { at: 6.2, by: 'block', fx: text.fx.fade() });
    const b2 = ty.body('Из шести тысяч известных миров жизнь мы пока знаем только на одном. Но впервые у нас есть инструменты, чтобы искать её на других.', X0, 330, { width: 560, color: INK });
    ty.at(2, b2, { at: 0.4 });
    const end = text.block('Ищем дальше.', { font: 'display', weight: 500, size: 64, tracking: -0.015, x: X0, y: 700, color: GOLD });
    ty.all.push(end);
    ty.at(2, end, { at: 2.6, dur: 1.4 });

    const v = new Vector3();
    return {
      async init() {
        earth.planet.useMaps(await earthMaps(gfx));
      },
      restore() {
        earth.planet.rebake();
        moon.planet.rebake();
      },
      update(s) {
        // the fall back: log scale over beat 1
        const k = s.k(1, 0.2, 6.6, ease.io3);
        const scale = Math.exp(Math.log(FAR) * k);
        system.scale.setScalar(scale);
        earth.mesh.rotation.y = s.t * 0.02 - 1.25;   // the Atlantic faces us: Africa and Europe in the day, the Americas' lights at night
        world.rig(
          s,
          { pos: [0.4, 0.7, 5.9], look: [-0.55, 0.08, 0], fov: 28 },
          [
            { beat: 0, pos: [0.3, 0.6, 5.6], look: [-0.5, 0.06, 0] },
            { beat: 1, pos: [0.2, 0.35, 5.6], look: [0, 0, 0], fov: 26 },
            { beat: 2, pos: [0.18, 0.32, 5.6], look: [-0.02, 0.02, 0], fov: 26 },
          ],
          0.015,
        );
        const cam = world.camera.position;
        heavens.follow(cam);
        heavens.sync(world.target.height, s.t, s.quality);
        dot.sync(world.target.height, s.t, s.quality);
        earth.u.uTime.value = s.t;
        moon.u.uTime.value = s.t;

        // how big the Earth is on screen (px radius at 1080)
        const d = cam.length();
        const rpx = (scale / d / Math.tan((world.camera.fov * Math.PI) / 360)) * 540;
        dot.u.far.uGain.value = 9 * (1 - Math.min(1, Math.max(0, (rpx - 0.6) / 3)));
        world.project(v.set(0, 0, 0), v);
        bu.uEarth.value = [(v.x / 1920) * 2 - 1, 1 - (v.y / 1080) * 2];
        bu.uAspect.value = world.camera.aspect;
        bu.uAmount.value = s.k(1, 2.4, 6.8, ease.io2);
        bu.uTime.value = s.t;
        dotLabel.x = v.x + 22;
        dotLabel.y = v.y;
        chain.params.exposure = -0.1;
        ty.update(s);
      },
      handoff: {
        palette: () => ({ colors: ['#bcd6ff', '#f1c27a', '#05070d'] }),
        point: () => {
          world.project(v.set(0, 0, 0), v);
          return { x: v.x, y: v.y, r: 30 };
        },
      },
      render(out) {
        world.draw();
        gfx.copy(world.target, chain.input);
        chain.render(out);
        text.draw(out, ty.all);
      },
      dispose() {
        heavens.dispose();
        dot.dispose();
        beamGeo.dispose();
        (beams.material as RawShaderMaterial).dispose();
        earth.dispose();
        moon.dispose();
        world.dispose();
        chain.dispose();
      },
    };
  },
};
