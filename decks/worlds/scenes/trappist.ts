// 08 TRAPPIST-1: a red dwarf 40 light years away with seven Earth-sized
// planets, three of them in the habitable zone. Orbits to scale (one scale for
// the whole system: it would fit inside Mercury's orbit), planet sizes
// enlarged alike, periods kept in proportion. Then the camera comes to planet
// e — the next scene flies into its air.
import { createWorld, ease, type SceneDef } from '@engine';
import { AdditiveBlending, Color, GLSL3, Group, Mesh, PlaneGeometry, RawShaderMaterial, Vector3, type LineBasicMaterial } from 'three';
import { lin, orbitLine, planetBody, starBody, type PlanetKind } from '../lib/bodies';
import { blackbody, sky } from '../lib/sky';
import { DIM, GOLD, INK, presence, type, X0 } from '../lib/ui';
import zoneFrag from './zone.frag.glsl';
import zoneVert from './zone.vert.glsl';

const S = 140;               // world units per AU
const SIZE = 0.3;            // world radius of an Earth
const BAND = '#7fe8b0';
interface P {
  id: string;
  au: number;
  r: number;
  days: number;
  kind: PlanetKind;
  colors: [string, string, string];
  atmo?: string;
  clouds?: number;
}
const PLANETS: P[] = [
  { id: 'b', au: 0.0115, r: 1.12, days: 1.51, kind: 'lava', colors: ['#1a0a06', '#5a1c0a', '#ff7a2a'] },
  { id: 'c', au: 0.0158, r: 1.1, days: 2.42, kind: 'rock', colors: ['#3a2418', '#7a5236', '#c89a70'], atmo: '#ffcf9a' },
  { id: 'd', au: 0.0223, r: 0.79, days: 4.05, kind: 'rock', colors: ['#40342c', '#8a7058', '#d8c2a2'], atmo: '#ffd2b0' },
  { id: 'e', au: 0.0293, r: 0.92, days: 6.1, kind: 'ocean', colors: ['#0b2747', '#6b4a32', '#efe2cc'], atmo: '#ffb39a', clouds: 0.6 },
  { id: 'f', au: 0.0385, r: 1.05, days: 9.21, kind: 'ocean', colors: ['#10304a', '#c8d6e0', '#f4f6fa'], atmo: '#c0d2ff', clouds: 0.7 },
  { id: 'g', au: 0.0469, r: 1.13, days: 12.35, kind: 'ice', colors: ['#5a6a80', '#b8c6d8', '#f2f6fb'], atmo: '#b0c8ff', clouds: 0.4 },
  { id: 'h', au: 0.0619, r: 0.76, days: 18.77, kind: 'ice', colors: ['#6a7488', '#a8b4c6', '#e6ecf4'] },
];
/** Seconds of the talk per day of the system. */
const DAY = 3.6;
const E = 3;

export const trappist: SceneDef = {
  id: 'trappist',
  title: 'TRAPPIST-1',
  enter: { use: 'occlusion', params: { occluder: 'mesh', direction: 'right', travel: 0.35, duration: 1.6 } },
  beats: [
    { dur: 3, hold: 6 },
    { dur: 2.6, hold: 6, cues: [{ at: 0.4, sfx: 'figure' }] },
    { dur: 4.2, hold: 6 },
  ],
  audio: {
    bed: { use: 'space', gain: 0.6 },
    music: { pad: 0.6, bass: 0.65, arp: 0.5, bells: 0.4 },
  },
  notes: [
    'TRAPPIST-1 — красный карлик в сорока световых годах от нас, размером чуть больше Юпитера. В 2017 году объявили: вокруг него семь планет, и все — размером с Землю. Это самая богатая «землями» система из известных.',
    'Три из семи — e, f и g — в зоне обитаемости. Год на них длится от шести до двенадцати земных суток. Звезда тусклая, но планеты так близко, что получают примерно столько же тепла, сколько Земля и Марс.',
    'Вся система поместилась бы внутри орбиты Меркурия. С поверхности одной планеты соседние видны на небе крупнее, чем Луна с Земли. Слетаем на одну из них — на TRAPPIST-1e.',
  ],
  create({ gfx, view, text, post }) {
    const world = createWorld(gfx, { fov: 32, view, msaaEncode: true, far: 3000, near: 0.02 });
    world.focus = [1290, 560];
    const chain = post.chain('star', { taa: { on: true } }, { world });
    const heavens = sky({ seed: 40, count: 9000, bright: 0.55 });
    world.scene.add(heavens.group);

    const sys = new Group();
    world.scene.add(sys);
    const star = starBody({ kelvin: 2566, radius: 0.62, bright: 2, cells: 30, spots: 0.45, glow: 0.4, reach: 0.8, spikes: 0.15 });
    sys.add(star.group);
    const sunCol = blackbody(2400, new Color()).multiplyScalar(3.4);

    const zu = {
      uIn: { value: 0.025 * S },
      uOut: { value: 0.05 * S },
      uShow: { value: 0 },
      uSides: { value: 0 },
      uTime: { value: 0 },
      uBand: { value: lin(BAND, 0.9) },
      uHot: { value: lin('#ff8a4a', 1) },
      uCold: { value: lin('#6aa8ff', 1) },
    };
    const zg = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const zone = new Mesh(zg, new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: zoneVert, fragmentShader: zoneFrag, uniforms: zu, blending: AdditiveBlending, transparent: true, depthWrite: false }));
    zone.scale.setScalar(0.05 * S * 6);
    zone.frustumCulled = false;
    zone.renderOrder = 1;
    sys.add(zone);

    const bodies = PLANETS.map((p, i) =>
      planetBody(gfx, { kind: p.kind, colors: p.colors, seed: 30 + i * 7, atmo: p.atmo, atmoAmount: p.atmo ? 0.9 : 0, clouds: p.clouds ?? 0, radius: SIZE * p.r, res: i === E ? 2048 : 1024, ambient: 0.003 }),
    );
    bodies.forEach((b) => sys.add(b.mesh));
    const orbits = PLANETS.map((p) => orbitLine(p.au * S, lin('#c8d4f0', 0.2), 1, 384));
    orbits.forEach((l) => sys.add(l));

    const ty = type(text);
    ty.chapter(8, 'trappist-1', 'Семь земель у одной звезды');
    const b0 = ty.body('Красный карлик в 40 световых годах, чуть больше Юпитера. Вокруг него — семь планет размером с Землю.', X0, 330, { width: 520 });
    ty.at(0, b0, { at: 1.2, until: 1 });
    const f1 = ty.figure('3 из 7', 'в зоне обитаемости — e, f и g. Год на них длится от 6 до 12 земных суток', X0, 330, { width: 460 });
    ty.at(1, f1, { at: 0.4, until: 2 });
    const b2 = ty.body('Вся система поместилась бы внутри орбиты Меркурия. С одной планеты соседние видны на небе крупнее Луны.', X0, 330, { width: 520, color: INK });
    ty.at(2, b2, { at: 1.6 });
    const names = PLANETS.map((p, i) => ty.label(p.id, 0, 0, { size: 15, color: i >= 3 && i <= 5 ? BAND : DIM, anchor: [0.5, 1], tracking: 0 }));
    ty.at(0, names, { at: 1.8, by: 'block', fx: text.fx.fade(), stagger: 0.12, until: 2 });
    const scale = ty.label('ОРБИТЫ В МАСШТАБЕ  ·  ПЛАНЕТЫ УВЕЛИЧЕНЫ', X0, 1000, { size: 11, color: '#5d6880' });
    ty.at(0, scale, { at: 2.4, by: 'block', fx: text.fx.fade(), until: 2 });
    const eName = ty.label('TRAPPIST-1e', 0, 0, { size: 14, color: GOLD, anchor: [0, 0] });
    ty.at(2, eName, { at: 2.8, by: 'block', fx: text.fx.fade() });

    const pos = PLANETS.map(() => new Vector3());
    const v = new Vector3();
    const out = new Vector3();
    const side = new Vector3();
    const camPos: [number, number, number] = [0, 0, 0];
    const camLook: [number, number, number] = [0, 0, 0];
    return {
      update(s) {
        // e parks where the camera meets it: its clock slows to a stop through beat 2
        const slow = s.k(2, 0, 3.4, ease.io2);
        PLANETS.forEach((p, i) => {
          const w = (Math.PI * 2) / (p.days * DAY);
          const park = i === E ? 1 - slow * 0.85 : 1;
          const a = 0.7 + i * 2.1 + w * s.t * park;
          pos[i]!.set(Math.cos(a) * p.au * S, 0, Math.sin(a) * p.au * S);
        });
        const eP = pos[E]!;
        out.copy(eP).normalize();
        side.set(-out.z, 0, out.x);
        // behind and above e, looking in at the star: e a lit crescent in the foreground
        v.copy(eP).addScaledVector(out, 1.5).addScaledVector(side, 0.45).add(new Vector3(0, 0.62, 0));
        camPos[0] = v.x;
        camPos[1] = v.y;
        camPos[2] = v.z;
        v.copy(eP).multiplyScalar(0.3);
        camLook[0] = v.x;
        camLook[1] = 0.05;
        camLook[2] = v.z;
        world.shots(
          s,
          { pos: [0, 10, 17], look: [0, -0.6, 0], fov: 32 },
          [
            { beat: 0, pos: [1.5, 8.6, 15], ease: ease.out3, from: 0, to: 3 },
            { beat: 1, pos: [2.4, 7.2, 13.6], look: [0, -0.4, 0] },
            { beat: 2, pos: camPos, look: camLook, fov: 38, from: 0, to: 4.2 },
          ],
          0.02,
        );
        world.focus = [1290, 560 - 40 * slow];
        heavens.follow(world.camera.position);
        heavens.sync(world.target.height, s.t, s.quality);
        star.update(s.t, s.quality);

        bodies.forEach((b, i) => {
          b.mesh.position.copy(pos[i]!);
          b.mesh.rotation.y = -Math.atan2(pos[i]!.z, pos[i]!.x);    // tidally locked: one face to the star
          b.u.uSunPos.value.set(0, 0, 0);
          b.u.uSunColor.value.copy(sunCol);
          b.u.uTime.value = s.t;
        });
        const show = presence(s);
        const hz = s.k(1, 0, 1.6, ease.io2);
        zu.uShow.value = hz * show * (1 - slow);
        zu.uTime.value = s.t;
        orbits.forEach((l, i) => {
          const m = l.material as LineBasicMaterial;
          const inZone = i >= 3 && i <= 5;
          m.opacity = (1 - 0.75 * slow) * (inZone ? 1 + 0.8 * hz : 1 - 0.4 * hz);
        });
        PLANETS.forEach((p, i) => {
          v.copy(pos[i]!).add(new Vector3(0, SIZE * p.r + 0.12, 0));
          world.project(v, v);
          names[i]!.x = v.x;
          names[i]!.y = v.y - 4;
        });
        // over the planet's lit rim
        world.project(v.copy(eP).add(new Vector3(0, SIZE * 0.92 * 1.18, 0)), v);
        eName.x = v.x - 70;
        eName.y = v.y - 16;
        chain.params.exposure = -0.35;
        ty.update(s);
      },
      handoff: {
        mesh: () => ({ geometry: bodies[E]!.surface.geometry, matrix: bodies[E]!.surface.matrixWorld, world }),
        point: () => {
          world.project(v.copy(pos[E]!), v);
          return { x: v.x, y: v.y, r: 160 };
        },
        palette: () => ({ colors: ['#ffb39a', '#0b2747', '#ff7a4a'] }),
      },
      render(o) {
        world.draw();
        gfx.copy(world.target, chain.input);
        chain.render(o);
        text.draw(o, ty.all);
      },
      dispose() {
        heavens.dispose();
        star.dispose();
        bodies.forEach((b) => b.dispose());
        orbits.forEach((l) => {
          l.geometry.dispose();
          (l.material as LineBasicMaterial).dispose();
        });
        zg.dispose();
        (zone.material as RawShaderMaterial).dispose();
        world.dispose();
        chain.dispose();
      },
    };
  },
};
