// Benchmark deck: one stress case per scene (and two heavy worlds on screen at
// once during each transition). Not a talk: `npm run bench -- bench` measures it.
//
//   instances  10k instanced / 100k instanced / 10k separate meshes (beats 1–3)
//   particles  50k animated particles / 1M points
//   space      2 km procedural field: 170k objects + 300k dust, camera flight
//   world      the same kind of field on the world core: 100k objects, LOD, chunk culling
//   lights     PBR, 8 point lights, shadowed directional light
//   pbr        the same on engine materials and lights; a rock field with shadow cascades; materials
//   glass      2 000 overlapping translucent panes
//   text3d     200 world-space text blocks
import { createDeck } from '@engine';
import { glass } from './scenes/glass';
import { instances } from './scenes/instances';
import { lights } from './scenes/lights';
import { particles } from './scenes/particles';
import { pbr } from './scenes/pbr';
import { space } from './scenes/space';
import { text3d } from './scenes/text3d';
import { world } from './scenes/world';

await createDeck({
  canvas: document.getElementById('stage') as HTMLCanvasElement,
  title: 'Bench',
  scenes: [instances, particles, space, world, lights, pbr, glass, text3d],
  audio: false,
  ui: { presenter: false },
  post: {
    presets: {
      bench: { bloom: { strength: 0.25, threshold: 1, knee: 0.5, radius: 0.8 }, vignette: { amount: 0.3 }, grain: { amount: 0.02 } },
    },
  },
});
