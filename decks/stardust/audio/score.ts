// The stardust score's tempo and harmony, shared by the sounds (layer lengths,
// chords) and the deck (its clock). Its own small module: the deck imports it
// without pulling the sound library into the main bundle.
//
// D minor, i–VI–III–VII (Dm – B♭ – F – C), two bars a chord, eight bars a loop.
// The loop is 2^20 samples so PADsynth chords (periodic over 2^18 = two bars)
// tile it exactly; the tempo follows from that: ≈ 87.9 bpm.
import { bpmFor, SR } from '@engine/audio/synth';

export const LOOP_N = 2 ** 20;
export const LOOP_BARS = 8;
export const BPM = bpmFor(LOOP_N, LOOP_BARS);
export const BEAT = 60 / BPM;
export const BAR = BEAT * 4;
export const LOOP_DUR = LOOP_N / SR;
/** Samples a chord lasts (two bars). */
export const CHORD_N = LOOP_N / 4;

/** Voicings (MIDI), smooth voice leading; the roots for the bass. */
export const CHORDS: readonly { notes: readonly number[]; root: number }[] = [
  { notes: [50, 53, 57, 62], root: 38 }, // Dm
  { notes: [50, 53, 58, 62], root: 34 }, // B♭
  { notes: [48, 53, 57, 60], root: 41 }, // F
  { notes: [48, 52, 55, 60], root: 36 }, // C
];
