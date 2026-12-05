// Still images of every beat, built into the deck file for the no-WebGL
// fallback (engine/ui/stills.ts): `npm run build -- <deck> --stills`, or
// `node tools/stills.mjs <deck>` on an existing dist/<deck>.html.
//
// Each beat is rendered headless (SwiftShader, tier 0) at its end — frame
// address `scene/beat` — encoded as WebP and written into the HTML as
// <script type="application/json" id="deck-stills">{"size":[w,h],"frames":{"scene/0":"data:…"}}</script>.
//
//   --size 1280x720   picture size (default 1280x720)
//   --quality 0.8     WebP quality (default 0.8)
//   --gpu             real GPU instead of SwiftShader
import { readFileSync, writeFileSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fail, fileUrl, launch, parseArgs, repo, trapErrors, waitForDeck, watchErrors } from './browser.mjs';

const TAG = /<script type="application\/json" id="deck-stills">[\s\S]*?<\/script>\s*/;

/** Render every beat of dist/<deck>.html and embed the pictures into it. */
export async function embedStills(html, { size = [1280, 720], quality = 0.8, gpu = false } = {}) {
  const t0 = Date.now();
  // render the file without old stills (they would only be carried along)
  const src = readFileSync(html, 'utf8').replace(TAG, '');
  writeFileSync(html, src);
  const browser = await launch({ gpu });
  const frames = {};
  try {
    const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
    const problems = [];
    watchErrors(page, problems);
    await trapErrors(page);
    await page.goto(fileUrl(html, '?debug&audio=off'), { waitUntil: 'commit' });
    const state = await waitForDeck(page);
    if (state !== 'ok') throw new Error(`the deck did not start: ${state}`);
    const scenes = await page.evaluate(() => {
      window.__deck.debug.tier(0);
      window.__deck.debug.pause(true);
      return window.__deck.debug.state().scenes.map((s) => ({ id: s.id, beats: s.beats.length }));
    });
    for (const s of scenes) {
      for (let b = 0; b < s.beats; b++) {
        frames[`${s.id}/${b}`] = await page.evaluate(
          async ({ addr, quality }) => {
            await window.__deck.debug.seek(addr);
            return window.__deck.debug.capture('image/webp', quality);
          },
          { addr: `${s.id}/${b + 1}`, quality },
        );
      }
    }
    if (problems.length) throw new Error(`the page logged errors:\n  ${problems.join('\n  ')}`);
  } finally {
    await browser.close();
  }
  const json = JSON.stringify({ size, frames });
  const at = src.lastIndexOf('</body>');
  const tag = `<script type="application/json" id="deck-stills">${json}</script>\n`;
  writeFileSync(html, at < 0 ? src + tag : src.slice(0, at) + tag + src.slice(at));
  const kb = (json.length / 1024).toFixed(0);
  console.log(`  stills: ${Object.keys(frames).length} beats at ${size[0]}x${size[1]}, ${kb} KB, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { flags, positional } = parseArgs(process.argv.slice(2), ['--size', '--quality']);
  const deck = positional[0] ?? 'sandbox';
  const html = `${repo}/dist/${deck}.html`;
  const m = /^(\d+)x(\d+)$/.exec(flags.get('--size') ?? '1280x720');
  if (!m) fail('--size WxH');
  try {
    await embedStills(html, { size: [Number(m[1]), Number(m[2])], quality: Number(flags.get('--quality') ?? 0.8), gpu: flags.has('--gpu') });
    console.log(`  -> ${relative(repo, html)}`);
  } catch (err) {
    fail(`[stills] ${err.message}`);
  }
}
