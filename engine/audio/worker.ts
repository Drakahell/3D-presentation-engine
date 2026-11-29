// The synth side of the audio engine. A deck's worker entry is two lines:
//
//   import { serveSynth } from '@engine/audio/worker';
//   import { sounds } from './sounds';
//   serveSynth(sounds);
//
// and the deck passes `audio: { synth: () => new SynthWorker() }` where
// SynthWorker is that file imported with `?worker&inline` (one-file builds).
//
// The same protocol runs on the main thread when a deck passes the library
// itself (`localPort`): fine for a handful of short sounds, but long beds
// would then block frames while they render.
import { renderSound, soundMeta, type SoundLib, type SoundMeta } from './synth';

export type ToSynth = { type: 'list' } | { type: 'render'; id: number; name: string; variant: number; seed: number };

export type FromSynth =
  | { type: 'list'; sounds: SoundMeta[] }
  | { type: 'done'; id: number; l: Float32Array; r: Float32Array | null; hash: number; ms: number }
  | { type: 'error'; id: number; message: string };

/** Answer one request (shared by the worker and the main-thread port). */
export function handle(lib: SoundLib, m: ToSynth): FromSynth {
  if (m.type === 'list') return { type: 'list', sounds: Object.entries(lib).map(([name, d]) => soundMeta(name, d)) };
  try {
    const out = renderSound(lib, m.name, m.variant, m.seed);
    return { type: 'done', id: m.id, ...out };
  } catch (err) {
    return { type: 'error', id: m.id, message: err instanceof Error ? err.message : String(err) };
  }
}

interface WorkerScope {
  onmessage: ((e: MessageEvent<ToSynth>) => void) | null;
  postMessage(message: FromSynth, transfer: Transferable[]): void;
}

/** Run inside a worker: serve `lib` to the deck. */
export function serveSynth(lib: SoundLib): void {
  const scope = self as unknown as WorkerScope;
  scope.onmessage = (e) => {
    const reply = handle(lib, e.data);
    const transfer: Transferable[] = [];
    if (reply.type === 'done') {
      transfer.push(reply.l.buffer as ArrayBuffer);
      if (reply.r) transfer.push(reply.r.buffer as ArrayBuffer);
    }
    scope.postMessage(reply, transfer);
  };
}
