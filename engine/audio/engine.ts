// AudioEngine: Web Audio graph, sound buffers, voices, beds, transition sounds.
//
//   sfx bus ──┐
//   bed bus ──┼─► master (volume, mute) ─► limiter ─► speakers
//   music bus ┘   (bed and music buses duck while the screen is blacked out)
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
  /** Seed for every take and for the choice of takes (default 1). */
  seed?: number;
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

interface BedVoice {
  name: string;
  src: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  g: number;
  fc: number;
  /** ctx time the target gain became 0, or -1. */
  silentSince: number;
}

interface BedMix {
  w: number;
  g: number;
  lc: number;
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
    out.connect(this.buses[e.meta.bus]);
    const v: Voice = { src, gain, out, started: ctx.currentTime };
    src.onended = () => this.drop(v);
    src.start(ctx.currentTime, Math.max(0, o.offset ?? 0));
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

  // ---------- beds ----------

  /** Start collecting this frame's bed levels. */
  bedsBegin(): void {
    for (const m of this.mix.values()) {
      m.w = 0;
      m.g = 0;
      m.lc = 0;
    }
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
      if (!Number.isFinite(g)) g = 0;
      if (!Number.isFinite(fc)) fc = OPEN;
      let m = this.mix.get(name);
      if (!m) this.mix.set(name, (m = { w: 0, g: 0, lc: 0 }));
      m.w += w;
      m.g += w * Math.max(0, g);
      m.lc += w * Math.log(clamp(fc, 20, OPEN));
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
    for (const [name, m] of this.mix) {
      const w = clamp(m.w);
      // equal-power across different beds; one bed shared by both scenes keeps its level (w = 1)
      const target = w > 0 ? Math.sin((w * Math.PI) / 2) * (m.g / m.w) : 0;
      const fc = w > 0 ? Math.exp(m.lc / m.w) : OPEN;
      let v = this.beds.get(name);
      if (!v && target > 1e-4) v = this.startBed(name) ?? undefined;
      if (!v) continue;
      const e = this.entries.get(name)!;
      const g = target * e.meta.gain;
      if (Math.abs(g - v.g) > 1e-3) {
        v.gain.gain.setTargetAtTime(g, now, SMOOTH);
        v.g = g;
      }
      if (Math.abs(Math.log(fc / v.fc)) > 0.01) {
        v.filter.frequency.setTargetAtTime(fc, now, SMOOTH);
        v.fc = fc;
      }
      if (g > 1e-4) v.silentSince = -1;
      else if (v.silentSince < 0) v.silentSince = now;
      else if (now - v.silentSince > BED_STOP) this.stopBed(v);
    }
    for (const v of this.beds.values()) if (!this.mix.has(v.name)) this.stopBed(v);
  }

  private startBed(name: string): BedVoice | null {
    const ctx = this.ctx!;
    const e = this.entries.get(name);
    if (!e) {
      this.entry(name);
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
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.buses![e.meta.bus]);
    src.start();
    const v: BedVoice = { name, src, filter, gain, g: 0, fc: OPEN, silentSince: -1 };
    this.beds.set(name, v);
    return v;
  }

  private stopBed(v: BedVoice): void {
    this.beds.delete(v.name);
    try {
      v.src.stop();
    } catch {
      /* not started */
    }
    v.src.disconnect();
    v.filter.disconnect();
    v.gain.disconnect();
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
    src.connect(node).connect(this.buses[v.entry.meta.bus]);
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
      voices: this.voices.length + this.beds.size + (this.tv?.src ? 1 : 0),
      oneShots: this.voices.length,
      beds: [...this.beds.keys()],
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

