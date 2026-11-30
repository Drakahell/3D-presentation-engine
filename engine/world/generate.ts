// Procedural placement off the main thread.
//
//   const rocks = await generate('clusters', { count: 60_000, clusters: 400, size: [1000, 80, 1000], spread: 40, seed: 7 });
//   set.fill(rocks);
//
// Await it in a scene's init(): the warm-up waits for every scene's init, so
// the buffers exist before the first frame. Results are cached for the page's
// lifetime by (generator, parameters): a scene that is disposed and created
// again, or two scenes asking for the same field, generate once. Buffers from
// the cache are shared — fill() copies them; do not modify them.
//
// generateNow() runs the same generator on the main thread (small fields, or
// where a worker is not available); both give identical numbers.
import { generators, type GeneratorName, type Generators } from './generators';
import type { InstanceBuffers } from './instances';

const cache = new Map<string, Promise<InstanceBuffers>>();
let worker: Worker | null = null;
let broken = false;
let nextId = 1;
const pending = new Map<number, { resolve(b: InstanceBuffers): void; reject(e: Error): void }>();
let idle: ReturnType<typeof setTimeout> | null = null;

/** Run a generator on the main thread (no cache). */
export function generateNow<K extends GeneratorName>(name: K, params: Generators[K]): InstanceBuffers {
  const fn = generators[name] as (p: Generators[K]) => InstanceBuffers;
  if (!fn) throw new Error(`unknown generator "${name}"`);
  return fn(params);
}

let starting: Promise<Worker | null> | null = null;

/** The worker, started on first use (imported then: a deck that never generates does not carry its code). */
function getWorker(): Promise<Worker | null> {
  if (worker || broken) return Promise.resolve(worker);
  starting ??= import('./generate.worker?worker&inline')
    .then(({ default: GenWorker }) => {
      const w = new GenWorker();
      w.onmessage = (e: MessageEvent<{ id: number; buffers?: InstanceBuffers; error?: string }>) => {
        const p = pending.get(e.data.id);
        if (!p) return;
        pending.delete(e.data.id);
        if (e.data.buffers) p.resolve(e.data.buffers);
        else p.reject(new Error(e.data.error ?? 'generator failed'));
        scheduleIdle();
      };
      w.onerror = (e) => {
        e.preventDefault();
        broken = true;
        console.warn('[world] generator worker failed; generating on the main thread', e.message);
        w.terminate();
        worker = null;
        const failed = [...pending.values()];
        pending.clear();
        for (const p of failed) p.reject(new Error('worker failed'));
      };
      worker = w;
      return w;
    })
    .catch((err: unknown) => {
      broken = true;
      console.warn('[world] generator worker unavailable; generating on the main thread', err);
      return null;
    })
    .finally(() => {
      starting = null;
    });
  return starting;
}

/** Stop the worker a while after the last request (it is started again on demand). */
function scheduleIdle(): void {
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => {
    if (pending.size || !worker) return;
    worker.terminate();
    worker = null;
  }, 5000);
}

/** Run a generator in a worker; cached by (name, params). */
export function generate<K extends GeneratorName>(name: K, params: Generators[K]): Promise<InstanceBuffers> {
  const key = `${name}|${JSON.stringify(params)}`;
  let p = cache.get(key);
  if (!p) {
    p = run(name, params);
    cache.set(key, p);
    p.catch(() => cache.delete(key));
  }
  return p;
}

async function run<K extends GeneratorName>(name: K, params: Generators[K]): Promise<InstanceBuffers> {
  const w = await getWorker();
  if (!w) return generateNow(name, params);
  try {
    return await new Promise<InstanceBuffers>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      w.postMessage({ id, name, params });
    });
  } catch (err) {
    if (broken) return generateNow(name, params);
    throw err;
  }
}
