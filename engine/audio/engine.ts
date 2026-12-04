// AudioEngine: Web Audio graph, sound buffers, voices, beds, the score,
// scene voices, transition sounds.
//
//   [groups] ─► sfx bus ──┐
//   [groups] ─► bed bus ──┼─► master (volume, mute) ─► limiter ─► speakers
//   [groups] ─► music bus ┘   (bed and music buses duck while the screen is blacked out)
//
// Every bus and group has a level the deck can change live (`level`). The
// score is a set of looping layers on one musical clock: a layer starts on
// the grid (next bar or beat) at the offset the clock says, so layers that
// come and go with scenes stay in time with each other.
//
// Buffers come from the synth (a worker, or the library on the main thread)
// and from decoded samples; they are all prepared before anything needs
// them: rendering starts while the deck warms up, in the order the show
// needs them. Nothing here allocates audio work per frame: the deck hands
// over bed levels and transition time, and nodes change only when values do.
//
// The AudioContext is created on the presenter's first key or click (a
// browser rule), so a deck opened without interaction stays silent and
// raises no autoplay warnings. Headless runs (webdriver) and `?audio=off`
// get a disabled engine: no context, no worker, nothing rendered.
import type { SceneState } from '../core/beats';
import { clamp, rng } from '../core/math';
import { cents, SR } from './dsp';
import type { Bus, SoundLib, SoundMeta } from './synth';
import { soundSeed } from './synth';
import { handle, type FromSynth, type ToSynth } from './worker';

export interface PlayOptions {
  /** Linear gain (default 1). */
  gain?: number;
  /** -1 left .. 1 right (default 0). */
  pan?: number;
  /** Playback rate (default 1; also shifts pitch). */
  rate?: number;
  /** Pitch offset in cents (default 0). */
  detune?: number;
  /** Seconds into the sound to start at (default 0). */
  offset?: number;
  /** A fixed take instead of the seeded pick. */
  variant?: number;
  /** While the score plays: start on its next beat or bar instead of now (a stinger in time). */
  sync?: 'beat' | 'bar';
}

/** Where a score layer may come in: on the next bar, the next beat, or right away. */
export type Quantize = 'bar' | 'beat' | 'now';

export interface ScoreLayer {
  /** A looping sound whose length is a whole number of bars. */
  use: string;
  /** Linear gain on top of the scene's level (default 1). */
  gain?: number;
  /** Where it may start (default 'bar'). Level changes of a running layer are not quantized. */
  enter?: Quantize;
  /** Seconds a level change takes, in and out (default: one bar). */
  fade?: number;
}

/**
 * The deck's music: looping layers on one clock. Scenes set each layer's level
 * (`SceneDef.audio.music`, numbers or functions of the scene state, so layers can
 * follow beats); transitions crossfade the levels. Layers enter on the grid.
 */
export interface ScoreDef {
  bpm: number;
  /** Beats per bar (default 4). */
  meter?: number;
  layers: Record<string, string | ScoreLayer>;
  /** Levels for scenes that set none (default: silence). */
  default?: MusicLevels;
}

/** Score layer levels of a scene: layer name → 0..1 (or more), or a function of the scene state. */
export type MusicLevels = Readonly<Record<string, number | ((s: SceneState) => number)>>;

/**
 * A scene voice: a looping sound whose level, pitch, pan and tone follow the
 * animation frame by frame (SceneAudio.voice). Missing values: gain 1, rate 1, pan 0, open filter.
 */
export interface VoiceParams {
  gain?: number;
  rate?: number;
  pan?: number;
  cutoff?: number;
}

/** The score's position: beats since its clock started. */
export interface MusicClock {
  bpm: number;
  meter: number;
  /** Beats since the clock started (fractional). */
  beats: number;
  /** 0-based bar, and beat inside it. */
  bar: number;
  beat: number;
  /** 0..1 inside the beat. */
  phase: number;
}

/** A sound by name, optionally with play options: `'ping'` or `{ use: 'ping', gain: 0.5 }`. */
export type SoundRef = string | ({ use: string } & PlayOptions);

/** A scene's bed: a looping sound mixed in while the scene is on screen. Values may follow the scene state. */
export type BedRef =
  | string
  | {
      use: string;
      /** Linear gain (default 1). */
      gain?: number | ((s: SceneState) => number);
      /** Low-pass cutoff in Hz (default 20000 = open). */
      cutoff?: number | ((s: SceneState) => number);
    };

/** How a transition sounds. The sound's `mark` lands at transition time progress `at`. */
export interface TransitionAudio {
  sound: SoundRef;
  /** Time progress q (0..1) where the sound's mark lands (default 0). */
  at?: number;
  /**
   * Fit the sound's `span` to the run's duration by playback rate (default true,
   * rate kept within [0.6, 1.6]; a pair sets other limits). Hurrying speeds it up too.
   */
  stretch?: boolean | readonly [number, number];
  /**
   * Going back: 'mirror' plays the sound reversed (default when the transition
   * mirrors), 'same' plays it forwards (default for reverse 'own'), a ref plays
   * another sound, false is silent.
   */
  reverse?: 'mirror' | 'same' | false | SoundRef;
}

export interface SampleDef {
  /** URL of an encoded file (Opus/MP3/WAV), usually an imported asset (inlined as a data URL). */
  src: string;
  loop?: boolean;
  bus?: Bus;
  group?: string;
  gain?: number;
  mark?: number;
  span?: number;
}

export interface AudioOptions {
  /**
   * Procedural sounds: a factory for the deck's synth worker (recommended: see
   * engine/audio/worker.ts), or the sound library itself, rendered on the main thread.
   */
  synth?: (() => Worker) | SoundLib;
  /** Encoded sounds (music, recordings), decoded while the deck loads. */
  samples?: Record<string, SampleDef>;
  /** Master volume 0..1 (default 0.8). */
  volume?: number;
  /** Bus levels (default 1 each). */
  buses?: Partial<Record<Bus, number>>;
  /** Group levels to start with (default 1; groups are named by sounds: `SoundDef.group`). */
  groups?: Record<string, number>;
  /** The music: layers on one clock, levels set by scenes. */
  score?: ScoreDef;
  /** Seed for every take and for the choice of takes (default 1). */
  seed?: number;
}

export interface MusicState {
  bpm: number;
  meter: number;
  /** The clock runs (some layer plays or is due). */
  running: boolean;
  clock: MusicClock | null;
  /** Per layer: level now (target), whether it has a voice, and the clock beat it started on. */
  layers: { name: string; use: string; level: number; playing: boolean; at: number | null }[];
}

export interface AudioState {
  /** false: no audio at all (option, `?audio=off`, headless run, no Web Audio). */
  enabled: boolean;
  /** The AudioContext exists and runs (after the first key or click). */
  running: boolean;
  muted: boolean;
  volume: number;
  /** Sounds (takes) with buffers / known in total. */
  ready: number;
  total: number;
  /** Everything sounding: one-shots + beds + the transition sound. */
  voices: number;
  oneShots: number;
  /** Beds with a voice now (fading ones included). */
  beds: string[];
  /** Scene voices with a voice now, as `scene/key`. */
  sceneVoices: string[];
  /** Live levels: master, the buses and every known group. */
  levels: Record<string, number>;
  /** The score, if the deck has one. */
  music: MusicState | null;
  /** One-shots started since the deck started (cues, `when`, `play`), and those of them on the score's grid (`sync`). */
  played: number;
  synced: number;
  /** The transition sound is playing. */
  transition: boolean;
  /** Per take: name, variant, ready, samples hash (same seed = same hash), render ms (synth) and main-thread ms (buffer upload). */
  sounds: { name: string; variant: number; ready: boolean; hash: number | null; ms: number; mainMs: number }[];
  errors: string[];
}

interface Take {
  buffer: AudioBuffer | null;
  reversed: AudioBuffer | null;
  hash: number | null;
  ms: number;
  mainMs: number;
}

interface Entry {
  meta: SoundMeta;
  takes: Take[];
  /** Last take played (no repeats). */
  last: number;
}

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  out: AudioNode;
  started: number;
}

/** A bed (keyed by its sound) or a scene voice (keyed `scene/key`): a looping sound in the mix. */
interface BedVoice {
  key: string;
  use: string;
  src: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  panner: StereoPannerNode;
  gain: GainNode;
  g: number;
  fc: number;
  rate: number;
  pan: number;
  /** ctx time the target gain became 0, or -1. */
  silentSince: number;
}

/** This frame's weighted sums for one bed or scene voice. */
interface BedMix {
  use: string;
  w: number;
  g: number;
  lc: number;
  rate: number;
  pan: number;
}

interface Layer {
  name: string;
  use: string;
  gain: number;
  enter: Quantize;
  fade: number;
}

interface LayerVoice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  /** Target level (before the sound's gain). */
  g: number;
  /** ctx time the layer starts sounding (on the grid). */
  startAt: number;
  silentSince: number;
}

interface TransitionVoice {
  entry: Entry;
  buffer: AudioBuffer;
  gain: number;
  rate: number;
  /** Transition seconds at which playback starts, and the buffer offset then. */
  startT: number;
  offset0: number;
  /** Seconds of the run (a voice due near its end may start after it finished). */
  dur: number;
  speed: number;
  src: AudioBufferSourceNode | null;
  node: GainNode | null;
}

const MAX_VOICES = 32;
const SMOOTH = 0.08; // seconds, time constant of level changes
const BED_STOP = 2.5; // seconds a silent bed keeps its voice
const OPEN = 20000;
const DEFAULT_STRETCH: readonly [number, number] = [0.6, 1.6];
/** Seconds ahead a grid start is scheduled (a frame's worth of slack for the audio thread). */
const LOOKAHEAD = 0.06;
const BUSES: readonly Bus[] = ['sfx', 'bed', 'music'];

type Port = { send(m: ToSynth): void; dispose(): void };

function workerPort(make: () => Worker, onReply: (m: FromSynth) => void, onFail: (msg: string) => void): Port {
  const w = make();
  w.onmessage = (e: MessageEvent<FromSynth>) => onReply(e.data);
  w.onerror = (e) => {
    e.preventDefault();
    onFail(`synth worker failed: ${e.message || 'error'}`);
  };
  return { send: (m) => w.postMessage(m), dispose: () => w.terminate() };
}

/** The library on the main thread: one request per task, so frames run in between. */
function localPort(lib: SoundLib, onReply: (m: FromSynth) => void): Port {
  let alive = true;
  return {
    send: (m) =>
      void setTimeout(() => {
        if (alive) onReply(handle(lib, m));
      }, 0),
    dispose: () => (alive = false),
  };
}

const refName = (ref: SoundRef): string => (typeof ref === 'string' ? ref : ref.use);
const refOpts = (ref: SoundRef): PlayOptions => (typeof ref === 'string' ? {} : ref);

export class AudioEngine {
  readonly enabled: boolean;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buses: Record<Bus, GainNode> | null = null;
  private duckNode: GainNode | null = null;
  private readonly entries = new Map<string, Entry>();
  private port: Port | null = null;
  private readonly queue: { name: string; variant: number }[] = [];
  private inFlight: { id: number; name: string; variant: number } | null = null;
  private nextId = 1;
  private readonly voices: Voice[] = [];
  private readonly beds = new Map<string, BedVoice>();
  private readonly mix = new Map<string, BedMix>();
  private duck = 0;
  /** Last duck level automated (compare with this, not the moving param value). */
  private duckSet = 1;
  /** A resume() (or the start of a new context) is under way: sounds may be scheduled already. */
  private resuming = false;
  private tv: TransitionVoice | null = null;
  private muted = false;
  private vol: number;
  private readonly busLevels: Record<Bus, number>;
  private readonly seed: number;
  private pick: () => number;
  private readonly errors: string[] = [];
  private readonly warned = new Set<string>();
  private priority: string[] = [];
  private suspendTimer = 0;
  private readonly offGesture: () => void = () => {};
  /** Group gain nodes, keyed `bus/group`. */
  private readonly groupNodes = new Map<string, GainNode>();
  private readonly groupLevels = new Map<string, number>();
  // score
  private readonly bpm: number = 0;
  private readonly meter: number = 4;
  private readonly layers: Layer[] = [];
  private readonly scoreDefault: MusicLevels | undefined;
  private readonly music = new Map<string, number>();
  private readonly layerVoices = new Map<string, LayerVoice>();
  /** ctx time of the clock's beat 0, or null (no layer plays). */
  private t0: number | null = null;
  private synced = 0;
  private played = 0;

  constructor(
    opts: AudioOptions | false | undefined,
    private readonly onChange: (s: AudioState) => void,
  ) {
    const q = new URLSearchParams(location.search).get('audio');
    const headless = navigator.webdriver && q !== 'on';
    const hasSounds = !!opts && (!!opts.synth || Object.keys(opts.samples ?? {}).length > 0);
    this.enabled = !!opts && hasSounds && q !== 'off' && !headless && typeof AudioContext !== 'undefined';
    this.vol = clamp(opts ? (opts.volume ?? 0.8) : 0);
    this.busLevels = { sfx: 1, bed: 1, music: 1, ...(opts ? opts.buses : undefined) };
    this.seed = (opts ? (opts.seed ?? 1) : 1) >>> 0;
    this.pick = rng(this.seed ^ 0x5bd1e995);
    for (const [g, v] of Object.entries(opts ? (opts.groups ?? {}) : {})) this.groupLevels.set(g, Math.max(0, v));
    const score = opts ? opts.score : undefined;
    if (score) {
      this.bpm = score.bpm > 0 ? score.bpm : 120;
      this.meter = Math.max(1, Math.round(score.meter ?? 4));
      const bar = (this.meter * 60) / this.bpm;
      for (const [name, l] of Object.entries(score.layers)) {
        const d = typeof l === 'string' ? { use: l } : l;
        this.layers.push({ name, use: d.use, gain: d.gain ?? 1, enter: d.enter ?? 'bar', fade: Math.max(0.02, d.fade ?? bar) });
        this.music.set(name, 0);
      }
      this.scoreDefault = score.default;
    }
    if (!this.enabled || !opts) return;

    // the first activation gesture creates (or resumes) the context; capture phase: before the deck reacts
    const gesture = () => this.unlock();
    const types = ['pointerdown', 'keydown', 'touchend'] as const;
    for (const t of types) window.addEventListener(t, gesture, { capture: true });
    this.offGesture = () => {
      for (const t of types) window.removeEventListener(t, gesture, { capture: true });
    };

    if (opts.synth) {
      const onReply = (m: FromSynth) => this.reply(m);
      try {
        this.port =
          typeof opts.synth === 'function'
            ? workerPort(opts.synth, onReply, (msg) => this.fail(msg))
            : localPort(opts.synth, onReply);
        this.port.send({ type: 'list' });
      } catch (err) {
        this.fail(`synth unavailable: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    for (const [name, s] of Object.entries(opts.samples ?? {})) void this.decode(name, s);
  }

  // ---------- loading ----------

  /** Render sounds in this order first (names; the rest follow in library order). */
  prefetch(names: string[]): void {
    this.priority = names;
    this.sortQueue();
  }

  private sortQueue(): void {
    const rank = (n: string) => {
      const i = this.priority.indexOf(n);
      return i < 0 ? this.priority.length : i;
    };
    this.queue.sort((a, b) => rank(a.name) - rank(b.name) || a.variant - b.variant);
  }

  private pump(): void {
    if (this.inFlight || !this.port) return;
    const next = this.queue.shift();
    if (!next) return;
    this.inFlight = { id: this.nextId++, ...next };
    this.port.send({ type: 'render', id: this.inFlight.id, name: next.name, variant: next.variant, seed: soundSeed(this.seed, next.name, next.variant) });
  }

  private reply(m: FromSynth): void {
    if (m.type === 'list') {
      for (const meta of m.sounds) {
        if (this.entries.has(meta.name)) {
          this.fail(`sound "${meta.name}" is defined twice (synth and samples); using the sample`);
          continue;
        }
        const takes = Array.from({ length: meta.variants }, (): Take => ({ buffer: null, reversed: null, hash: null, ms: 0, mainMs: 0 }));
        this.entries.set(meta.name, { meta, takes, last: -1 });
        for (let v = 0; v < meta.variants; v++) this.queue.push({ name: meta.name, variant: v });
      }
      this.sortQueue();
      this.pump();
      this.changed();
      return;
    }
    const job = this.inFlight;
    this.inFlight = null;
    if (job && job.id === m.id) {
      const take = this.entries.get(job.name)?.takes[job.variant];
      if (m.type === 'error') this.fail(`sound "${job.name}" failed: ${m.message}`);
      else if (take) {
        try {
          const t0 = performance.now();
          const chans = m.r ? 2 : 1;
          const buf = new AudioBuffer({ length: m.l.length, numberOfChannels: chans, sampleRate: SR });
          buf.copyToChannel(m.l as Float32Array<ArrayBuffer>, 0);
          if (m.r) buf.copyToChannel(m.r as Float32Array<ArrayBuffer>, 1);
          take.buffer = buf;
          take.hash = m.hash;
          take.ms = m.ms;
          take.mainMs = performance.now() - t0;
        } catch (err) {
          // one bad buffer must not stop the rest of the queue
          this.fail(`sound "${job.name}" could not be stored: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      this.changed();
    }
    this.pump();
  }

  private async decode(name: string, s: SampleDef): Promise<void> {
    const meta: SoundMeta = {
      name,
      dur: 0,
      loop: s.loop === true,
      bus: s.bus ?? (s.loop ? 'music' : 'sfx'),
      ...(s.group ? { group: s.group } : {}),
      gain: s.gain ?? 1,
      mark: s.mark ?? 0,
      span: s.span ?? 0,
      variants: 1,
    };
    const take: Take = { buffer: null, reversed: null, hash: null, ms: 0, mainMs: 0 };
    this.entries.set(name, { meta, takes: [take], last: -1 });
    try {
      const t0 = performance.now();
      const data = await (await fetch(s.src)).arrayBuffer();
      // an offline context decodes without a user gesture, resampled to the engine rate
      const buf = await new OfflineAudioContext(2, 1, SR).decodeAudioData(data);
      take.buffer = buf;
      take.ms = performance.now() - t0;
      meta.dur = buf.duration;
      if (!s.span) meta.span = buf.duration;
    } catch (err) {
      this.fail(`sample "${name}" could not be decoded: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.changed();
  }

  private fail(msg: string): void {
    this.errors.push(msg);
    console.warn(`[audio] ${msg}`);
    if (msg.startsWith('synth')) {
      this.port?.dispose();
      this.port = null;
      this.queue.length = 0;
      this.inFlight = null;
    }
    this.changed();
  }

  private warnOnce(key: string, msg: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    console.warn(`[audio] ${msg}`);
  }

  // ---------- context ----------

  private unlock(): void {
    if (!this.enabled) return;
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext({ latencyHint: 'interactive' });
      } catch (err) {
        this.fail(`AudioContext failed: ${err instanceof Error ? err.message : String(err)}`);
        this.offGesture();
        return;
      }
      const ctx = this.ctx;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -4;
      limiter.knee.value = 2;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.2;
      limiter.connect(ctx.destination);
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.vol;
      this.master.connect(limiter);
      this.duckNode = ctx.createGain();
      this.duckNode.connect(this.master);
      const bus = (b: Bus, to: AudioNode) => {
        const g = ctx.createGain();
        g.gain.value = this.busLevels[b];
        g.connect(to);
        return g;
      };
      this.buses = { sfx: bus('sfx', this.master), bed: bus('bed', this.duckNode), music: bus('music', this.duckNode) };
      this.groupNodes.clear();
      ctx.onstatechange = () => this.changed();
      this.applyBeds();
      if (this.muted) {
        // muted before the first gesture: keep the audio thread stopped
        void ctx.suspend();
        this.changed();
        return;
      }
      // a context made inside the gesture reports 'suspended' until a queued task starts it:
      // sounds of this very gesture are scheduled meanwhile and start with it
      this.resume();
      this.changed();
      return;
    }
    // 'suspended' (autoplay, our mute) or Safari's 'interrupted' (a call, another app took audio)
    const st = this.ctx.state as string;
    if (st !== 'running' && st !== 'closed' && !this.muted && !this.resuming) {
      this.resume();
      this.changed();
    }
  }

  private resume(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.resuming = true;
    ctx
      .resume()
      .catch(() => {})
      .finally(() => {
        if (this.ctx !== ctx) return;
        this.resuming = false;
        this.changed();
      });
  }

  /** The context when sounds may be scheduled: running, or starting from a gesture; never while muted. */
  private get live(): AudioContext | null {
    const c = this.ctx;
    if (!c || this.muted) return null;
    return c.state === 'running' || (this.resuming && c.state !== 'closed') ? c : null;
  }

  setMuted(on: boolean): void {
    if (!this.enabled || on === this.muted) return;
    this.muted = on;
    const ctx = this.ctx;
    clearTimeout(this.suspendTimer);
    if (ctx && this.master) {
      this.master.gain.setTargetAtTime(on ? 0 : this.vol, ctx.currentTime, 0.05);
      // fully off when muted: the audio thread stops too
      if (on) this.suspendTimer = window.setTimeout(() => void ctx.suspend(), 400);
      else this.resume();
    }
    this.changed();
  }

  isMuted(): boolean {
    return this.muted;
  }

  setVolume(v: number): void {
    this.vol = clamp(v);
    if (this.ctx && this.master && !this.muted) this.master.gain.setTargetAtTime(this.vol, this.ctx.currentTime, 0.05);
    this.changed();
  }

  volume(): number {
    return this.vol;
  }

  // ---------- levels: buses and groups ----------

  /** Groups named by the options and by the sounds. */
  private groups(): string[] {
    const s = new Set(this.groupLevels.keys());
    for (const e of this.entries.values()) if (e.meta.group) s.add(e.meta.group);
    return [...s];
  }

  /**
   * Read, or set and read, a live level: 'master', a bus ('sfx', 'bed', 'music')
   * or a group (`SoundDef.group`). Levels are linear, 0 and up; changes glide (50 ms).
   */
  level(name: string, v?: number): number {
    if (name === 'master') {
      if (v !== undefined) this.setVolume(v);
      return this.vol;
    }
    const isBus = (BUSES as readonly string[]).includes(name);
    if (v !== undefined && Number.isFinite(v)) {
      const x = Math.max(0, v);
      const ctx = this.ctx;
      if (isBus) {
        this.busLevels[name as Bus] = x;
        if (ctx && this.buses) this.buses[name as Bus].gain.setTargetAtTime(x, ctx.currentTime, 0.05);
      } else {
        this.groupLevels.set(name, x);
        if (ctx) for (const [k, node] of this.groupNodes) if (k.slice(k.indexOf('/') + 1) === name) node.gain.setTargetAtTime(x, ctx.currentTime, 0.05);
      }
      this.changed();
    }
    return isBus ? this.busLevels[name as Bus] : (this.groupLevels.get(name) ?? 1);
  }

  /** Where a sound plays into: its group's node in its bus (made on first use), or the bus. */
  private dest(m: SoundMeta, bus: Bus = m.bus): AudioNode {
    const ctx = this.ctx!;
    const b = this.buses![bus];
    if (!m.group) return b;
    const key = `${bus}/${m.group}`;
    let g = this.groupNodes.get(key);
    if (!g) {
      g = ctx.createGain();
      g.gain.value = this.groupLevels.get(m.group) ?? 1;
      g.connect(b);
      this.groupNodes.set(key, g);
    }
    return g;
  }

  // ---------- one-shots ----------

  /** A ready take of `name` (seeded pick without immediate repeats), or null. */
  private take(e: Entry, variant?: number): AudioBuffer | null {
    if (variant !== undefined) return e.takes[clamp(Math.floor(variant), 0, e.takes.length - 1)]?.buffer ?? null;
    const ready = e.takes.map((t, i) => (t.buffer ? i : -1)).filter((i) => i >= 0);
    if (!ready.length) return null;
    const pool = ready.length > 1 ? ready.filter((i) => i !== e.last) : ready;
    const i = pool[Math.floor(this.pick() * pool.length)]!;
    e.last = i;
    return e.takes[i]!.buffer;
  }

  private entry(name: string): Entry | null {
    const e = this.entries.get(name);
    if (!e && (this.entries.size > 0 || !this.port)) this.warnOnce(`unknown:${name}`, `unknown sound "${name}"`);
    return e ?? null;
  }

  /** Play a sound now. Silently skipped before the first gesture, while muted, or if its buffer is not ready yet. */
  play(ref: SoundRef, extra?: PlayOptions): void {
    const ctx = this.live;
    if (!ctx || !this.buses) return;
    const e = this.entry(refName(ref));
    if (!e) return;
    const o = { ...refOpts(ref), ...extra };
    const buffer = this.take(e, o.variant);
    if (!buffer) {
      this.warnOnce(`notready:${e.meta.name}`, `sound "${e.meta.name}" played before it was ready (skipped)`);
      return;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = (o.rate ?? 1) * cents(o.detune ?? 0);
    const gain = ctx.createGain();
    gain.gain.value = (o.gain ?? 1) * e.meta.gain;
    src.connect(gain);
    let out: AudioNode = gain;
    if (o.pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(o.pan, -1, 1);
      gain.connect(p);
      out = p;
    }
    out.connect(this.dest(e.meta));
    let when = ctx.currentTime;
    if (o.sync && this.t0 !== null) {
      when = this.grid(ctx.currentTime + 0.02, o.sync);
      this.synced++;
    }
    const v: Voice = { src, gain, out, started: when };
    src.onended = () => this.drop(v);
    src.start(when, Math.max(0, o.offset ?? 0));
    this.played++;
    this.voices.push(v);
    while (this.voices.length > MAX_VOICES) this.release(this.voices[0]!, 0.03);
  }

  private release(v: Voice, fade: number): void {
    const ctx = this.ctx!;
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
    v.gain.gain.setTargetAtTime(0, ctx.currentTime, fade / 3);
    try {
      v.src.stop(ctx.currentTime + fade);
    } catch {
      /* already stopped */
    }
  }

  private drop(v: Voice): void {
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
    v.src.disconnect();
    v.gain.disconnect();
    if (v.out !== v.gain) v.out.disconnect();
  }

  // ---------- beds, scene voices, score ----------

  /** Start collecting this frame's levels: beds, scene voices, score layers. */
  bedsBegin(): void {
    for (const m of this.mix.values()) {
      m.w = 0;
      m.g = 0;
      m.lc = 0;
      m.rate = 0;
      m.pan = 0;
    }
    for (const k of this.music.keys()) this.music.set(k, 0);
  }

  private addMix(key: string, use: string, w: number, g: number, fc: number, rate: number, pan: number): void {
    if (!Number.isFinite(g)) g = 0;
    if (!Number.isFinite(fc)) fc = OPEN;
    if (!Number.isFinite(rate) || rate <= 0) rate = 1;
    if (!Number.isFinite(pan)) pan = 0;
    let m = this.mix.get(key);
    if (!m) this.mix.set(key, (m = { use, w: 0, g: 0, lc: 0, rate: 0, pan: 0 }));
    m.use = use;
    m.w += w;
    m.g += w * Math.max(0, g);
    m.lc += w * Math.log(clamp(fc, 20, OPEN));
    m.rate += w * rate;
    m.pan += w * clamp(pan, -1, 1);
  }

  /** Add a scene's beds with weight w (its share of the screen). */
  bedsAdd(beds: readonly BedRef[] | undefined, s: SceneState, w: number, scene: string): void {
    if (!beds || w <= 0 || !this.enabled) return;
    for (const b of beds) {
      const name = typeof b === 'string' ? b : b.use;
      let g = 1;
      let fc = OPEN;
      if (typeof b === 'object') {
        try {
          g = typeof b.gain === 'function' ? b.gain(s) : (b.gain ?? 1);
          fc = typeof b.cutoff === 'function' ? b.cutoff(s) : (b.cutoff ?? OPEN);
        } catch (err) {
          this.warnOnce(`bed:${scene}:${name}`, `bed "${name}" of scene "${scene}" failed: ${String(err)}`);
        }
      }
      this.addMix(name, name, w, g, fc, 1, 0);
    }
  }

  /** Add a scene's voices (what its update asked for this frame) with weight w. */
  voicesAdd(voices: ReadonlyMap<string, { use: string } & VoiceParams>, w: number, scene: string): void {
    if (w <= 0 || !this.enabled) return;
    for (const [key, v] of voices) this.addMix(`${scene}/${key}`, v.use, w, v.gain ?? 1, v.cutoff ?? OPEN, v.rate ?? 1, v.pan ?? 0);
  }

  /** Add a scene's score levels with weight w (none: the score's default levels). */
  musicAdd(levels: MusicLevels | undefined, s: SceneState, w: number, scene: string): void {
    if (!this.layers.length || w <= 0 || !this.enabled) return;
    const lv = levels ?? this.scoreDefault;
    if (!lv) return;
    for (const [name, x] of Object.entries(lv)) {
      if (!this.music.has(name)) {
        this.warnOnce(`layer:${name}`, `scene "${scene}" sets unknown score layer "${name}"`);
        continue;
      }
      let g = 0;
      try {
        g = typeof x === 'function' ? x(s) : x;
      } catch (err) {
        this.warnOnce(`layer:${scene}:${name}`, `score layer "${name}" of scene "${scene}" failed: ${String(err)}`);
      }
      if (Number.isFinite(g)) this.music.set(name, this.music.get(name)! + w * Math.max(0, g));
    }
  }

  /** Apply the collected levels; `duck` 0..1 lowers beds and music (blacked-out screen). */
  bedsApply(duck: number): void {
    this.duck = duck;
    this.applyBeds();
  }

  private applyBeds(): void {
    const ctx = this.ctx;
    if (!ctx || !this.buses || !this.duckNode) return;
    const now = ctx.currentTime;
    const d = 1 - clamp(this.duck);
    if (Math.abs(this.duckSet - d) > 1e-3) {
      this.duckNode.gain.setTargetAtTime(d, now, SMOOTH * 2);
      this.duckSet = d;
    }
    for (const [key, m] of this.mix) {
      const w = clamp(m.w);
      // equal-power across different beds; one bed shared by both scenes keeps its level (w = 1)
      const target = w > 0 ? Math.sin((w * Math.PI) / 2) * (m.g / m.w) : 0;
      const fc = w > 0 ? Math.exp(m.lc / m.w) : OPEN;
      const rate = w > 0 ? m.rate / m.w : 1;
      const pan = w > 0 ? m.pan / m.w : 0;
      let v = this.beds.get(key);
      // a voice key that switched sounds: the old one goes, the new one starts
      if (v && v.use !== m.use) {
        this.stopBed(v);
        v = undefined;
      }
      if (!v && target > 1e-4) v = this.startBed(key, m.use) ?? undefined;
      if (!v) continue;
      const e = this.entries.get(v.use)!;
      const g = target * e.meta.gain;
      if (Math.abs(g - v.g) > 1e-3) {
        v.gain.gain.setTargetAtTime(g, now, SMOOTH);
        v.g = g;
      }
      if (Math.abs(Math.log(fc / v.fc)) > 0.01) {
        v.filter.frequency.setTargetAtTime(fc, now, SMOOTH);
        v.fc = fc;
      }
      if (Math.abs(rate - v.rate) > 1e-3) {
        v.src.playbackRate.setTargetAtTime(rate, now, SMOOTH / 2);
        v.rate = rate;
      }
      if (Math.abs(pan - v.pan) > 1e-3) {
        v.panner.pan.setTargetAtTime(pan, now, SMOOTH);
        v.pan = pan;
      }
      if (g > 1e-4) v.silentSince = -1;
      else if (v.silentSince < 0) v.silentSince = now;
      else if (now - v.silentSince > BED_STOP) this.stopBed(v);
    }
    for (const v of this.beds.values()) if (!this.mix.has(v.key)) this.stopBed(v);
    // scene voices nobody asks for any more: forget their mix entries (beds keep theirs: few, fixed)
    for (const [key, m] of this.mix) if (m.w <= 0 && key.includes('/') && !this.beds.has(key)) this.mix.delete(key);
    this.applyMusic(now);
  }

  private startBed(key: string, use: string): BedVoice | null {
    const ctx = this.ctx!;
    const e = this.entries.get(use);
    if (!e) {
      this.entry(use);
      return null;
    }
    const buffer = this.take(e, 0);
    if (!buffer) return null; // rendering; the bed fades in once it is ready
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = OPEN;
    filter.Q.value = 0.5;
    const panner = ctx.createStereoPanner();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(panner).connect(gain).connect(this.dest(e.meta));
    src.start();
    const v: BedVoice = { key, use, src, filter, panner, gain, g: 0, fc: OPEN, rate: 1, pan: 0, silentSince: -1 };
    this.beds.set(key, v);
    return v;
  }

  private stopBed(v: BedVoice): void {
    this.beds.delete(v.key);
    try {
      v.src.stop();
    } catch {
      /* not started */
    }
    v.src.disconnect();
    v.filter.disconnect();
    v.panner.disconnect();
    v.gain.disconnect();
  }

  // ---------- the score ----------

  private get beatSec(): number {
    return 60 / this.bpm;
  }

  /** The first grid point (bar or beat of the clock) at or after ctx time t. */
  private grid(t: number, unit: Quantize): number {
    if (unit === 'now' || this.t0 === null) return t;
    const u = unit === 'bar' ? this.beatSec * this.meter : this.beatSec;
    return this.t0 + Math.ceil((t - this.t0) / u - 1e-6) * u;
  }

  private applyMusic(now: number): void {
    if (!this.layers.length) return;
    for (const L of this.layers) {
      const level = (this.music.get(L.name) ?? 0) * L.gain;
      let v = this.layerVoices.get(L.name);
      if (!v && level > 1e-4) v = this.startLayer(L, now) ?? undefined;
      if (!v) continue;
      if (Math.abs(level - v.g) > 1e-3) {
        // a layer still waiting for its grid point fades in from there
        const at = Math.max(now, v.startAt);
        const p = v.gain.gain;
        p.cancelScheduledValues(at);
        p.setTargetAtTime(level * this.entries.get(L.use)!.meta.gain, at, L.fade / 3);
        v.g = level;
      }
      if (level > 1e-4) v.silentSince = -1;
      else if (v.silentSince < 0) v.silentSince = Math.max(now, v.startAt);
      else if (now - v.silentSince > L.fade * 2 + 0.5) this.stopLayer(L.name, v);
    }
    // nothing left on the clock: the next layer starts a new one, on its own downbeat
    if (this.layerVoices.size === 0) this.t0 = null;
  }

  private startLayer(L: Layer, now: number): LayerVoice | null {
    const ctx = this.ctx!;
    const e = this.entries.get(L.use);
    if (!e) {
      this.entry(L.use);
      return null;
    }
    const buffer = this.take(e, 0);
    if (!buffer) return null; // rendering: the layer comes in on a later grid point
    const bar = this.beatSec * this.meter;
    const bars = buffer.duration / bar;
    if (Math.abs(bars - Math.round(bars)) * bar > 0.002 || bars < 0.999)
      this.warnOnce(`layerlen:${L.use}`, `score layer "${L.name}": "${L.use}" lasts ${buffer.duration.toFixed(3)} s, not a whole number of bars (${bar.toFixed(3)} s): it drifts off the grid`);
    if (this.t0 === null) this.t0 = now + LOOKAHEAD;
    const startAt = this.grid(now + LOOKAHEAD, L.enter);
    const offset = (((startAt - this.t0) % buffer.duration) + buffer.duration) % buffer.duration;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(this.dest(e.meta, 'music'));
    src.start(startAt, offset);
    const v: LayerVoice = { src, gain, g: 0, startAt, silentSince: -1 };
    this.layerVoices.set(L.name, v);
    return v;
  }

  private stopLayer(name: string, v: LayerVoice): void {
    this.layerVoices.delete(name);
    try {
      v.src.stop();
    } catch {
      /* not started */
    }
    v.src.disconnect();
    v.gain.disconnect();
  }

  /** Where the score is now (null: no layer plays, or no score). */
  clock(): MusicClock | null {
    const ctx = this.ctx;
    if (!ctx || this.t0 === null) return null;
    const beats = Math.max(0, (ctx.currentTime - this.t0) / this.beatSec);
    const whole = Math.floor(beats);
    return { bpm: this.bpm, meter: this.meter, beats, bar: Math.floor(whole / this.meter), beat: whole % this.meter, phase: beats - whole };
  }

  // ---------- transition sounds ----------

  /**
   * A transition run starts: `mode` is how its picture plays ('mirror' = the
   * forward animation backwards). Replaces a sound still pending from an earlier run.
   */
  transitionStart(a: TransitionAudio | SoundRef | undefined, dur: number, reverse: boolean, mode: 'mirror' | 'own'): void {
    this.transitionEnd(true);
    if (!a || !this.live || dur <= 0) return;
    const spec: TransitionAudio = typeof a === 'object' && 'sound' in a ? a : { sound: a };
    let ref: SoundRef | false = spec.sound;
    let mirrored = false;
    if (reverse) {
      const rv = spec.reverse ?? (mode === 'mirror' ? 'mirror' : 'same');
      if (rv === false) return;
      if (rv === 'mirror') mirrored = true;
      else if (rv !== 'same') ref = rv;
    }
    const e = this.entry(refName(ref));
    if (!e) return;
    const o = refOpts(ref);
    const fwd = this.take(e, o.variant);
    if (!fwd) {
      this.warnOnce(`notready:${e.meta.name}`, `sound "${e.meta.name}" played before it was ready (skipped)`);
      return;
    }
    const buffer = mirrored ? this.reversed(e, fwd) : fwd;
    const stretch = spec.stretch ?? true;
    const [lo, hi] = stretch === true ? DEFAULT_STRETCH : stretch === false ? [1, 1] : stretch;
    const rate = clamp((e.meta.span || buffer.duration) / dur, lo, hi) * (o.rate ?? 1) * cents(o.detune ?? 0);
    // where the mark sits in the buffer, and when (transition seconds) it should be heard
    const mark = mirrored ? buffer.duration - e.meta.mark : e.meta.mark;
    const at = clamp(spec.at ?? 0);
    const land = (mirrored ? 1 - at : at) * dur;
    let startT = land - mark / rate;
    let offset0 = 0;
    if (startT < 0) {
      offset0 = -startT * rate;
      startT = 0;
    }
    this.tv = { entry: e, buffer, gain: (o.gain ?? 1) * e.meta.gain, rate, startT, offset0, dur, speed: 1, src: null, node: null };
  }

  /** Each frame of a run: its time (seconds), speed (hurry) and whether a dev tool holds it. */
  transitionSync(t: number, speed: number, frozen: boolean): void {
    const v = this.tv;
    const ctx = this.live;
    if (!v || !ctx || !this.buses) return;
    if (frozen) {
      // held by a scrubber: no sound; it may resume from the right place
      if (v.src) this.stopTransitionVoice(v, 0.05);
      return;
    }
    if (!v.src) {
      if (t >= v.startT) this.startTransitionVoice(v, ctx, t, speed, 0);
    } else if (speed !== v.speed) {
      v.src.playbackRate.setTargetAtTime(v.rate * speed, ctx.currentTime, 0.03);
      v.speed = speed;
    }
  }

  /** Start `v` as if the run were at time t (offset into the buffer), `wait` real seconds from now. */
  private startTransitionVoice(v: TransitionVoice, ctx: AudioContext, t: number, speed: number, wait: number): void {
    const offset = v.offset0 + Math.max(0, t - v.startT) * v.rate;
    if (offset >= v.buffer.duration || !this.buses) return;
    const src = ctx.createBufferSource();
    src.buffer = v.buffer;
    src.playbackRate.value = v.rate * speed;
    const node = ctx.createGain();
    node.gain.value = v.gain;
    src.connect(node).connect(this.dest(v.entry.meta));
    src.onended = () => {
      src.disconnect();
      node.disconnect();
      if (this.tv === v && v.src === src) this.tv = null;
    };
    src.start(ctx.currentTime + wait, offset);
    v.src = src;
    v.node = node;
    v.speed = speed;
  }


  /**
   * The run is over at time t (seconds) and speed. `cut`: it was cut short (jump, seek):
   * fade the sound out. Else it rings out — and a sound due at or just after the
   * end (a late `at`, a hurry that jumped past its start) starts now instead of being lost.
   */
  transitionEnd(cut: boolean, t = 0, speed = 1): void {
    const v = this.tv;
    if (!v) return;
    if (v.src) {
      if (cut) this.stopTransitionVoice(v, 0.08);
      else this.tv = null; // onended cleans up
      return;
    }
    this.tv = null;
    const ctx = this.live;
    if (cut || !ctx) return;
    const end = Math.max(t, v.dur);
    // due within a short grace after the end: honour it (the picture has just settled)
    if (v.startT <= end + 0.25) this.startTransitionVoice(v, ctx, end, speed, Math.max(0, v.startT - end) / speed);
    // the voice now rings on its own; it is no longer the run's voice
    if (v.src) {
      v.src = null;
      v.node = null;
    }
  }

  private stopTransitionVoice(v: TransitionVoice, fade: number): void {
    const ctx = this.ctx!;
    const src = v.src!;
    v.node!.gain.setTargetAtTime(0, ctx.currentTime, fade / 3);
    try {
      src.stop(ctx.currentTime + fade);
    } catch {
      /* already stopped */
    }
    v.src = null;
    v.node = null;
  }

  private reversed(e: Entry, fwd: AudioBuffer): AudioBuffer {
    const take = e.takes.find((t) => t.buffer === fwd)!;
    if (take.reversed) return take.reversed;
    const rev = new AudioBuffer({ length: fwd.length, numberOfChannels: fwd.numberOfChannels, sampleRate: fwd.sampleRate });
    for (let c = 0; c < fwd.numberOfChannels; c++) {
      const d = fwd.getChannelData(c).slice().reverse();
      rev.copyToChannel(d, c);
    }
    return (take.reversed = rev);
  }

  // ---------- state ----------

  state(): AudioState {
    const sounds: AudioState['sounds'] = [];
    for (const e of this.entries.values()) {
      e.takes.forEach((t, variant) =>
        sounds.push({ name: e.meta.name, variant, ready: !!t.buffer, hash: t.hash, ms: Math.round(t.ms * 10) / 10, mainMs: Math.round(t.mainMs * 100) / 100 }),
      );
    }
    return {
      enabled: this.enabled,
      running: this.ctx?.state === 'running',
      muted: this.muted,
      volume: this.vol,
      ready: sounds.filter((s) => s.ready).length,
      total: sounds.length,
      voices: this.voices.length + this.beds.size + this.layerVoices.size + (this.tv?.src ? 1 : 0),
      oneShots: this.voices.length,
      beds: [...this.beds.keys()].filter((k) => !k.includes('/')),
      sceneVoices: [...this.beds.keys()].filter((k) => k.includes('/')),
      levels: Object.fromEntries([['master', this.vol], ...BUSES.map((b) => [b, this.busLevels[b]] as const), ...this.groups().map((g) => [g, this.groupLevels.get(g) ?? 1] as const)]),
      music: this.layers.length
        ? {
            bpm: this.bpm,
            meter: this.meter,
            running: this.t0 !== null,
            clock: this.clock(),
            layers: this.layers.map((L) => {
              const v = this.layerVoices.get(L.name);
              return {
                name: L.name,
                use: L.use,
                level: Math.round((v?.g ?? 0) * 1000) / 1000,
                playing: !!v,
                at: v && this.t0 !== null ? Math.round(((v.startAt - this.t0) / this.beatSec) * 1000) / 1000 : null,
              };
            }),
          }
        : null,
      played: this.played,
      synced: this.synced,
      transition: !!this.tv?.src,
      sounds,
      errors: [...this.errors],
    };
  }

  private changed(): void {
    this.onChange(this.state());
  }

  dispose(): void {
    this.offGesture();
    clearTimeout(this.suspendTimer);
    this.port?.dispose();
    this.port = null;
    void this.ctx?.close();
    this.ctx = null;
    this.entries.clear();
  }
}

