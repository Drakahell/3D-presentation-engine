// Performance measurements of a built deck on the real GPU (headless Edge or
// Chrome through playwright-core). Every number comes from the running deck:
// GPU timer queries per profiler section, CPU time of the deck's frame function,
// three's draw counters, instances drawn and GPU memory requested through WebGL
// (engine/gfx/glstats.ts), startup and shader-compile time.
//
//   npm run bench -- <deck> [address...] [options]
//
//   address        frame addresses (engine/dev/address.ts); default: the end of every
//                  beat of every scene, then every neighbour transition at q = 0.5
//   --size WxH     viewport, device pixel ratio 1 (default 1920x1080)
//   --seconds S    measuring time per address (default 3), split into rounds
//   --rounds N     rounds per address (default 3; at most 300 frames each). Rounds go
//                  across all addresses in turn; each starts with a seek, a settle and
//                  discarded warm-up frames. The best round is kept, the spread is shown
//   --tier N|auto  quality tier (default 0: full resolution, full detail)
//   --sections     print the section tree (GPU ms per pass) of every address
//   --save         write tests/perf/<deck>/<machine>@<WxH>.json
//   --check        compare with that file; rows that got slower are measured again in a
//                  fresh page, and exit 1 when they still are (GPU median > +10 % and
//                  > +0.3 ms; CPU likewise, but past 3 ticks of the browser's coarsened clock)
//   --json FILE    also write the full result here
//   --machine ID   name for the result file (default: from the GPU name)
//   --software     SwiftShader instead of the GPU (numbers are meaningless; for checking the tool)
//   --no-build     use the existing dist/<deck>.html
//   --browser chrome|msedge
//
// Frames are held still (logic paused after the seek), so a repeat on the same
// machine measures the same work. They are rendered back to back in batches
// (deck.debug.measure), not by the display-paced loop: at a 60 Hz cap a light
// frame leaves the GPU idle, its clocks drop and its time inflates several-fold.
// CPU time is then the render submission (no scene update: logic is paused).
// Other work on the machine (desktop compositor, other windows, a busy CPU) only ever
// adds time and often comes in stretches of seconds: rounds of one address are spread
// over the whole run and the best one is kept; rows whose rounds disagree by > 10 %
// (and > 0.2 ms) are marked. Measure with nothing else running.
//
// A '*' after the GPU time marks a CPU-bound row (CPU >= 80 % of GPU): timer queries
// measure the GPU timeline including its idle gaps, so there the "GPU" time is the
// CPU's submission time, not what the GPU costs. CPU times are multiples of the
// browser's coarsened clock (0.1 ms on a file:// page): values under ~1 ms are rough.
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { buildDeck, checkDeck, fail, fileUrl, launch, parseArgs, repo, trapErrors, waitForDeck, watchErrors } from './browser.mjs';

const { flags, positional } = parseArgs(process.argv.slice(2), ['--size', '--seconds', '--rounds', '--tier', '--json', '--machine', '--browser']);
const [deck = 'sandbox', ...wanted] = positional;
checkDeck(deck);

const sizeArg = flags.get('--size') ?? '1920x1080';
const sm = /^(\d+)x(\d+)$/.exec(sizeArg);
if (!sm) fail('--size WxH');
const size = [Number(sm[1]), Number(sm[2])];
const seconds = Number(flags.get('--seconds') ?? 3);
if (!(seconds > 0)) fail('--seconds must be > 0');
const rounds = Math.max(1, Math.round(Number(flags.get('--rounds') ?? 3)));
const tierArg = flags.get('--tier') ?? '0';
const tier = tierArg === 'auto' ? null : Number(tierArg);
const software = flags.has('--software');

const KNOWN = new Set(['--size', '--seconds', '--rounds', '--tier', '--json', '--machine', '--browser', '--sections', '--save', '--check', '--software', '--no-build']);
for (const f of flags.keys()) if (!KNOWN.has(f)) fail(`[bench] unknown option ${f}`);

const html = buildDeck(deck, flags);
const browser = await launch({ gpu: !software, browser: flags.get('--browser') });
const problems = [];

/** A fresh page with the deck started; `loadMs`: navigation to the deck running. */
async function open(label = '') {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
  watchErrors(page, problems, label);
  await trapErrors(page);
  const t = Date.now();
  await page.goto(fileUrl(html, '?debug&profile&audio=off'), { waitUntil: 'commit' });
  const state = await waitForDeck(page);
  if (state !== 'ok') {
    await browser.close();
    fail(`[bench] the deck did not start: ${state}`);
  }
  const loadMs = Date.now() - t;
  await page.evaluate((t) => window.__deck.debug.tier(t), tier);
  return { page, loadMs };
}

let { page, loadMs } = await open();

const env = await page.evaluate(() => {
  const d = window.__deck;
  const gl = d.gfx.gl;
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const p = d.debug.profile();
  const st = d.debug.state();
  // Resolution of performance.now(): browsers coarsen it (100 µs without cross-origin
  // isolation, which a file:// page never has); CPU times are multiples of it.
  let res = Infinity;
  for (let i = 0, t = performance.now(); i < 200; ) {
    const n = performance.now();
    if (n !== t) {
      res = Math.min(res, n - t);
      t = n;
      i++;
    }
  }
  return {
    gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    userAgent: navigator.userAgent,
    canvas: [gl.drawingBufferWidth, gl.drawingBufferHeight],
    timer: p.timer,
    timerResolutionMs: Math.round(res * 1e4) / 1e4,
    startup: p.startup,
    startTier: st.quality,
    scenes: st.scenes.map((s) => ({ id: s.id, beats: s.beats.length })),
  };
});

if (!env.timer) console.warn('[bench] no GPU timer queries in this browser: GPU times are gl.finish() wall times (coarser, include the CPU submission)');

const addresses = wanted.length
  ? wanted
  : [
      ...env.scenes.flatMap((s) => Array.from({ length: s.beats }, (_, b) => `${s.id}/${b + 1}`)),
      ...env.scenes.slice(1).map((s, i) => `${env.scenes[i].id}>${s.id}@0.5`),
    ];

const machine =
  flags.get('--machine') ??
  (software ? 'swiftshader' : slug(/ANGLE \([^,]*,\s*([^,]+?)\s*(?:\(0x[0-9a-f]+\))?\s*(Direct3D\d*|OpenGL[^,]*|Vulkan[^,]*|Metal[^,]*)?(?:\s+vs_\S+\s+ps_\S+)?,/i.exec(env.gpu)?.slice(1).filter(Boolean).join(' ') ?? env.gpu));

// CPU differences of a few timer ticks are rounding, not work.
const cpuNoise = Math.max(0.3, 3 * env.timerResolutionMs);

console.log(`[bench] ${deck} · ${env.gpu}`);
console.log(`        ${size[0]}x${size[1]} · tier ${tier ?? 'auto'} · load ${(loadMs / 1000).toFixed(1)} s (warm-up ${(env.startup.warmMs / 1000).toFixed(1)} s, ` +
  `${env.startup.programs ?? '?'} programs, ${fmt(env.startup.compileMs)} ms compiling, slowest ${fmt(env.startup.maxCompileMs)} ms) · start tier ${env.startTier.tier}` +
  ` · cpu clock ${env.timerResolutionMs} ms\n`);

/** One round of one address: seek, settle, discarded warm-up, then `ms` of measured frames. */
async function measure(page, address, ms, first) {
  return page.evaluate(
    async ({ address, ms, settle, warm }) => {
      const d = window.__deck;
      d.debug.pause(true);
      await d.debug.seek(address);
      const sleep = (t) => new Promise((res) => setTimeout(res, t));
      await sleep(settle); // target re-allocation, first-use compiles
      const run = async (ms, max) => {
        d.debug.profile(true, { manual: true }); // also drops what an earlier run left
        const end = performance.now() + ms;
        let n = 0;
        while (performance.now() < end && n < max) {
          n += d.debug.measure(10);
          await sleep(4); // let query results arrive
        }
        d.debug.profile(false);
        // results of the last frames are still on their way
        for (let i = 0; i < 100 && d.debug.profile().inFlight > 0; i++) await sleep(20);
        return d.debug.profile();
      };
      await run(warm, 1e9); // the same load first, thrown away: GPU clocks ramp up from idle
      const p = await run(ms, 300);
      return { frames: p.frames, memory: p.memory, heap: performance.memory ? performance.memory.usedJSHeapSize : null };
    },
    { address, ms, settle: first ? 500 : 150, warm: first ? 600 : 300 },
  );
}

const key = (f) => f.gpu?.median ?? f.cpu.median;

/**
 * Rounds go across all addresses (round 1 of every address, then round 2, ...), not
 * back to back per address: a stretch of outside load (another process on the CPU or
 * GPU) then spoils one round of many rows instead of every round of a few, and the
 * best round of each row stays clean.
 */
async function collect(page, list, passes) {
  const got = new Map(list.map((a) => [a, []]));
  for (let i = 0; i < passes; i++) {
    for (const address of list) {
      const r = await measure(page, address, (seconds * 1000) / passes, i === 0);
      if (r.frames) got.get(address).push(r);
    }
  }
  return got;
}

function toRow(address, rs) {
  // Best round: other work on the machine only ever adds time.
  const best = rs.reduce((a, b) => (key(b.frames) < key(a.frames) ? b : a));
  const f = best.frames;
  const meds = rs.map((x) => key(x.frames));
  const spread = Math.max(...meds) / Math.max(1e-6, Math.min(...meds)) - 1;
  return {
    address,
    frames: f.frames,
    gpu: f.gpu,
    gpuSource: f.gpuSource,
    cpu: f.cpu,
    // Timer queries measure the GPU timeline, idle gaps included: when submission is the
    // bottleneck, the "GPU" time is the CPU's and says nothing about the GPU's cost.
    bound: f.gpuSource !== 'timer' ? null : f.cpu.median >= 0.8 * f.gpu.median ? 'cpu' : 'gpu',
    calls: f.calls,
    triangles: f.triangles,
    points: f.points,
    instances: f.instances,
    memory: { gl: best.memory.gl, targets: best.memory.targets.bytes, heap: best.heap },
    rounds: rs.map((x) => ({ frames: x.frames.frames, gpu: x.frames.gpu?.median ?? null, cpu: x.frames.cpu.median })),
    spread,
    unstable: spread > 0.1 && Math.max(...meds) - Math.min(...meds) > 0.2, // sub-0.2 ms wobble is noise
    sections: f.sections,
  };
}

const measured = await collect(page, addresses, rounds);
let rows = [];
for (const address of addresses) {
  const rs = measured.get(address);
  if (!rs.length) {
    console.warn(`  ${address}: no frames measured`);
    continue;
  }
  const row = toRow(address, rs);
  rows.push(row);
  printRow(row);
  if (flags.has('--sections')) printSections(row);
}

const result = {
  deck,
  date: new Date().toISOString(),
  commit: git('rev-parse --short HEAD'),
  dirty: git('status --porcelain -- engine decks tools') !== '',
  machine: { id: machine, gpu: env.gpu, userAgent: env.userAgent, software },
  size,
  tier,
  rounds,
  seconds,
  timerResolutionMs: env.timerResolutionMs,
  loadMs,
  startup: env.startup,
  rows,
};

const base = resolve(repo, 'tests', 'perf', deck, `${machine}@${size[0]}x${size[1]}.json`);
let regressions = 0;
if (flags.has('--check')) {
  if (!existsSync(base)) fail(`[bench] no baseline ${relative(repo, base)} (run with --save first)`);
  const old = JSON.parse(readFileSync(base, 'utf8'));
  const slow = slower(old, result);
  if (slow.length) {
    // Confirm in a fresh page before calling it a regression: rules out state left by
    // earlier rows and a burst of outside load. The better of the two measurements counts.
    console.log(`\n[bench] ${slow.length} row(s) slower than the baseline; measuring them again in a fresh page`);
    await page.close();
    ({ page } = await open('retry'));
    const again = await collect(page, slow, rounds);
    rows = rows.map((r) => {
      const rs = again.get(r.address);
      if (!rs?.length) return r;
      const n = toRow(r.address, rs);
      return key(n) < key(r) ? n : r;
    });
    result.rows = rows;
  }
  regressions = compare(old, result);
}
await browser.close();

if (problems.length) {
  console.error('\n[bench] page errors:');
  for (const p of problems) console.error(`  ${p}`);
}

if (flags.has('--save')) {
  mkdirSync(dirname(base), { recursive: true });
  writeFileSync(base, `${JSON.stringify(result, null, 1)}\n`);
  console.log(`\n[bench] saved ${relative(repo, base)}`);
}
if (flags.has('--json')) {
  const out = resolve(flags.get('--json'));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`);
  console.log(`[bench] wrote ${out}`);
}
process.exit(problems.length || regressions ? 1 : 0);

// ---------- helpers ----------

function fmt(v, d = 0) {
  return v === null || v === undefined ? '?' : Number(v).toFixed(d);
}

function slug(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'unknown';
}

function git(args) {
  try {
    return execSync(`git ${args}`, { cwd: repo, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
}

function MB(b) {
  return b === null || b === undefined ? '   ?' : (b / 2 ** 20).toFixed(0).padStart(4);
}
function k(n) {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}k` : String(Math.round(n));
}

function printRow(r) {
  const g = r.gpu ? `${r.gpu.median.toFixed(2).padStart(6)} /${r.gpu.p95.toFixed(2).padStart(6)}` : '    n/a       ';
  const gl = r.memory.gl;
  console.log(
    [
      `  ${r.address.padEnd(26)}`,
      `gpu ${g}${r.bound === 'cpu' ? '*' : ' '}`,
      `cpu ${r.cpu.median.toFixed(2).padStart(5)} /${r.cpu.p95.toFixed(2).padStart(5)}`,
      `calls ${String(r.calls).padStart(5)}`,
      `tris ${k(r.triangles).padStart(6)}`,
      `pts ${k(r.points).padStart(6)}`,
      `obj ${k(r.instances).padStart(6)}`,
      `gpu-mem ${MB(gl?.total)} MB (rt est ${MB(r.memory.targets)})`,
      `${r.frames} fr`,
      r.unstable ? `UNSTABLE: rounds differ ${(r.spread * 100).toFixed(0)} %` : `±${(r.spread * 100).toFixed(0)} %`,
    ].join('  '),
  );
}

function printSections(r) {
  for (const s of r.sections) {
    if ((s.totalMs ?? 0) < 0.005 && s.calls < 0.5) continue;
    const name = s.path.split(' > ').pop();
    console.log(`      ${fmt(s.selfMs, 2).padStart(6)} ${fmt(s.totalMs, 2).padStart(6)} ms  ${s.calls.toFixed(0).padStart(5)} calls  ${'  '.repeat(s.depth)}${name}`);
  }
}

/** Which of the two medians got slower: past +10 % and past the noise floor of its clock. */
function worse(o, r) {
  const out = [];
  for (const key of ['gpu', 'cpu']) {
    const a = o[key]?.median;
    const b = r[key]?.median;
    if (a === undefined || b === undefined || a === null || b === null) continue;
    const d = b - a;
    const floor = key === 'cpu' ? cpuNoise : 0.3;
    out.push({ key, a, b, pct: a > 0 ? (d / a) * 100 : 0, slower: d > floor && d > a * 0.1 });
  }
  return out;
}

/** Addresses slower than the baseline. */
function slower(old, now) {
  const byAddr = new Map(old.rows.map((r) => [r.address, r]));
  return now.rows.filter((r) => byAddr.has(r.address) && worse(byAddr.get(r.address), r).some((x) => x.slower)).map((r) => r.address);
}

function compare(old, now) {
  const byAddr = new Map(old.rows.map((r) => [r.address, r]));
  let bad = 0;
  console.log(`\n[bench] against ${old.commit || '?'} (${old.date.slice(0, 10)}):`);
  for (const r of now.rows) {
    const o = byAddr.get(r.address);
    if (!o) continue;
    const ks = worse(o, r);
    const slow = ks.some((x) => x.slower);
    if (slow) bad++;
    const parts = ks.map((x) => `${x.key} ${x.a.toFixed(2)} → ${x.b.toFixed(2)} (${x.pct >= 0 ? '+' : ''}${x.pct.toFixed(0)} %)${x.slower ? ' SLOWER' : ''}`);
    console.log(`  ${slow ? '✗' : ' '} ${r.address.padEnd(26)} ${parts.join('   ')}${r.bound === 'cpu' ? '   (cpu-bound)' : ''}`);
  }
  console.log(bad ? `\n${bad} frame(s) slower than the baseline` : '\nno regressions');
  return bad;
}
