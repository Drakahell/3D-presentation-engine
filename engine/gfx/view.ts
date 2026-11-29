// Logical stage: a 1920x1080 safe frame that always fits the screen. On other
// aspect ratios the visible area extends beyond it (x0 < 0 or y0 < 0).
// Coordinates are y-down, like CSS.
import { OrthographicCamera } from 'three';

export const STAGE_W = 1920;
export const STAGE_H = 1080;

export interface View {
  /** Visible bounds in logical units. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Visible size in logical units. */
  w: number;
  h: number;
  /** Pixels per logical unit. */
  ppu: number;
  /** Orthographic camera over the visible area (y-down; use DoubleSide materials). */
  readonly camera: OrthographicCamera;
  resize(pixelWidth: number, pixelHeight: number): void;
  /** Client (CSS pixel) position -> logical position. */
  fromClient(clientX: number, clientY: number, rect: DOMRect): [number, number];
}

export function createView(): View {
  const camera = new OrthographicCamera(0, STAGE_W, 0, STAGE_H, -100, 100);
  const v: View = {
    x0: 0,
    y0: 0,
    x1: STAGE_W,
    y1: STAGE_H,
    w: STAGE_W,
    h: STAGE_H,
    ppu: 1,
    camera,
    resize(pw, ph) {
      const s = Math.min(pw / STAGE_W, ph / STAGE_H);
      v.ppu = s;
      v.w = pw / s;
      v.h = ph / s;
      v.x0 = (STAGE_W - v.w) / 2;
      v.y0 = (STAGE_H - v.h) / 2;
      v.x1 = v.x0 + v.w;
      v.y1 = v.y0 + v.h;
      camera.left = v.x0;
      camera.right = v.x1;
      camera.top = v.y0;
      camera.bottom = v.y1;
      camera.updateProjectionMatrix();
    },
    fromClient(cx, cy, rect) {
      return [v.x0 + ((cx - rect.left) / rect.width) * v.w, v.y0 + ((cy - rect.top) / rect.height) * v.h];
    },
  };
  return v;
}
