// Render-pass checks: drives the built deck through a stretch of time and
// asserts how often a profiler section ran — e.g. that a static shadow map is
// not re-drawn while the camera and lights move (stage 14), or that cascades
// are re-drawn when the camera does.
//
//   npm run test:passes -- <deck> [--no-build] [--gpu] [--browser chrome|msedge]
//
// tests/passes/<deck>.json:
//   { "checks": [ { "name": "...", "at": "pbr/1@0.5", "step": 0.1, "frames": 30,
//                   "section": "world:shadow", "expect": "none" }  // or "every" ] }
// From the address, logic runs `step` seconds (deck.debug.step) before each of
// `frames` rendered frames (deck.debug.measure). One frame is rendered before
// counting, so what the seek itself caused is not counted. The count is the
// number of measured frames in which `section` (a part of a profiler path:
// it or a section nested in it) issued draw calls: "none" wants 0, "every" all.
// A frame the profiler dropped (a disjoint timer event) is not counted either
// way; more than a quarter dropped fails the check. Exit code 1 when a check
// fails or the page logs errors.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildDeck, checkDeck, fail, fileUrl, launch, parseArgs, repo, trapErrors, waitForDeck, watchErrors } from './browser.mjs';

const { flags, positional } = parseArgs(process.argv.slice(2), ['--browser']);
const deck = positional[0] ?? 'bench';
checkDeck(deck);
const specFile = resolve(repo, 'tests', 'passes', `${deck}.json`);
if (!existsSync(specFile)) fail(`no ${specFile}`);
const spec = JSON.parse(readFileSync(specFile, 'utf8'));

const html = buildDeck(deck, flags);
const browser = await launch({ gpu: flags.has('--gpu'), browser: flags.get('--browser') });
const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
const problems = [];
watchErrors(page, problems);
await trapErrors(page);
await page.goto(fileUrl(html, '?debug'));
const state = await waitForDeck(page);
if (state !== 'ok') {
  await browser.close();
  fail(`[passes] the deck did not start: ${state}`);
}
await page.evaluate(() => {
  window.__deck.debug.tier(0);
  window.__deck.debug.pause(true);
});

let failed = 0;
try {
  for (const c of spec.checks) {
    const before = problems.length;
    const { count: n, seen } = await page.evaluate(
      async ({ at, step, frames, section }) => {
        const d = window.__deck.debug;
        await d.seek(at);
        d.step(step);
        d.profile(true, { manual: true });
        d.measure(1);
        d.profile(false);
        let count = 0;
        let seen = 0;
        for (let f = 0; f < frames; f++) {
          d.step(step);
          d.profile(true, { manual: true }); // one frame per report: count the frames the section ran in
          while (d.measure(1) === 0) await new Promise((r) => setTimeout(r, 10));
          d.profile(false);
          for (let i = 0; i < 200 && d.profile().inFlight > 0; i++) await new Promise((r) => setTimeout(r, 10));
          const rep = d.profile().frames;
          if (!rep || rep.frames === 0) continue; // dropped by the profiler
          seen++;
          // the section or anything nested in it issued draw calls
          const ran = (rep?.sections ?? []).some((s) => s.path.split(' > ').includes(section) && s.calls > 0);
          if (ran) count++;
        }
        return { count, seen };
      },
      { at: c.at, step: c.step ?? 0.1, frames: c.frames ?? 30, section: c.section },
    );
    const errors = problems.slice(before);
    const total = c.frames ?? 30;
    const want = c.expect === 'every' ? seen : 0;
    const ok = !errors.length && seen >= total * 0.75 && n === want;
    console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${c.name}: "${c.section}" in ${n} of ${seen} frames (${c.expect}${seen < total ? `; ${total - seen} dropped by the profiler` : ''})`);
    for (const e of errors) console.log(`        ${e.split('\n')[0]}`);
    if (!ok) failed++;
  }
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} of ${spec.checks.length} checks failed` : `\nall ${spec.checks.length} checks pass`);
process.exit(failed ? 1 : 0);
