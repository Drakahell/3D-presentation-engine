// Planet Lab: every kind of engine planet (engine/world/planet.ts) — terran,
// ocean, rock, ice, lava, a ringed gas giant — for tuning the bake, the air
// and the light; `earth > ocean` is a 3D transition on the engine stage with a
// glTF model (transitions/rock-pass.ts). Visual tests: tests/visual/planetlab.
import { createDeck } from '@engine';
import { planetScene } from './scenes/planet';
import { rockPass } from './transitions/rock-pass';

await createDeck({
  canvas: document.getElementById('stage') as HTMLCanvasElement,
  title: 'Planet Lab',
  scenes: [
    planetScene({ id: 'earth', title: 'Terran', planet: { kind: 'terran', radius: 1, seed: 3, clouds: 0.55, cities: 1, ice: 0.5, atmosphere: true }, tilt: 0.41 }),
    planetScene({ id: 'ocean', title: 'Ocean world', enter: 'rock-pass', planet: { kind: 'ocean', radius: 1, seed: 8, clouds: 0.7, atmosphere: { rayleigh: [0.06, 0.12, 0.24], mie: 0.05 } } }),
    planetScene({ id: 'rock', title: 'Rock', planet: { kind: 'rock', radius: 1, seed: 11, craters: 0.8, relief: 0.06 } }),
    planetScene({ id: 'ice', title: 'Ice', planet: { kind: 'ice', radius: 1, seed: 4, relief: 0.015 } }),
    planetScene({ id: 'lava', title: 'Lava', planet: { kind: 'lava', radius: 1, seed: 6, atmosphere: { rayleigh: [0.02, 0.02, 0.02], mie: 0.12, g: 0.6 } }, sunColor: 3 }),
    planetScene({
      id: 'giant',
      title: 'Gas giant',
      planet: { kind: 'gas', radius: 1, seed: 2, bands: 16, atmosphere: { rayleigh: [0.05, 0.045, 0.04], mie: 0.03, height: 0.01 }, ring: { inner: 1.3, outer: 2.4, opacity: 0.9 } },
      tilt: 0.45,
      spin: 0.05,
      shots: [
        { pos: [0, 1.6, 9.5], look: [0, 0, 0], fov: 32 },
        { pos: [2.6, 0.5, 4.4], look: [0.3, 0.1, 0], fov: 34 },
        { pos: [-3, -0.25, 5], look: [0, 0, 0], fov: 30 },
      ],
    }),
  ],
  transitions: [rockPass],
  audio: false,
  ui: { presenter: false },
  post: {
    presets: {
      lab: {
        bloom: { strength: 0.22, threshold: 0.8, knee: 0.7, radius: 0.8 },
        grade: { contrast: 1.05, saturation: 1.04 },
        vignette: { amount: 0.3, softness: 0.8, roundness: 0.5 },
      },
    },
  },
});
