// The deck: owns scenes, transitions, navigation, the frame graph, warm-up,
// dynamic resolution and recovery from a lost WebGL context.
//
//   no transition:  scene.render(A)                                   -> present(A)
//   transition:     early.render(A), late.render(B), T.render(A,B,p)   -> present(OUT)
//
// "early"/"late" are deck order, so a transition played backwards sees the
// same A and B with p running 1 -> 0.
import { AudioEngine, type AudioOptions, type AudioState, type MusicClock, type PlayOptions, type SoundRef, type TransitionAudio } from '../audio/engine';
import { formatAddress, parseAddress } from '../dev/address';
import { builtinTransitions } from '../fx/builtin';
import { createFx } from '../fx/fx';
import { TransitionHost } from '../fx/host';
import { TransitionRegistry, type TransitionDef, type TransitionRef } from '../fx/transition';
import { createContext, createGfx, type Gfx, type GfxStats, type RenderTarget } from '../gfx/gfx';
import { instrumentGl } from '../gfx/glstats';
import { worldsOf } from '../gfx/owned';
import type { World } from '../gfx/world';
import type { ProfileReport } from '../gfx/profiler';
import { createPost, type PostOptions } from '../gfx/post';
import { GpuTimer, PROFILES, profileOf, Quality, type Knob, type ProfileName, type QualityInfo, type QualityOptions } from '../gfx/quality';
import { createView, type View } from '../gfx/view';
import type { FontOptions } from '../text/fonts';
import { createText, type Text } from '../text/text';
import { defaultLoader, type Loader } from '../ui/loader';
import { keepAwake, toggleFullscreen } from '../ui/screens';
import { ShowUi, type UiOptions } from '../ui/show';
import { embeddedStills, showStills, type StillsViewer } from '../ui/stills';
import { thumbKey, Thumbs } from '../ui/thumbs';
import type { PointerState } from './beats';
import { Emitter } from './events';
import { attachInput } from './input';
import { startLoop } from './loop';
import { clamp } from './math';
import { SceneHost, type SceneDef } from './scene';

export interface DeckOptions {
  canvas: HTMLCanvasElement;
  scenes: SceneDef[];
  /** Deck-specific transitions (engine ships `cut` and `fade`). */
  transitions?: TransitionDef[];
  /** Used when a scene does not name its enter transition (default 'fade'). */
  defaultTransition?: string;
  /** Sync the URL hash `#scene/beat` (default true). */
  hash?: boolean;
  /** Attach keyboard/pointer input (default true). */
  input?: boolean;
  /** Device-pixel-ratio cap (default 2). */
  maxDpr?: number;
  /** Font faces to load and font roles (default roles: display, text, mono). */
  fonts?: FontOptions;
  /** Canvas pixel cap after DPR (default 3840x2160). */
  maxPixels?: number;
  /** Dynamic resolution (default: auto, 60 fps, start tier measured during warm-up). */
  quality?: QualityOptions;
  /** Post presets for `ctx.post.chain('name')`. */
  post?: PostOptions;
  /**
   * Before the first frame, render every scene at every beat and every transition
   * once so all shaders compile behind the loading screen (default 'all').
   * 'near': only the start scene and its neighbours (the rest warm up in the background).
   */
  warm?: 'all' | 'near' | false;
  /** Loading screen factory, or false for none. */
  loader?: (() => Loader) | false;
  /**
   * Below full resolution, draw screen text that scenes put into their output
   * at canvas resolution over the upscaled frame (default true; not during
   * transitions, where text takes part in the effect).
   */
  sharpText?: boolean;
  /**
   * Sound: the synth worker (or sound library) and samples, volume, seed.
   * Off with false, `?audio=off`, or in headless runs (webdriver; `?audio=on` overrides).
   */
  audio?: AudioOptions | false;
  /** Deck title for the presenter window and the overview (default: document.title). */
  title?: string;
  /** Overview, help, notices and presenter windows (engine/ui/show.ts); false: none of them. */
  ui?: UiOptions | false;
  /**
   * Auto mode (A): `hold` = seconds to rest after a beat when the beat has no
   * `hold` (default 3); `loop` = start over after the last beat instead of
   * stopping; `start` = begin in auto mode. `?auto` and `?loop` in the URL do the same.
   */
  auto?: { hold?: number; loop?: boolean; start?: boolean };
  /**
   * Less motion: transitions become their `calm` ref ('fade' by default) and
   * scenes see `s.reduced`. 'auto' (default) follows prefers-reduced-motion;
   * `?motion=reduce` / `?motion=full` override it.
   */
  reducedMotion?: 'auto' | boolean;
  /**
   * Seconds a lost WebGL context may stay lost before the show switches to
   * still images (it switches back when the context returns); false: never (default 4).
   */
  lostFallback?: number | false;
}

export interface DeckAudio {
  /** false: the deck has no sound at all (see DeckOptions.audio). */
  readonly enabled: boolean;
  /** Play a sound now (ignored during seeks and captures, before the first gesture, while muted). */
  play(sound: SoundRef, opts?: PlayOptions): void;
  muted(): boolean;
  /** Muting suspends the audio thread entirely. */
  setMuted(on: boolean): void;
  toggleMute(): void;
  /** Read, or set (0..1) and read, the master volume. */
  volume(v?: number): number;
  /**
   * Read, or set and read, a live level: 'master', a bus ('sfx', 'bed', 'music')
   * or a sound group (`SoundDef.group`); linear, 0 and up. `state().levels` lists them.
   */
  level(name: string, v?: number): number;
  /** Where the score is (bar, beat, phase), or null while no layer plays. */
  clock(): MusicClock | null;
  state(): AudioState;
}

export interface DeckInfo {
  index: number;
  id: string;
  title: string;
  /** 0-based beat. */
  beat: number;
  beats: number;
  count: number;
  notes: string;
  transitioning: boolean;
  auto: boolean;
  /** Transitions are calmed (reduced motion). */
  reduced: boolean;
}

export interface DeckEvents {
  move: DeckInfo;
  'transition:start': { from: string; to: string; name: string; reverse: boolean; dur: number };
  'transition:end': { from: string; to: string; name: string };
  /** A cue with `emit` fired (cues that only play a sound send no event). */
  cue: { scene: string; beat: number; emit: string; data?: unknown };
  /** Audio state changed (unlocked, muted, sounds rendered, errors). */
  audio: AudioState;
  auto: boolean;
  black: boolean;
  /** The quality tier changed (dynamic resolution). */
  quality: QualityInfo;
  context: 'lost' | 'restored';
  /** Reduced motion turned on or off. */
  motion: { reduced: boolean };
  /** The still-image fallback took over (context lost too long) or handed back. */
  fallback: boolean;
}

export interface DebugState {
  /** Frame address of what is on screen (see engine/dev/address.ts). */
  address: string;
  paused: boolean;
  /** Transition progress held by freeze/seek, or null. */
  frozen: number | null;
  handoffs: boolean;
  /** Deck time, seconds. */
  time: number;
  scene: { index: number; id: string; beat: number; beats: number; t: number };
  transition: { name: string; from: string; to: string; q: number; dur: number; reverse: boolean } | null;
  quality: QualityInfo;
  /** Number of quality tiers (0 = best); `pinned` = tier held by debug.tier, else null. */
  tiers: number;
  pinned: number | null;
  /** Knob each tier lowers (index 0: none), and the knobs the scenes on screen use. */
  ladder: Knob[];
  used: Knob[];
  /** GPU memory the budget counts (bytes) and the ceiling (MB, 0 = none); `tight`: only the current scene keeps its targets. */
  memory: { bytes: number; budget: number; tight: boolean; floor: number };
  targets: GfxStats;
  audio: AudioState;
  /** Thumbnails made so far, presenter window connected, overview or help open, stills fallback on. */
  ui: { thumbs: number; presenter: boolean; modal: boolean; fallback: boolean };
  /**
   * Every scene: id, title, seconds of each beat (delay + dur), the transition
   * that brings it on (`enter`) and the one played when going back out of it to
   * the previous scene (`back`: differs when the enter transition names a reverse ref),
   * its measured GPU cost at full resolution and detail (ms, null = not measured
   * yet: a `SceneDef.quality.cost` hint stands in) and the quality tier it gets on
   * its own (null = unknown cost: it keeps the tier it finds).
   */
  scenes: { id: string; title: string; beats: number[]; enter: string; back: string; cost: number | null; tier: number | null }[];
}

/** Bytes in GPU memory: what the app asked WebGL for, and the deck's own render-target estimate. */
export interface MemoryReport {
  /** null when GL statistics are not installed (installed in dev builds and with ?debug or ?profile). */
  gl: { textures: number; renderbuffers: number; buffers: number; total: number } | null;
  targets: GfxStats;
}

export interface StartupReport {
  /** ms from createDeck() to the first scene running (fonts, scene init, warm-up). */
  readyMs: number;
  /** ms of the warm-up (every scene's beats and transitions rendered once). */
  warmMs: number;
  /** Programs linked and ms spent waiting for compilation up to the start (null without GL statistics). */
  programs: number | null;
  compileMs: number | null;
  maxCompileMs: number | null;
}

export interface DeckProfile {
  /** The frame profiler is collecting. */
  profiling: boolean;
  /** GPU timer queries available (GPU times are null otherwise). */
  timer: boolean;
  /** Measured frames whose GPU results have not arrived yet (wait for 0 after stopping). */
  inFlight: number;
  /** Frames collected since profiling started (null: none yet). */
  frames: ProfileReport | null;
  memory: MemoryReport;
  startup: StartupReport;
}

export interface Deck {
  readonly events: Emitter<DeckEvents>;
  readonly gfx: Gfx;
  readonly view: View;
  readonly text: Text;
  readonly audio: DeckAudio;
  advance(): void;
  back(): void;
  /** Go to a scene (id or index) at a beat, with a fade. */
  jump(target: string | number, beat?: number): Promise<void>;
  setAuto(on: boolean): void;
  toggleBlack(): void;
  /** Open (true), close (false) or toggle the slide overview. */
  overview(on?: boolean): void;
  /** Open the presenter window (call from a user gesture, or the browser blocks the pop-up). */
  presenter(): void;
  /** Object URL of the runtime thumbnail of a scene (id or index) at the end of a beat (default: its last), or null. */
  thumbnail(scene: string | number, beat?: number): string | null;
  info(): DeckInfo;
  /** Current quality tier and frame timing. */
  quality(): QualityInfo;
  /** Development hooks; the stage-5 scrubber builds on these. */
  readonly debug: {
    /** Hold the running (and any next) transition at time progress q (0..1); null releases it. */
    freeze(q: number | null): void;
    /** false: transitions see no handoff data from scenes (checks their fallbacks); true restores. */
    handoff(on: boolean): void;
    /** Run logic for `seconds` in fixed 1/60 s steps (deterministic; for captures and tests). */
    step(seconds: number): void;
    /** Pin a quality tier (0 = best); null resumes automatic choice. */
    tier(tier: number | null): void;
    /**
     * Pin a quality profile ('ultra', 'high', 'mid', 'low' or a patch over ultra);
     * null returns to the automatic ladder. `?quality=<name>` does this at start.
     */
    quality(p: Parameters<typeof profileOf>[0] | null): void;
    /** Stop (true) or resume the logic; frames keep rendering. Navigating resumes it. */
    pause(on: boolean): void;
    /**
     * Go to a frame address — `scene/beat@t` or `from>to@q` (engine/dev/address.ts) —
     * in fixed steps from a reset, deck time from 0: the same address gives the same frame.
     * A transition stays held at q until navigation. Pause first for captures.
     */
    seek(address: string): Promise<void>;
    /** Address of what is on screen (exact after seek; nearest reproducible frame in a live show). */
    address(): string;
    /**
     * Render one frame now and return the canvas as a data URL (PNG by default; `quality` 0..1 for JPEG / WebP).
     * With temporal passes on screen the frame is rendered as many times as they need to converge
     * (TAA, temporal upscale: engine/gfx/temporal.ts), so the image does not depend on earlier frames.
     */
    capture(type?: string, quality?: number): string;
    /**
     * Tests: `scale` overrides every temporal pass's resolution (1 = full; null = their own),
     * `frames` the subframes a capture renders (null = what the passes ask for); `live`: a capture
     * renders one ordinary frame instead (histories carry on: call it repeatedly to watch them settle).
     */
    temporal(o?: { scale?: number | null; frames?: number | null; live?: boolean }): {
      scale: number | null;
      frames: number | null;
      live: boolean;
      frame: number;
    };
    /**
     * Frame profiler: true starts collecting (clears earlier frames), false stops (keeps them);
     * no argument just reads. GPU time per section, CPU time, draw counters, memory, startup.
     * `manual` (benchmarks): profile only frames rendered by measure(), not the live loop.
     */
    profile(on?: boolean, opts?: { manual?: boolean }): DeckProfile;
    /**
     * Render up to `frames` profiled frames back to back, now (the GPU works without
     * pauses, at its working clocks); returns how many were rendered (fewer when earlier
     * results are still unread). CPU time per frame is the render submission only.
     * Without GPU timer queries each frame ends with gl.finish() and its wall time is
     * reported as the GPU time (ProfileReport.gpuSource 'finish').
     */
    measure(frames: number): number;
    state(): DebugState;
    /** Worlds the scene at `index` made (createWorld through its gfx), in creation order: the dev inspector reads them. */
    worlds(index: number): readonly World[];
  };
  dispose(): void;
}

interface GoOptions {
  reverse?: boolean;
  beat?: number;
  use?: TransitionRef;
}

const NO_WEBGL2 = 'This browser cannot run the presentation (no WebGL 2): showing still images. Use a current Chrome, Edge, Safari or Firefox for the full show.';
const NO_WEBGL2_NO_STILLS =
  'This browser cannot run the presentation (no WebGL 2). Open it in a current Chrome, Edge, Safari or Firefox on a computer.';
const LOST =
  'The graphics card stopped responding: showing still images until it is back. Navigation keeps working.';
const DEFAULT_HOLD = 3;
const HASH = /^#([^/]+)(?:\/(\d+))?$/;

/**
 * Start the deck in `opts.canvas`. Resolves to null when this window does not
 * run the show: it is a presenter window (`?presenter`), or there is no WebGL 2
 * (the still-image fallback is shown instead).
 */
export async function createDeck(opts: DeckOptions): Promise<Deck | null> {
  const { canvas, scenes, maxDpr = 2 } = opts;
  if (!scenes.length) throw new Error('deck has no scenes');
  const ids = new Set<string>();
  for (const s of scenes) {
    if (ids.has(s.id)) throw new Error(`duplicate scene id "${s.id}"`);
    if (s.id.includes('/')) throw new Error(`scene id "${s.id}" must not contain "/"`);
    ids.add(s.id);
  }
  const createdAt = performance.now();
  const startup: StartupReport = { readyMs: 0, warmMs: 0, programs: null, compileMs: null, maxCompileMs: null };
  const params = new URLSearchParams(location.search);
  const title = opts.title ?? (document.title || 'Presentation');
  const uiOpts = opts.ui === false ? null : (opts.ui ?? {});

  // A presenter window: notes, timer and previews from the show over the link; no WebGL, no sound.
  if (params.has('presenter') && uiOpts && uiOpts.presenter !== false) {
    const { mountPresenter } = await import('../ui/presenter');
    mountPresenter({ scenes, title });
    return null;
  }

  // Before any shader compiles: dev builds swap edited GLSL into live materials.
  if (import.meta.env.DEV) (await import('../dev/hot')).installShaderHotReload();

  // Built-in stills (up to megabytes of JSON) are read only when a fallback needs them.
  let stillsCache: Map<string, string> | null | undefined;
  const stillsImages = () => (stillsCache === undefined ? (stillsCache = embeddedStills()) : stillsCache);
  const gl = createContext(canvas);
  if (!gl) {
    canvas.style.display = 'none';
    showStills({
      scenes,
      image: (i, b) => stillsImages()?.get(`${scenes[i]!.id}/${b}`) ?? null,
      message: stillsImages() ? NO_WEBGL2 : NO_WEBGL2_NO_STILLS,
      hash: opts.hash,
    });
    return null;
  }

  // Measurements: count allocations, compiles and instances in dev builds and on request.
  const glstats = import.meta.env.DEV || params.has('debug') || params.has('profile') ? instrumentGl(gl, canvas) : null;
  // Dev checks (reads of transient targets before they are written) in dev builds and with ?debug.
  const gfx = createGfx(canvas, gl, glstats, { checks: import.meta.env.DEV || params.has('debug') });
  const view = createView();
  const events = new Emitter<DeckEvents>();
  const text = createText(gfx, view, opts.fonts);
  const post = createPost(gfx, opts.post);
  const quality = new Quality(opts.quality);
  // A manual profile pins it: the URL (?quality=mid; 'auto' = the ladder) wins over the deck's option.
  {
    const q = params.get('quality');
    const manual = q !== null ? (q === 'auto' || q === '' ? null : q in PROFILES ? (q as ProfileName) : null) : (opts.quality?.profile ?? null);
    if (q && q !== 'auto' && !(q in PROFILES)) console.warn(`[deck] ?quality=${q}: unknown profile (ultra, high, mid, low, auto)`);
    if (manual) quality.pinProfile(profileOf(manual));
    gfx.profile = quality.current;
  }
  const timer = new GpuTimer(gl);
  const maxPixels = opts.maxPixels ?? 3840 * 2160;
  const sharpText = opts.sharpText ?? true;
  /** Pixels per logical unit that text is finally shown at (canvas when sharp, else the render size). */
  const textPpu = () => (sharpText ? view.ppu / gfx.scale : view.ppu);
  let pinnedTier: number | null = null;
  /** Per scene: GPU ms of one frame at full resolution and detail (warm-up timing, then the GPU timer). */
  const cost = new Map<number, number>();
  /** A scene's cost (measured, else its declared hint, else 0 = unknown) and its tier floor. */
  const sceneCost = (i: number) => cost.get(i) ?? hosts[i]?.def.quality?.cost ?? 0;
  const sceneFloor = (i: number) => hosts[i]?.def.quality?.tier ?? 0;
  /**
   * Per scene, without a GPU timer: the tier the runtime settled on while it was on
   * screen alone. Its warm-up cost is never corrected then, so on the next visit it
   * starts there instead of at the tier that cost predicts (and turned out too slow).
   */
  const settled = new Map<number, number>();
  const sceneSettled = (i: number) => settled.get(i) ?? 0;
  /** An explicit start tier (quality.initial) holds for the first scene. */
  let firstTier = typeof opts.quality?.initial === 'number';
  const registry = new TransitionRegistry([...builtinTransitions, ...(opts.transitions ?? [])], {
    gfx,
    view,
    text,
    fx: (owner) => createFx(gfx.scoped(owner), view),
  });
  const th = new TransitionHost(registry, gfx, view);
  const thumbs = new Thumbs(gfx, view);
  /** Warm-up renders every beat's end anyway: keep a thumbnail of each. */
  const snap = (h: SceneHost, from: RenderTarget) => (b: number) => thumbs.capture(from, thumbKey(h.index, b));
  const defaultTransition: TransitionRef = opts.defaultTransition ?? 'fade';
  const pointer: PointerState = { x: 960, y: 540, down: false };
  const audio = new AudioEngine(opts.audio, (s) => events.emit('audio', s));
  /** > 0 while logic runs as a fast-forward (seek, debug.step): nothing may sound. */
  let quiet = 0;
  const muffled = <T>(fn: () => T): T => {
    quiet++;
    try {
      return fn();
    } finally {
      quiet--;
    }
  };
  const sceneAudio = { play: (sound: SoundRef, o?: PlayOptions) => void (quiet || audio.play(sound, o)), quiet: () => quiet > 0 };

  const hosts = scenes.map(
    (def, i) =>
      new SceneHost(def, i, {
        gfx,
        view,
        text,
        post,
        pointer,
        audio: sceneAudio,
        onCue: (h, beat, cue) => {
          if (cue.sfx && !quiet) audio.play(cue.sfx);
          if (cue.emit) events.emit('cue', { scene: h.def.id, beat, emit: cue.emit, data: cue.data });
        },
      }),
  );

  // Deck-owned targets (never parked). Half float keeps precision for the final dither.
  const A = gfx.target({ type: 'half', label: 'frame A' });
  const B = gfx.target({ type: 'half', label: 'frame B' });
  const OUT = gfx.target({ type: 'half', label: 'frame out' });

  let cur = -1;
  let queued = false;
  let busy = false;
  let auto = false;
  let black = 0;
  let blackTarget = 0;
  let time = 0;
  let paused = false;
  /** th.frozen was set by seek (navigation releases it). */
  let seekHeld = false;
  /** debug.temporal: subframes per capture (null = what the temporal passes ask for). */
  let captureFrames: number | null = null;
  let captureLive = false;
  const autoHold = opts.auto?.hold ?? DEFAULT_HOLD;
  const autoLoop = opts.auto?.loop ?? params.has('loop');
  /** Show-window UI (overview, help, notices, presenter link); created once the show runs. */
  let ui: ShowUi | null = null;
  /** Still-image fallback while the context stays lost. */
  let stills: StillsViewer | null = null;

  // ---------- reduced motion ----------
  const motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const motionParam = params.get('motion');
  const wantReduced = () =>
    motionParam === 'reduce' ? true : motionParam === 'full' ? false : typeof opts.reducedMotion === 'boolean' ? opts.reducedMotion : (motionQuery?.matches ?? false);
  let reduced = false;
  const applyMotion = () => {
    const r = wantReduced();
    for (const h of hosts) h.state.reduced = r;
    if (r === reduced) return;
    reduced = r;
    events.emit('motion', { reduced });
  };

  // ---------- sizing / quality ----------
  // Canvas = CSS size x DPR (capped by maxPixels); render size = canvas x tier scale.
  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    let w = (canvas.clientWidth || window.innerWidth) * dpr;
    let h = (canvas.clientHeight || window.innerHeight) * dpr;
    const cap = Math.min(1, Math.sqrt(maxPixels / (w * h)));
    w = Math.max(2, Math.round(w * cap));
    h = Math.max(2, Math.round(h * cap));
    const rw = gfx.size.x;
    const rh = gfx.size.y;
    gfx.resize(w, h, quality.current.scale);
    if (gfx.size.x === rw && gfx.size.y === rh) return;
    view.resize(gfx.size.x, gfx.size.y);
    for (const host of hosts) {
      if (!host.ready || host.parked) continue;
      try {
        host.inst!.resize?.();
      } catch (err) {
        console.error(`[deck] scene "${host.def.id}" resize failed`, err);
      }
    }
  };

  const applyQuality = () => {
    resize();
    gfx.profile = quality.current;
    events.emit('quality', quality.info());
  };

  // ---------- info / bookkeeping ----------
  const info = (): DeckInfo => {
    const h = th.run ? th.run.to : hosts[Math.max(0, cur)]!;
    return {
      index: h.index,
      id: h.def.id,
      title: h.def.title ?? h.def.id,
      beat: h.state.beat,
      beats: h.state.n,
      count: hosts.length,
      notes: h.def.notes?.[h.state.beat] ?? '',
      transitioning: th.run !== null,
      auto,
      reduced,
    };
  };

  const writeHash = () => {
    if (opts.hash === false) return;
    const i = info();
    const hash = `#${i.id}${i.beat ? `/${i.beat + 1}` : ''}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
  };

  const inRun = (h: SceneHost) => th.run !== null && (h === th.run.from || h === th.run.to);

  // The quality ladder takes only steps that something on screen uses (gfx.use marks).
  quality.used = (k: Knob) => {
    if (k === 'scale' || k === 'memory' || gfx.knobs(null).has(k)) return true;
    if (th.run) return gfx.knobs(th.run.from).has(k) || gfx.knobs(th.run.to).has(k);
    const h = hosts[cur];
    return h ? gfx.knobs(h).has(k) : true;
  };

  // ---------- GPU memory budget ----------
  // WebGL does not tell free VRAM: the profile sets a ceiling (QualityProfile.memory, MB). Over it,
  // the neighbours are parked too (`tight`), then the render scale steps down (quality.memFloor).
  const mem = { bytes: 0, tight: false, over: 0, under: 0, check: 0 };
  const memBytes = () => {
    const g = gfx.glstats;
    return g ? g.textures + g.renderbuffers + g.buffers : gfx.stats().bytes;
  };
  const memBudget = () => quality.current.memory * 1024 * 1024;
  const checkMemory = (interval: number) => {
    mem.check += interval;
    if (mem.check < 1) return;
    const dt = mem.check;
    mem.check = 0;
    mem.bytes = memBytes();
    const budget = memBudget();
    if (budget <= 0 || th.run) return;
    if (mem.bytes > budget) {
      mem.under = 0;
      mem.over += dt;
      if (!mem.tight) {
        mem.tight = true;
        mem.over = 0;
        updateParking();
      } else if (mem.over >= 2) {
        // parking was not enough: a lower render scale (targets shrink with it)
        const s0 = quality.current.scale;
        let t = quality.tier;
        while (t < quality.tiers.length - 1 && quality.tiers[t]!.scale >= s0) t++;
        if (quality.tiers[t]!.scale < s0 && quality.memory(t)) applyQuality();
        mem.over = 0;
      }
    } else if (mem.bytes < budget * 0.7 && (mem.tight || quality.memFloor > 0)) {
      mem.under += dt;
      if (mem.under >= 5) {
        mem.under = 0;
        mem.tight = false;
        quality.memory(0);
        updateParking();
      }
    } else mem.under = 0;
  };

  const updateParking = () => {
    const reach = mem.tight ? 0 : 1;
    for (const h of hosts) {
      const keep = Math.abs(h.index - cur) <= reach || inRun(h);
      h.park(!keep);
    }
  };

  /** Refs a pair of neighbours uses: the later scene's enter and, if it differs, the one used going back. */
  const pairRefs = (late: SceneHost): TransitionRef[] => {
    const ref = late.def.enter ?? defaultTransition;
    const back = th.reverseRef(ref);
    return back ? [ref, back] : [ref];
  };

  /**
   * Compile what a transition between two neighbours uses, including its
   * handoff path and the scenes' providers (masks drawn with their own
   * materials, blur passes…): render both scenes, then each transition once.
   * Leaves both unparked; the caller parks them again.
   */
  const warmPair = (early: SceneHost, late: SceneHost): string[] => {
    early.park(false);
    late.park(false);
    text.flush(textPpu());
    early.render(A);
    late.render(B);
    const names: string[] = [];
    for (const ref of pairRefs(late)) {
      const name = typeof ref === 'string' ? ref : ref.use;
      names.push(name);
      try {
        th.warm(ref, A, B, OUT, early, late, time);
      } catch (err) {
        console.error(`[deck] transition "${name}" warm-up failed`, err);
      }
    }
    return names;
  };

  const prewarm = () => {
    if (mem.tight) return; // over the memory budget: neighbours stay parked
    for (const d of [1, -1]) {
      const h = hosts[cur + d];
      if (!h || h.ready) continue;
      window.setTimeout(() => {
        h.init()
          .then(() => {
            // Compile its programs now (between frames), not on its first transition.
            // scene updates run here as a compile pass: nothing they ask for may sound
            if (h.index !== cur && !inRun(h)) {
              muffled(() => {
                h.park(false);
                h.warm(B, () => text.flush(textPpu()), snap(h, B));
                // and the transition between it and the current scene (handoff path included)
                const here = hosts[cur];
                if (!th.run && here?.ready && Math.abs(h.index - cur) === 1) {
                  if (h.index > cur) warmPair(here, h);
                  else warmPair(h, here);
                }
              });
            }
            h.park(Math.abs(h.index - cur) > 1);
          })
          .catch((err) => console.error(`[deck] init "${h.def.id}" failed`, err));
      }, 200 * (d > 0 ? 1 : 2));
    }
  };

  const moved = () => {
    updateParking();
    prewarm();
    writeHash();
    events.emit('move', info());
  };

  // ---------- transitions ----------
  const complete = (runQueued: boolean) => {
    const t = th.finish();
    if (!t) return;
    audio.transitionEnd(!runQueued, t.t, t.speed); // finished: the sound rings out (or starts, if due now); cut short: it fades
    cur = t.to.index;
    // One scene again: its own tier (the pair's tier was for both).
    if (quality.enter(sceneCost(cur), sceneFloor(cur), sceneSettled(cur))) applyQuality();
    events.emit('transition:end', { from: t.from.def.id, to: t.to.def.id, name: t.def.id });
    moved();
    const again = runQueued && queued;
    queued = false;
    if (again) advance();
  };

  async function go(to: number, { reverse = false, beat = 0, use }: GoOptions = {}): Promise<void> {
    if (busy || to === cur || to < 0 || to >= hosts.length) return;
    busy = true;
    try {
      if (th.run) complete(false);
      if (to === cur) return;
      const next = hosts[to]!;
      await next.init();
      next.park(false);
      next.reset(beat, reverse);
      next.inst!.enter?.(next.state);

      if (cur < 0) {
        cur = to;
        // An explicit start tier keeps its tier (the scene's floor still applies).
        const keep = firstTier ? quality.info().tier : 0;
        if (quality.enter(firstTier ? 0 : sceneCost(to), sceneFloor(to), firstTier ? keep : sceneSettled(to))) applyQuality();
        firstTier = false;
        moved();
        return;
      }

      let ref = use ?? (reverse ? hosts[cur]!.def.enter : next.def.enter) ?? defaultTransition;
      // Reduced motion: the transition's calm stand-in (seeks keep the real one: frame addresses name it).
      if (reduced && !quiet) {
        const played = reverse ? (th.reverseRef(ref) ?? ref) : ref; // going back may play another transition
        const calm = registry.def(played).calm ?? 'fade';
        if (calm !== false) ref = calm;
      }
      const run = th.begin(hosts[cur]!, next, reverse, ref);
      // Both scenes render every frame now: make room before the first slow frame.
      if (quality.expect(sceneCost(cur) + sceneCost(to), Math.max(sceneFloor(cur), sceneFloor(to)))) applyQuality();
      events.emit('transition:start', { from: hosts[cur]!.def.id, to: next.def.id, name: run.def.id, reverse, dur: run.dur });
      if (!quiet) audio.transitionStart(run.def.audio, run.dur, reverse, run.mode);
      if (run.dur <= 0) {
        complete(true);
      } else {
        updateParking();
        writeHash();
        events.emit('move', info());
      }
    } finally {
      busy = false;
    }
  }

  // ---------- navigation ----------
  /** The presenter navigates: leave whatever a dev tool was holding. */
  const release = () => {
    paused = false;
    if (seekHeld) th.frozen = null;
    seekHeld = false;
    if (!quiet) ui?.touch(); // the talk timer starts with the first slide change
  };

  function advance(): void {
    if (busy) return;
    release();
    if (th.run) {
      th.hurry();
      queued = true;
      return;
    }
    const h = hosts[cur];
    if (!h) return;
    if (h.state.beat < h.state.n - 1) {
      h.state.beat++;
      h.state.dir = 1;
      moved();
    } else if (cur < hosts.length - 1) {
      void go(cur + 1);
    }
  }

  function back(): void {
    if (busy) return;
    release();
    if (th.run) {
      th.hurry();
      queued = false;
      return;
    }
    const h = hosts[cur];
    if (!h) return;
    if (h.state.beat > 0) {
      h.state.beat--;
      h.state.dir = -1;
      moved();
    } else if (cur > 0) {
      void go(cur - 1, { reverse: true, beat: hosts[cur - 1]!.state.n - 1 });
    }
  }

  async function jump(target: string | number, beat = 0): Promise<void> {
    const idx = typeof target === 'number' ? target : hosts.findIndex((h) => h.def.id === target);
    const h = hosts[idx];
    if (!h || busy) return;
    if (!quiet) ui?.touch();
    if (th.run) complete(false);
    const b = clamp(Math.round(beat), 0, h.state.n - 1);
    if (idx === cur) {
      h.reset(b, false);
      gfx.temporal.cut(); // the picture jumps: no history to carry over
      h.inst?.enter?.(h.state);
      moved();
      return;
    }
    await go(idx, { beat: b, use: 'fade' });
  }

  function setAuto(on: boolean): void {
    if (auto === on) return;
    auto = on;
    events.emit('auto', auto);
  }

  /** Seconds until auto mode moves on, or null (off, transition, a panel open). */
  const autoLeft = (): number | null => {
    if (!auto || th.run || cur < 0 || ui?.modal) return null;
    const h = hosts[cur]!;
    const b = h.def.beats[h.state.beat]!;
    return Math.max(0, (b.delay ?? 0) + b.dur + (b.hold ?? autoHold) - h.state.since[h.state.beat]!);
  };

  function toggleBlack(): void {
    blackTarget = blackTarget ? 0 : 1;
    events.emit('black', blackTarget === 1);
  }

  // ---------- frame ----------
  const autoStep = () => {
    if (ui?.modal || stills) return; // the presenter is choosing a slide
    const h = hosts[cur]!;
    const s = h.state;
    const b = h.def.beats[s.beat]!;
    if (s.since[s.beat]! <= (b.delay ?? 0) + b.dur + (b.hold ?? autoHold)) return;
    if (cur === hosts.length - 1 && s.beat === s.n - 1) {
      if (autoLoop) void jump(0);
      else setAuto(false);
    } else advance();
  };

  let lastDt = 0;
  const update = (dt: number) => {
    time += dt;
    black += (blackTarget - black) * (1 - Math.exp(-dt * 8));
    if (Math.abs(black - blackTarget) < 1e-3) black = blackTarget;
    lastDt = dt;
    if (th.run) {
      if (th.update(dt)) complete(true);
    } else if (cur >= 0) {
      hosts[cur]!.step(dt);
      if (auto) autoStep();
    }
    gfx.tick(time); // camera motion for motion blur, sampled per logic step (seeks reproduce it)
  };

  const render = () => {
    if (cur < 0) return;
    let src = A;
    if (th.run) {
      src = th.render(A, B, OUT, time, lastDt);
    } else {
      // Below full resolution its screen text goes over the upscaled frame instead.
      const overlay = sharpText && gfx.scale < 1;
      text.setOverlayTarget(overlay ? A : null);
      const h = hosts[cur]!;
      h.render(A);
      text.setOverlayTarget(null);
      // A beat warm-up could not picture (tiny window while loading, scenes warmed later): take it now
      // (not when its text is drawn over the frame separately).
      if (!overlay && h.state.p[h.state.beat] === 1) thumbs.capture(A, thumbKey(cur, h.state.beat));
    }
    gfx.present(src, { time, black });
    text.drawOverlay(black);
  };

  // ---------- start ----------
  resize();
  window.addEventListener('resize', resize);

  const fromHash = (): { idx: number; beat: number } | null => {
    const m = HASH.exec(decodeURIComponent(location.hash));
    if (!m) return null;
    const idx = hosts.findIndex((h) => h.def.id === m[1]);
    return idx < 0 ? null : { idx, beat: m[2] ? Number(m[2]) - 1 : 0 };
  };
  const onHash = () => {
    const target = fromHash();
    if (!target) return;
    const i = info();
    if (target.idx !== i.index || target.beat !== i.beat) void jump(target.idx, target.beat);
  };
  if (opts.hash !== false) window.addEventListener('hashchange', onHash);

  // ---------- context loss ----------
  // Listening from the start: a context lost while loading must be recovered too.
  // three re-creates its GL objects lazily after a restore; scenes redraw baked
  // content in restore(), then everything is compiled again behind the loader.
  // The position (scene, beat, progress) is kept; navigation waits meanwhile.
  let stopLoop: () => void = () => {};
  let started = false; // startup (warm-up + first scene) finished
  let lost = false;
  let restorePending = false; // restored during startup: recover once it is done
  /** Where the show starts (set before warm-up; used if a loss interrupts startup). */
  let startAt = { idx: 0, beat: 0 };
  const lostAfter = opts.lostFallback === false ? null : (opts.lostFallback ?? 4);
  let lostTimer = 0;
  /** The context stayed lost: carry on with still images at the same place. */
  const openStills = () => {
    if (!lost || stills) return;
    const i = info();
    stills = showStills({
      scenes,
      image: (idx, b) => stillsImages()?.get(`${scenes[idx]!.id}/${b}`) ?? thumbs.url(thumbKey(idx, b)),
      message: LOST,
      at: { index: i.index, beat: i.beat },
      hash: opts.hash,
      onMove: () => ui?.changed(),
    });
    events.emit('fallback', true);
  };
  /** Back from still images: the deck continues where they were. */
  const closeStills = async () => {
    if (!stills) return;
    const p = stills.close();
    stills = null;
    events.emit('fallback', false);
    if (cur < 0) {
      startAt = { idx: p.index, beat: p.beat };
      return;
    }
    const i = info();
    if (p.index !== i.index || p.beat !== i.beat) await jump(p.index, p.beat);
  };
  const onLost = (e: Event) => {
    e.preventDefault(); // without this the browser never restores the context
    if (lost) return;
    lost = true;
    busy = true;
    stopLoop();
    if (lostAfter !== null) lostTimer = window.setTimeout(openStills, lostAfter * 1000);
    events.emit('context', 'lost');
  };
  const onRestored = () => {
    if (!lost) return;
    clearTimeout(lostTimer); // back in time: no still images (recovery may still take a while)
    if (!started) restorePending = true;
    else void recover();
  };
  async function recover(): Promise<void> {
    busy = true;
    try {
      gfx.restore();
      timer.restore();
      text.restore();
      if (th.run) complete(false);
      for (const h of hosts) if (h.ready) await h.restore();
      registry.restore();
      await warmUp(cur >= 0 ? cur : startAt.idx, 'Restoring', hosts[cur] ?? null);
    } catch (err) {
      console.error('[deck] context restore failed', err);
    } finally {
      busy = false;
      lost = false;
      restorePending = false;
      clearTimeout(lostTimer);
    }
    try {
      await closeStills();
    } catch (err) {
      console.error('[deck] leaving the still images failed', err);
    }
    // Lost before the first scene was entered (startup navigation was blocked): enter it now.
    if (cur < 0) {
      try {
        await go(startAt.idx, { beat: startAt.beat });
      } catch (err) {
        console.error('[deck] entering the first scene failed', err);
      }
    }
    startFrames();
    events.emit('context', 'restored');
  }
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  // ---------- warm-up ----------
  const makeLoader = opts.loader === false ? null : (opts.loader ?? defaultLoader);
  const nextFrame = () =>
    new Promise<void>((resolve) => {
      // rAF does not fire in background tabs; the timeout keeps warm-up moving there.
      requestAnimationFrame(() => resolve());
      window.setTimeout(resolve, 80);
    });
  const flushText = () => text.flush(textPpu());

  /**
   * Compile everything behind the loading screen: init every scene, render each
   * at every beat and time it at its last beat (each scene's cost picks its own
   * quality tier), then render every transition the deck can use.
   * Only one far-away scene holds full-size targets at a time: each is parked
   * again right after its turn. `keep` (after a context restore) is rendered as
   * it is, without touching its state.
   */
  async function warmUp(around: number, label: string, keep: SceneHost | null): Promise<void> {
    quiet++; // scene updates during warm-up are a compile pass: silent
    try {
      await warmUpQuiet(around, label, keep);
    } finally {
      quiet--;
    }
  }

  async function warmUpQuiet(around: number, label: string, keep: SceneHost | null): Promise<void> {
    const loader = makeLoader?.() ?? null;
    const mode = opts.warm ?? 'all';
    const list = hosts.filter((h) => h.index === around || h === keep || (mode === 'all' ? true : mode === 'near' && Math.abs(h.index - around) <= 1));
    // Transitions are warmed on the pairs of neighbours that use them (handoffs on and off);
    // the default transition and 'fade' (jumps) once more on one scene.
    const inList = new Set(list);
    const pairs = mode === false ? [] : list.filter((h) => h.index > 0 && inList.has(hosts[h.index - 1]!));
    const refs = new Map<string, TransitionRef>();
    if (mode !== false) {
      refs.set(JSON.stringify(defaultTransition), defaultTransition);
      refs.set('"fade"', 'fade');
    }
    const steps = list.length + pairs.length + refs.size + 2;
    let done = 0;
    const tick = async (what: string) => {
      loader?.progress(++done / steps, what);
      await nextFrame();
    };
    loader?.progress(0, label);
    await nextFrame();

    // Programs first, all at once: init every scene (their loads overlap), create
    // every transition the warm-up plays, then have the driver compile every
    // program in parallel (KHR_parallel_shader_compile) instead of one by one at
    // each first draw. Init errors are reported by the loop below.
    await Promise.all(list.map((h) => h.init().catch(() => undefined)));
    gfx.endFrame(); // targets scenes touched in init are not this frame's
    if (mode !== false) {
      for (const ref of [...pairs.flatMap(pairRefs), ...refs.values()]) {
        try {
          registry.resolve(ref);
        } catch (err) {
          console.error(`[deck] transition "${typeof ref === 'string' ? ref : ref.use}" create failed`, err);
        }
      }
    }
    const shaders = 'Compiling shaders';
    await gfx.compile((n, total) => loader?.progress((done + (total ? n / total : 1)) / steps, shaders));
    await tick(shaders);

    const measure = pinnedTier === null && (opts.quality?.initial ?? 'measure') === 'measure';
    for (const h of list) {
      try {
        await h.init();
      } catch (err) {
        console.error(`[deck] init "${h.def.id}" failed`, err);
        await tick(h.def.title ?? h.def.id);
        continue;
      }
      h.park(false);
      if (h === keep) {
        flushText();
        h.render(A);
      } else {
        h.warm(A, flushText, snap(h, A));
        if (measure) {
          // Programs are compiled and targets allocated now: time a frame at the last beat,
          // twice, keeping the faster: the first can still carry one-off work (a program
          // the driver finishes linking on first use, a texture upload, the first scene's
          // shared post and text programs), which would give that scene a needlessly low tier.
          h.pose(h.state.n - 1);
          flushText();
          let ms = Infinity;
          for (let i = 0; i < 2; i++) {
            gfx.sync();
            const t0 = performance.now();
            h.render(A);
            gfx.present(A, { time, black: 0 });
            gfx.sync();
            ms = Math.min(ms, performance.now() - t0);
          }
          cost.set(h.index, quality.normalise(ms));
          h.reset(0, false);
        }
      }
      gfx.present(A, { time, black: 0 });
      if (h !== keep && Math.abs(h.index - around) > 1) h.park(true); // free its memory before the next one
      await tick(h.def.title ?? h.def.id);
    }

    const far = (h: SceneHost) => h !== keep && Math.abs(h.index - around) > 1;
    for (const late of pairs) {
      const early = hosts[late.index - 1]!;
      if (!early.ready || !late.ready) {
        await tick('');
        continue;
      }
      const names = warmPair(early, late);
      gfx.present(OUT, { time, black: 0 });
      // at most two far scenes hold full-size targets at a time
      if (far(early)) early.park(true);
      if (far(late)) late.park(true);
      await tick(names.join(' · '));
    }
    const sample = keep ?? list[0] ?? hosts[0]!;
    sample.park(false);
    flushText();
    sample.render(A);
    gfx.copy(A, B);
    for (const ref of refs.values()) {
      const name = typeof ref === 'string' ? ref : ref.use;
      try {
        th.warm(ref, A, B, OUT, sample, sample, time);
        gfx.present(OUT, { time, black: 0 });
      } catch (err) {
        console.error(`[deck] transition "${name}" warm-up failed`, err);
      }
      await tick(name);
    }

    applyQuality();
    for (const h of hosts) if (h !== keep) h.park(Math.abs(h.index - around) > 1);
    await tick('');
    loader?.done();
  }

  // ---------- show-window UI ----------
  /** Startup finished and the scenes are not being recovered. */
  const running = () => started && !lost && cur >= 0;
  const toggleMute = () => {
    audio.setMuted(!audio.isMuted());
    if (audio.enabled) ui?.toast(audio.isMuted() ? 'Sound off' : 'Sound on');
  };
  if (uiOpts) {
    ui = new ShowUi(
      {
        canvas,
        scenes,
        title,
        thumbs,
        info: () => {
          const i = info();
          if (!stills) return i;
          const p = stills.position();
          const h = hosts[p.index]!;
          return { ...i, index: p.index, id: h.def.id, title: h.def.title ?? h.def.id, beat: p.beat, beats: h.state.n, notes: h.def.notes?.[p.beat] ?? '', transitioning: false };
        },
        status: () => ({ black: blackTarget === 1, sound: audio.enabled, muted: audio.isMuted(), reduced, autoLeft: autoLeft(), fallback: stills !== null, ready: stills !== null || running() }),
        // Presenter commands may arrive while the deck still loads (a show reloaded mid-talk):
        // nothing moves until it runs; with still images standing in, they move instead.
        advance: () => (stills ? stills.advance() : running() && advance()),
        back: () => (stills ? stills.back() : running() && back()),
        jump: (i, b) => (stills ? stills.go(i, b) : running() && void jump(i, b)),
        setAuto: (on) => running() && setAuto(on),
        toggleBlack: () => running() && toggleBlack(),
        toggleMute,
      },
      uiOpts,
    );
    for (const type of ['move', 'black', 'audio', 'transition:end', 'motion', 'fallback', 'context'] as const) events.on(type, () => ui!.changed());
    events.on('auto', (on) => {
      ui!.changed();
      ui!.toast(on ? 'Auto mode on' : 'Auto mode off');
    });
  }
  applyMotion();
  motionQuery?.addEventListener('change', applyMotion);

  await text.fonts.ready();
  const start = opts.hash !== false ? fromHash() : null;
  startAt = { idx: start?.idx ?? 0, beat: start?.beat ?? 0 };
  // Render sounds in the order the show reaches them: the start scene's first, then outwards.
  if (audio.enabled) {
    const names: string[] = [];
    const add = (ref: SoundRef | false | undefined) => {
      if (ref) names.push(typeof ref === 'string' ? ref : ref.use);
    };
    const addTransition = (a: TransitionAudio | SoundRef | undefined) => {
      if (!a) return;
      if (typeof a === 'object' && 'sound' in a) {
        add(a.sound);
        if (a.reverse && a.reverse !== 'mirror' && a.reverse !== 'same') add(a.reverse);
      } else add(a);
    };
    const order = [...hosts].sort((a, b) => Math.abs(a.index - startAt.idx) - Math.abs(b.index - startAt.idx) || a.index - b.index);
    for (const h of order) {
      for (const b of h.beds) add(typeof b === 'string' ? b : b.use);
      const score = opts.audio ? opts.audio.score : undefined;
      for (const l of Object.keys(h.def.audio?.music ?? score?.default ?? {})) {
        const layer = score?.layers[l];
        if (layer) add(typeof layer === 'string' ? layer : layer.use);
      }
      for (const beat of h.def.beats) for (const c of beat.cues ?? []) add(c.sfx);
      const ref = h.def.enter ?? defaultTransition;
      addTransition(registry.def(ref).audio);
      const back = th.reverseRef(ref);
      if (back) addTransition(registry.def(back).audio);
    }
    audio.prefetch([...new Set(names)]);
  }
  const warmStart = performance.now();
  await warmUp(startAt.idx, 'Loading', null);
  startup.warmMs = performance.now() - warmStart;
  if (glstats) {
    startup.programs = glstats.programs;
    startup.compileMs = glstats.compileMs;
    startup.maxCompileMs = glstats.maxCompileMs;
  }
  await go(startAt.idx, { beat: startAt.beat });
  startup.readyMs = performance.now() - createdAt;
  if (opts.auto?.start || params.has('auto')) setAuto(true);
  const releaseAwake = keepAwake();

  // ---------- audio, once per frame ----------
  // Beds: each scene on screen adds its beds weighted by its share of the
  // transition (time progress); the transition sound follows the run's time,
  // speed (hurry) and holds (scrubbing, pause).
  const addScene = (h: SceneHost, w: number) => {
    audio.bedsAdd(h.beds, h.state, w, h.def.id);
    audio.voicesAdd(h.voices, w, h.def.id);
    audio.musicAdd(h.def.audio?.music, h.state, w, h.def.id);
  };
  const syncAudio = () => {
    if (!audio.enabled) return;
    const r = th.run;
    audio.bedsBegin();
    if (r) {
      addScene(r.from, 1 - r.q);
      addScene(r.to, r.q);
      audio.transitionSync(r.t, r.speed, paused || th.frozen !== null);
    } else if (cur >= 0) {
      addScene(hosts[cur]!, 1);
    }
    audio.bedsApply(black);
  };

  // ---------- frame loop ----------
  let lastNow = -1;
  const prof = gfx.profiler;
  const learnGpu = (gpuMs: number) => {
    quality.gpu(gpuMs);
    // Learn the current scene's real cost (only frames with one scene on screen).
    if (!th.run && cur >= 0 && !quality.settling) {
      const full = quality.normalise(gpuMs);
      const prev = cost.get(cur);
      cost.set(cur, prev === undefined ? full : prev + (full - prev) * 0.05);
    }
  };
  const frame = (dt: number, now: number) => {
    const t0 = performance.now();
    const interval = lastNow < 0 ? 0 : now - lastNow;
    lastNow = now;
    // Timer queries cannot nest: while profiling, the profiler's segments time the frame.
    prof.poll();
    // Benchmark (manual profiling): debug.measure() renders; the live loop stays out of its way.
    if (prof.manual) return;
    if (prof.active) {
      for (const ms of prof.takeGpu()) learnGpu(ms);
    } else {
      const gpuMs = timer.poll();
      if (gpuMs !== null) learnGpu(gpuMs);
    }
    checkMemory(interval);
    if (quality.frame(interval, th.run !== null)) {
      applyQuality();
      // No GPU timer: remember where frames put this scene (see `settled`).
      if (!th.run && cur >= 0 && quality.gpuMs === null) settled.set(cur, quality.info().tier);
    }
    const profiling = prof.active && !prof.manual;
    if (profiling) prof.beginFrame();
    else timer.begin();
    resize();
    if (!paused) update(dt);
    syncAudio();
    text.flush(textPpu());
    post.setTime(time);
    render();
    if (profiling) prof.endFrame(performance.now() - t0, interval * 1000);
    else timer.end();
    ui?.afterRender();
  };
  function startFrames(): void {
    stopLoop();
    lastNow = -1;
    stopLoop = startLoop(frame);
  }
  started = true;
  ui?.changed(); // presenters: the show takes navigation now
  if (!lost) startFrames();
  else if (restorePending) void recover();
  // else: still lost; onRestored() recovers and starts the frames.

  const detachInput =
    opts.input === false
      ? () => {}
      : attachInput(canvas, {
          // while still images stand in, the keys are theirs
          advance: () => stills || advance(),
          back: () => stills || back(),
          first: () => stills || void jump(0),
          last: () => stills || void jump(hosts.length - 1),
          toggleAuto: () => stills || setAuto(!auto),
          toggleBlack: () => stills || toggleBlack(),
          toggleMute: () => stills || toggleMute(),
          toggleFullscreen: () => stills || void toggleFullscreen(ui?.connected ? ui.presenterScreen : null, (m) => ui?.toast(m)),
          toggleOverview: () => stills || ui?.toggleOverview(),
          toggleHelp: () => stills || ui?.toggleHelp(),
          openPresenter: () => stills || ui?.openPresenter(),
          toLogical: (cx, cy) => view.fromClient(cx, cy, canvas.getBoundingClientRect()),
          pointer(e) {
            pointer.x = e.x;
            pointer.y = e.y;
            if (e.type === 'down') pointer.down = true;
            if (e.type === 'up') pointer.down = false;
            const h = hosts[cur];
            if (th.run || !h?.inst?.pointer) return false;
            try {
              return h.inst.pointer(e, h.state) === true;
            } catch (err) {
              console.error(`[deck] scene "${h.def.id}" pointer failed`, err);
              return false;
            }
          },
        });


  // ---------- frame addresses (dev tools, captures, visual tests) ----------
  /** Registered id a ref resolves to (unknown names fall back like navigation does). */
  const refName = (ref: TransitionRef) => registry.def(ref).id;
  const beatLen = (h: SceneHost, b: number) => (h.def.beats[b]!.delay ?? 0) + h.def.beats[b]!.dur;
  const sceneIndex = (id: string) => {
    const i = hosts.findIndex((h) => h.def.id === id);
    if (i < 0) throw new Error(`unknown scene "${id}"`);
    return i;
  };
  const tick = (dt: number) => {
    update(dt);
    text.flush(textPpu());
  };
  /** Exactly `seconds` of logic: whole 1/60 s steps, then the remainder. */
  const stepFixed = (seconds: number) => {
    const n = Math.floor(seconds * 60 + 1e-6);
    for (let i = 0; i < n; i++) tick(1 / 60);
    const rest = seconds - n / 60;
    if (rest > 1e-6) tick(rest);
  };
  /** Make scene `idx` current at `beat` without a transition, deck time 0, then run `t` seconds. */
  async function place(idx: number, beat: number, t: number): Promise<void> {
    const h = hosts[idx]!;
    if (th.run) complete(false);
    queued = false;
    await h.init();
    const prev = hosts[cur];
    if (prev && prev !== h) {
      try {
        prev.inst?.exit?.(prev.state);
      } catch (err) {
        console.error(`[deck] scene "${prev.def.id}" exit failed`, err);
      }
    }
    h.park(false);
    h.reset(beat, false);
    h.inst!.enter?.(h.state);
    gfx.temporal.cut();
    cur = idx;
    time = 0;
    black = blackTarget;
    th.frozen = null;
    seekHeld = false;
    moved();
    stepFixed(t);
  }

  async function seek(address: string): Promise<void> {
    quiet++;
    try {
      await seekQuiet(address);
    } finally {
      quiet--;
    }
  }

  async function seekQuiet(address: string): Promise<void> {
    const a = parseAddress(address);
    if (busy) throw new Error('deck is busy (a scene is loading)');
    setAuto(false);
    if (a.kind === 'scene') {
      const i = sceneIndex(a.scene);
      const h = hosts[i]!;
      if (a.beat >= h.state.n) throw new Error(`scene "${a.scene}" has ${h.state.n} beats`);
      await place(i, a.beat, a.t ?? beatLen(h, a.beat));
      return;
    }
    const from = sceneIndex(a.from);
    const to = sceneIndex(a.to);
    if (from === to) throw new Error('a transition needs two different scenes');
    const reverse = to < from;
    // The leaving scene as navigation leaves it: at the end of its last beat (going back: its first).
    const fb = reverse ? 0 : hosts[from]!.state.n - 1;
    await place(from, fb, beatLen(hosts[from]!, fb));
    await go(to, { reverse, beat: reverse ? hosts[to]!.state.n - 1 : 0 });
    const target = a.q * (th.run?.dur ?? 0);
    while (th.run && th.run.t < target - 1e-9) tick(Math.min(1 / 60, target - th.run.t));
    th.frozen = th.run ? a.q : null;
    seekHeld = th.run !== null;
  }

  function address(): string {
    const r = th.run;
    if (r) return formatAddress({ kind: 'transition', from: r.from.def.id, to: r.to.def.id, q: r.q });
    const h = hosts[Math.max(0, cur)]!;
    return formatAddress({ kind: 'scene', scene: h.def.id, beat: h.state.beat, t: h.state.since[h.state.beat]! });
  }

  const deck: Deck = {
    events,
    gfx,
    view,
    text,
    advance,
    back,
    jump,
    setAuto,
    toggleBlack,
    overview: (on) => ui?.toggleOverview(on),
    presenter: () => ui?.openPresenter(),
    thumbnail(scene, beat) {
      const i = typeof scene === 'number' ? scene : hosts.findIndex((h) => h.def.id === scene);
      const h = hosts[i];
      if (!h) return null;
      return thumbs.url(thumbKey(i, clamp(Math.round(beat ?? h.state.n - 1), 0, h.state.n - 1)));
    },
    info,
    quality: () => quality.info(),
    audio: {
      enabled: audio.enabled,
      play: sceneAudio.play,
      muted: () => audio.isMuted(),
      setMuted: (on) => audio.setMuted(on),
      toggleMute: () => audio.setMuted(!audio.isMuted()),
      volume(v) {
        if (v !== undefined) audio.setVolume(v);
        return audio.volume();
      },
      level: (name, v) => audio.level(name, v),
      clock: () => audio.clock(),
      state: () => audio.state(),
    },
    debug: {
      freeze(q) {
        th.frozen = q === null ? null : clamp(q);
      },
      handoff(on) {
        th.handoffs = on;
      },
      step(seconds) {
        // flush per step: each step is a frame, so text poses restart from rest
        muffled(() => {
          for (let t = 0; t < seconds - 1e-9; t += 1 / 60) {
            update(Math.min(1 / 60, seconds - t));
            text.flush(textPpu());
          }
        });
      },
      tier(t) {
        pinnedTier = t;
        quality.pin(t);
        applyQuality();
      },
      quality(p) {
        pinnedTier = null;
        quality.pin(null);
        quality.pinProfile(p === null ? null : profileOf(p));
        applyQuality();
      },
      pause(on) {
        paused = on;
      },
      seek,
      address,
      capture(type = 'image/png', q?: number) {
        resize();
        text.flush(textPpu());
        post.setTime(time);
        // Temporal passes converge: the same instant rendered with the jitter sequence restarted,
        // each history the exact mean of its subframes (engine/gfx/temporal.ts). Scenes without
        // them render once, as before.
        const clock = gfx.temporal;
        if (captureLive) {
          render(); // one more live frame: histories carry on
          return canvas.toDataURL(type, q);
        }
        try {
          clock.beginConverge(0);
          render();
          const n = captureFrames ?? clock.needed;
          for (let i = 1; i < n; i++) {
            clock.beginConverge(i);
            render();
          }
        } finally {
          clock.endConverge();
        }
        // same task as the draw: the drawing buffer is still intact
        return canvas.toDataURL(type, q);
      },
      temporal(o) {
        if (o?.scale !== undefined) gfx.temporal.scaleOverride = o.scale;
        if (o?.frames !== undefined) captureFrames = o.frames;
        if (o?.live !== undefined) captureLive = o.live;
        return { scale: gfx.temporal.scaleOverride, frames: captureFrames, live: captureLive, frame: gfx.temporal.frame };
      },
      measure(frames) {
        if (!prof.active) throw new Error('debug.measure: start the profiler first (debug.profile(true))');
        resize();
        prof.poll(); // free room for this batch (the live loop may be paused and not polling)
        let n = 0;
        // Up to the profiler's room: the rest of the batch waits for results to arrive.
        while (n < frames && prof.room) {
          const t0 = performance.now();
          prof.beginFrame();
          text.flush(textPpu());
          post.setTime(time);
          render();
          const cpuMs = performance.now() - t0;
          if (prof.timed) {
            prof.endFrame(cpuMs, 0);
            // Hand the frame's commands to the GPU now, as a presented frame would be: without it a
            // batch of draw-call-heavy frames piles up in one task and times inflate.
            gfx.gl.flush();
          } else {
            // No timer queries (Firefox, some drivers): wait for the GPU and take the wall time.
            gfx.gl.finish();
            prof.endFrame(cpuMs, 0, performance.now() - t0);
          }
          n++;
        }
        return n;
      },
      profile(on, opts) {
        prof.poll();
        if (on !== undefined) prof.enable(on, opts);
        const g = glstats;
        return {
          profiling: prof.active,
          timer: prof.timed,
          inFlight: prof.inFlight,
          frames: prof.report(),
          memory: {
            gl: g ? { textures: g.textures, renderbuffers: g.renderbuffers, buffers: g.buffers, total: g.textures + g.renderbuffers + g.buffers } : null,
            targets: gfx.stats(),
          },
          startup: { ...startup },
        };
      },
      worlds: (index) => (hosts[index] ? worldsOf(hosts[index]) : []),
      state() {
        const r = th.run;
        const h = r ? r.to : hosts[Math.max(0, cur)]!;
        return {
          address: address(),
          paused,
          frozen: th.frozen,
          handoffs: th.handoffs,
          time,
          scene: { index: h.index, id: h.def.id, beat: h.state.beat, beats: h.state.n, t: h.state.since[h.state.beat]! },
          transition: r ? { name: r.def.id, from: r.from.def.id, to: r.to.def.id, q: r.q, dur: r.dur, reverse: r.reverse } : null,
          quality: quality.info(),
          tiers: quality.tiers.length,
          pinned: pinnedTier,
          ladder: quality.knobs,
          used: (['scale', 'detail', 'particles', 'lodBias', 'shadows', 'shadowSize', 'raymarch', 'bloomLevels', 'dof', 'mb', 'ao', 'volume', 'taa'] as Knob[]).filter((k) => quality.used(k)),
          memory: { bytes: mem.bytes || memBytes(), budget: quality.current.memory, tight: mem.tight, floor: quality.memFloor },
          targets: gfx.stats(),
          audio: audio.state(),
          ui: { thumbs: thumbs.size, presenter: ui?.connected ?? false, modal: ui?.modal ?? false, fallback: stills !== null },
          scenes: hosts.map((x) => ({
            id: x.def.id,
            title: x.def.title ?? x.def.id,
            beats: x.def.beats.map((_, b) => beatLen(x, b)),
            enter: refName(x.def.enter ?? defaultTransition),
            back: refName(th.reverseRef(x.def.enter ?? defaultTransition) ?? x.def.enter ?? defaultTransition),
            cost: cost.get(x.index) ?? null,
            tier: ((t) => (t === null ? null : Math.max(t, sceneSettled(x.index))))(quality.plan(sceneCost(x.index), sceneFloor(x.index))),
          })),
        };
      },
    },
    dispose() {
      stopLoop();
      detachInput();
      releaseAwake();
      clearTimeout(lostTimer);
      stills?.close();
      ui?.dispose();
      thumbs.dispose();
      motionQuery?.removeEventListener('change', applyMotion);
      window.removeEventListener('resize', resize);
      window.removeEventListener('hashchange', onHash);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      for (const h of hosts) h.dispose();
      audio.dispose();
      registry.dispose();
      text.dispose();
      post.dispose();
      events.clear();
      gfx.dispose();
    },
  };
  // Dev builds, or any build opened with ?debug (captures and visual tests drive built files).
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) {
    (window as unknown as { __deck: Deck }).__deck = deck;
  }
  if (import.meta.env.DEV) {
    const { mountHud } = await import('../dev/hud');
    mountHud(deck, { show: new URLSearchParams(location.search).has('dev') });
  }
  return deck;
}
