/** Minimal typed event emitter. `on` returns an unsubscribe function. */
export class Emitter<E extends object> {
  private readonly map = new Map<keyof E, Set<(payload: never) => void>>();

  on<K extends keyof E>(type: K, fn: (payload: E[K]) => void): () => void {
    let set = this.map.get(type);
    if (!set) this.map.set(type, (set = new Set()));
    set.add(fn as (payload: never) => void);
    return () => set.delete(fn as (payload: never) => void);
  }

  emit<K extends keyof E>(type: K, payload: E[K]): void {
    const set = this.map.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        (fn as (payload: E[K]) => void)(payload);
      } catch (err) {
        console.error(`[events] "${String(type)}" listener failed`, err);
      }
    }
  }

  clear(): void {
    this.map.clear();
  }
}
