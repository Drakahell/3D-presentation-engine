// Frame capture and visual regression tests, driving the built single-file
// deck in headless Edge (or Chrome) through playwright-core.
//
//   npm run capture -- <deck> <address...> [--out dir] [--size 1280x720]
//   npm run test:visual -- <deck> [--update] [--only text]
//
// Common flags:
//   --no-build      use the existing dist/<deck>.html
//   --gpu           hardware GPU (default: SwiftShader, the same pixels on any machine)
//   --browser chrome|msedge   (default msedge, falls back to chrome)
//
// Addresses (engine/dev/address.ts): `scene`, `scene/beat`, `scene/beat@t`, `from>to@q`.
// The deck is opened with ?debug, quality tier pinned to 0, logic paused; each
// frame is reached with deck.debug.seek (fixed steps from a reset, deck time 0)
// and read with deck.debug.capture in the same task.
//
// Visual tests read tests/visual/<deck>/frames.json:
//   { "size": [640, 360], "tolerance": 0.03, "maxDiff": 0.002, "frames": ["orbits/2@1.4", "orbits>prism@0.5"] }
// Baselines are tests/visual/<deck>/<name>.png; failures leave <name>.actual.png
// and <name>.diff.png in tests/visual/<deck>/__diff__/. Exit code 1 on failure.
// A frame during which the page logged an error (shader compile errors among
// them) fails, and --update refuses to store it. Baselines no frame names any
// more are reported (and removed by --update). A failing run lists uncommitted
// changes in the deck, engine and tools: a half-edited tree explains most diffs.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flags = new Map();
const positional = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) positional.push(a);
  else if (['--out', '--size', '--browser', '--only'].includes(a)) flags.set(a, argv[++i]);
  else flags.set(a, true);
}
const test = flags.has('--test');
const [deck = 'sandbox', ...addresses] = positional;

const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};
if (!/^[a-z0-9][a-z0-9-]*$/.test(deck) || !existsSync(resolve(repo, 'decks', deck, 'index.html'))) fail(`deck "${deck}" not found`);

/** File name for an address: orbits/2@1.4 -> orbits_2@1.4, a>b@0.5 -> a-to-b@0.5 */
const fileName = (addr) => addr.replace(/>/g, '-to-').replace(/[/\\:*?"<>|]/g, '_');

// ---------- what to do ----------
let size = [1280, 720];
let tolerance = 0.03;
let maxDiff = 0.002;
let frames = addresses;
const specDir = resolve(repo, 'tests', 'visual', deck);
if (test) {
  const specFile = resolve(specDir, 'frames.json');
  if (!existsSync(specFile)) fail(`no ${relative(repo, specFile)}`);
  const spec = JSON.parse(readFileSync(specFile, 'utf8'));
  size = spec.size ?? [960, 540];
  tolerance = spec.tolerance ?? tolerance;
  maxDiff = spec.maxDiff ?? maxDiff;
  frames = spec.frames;
  const only = flags.get('--only');
  if (only) frames = frames.filter((f) => f.includes(only));
} else if (!frames.length) {
  fail('usage: npm run capture -- <deck> <address...>   (e.g. orbits/2@1.4  orbits>prism@0.5)');
}
if (flags.has('--size')) {
  const m = /^(\d+)x(\d+)$/.exec(flags.get('--size'));
  if (!m) fail('--size WxH');
  size = [Number(m[1]), Number(m[2])];
}

// ---------- build ----------
const html = resolve(repo, 'dist', `${deck}.html`);
if (!flags.has('--no-build')) {
  const r = spawnSync(process.execPath, [resolve(repo, 'tools', 'cli.mjs'), 'build', deck], { cwd: repo, stdio: ['ignore', 'ignore', 'inherit'] });
  if (r.status !== 0) fail('build failed');
}
if (!existsSync(html)) fail(`${relative(repo, html)} missing (build first)`);

// ---------- browser ----------
const { chromium } = await import('playwright-core');
const args = flags.has('--gpu')
  ? ['--enable-gpu', '--ignore-gpu-blocklist']
  : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-gl=angle'];
const wanted = flags.get('--browser') ?? 'msedge';
let browser;
for (const channel of [wanted, ...['msedge', 'chrome'].filter((c) => c !== wanted)]) {
  try {
    browser = await chromium.launch({ channel, headless: true, args });
    break;
  } catch (err) {
    if (channel === wanted) console.warn(`[capture] ${channel} unavailable (${String(err.message).split('\n')[0]})`);
  }
}
if (!browser) fail('no Edge or Chrome found for playwright-core');

const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
const problems = [];
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') problems.push(`console: ${m.text()}`);
});

const t0 = Date.now();
// Remember the first uncaught error so a deck that crashes while loading fails at once.
await page.addInitScript(() => {
  window.__deckError = null;
  window.addEventListener('error', (e) => (window.__deckError ??= String(e.message)));
  window.addEventListener('unhandledrejection', (e) => (window.__deckError ??= String(e.reason?.message ?? e.reason)));
});
await page.goto(`${pathToFileURL(html).href}?debug`);
// Ready, or the deck gave up (fallback message, uncaught error): fail at once instead of timing out.
const started = await page.waitForFunction(
  () =>
    window.__deck
      ? 'ok'
      : window.__deckError
        ? `error: ${window.__deckError}`
        : (document.querySelector('[role="alert"]')?.textContent ?? null),
  null,
  { timeout: 300_000, polling: 250 },
);
const startState = await started.jsonValue();
if (startState !== 'ok') {
  await browser.close();
  fail(`[capture] the deck did not start: ${startState}`);
}
// Errors while loading: warm-up compiles every shader, so a broken one shows up
// here, not during the frame that uses it. Every frame is suspect then.
const loadErrors = problems.slice();
await page.evaluate(() => {
  window.__deck.debug.tier(0);
  window.__deck.debug.pause(true);
});
console.log(`[capture] ${deck} ready in ${((Date.now() - t0) / 1000).toFixed(1)} s (${size[0]}x${size[1]}, ${flags.has('--gpu') ? 'gpu' : 'swiftshader'})`);

/** Seek + capture; `errors` = what the page logged meanwhile (shader errors, exceptions). */
const shoot = async (addr) => {
  const before = problems.length;
  const url = await page.evaluate(async (a) => {
    await window.__deck.debug.seek(a);
    return window.__deck.debug.capture();
  }, addr);
  return { url, errors: problems.slice(before) };
};
const showErrors = (errors) => {
  for (const e of errors) console.log(`             ${e.split('\n').slice(0, 6).join('\n             ')}`);
};
const png = (dataUrl) => Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');

/** Compare two PNG data URLs in the page: fraction of pixels whose largest channel delta exceeds `tol`. */
const compare = (a, b, tol) =>
  page.evaluate(
    async ({ a, b, tol }) => {
      const load = async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = new OffscreenCanvas(img.width, img.height);
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, img.width, img.height);
      };
      const [x, y] = await Promise.all([load(a), load(b)]);
      if (x.width !== y.width || x.height !== y.height) return { size: `${y.width}x${y.height} vs ${x.width}x${x.height}` };
      const out = new ImageData(x.width, x.height);
      const lim = tol * 255;
      let bad = 0;
      let worst = 0;
      for (let i = 0; i < x.data.length; i += 4) {
        const d = Math.max(Math.abs(x.data[i] - y.data[i]), Math.abs(x.data[i + 1] - y.data[i + 1]), Math.abs(x.data[i + 2] - y.data[i + 2]));
        worst = Math.max(worst, d);
        const v = (x.data[i] * 0.3 + x.data[i + 1] * 0.59 + x.data[i + 2] * 0.11) * 0.25;
        if (d > lim) {
          bad++;
          out.data.set([255, Math.min(255, 255 - d), 40, 255], i);
        } else out.data.set([v, v, v, 255], i);
      }
      const c = new OffscreenCanvas(x.width, x.height);
      c.getContext('2d').putImageData(out, 0, 0);
      const blob = await c.convertToBlob({ type: 'image/png' });
      const diff = await new Promise((r) => {
        const fr = new FileReader();
        fr.onload = () => r(fr.result);
        fr.readAsDataURL(blob);
      });
      return { ratio: bad / (x.width * x.height), worst: worst / 255, diff };
    },
    { a, b, tol },
  );

/** Frames that failed; `broken`: the page logged errors while loading. */
let failed = 0;
const broken = loadErrors.length > 0;
try {
  if (broken) {
    console.log('  ERROR    the page logged errors while loading (every frame is suspect):');
    showErrors(loadErrors);
    if (flags.has('--update')) {
      console.log('\nno baselines stored');
      frames = [];
    }
  }
  if (!test) {
    const out = resolve(repo, flags.get('--out') ?? 'captures');
    mkdirSync(out, { recursive: true });
    for (const addr of frames) {
      const t = Date.now();
      const file = resolve(out, `${fileName(addr)}.png`);
      const shot = await shoot(addr);
      writeFileSync(file, png(shot.url));
      console.log(`  ${addr}  ->  ${relative(repo, file)}  (${Date.now() - t} ms)`);
      if (shot.errors.length) {
        failed++;
        console.log('             the page logged errors meanwhile:');
        showErrors(shot.errors);
      }
    }
  } else {
    const update = flags.has('--update');
    const diffDir = resolve(specDir, '__diff__');
    rmSync(diffDir, { recursive: true, force: true });
    for (const addr of frames) {
      const name = fileName(addr);
      const base = resolve(specDir, `${name}.png`);
      const { url: shot, errors } = await shoot(addr);
      if (errors.length) {
        failed++;
        console.log(`  ERROR    ${addr}  the page logged errors${update ? ' (baseline NOT updated)' : ''}:`);
        showErrors(errors);
        continue;
      }
      if (update) {
        writeFileSync(base, png(shot));
        console.log(`  updated  ${addr}`);
        continue;
      }
      if (!existsSync(base)) {
        failed++;
        console.log(`  MISSING  ${addr}  (run with --update to create the baseline)`);
        continue;
      }
      const r = await compare(`data:image/png;base64,${readFileSync(base).toString('base64')}`, shot, tolerance);
      const ok = !r.size && r.ratio <= maxDiff;
      if (ok) {
        console.log(`  ok       ${addr}  (${(r.ratio * 100).toFixed(3)} % differ, max Δ ${(r.worst * 255).toFixed(0)})`);
        continue;
      }
      failed++;
      mkdirSync(diffDir, { recursive: true });
      writeFileSync(resolve(diffDir, `${name}.actual.png`), png(shot));
      if (r.diff) writeFileSync(resolve(diffDir, `${name}.diff.png`), png(r.diff));
      console.log(`  FAIL     ${addr}  ${r.size ? `size ${r.size}` : `${(r.ratio * 100).toFixed(3)} % of pixels differ (limit ${(maxDiff * 100).toFixed(3)} %), max Δ ${(r.worst * 255).toFixed(0)}`}`);
    }
    // baselines no frame names any more (not with --only: the list is partial then)
    if (!flags.get('--only')) {
      const named = new Set(frames.map((f) => `${fileName(f)}.png`));
      for (const f of readdirSync(specDir).filter((x) => x.endsWith('.png') && !named.has(x))) {
        if (update) {
          rmSync(resolve(specDir, f));
          console.log(`  removed  ${f} (no frame names it)`);
        } else console.log(`  stale    ${f} (no frame names it; --update removes it)`);
      }
    }
    if (update) {
      if (frames.length) console.log(failed ? `\n${failed} of ${frames.length} frames not stored` : `\n${frames.length} baselines stored`);
    } else {
      console.log(failed ? `\n${failed} of ${frames.length} frames failed — see ${relative(repo, diffDir)}` : `\nall ${frames.length} frames match`);
      if (broken) console.log('the run fails anyway: errors while loading (above)');
    }
    if (failed || broken) {
      // a half-edited working tree explains most surprises: say what the build contained
      const r = spawnSync('git', ['status', '--short', '--', `decks/${deck}`, 'engine', 'tools'], { cwd: repo, encoding: 'utf8' });
      const dirty = r.status === 0 ? r.stdout.trim() : '';
      if (dirty) console.log(`\nuncommitted changes in the tested build:\n${dirty.replace(/^/gm, '  ')}`);
    }
  }
} finally {
  await browser.close();
}
process.exit(failed || broken ? 1 : 0);
