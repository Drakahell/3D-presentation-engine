// Transition contract and registry.
//
// A transition receives both scenes already rendered (A = earlier scene in deck
// order, B = later one) and writes the mix to `out`. p runs 0 -> 1 going
// forward and 1 -> 0 going back, so one implementation covers both directions.
import type { SceneState } from '../core/beats';
import type { Gfx, RenderTarget } from '../gfx/gfx';
import type { View } from '../gfx/view';
import type { Text } from '../text/text';

export type TransitionParams = Record<string, unknown>;

/** How a scene names the transition that brings it on screen. */
export type TransitionRef = string | { use: string; params?: TransitionParams };

export interface TransitionContext {
  gfx: Gfx;
  view: View;
  text: Text;
}

export interface TransitionFrame {
  /** Earlier scene (deck order). */
  A: RenderTarget;
  /** Later scene (deck order). */
  B: RenderTarget;
  out: RenderTarget;
  /** 0 = only A, 1 = only B. */
  p: number;
  /** Deck time in seconds. */
  time: number;
  params: TransitionParams;
  /** States of the earlier and later scene. */
  a: SceneState;
  b: SceneState;
}

export interface TransitionInstance {
  start?(info: { reverse: boolean; params: TransitionParams }): void;
  render(frame: TransitionFrame): void;
  /** WebGL context restored: GPU resources are empty again (see SceneInstance.restore). */
  restore?(): void;
  dispose?(): void;
}

export interface TransitionDef {
  id: string;
  /** Seconds forward. 0 = instant cut. */
  dur: number;
  /** Duration multiplier when playing backwards (default 0.55). */
  reverseScale?: number;
  /** Drive scene.enter/exit with p (default true). */
  linked?: boolean;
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
  private readonly warned = new Set<string>();

  constructor(
    defs: TransitionDef[],
    private readonly ctx: TransitionContext,
    private readonly fallback = 'fade',
  ) {
    for (const d of defs) {
      if (this.defs.has(d.id)) throw new Error(`duplicate transition id "${d.id}"`);
      this.defs.set(d.id, d);
    }
    if (!this.defs.has(fallback)) throw new Error(`fallback transition "${fallback}" is not registered`);
  }

  has(id: string): boolean {
    return this.defs.has(id);
  }

  resolve(ref: TransitionRef | undefined): ResolvedTransition {
    const name = ref === undefined ? this.fallback : typeof ref === 'string' ? ref : ref.use;
    const params = typeof ref === 'object' ? (ref.params ?? {}) : {};
    let def = this.defs.get(name);
    if (!def) {
      if (!this.warned.has(name)) {
        this.warned.add(name);
        console.warn(`[deck] unknown transition "${name}", using "${this.fallback}"`);
      }
      def = this.defs.get(this.fallback)!;
    }
    let inst = this.insts.get(def.id);
    if (!inst) {
      inst = def.create({ gfx: this.ctx.gfx.scoped(def), view: this.ctx.view, text: this.ctx.text });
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
    this.insts.clear();
  }
}
