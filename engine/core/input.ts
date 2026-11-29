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
  /** Forwarded pointer event in logical coordinates; true = consumed by the scene. */
  pointer(e: ScenePointerEvent): boolean;
  toLogical(clientX: number, clientY: number): [number, number];
}

const NEXT = new Set(['ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter']);
const PREV = new Set(['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace']);
const SWIPE = 50;
const TAP = 12;
const TAP_MS = 600;
const IDLE_MS = 2500;

export function attachInput(canvas: HTMLCanvasElement, t: InputTarget): () => void {
  const off: (() => void)[] = [];
  const on = <K extends keyof WindowEventMap>(el: Window | HTMLElement, type: K, fn: (e: WindowEventMap[K]) => void) => {
    el.addEventListener(type, fn as EventListener);
    off.push(() => el.removeEventListener(type, fn as EventListener));
  };

  on(window, 'keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // keys typed into form controls or dev tools (HUD sliders, selects) are theirs
    if (e.target instanceof Element && e.target.closest('input, select, textarea, button, [data-deck-hud]')) return;
    const k = e.key;
    if (NEXT.has(k)) {
      e.preventDefault();
      if (!e.repeat) t.advance();
    } else if (PREV.has(k)) {
      e.preventDefault();
      if (!e.repeat) t.back();
    } else if (k === 'Home') t.first();
    else if (k === 'End') t.last();
    else if (k === 'f' || k === 'F') {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen().catch(() => {});
    } else if (k === 'a' || k === 'A') t.toggleAuto();
    else if (k === '.' || k === 'b' || k === 'B') t.toggleBlack();
    else if (k === 'm' || k === 'M') t.toggleMute();
  });

  let downX = 0;
  let downY = 0;
  let downAt = 0;
  let captured = false;

  on(canvas, 'pointerdown', (e) => {
    downX = e.clientX;
    downY = e.clientY;
    downAt = performance.now();
    const [x, y] = t.toLogical(e.clientX, e.clientY);
    captured = t.pointer({ type: 'down', x, y });
    if (captured) canvas.setPointerCapture(e.pointerId);
  });
  on(window, 'pointermove', (e) => {
    const [x, y] = t.toLogical(e.clientX, e.clientY);
    t.pointer({ type: 'move', x, y });
  });
  on(canvas, 'pointerup', (e) => {
    const [x, y] = t.toLogical(e.clientX, e.clientY);
    const wasCaptured = captured;
    captured = false;
    t.pointer({ type: 'up', x, y });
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
  on(canvas, 'contextmenu', (e) => {
    e.preventDefault();
    t.back();
  });

  // Hide the cursor while the presenter is not moving the mouse.
  let idle = 0;
  const wake = () => {
    canvas.style.cursor = '';
    clearTimeout(idle);
    idle = window.setTimeout(() => (canvas.style.cursor = 'none'), IDLE_MS);
  };
  on(window, 'pointermove', wake);
  wake();
  off.push(() => clearTimeout(idle));

  return () => off.forEach((f) => f());
}
