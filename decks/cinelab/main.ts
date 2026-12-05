// Cinematic transition lab: the engine library's cinematic transitions
// (engine/fx/library, `cinematic`) between scenes of different kinds — world
// scenes with a mesh subject (knot, gate, planet), items (swarm, crystals) and
// flat pictures without a camera (dawn, tide, dots, bands, a title) — so each
// one runs 3D -> 3D, 3D -> 2D or 2D -> 3D and its fallbacks get exercised.
// Scenes are borrowed from the fxlab deck; the gate and the planet are new.
// Visual tests: tests/visual/cinelab (three points of each transition, back,
// and the fallback with handoffs off: `#fallback`).
import { createDeck, type SceneDef, type TransitionRef } from '@engine';
import { cinematic } from '@engine/fx/library';
import { flat } from '../fxlab/lib/flat';
import { crystals } from '../fxlab/scenes/crystals';
import { knot } from '../fxlab/scenes/knot';
import { swarm } from '../fxlab/scenes/swarm';
import { titleScene } from '../fxlab/scenes/title';
import { planetScene } from './scenes/planet';
import { ringScene } from './scenes/ring';

/** A borrowed scene under another id, entered by another transition. */
const as = (def: SceneDef, id: string, enter?: TransitionRef): SceneDef => ({ ...def, id, enter });

await createDeck({
  canvas: document.getElementById('stage') as HTMLCanvasElement,
  title: 'Cine Lab',
  scenes: [
    as(knot, 'knot'),
    flat({ id: 'dawn', title: 'Dawn', look: 0, palette: ['#ff8a3d', '#1c2a6a', '#ffd9a0'], point: [1300, 700], enter: 'glitch' }),
    as(swarm, 'swarm', { use: 'whip-pan', params: { direction: 'left' } }),
    as(knot, 'knot2', 'dolly-zoom'),
    flat({ id: 'tide', title: 'Tide', look: 1, palette: ['#1f8a96', '#e6f5ee', '#06121c'], point: [600, 420], enter: 'prism' }),
    flat({ id: 'dots', title: 'Dots', look: 2, palette: ['#5a8cff', '#ff73a6', '#04060f'], point: [1200, 500], enter: 'liquid-portal' }),
    as(crystals, 'crystals', 'occlusion'),
    ringScene('gate', 'orbit'),
    as(knot, 'knot3', 'fly-through'),
    planetScene('planet', 'match'),
    flat({ id: 'bands', title: 'Bands', look: 3, palette: ['#e64d33', '#f2cc4d', '#2659b3'], point: [700, 600], enter: 'disintegrate' }),
    titleScene('finale', 'Fin', 'tunnel', { a: [0.02, 0.025, 0.05], b: [0.12, 0.08, 0.2], ink: '#f4f1ea' }),
    // variants: other params, other kinds of scenes on each side
    as(knot, 'knot4', { use: 'occlusion', params: { occluder: 'ring', direction: 'down' } }),
    ringScene('gate2', { use: 'whip-pan', params: { direction: 'up', mode: 'truck' } }),
    flat({ id: 'tide2', title: 'Tide', look: 1, palette: ['#1f8a96', '#e6f5ee', '#06121c'], point: [900, 600], enter: { use: 'prism', params: { shape: 'bars', direction: 30, cells: 9 } } }),
    flat({ id: 'dots2', title: 'Dots', look: 2, palette: ['#5a8cff', '#ff73a6', '#04060f'], point: [960, 540], enter: { use: 'tunnel', params: { style: 'hex', sides: 6, twist: 1.5, direction: 'up' } } }),
    planetScene('planet2', { use: 'occlusion', params: { occluder: 'mesh', direction: 'left' } }),
    as(swarm, 'swarm2', { use: 'orbit', params: { direction: 'up', angle: 50, zoom: 1.3 } }),
    flat({ id: 'bands2', title: 'Bands', look: 3, palette: ['#e64d33', '#f2cc4d', '#2659b3'], point: [1500, 300], enter: { use: 'liquid-portal', params: { direction: 'right', stretch: 1.2, wobble: 1.8, lobes: 9 } } }),
    flat({ id: 'dawn2', title: 'Dawn', look: 0, palette: ['#ff8a3d', '#1c2a6a', '#ffd9a0'], point: [1300, 700], enter: { use: 'disintegrate', params: { front: 'sweep', direction: 'up', swirl: 0 } } }),
    as(crystals, 'crystals2', { use: 'fly-through', params: { structure: 'arch' } }),
    as(knot, 'knot5', { use: 'match', params: { frame: 0.36 } }),
    titleScene('end', 'End', { use: 'glitch', params: { intensity: 2, blocks: 0, frequency: 2 } }, { a: [0.9, 0.86, 0.8], b: [0.7, 0.66, 0.6], ink: '#1a1a22' }),
  ],
  transitions: [...cinematic],
  audio: false,
  ui: { presenter: false },
  post: {
    presets: {
      lab: { bloom: { strength: 0.3, threshold: 1, knee: 0.5, radius: 0.8 }, vignette: { amount: 0.25 } },
    },
  },
});
