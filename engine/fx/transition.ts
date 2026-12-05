// Transition contract and registry.
//
// A transition receives both scenes already rendered and writes the mix to
// `out`. By default (reverse: 'mirror') A is the earlier scene in deck order,
// B the later one, and p runs 0 -> 1 going forward and 1 -> 0 going back, so
// one implementation covers both directions. With reverse: 'own' going back
// is a forward run of its own: A is the scene leaving, B the one arriving,
// p 0 -> 1, `reverse` true.
import type { SoundRef, TransitionAudio } from '../audio/engine';
import type { SceneState } from '../core/beats';
import type { Gfx, RenderTarget } from '../gfx/gfx';
import type { View } from '../gfx/view';
import type { Text } from '../text/text';
import type { Fx } from './fx';
import type { HandoffKind, HandoffReader } from './handoff';

export type TransitionParams = Record<string, unknown>;

/** How a scene names the transition that brings it on screen. */
export type TransitionRef = string | { use: string; params?: TransitionParams };

/**
 * What a transition needs prepared:
 * - 'mips': A and B arrive as mipmapped copies (textureLod for blur, shrinking);
 * - 'linear': A and B arrive in linear light (half float); write display-referred `out` yourself;
 * - 'handoff:<kind>': documents (and warms) the handoff it reads; it must still work without it.
 */
export type TransitionNeed = 'mips' | 'linear' | `handoff:${HandoffKind}`;

export interface TransitionContext {
  gfx: Gfx;
  view: View;
  text: Text;
  /** Helpers whose targets belong to this transition. */
  fx: Fx;
}

export interface TransitionFrame {
  /** Earlier scene in deck order ('own' reverse: the scene leaving). */
  A: RenderTarget;
  /** Later scene in deck order ('own' reverse: the scene arriving). */
  B: RenderTarget;
  out: RenderTarget;
  /** 0 = only A, 1 = only B. */
  p: number;
  /** Progress in time, 0 -> 1 in both directions. */
  q: number;
  /** Navigation goes backwards. */
  reverse: boolean;
  /** Deck time in seconds. */
  time: number;
  dt: number;
  /** Definition defaults merged with the scene's ref params. */
  params: TransitionParams;
  /** States of the scenes in A and B. */
  a: SceneState;
  b: SceneState;
  /** Scene ids in A and B. */
  ida: string;
  idb: string;
  /** Data the scenes give (see engine/fx/handoff.ts); null = use a fallback. */
  handoff: HandoffReader;
}

/** What `before` sees: the frame without its images (the scenes have not rendered yet). */
export type BeforeFrame = Omit<TransitionFrame, 'A' | 'B' | 'out'>;

export interface StartInfo {
  reverse: boolean;
  params: TransitionParams;
  /** Seconds this run lasts (before any hurry). */
  dur: number;
}

export interface TransitionInstance {
  start?(info: StartInfo): void;
  /**
   * Every frame of a run, after the scenes' logic and before they render:
   * steer their cameras here (`handoff.get('camera', side).world.steer(pose)`),
   * so A and B arrive already drawn from the transition's viewpoint.
   */
  before?(frame: BeforeFrame): void;
  render(frame: TransitionFrame): void;
  /** The run finished (or was cut short). */
  end?(): void;
  /** WebGL context restored: GPU resources are empty again (see SceneInstance.restore). */
  restore?(): void;
  dispose?(): void;
}

/** Window of p (deck order) over which a scene's exit / enter runs 0 -> 1. */
export type Window = readonly [number, number];

export interface TransitionDef {
  id: string;
  /** Seconds forward (0 = instant cut), or computed from the params. */
  dur: number | ((info: { params: TransitionParams; reverse: boolean }) => number);
  /** Duration multiplier when playing backwards (default 0.55). */
  reverseScale?: number;
  /**
   * Going back: 'mirror' (default) replays with p 1 -> 0; 'own' runs forward
   * with A = leaving scene; a ref ('fade', { use, params }) uses another transition.
   */
  reverse?: 'mirror' | 'own' | TransitionRef;
  /**
   * Drive the scenes' exit / enter (default true: both over the whole run).
   * Windows map p: `{ exit: [0, 0.6], enter: [0.4, 1] }`.
   */
  linked?: boolean | { exit?: Window; enter?: Window };
  /**
   * Used instead of this transition when the viewer asked for less motion
   * (prefers-reduced-motion): another ref, or false to keep this one (default 'fade').
   */
  calm?: TransitionRef | false;
  /** Speed-up when the presenter presses again during the run (default 3.5). */
  hurry?: number;
  needs?: readonly TransitionNeed[];
  /** Default params; a scene's ref params override them key by key. */
  params?: TransitionParams;
  /** Sound of a run, kept in step with its time (see engine/audio/engine.ts TransitionAudio). */
  audio?: TransitionAudio | SoundRef;
  create(ctx: TransitionContext): TransitionInstance;
}

export interface ResolvedTransition {
  def: TransitionDef;
  inst: TransitionInstance;
  params: TransitionParams;
}

export class TransitionRegistry {
  private readonly defs = new Map<string, TransitionDef>();
  private readonly insts = new Map<string, TransitionInstance>();
  private readonly fxs: Fx[] = [];
  private readonly warned = new Set<string>();

  constructor(
    defs: TransitionDef[],
    private readonly ctx: { gfx: Gfx; view: View; text: Text; fx: (owner: object) => Fx },
    readonly fallback = 'fade',
  ) {
    for (const d of defs) {
      if (this.defs.has(d.id)) throw new Error(`duplicate transition id "${d.id}"`);
      if (d.id === 'mirror' || d.id === 'own') throw new Error(`"${d.id}" is reserved`);
      this.defs.set(d.id, d);
    }
    if (!this.defs.has(fallback)) throw new Error(`fallback transition "${fallback}" is not registered`);
  }

  has(id: string): boolean {
    return this.defs.has(id);
  }

  /** The definition a ref names (the fallback for unknown names), without creating an instance. */
  def(ref: TransitionRef | undefined): TransitionDef {
    const name = ref === undefined ? this.fallback : typeof ref === 'string' ? ref : ref.use;
    return this.defs.get(name) ?? this.defs.get(this.fallback)!;
  }

  resolve(ref: TransitionRef | undefined): ResolvedTransition {
    const name = ref === undefined ? this.fallback : typeof ref === 'string' ? ref : ref.use;
    let def = this.defs.get(name);
    if (!def) {
      if (!this.warned.has(name)) {
        this.warned.add(name);
        console.warn(`[deck] unknown transition "${name}", using "${this.fallback}"`);
      }
      def = this.defs.get(this.fallback)!;
    }
    const params = { ...def.params, ...(typeof ref === 'object' && def.id === ref.use ? ref.params : undefined) };
    let inst = this.insts.get(def.id);
    if (!inst) {
      const gfx = this.ctx.gfx.scoped(def, `transition ${def.id}`);
      const fx = this.ctx.fx(def);
      this.fxs.push(fx);
      inst = def.create({ gfx, view: this.ctx.view, text: this.ctx.text, fx });
      this.insts.set(def.id, inst);
    }
    return { def, inst, params };
  }

  restore(): void {
    for (const [id, i] of this.insts) {
      try {
        i.restore?.();
      } catch (err) {
        console.error(`[deck] transition "${id}" restore failed`, err);
      }
    }
  }

  dispose(): void {
    for (const i of this.insts.values()) i.dispose?.();
    for (const f of this.fxs) f.dispose();
    this.insts.clear();
  }
}
