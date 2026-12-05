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
//
// Cinematic set (`cinematic`): camera and lens moves, each generic over its
// subject (cine.ts: params duration/ease/intensity/direction/target/origin,
// subjects from mesh › instances › portal › the camera's look, 2D fallbacks).
//   glitch         bands slip, channels part, macroblocks, rows flip      —
//   whip-pan       a snap turn/slide; cut at peak motion blur             camera, hdr
//   dolly-zoom     vertigo: subject held, space stretches                 camera, mesh, instances, point
//   prism          cut glass: facets refract with real dispersion         point
//   liquid-portal  an organic SDF membrane opens and floods                point, palette
//   occlusion      something crosses the lens; the cut is behind it       camera, mesh, palette
//   orbit          one arc around both subjects; B comes round            camera, mesh, instances, point
//   disintegrate   the frame (and A's object) falls apart into grains     point, mesh, camera, mask
//   fly-through    through a ring/arch/object (or one it brings) into B   camera, mesh, portal
//   match          A's subject turns into B's in the same framing         mesh, instances, camera, point
//   tunnel         a procedural tube from A's centre to B                  camera, palette
//   createDeck({ transitions: [...library, ...cinematic], ... });
import type { TransitionDef } from '../transition';
import { dissolve } from './dissolve';
import { fold } from './fold';
import { liquid } from './liquid';
import { morph } from './morph';
import { pixelate } from './pixelate';
import { portal } from './portal';
import { ripple } from './ripple';
import { shatter } from './shatter';

import { disintegrate } from './disintegrate';
import { dollyZoom } from './dolly-zoom';
import { flyThrough } from './fly-through';
import { glitch } from './glitch';
import { liquidPortal } from './liquid-portal';
import { match } from './match';
import { occlusion } from './occlusion';
import { orbit } from './orbit';
import { prism } from './prism';
import { tunnel } from './tunnel';
import { whipPan } from './whip-pan';

export { dissolve, fold, liquid, morph, pixelate, portal, ripple, shatter };
export { disintegrate, dollyZoom, flyThrough, glitch, liquidPortal, match, occlusion, orbit, prism, tunnel, whipPan };
export { subject, subject2d, type Subject } from './cine';
export { PropLayer, propGeometry, PROP_SHAPES, type PropShape } from './props';
export { sampleSurface } from './morph';
export { voronoiCells } from './shatter';

export const library: readonly TransitionDef[] = [liquid, shatter, portal, morph, ripple, fold, dissolve, pixelate];

/** The cinematic transitions, simplest first. */
export const cinematic: readonly TransitionDef[] = [glitch, whipPan, dollyZoom, prism, liquidPortal, occlusion, orbit, disintegrate, flyThrough, match, tunnel];
