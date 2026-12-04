// The sandbox score's tempo, shared by the sounds (layer lengths) and the deck
// (its clock). A small module of its own: the deck imports it without pulling
// the sound library into the main bundle.
import { bpmFor, SR } from '@engine/audio/synth';

/** Score layers loop over 2^19 samples (≈ 10.9 s, PADsynth's period) = 4 bars of 4/4. */
export const LOOP_N = 2 ** 19;
export const LOOP_BARS = 4;
export const BPM = bpmFor(LOOP_N, LOOP_BARS);
export const BEAT = 60 / BPM;
export const LOOP_DUR = LOOP_N / SR;
