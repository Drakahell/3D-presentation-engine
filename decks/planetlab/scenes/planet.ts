// One engine planet (engine/world/planet.ts) against the worlds deck's sky:
// three beats — the whole disc, the terminator up close, the limb in
// silhouette — to tune the bake and the lighting of each kind.
import { createPlanet, createWorld, ease, type PlanetOptions, type SceneDef, type TransitionRef } from '@engine';
import { Color, Vector3 } from 'three';
import { sky } from '../../worlds/lib/sky';

type V3 = [number, number, number];
export interface LabPlanet {
  id: string;
  title: string;
  planet: PlanetOptions;
  /** Sun direction (world). */
  sun?: V3;
  sunColor?: number;
  tilt?: number;
  spin?: number;
  /** Camera of the three beats. */
  shots?: { pos: V3; look: V3; fov?: number }[];
  enter?: TransitionRef;
}

const SHOTS: { pos: V3; look: V3; fov?: number }[] = [
  { pos: [0, 0.4, 7.5], look: [0, 0, 0], fov: 30 },
  { pos: [1.6, 0.9, 2.6], look: [0.2, 0.3, 0], fov: 34 },
  { pos: [-0.6, 0.15, 3.4], look: [0.4, 0.35, 0], fov: 30 },
];

export function planetScene(o: LabPlanet): SceneDef {
  return {
    id: o.id,
    title: o.title,
    enter: o.enter ?? 'cut',
    beats: [{ dur: 2, hold: 4 }, { dur: 3, hold: 4 }, { dur: 3, hold: 4 }],
    notes: [o.title],
    create({ gfx, view, post }) {
      const world = createWorld(gfx, { fov: 30, view, msaaEncode: true, far: 2000, near: 0.01 });
      const chain = post.chain('lab', { taa: { on: true } }, { world });
      const heavens = sky({ seed: 7, count: 6000, bright: 0.1 });
      world.scene.add(heavens.group);
      const p = createPlanet(gfx, o.planet);
      world.scene.add(p.object);
      p.object.rotation.z = o.tilt ?? 0.3;
      const sun = new Vector3(...(o.sun ?? [1, 0.25, 0.5]));
      p.setSun(sun, new Color(1, 0.97, 0.93).multiplyScalar(o.sunColor ?? 6));
      const shots = o.shots ?? SHOTS;
      return {
        update(s) {
          p.update(s.t);
          p.object.rotation.y = s.t * (o.spin ?? 0.03);
          world.rig(
            s,
            shots[0]!,
            shots.slice(1).map((k, i) => ({ beat: i + 1, ...k, ease: ease.io3 })),
            0.01,
          );
          heavens.follow(world.camera.position);
          heavens.sync(world.target.height, s.t, s.quality);
        },
        render(out) {
          world.draw();
          gfx.copy(world.target, chain.input);
          chain.render(out);
        },
        dispose() {
          heavens.dispose();
          p.dispose();
          world.dispose();
          chain.dispose();
        },
      };
    },
  };
}
