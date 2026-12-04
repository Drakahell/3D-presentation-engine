// «Звёздная пыль» — the first real deck: the life of a star, from a cold cloud
// to the atoms we are made of. 14 scenes, ~20 minutes, Russian.
import { createDeck } from '@engine';
import { BPM } from './audio/score';
import SynthWorker from './audio/synth.worker?worker&inline';
import { balance } from './scenes/balance';
import { cloud } from './scenes/cloud';
import { elements } from './scenes/elements';
import { fusion } from './scenes/fusion';
import { giant } from './scenes/giant';
import { mass } from './scenes/mass';
import { opening } from './scenes/opening';
import { planetary } from './scenes/planetary';
import { protostar } from './scenes/protostar';
import { remnant } from './scenes/remnant';
import { scale } from './scenes/scale';
import { sun } from './scenes/sun';
import { supernova } from './scenes/supernova';
import { us } from './scenes/us';
import { accrete } from './transitions/accrete';
import { dust } from './transitions/dust';
import { eclipse } from './transitions/eclipse';
import { spectrum } from './transitions/spectrum';
import { warp } from './transitions/warp';

const SANS = '"Segoe UI", "Helvetica Neue", Helvetica, Arial, "Noto Sans", sans-serif';

const deck = await createDeck({
  canvas: document.getElementById('stage') as HTMLCanvasElement,
  title: 'Звёздная пыль',
  scenes: [opening, scale, cloud, protostar, fusion, sun, balance, mass, giant, planetary, supernova, remnant, elements, us],
  transitions: [warp, dust, accrete, eclipse, spectrum],
  audio: {
    synth: () => new SynthWorker(),
    volume: 0.85,
    // The music (decks/stardust/audio/score.ts): five layers on one clock, levels set per scene.
    score: {
      bpm: BPM,
      layers: {
        pad: 'score-pad',
        bass: 'score-bass',
        arp: { use: 'score-arp', enter: 'beat' },
        pulse: 'score-pulse',
        glow: { use: 'score-glow', enter: 'beat' },
      },
    },
  },
  fonts: {
    roles: {
      display: { family: SANS, weight: 300 },
      text: { family: SANS, weight: 400 },
      strong: { family: SANS, weight: 600 },
    },
  },
  post: {
    presets: {
      // Deep space: cool shadows, wide soft bloom on stars, fine grain.
      deep: {
        bloom: { strength: 0.34, threshold: 0.75, knee: 0.7, radius: 0.85 },
        grade: { contrast: 1.06, saturation: 1.02, lift: [0, 0.002, 0.008] },
        vignette: { amount: 0.4, softness: 0.75, roundness: 0.5 },
        grain: { amount: 0.03, size: 1.3 },
      },
      // Hot light (fusion, the Sun, the supernova): halation, warmer white.
      hot: {
        bloom: { strength: 0.45, threshold: 0.9, knee: 0.8, radius: 0.9 },
        halation: { amount: 0.35, color: '#ff7a3a' },
        ca: 0.0008,
        grade: { contrast: 1.05, saturation: 1.05, lift: [0.004, 0.002, 0] },
        vignette: { amount: 0.45, softness: 0.7, roundness: 0.5 },
        grain: { amount: 0.03, size: 1.3 },
      },
      // Diagrams: restrained bloom so lines and labels stay crisp.
      chart: {
        bloom: { strength: 0.2, threshold: 1, knee: 0.6, radius: 0.7 },
        grade: { contrast: 1.03, saturation: 1 },
        vignette: { amount: 0.35, softness: 0.8, roundness: 0.5 },
        grain: { amount: 0.025, size: 1.3 },
      },
    },
  },
});

// `?t=2.5` fast-forwards the start position by 2.5 s and pins full quality, for repeatable captures.
const t = Number(new URLSearchParams(location.search).get('t'));
if (deck && t > 0) {
  deck.debug.tier(0);
  deck.debug.step(t);
}

if (import.meta.env.DEV && deck) {
  deck.events.on('move', (i) => console.debug(`[stardust] ${i.id} ${i.beat + 1}/${i.beats}`));
  deck.events.on('quality', (q) => console.debug(`[stardust] tier ${q.tier}: scale ${q.scale}, detail ${q.detail} (${q.frameMs.toFixed(1)} ms)`));
}
