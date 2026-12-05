// TransitionHost: runs one transition between two scenes. Resolves the
// definition (and its reverse mode), keeps time and hurry, orders A/B, drives
// the scenes' linked enter/exit, prepares what the transition needs (mipmapped
// or linear copies) and hands it the scenes' handoff data.
//
// Memory: targets of a transition (its own and its fx helpers', plus the
// host's prepared A/B copies) are parked (2x2) whenever that transition is
// not running, so a heavy effect costs memory only during its run.
import type { SceneState } from '../core/beats';
import { clamp, remap } from '../core/math';
import type { SceneHost } from '../core/scene';
import type { Gfx, RenderTarget } from '../gfx/gfx';
import type { View } from '../gfx/view';
import { createFx, type Fx } from './fx';
import type { HandoffKind, HandoffReader, HandoffValues, Side } from './handoff';
import {
  TransitionRegistry,
  type TransitionDef,
  type TransitionInstance,
  type TransitionParams,
  type TransitionRef,
  type Window,
} from './transition';

const HURRY = 3.5;
const FULL: Window = [0, 1];

export interface Run {
  /** Scene leaving / arriving (time order). */
  from: SceneHost;
  to: SceneHost;
  def: TransitionDef;
  inst: TransitionInstance;
  params: TransitionParams;
  reverse: boolean;
  /** 'mirror': deck order with p = 1 - q going back; 'own': time order. */
  mode: 'mirror' | 'own';
  t: number;
  dur: number;
  speed: number;
  /** Time progress 0..1. */
  q: number;
}

export class TransitionHost {
  run: Run | null = null;
  /** Hold the run at this q (debug scrubbing); null = play. */
  frozen: number | null = null;
  /** false: every handoff reads as absent (to check fallbacks). */
  handoffs = true;
  private readonly reader: HandoffReader;
  private sides: [SceneHost, SceneHost] | null = null;
  private readonly cache = new Map<string, unknown>();
  private readonly fx: Fx;
  /** Transitions whose targets are currently full size. */
  private readonly awake = new Set<TransitionDef>();

  constructor(
    readonly registry: TransitionRegistry,
    private readonly gfx: Gfx,
    view: View,
  ) {
    this.fx = createFx(gfx.scoped(this, 'transitions'), view);
    const host = this;
    this.reader = {
      get<K extends HandoffKind>(kind: K, side: Side): HandoffValues[K] | null {
        const r = host.run;
        const sides = host.sides;
        if (!host.handoffs || !sides) return null;
        const key = `${kind}:${side}`;
        if (host.cache.has(key)) return host.cache.get(key) as HandoffValues[K] | null;
        const scene = sides[side === 'a' ? 0 : 1];
        const role = r ? (scene === r.from ? 'from' : 'to') : side === 'a' ? 'from' : 'to';
        const v = scene.handoff(kind, { role, transition: r?.def.id ?? '' });
        host.cache.set(key, v);
        return v;
      },
      first(kind, ...sides) {
        for (const side of sides.length ? sides : (['a', 'b'] as Side[])) {
          const value = this.get(kind, side);
          if (value) return { value, side };
        }
        return null;
      },
    };
  }

  /** Resolve `ref` (with the reverse mode when going back) and start a run. Does not touch the scenes. */
  begin(from: SceneHost, to: SceneHost, reverse: boolean, ref: TransitionRef): Run {
    let { def, inst, params } = this.registry.resolve(ref);
    let mode: Run['mode'] = 'mirror';
    if (reverse) {
      const rv = def.reverse ?? 'mirror';
      if (rv === 'own') mode = 'own';
      else if (rv !== 'mirror') {
        ({ def, inst, params } = this.registry.resolve(rv));
        mode = def.reverse === 'own' ? 'own' : 'mirror';
      }
    }
    const base = typeof def.dur === 'function' ? def.dur({ params, reverse }) : def.dur;
    const dur = Math.max(0, base * (reverse ? (def.reverseScale ?? 0.55) : 1));
    this.run = { from, to, def, inst, params, reverse, mode, t: 0, dur, speed: 1, q: dur > 0 ? 0 : 1 };
    this.wake(def);
    inst.start?.({ reverse, params, dur });
    return this.run;
  }

  /** The ref used going back from a scene entered with `ref`, when it differs ('fade', { use }…); else null. */
  reverseRef(ref: TransitionRef): TransitionRef | null {
    const rv = this.registry.def(ref).reverse ?? 'mirror';
    return rv === 'mirror' || rv === 'own' ? null : rv;
  }

  /** Full-size targets for `def` (and the host's A/B copies); every other transition parked. */
  private wake(def: TransitionDef): void {
    for (const d of this.awake) if (d !== def) this.gfx.park(d, true);
    this.awake.clear();
    this.awake.add(def);
    this.gfx.park(def, false);
    this.gfx.park(this, false);
  }

  /** Park every transition's targets (nothing running). */
  sleep(): void {
    for (const d of this.awake) this.gfx.park(d, true);
    this.awake.clear();
    this.gfx.park(this, true);
  }

  hurry(): void {
    if (this.run) this.run.speed = this.run.def.hurry ?? HURRY;
  }

  /** [scene in A, scene in B, p] */
  ordered(r: Run): [SceneHost, SceneHost, number] {
    if (r.reverse && r.mode === 'mirror') return [r.to, r.from, 1 - r.q];
    return [r.from, r.to, r.q];
  }

  /** Advance time, drive linked enter/exit, step both scenes. True when the run is over. */
  update(dt: number): boolean {
    const r = this.run;
    if (!r) return false;
    if (this.frozen !== null) r.t = this.frozen * r.dur;
    else r.t += dt * r.speed;
    r.q = r.dur > 0 ? clamp(r.t / r.dur) : 1;
    const [a, b, p] = this.ordered(r);
    const linked = r.def.linked ?? true;
    if (linked) {
      const w = typeof linked === 'object' ? linked : {};
      // In deck order: A exits as p grows, B enters (going back both run backwards).
      a.state.exit = remap(p, ...(w.exit ?? FULL));
      b.state.enter = remap(p, ...(w.enter ?? FULL));
      // The scene in A is on screen at p = 0; in 'own' reverse A is the one leaving,
      // so the roles hold in both modes.
      a.state.enter = 1;
      b.state.exit = 0;
    }
    a.step(dt);
    b.step(dt);
    return r.q >= 1 && this.frozen === null;
  }

  /** End the run: scenes back at rest, the leaving one told it left. */
  finish(): Run | null {
    const r = this.run;
    if (!r) return null;
    this.run = null;
    for (const h of [r.from, r.to]) {
      h.state.enter = 1;
      h.state.exit = 0;
    }
    try {
      r.inst.end?.();
    } catch (err) {
      console.error(`[deck] transition "${r.def.id}" end failed`, err);
    }
    this.sleep();
    try {
      r.from.inst?.exit?.(r.from.state);
    } catch (err) {
      console.error(`[deck] scene "${r.from.def.id}" exit failed`, err);
    }
    return r;
  }

  /** Render both scenes and the transition; returns the target to present. */
  render(A: RenderTarget, B: RenderTarget, OUT: RenderTarget, time: number, dt: number): RenderTarget {
    const r = this.run!;
    const [a, b, p] = this.ordered(r);
    const t = { p, q: r.q, reverse: r.reverse, time, dt };
    if (r.inst.before) {
      this.sides = [a, b];
      this.cache.clear();
      try {
        r.inst.before({ ...t, params: r.params, a: a.state, b: b.state, ida: a.def.id, idb: b.def.id, handoff: this.reader });
      } catch (err) {
        console.error(`[deck] transition "${r.def.id}" before failed`, err);
      } finally {
        this.sides = null;
      }
    }
    a.render(A);
    b.render(B);
    this.draw(r.def, r.inst, r.params, A, B, OUT, t, a, b);
    return OUT;
  }

  /**
   * Warm-up: render a transition once at p = 0.5 between two scenes (already
   * rendered into A and B), with handoffs on (compiles what the scenes' providers
   * and the transition's handoff path use) and then off (the fallback path).
   * The scenes may be the same one.
   */
  warm(ref: TransitionRef, A: RenderTarget, B: RenderTarget, OUT: RenderTarget, a: SceneHost, b: SceneHost, time: number): void {
    const { def, inst, params } = this.registry.resolve(ref);
    const on = this.handoffs;
    this.wake(def);
    try {
      for (const handoffs of [true, false]) {
        this.handoffs = handoffs;
        inst.start?.({ reverse: false, params, dur: typeof def.dur === 'number' ? def.dur : 1 });
        try {
          this.draw(def, inst, params, A, B, OUT, { p: 0.5, q: 0.5, reverse: false, time, dt: 0 }, a, b);
        } finally {
          inst.end?.();
        }
      }
    } finally {
      this.handoffs = on;
      if (this.run) this.wake(this.run.def);
      else this.sleep();
    }
  }

  private draw(
    def: TransitionDef,
    inst: TransitionInstance,
    params: TransitionParams,
    A: RenderTarget,
    B: RenderTarget,
    out: RenderTarget,
    t: { p: number; q: number; reverse: boolean; time: number; dt: number },
    a: SceneHost,
    b: SceneHost,
  ): void {
    // Popped in the finally below; a throwing prepare leaves it to the next frame's reset.
    this.gfx.profiler.push(`transition:${def.id}`);
    const needs = def.needs ?? [];
    const mips = needs.includes('mips');
    const linear = needs.includes('linear');
    if (mips || linear) {
      const key = `${mips ? 'm' : ''}${linear ? 'l' : ''}`;
      A = this.fx.prepare(A, { mips, linear, slot: `A:${key}` });
      B = this.fx.prepare(B, { mips, linear, slot: `B:${key}` });
    }
    this.sides = [a, b];
    this.cache.clear();
    try {
      inst.render({
        A,
        B,
        out,
        ...t,
        params,
        a: a.state as SceneState,
        b: b.state as SceneState,
        ida: a.def.id,
        idb: b.def.id,
        handoff: this.reader,
      });
    } finally {
      this.gfx.profiler.pop();
      this.sides = null;
      this.cache.clear();
    }
  }
}
