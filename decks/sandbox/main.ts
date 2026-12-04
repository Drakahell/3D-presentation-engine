import { createDeck } from '@engine';
import { BPM } from './audio/score';
import SynthWorker from './audio/synth.worker?worker&inline';
import { abyss } from './scenes/abyss';
import { ember } from './scenes/ember';
import { lattice } from './scenes/lattice';
import { orbits } from './scenes/orbits';
import { prism } from './scenes/prism';
import { type } from './scenes/type';
import { lens } from './transitions/lens';
import { silhouette } from './transitions/silhouette';
import { splinter } from './transitions/splinter';
import { veil } from './transitions/veil';

const deck = await createDeck({
  canvas: document.getElementById('stage') as HTMLCanvasElement,
  scenes: [lattice, orbits, prism, type, abyss, ember],
  transitions: [veil, lens, silhouette, splinter],
  // Procedural sounds rendered in a worker while the deck loads (decks/sandbox/audio).
  // The score: two layers on one clock; scenes set their levels (audio.music).
  audio: {
    synth: () => new SynthWorker(),
    score: { bpm: BPM, layers: { pad: 'score-pad', pulse: { use: 'score-pulse', enter: 'beat' } } },
  },
  fonts: {
    roles: { serif: { family: 'Georgia, "Times New Roman", serif', weight: 400 } },
  },
  // The deck's own looks; scenes pick them with ctx.post.chain('name').
  post: {
    presets: {
      night: {
        bloom: { strength: 0.3, threshold: 0.9, knee: 0.6, radius: 0.8 },
        halation: { color: '#ff6a3a' },
        ca: 0.004,
        grade: { contrast: 1.08, saturation: 0.95, lift: [0.0, 0.004, 0.012] },
        vignette: { amount: 0.45, softness: 0.7, roundness: 0.6 },
        grain: { amount: 0.035, size: 1.4 },
      },
      film: {
        bloom: { strength: 0.2, threshold: 1.2, knee: 0.8, radius: 0.85 },
        grade: { contrast: 1.04, saturation: 1.05, gain: [1.02, 1, 0.97] },
        vignette: { amount: 0.3, softness: 0.8, roundness: 0.4 },
        grain: { amount: 0.045, size: 1.6 },
        fade: { color: '#efe6d6' },
      },
    },
  },
});

// `?t=2.5` fast-forwards the start position by 2.5 s and pins full quality, for repeatable captures.
const t = Number(new URLSearchParams(location.search).get('t'));
if (deck && t > 0) {
  deck.debug.tier(0); // captures: full resolution, whatever this machine measured
  deck.debug.step(t);
}

if (import.meta.env.DEV && deck) {
  deck.events.on('move', (i) => console.debug(`[sandbox] ${i.id} ${i.beat + 1}/${i.beats}`));
  deck.events.on('cue', (c) => console.debug(`[sandbox] cue ${c.emit} in ${c.scene}`));
  deck.events.on('quality', (q) =>
    console.debug(`[sandbox] quality tier ${q.tier}: scale ${q.scale}, detail ${q.detail} (frame ${q.frameMs.toFixed(1)} ms, gpu ${q.gpuMs?.toFixed(1) ?? '-'} ms)`),
  );
  deck.events.on('context', (c) => console.debug(`[sandbox] context ${c}`));
  let sounds = -1;
  deck.events.on('audio', (a) => {
    if (a.ready === a.total && a.total > 0 && sounds !== a.ready) console.debug(`[sandbox] audio: ${a.total} takes ready`);
    sounds = a.ready;
  });
}
