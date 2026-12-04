// Transition library (stage 16): transitions of the engine's own design, to
// import when a deck wants them — decks that do not import this module do not
// carry it. Each works with the handoffs it names in `needs` and without them
// (fallback), forward and back, hurried and scrubbed: all of them are pure
// functions of p, except liquid, a simulation that replays itself to any p.
//
//   import { library } from '@engine/fx/library';
//   createDeck({ transitions: [...library], ... });                  // all
//   import { portal, morph } from '@engine/fx/library';               // or some
//   scene: { enter: { use: 'morph', params: { swirl: 1 } } }
//
//   liquid    the next scene pours in as ink (simulation)          point, palette
//   shatter   Voronoi shards burst past the viewer (or gather)      point, palette
//   portal    A's camera flies through a window into B              portal, camera, hdr, point
//   morph     A's items fly to B's (particles -> geometry)          instances, mesh, particles
//   ripple    a ring wave opens B                                   point, palette
//   fold      the frame pleats and swings away like a door          palette, point
//   dissolve  burns away along noise with a glowing edge            hdr, mask, palette
//   pixelate  blocks flip from a point and resolve into B           point, palette
import type { TransitionDef } from '../transition';
import { dissolve } from './dissolve';
import { fold } from './fold';
import { liquid } from './liquid';
import { morph } from './morph';
import { pixelate } from './pixelate';
import { portal } from './portal';
import { ripple } from './ripple';
import { shatter } from './shatter';

export { dissolve, fold, liquid, morph, pixelate, portal, ripple, shatter };
export { sampleSurface } from './morph';
export { voronoiCells } from './shatter';

export const library: readonly TransitionDef[] = [liquid, shatter, portal, morph, ripple, fold, dissolve, pixelate];
