// Full screen on the right monitor, and keeping the display awake.
//
// F with the presenter window on the same monitor as the show (the usual start:
// both on the laptop) sends the show full screen to another monitor through the
// Window Management API (Chrome, Edge). The first time the browser asks for
// permission; if that question used up the key press, F once more does it.
// Without the API, permission or a second monitor, F is plain full screen.
import type { ScreenBox } from './link';

interface ScreenDetailed extends Screen {
  readonly left: number;
  readonly top: number;
  readonly isPrimary: boolean;
  readonly label: string;
}
interface ScreenDetails {
  readonly screens: readonly ScreenDetailed[];
  readonly currentScreen: ScreenDetailed;
}
type WindowWithScreens = Window & { getScreenDetails?: () => Promise<ScreenDetails> };

let details: ScreenDetails | null = null;

const inside = (s: ScreenDetailed, x: number, y: number) => x >= s.left && x < s.left + s.width && y >= s.top && y < s.top + s.height;

/** The monitor to fill: another one than the presenter's, when the presenter shares the show's. */
function pick(d: ScreenDetails, presenter: ScreenBox | null): ScreenDetailed | null {
  if (!presenter || d.screens.length < 2) return null;
  const cx = presenter.x + presenter.w / 2;
  const cy = presenter.y + presenter.h / 2;
  if (!inside(d.currentScreen, cx, cy)) return null; // already apart: fill the show's own monitor
  const others = d.screens.filter((s) => s !== d.currentScreen && !inside(s, cx, cy));
  others.sort((a, b) => Number(a.isPrimary) - Number(b.isPrimary) || b.width * b.height - a.width * a.height);
  return others[0] ?? null;
}

/**
 * Toggle full screen. `presenter`: where a presenter window is (null: none).
 * `say` reports what happened when it is not the obvious.
 */
export async function toggleFullscreen(presenter: ScreenBox | null, say: (msg: string) => void): Promise<void> {
  if (document.fullscreenElement) {
    await document.exitFullscreen().catch(() => {});
    return;
  }
  const el = document.documentElement;
  const w = window as WindowWithScreens;
  const extended = (screen as Screen & { isExtended?: boolean }).isExtended === true;
  if (presenter && extended && w.getScreenDetails) {
    if (!details) {
      try {
        details = await w.getScreenDetails();
      } catch {
        details = null; // permission refused: plain full screen below
      }
    }
    const target = details ? pick(details, presenter) : null;
    if (target) {
      try {
        await el.requestFullscreen({ screen: target } as FullscreenOptions);
        return;
      } catch {
        say(`Press F again to go full screen on ${target.label || 'the other screen'}`);
        return;
      }
    }
  }
  await el.requestFullscreen().catch(() => say('Full screen was refused by the browser'));
}

/** Keep the display from dimming while the show is visible. Returns release(). */
export function keepAwake(): () => void {
  const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } };
  if (!nav.wakeLock) return () => {};
  let lock: { release(): Promise<void> } | null = null;
  let stopped = false;
  const take = () => {
    if (stopped || document.visibilityState !== 'visible' || lock) return;
    nav.wakeLock!.request('screen')
      .then((l) => {
        lock = l;
        (l as unknown as EventTarget).addEventListener?.('release', () => (lock = null));
        if (stopped) void l.release();
      })
      .catch(() => {}); // not allowed here (no gesture yet, battery saver): try on the next visibility change
  };
  const onVis = () => take();
  document.addEventListener('visibilitychange', onVis);
  // Some browsers grant it only after a gesture.
  window.addEventListener('pointerdown', onVis, { capture: true });
  window.addEventListener('keydown', onVis, { capture: true });
  take();
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('pointerdown', onVis, { capture: true });
    window.removeEventListener('keydown', onVis, { capture: true });
    void lock?.release();
  };
}
