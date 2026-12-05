// The score of «Другие миры»: tempo and harmony, shared by the sounds and the
// deck's clock (its own module, so the deck does not pull in the sound library).
//
// G minor with a Lydian lift, in a slow 3/4: Gm9 – E♭maj9 – B♭/D – F(add9),
// two bars a chord, eight bars a loop. The loop is 2^20 samples so PADsynth
// chords (periodic over 2^18 = two bars) tile it exactly: ≈ 65.9 bpm.
import { bpmFor, SR } from '@engine/audio/synth';

export const METER = 3;
export const LOOP_N = 2 ** 20;
export const LOOP_BARS = 8;
export const BPM = bpmFor(LOOP_N, LOOP_BARS, METER);
export const BEAT = 60 / BPM;
export const BAR = BEAT * METER;
export const LOOP_DUR = LOOP_N / SR;
/** Samples a chord lasts (two bars). */
export const CHORD_N = LOOP_N / 4;

/** Voicings (MIDI) with common tones held; the roots for the bass. */
export const CHORDS: readonly { notes: readonly number[]; root: number }[] = [
  { notes: [55, 58, 62, 69], root: 43 }, // Gm9
  { notes: [55, 58, 62, 65], root: 39 }, // E♭maj9 (no root in the pad)
  { notes: [53, 58, 62, 65], root: 38 }, // B♭/D
  { notes: [53, 57, 60, 67], root: 41 }, // F add9
];
/** Bells: G minor pentatonic with the A (the 9th) for light. */
export const BELLS = [67, 69, 70, 74, 77, 79, 81, 82, 86];
