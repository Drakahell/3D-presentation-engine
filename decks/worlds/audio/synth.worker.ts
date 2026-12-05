// The worlds synth worker: renders the deck's sounds off the main thread.
// main.ts imports this file with `?worker&inline` (one-file build).
import { serveSynth } from '@engine/audio/worker';
import { sounds } from './sounds';

serveSynth(sounds);
