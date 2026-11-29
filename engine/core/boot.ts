// Stage 0 boot: WebGL2 context, resize, frame loop, context-loss guard.
// Scenes, beats and transitions replace `frame` in stage 1.
import { createGfx, type Gfx } from '../gfx/gfx';
import { showFallback } from '../ui/fallback';

export interface BootOptions {
  canvas: HTMLCanvasElement;
  /** Called every frame with seconds since start and frame delta. */
  frame(gfx: Gfx, time: number, dt: number): void;
  /** Called once after the context is ready, before the first frame. */
  setup?(gfx: Gfx): void | Promise<void>;
  /** Device-pixel-ratio cap (default 2). */
  maxDpr?: number;
}

export interface Engine {
  gfx: Gfx;
  stop(): void;
}

const NO_WEBGL2 =
  'This presentation needs WebGL 2. Open it in a current Chrome, Edge, Safari or Firefox on a computer.';

export async function boot(opts: BootOptions): Promise<Engine | null> {
  const { canvas, maxDpr = 2 } = opts;
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: true,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  });
  if (!gl) {
    showFallback(NO_WEBGL2);
    return null;
  }

  const gfx = createGfx(canvas, gl);

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const w = Math.max(2, Math.round((canvas.clientWidth || window.innerWidth) * dpr));
    const h = Math.max(2, Math.round((canvas.clientHeight || window.innerHeight) * dpr));
    if (w !== gfx.size.x || h !== gfx.size.y) gfx.resize(w, h);
  };
  resize();
  window.addEventListener('resize', resize);

  await opts.setup?.(gfx);

  let raf = 0;
  let running = true;
  let start = -1;
  let last = 0;
  const tick = (now: number) => {
    if (!running) return;
    raf = requestAnimationFrame(tick);
    if (start < 0) start = last = now;
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    resize();
    opts.frame(gfx, (now - start) / 1000, dt);
  };
  raf = requestAnimationFrame(tick);

  // Proper resource recovery comes in stage 3; until then reload on restore.
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    cancelAnimationFrame(raf);
  });
  canvas.addEventListener('webglcontextrestored', () => location.reload());

  return {
    gfx,
    stop() {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      gfx.dispose();
    },
  };
}
