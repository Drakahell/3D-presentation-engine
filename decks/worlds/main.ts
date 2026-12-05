// «Другие миры» — how we look for planets around other stars and for a second
// Earth. 10 scenes, ~15 minutes, Russian. Everything is procedural; fonts are
// the engine's embedded faces. Script and visual plan: SCRIPT.md.
import { createDeck, type TransitionAudio, type TransitionDef } from '@engine';
import { cinematic, library } from '@engine/fx/library';
import { BPM, METER } from './audio/score';
import SynthWorker from './audio/synth.worker?worker&inline';
import { embeddedFonts } from '@engine/text/faces';
import { census } from './scenes/census';
import { skyScene } from './scenes/sky';
import { spectrum } from './scenes/spectrum';
import { surface } from './scenes/surface';
import { home } from './scenes/home';
import { telescope } from './scenes/telescope';
import { transit } from './scenes/transit';
import { trappist } from './scenes/trappist';
import { wobble } from './scenes/wobble';
import { zone } from './scenes/zone';
import { segments } from './transitions/segments';
import { voyager } from './transitions/voyager';

/** The engine's transitions carry no sound of their own: give the ones this deck uses theirs (audio/sounds.ts). */
const SOUNDS: Record<string, TransitionAudio> = {
  'dolly-zoom': { sound: 'stretch', at: 0.5 },
  orbit: { sound: 'sweep', at: 0.5 },
  morph: { sound: 'swarm', at: 0.45 },
  ripple: { sound: 'rings', at: 0.08 },
  prism: { sound: 'glass', at: 0.5 },
  occlusion: { sound: 'pass', at: 0.5 },
  'fly-through': { sound: 'rush', at: 0.6 },
  disintegrate: { sound: 'scatter', at: 0.15 },
};
const voiced = (defs: readonly TransitionDef[]) => defs.map((d) => (SOUNDS[d.id] ? { ...d, audio: SOUNDS[d.id] } : d));

const deck = await createDeck({
  canvas: document.getElementById('stage') as HTMLCanvasElement,
  title: 'Другие миры',
  scenes: [skyScene, wobble, transit, census, zone, telescope, spectrum, trappist, surface, home],
  transitions: [...voiced([...library, ...cinematic]), segments, voyager],
  audio: {
    synth: () => new SynthWorker(),
    volume: 0.85,
    // The music (audio/score.ts): five layers on one clock, levels set per scene.
    score: {
      bpm: BPM,
      meter: METER,
      layers: {
        pad: 'score-pad',
        bass: 'score-bass',
        arp: { use: 'score-arp', enter: 'beat' },
        pulse: { use: 'score-pulse', enter: 'beat' },
        bells: { use: 'score-bells', enter: 'beat' },
      },
    },
  },
  fonts: embeddedFonts(),
  post: {
    presets: {
      // Open space: stars crisp, a soft wide bloom, cool shadows, fine grain.
      night: {
        bloom: { strength: 0.22, threshold: 0.8, knee: 0.7, radius: 0.8 },
        grade: { contrast: 1.05, saturation: 1.04, lift: [0, 0.001, 0.006] },
        vignette: { amount: 0.38, softness: 0.8, roundness: 0.5 },
        grain: { amount: 0.022, size: 1.2 },
      },
      // Close to a star: warmer whites, halation round the brightest parts.
      star: {
        bloom: { strength: 0.36, threshold: 0.85, knee: 0.8, radius: 0.88 },
        halation: { amount: 0.22, color: '#ff8a4a' },
        grade: { contrast: 1.05, saturation: 1.04, lift: [0.002, 0.001, 0.004] },
        vignette: { amount: 0.42, softness: 0.75, roundness: 0.5 },
        grain: { amount: 0.022, size: 1.2 },
      },
      // Data on screen: restrained bloom so lines and labels stay sharp.
      data: {
        bloom: { strength: 0.16, threshold: 1, knee: 0.6, radius: 0.7 },
        grade: { contrast: 1.03, saturation: 1 },
        vignette: { amount: 0.32, softness: 0.85, roundness: 0.5 },
        grain: { amount: 0.018, size: 1.2 },
      },
    },
  },
});

// `?t=2.5` fast-forwards the start by 2.5 s and pins full quality (repeatable captures).
const t = Number(new URLSearchParams(location.search).get('t'));
if (deck && t > 0) {
  deck.debug.tier(0);
  deck.debug.step(t);
}
