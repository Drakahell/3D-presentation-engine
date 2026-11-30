// Beats: steps inside a scene. Each beat has a progress p[i] in 0..1.
//
//   beats <= current grow towards 1 (earlier ones catch up faster),
//   beats >  current fall back to 0 (so "back" plays the animation in reverse).
//
// Scene code reads progress through helpers (k, seg, at) and never stores
// "has played" flags itself; one-shot side effects go through cues.
import type { SoundRef } from '../audio/engine';
import { clamp, remap, type Ease } from './math';

export interface Cue {
  /** Seconds into the beat (after its delay). */
  at: number;
  /** Event name delivered with the deck `cue` event. */
  emit?: string;
  data?: unknown;
  /** Sound played when the cue fires (live playback only: not during seeks and captures). */
  sfx?: SoundRef;
}

export interface BeatDef {
  /** Seconds for progress to go 0 -> 1. 0 = instant. */
  dur: number;
  /** Seconds to wait after the beat starts before progress moves. */
  delay?: number;
  /** Seconds to rest after the beat finishes in auto mode (default 3). */
  hold?: number;
  label?: string;
  cues?: Cue[];
}

export interface PointerState {
  /** Logical stage coordinates (1920x1080 frame, may extend beyond it). */
  x: number;
  y: number;
  down: boolean;
}

export interface SceneState {
  /** Seconds this scene has been stepped since its last reset. */
  t: number;
  dt: number;
  /** Current beat index. */
  beat: number;
  /** Number of beats. */
  n: number;
  /** Progress per beat, 0..1. */
  p: number[];
  /** Duration of each beat in seconds (BeatDef.dur). */
  readonly durs: readonly number[];
  /** Seconds since each beat became current (0 for future beats). */
  since: number[];
  /** Transition progress into this scene (1 when fully on screen). */
  enter: number;
  /** Transition progress out of this scene (0 when fully on screen). */
  exit: number;
  /** Direction of the last beat change. */
  dir: 1 | -1;
  /** Render quality hint, 1 = full. */
  quality: number;
  /**
   * The viewer asked for less motion (prefers-reduced-motion, or the deck's
   * reducedMotion option). Transitions already become fades; a scene may also
   * calm its own camera moves, shakes and flashes.
   */
  reduced: boolean;
  pointer: PointerState;
  /** Eased 0..1 over seconds t0..t1 of a beat's timeline. */
  k(beat: number, t0: number, t1: number, e?: Ease): number;
  /** Eased 0..1 over the progress range a..b of a beat. */
  seg(beat: number, a: number, b: number, e?: Ease): number;
  /** Seconds elapsed in a beat's timeline (p * dur). */
  at(beat: number): number;
}

/** Earlier beats catch up this many times faster than real time. */
export const CATCH_UP = 3;
/** Future beats rewind this many times faster than they played. */
export const REWIND = 2.4;
/** `since` value used for beats that are filled in instantly. */
const FILLED_SINCE = 1e4;

interface InternalState extends SceneState {
  _fired: boolean[][];
}

export function createState(beats: BeatDef[], pointer: PointerState): SceneState {
  if (!beats.length) throw new Error('a scene needs at least one beat');
  const n = beats.length;
  const s: InternalState = {
    t: 0,
    dt: 0,
    beat: 0,
    n,
    p: new Array<number>(n).fill(0),
    durs: beats.map((b) => b.dur),
    since: new Array<number>(n).fill(0),
    enter: 1,
    exit: 0,
    dir: 1,
    quality: 1,
    reduced: false,
    pointer,
    _fired: beats.map((b) => new Array<boolean>(b.cues?.length ?? 0).fill(false)),
    k(beat, t0, t1, e) {
      const v = remap(s.p[beat]! * beats[beat]!.dur, t0, t1);
      return e ? e(v) : v;
    },
    seg(beat, a, b, e) {
      const v = remap(s.p[beat]!, a, b);
      return e ? e(v) : v;
    },
    at(beat) {
      return s.p[beat]! * beats[beat]!.dur;
    },
  };
  return s;
}

/**
 * Put the scene at `beat`. Beats before it are complete; the beat itself is
 * complete when `fillCurrent` (arriving backwards) or starts from 0.
 */
export function resetState(state: SceneState, beat: number, fillCurrent: boolean): void {
  const s = state as InternalState;
  s.t = 0;
  s.dt = 0;
  s.beat = clamp(Math.round(beat), 0, s.n - 1);
  s.enter = 1;
  s.exit = 0;
  s.dir = fillCurrent ? -1 : 1;
  for (let i = 0; i < s.n; i++) {
    const filled = i < s.beat || (fillCurrent && i === s.beat);
    s.p[i] = filled ? 1 : 0;
    s.since[i] = filled ? FILLED_SINCE : 0;
    s._fired[i]!.fill(filled);
  }
}

export type CueHandler = (beat: number, cue: Cue) => void;

export function stepBeats(state: SceneState, beats: BeatDef[], dt: number, onCue: CueHandler): void {
  const s = state as InternalState;
  s.t += dt;
  s.dt = dt;
  for (let i = 0; i < s.n; i++) {
    const b = beats[i]!;
    if (i <= s.beat) {
      s.since[i]! += dt;
      const delay = i === s.beat ? (b.delay ?? 0) : 0;
      if (s.since[i]! < delay) continue;
      const speed = i < s.beat ? CATCH_UP : 1;
      s.p[i] = b.dur > 0 ? Math.min(1, s.p[i]! + (dt / b.dur) * speed) : 1;
      // Cues fire only while their beat is current: catching up is a fast-forward.
      if (i === s.beat && b.cues) {
        const t = s.p[i]! * b.dur;
        b.cues.forEach((cue, j) => {
          if (!s._fired[i]![j] && t >= cue.at) {
            s._fired[i]![j] = true;
            onCue(i, cue);
          }
        });
      }
    } else {
      s.since[i] = 0;
      s.p[i] = b.dur > 0 ? Math.max(0, s.p[i]! - (dt / b.dur) * REWIND) : 0;
      if (s.p[i] === 0) s._fired[i]!.fill(false);
    }
  }
}
