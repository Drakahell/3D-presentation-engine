// 01 Scale, in 3D: we start among the Sun's neighbours inside the disk of the
// Galaxy, pull back until the whole Milky Way — 180 000 points of stars, pink
// star-forming knots and dark dust lanes — turns below us, then further out
// into a field of other galaxies.
import { createWorld, ease, type SceneDef } from '@engine';
import { Group, LineBasicMaterial, Mesh, MeshBasicMaterial, SphereGeometry, Vector3 } from 'three';
import milkyUrl from '../assets/milkyway.webp?url';
import { disposeTree, lin, orbit, refreshTextures, sky, starPoints, textures } from '../lib/bodies';
import { galaxy, galaxyField, spinAngle } from '../lib/galaxy';
import { typesetter, WARM, X0 } from '../lib/ui';

const RADIUS = 10;
const WIND = 2.4;
const SPIN = 0.04;
/** The Sun: between two arms, two thirds of the way out. */
const SUN_R = 6.5;
const SUN_A = Math.log(SUN_R / (0.08 * RADIUS)) * WIND + Math.PI / 4;
/** Final camera position (beat 2): the field of galaxies is laid out in its view. */
const FAR = new Vector3(40, 70, 150);
const FAR_FOV = 32;

export const scale: SceneDef = {
  id: 'scale',
  title: 'Сколько их?',
  enter: 'warp',
  beats: [
    { dur: 1.6, hold: 3 },
    { dur: 3.2, hold: 4, cues: [{ at: 1.2, sfx: 'chime' }] },
    { dur: 3.2, hold: 4, cues: [{ at: 1.4, sfx: 'chime' }] },
    { dur: 1.6, hold: 4 },
  ],
  audio: {
    bed: { use: 'void', gain: 0.8, cutoff: (s) => 600 + 2400 * s.p[2]! },
    music: { pad: 0.7, glow: (s) => 0.4 + 0.6 * s.p[2]!, arp: (s) => 0.6 * s.p[3]! },
  },
  notes: [
    'В ясную безлунную ночь вдали от городов глаз различает на всём небе около девяти тысяч звёзд — но одновременно над горизонтом лишь половина.',
    'Отлетим подальше. Все эти звёзды — крошечная окрестность Солнца в нашей Галактике. В Млечном Пути от ста до четырёхсот миллиардов звёзд.',
    'А Галактика — одна из сотен миллиардов галактик в наблюдаемой Вселенной.',
    'Звёзд во Вселенной больше, чем песчинок на всех пляжах Земли. И каждая проходит одну и ту же жизнь — о ней и поговорим.',
  ],
  create({ gfx, view, text, post, rng, audio }) {
    const world = createWorld(gfx, { fov: 55, near: 0.005, far: 3000, view, msaaEncode: true });
    world.focus = [1250, 560];
    const chain = post.chain('deep', { bloom: { strength: 0.38, threshold: 0.6 } });
    const ts = typesetter(text);
    ts.header(1, 'масштаб', 'Сколько их?');
    const f1 = ts.fact('≈ 9 000', 'звёзд видно глазом на всём небе — в идеальную ночь', X0, 290);
    const f2 = ts.fact('100–400 млрд', 'звёзд в нашей Галактике, Млечном Пути', X0, 290);
    const f3 = ts.fact('сотни миллиардов', 'галактик в наблюдаемой Вселенной', X0, 290, { size: 80 });
    const coda = ts.body('Звёзд во Вселенной больше, чем песчинок на всех пляжах Земли.', 500, { width: 600, size: 34, color: '#d8dcea' });
    const here = ts.label('СОЛНЦЕ', 0, 0, { size: 15, color: WARM, anchor: [0.5, 1] });
    ts.at(0, f1, { at: 0.4, until: 1 });
    ts.at(1, f2, { at: 1, until: 2 });
    ts.at(1, here, { at: 2.2, fx: text.fx.fade(), by: 'block', until: 2 });
    ts.at(2, f3, { at: 1.2 });
    ts.at(3, coda);

    const mw = galaxy(rng(11), { radius: RADIUS, arms: 4, wind: WIND, stars: 200000, dust: 30000 }, 0.05, SPIN);
    // the field is laid out inside the final shot's frustum, so every galaxy counts
    const fw = FAR.clone().negate().normalize();
    const right = new Vector3().crossVectors(fw, new Vector3(0, 1, 0)).normalize();
    const up = new Vector3().crossVectors(right, fw);
    const tanV = Math.tan((FAR_FOV * Math.PI) / 360);
    const fr = rng(12);
    const field = galaxyField(
      fr,
      48,
      4000,
      () => {
        const at = new Vector3();
        for (;;) {
          const d = 60 + 420 * fr() ** 0.7;
          at.copy(FAR)
            .addScaledVector(fw, d)
            .addScaledVector(right, (fr() * 2 - 1) * tanV * d * 2.1)
            .addScaledVector(up, (fr() * 2 - 1) * tanV * d * 1.15);
          if (at.length() > 30) break;
        }
        return { at, radius: 3 + 7 * fr() ** 2, bright: 0.5 + 0.7 * fr() };
      },
      0.05,
    );
    // our neighbourhood: a few thousand stars within "a few hundred light years"
    const near = starPoints(5000, rng(13), undefined, 0.004 * 0.008);
    const local = new Group();
    local.add(near.points);
    local.scale.setScalar(0.008);
    const sunDot = new Mesh(new SphereGeometry(1, 16, 8), new MeshBasicMaterial({ color: lin('#ffd59a', 6) }));
    sunDot.scale.setScalar(0.05);
    const ring = orbit(0.55, '#ffcf9a', 0);

    let sk: ReturnType<typeof sky> | null = null;
    const sun = new Vector3();
    const p = new Vector3();

    return {
      async init() {
        const t = await textures(gfx, { milky: milkyUrl });
        sk = sky(t.milky, 0);
        world.scene.add(sk.mesh, mw.group, field.group, local, sunDot, ring);
      },
      update(s) {
        if (!sk) return;
        const a = SUN_A + spinAngle(SPIN, s.t, SUN_R);
        sun.set(Math.cos(a) * SUN_R, 0, Math.sin(a) * SUN_R);
        // inside the disk, looking along it towards the bright centre
        const inward = p.copy(sun).multiplyScalar(-1).normalize();
        world.shots(
          s,
          { pos: [sun.x, 0.025, sun.z], look: [sun.x + inward.x * 4, 0.35, sun.z + inward.z * 4], fov: 55 },
          [
            { beat: 1, from: 0.2, to: 3.2, pos: [13, 17, 28], look: [0, 0, 0], fov: 32 },
            { beat: 2, from: 0.1, to: 3.2, pos: FAR.toArray() as [number, number, number] },
            { beat: 3, pos: [44, 76, 166] },
          ],
          s.p[0]! >= 1 ? 0.15 : 0,
        );
        // the flights out of the disk and away from the Galaxy: wind that swells and rises with the move
        const fly = Math.max(Math.sin(Math.PI * s.k(1, 0.2, 3.2)), Math.sin(Math.PI * s.k(2, 0.1, 3.2)), 0.6 * Math.sin(Math.PI * s.k(3, 0, s.durs[3]!)));
        if (fly > 0.01) audio.voice('flight', 'flight', { gain: fly, rate: 0.85 + 0.4 * fly, cutoff: 700 + 5000 * fly });
        sk.mesh.position.copy(world.camera.position);
        local.position.copy(sun);
        sunDot.position.copy(sun);
        ring.position.copy(sun);

        const inn = s.k(0, 0, 1.2, ease.out2);
        const out = s.k(1, 0.2, 2.4, ease.io2);
        // from inside, the panorama is the Milky Way; it fades as we leave it
        sk.u.uI.value = 0.22 * inn * (1 - out);
        near.u.uI.value = inn * (1 - s.k(1, 0.2, 1.4));
        near.u.uTime.value = s.t;
        near.sync(world.camera, world.target.height);
        mw.u.uTime.value = s.t;
        mw.u.uI.value = (0.5 + 0.5 * out) * inn;
        mw.u.uNear.value = 1.2 * (1 - out);
        // from inside, stars are tiny points that add up to a glowing band
        mw.u.uSize.value = 0.05 * (0.25 + 0.75 * out);
        mw.sync(world.camera, world.target.height);
        field.u.uI.value = s.k(2, 0.4, 2.6, ease.io2);
        field.group.visible = field.u.uI.value > 0;
        field.sync(world.camera, world.target.height);
        const mark = s.k(1, 2, 3.2, ease.io2) * (1 - s.k(2, 0, 0.8));
        (ring.material as LineBasicMaterial).opacity = 0.7 * mark;
        sunDot.visible = mark > 0;
        sunDot.scale.setScalar(0.05 + 0.08 * mark);
        world.project(p.copy(sun).setY(0.5), p);
        here.x = p.x;
        here.y = p.y - 6;
        chain.params.exposure = -0.15 + 0.15 * out;
        ts.update(s);
      },
      handoff: {
        point: () => {
          world.project(p.set(0, 0, 0), p);
          return { x: p.x, y: p.y, r: 60 };
        },
        palette: () => ({ colors: ['#8fb0ff', '#ffd6a0', '#ff6a9a'] }),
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
