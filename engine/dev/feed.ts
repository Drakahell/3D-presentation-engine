// One frame profiler for every dev panel (the HUD's profile, the inspector's
// graphs): 1 s windows of deck.debug.profile, read and restarted together, so
// two panels never cut each other's windows short. Dev builds only.
import type { Deck, MemoryReport } from '../core/deck';
import type { ProfileReport } from '../gfx/profiler';

export interface ProfileWindow {
  /** performance.now() at the end of the window. */
  at: number;
  frames: ProfileReport;
  memory: MemoryReport;
}

export interface ProfileFeed {
  /** Called after every window; the profiler runs while anyone listens. Returns an unsubscribe function. */
  subscribe(fn: (w: ProfileWindow) => void): () => void;
  /** Recent windows, oldest first (at most HISTORY). */
  readonly history: readonly ProfileWindow[];
}

const HISTORY = 120;
const WINDOW_MS = 1000;
const feeds = new WeakMap<Deck, ProfileFeed>();

export function profileFeed(deck: Deck): ProfileFeed {
  let feed = feeds.get(deck);
  if (feed) return feed;
  const subs = new Set<(w: ProfileWindow) => void>();
  const history: ProfileWindow[] = [];
  let timer = 0;
  const tick = () => {
    const p = deck.debug.profile();
    deck.debug.profile(true); // the next window
    if (!p.frames) return;
    history.push({ at: performance.now(), frames: p.frames, memory: p.memory });
    if (history.length > HISTORY) history.shift();
    for (const fn of [...subs]) fn(history[history.length - 1]!);
  };
  feed = {
    history,
    subscribe(fn) {
      subs.add(fn);
      if (subs.size === 1) {
        deck.debug.profile(true);
        timer = window.setInterval(tick, WINDOW_MS);
      }
      return () => {
        if (!subs.delete(fn) || subs.size) return;
        clearInterval(timer);
        deck.debug.profile(false);
      };
    },
  };
  feeds.set(deck, feed);
  return feed;
}
