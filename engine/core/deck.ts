// The deck: owns scenes, transitions, navigation and the frame graph.
//
//   no transition:  scene.render(A)                                   -> present(A)
//   transition:     early.render(A), late.render(B), T.render(A,B,p)   -> present(OUT)
//
// "early"/"late" are deck order, so a transition played backwards sees the
// same A and B with p running 1 -> 0.
import { builtinTransitions } from '../fx/builtin';
import { TransitionRegistry, type TransitionDef, type TransitionInstance, type TransitionParams, type TransitionRef } from '../fx/transition';
import { createContext, createGfx, type Gfx } from '../gfx/gfx';
import { createView, type View } from '../gfx/view';
import type { FontOptions } from '../text/fonts';
import { createText, type Text } from '../text/text';
import { showFallback } from '../ui/fallback';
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
}

export interface DeckEvents {
  move: DeckInfo;
  'transition:start': { from: string; to: string; name: string; reverse: boolean; dur: number };
  'transition:end': { from: string; to: string; name: string };
  cue: { scene: string; beat: number; emit: string; data?: unknown };
  auto: boolean;
  black: boolean;
}

export interface Deck {
  readonly events: Emitter<DeckEvents>;
  readonly gfx: Gfx;
  readonly view: View;
  readonly text: Text;
  advance(): void;
  back(): void;
  /** Go to a scene (id or index) at a beat, with a fade. */
  jump(target: string | number, beat?: number): Promise<void>;
  setAuto(on: boolean): void;
  toggleBlack(): void;
  info(): DeckInfo;
  /** Development hooks; the stage-5 scrubber builds on these. */
  readonly debug: {
    /** Hold the running (and any next) transition at p (0..1); null releases it. */
    freeze(p: number | null): void;
    /** Run logic for `seconds` in fixed 1/60 s steps (deterministic; for captures and tests). */
    step(seconds: number): void;
  };
  dispose(): void;
}

interface Active {
  from: number;
  to: number;
  def: TransitionDef;
  inst: TransitionInstance;
  params: TransitionParams;
  t: number;
  dur: number;
  speed: number;
  reverse: boolean;
  linked: boolean;
  p: number;
}

interface GoOptions {
  reverse?: boolean;
  beat?: number;
  use?: TransitionRef;
}

const NO_WEBGL2 =
  'This presentation needs WebGL 2. Open it in a current Chrome, Edge, Safari or Firefox on a computer.';
/** Speed-up applied to a running transition when the presenter presses again. */
const HURRY = 3.5;
const DEFAULT_HOLD = 3;
const HASH = /^#([^/]+)(?:\/(\d+))?$/;

export async function createDeck(opts: DeckOptions): Promise<Deck | null> {
  const { canvas, scenes, maxDpr = 2 } = opts;
  if (!scenes.length) throw new Error('deck has no scenes');
  const ids = new Set<string>();
  for (const s of scenes) {
    if (ids.has(s.id)) throw new Error(`duplicate scene id "${s.id}"`);
    if (s.id.includes('/')) throw new Error(`scene id "${s.id}" must not contain "/"`);
    ids.add(s.id);
  }

  const gl = createContext(canvas);
  if (!gl) {
    showFallback(NO_WEBGL2);
    return null;
  }

  const gfx = createGfx(canvas, gl);
  const view = createView();
  const events = new Emitter<DeckEvents>();
  const text = createText(gfx, view, opts.fonts);
  const registry = new TransitionRegistry([...builtinTransitions, ...(opts.transitions ?? [])], { gfx, view, text });
  const defaultTransition: TransitionRef = opts.defaultTransition ?? 'fade';
  const pointer: PointerState = { x: 960, y: 540, down: false };

  const hosts = scenes.map(
    (def, i) =>
      new SceneHost(def, i, {
        gfx,
        view,
        text,
        pointer,
        onCue: (h, beat, cue) => events.emit('cue', { scene: h.def.id, beat, emit: cue.emit, data: cue.data }),
      }),
  );

  // Deck-owned targets (never parked). Half float keeps precision for the final dither.
  const A = gfx.target({ type: 'half' });
  const B = gfx.target({ type: 'half' });
  const OUT = gfx.target({ type: 'half' });

  let cur = -1;
  let trans: Active | null = null;
  let queued = false;
  let busy = false;
  let auto = false;
  let black = 0;
  let blackTarget = 0;
  let time = 0;
  let frozen: number | null = null;

  // ---------- sizing ----------
  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const w = Math.max(2, Math.round((canvas.clientWidth || window.innerWidth) * dpr));
    const h = Math.max(2, Math.round((canvas.clientHeight || window.innerHeight) * dpr));
    if (w === gfx.size.x && h === gfx.size.y) return;
    gfx.resize(w, h);
    view.resize(w, h);
    for (const host of hosts) if (host.ready && !host.parked) host.inst!.resize?.();
  };

  // ---------- info / bookkeeping ----------
  const info = (): DeckInfo => {
    const h = hosts[trans ? trans.to : Math.max(0, cur)]!;
    return {
      index: h.index,
      id: h.def.id,
      title: h.def.title ?? h.def.id,
      beat: h.state.beat,
      beats: h.state.n,
      count: hosts.length,
      notes: h.def.notes?.[h.state.beat] ?? '',
      transitioning: trans !== null,
      auto,
    };
  };

  const writeHash = () => {
    if (opts.hash === false) return;
    const i = info();
    const hash = `#${i.id}${i.beat ? `/${i.beat + 1}` : ''}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
  };

  const updateParking = () => {
    for (const h of hosts) {
      const keep = Math.abs(h.index - cur) <= 1 || (trans !== null && (h.index === trans.from || h.index === trans.to));
      h.park(!keep);
    }
  };

  const prewarm = () => {
    for (const d of [1, -1]) {
      const h = hosts[cur + d];
      if (!h || h.ready) continue;
      window.setTimeout(() => {
        h.init()
          .then(() => h.park(Math.abs(h.index - cur) > 1))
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
  /** [earlier host, later host, p in deck order] */
  const ordered = (t: Active): [SceneHost, SceneHost, number] => {
    const from = hosts[t.from]!;
    const to = hosts[t.to]!;
    return t.reverse ? [to, from, 1 - t.p] : [from, to, t.p];
  };

  const complete = (runQueued: boolean) => {
    const t = trans;
    if (!t) return;
    trans = null;
    const from = hosts[t.from]!;
    const to = hosts[t.to]!;
    from.state.exit = 0;
    from.state.enter = 1;
    to.state.enter = 1;
    to.state.exit = 0;
    try {
      from.inst?.exit?.(from.state);
    } catch (err) {
      console.error(`[deck] scene "${from.def.id}" exit failed`, err);
    }
    cur = t.to;
    events.emit('transition:end', { from: from.def.id, to: to.def.id, name: t.def.id });
    moved();
    const again = runQueued && queued;
    queued = false;
    if (again) advance();
  };

  async function go(to: number, { reverse = false, beat = 0, use }: GoOptions = {}): Promise<void> {
    if (busy || to === cur || to < 0 || to >= hosts.length) return;
    busy = true;
    try {
      if (trans) complete(false);
      if (to === cur) return;
      const next = hosts[to]!;
      await next.init();
      next.park(false);
      next.reset(beat, reverse);
      next.inst!.enter?.(next.state);

      if (cur < 0) {
        cur = to;
        moved();
        return;
      }

      const ref = use ?? (reverse ? hosts[cur]!.def.enter : next.def.enter) ?? defaultTransition;
      const { def, inst, params } = registry.resolve(ref);
      const dur = def.dur * (reverse ? (def.reverseScale ?? 0.55) : 1);
      trans = { from: cur, to, def, inst, params, t: 0, dur, speed: 1, reverse, linked: def.linked ?? true, p: 0 };
      inst.start?.({ reverse, params });
      events.emit('transition:start', { from: hosts[cur]!.def.id, to: next.def.id, name: def.id, reverse, dur });
      if (dur <= 0) {
        trans.p = 1;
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
  function advance(): void {
    if (busy) return;
    if (trans) {
      trans.speed = HURRY;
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
    if (trans) {
      trans.speed = HURRY;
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
    if (trans) complete(false);
    const b = clamp(Math.round(beat), 0, h.state.n - 1);
    if (idx === cur) {
      h.reset(b, false);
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

  function toggleBlack(): void {
    blackTarget = blackTarget ? 0 : 1;
    events.emit('black', blackTarget === 1);
  }

  // ---------- frame ----------
  const autoStep = () => {
    const h = hosts[cur]!;
    const s = h.state;
    const b = h.def.beats[s.beat]!;
    if (s.since[s.beat]! <= (b.delay ?? 0) + b.dur + (b.hold ?? DEFAULT_HOLD)) return;
    if (cur === hosts.length - 1 && s.beat === s.n - 1) setAuto(false);
    else advance();
  };

  const update = (dt: number) => {
    time += dt;
    black += (blackTarget - black) * (1 - Math.exp(-dt * 8));
    if (Math.abs(black - blackTarget) < 1e-3) black = blackTarget;
    if (trans) {
      if (frozen !== null) trans.t = frozen * trans.dur;
      else trans.t += dt * trans.speed;
      trans.p = clamp(trans.t / trans.dur);
      const [early, late, p] = ordered(trans);
      if (trans.linked) {
        early.state.exit = p;
        late.state.enter = p;
      }
      early.step(dt);
      late.step(dt);
      if (trans.p >= 1 && frozen === null) complete(true);
    } else if (cur >= 0) {
      hosts[cur]!.step(dt);
      if (auto) autoStep();
    }
  };

  const render = () => {
    if (cur < 0) return;
    let src = A;
    if (trans) {
      const [early, late, p] = ordered(trans);
      early.render(A);
      late.render(B);
      trans.inst.render({ A, B, out: OUT, p, time, params: trans.params, a: early.state, b: late.state });
      src = OUT;
    } else {
      hosts[cur]!.render(A);
    }
    gfx.present(src, { time, black });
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

  await text.fonts.ready();
  const start = opts.hash !== false ? fromHash() : null;
  await go(start?.idx ?? 0, { beat: start?.beat ?? 0 });

  const stopLoop = startLoop((dt) => {
    resize();
    update(dt);
    text.flush();
    render();
  });

  const detachInput =
    opts.input === false
      ? () => {}
      : attachInput(canvas, {
          advance,
          back,
          first: () => void jump(0),
          last: () => void jump(hosts.length - 1),
          toggleAuto: () => setAuto(!auto),
          toggleBlack,
          toLogical: (cx, cy) => view.fromClient(cx, cy, canvas.getBoundingClientRect()),
          pointer(e) {
            pointer.x = e.x;
            pointer.y = e.y;
            if (e.type === 'down') pointer.down = true;
            if (e.type === 'up') pointer.down = false;
            const h = hosts[cur];
            if (trans || !h?.inst?.pointer) return false;
            try {
              return h.inst.pointer(e, h.state) === true;
            } catch (err) {
              console.error(`[deck] scene "${h.def.id}" pointer failed`, err);
              return false;
            }
          },
        });

  // Full resource recovery arrives with stage 3; until then reload on restore.
  const onLost = (e: Event) => {
    e.preventDefault();
    stopLoop();
  };
  const onRestored = () => location.reload();
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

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
    info,
    debug: {
      freeze(p) {
        frozen = p === null ? null : clamp(p);
      },
      step(seconds) {
        // flush per step: each step is a frame, so text poses restart from rest
        for (let t = 0; t < seconds - 1e-9; t += 1 / 60) {
          update(Math.min(1 / 60, seconds - t));
          text.flush();
        }
      },
    },
    dispose() {
      stopLoop();
      detachInput();
      window.removeEventListener('resize', resize);
      window.removeEventListener('hashchange', onHash);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      for (const h of hosts) h.dispose();
      registry.dispose();
      text.dispose();
      events.clear();
      gfx.dispose();
    },
  };
  if (import.meta.env.DEV) (window as unknown as { __deck: Deck }).__deck = deck;
  return deck;
}
