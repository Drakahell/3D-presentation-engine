// Scene contract and the host that runs one scene inside the deck.
import type { BedRef, MusicLevels, PlayOptions, SoundRef, VoiceParams } from '../audio/engine';
import type { Gfx, RenderTarget } from '../gfx/gfx';
import type { Post, PostSystem } from '../gfx/post';
import type { View } from '../gfx/view';
import { createFx, type Fx } from '../fx/fx';
import { worldsOf } from '../gfx/owned';
import { checkHandoff, type HandoffInfo, type HandoffKind, type HandoffProvider, type Handoffs, type HandoffValues } from '../fx/handoff';
import type { TransitionRef } from '../fx/transition';
import type { Text, TextSystem } from '../text/text';
import { createState, resetState, stepBeats, type BeatDef, type Cue, type PointerState, type SceneState } from './beats';
import { hashString, rng } from './math';

export interface ScenePointerEvent {
  type: 'down' | 'move' | 'up';
  /** Logical stage coordinates. */
  x: number;
  y: number;
}

export interface SceneContext {
  /** Gfx whose targets belong to this scene (parked when it is far away). */
  gfx: Gfx;
  view: View;
  /** Text blocks created here are disposed with the scene. */
  text: Text;
  /** Post chains (bloom, tonemap, grade, grain…) whose targets belong to the scene. */
  post: Post;
  /** Transition-style GPU helpers (blur, mips, ping-pong) whose targets belong to the scene. */
  fx: Fx;
  /** Deterministic random stream, seeded by scene id (+ optional salt). */
  rng(salt?: number): () => number;
  /**
   * Sounds from code: `play` for interaction (pointer), `when` and `voice` for
   * sounds that follow the animation (call them from `update`). Beat-timed
   * one-shots belong in cues, looping beds in `SceneDef.audio`.
   */
  audio: SceneAudio;
}

export interface WhenOptions extends PlayOptions {
  /** Also fire while the scene plays backwards (going back a beat; default false). */
  back?: boolean;
}

export interface SceneAudio {
  /** Play a sound now (ignored during seeks, captures, before the first gesture and while muted). */
  play(sound: SoundRef, opts?: PlayOptions): void;
  /**
   * An animation event: plays `sound` the frame `on` turns true (and re-arms
   * when it turns false). Call it every update with the condition, e.g.
   * `audio.when('impact', s.at(2) > 1.4, 'thud')` or a distance crossing a
   * threshold. Arriving at a pose (entering, going back, seeking) only notes the
   * condition: a sound plays only for a change the audience watches happen.
   */
  when(key: string, on: boolean, sound: SoundRef, opts?: WhenOptions): void;
  /**
   * A voice that follows the animation: a looping sound whose gain, rate (pitch),
   * pan and low-pass cutoff are set this frame. Call it every update while it should
   * sound; when the scene stops asking it fades out. Mixed by the scene's share of
   * the screen, like beds (keys are per scene).
   */
  voice(key: string, sound: string, params?: VoiceParams): void;
}

export interface SceneInstance {
  /** Heavy async preparation; runs once, before the first render. */
  init?(): void | Promise<void>;
  /** Scene becomes the target of navigation (state already reset). */
  enter?(s: SceneState): void;
  /** Scene has fully left the screen. */
  exit?(s: SceneState): void;
  /** Logic only, no drawing. */
  update?(s: SceneState): void;
  /** Draw the finished, display-referred frame into `out`. */
  render(out: RenderTarget, s: SceneState): void;
  /** Render size changed (window, DPR or dynamic resolution; targets are already resized). */
  resize?(): void;
  /**
   * The WebGL context was lost and restored: every GPU resource is re-created
   * empty. Redraw anything rendered only once (baked textures, simulation state).
   */
  restore?(): void | Promise<void>;
  /** Return true to consume the event (a click then does not advance). */
  pointer?(e: ScenePointerEvent, s: SceneState): boolean | void;
  /**
   * Data for transitions (focus point, mask, palette…), asked for lazily
   * during a transition frame, after this scene rendered. See engine/fx/handoff.ts.
   */
  handoff?: HandoffProvider;
  dispose?(): void;
}

export interface SceneDef {
  id: string;
  title?: string;
  /** Transition that brings this scene on screen (default: deck default). */
  enter?: TransitionRef;
  beats: BeatDef[];
  /** Speaker notes per beat. */
  notes?: string[];
  /**
   * Beds (looping sounds) mixed in while the scene is on screen, crossfaded by
   * transitions; `music`: levels of the deck's score layers (AudioOptions.score),
   * numbers or functions of the state, so layers can come in beat by beat.
   */
  audio?: { bed?: BedRef | readonly BedRef[]; music?: MusicLevels };
  /**
   * Quality hints. The deck picks each scene's tier from its own measured cost;
   * `tier` is the best tier the scene is ever shown at (a floor, e.g. 2 for a
   * raymarch that does not need full resolution); `cost` is its GPU ms at full
   * resolution and detail, used until it is measured (warm: 'near' or false).
   */
  quality?: { tier?: number; cost?: number };
  create(ctx: SceneContext): SceneInstance;
}

export interface HostDeps {
  gfx: Gfx;
  view: View;
  text: TextSystem;
  post: PostSystem;
  pointer: PointerState;
  audio: { play(sound: SoundRef, opts?: PlayOptions): void; quiet(): boolean };
  onCue(scene: SceneHost, beat: number, cue: Cue): void;
}

export class SceneHost {
  readonly state: SceneState;
  inst: SceneInstance | null = null;
  parked = false;
  private initPromise: Promise<void> | null = null;
  private failed = false;
  private readonly gfx: Gfx;
  private readonly text: ReturnType<TextSystem['scoped']>;
  private readonly post: ReturnType<PostSystem['scoped']>;
  private readonly fx: Fx;
  private readonly handoffWarned = new Set<string>();
  /** The scene's beds as a list (empty: none). */
  readonly beds: readonly BedRef[];
  /** Voices its last update asked for (SceneAudio.voice). */
  readonly voices = new Map<string, { use: string } & VoiceParams>();
  /** Last seen condition per `when` key; absent: not seen since the scene was posed. */
  private readonly edges = new Map<string, boolean>();
  private readonly audio: SceneAudio;

  constructor(
    readonly def: SceneDef,
    readonly index: number,
    private readonly deps: HostDeps,
  ) {
    this.gfx = deps.gfx.scoped(this, `scene ${def.id}`);
    const g = this.gfx;
    this.state = createState(def.beats, deps.pointer, { profile: () => g.profile, use: (k) => g.use(k) });
    this.text = deps.text.scoped();
    this.post = deps.post.scoped(this.gfx);
    this.fx = createFx(this.gfx, deps.view);
    const bed = def.audio?.bed;
    this.beds = bed === undefined ? [] : typeof bed === 'string' || !Array.isArray(bed) ? [bed as BedRef] : bed;
    const a = deps.audio;
    this.audio = {
      play: (sound, o) => a.play(sound, o),
      when: (key, on, sound, o) => {
        const was = this.edges.get(key);
        this.edges.set(key, on);
        if (!on || was !== false || a.quiet()) return;
        if (this.state.dir < 0 && !o?.back) return;
        a.play(sound, o);
      },
      voice: (key, sound, p) => void this.voices.set(key, { use: sound, ...p }),
    };
  }

  /** The scene was put at a pose: `when` conditions are noted afresh, voices asked for again. */
  private posed(): void {
    this.edges.clear();
    this.voices.clear();
  }

  get ready(): boolean {
    return this.inst !== null;
  }

  init(): Promise<void> {
    this.initPromise ??= (async () => {
      const seed = hashString(this.def.id);
      const inst = this.def.create({
        gfx: this.gfx,
        view: this.deps.view,
        text: this.text,
        post: this.post,
        fx: this.fx,
        rng: (salt = 0) => rng(seed ^ Math.imul(salt + 1, 0x9e3779b1)),
        audio: this.audio,
      });
      await inst.init?.();
      this.inst = inst;
    })();
    return this.initPromise;
  }

  park(parked: boolean): void {
    if (!this.ready || this.parked === parked) return;
    this.parked = parked;
    this.gfx.park(this, parked);
    if (!parked) this.inst!.resize?.();
  }

  /**
   * Warm-up: run update + render once per beat (each beat complete) so every
   * program and target the scene uses exists before it is shown. Leaves the
   * scene reset to beat 0. `beforeRender` runs between update and render,
   * `afterRender(beat)` once the beat's frame is in `out` (thumbnails).
   */
  warm(out: RenderTarget, beforeRender: () => void, afterRender?: (beat: number) => void): void {
    if (!this.inst) return;
    for (let b = 0; b < this.state.n; b++) {
      resetState(this.state, b, true);
      this.guard('update', () => this.inst!.update?.(this.state));
      beforeRender();
      this.render(out);
      if (!this.failed) afterRender?.(b);
    }
    resetState(this.state, 0, false);
    this.posed();
  }

  /** Put the scene at `beat` (complete) and run its update, without cues. */
  pose(beat: number): void {
    if (!this.inst) return;
    resetState(this.state, beat, true);
    this.posed();
    this.guard('update', () => this.inst!.update?.(this.state));
  }

  async restore(): Promise<void> {
    if (!this.inst?.restore) return;
    try {
      await this.inst.restore();
    } catch (err) {
      this.failed = true;
      console.error(`[deck] scene "${this.def.id}" restore failed`, err);
    }
  }

  reset(beat: number, fillCurrent: boolean): void {
    resetState(this.state, beat, fillCurrent);
    this.posed();
  }

  step(dt: number): void {
    if (!this.inst) return;
    stepBeats(this.state, this.def.beats, dt, (beat, cue) => this.deps.onCue(this, beat, cue));
    this.voices.clear();
    this.guard('update', () => this.inst!.update?.(this.state));
  }

  render(out: RenderTarget): void {
    if (!this.inst || this.failed) {
      this.deps.gfx.clear(out);
      return;
    }
    const prof = this.deps.gfx.profiler;
    prof.push(`scene:${this.def.id}`);
    this.guard('render', () => this.inst!.render(out, this.state));
    prof.pop();
    if (this.failed) this.deps.gfx.clear(out);
  }

  /**
   * The scene's handoff of `kind`, or null. A failing provider is logged once
   * per kind and then treated as absent; the scene itself keeps running.
   */
  handoff<K extends HandoffKind>(kind: K, info: HandoffInfo): HandoffValues[K] | null {
    const provider = this.inst?.handoff;
    const fn = provider?.[kind] as ((s: SceneState, i: HandoffInfo) => Handoffs[K] | null | undefined) | undefined;
    if (!this.inst || this.failed || this.parked || this.handoffWarned.has(kind)) return null;
    // Given without a provider: the camera of the scene's first world, the linear image of its post chain.
    // A provider for the kind (even one returning null) replaces this.
    const auto = (): Handoffs[K] | null => {
      if (kind === 'camera') {
        const w = worldsOf(this)[0];
        return w ? ({ world: w } as Handoffs[K]) : null;
      }
      if (kind === 'hdr') return this.post.last() as Handoffs[K] | null;
      return null;
    };
    try {
      const v = fn ? fn.call(provider, this.state, info) : auto();
      return v ? checkHandoff(kind, v) : null;
    } catch (err) {
      this.handoffWarned.add(kind);
      console.warn(`[deck] scene "${this.def.id}" handoff "${kind}" failed; transitions use their fallback`, err);
      return null;
    }
  }

  dispose(): void {
    this.inst?.dispose?.();
    this.inst = null;
    this.text.dispose();
    this.post.dispose();
    this.fx.dispose();
  }

  /** A failing scene is logged once and then shown as black; the deck keeps running. */
  private guard(what: string, fn: () => void): void {
    if (this.failed) return;
    try {
      fn();
    } catch (err) {
      this.failed = true;
      console.error(`[deck] scene "${this.def.id}" ${what} failed`, err);
    }
  }
}
