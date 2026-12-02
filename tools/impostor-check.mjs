// Quality check of octahedral impostors against the mesh they were baked from,
// on the lab of the bench deck (decks/bench/scenes/impostors.ts, beats 4 and 5):
// the same instant is captured with the objects drawn as meshes (beat 4, the
// reference) and as impostors (beat 5). Each lab row holds one projected size
// (48 px radius down to 0.75 px: every mip level of a 64 px view), rocks on the
// left half, thin checkered rings on the right; per row and shape:
//
//   cover   impostor silhouette area / mesh silhouette area (1 = same size; thinning < 1)
//   iou     intersection over union of the two silhouettes
//   ghost   impostor pixels farther than 1 px from the mesh silhouette, per mesh pixel
//           (fragments of neighbouring views, bleeding at cell borders)
//   err     mean 8-bit RGB difference where both are covered (albedo, normals, light)
//   flick   frame-to-frame change over the object pixels while everything turns slowly,
//           impostor / mesh (1 = as steady as the mesh; > 1 popping between views)
//
// Silhouettes are told from the flat backdrop by colour. Sizes are given at 960 x 540
// (the lab's layout assumes 540 px tall).
//
//   node tools/impostor-check.mjs [--no-build] [--gpu] [--browser chrome|msedge] [--out dir] [--json file]
//
//   npm run test:impostors  (the same)
//
// Limits per row, for both shapes (tests/impostors/bench.json: { "rows": [{ "cover": [lo, hi], "iou": min, "ghost": max }, ...] })
// fail the run (exit 1) when a row's mean over the sampled instants leaves them.
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildDeck, fail, fileUrl, launch, parseArgs, repo, trapErrors, waitForDeck, watchErrors } from './browser.mjs';

const { flags } = parseArgs(process.argv.slice(2), ['--browser', '--out', '--json']);
const deck = 'bench';
const W = 960;
const H = 540;
// must match decks/bench/scenes/impostors.ts
const ROWS = [48, 24, 12, 6, 3, 1.5, 0.75];
const LAB_DIST = 100;
const LAB_FOV = 30;
const GAP = 0.5;
const TIMES = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5];
const FLICKER_AT = 3;
const FLICKER_FRAMES = 6;

const specFile = resolve(repo, 'tests', 'impostors', `${deck}.json`);
const spec = existsSync(specFile) ? JSON.parse(readFileSync(specFile, 'utf8')) : { rows: [] };

// row bands in pixels (rows are centred on the plane's centre, top to bottom)
const pxPerUnit = H / (2 * LAB_DIST * Math.tan((LAB_FOV * Math.PI) / 360));
const rowR = ROWS.map((px) => px / pxPerUnit);
const total = rowR.reduce((a, r) => a + 2 * r, 0) + GAP * (rowR.length - 1);
const bands = [];
{
  let y = total / 2;
  for (const r of rowR) {
    const top = H / 2 - y * pxPerUnit;
    const bottom = H / 2 - (y - 2 * r) * pxPerUnit;
    const pad = Math.max(1, (GAP * pxPerUnit) / 2 - 0.5);
    bands.push([Math.max(0, Math.floor(top - pad)), Math.min(H, Math.ceil(bottom + pad))]);
    y -= 2 * r + GAP;
  }
}

const html = buildDeck(deck, flags);
const browser = await launch({ gpu: flags.has('--gpu'), browser: flags.get('--browser') });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const problems = [];
watchErrors(page, problems);
await trapErrors(page);
await page.goto(fileUrl(html, '?debug'));
const state = await waitForDeck(page);
if (state !== 'ok') {
  await browser.close();
  fail(`[impostors] the deck did not start: ${state}`);
}
await page.evaluate(() => {
  window.__deck.debug.tier(0);
  window.__deck.debug.pause(true);
});

const out = flags.get('--out') ? resolve(flags.get('--out')) : null;
if (out) mkdirSync(out, { recursive: true });
const shoot = (addr) =>
  page.evaluate(async (a) => {
    await window.__deck.debug.seek(a);
    return window.__deck.debug.capture();
  }, addr);
const save = (name, url) => out && writeFileSync(resolve(out, `${name}.png`), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));

/** Per band and half: the metrics of one mesh/impostor pair (computed in the page). */
const measure = (mesh, imp) =>
  page.evaluate(
    async ({ mesh, imp, bands }) => {
      const load = async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = new OffscreenCanvas(img.width, img.height);
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, img.width, img.height);
      };
      const [a, b] = await Promise.all([load(mesh), load(imp)]);
      const w = a.width;
      const h = a.height;
      const bg = [a.data[0], a.data[1], a.data[2]];
      const mask = (d) => {
        const m = new Uint8Array(w * h);
        for (let i = 0; i < w * h; i++) {
          const k = i * 4;
          m[i] = Math.max(Math.abs(d[k] - bg[0]), Math.abs(d[k + 1] - bg[1]), Math.abs(d[k + 2] - bg[2])) > 16 ? 1 : 0;
        }
        return m;
      };
      const ma = mask(a.data);
      const mb = mask(b.data);
      // the mesh silhouette grown by 1 px: ghosts are impostor pixels outside it
      const grown = new Uint8Array(w * h);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          if (!ma[y * w + x]) continue;
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const X = x + dx;
              const Y = y + dy;
              if (X >= 0 && X < w && Y >= 0 && Y < h) grown[Y * w + X] = 1;
            }
        }
      return bands.map(([y0, y1]) =>
        [0, 1].map((half) => {
          let na = 0;
          let nb = 0;
          let both = 0;
          let ghost = 0;
          let err = 0;
          for (let y = y0; y < y1; y++)
            for (let x = half ? w / 2 : 0; x < (half ? w : w / 2); x++) {
              const i = y * w + x;
              na += ma[i];
              nb += mb[i];
              if (mb[i] && !grown[i]) ghost++;
              if (ma[i] && mb[i]) {
                both++;
                const k = i * 4;
                err += (Math.abs(a.data[k] - b.data[k]) + Math.abs(a.data[k + 1] - b.data[k + 1]) + Math.abs(a.data[k + 2] - b.data[k + 2])) / 3;
              }
            }
          const union = na + nb - both;
          return { mesh: na, imp: nb, cover: na ? nb / na : 0, iou: union ? both / union : 1, ghost: na ? ghost / na : 0, err: both ? err / both : 0 };
        }),
      );
    },
    { mesh, imp, bands },
  );

/** Mean frame-to-frame change over object pixels of a sequence, per band and half. */
const flicker = (urls) =>
  page.evaluate(
    async ({ urls, bands }) => {
      const load = async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = new OffscreenCanvas(img.width, img.height);
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, img.width, img.height);
      };
      const f = await Promise.all(urls.map(load));
      const w = f[0].width;
      const bg = [f[0].data[0], f[0].data[1], f[0].data[2]];
      const on = (d, k) => Math.max(Math.abs(d[k] - bg[0]), Math.abs(d[k + 1] - bg[1]), Math.abs(d[k + 2] - bg[2])) > 16;
      return bands.map(([y0, y1]) =>
        [0, 1].map((half) => {
          let sum = 0;
          let n = 0;
          for (let j = 1; j < f.length; j++) {
            const p = f[j - 1].data;
            const c = f[j].data;
            for (let y = y0; y < y1; y++)
              for (let x = half ? w / 2 : 0; x < (half ? w : w / 2); x++) {
                const k = (y * w + x) * 4;
                if (!on(p, k) && !on(c, k)) continue;
                n++;
                sum += (Math.abs(p[k] - c[k]) + Math.abs(p[k + 1] - c[k + 1]) + Math.abs(p[k + 2] - c[k + 2])) / 3;
              }
          }
          return n ? sum / n : 0;
        }),
      );
    },
    { urls, bands },
  );

const t0 = Date.now();
const acc = ROWS.map(() => [0, 1].map(() => ({ cover: 0, iou: 0, ghost: 0, err: 0, minCover: Infinity, maxCover: 0, maxGhost: 0 })));
for (const t of TIMES) {
  const m = await shoot(`impostors/4@${t}`);
  const i = await shoot(`impostors/5@${t}`);
  save(`lab-mesh@${t}`, m);
  save(`lab-impostor@${t}`, i);
  const r = await measure(m, i);
  r.forEach((row, ri) =>
    row.forEach((x, half) => {
      const a = acc[ri][half];
      a.cover += x.cover / TIMES.length;
      a.iou += x.iou / TIMES.length;
      a.ghost += x.ghost / TIMES.length;
      a.err += x.err / TIMES.length;
      a.minCover = Math.min(a.minCover, x.cover);
      a.maxCover = Math.max(a.maxCover, x.cover);
      a.maxGhost = Math.max(a.maxGhost, x.ghost);
    }),
  );
}
// flicker: consecutive 60 Hz frames, meshes and impostors
const seq = async (beat) => {
  const urls = [];
  for (let k = 0; k < FLICKER_FRAMES; k++) urls.push(await shoot(`impostors/${beat}@${(FLICKER_AT + k / 60).toFixed(4)}`));
  return flicker(urls);
};
const fm = await seq(4);
const fi = await seq(5);
const loggedErrors = problems.slice();
await browser.close();

const shape = ['rock', 'ring'];
const rows = [];
let failed = 0;
console.log(`[impostors] lab ${W}x${H}, ${TIMES.length} instants, ${flags.has('--gpu') ? 'gpu' : 'swiftshader'} (${((Date.now() - t0) / 1000).toFixed(1)} s)\n`);
console.log('  radius  shape   cover (min..max)        iou    ghost (max)       err   flick (imp / mesh)');
ROWS.forEach((px, ri) => {
  const lim = spec.rows?.[ri] ?? {};
  for (const half of [0, 1]) {
    const a = acc[ri][half];
    const fl = fm[ri][half] ? fi[ri][half] / fm[ri][half] : 0;
    const bad = [];
    if (lim.cover && (a.cover < lim.cover[0] || a.cover > lim.cover[1])) bad.push('cover');
    if (lim.iou !== undefined && a.iou < lim.iou) bad.push('iou');
    if (lim.ghost !== undefined && a.ghost > lim.ghost) bad.push('ghost');
    if (bad.length) failed++;
    rows.push({ radius: px, shape: shape[half], ...a, flicker: fl, flickerMesh: fm[ri][half], flickerImpostor: fi[ri][half], bad });
    console.log(
      `  ${String(px).padStart(5)}   ${shape[half]}    ${a.cover.toFixed(3)} (${a.minCover.toFixed(2)}..${a.maxCover.toFixed(2)})   ${a.iou.toFixed(3)}  ${a.ghost.toFixed(4)} (${a.maxGhost.toFixed(3)})  ${a.err.toFixed(1).padStart(5)}   ${fl.toFixed(2)} (${fi[ri][half].toFixed(1)} / ${fm[ri][half].toFixed(1)})${bad.length ? `   FAIL ${bad.join(', ')}` : ''}`,
    );
  }
});
if (flags.get('--json')) writeFileSync(resolve(flags.get('--json')), JSON.stringify({ bands, rows }, null, 2));
if (loggedErrors.length) {
  console.log('\nthe page logged errors:');
  for (const e of loggedErrors) console.log(`  ${e.split('\n')[0]}`);
}
console.log(failed ? `\n${failed} rows outside their limits (${specFile})` : spec.rows?.length ? '\nall rows within their limits' : '\n(no limits: tests/impostors/bench.json)');
process.exit(failed || loggedErrors.length ? 1 : 0);
