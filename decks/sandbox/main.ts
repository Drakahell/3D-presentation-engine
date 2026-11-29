import { createDeck } from '@engine';
import { lattice } from './scenes/lattice';
import { orbits } from './scenes/orbits';
import { prism } from './scenes/prism';
import { type } from './scenes/type';
import { veil } from './transitions/veil';

const deck = await createDeck({
  canvas: document.getElementById('stage') as HTMLCanvasElement,
  scenes: [lattice, orbits, prism, type],
  transitions: [veil],
  fonts: {
    roles: { serif: { family: 'Georgia, "Times New Roman", serif', weight: 400 } },
  },
});

// `?t=2.5` fast-forwards the start position by 2.5 s (headless screenshots see the first frame only).
const t = Number(new URLSearchParams(location.search).get('t'));
if (deck && t > 0) deck.debug.step(t);

if (import.meta.env.DEV && deck) {
  deck.events.on('move', (i) => console.debug(`[sandbox] ${i.id} ${i.beat + 1}/${i.beats}`));
  deck.events.on('cue', (c) => console.debug(`[sandbox] cue ${c.emit} in ${c.scene}`));
}
