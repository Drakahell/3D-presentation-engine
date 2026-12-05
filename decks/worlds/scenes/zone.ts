// 05 The habitable zone: the distances from a star where water on a planet's
// surface can stay liquid. Around the Sun: Venus inside (too hot), Earth in,
// Mars at the cold edge. Then the Sun becomes a red dwarf: the zone shrinks
// towards it, and the view zooms in 23× to find it again, a few hundredths of
// an astronomical unit out, where a "year" takes days. Distances are to scale
// (linear) within each part; star and planet sizes are not.
import { createWorld, ease, type SceneDef } from '@engine';
import { Color, GLSL3, Group, Mesh, PlaneGeometry, RawShaderMaterial, AdditiveBlending, Vector3, type LineBasicMaterial } from 'three';
import { lin, orbitLine, planetBody, starBody } from '../lib/bodies';
import { earthMaps } from '../lib/maps';
import { blackbody, sky } from '../lib/sky';
import { CYAN, DIM, GOLD, INK, presence as presenceOf, ROSE, type, X0 } from '../lib/ui';
import frag from './zone.frag.glsl';
import vert from './zone.vert.glsl';

const SUN = { k: 5800, hz: [0.95, 1.67] as const, scale: 4.6, radius: 0.56 };
const DWARF = { k: 2450, hz: [0.024, 0.05] as const, scale: 107, radius: 0.3 };
const LOG = (a: number, b: number, t: number) => Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * t);
const BAND = '#7fe8b0';

interface Orbiter {
  name: string;
  au: number;
  /** seconds of the talk per orbit */
  period: number;
  phase: number;
}
const PLANETS: Orbiter[] = [
  { name: 'Венера', au: 0.723, period: 160, phase: -0.55 },
  { name: 'Земля', au: 1, period: 260, phase: 0.62 },
  { name: 'Марс', au: 1.524, period: 490, phase: 1.05 },
];
const E = { au: 0.029, period: 9, phase: 1.9 };

export const zone: SceneDef = {
  id: 'zone',
  title: 'Зона обитаемости',
  enter: { use: 'ripple', params: { rings: 3, amp: 0.02, duration: 1.9 } },
  beats: [
    { dur: 2.6, hold: 5 },
    { dur: 2.2, hold: 6 },
    { dur: 4.4, hold: 7, cues: [{ at: 2.4, sfx: 'figure' }] },
  ],
  audio: {
    bed: { use: 'space', gain: 0.55 },
    music: { pad: 0.6, bass: 0.55, arp: 0.3, bells: 0.45 },
  },
  notes: [
    'Жизни, какой мы её знаем, нужна жидкая вода. А вода жидкая только в узком диапазоне температур — значит, планета должна быть на подходящем расстоянии от своей звезды. Это расстояние и называют зоной обитаемости.',
    'В Солнечной системе Венера чуть ближе края зоны — и её океаны давно выкипели, на поверхности +464 °C. Марс у внешнего края — вода там замёрзла. Земля внутри.',
    'А теперь заменим Солнце красным карликом — таких звёзд три из четырёх. Он в сотни раз тусклее, и греться у него приходится вплотную: зона обитаемости в 35 раз ближе, чем у Солнца, а год на планете в ней длится меньше недели.',
  ],
  create({ gfx, view, text, post }) {
    const world = createWorld(gfx, { fov: 32, view, msaaEncode: true, far: 2000 });
    world.focus = [1290, 560];
    const chain = post.chain('night', { taa: { on: true } }, { world });
    const heavens = sky({ seed: 51, count: 8000, bright: 0.55 });
    world.scene.add(heavens.group);

    const sys = new Group();
    world.scene.add(sys);
    const star = starBody({ kelvin: SUN.k, radius: SUN.radius, bright: 2.4, cells: 30, spots: 0.3, glow: 0.4, reach: 0.7, spikes: 0.18 });
    sys.add(star.group);
    const sunCol = new Color();
    const tint = new Color();

    // the zone, in the orbital plane
    const zu = {
      uIn: { value: 1 },
      uOut: { value: 2 },
      uShow: { value: 0 },
      uSides: { value: 0 },
      uTime: { value: 0 },
      uBand: { value: lin(BAND, 1.2) },
      uHot: { value: lin('#ff8a4a', 1) },
      uCold: { value: lin('#6aa8ff', 1) },
    };
    const zg = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const disc = new Mesh(
      zg,
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: frag, uniforms: zu, blending: AdditiveBlending, transparent: true, depthWrite: false }),
    );
    disc.frustumCulled = false;
    disc.renderOrder = 1;
    sys.add(disc);

    // the Sun's planets
    // the Earth from NASA's maps (init), as in the finale
    const bodies = [
      planetBody(gfx, { kind: 'rock', colors: ['#8a6a3a', '#d8b27a', '#f3e2b8'], seed: 3, atmo: '#ffd9a0', atmoAmount: 1.2, clouds: 0.9, radius: 0.2 }),
      planetBody(gfx, { kind: 'ocean', colors: ['#0b2a5a', '#2f6a3a', '#d9c9a0'], seed: 7, atmo: '#7fb2ff', atmoAmount: 1, clouds: 0.5, radius: 0.21, res: 2048 }),
      planetBody(gfx, { kind: 'rock', colors: ['#5a2414', '#a8522a', '#d89a6a'], seed: 12, atmo: '#ffb08a', atmoAmount: 0.25, radius: 0.15 }),
    ];
    const orbits = PLANETS.map(() => orbitLine(1, lin('#c8d4f0', 0.16), 1, 384));
    bodies.forEach((b) => sys.add(b.mesh));
    orbits.forEach((l) => sys.add(l));
    // the red dwarf's planet in its zone
    const e = planetBody(gfx, { kind: 'ocean', colors: ['#0b2747', '#6b4a32', '#efe2cc'], seed: 21, atmo: '#ffb39a', atmoAmount: 0.9, clouds: 0.6, radius: 0.26 });
    sys.add(e.mesh);
    const eOrbit = orbitLine(1, lin('#c8d4f0', 0.22), 1, 384);
    sys.add(eOrbit);

    // ---- text
    const ty = type(text);
    ty.chapter(5, 'зона обитаемости', 'Где вода остаётся водой');
    const b0 = ty.body('Жизни, какой мы её знаем, нужна жидкая вода. А она возможна только на определённом расстоянии от звезды.', X0, 330, { width: 520 });
    ty.at(0, b0, { at: 0.9, until: 1 });
    const b1 = ty.body('Ближе — океаны выкипают, как на Венере. Дальше — замерзают, как на Марсе. Земля — внутри.', X0, 330, { width: 520, color: INK });
    ty.at(1, b1, { at: 0.2, until: 2 });
    const lHot = ty.label('СЛИШКОМ ЖАРКО', 0, 0, { size: 13, color: ROSE, anchor: [0.5, 0.5] });
    const lZone = ty.label('ЗОНА ОБИТАЕМОСТИ', 0, 0, { size: 13, color: BAND, anchor: [0.5, 0.5] });
    const lCold = ty.label('СЛИШКОМ ХОЛОДНО', 0, 0, { size: 13, color: CYAN, anchor: [0.5, 0.5] });
    ty.at(0, lZone, { at: 1.6, by: 'block', fx: text.fx.fade(), until: 2 });
    ty.at(1, [lHot, lCold], { at: 0.5, by: 'block', fx: text.fx.fade(), until: 2 });
    const pl = [
      ty.label('ВЕНЕРА  +464 °C', 0, 0, { size: 12, color: DIM, anchor: [0, 0.5] }),
      ty.label('ЗЕМЛЯ  +15 °C', 0, 0, { size: 12, color: INK, anchor: [0, 0.5] }),
      ty.label('МАРС  −63 °C', 0, 0, { size: 12, color: DIM, anchor: [0, 0.5] }),
    ];
    ty.at(1, pl, { at: 0.9, by: 'block', fx: text.fx.fade(), stagger: 0.25, until: 2 });
    const f2 = ty.figure('в 35 раз', 'ближе к звезде лежит зона обитаемости красного карлика, чем у Солнца', X0, 330, { width: 500 });
    ty.at(2, f2, { at: 2.4 });
    const n2 = ty.body('Таких звёзд — три из четырёх. Год у планеты в их зоне длится меньше недели.', X0, 620, { width: 500, size: 24 });
    ty.at(2, n2, { at: 3.4 });
    const lDwarf = ty.label('КРАСНЫЙ КАРЛИК  ·  2 600 K', 0, 0, { size: 12, color: GOLD, anchor: [0.5, 0] });
    ty.at(2, lDwarf, { at: 1.2, by: 'block', fx: text.fx.fade() });
    const lYear = ty.label('ГОД — 6 ДНЕЙ', 0, 0, { size: 12, color: INK, anchor: [0, 0.5] });
    ty.at(2, lYear, { at: 3.8, by: 'block', fx: text.fx.fade() });

    const v = new Vector3();
    const sp = new Vector3();
    const place = (block: { x: number; y: number }, x: number, z: number, dx = 0, dy = 0) => {
      world.project(v.set(x, 0, z), v);
      block.x = v.x + dx;
      block.y = v.y + dy;
    };
    return {
      async init() {
        bodies[1]!.planet.useMaps(await earthMaps(gfx));
      },
      restore() {
        bodies.forEach((b) => b.planet.rebake());
        e.planet.rebake();
      },
      update(s) {
        world.shots(
          s,
          { pos: [0, 11.5, 21], look: [0, -0.8, 0], fov: 32 },
          [
            { beat: 0, pos: [1.2, 10.6, 19.6], ease: ease.out3, from: 0, to: 2.6 },
            { beat: 1, pos: [2, 10.2, 19] },
            { beat: 2, pos: [-0.6, 9.2, 17.6], look: [0, -0.6, 0], from: 0.4, to: 4.4 },
          ],
          0.03,
        );
        heavens.follow(world.camera.position);
        heavens.sync(world.target.height, s.t, s.quality);

        // the Sun becomes a red dwarf (z1), then the view zooms in on its zone (z2)
        const z1 = s.k(2, 0, 2, ease.io2);
        const z2 = s.k(2, 1.1, 4.4, ease.io2);
        const S = LOG(SUN.scale, DWARF.scale, z2);
        const hin = LOG(SUN.hz[0], DWARF.hz[0], z1);
        const hout = LOG(SUN.hz[1], DWARF.hz[1], z1);
        const k = SUN.k + (DWARF.k - SUN.k) * z1;
        blackbody(k, tint);
        star.u.uColor.value.copy(tint);
        const bright = 2.4 - 0.9 * z1;
        star.g.uColor.value.copy(tint).multiplyScalar(bright);
        star.u.uBright.value = bright;
        star.setRadius(SUN.radius + (DWARF.radius - SUN.radius) * z1 + 0.18 * z2);
        star.update(s.t, s.quality);
        sunCol.copy(tint).multiplyScalar(4.2 - 1.6 * z1);

        zu.uIn.value = hin * S;
        zu.uOut.value = hout * S;
        disc.scale.setScalar(hout * S * 6);
        zu.uShow.value = s.k(0, 0.6, 2.4, ease.io2) * presenceOf(s);
        zu.uSides.value = s.k(1, 0, 1.6, ease.io2) * (1 - z1) * presenceOf(s);
        zu.uTime.value = s.t;

        // the Sun's planets go when the Sun does; the dwarf's planet comes with the zoom
        const sunPlanets = s.k(0, 1, 2.6) * (1 - s.k(2, 0, 1.6, ease.io2));
        PLANETS.forEach((p, i) => {
          const a = p.phase + (s.t / p.period) * Math.PI * 2;
          const r = p.au * S;
          const b = bodies[i]!;
          b.mesh.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
          b.mesh.rotation.y = s.t * 0.3;
          b.mesh.visible = sunPlanets > 0.002;
          b.u.uFade.value = sunPlanets;
          b.u.uSunPos.value.set(0, 0, 0);
          b.u.uSunColor.value.copy(sunCol);
          b.u.uTime.value = s.t;
          orbits[i]!.scale.setScalar(r);
          orbits[i]!.visible = b.mesh.visible;
          (orbits[i]!.material as LineBasicMaterial).opacity = sunPlanets;
          place(pl[i]!, b.mesh.position.x, b.mesh.position.z, 30, 0);
        });
        const eOn = s.k(2, 2.6, 4.2, ease.io2);
        const ea = E.phase + (s.t / E.period) * Math.PI * 2;
        e.mesh.position.set(Math.cos(ea) * E.au * S, 0, Math.sin(ea) * E.au * S);
        e.mesh.rotation.y = -ea;    // the same face to the star
        e.mesh.visible = eOn > 0.002;
        e.u.uFade.value = eOn;
        e.u.uSunColor.value.copy(sunCol);
        e.u.uTime.value = s.t;
        eOrbit.scale.setScalar(E.au * S);
        eOrbit.visible = e.mesh.visible;
        (eOrbit.material as LineBasicMaterial).opacity = eOn;

        // labels in the plane, on the near side of the rings
        const th = Math.PI / 2 + 0.32;
        const cx = Math.cos(th);
        const cz = Math.sin(th);
        const rin = hin * S;
        const rout = hout * S;
        place(lHot, cx * rin * 0.62, cz * rin * 0.62, 0, 0);
        place(lZone, cx * (rin + rout) * 0.5, cz * (rin + rout) * 0.5, 0, 0);
        place(lCold, cx * rout * 1.13, cz * rout * 1.13, 0, 0);
        world.project(sp.set(0, 0, 0), sp);
        lDwarf.x = sp.x;
        lDwarf.y = sp.y + 52;
        place(lYear, e.mesh.position.x, e.mesh.position.z, 32, 0);
        chain.params.exposure = -0.35;
        ty.update(s);
      },
      handoff: {
        point: () => {
          world.project(v.set(0, 0, 0), v);
          return { x: v.x, y: v.y, r: 70 };
        },
        mesh: () => ({ geometry: star.disc.geometry, matrix: star.disc.matrixWorld, world }),
        palette: () => ({ colors: [BAND, '#fff0d8', '#7fdcff'] }),
      },
      render(out) {
        world.draw();
        gfx.copy(world.target, chain.input);
        chain.render(out);
        text.draw(out, ty.all);
      },
      dispose() {
        heavens.dispose();
        star.dispose();
        bodies.forEach((b) => b.dispose());
        e.dispose();
        [...orbits, eOrbit].forEach((l) => {
          l.geometry.dispose();
          (l.material as LineBasicMaterial).dispose();
        });
        zg.dispose();
        (disc.material as RawShaderMaterial).dispose();
        world.dispose();
        chain.dispose();
      },
    };
  },
};

