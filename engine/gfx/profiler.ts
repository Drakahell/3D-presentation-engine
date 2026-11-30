// Frame profiler (off by default; deck.debug.profile(true), the HUD or the benchmark
// turn it on): GPU time per labelled section, CPU time per frame and draw counters.
//
// WebGL timer queries cannot nest, so a frame is cut into consecutive segments:
// push(label) closes the running segment and opens one for the label, pop()
// closes it and reopens its parent. Each segment's time is the section's SELF
// time; a section's inclusive time is the sum over its subtree. Segment times
// add up to the whole frame (nothing between them is unmeasured).
//
// Paths join labels with ' > ': 'scene:sun > world', 'transition:warp > blur'.
// Results arrive a few frames late (queries are read back when available).
// Without EXT_disjoint_timer_query_webgl2 section GPU times are null; frames
// rendered by deck.debug.measure() then carry the wall time of render + gl.finish()
// as their GPU time (gpuSource 'finish': coarser, includes the CPU submission).
// The rest (CPU, counters) always works.
import type { WebGLRenderer } from 'three';
import type { GlStats } from './glstats';

export interface SectionStats {
  path: string;
  /** Depth in the tree (0 = top level). */
  depth: number;
  /** Mean per frame, ms (null without a GPU timer). */
  selfMs: number | null;
  totalMs: number | null;
  /** Mean per frame, inclusive of children. */
  calls: number;
  triangles: number;
  points: number;
  instances: number;
}

export interface Distribution {
  median: number;
  p95: number;
  mean: number;
}

export interface ProfileReport {
  frames: number;
  /** CPU ms of the deck's frame function (update, render submission). */
  cpu: Distribution;
  /** GPU ms of the whole frame (sum of segments); null when not measured. */
  gpu: Distribution | null;
  /** Where `gpu` comes from: timer queries, or render + gl.finish() wall time (no timer). */
  gpuSource: 'timer' | 'finish' | null;
  /** Real interval between frames, ms (vsync-bound). */
  interval: Distribution;
  fps: number;
  /** Medians per frame. */
  calls: number;
  triangles: number;
  points: number;
  instances: number;
  sections: SectionStats[];
}

interface Counters {
  calls: number;
  triangles: number;
  points: number;
  instances: number;
}

interface Segment extends Counters {
  path: string;
  query: WebGLQuery | null;
}

interface Pending {
  segs: Segment[];
  cpuMs: number;
  intervalMs: number;
  /** Wall time of render + gl.finish() (only without a timer). */
  finishMs: number | null;
  /** A disjoint event (clock change, preemption) was reported while its queries were in flight. */
  disjoint: boolean;
}

interface Done extends Counters {
  cpuMs: number;
  intervalMs: number;
  gpuMs: number | null;
  finish: boolean;
  sections: Map<string, Counters & { ms: number }>;
}

const ROOT = '(frame)';
const MAX_FRAMES = 600;
/** Frames whose queries are still unread; past this, new frames go unmeasured until the GPU catches up. */
const MAX_PENDING = 64;
/** A timer with no result this long after the first timed frame is taken as broken. */
const DEAD_TIMER_MS = 3000;

type TimerExt = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };

export class Profiler {
  private on = false;
  private manualOnly = false;
  private ext: TimerExt | null = null;
  private inFrame = false;
  private stack: string[] = [];
  private segs: Segment[] = [];
  private cur: Segment | null = null;
  private base: Counters = { calls: 0, triangles: 0, points: 0, instances: 0 };
  private pending: Pending[] = [];
  private free: WebGLQuery[] = [];
  private done: Done[] = [];
  /** First-seen order of paths (tree order for the report). */
  private order = new Map<string, number>();
  /** GPU totals of frames completed since the last takeGpu(). */
  private fresh: number[] = [];
  /** A timer result has ever arrived / when the first timed frame was queued (dead-timer check). */
  private delivered = false;
  private firstQueued = -1;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly renderer: WebGLRenderer,
    private readonly glstats: GlStats | null,
  ) {
    this.restore();
  }

  get active(): boolean {
    return this.on;
  }

  /** GPU timer available (else GPU times are null). */
  get timed(): boolean {
    return this.ext !== null;
  }

  restore(): void {
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExt | null;
    this.delivered = false;
    this.firstQueued = -1;
    this.pending = [];
    this.free = [];
    this.inFrame = false;
    this.cur = null;
  }

  /**
   * Start (clears collected frames and drops unread ones from before) or stop
   * collecting (keeps them; frames still in flight arrive through poll()).
   * `manual`: only frames rendered by deck.debug.measure() are profiled, and the
   * live loop renders nothing meanwhile (benchmarks: back-to-back frames keep the
   * GPU at working clocks, and nothing else competes for it).
   */
  enable(on: boolean, opts: { manual?: boolean } = {}): void {
    if (on) {
      for (const f of this.pending) this.recycle(f);
      this.pending = [];
      this.reset();
    }
    this.on = on;
    this.manualOnly = on && (opts.manual ?? false);
    this.renderer.info.autoReset = !on;
  }

  /** Live frames should not be profiled (manual mode). */
  get manual(): boolean {
    return this.manualOnly;
  }

  /** Room for another measured frame (results of earlier ones not all read yet). */
  get room(): boolean {
    return this.pending.length < MAX_PENDING;
  }

  /** Measured frames whose GPU results are not read yet. */
  get inFlight(): number {
    return this.pending.length;
  }

  reset(): void {
    this.done = [];
    this.order.clear();
    this.fresh = [];
  }

  beginFrame(): void {
    // A GPU several frames behind (uncapped frame rate): measure fewer frames rather than
    // throw away results that are about to arrive.
    if (!this.on || this.pending.length >= MAX_PENDING) return;
    this.renderer.info.reset();
    this.inFrame = true;
    this.stack = [];
    this.segs = [];
    this.open(ROOT);
  }

  /**
   * `cpuMs`: the frame function's own time; `intervalMs`: time since the previous frame;
   * `finishMs`: render + gl.finish() wall time, the GPU time when there is no timer.
   */
  endFrame(cpuMs: number, intervalMs: number, finishMs: number | null = null): void {
    if (!this.inFrame) return;
    this.close();
    this.inFrame = false;
    this.pending.push({ segs: this.segs, cpuMs, intervalMs, finishMs: this.ext ? null : finishMs, disjoint: false });
    if (this.firstQueued < 0) this.firstQueued = performance.now();
  }

  push(label: string): void {
    if (!this.inFrame) return;
    const top = this.stack[this.stack.length - 1];
    const path = top ? `${top} > ${label}` : label;
    this.stack.push(path);
    this.close();
    this.open(path);
  }

  pop(): void {
    if (!this.inFrame || !this.stack.length) return;
    this.stack.pop();
    this.close();
    this.open(this.stack[this.stack.length - 1] ?? ROOT);
  }

  /** Run `fn` as a section (no-op wrapper when the profiler is off). */
  section<T>(label: string, fn: () => T): T {
    if (!this.inFrame) return fn();
    this.push(label);
    try {
      return fn();
    } finally {
      this.pop();
    }
  }

  /** Read back finished frames. Call once per frame. */
  poll(): void {
    // Some implementations expose the timer but never deliver a result (SwiftShader):
    // nothing in 3 s after the first timed frame means it is dead; go on without it.
    if (this.ext && !this.delivered && this.pending.length && this.firstQueued >= 0 && performance.now() - this.firstQueued > DEAD_TIMER_MS) {
      for (const f of this.pending) for (const sg of f.segs) if (sg.query) this.gl.deleteQuery(sg.query);
      for (const q of this.free) this.gl.deleteQuery(q);
      for (const f of this.pending) for (const sg of f.segs) sg.query = null;
      this.free = [];
      this.ext = null;
      console.warn('[profiler] GPU timer queries never complete here; GPU times fall back to gl.finish() in debug.measure()');
    }
    const { gl, ext } = this;
    // The disjoint flag clears when read and covers every query in flight: read it once.
    if (ext && this.pending.length && (gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean)) {
      for (const f of this.pending) f.disjoint = true;
    }
    while (this.pending.length) {
      const f = this.pending[0]!;
      const last = f.segs[f.segs.length - 1]?.query;
      if (ext && last && !gl.getQueryParameter(last, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      if (ext) this.delivered = true;
      const disjoint = !ext || f.disjoint;
      const sections = new Map<string, Counters & { ms: number }>();
      let gpu = 0;
      const total: Counters = { calls: 0, triangles: 0, points: 0, instances: 0 };
      for (const s of f.segs) {
        const ms = s.query && !disjoint ? (gl.getQueryParameter(s.query, gl.QUERY_RESULT) as number) / 1e6 : 0;
        gpu += ms;
        let e = sections.get(s.path);
        if (!e) {
          sections.set(s.path, (e = { ms: 0, calls: 0, triangles: 0, points: 0, instances: 0 }));
          if (!this.order.has(s.path)) this.order.set(s.path, this.order.size);
        }
        e.ms += ms;
        e.calls += s.calls;
        e.triangles += s.triangles;
        e.points += s.points;
        e.instances += s.instances;
        total.calls += s.calls;
        total.triangles += s.triangles;
        total.points += s.points;
        total.instances += s.instances;
      }
      this.recycle(f);
      const gpuMs = ext ? (disjoint ? null : gpu) : f.finishMs;
      if (gpuMs !== null) this.fresh.push(gpuMs);
      this.done.push({ ...total, cpuMs: f.cpuMs, intervalMs: f.intervalMs, gpuMs, finish: !ext, sections });
      if (this.done.length > MAX_FRAMES) this.done.shift();
    }
  }

  /** GPU ms of frames finished since the last call (for the quality controller). */
  takeGpu(): number[] {
    const r = this.fresh;
    this.fresh = [];
    return r;
  }

  report(): ProfileReport | null {
    const fr = this.done;
    if (!fr.length) return null;
    const n = fr.length;
    const gpuFrames = fr.filter((f) => f.gpuMs !== null);
    const paths = [...this.order.keys()].sort((a, b) => this.order.get(a)! - this.order.get(b)!);
    // children directly after their parent: sort by the path's components in first-seen order
    const rank = (p: string) =>
      p
        .split(' > ')
        .map((_, i, parts) => String(this.order.get(parts.slice(0, i + 1).join(' > ')) ?? 1e6).padStart(7, '0'))
        .join('/');
    paths.sort((a, b) => (rank(a) < rank(b) ? -1 : 1));
    const sections: SectionStats[] = paths.map((path) => {
      let self = 0;
      let total = 0;
      const c: Counters = { calls: 0, triangles: 0, points: 0, instances: 0 };
      for (const f of fr) {
        for (const [p, s] of f.sections) {
          const inside = p === path || p.startsWith(`${path} > `);
          if (!inside) continue;
          total += s.ms;
          if (p === path) self += s.ms;
          c.calls += s.calls;
          c.triangles += s.triangles;
          c.points += s.points;
          c.instances += s.instances;
        }
      }
      const gn = gpuFrames.filter((f) => !f.finish).length; // sections are timed by queries only
      return {
        path,
        depth: path.split(' > ').length - 1,
        selfMs: gn ? self / gn : null,
        totalMs: gn ? total / gn : null,
        calls: c.calls / n,
        triangles: c.triangles / n,
        points: c.points / n,
        instances: c.instances / n,
      };
    });
    const interval = dist(fr.map((f) => f.intervalMs).filter((x) => x > 0));
    return {
      frames: n,
      cpu: dist(fr.map((f) => f.cpuMs)),
      gpu: gpuFrames.length ? dist(gpuFrames.map((f) => f.gpuMs!)) : null,
      gpuSource: gpuFrames.length ? (gpuFrames[0]!.finish ? 'finish' : 'timer') : null,
      interval,
      fps: interval.median > 0 ? 1000 / interval.median : 0,
      calls: dist(fr.map((f) => f.calls)).median,
      triangles: dist(fr.map((f) => f.triangles)).median,
      points: dist(fr.map((f) => f.points)).median,
      instances: dist(fr.map((f) => f.instances)).median,
      sections,
    };
  }

  private counters(): Counters {
    const r = this.renderer.info.render;
    return { calls: r.calls, triangles: r.triangles, points: r.points, instances: this.glstats?.instances ?? 0 };
  }

  private open(path: string): void {
    let query: WebGLQuery | null = null;
    if (this.ext) {
      query = this.free.pop() ?? this.gl.createQuery();
      if (query) this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    }
    this.base = this.counters();
    this.cur = { path, query, calls: 0, triangles: 0, points: 0, instances: 0 };
  }

  private close(): void {
    const s = this.cur;
    if (!s) return;
    if (s.query && this.ext) this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    const c = this.counters();
    s.calls = c.calls - this.base.calls;
    s.triangles = c.triangles - this.base.triangles;
    s.points = c.points - this.base.points;
    s.instances = c.instances - this.base.instances;
    this.segs.push(s);
    this.cur = null;
  }

  private recycle(f: Pending): void {
    for (const s of f.segs) if (s.query) this.free.push(s.query);
  }
}

function dist(values: number[]): Distribution {
  if (!values.length) return { median: 0, p95: 0, mean: 0 };
  const b = Float64Array.from(values).sort();
  let sum = 0;
  for (const v of b) sum += v;
  return { median: b[b.length >> 1]!, p95: b[Math.min(b.length - 1, Math.floor(b.length * 0.95))]!, mean: sum / b.length };
}
