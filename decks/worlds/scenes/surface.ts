// 09 On TRAPPIST-1e — as it might be, if it has air and an ocean (unknown
// yet). The planet keeps one face to its star; near the line between day and
// night the star hangs on the horizon for ever: an endless sunset over a dark
// sea, basalt shores, light shafts in the haze, and the neighbouring worlds
// in the sky as crescents. Physical light (pbr water and rock, cascaded
// shadows, volumetric scattering) under a procedural sky.
import { createWorld, type SceneDef } from '@engine';
import { BackSide, Color, GLSL3, Mesh, RawShaderMaterial, SphereGeometry, Vector3 } from 'three';
import { planetBody } from '../lib/bodies';
import { blackbody, sky } from '../lib/sky';
import { seaGrid, terrain, type Mass } from '../lib/terrain';
import { DIM, INK, type, X0 } from '../lib/ui';
import domeFrag from './dome.frag.glsl';
import domeVert from './dome.vert.glsl';
import oceanSurface from './ocean-surface.glsl';
import oceanVertex from './ocean.glsl';
import rockSurface from './rock.glsl';

/** Towards the star: a little right of straight ahead (-z), 2.7° over the horizon. */
const SUN_DIR = new Vector3(0.36, 0.05, -1).normalize();
const SUN_SIZE = (1.1 * Math.PI) / 180;
const MASSES: Mass[] = [
  { x: -46, z: -22, rx: 34, rz: 44, h: 15 },       // the headland, left
  { x: -20, z: 26, rx: 26, rz: 18, h: 6 },        // rocks behind and left of the camera
  { x: 30, z: -78, rx: 7, rz: 6, h: 13 },         // sea stacks
  { x: 41, z: -88, rx: 4, rz: 4, h: 8 },
  { x: 300, z: -380, rx: 80, rz: 40, h: 30 },     // a far island, right
  { x: -300, z: -620, rx: 220, rz: 70, h: 52 },   // a ridge on the horizon, left
];
/** The neighbours in the sky: direction (azimuth from -z towards +x, elevation; degrees), angular diameter. */
const NEIGHBOURS = [
  { id: 'f', az: 38, el: 20, size: 1.6, kind: 'ocean' as const, colors: ['#10304a', '#c8d6e0', '#f4f6fa'] as [string, string, string], atmo: '#c0d2ff' },
  { id: 'd', az: 11, el: 29, size: 1.1, kind: 'rock' as const, colors: ['#40342c', '#8a7058', '#d8c2a2'] as [string, string, string], atmo: '#ffd2b0' },
];
const SKY_R = 1800;

export const surface: SceneDef = {
  id: 'surface',
  title: 'TRAPPIST-1e',
  enter: { use: 'fly-through', params: { pull: 0.8, flash: 0.8, duration: 1.9 } },
  beats: [
    { dur: 3.4, hold: 6 },
    { dur: 3.4, hold: 7 },
    { dur: 3.6, hold: 7 },
  ],
  audio: {
    bed: { use: 'sea', gain: 1, cutoff: (s) => 2500 + 5000 * s.enter },
    music: { pad: 0.35, bells: 0.3 },
  },
  notes: [
    'Так могла бы выглядеть TRAPPIST-1e — если у неё есть атмосфера и океан. Это пока не известно: «Уэбб» как раз пытается это выяснить. Но законы физики подсказывают, каким был бы этот мир.',
    'Планета повёрнута к звезде всегда одной стороной, как Луна к Земле. На дневной стороне — вечный полдень, на ночной — вечная ночь. А здесь, у границы, звезда навсегда стоит у горизонта: бесконечный закат. На небе она вчетверо больше нашего Солнца, но светит тускло-оранжевым.',
    'А в небе — соседи. Планеты системы так близко друг к другу, что f и d проплывают по небу серпами, иногда крупнее нашей Луны.',
  ],
  create({ gfx, view, text, post }) {
    const world = createWorld(gfx, { fov: 42, view, msaaEncode: true, far: 4000, near: 0.1 });
    world.focus = [1240, 540];
    const chain = post.chain('star', { taa: { on: true } }, { world });

    const sunCol = blackbody(2566, new Color());
    const { lights, mat } = world;
    lights.clear();
    lights.sun({ direction: [SUN_DIR.x, SUN_DIR.y + 0.05, SUN_DIR.z], color: [1, 0.5, 0.26], intensity: 3.4 });
    lights.ambient.setRGB(0.012, 0.008, 0.014);
    lights.sky({
      zenith: [0.01, 0.01, 0.03],
      horizon: [0.09, 0.045, 0.06],
      ground: [0.01, 0.008, 0.012],
      sun: { direction: [SUN_DIR.x, SUN_DIR.y, SUN_DIR.z], color: [1, 0.45, 0.2], intensity: 3, size: 0.1 },
    });
    lights.fog.color.setRGB(0.07, 0.038, 0.05);
    lights.fog.density = 0.0011;

    // the sky
    const du = {
      uSunDir: { value: SUN_DIR.clone() },
      uSunColor: { value: new Color(1, 0.5, 0.26) },
      uSunSize: { value: SUN_SIZE },
      uDisc: { value: 9 },
      uTime: { value: 0 },
    };
    const domeGeo = new SphereGeometry(SKY_R, 96, 48);
    const dome = new Mesh(domeGeo, new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: domeVert, fragmentShader: domeFrag, uniforms: du, side: BackSide, depthWrite: false }));
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    world.scene.add(dome);
    // faint stars in the darker sky
    const heavens = sky({ seed: 61, count: 6000, bright: 0.12 });
    heavens.u.far.uGain.value = 0.5;
    world.scene.add(heavens.group);

    // the sea
    const seaGeo = seaGrid(0.6, 2600, 300, 512);
    const sea = new Mesh(
      seaGeo,
      mat.custom(
        { vertex: oceanVertex, fragment: oceanSurface },
        { roughness: 0.05, uniforms: { uSunDir: SUN_DIR.clone(), uSunTint: sunCol.clone().multiplyScalar(3), uEye: [0, 0] }, name: 'sea' },
      ),
    );
    sea.frustumCulled = false;
    sea.receiveShadow = true;
    world.scene.add(sea);
    const seaU = (sea.material as RawShaderMaterial).uniforms;

    // the shores
    const landGeo = terrain(MASSES, { x0: -700, x1: 700, z0: -900, z1: 260, nx: 520, nz: 520, bias: 1.8 });
    const land = new Mesh(landGeo, mat.custom(rockSurface, { roughness: 0.8, name: 'basalt' }));
    land.castShadow = true;
    land.receiveShadow = true;
    world.scene.add(land);
    world.shadows({ mode: 'csm', cascades: 3, size: 2048, distance: 600, softness: 1.6 });
    const vol = world.volume({ density: 0.0011, anisotropy: 0.8, steps: 48, maxDistance: 900, height: 2, falloff: 0.04, tint: [1, 0.62, 0.42] });

    // the neighbours, far out in the sky, lit by the star (crescents)
    const sunFar = SUN_DIR.clone().multiplyScalar(1e6);
    const neighbours = NEIGHBOURS.map((n, i) => {
      const az = (n.az * Math.PI) / 180;
      const el = (n.el * Math.PI) / 180;
      const dir = new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
      const dist = SKY_R * 0.8;
      const r = dist * Math.tan(((n.size / 2) * Math.PI) / 180);
      const b = planetBody({ kind: n.kind, colors: n.colors, seed: 70 + i, atmo: n.atmo, atmoAmount: 1, clouds: 0.5, radius: r, detail: 64, ambient: 0.0015 });
      b.mesh.position.copy(dir).multiplyScalar(dist);
      b.u.uSunPos.value.copy(sunFar);
      b.u.uSunColor.value.copy(sunCol).multiplyScalar(2.6);
      b.mesh.renderOrder = -5;
      world.scene.add(b.mesh);
      return { b, dir, dist, r };
    });

    // ---- text
    const ty = type(text);
    ty.chapter(9, 'trappist-1e', 'Вечный закат');
    const b0 = ty.body('Так могла бы выглядеть TRAPPIST-1e — если у неё есть атмосфера и океан. Этого мы пока не знаем: «Уэбб» проверяет.', X0, 330, { width: 520 });
    ty.at(0, b0, { at: 1.4, until: 1 });
    const b1 = ty.body('Планета всегда повёрнута к звезде одной стороной. У границы дня и ночи звезда навсегда стоит над горизонтом.', X0, 330, { width: 520, color: INK });
    ty.at(1, b1, { at: 0.4, until: 2 });
    // over the bright haze round the star: light ink on a dark halo, on the darker sea below and left of the star
    const sunLabel = text.block('TRAPPIST-1  ·  ВЧЕТВЕРО БОЛЬШЕ СОЛНЦА НА НАШЕМ НЕБЕ', {
      font: 'mono',
      size: 15,
      tracking: 0.16,
      anchor: [1, 0.5],
      color: '#fff4e4',
      glow: { radius: 0.2, color: '#2a0f06', strength: 0.9 },
    });
    ty.all.push(sunLabel);
    ty.at(1, sunLabel, { at: 1.6, by: 'block', fx: text.fx.fade(), until: 2 });
    const b2 = ty.body('Над морем — соседние миры. Иногда они крупнее, чем Луна на нашем небе.', X0, 330, { width: 500, color: INK });
    ty.at(2, b2, { at: 1.2 });
    const nLabels = NEIGHBOURS.map((n) => ty.label(`TRAPPIST-1${n.id}`, 0, 0, { size: 12, color: DIM, anchor: [0, 0.5] }));
    ty.at(2, nLabels, { at: 2.2, by: 'block', fx: text.fx.fade(), stagger: 0.4 });

    const v = new Vector3();
    return {
      update(s) {
        world.rig(
          s,
          { pos: [3, 2.6, 14], look: [40, 4, -120], fov: 42 },
          [
            { beat: 0, pos: [1.5, 2.1, 4], look: [36, 5, -120] },
            { beat: 1, pos: [-1.5, 1.7, -6], look: [34, 3, -100], fov: 40 },
            { beat: 2, pos: [-3, 2.2, -12], look: [38, 30, -100], fov: 42 },
          ],
          0.03,
        );
        const cam = world.camera.position;
        dome.position.copy(cam);
        heavens.follow(cam);
        heavens.sync(world.target.height, s.t, s.quality);
        neighbours.forEach((n) => n.b.mesh.position.copy(n.dir).multiplyScalar(n.dist).add(cam));
        neighbours.forEach((n) => (n.b.u.uTime.value = s.t));
        du.uTime.value = s.t;
        seaU.uEye!.value = [cam.x, cam.z];
        world.mat.time = s.t;
        chain.params.exposure = -0.55;

        // labels
        world.project(v.copy(SUN_DIR).multiplyScalar(SKY_R * 0.9).add(cam), v);
        sunLabel.x = v.x - 90;
        sunLabel.y = v.y + 125;
        neighbours.forEach((n, i) => {
          world.project(v.copy(n.b.mesh.position), v);
          const rpx = (n.r / n.dist / Math.tan((world.camera.fov * Math.PI) / 360)) * 540;
          nLabels[i]!.x = v.x + rpx + 14;
          nLabels[i]!.y = v.y;
        });
        ty.update(s);
      },
      handoff: {
        palette: () => ({ colors: ['#ff8a4a', '#2a1830', '#ffd2a0'] }),
        point: () => {
          world.project(v.copy(SUN_DIR).multiplyScalar(SKY_R * 0.9).add(world.camera.position), v);
          return { x: v.x, y: v.y, r: 40 };
        },
      },
      render(out) {
        world.draw();
        gfx.copy(world.target, chain.input);
        vol.render(chain.input);
        chain.render(out);
        text.draw(out, ty.all);
      },
      dispose() {
        heavens.dispose();
        domeGeo.dispose();
        (dome.material as RawShaderMaterial).dispose();
        seaGeo.dispose();
        (sea.material as RawShaderMaterial).dispose();
        landGeo.dispose();
        (land.material as RawShaderMaterial).dispose();
        neighbours.forEach((n) => n.b.dispose());
        vol.dispose();
        world.dispose();
        chain.dispose();
      },
    };
  },
};
