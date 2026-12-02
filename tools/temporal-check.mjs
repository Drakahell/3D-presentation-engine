// Quality check of temporal passes (TAA, temporal upscale): each frame is
// compared, as PSNR over the delivered 8-bit RGB, with a reference rendered at
// full resolution and averaged over 16 samples per pixel.
//
//   npm run test:temporal -- <deck> [address...] [--min 35] [--live-min 24] [--moving-min 30] [--gpu] [--size 960x540] [--out dir]
//
//   converged  what captures and visual tests store (each pass at its own scale, converged)
//   live       the live history after --frames ordinary frames at the same instant (default 32)
//   single     one frame at full resolution without accumulation (how the pass looked before)
//   moving     the live history after --frames frames while the scene runs (a 60 Hz step before
//              each), against the converged capture of the instant it reaches: lag and ghosting
//              in motion, which "live" (a held instant) cannot show
//
// --out saves the images of each address (<name>.ref/.converged/.live/.single/.moving/.moving.ref.png).
// Default addresses: tests/temporal/<deck>.json
//   { "frames": [...], "min": 35, "liveMin": 24, "movingMin": 30, "limits": { "<address>": { "moving": 25 } } }.
// Exit 1 when a converged frame is below --min dB, a live one below --live-min (default: min) or a
// moving one below --moving-min (default: live-min); "limits" lowers or raises them per address.
// In motion a live history trails the converged frame by design (TAA blurs while it reprojects), so
// "moving" limits are lower than "live" ones; a history that lags behind the picture (a grid of
// cells, ghosts) drops it by 10 dB and more.
// A live TAA history with its clip on smooths away highlights thinner than a pixel
// that the 16-sample reference keeps, so its PSNR is lower by design (clamp 0 keeps them).
// Same flags as capture (--no-build, --gpu, --browser); default SwiftShader, so the pixels are the same anywhere.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildDeck, checkDeck, fail, fileUrl, launch, parseArgs, repo, trapErrors, waitForDeck, watchErrors } from './browser.mjs';

const { flags, positional } = parseArgs(process.argv.slice(2), ['--size', '--browser', '--min', '--live-min', '--moving-min', '--frames', '--out']);
const [deck = 'stardust', ...given] = positional;
checkDeck(deck);
const specFile = resolve(repo, 'tests', 'temporal', `${deck}.json`);
const spec = existsSync(specFile) ? JSON.parse(readFileSync(specFile, 'utf8')) : {};
const frames = given.length ? given : (spec.frames ?? []);
if (!frames.length) fail(`no addresses (pass some, or list them in tests/temporal/${deck}.json)`);
const min = Number(flags.get('--min') ?? spec.min ?? 35);
const liveMin = Number(flags.get('--live-min') ?? spec.liveMin ?? min);
const movingMin = Number(flags.get('--moving-min') ?? spec.movingMin ?? liveMin);
/** Limits of one address: the deck's, overridden by spec.limits[address] (command-line flags win). */
const limitsOf = (addr) => {
  const o = flags.has('--min') || flags.has('--live-min') || flags.has('--moving-min') ? {} : (spec.limits?.[addr] ?? {});
  return { converged: o.converged ?? min, live: o.live ?? liveMin, moving: o.moving ?? movingMin };
};
const liveFrames = Number(flags.get('--frames') ?? 32);
const sm = /^(\d+)x(\d+)$/.exec(flags.get('--size') ?? (spec.size ? spec.size.join('x') : '960x540'));
if (!sm) fail('--size WxH');
const size = [Number(sm[1]), Number(sm[2])];

const html = buildDeck(deck, flags);
const browser = await launch({ gpu: flags.has('--gpu'), browser: flags.get('--browser') });
const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
const problems = [];
watchErrors(page, problems);
await trapErrors(page);
await page.goto(fileUrl(html, '?debug'));
const state = await waitForDeck(page);
if (state !== 'ok') {
  await browser.close();
  fail(`[temporal] the deck did not start: ${state}`);
}
await page.evaluate(() => {
  window.__deck.debug.tier(0);
  window.__deck.debug.pause(true);
});
console.log(`[temporal] ${deck} (${size[0]}x${size[1]}, ${flags.has('--gpu') ? 'gpu' : 'swiftshader'}), pass at ≥ ${min} dB (live ≥ ${liveMin} dB, moving ≥ ${movingMin} dB)`);

/** Frames in the page: three captures of one address, then PSNR against the reference. */
const measure = (addr) =>
  page.evaluate(
    async ({ addr, liveFrames }) => {
      const d = window.__deck.debug;
      const load = async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = new OffscreenCanvas(img.width, img.height);
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        return { url: src, px: g.getImageData(0, 0, img.width, img.height).data };
      };
      const psnr = (a, b) => {
        let se = 0;
        let n = 0;
        for (let i = 0; i < a.length; i += 4) {
          for (let k = 0; k < 3; k++) {
            const e = a[i + k] - b[i + k];
            se += e * e;
          }
          n += 3;
        }
        const mse = se / n;
        return mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
      };
      const shot = async (o) => {
        d.temporal(o);
        await d.seek(addr);
        let url = d.capture();
        if (o.live) for (let i = 1; i < liveFrames; i++) url = d.capture();
        return url;
      };
      const reset = { scale: null, frames: null, live: false };
      try {
        const ref = await load(await shot({ scale: 1, frames: 16, live: false }));
        const conv = await load(await shot(reset));
        const live = await load(await shot({ ...reset, live: true }));
        const single = await load(await shot({ scale: 1, frames: 1, live: false }));
        // moving: live frames while the scene runs (a 60 Hz step before each), compared with
        // the converged capture of the instant they reach; catches lagging and ghosting histories
        d.temporal(reset);
        await d.seek(addr);
        d.temporal({ live: true });
        let mv = '';
        for (let i = 0; i < liveFrames; i++) {
          d.step(1 / 60);
          mv = d.capture();
        }
        d.temporal(reset);
        const movingRef = await load(d.capture());
        const moving = await load(mv);
        return {
          converged: psnr(conv.px, ref.px),
          live: psnr(live.px, ref.px),
          single: psnr(single.px, ref.px),
          moving: psnr(moving.px, movingRef.px),
          urls: { ref: ref.url, converged: conv.url, live: live.url, single: single.url, moving: moving.url, 'moving.ref': movingRef.url },
        };
      } finally {
        d.temporal(reset);
      }
    },
    { addr, liveFrames },
  );

let failed = 0;
const db = (x) => (x === Infinity ? '   ∞  ' : `${x.toFixed(2).padStart(6)}`);
try {
  console.log('  address                    converged    live   single   moving   (dB vs full resolution, 16 samples)');
  for (const addr of frames) {
    const before = problems.length;
    const r = await measure(addr);
    const errors = problems.slice(before);
    const lim = limitsOf(addr);
    const bad = errors.length > 0 || r.converged < lim.converged || r.live < lim.live || r.moving < lim.moving;
    if (bad) failed++;
    console.log(`  ${bad ? 'FAIL' : 'ok  '} ${addr.padEnd(22)} ${db(r.converged)}   ${db(r.live)}   ${db(r.single)}   ${db(r.moving)}`);
    for (const e of errors) console.log(`             ${e.split('\n')[0]}`);
    if (flags.has('--out')) {
      const dir = resolve(repo, flags.get('--out'));
      mkdirSync(dir, { recursive: true });
      const name = addr.replace(/>/g, '-to-').replace(/[/\\:*?"<>|]/g, '_');
      for (const [k, url] of Object.entries(r.urls)) writeFileSync(resolve(dir, `${name}.${k}.png`), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    }
  }
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} of ${frames.length} frames below the limits or with errors` : `\nall ${frames.length} frames within the limits`);
process.exit(failed ? 1 : 0);
