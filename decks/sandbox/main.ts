import { createDeck } from '@engine';
import { lattice } from './scenes/lattice';
import { orbits } from './scenes/orbits';
import { prism } from './scenes/prism';
import { veil } from './transitions/veil';

const deck = await createDeck({
  canvas: document.getElementById('stage') as HTMLCanvasElement,
  scenes: [lattice, orbits, prism],
  transitions: [veil],
});

if (import.meta.env.DEV && deck) {
  deck.events.on('move', (i) => console.debug(`[sandbox] ${i.id} ${i.beat + 1}/${i.beats}`));
  deck.events.on('cue', (c) => console.debug(`[sandbox] cue ${c.emit} in ${c.scene}`));
}
