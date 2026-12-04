// Transition lab (stage 16): every transition of the engine library between
// scenes that give the handoffs it reads — a knot room with a window
// (portal, mesh), a particle swarm (instances), crystals on the world core
// (instances), titles (mask), flat pictures (point, palette, particles).
// Visual tests: tests/visual/fxlab (three points of each transition, back,
// and the fallback with handoffs off: `#fallback`).
import { createDeck } from '@engine';
import { library } from '@engine/fx/library';
import { flat } from './lib/flat';
import { crystals } from './scenes/crystals';
import { knot } from './scenes/knot';
import { swarm } from './scenes/swarm';
import { titleScene } from './scenes/title';

await createDeck({
  canvas: document.getElementById('stage') as HTMLCanvasElement,
  title: 'FX Lab',
  scenes: [
    knot,
    swarm, // portal
    crystals, // morph
    // pixelate; then dissolve (the title's mask burns last)
    titleScene('title', 'Transitions', 'pixelate', { a: [0.02, 0.025, 0.05], b: [0.12, 0.08, 0.2], ink: '#f4f1ea' }),
    flat({ id: 'dawn', title: 'Dawn', look: 0, palette: ['#ff8a3d', '#1c2a6a', '#ffd9a0'], point: [1300, 700], enter: 'dissolve' }),
    flat({ id: 'tide', title: 'Tide', look: 1, palette: ['#1f8a96', '#e6f5ee', '#06121c'], point: [600, 420], enter: 'liquid' }),
    flat({ id: 'dots', title: 'Dots', look: 2, palette: ['#5a8cff', '#ff73a6', '#04060f'], point: [1200, 500], enter: 'ripple' }),
    flat({ id: 'bands', title: 'Bands', look: 3, palette: ['#e64d33', '#f2cc4d', '#2659b3'], point: [700, 600], enter: 'shatter' }),
    titleScene('finale', 'Fin', 'fold', { a: [0.9, 0.86, 0.8], b: [0.7, 0.66, 0.6], ink: '#1a1a22' }),
  ],
  transitions: [...library],
  audio: false,
  ui: { presenter: false },
  post: {
    presets: {
      lab: { bloom: { strength: 0.3, threshold: 1, knee: 0.5, radius: 0.8 }, vignette: { amount: 0.25 } },
    },
  },
});
