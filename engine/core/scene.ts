// Scene contract and the host that runs one scene inside the deck.
import type { Gfx, RenderTarget } from '../gfx/gfx';
import type { View } from '../gfx/view';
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
  /** Deterministic random stream, seeded by scene id (+ optional salt). */
  rng(salt?: number): () => number;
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
  /** Drawing buffer changed size (targets are already resized). */
  resize?(): void;
  /** Return true to consume the event (a click then does not advance). */
  pointer?(e: ScenePointerEvent, s: SceneState): boolean | void;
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
  create(ctx: SceneContext): SceneInstance;
}

export interface HostDeps {
  gfx: Gfx;
  view: View;
  text: TextSystem;
  pointer: PointerState;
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

  constructor(
    readonly def: SceneDef,
    readonly index: number,
    private readonly deps: HostDeps,
  ) {
    this.state = createState(def.beats, deps.pointer);
    this.gfx = deps.gfx.scoped(this);
    this.text = deps.text.scoped();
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
        rng: (salt = 0) => rng(seed ^ Math.imul(salt + 1, 0x9e3779b1)),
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

  reset(beat: number, fillCurrent: boolean): void {
    resetState(this.state, beat, fillCurrent);
  }

  step(dt: number): void {
    if (!this.inst) return;
    stepBeats(this.state, this.def.beats, dt, (beat, cue) => this.deps.onCue(this, beat, cue));
    this.guard('update', () => this.inst!.update?.(this.state));
  }

  render(out: RenderTarget): void {
    if (!this.inst || this.failed) {
      this.deps.gfx.clear(out);
      return;
    }
    this.guard('render', () => this.inst!.render(out, this.state));
    if (this.failed) this.deps.gfx.clear(out);
  }

  dispose(): void {
    this.inst?.dispose?.();
    this.inst = null;
    this.text.dispose();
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
