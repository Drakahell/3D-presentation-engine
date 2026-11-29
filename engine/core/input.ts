// Keyboard, pointer and swipe input mapped to deck actions.
import type { ScenePointerEvent } from './scene';

export interface InputTarget {
  advance(): void;
  back(): void;
  first(): void;
  last(): void;
  toggleAuto(): void;
  toggleBlack(): void;
  toggleMute(): void;
  toggleFullscreen(): void;
  /** O: slide overview. */
  toggleOverview?(): void;
  /** H or ?: key help. */
  toggleHelp?(): void;
  /** P: presenter window. */
  openPresenter?(): void;
  /** N: speaker notes (still-image fallback). */
  toggleNotes?(): void;
  /** Forwarded pointer event in logical coordinates; true = consumed by the scene. */
  pointer?(e: ScenePointerEvent): boolean;
  toLogical?(clientX: number, clientY: number): [number, number];
}

export const NEXT_KEYS: ReadonlySet<string> = new Set(['ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter']);
export const PREV_KEYS: ReadonlySet<string> = new Set(['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace']);
const SWIPE = 50;
const TAP = 12;
const TAP_MS = 600;
const IDLE_MS = 2500;

/** Keys typed into form controls or dev tools (HUD sliders, selects) are theirs. */
export function ownKey(e: KeyboardEvent): boolean {
  return e.target instanceof Element && e.target.closest('input, select, textarea, button, [data-deck-hud]') !== null;
}

/** Map a key to a deck action; true when it was one. Shared by the show, the presenter window and the still-image fallback. */
export function routeKey(e: KeyboardEvent, t: InputTarget): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  const k = e.key;
  if (NEXT_KEYS.has(k)) {
    e.preventDefault();
    if (!e.repeat) t.advance();
  } else if (PREV_KEYS.has(k)) {
    e.preventDefault();
    if (!e.repeat) t.back();
  } else if (k === 'Home') t.first();
  else if (k === 'End') t.last();
  else if (k === 'f' || k === 'F') t.toggleFullscreen();
  else if (k === 'a' || k === 'A') t.toggleAuto();
  else if (k === '.' || k === 'b' || k === 'B') t.toggleBlack();
  else if (k === 'm' || k === 'M') t.toggleMute();
  else if ((k === 'o' || k === 'O') && t.toggleOverview) t.toggleOverview();
  else if ((k === 'h' || k === 'H' || k === '?') && t.toggleHelp) t.toggleHelp();
  else if ((k === 'p' || k === 'P') && t.openPresenter) t.openPresenter();
  else if ((k === 'n' || k === 'N') && t.toggleNotes) t.toggleNotes();
  else return false;
  return true;
}

export function attachInput(surface: HTMLElement, t: InputTarget): () => void {
  const off: (() => void)[] = [];
  const on = <K extends keyof WindowEventMap>(el: Window | HTMLElement, type: K, fn: (e: WindowEventMap[K]) => void) => {
    el.addEventListener(type, fn as EventListener);
    off.push(() => el.removeEventListener(type, fn as EventListener));
  };

  on(window, 'keydown', (e) => {
    if (!ownKey(e)) routeKey(e, t);
  });

  let downX = 0;
  let downY = 0;
  let downAt = 0;
  let captured = false;
  const logical = (e: PointerEvent): [number, number] => t.toLogical?.(e.clientX, e.clientY) ?? [e.clientX, e.clientY];
  const forward = (type: ScenePointerEvent['type'], e: PointerEvent) => {
    const [x, y] = logical(e);
    return t.pointer?.({ type, x, y }) === true;
  };

  on(surface, 'pointerdown', (e) => {
    downX = e.clientX;
    downY = e.clientY;
    downAt = performance.now();
    captured = forward('down', e);
    if (captured) surface.setPointerCapture(e.pointerId);
  });
  on(window, 'pointermove', (e) => void forward('move', e));
  on(surface, 'pointerup', (e) => {
    const wasCaptured = captured;
    captured = false;
    forward('up', e);
    if (wasCaptured || e.button === 2) return;
    const dx = e.clientX - downX;
    const dy = e.clientY - downY;
    if (Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) t.advance();
      else t.back();
    } else if (Math.abs(dx) < TAP && Math.abs(dy) < TAP && performance.now() - downAt < TAP_MS) {
      t.advance();
    }
  });
  on(surface, 'contextmenu', (e) => {
    e.preventDefault();
    t.back();
  });

  // Hide the cursor while the presenter is not moving the mouse.
  let idle = 0;
  const wake = () => {
    surface.style.cursor = '';
    clearTimeout(idle);
    idle = window.setTimeout(() => (surface.style.cursor = 'none'), IDLE_MS);
  };
  on(window, 'pointermove', wake);
  wake();
  off.push(() => clearTimeout(idle));

  return () => off.forEach((f) => f());
}
