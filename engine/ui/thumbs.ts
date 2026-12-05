// Runtime thumbnails: while the deck warms up every scene is rendered at the end
// of each beat anyway; that frame is box-filtered into a small 8-bit target,
// read back and encoded as JPEG. The overview, the presenter window and the
// context-loss fallback use them, so a deck needs no exported images.
//
// Keys are `<scene index>/<beat>` (0-based beat). Only the 1920x1080 safe
// frame is kept, whatever the window's aspect ratio.
import type { Gfx, Pass, RenderTarget } from '../gfx/gfx';
import { STAGE_H, STAGE_W, type View } from '../gfx/view';
import thumbFrag from './shaders/thumb.glsl';

export const THUMB_W = 320;
export const THUMB_H = 180;

export const thumbKey = (scene: number, beat: number) => `${scene}/${beat}`;

export class Thumbs {
  private readonly blobs = new Map<string, Blob>();
  private readonly urls = new Map<string, string>();
  private readonly pending = new Set<string>();
  private readonly listeners = new Set<(key: string, blob: Blob) => void>();
  private readonly target: RenderTarget;
  private readonly pass: Pass;
  private readonly pixels = new Uint8Array(THUMB_W * THUMB_H * 4);
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D | null;
  /** Milliseconds spent on the main thread (filter, read-back, encode call). */
  ms = 0;

  constructor(
    private readonly gfx: Gfx,
    private readonly view: View,
  ) {
    this.target = gfx.target({ width: THUMB_W, height: THUMB_H, label: 'thumbnail' });
    this.pass = gfx.pass(thumbFrag, { tSrc: null, uRect: [0, 0, 1, 1], uTap: [0, 0] });
    this.canvas.width = THUMB_W;
    this.canvas.height = THUMB_H;
    this.ctx = this.canvas.getContext('2d');
  }

  has(key: string): boolean {
    return this.blobs.has(key) || this.pending.has(key);
  }

  /** Object URL of a finished thumbnail, or null. */
  url(key: string): string | null {
    return this.urls.get(key) ?? null;
  }

  get size(): number {
    return this.blobs.size;
  }

  entries(): [string, Blob][] {
    return [...this.blobs];
  }

  /** Called for each thumbnail once it is encoded. Returns unsubscribe. */
  onAdd(fn: (key: string, blob: Blob) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Thumbnail of `src` (a display-referred frame at the render size) under `key`, unless it has one. */
  capture(src: RenderTarget, key: string): void {
    // a window minimised or hidden while loading renders tiny frames: wait for a real one
    if (this.has(key) || !this.ctx || src.width < THUMB_W / 2 || src.height < THUMB_H / 2) return;
    const t0 = performance.now();
    const v = this.view;
    const w = STAGE_W / v.w;
    const h = STAGE_H / v.h;
    const u = this.pass.uniforms;
    u.tSrc!.value = src.texture;
    u.uRect!.value = [-v.x0 / v.w, -v.y0 / v.h, w, h];
    u.uTap!.value = [w / THUMB_W / 4, h / THUMB_H / 4];
    this.pass.render(this.target);
    this.gfx.renderer.readRenderTargetPixels(this.target, 0, 0, THUMB_W, THUMB_H, this.pixels);
    const img = this.ctx.createImageData(THUMB_W, THUMB_H);
    const row = THUMB_W * 4;
    for (let y = 0; y < THUMB_H; y++) img.data.set(this.pixels.subarray((THUMB_H - 1 - y) * row, (THUMB_H - y) * row), y * row);
    this.ctx.putImageData(img, 0, 0);
    this.pending.add(key);
    this.canvas.toBlob(
      (blob) => {
        this.pending.delete(key);
        if (!blob) return;
        this.blobs.set(key, blob);
        this.urls.set(key, URL.createObjectURL(blob));
        for (const fn of this.listeners) fn(key, blob);
      },
      'image/jpeg',
      0.85,
    );
    this.ms += performance.now() - t0;
  }

  dispose(): void {
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.urls.clear();
    this.blobs.clear();
    this.listeners.clear();
    this.pass.dispose();
    this.gfx.free(this.target);
  }
}
