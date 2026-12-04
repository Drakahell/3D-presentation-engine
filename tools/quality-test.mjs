// Adaptive quality stand (stage 17): the sandbox's `abyss` scene (raymarch +
// post chain) under a load changed at runtime (`sandboxLoad(n)`, the `?load=`
// multiplier of its raymarch steps), on the real GPU, display-paced.
//
//   npm run test:quality [-- --load 4] [--size 1920x1080] [--browser chrome] [--no-build]
//
// Phases (the deck adapts on its own; the tool only watches deck.debug.state()):
//   1. load 1, 6 s           the tier the scene holds normally (baseline)
//   2. load N, 14 s          the deck steps down; frames hold 60 fps over the last 4 s;
//                            every tier it visits ends on a knob the scene uses (steps
//                            of unused knobs are skipped), in the deck's order. Going
//                            back up while loaded is allowed: GPU clocks rise under
//                            load (the same frame costs ~3x less boosted), and a tier
//                            that then fits with margin is the right one.
//   3. load 1 again          back to the baseline tier within 5 s
//   4. profile 'mid' pinned, load N, 5 s: the profile stays (no adaptation)
// Exit code 1 when a check fails. Needs a GPU with timer queries for the
// 5 s recovery (without one the deck probes one step at a time).
import { buildDeck, fail, fileUrl, launch, parseArgs, trapErrors, waitForDeck, watchErrors } from './browser.mjs';

const { flags } = parseArgs(process.argv.slice(2), ['--browser', '--load', '--size']);
const LOAD = Number(flags.get('--load') ?? 60);
const [W, H] = (flags.get('--size') ?? '1920x1080').split('x').map(Number);
const html = buildDeck('sandbox', flags);
const browser = await launch({ gpu: true, browser: flags.get('--browser') });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const problems = [];
watchErrors(page, problems);
await trapErrors(page);
await page.goto(fileUrl(html, '?debug&load=1', '#abyss'));
if ((await waitForDeck(page)) !== 'ok') {
  await browser.close();
  fail('[quality] the deck did not start');
}

// frame intervals counted in the page (rAF), independent of the deck's smoothing
await page.evaluate(() => {
  const w = window;
  w.__iv = [];
  let last = performance.now();
  const tick = (now) => {
    w.__iv.push(now - last);
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
const sample = () =>
  page.evaluate(() => {
    const s = window.__deck.debug.state();
    return { t: performance.now(), tier: s.quality.tier, knob: s.quality.knob, manual: s.quality.manual, name: s.quality.profile.name, gpu: s.quality.gpuMs, scene: s.scene.id, used: s.used, ladder: s.ladder };
  });
const fps = async (seconds) => {
  await page.evaluate(() => (window.__iv.length = 0));
  await page.waitForTimeout(seconds * 1000);
  const iv = await page.evaluate(() => window.__iv.slice());
  iv.sort((a, b) => a - b);
  const mean = iv.reduce((a, b) => a + b, 0) / Math.max(1, iv.length);
  return { fps: 1000 / mean, p95: iv[Math.floor(iv.length * 0.95)] ?? 0, frames: iv.length };
};
/** Watch for `seconds`, 10 samples a second; returns the samples. */
const watch = async (seconds, until) => {
  const out = [];
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const s = await sample();
    out.push(s);
    if (until?.(s)) break;
    await page.waitForTimeout(100);
  }
  return out;
};
const setLoad = (n) => page.evaluate((n) => window.sandboxLoad(n), n);

const checks = [];
const check = (ok, what) => {
  checks.push({ ok, what });
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${what}`);
};

const first = await sample();
console.log(`[quality] sandbox abyss ${W}x${H}, load ${LOAD}; ladder: ${first.ladder.map((k, i) => (i ? `${i}:${k}` : '0')).join(' ')}`);

// 1. baseline
await watch(6);
const base = (await sample()).tier;
const baseFps = await fps(2);
console.log(`  baseline (load 1): tier ${base}, ${baseFps.fps.toFixed(1)} fps`);

// 2. under load
await setLoad(LOAD);
const t0 = Date.now();
const loaded = await watch(10);
const held = await fps(4);
const after = await sample();
const tiers = [base, ...loaded.map((s) => s.tier), after.tier];
const steps = [];
for (let i = 1; i < tiers.length; i++) if (tiers[i] !== tiers[i - 1]) steps.push([tiers[i - 1], tiers[i]]);
const reached = after.tier;
const unusedSteps = steps.filter(([, to]) => to > 0 && !after.used.includes(after.ladder[to]));
console.log(`  load ${LOAD}: tiers ${steps.map(([a, b]) => `${a}->${b}`).join(', ') || 'none'} (${((Date.now() - t0) / 1000).toFixed(1)} s); now tier ${reached} −${after.ladder[reached] ?? ''}; uses ${after.used.join(' ')}`);
console.log(`  frames over the last 4 s: ${held.fps.toFixed(1)} fps, p95 ${held.p95.toFixed(1)} ms (${held.frames} frames); gpu ${after.gpu?.toFixed(2) ?? '–'} ms`);
check(held.fps >= 57, `load ${LOAD}: holds 60 fps (${held.fps.toFixed(1)})`);
const visited = [...new Set(tiers)].filter((t) => t > 0);
console.log(`  tiers visited: ${visited.map((t) => `${t} (−${after.ladder[t]})`).join(', ') || 'none'}`);
check(steps.some(([a, b]) => b > a), 'the load made the deck step down');
check(unusedSteps.length === 0 && visited.every((t) => after.used.includes(after.ladder[t])), `every tier visited lowers a knob the scene uses (${after.used.join(' ')})`);

// 3. recovery
await setLoad(1);
const r0 = Date.now();
const rec = await watch(8, (s) => s.tier <= base);
const back = rec.length && rec[rec.length - 1].tier <= base;
const recS = (rec.length ? rec[rec.length - 1].t - rec[0].t : 0) / 1000;
console.log(`  load 1 again: tier ${rec[rec.length - 1]?.tier} after ${((Date.now() - r0) / 1000).toFixed(1)} s`);
check(back && recS <= 5, `recovers to tier ${base} within 5 s (${back ? recS.toFixed(1) + ' s' : 'not within 8 s'})`);

// 4. a pinned profile holds
await page.evaluate(() => window.__deck.debug.quality('mid'));
await setLoad(LOAD);
const pinned = await watch(5);
const steady = pinned.every((s) => s.manual && s.name === 'mid');
console.log(`  profile mid pinned under load ${LOAD}: ${steady ? 'held' : 'changed'} (${(await fps(2)).fps.toFixed(1)} fps)`);
check(steady, 'a manual profile is not adapted');
await page.evaluate(() => window.__deck.debug.quality(null));

await browser.close();
for (const p of problems) console.log(`  page error: ${p}`);
check(problems.length === 0, 'no page errors');
if (checks.some((c) => !c.ok)) fail('[quality] failed');
console.log('[quality] all checks passed');
