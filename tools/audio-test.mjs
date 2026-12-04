// Audio test: render every take of a deck's synth sounds twice in Node (the
// same code the synth worker runs) and check that it
//   - renders without throwing and writes only finite samples,
//   - is deterministic (both renders hash the same),
//   - does not exceed full scale after its gain (peak <= 1),
//   - matches the stored hash in tests/audio/<deck>.json (--update stores them).
//
// usage: node tools/audio-test.mjs [deck] [--update] [--wav a+b,c[:loops]]
//   --wav  also writes captures/audio/<deck>-<name>.wav to listen to: a sound,
//          or several mixed with `+` (score layers), each at its gain; `:2`
//          repeats it (hear the loop point). Comma-separated for several files.
// Hashes are exact for one JS engine (V8: Node, Chrome, Edge); a changed sound
// fails until --update accepts it, like a visual baseline.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const update = args.includes('--update');
const wavArg = args.includes('--wav') ? args[args.indexOf('--wav') + 1] : null;
const deck = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--wav') ?? 'sandbox';
const soundsFile = resolve(repo, 'decks', deck, 'audio', 'sounds.ts');
if (!existsSync(soundsFile)) {
  console.log(`deck "${deck}" has no audio/sounds.ts: nothing to test`);
  process.exit(0);
}

process.env.DECK = deck; // vite.config.ts roots the deck from it
const { createServer } = await import('vite');
const server = await createServer({
  configFile: resolve(repo, 'vite.config.ts'),
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
  logLevel: 'error',
});

const baselineFile = resolve(repo, 'tests', 'audio', `${deck}.json`);
const baseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, 'utf8')) : {};
const hashes = {};
let failed = 0;
const fail = (key, why) => {
  failed++;
  console.log(`  FAIL     ${key}  ${why}`);
};

try {
  const { sounds } = await server.ssrLoadModule('/audio/sounds.ts');
  const { renderSound, soundMeta, soundSeed } = await server.ssrLoadModule('@engine/audio/synth');
  for (const [name, def] of Object.entries(sounds)) {
    const meta = soundMeta(name, def);
    for (let v = 0; v < meta.variants; v++) {
      const key = `${name}#${v}`;
      const seed = soundSeed(1, name, v);
      // renderSound zeroes non-finite samples and warns: catch the warning as a failure
      const warnings = [];
      const warn = console.warn;
      console.warn = (...m) => warnings.push(m.join(' '));
      let a, b;
      try {
        a = renderSound(sounds, name, v, seed);
        b = renderSound(sounds, name, v, seed);
      } catch (err) {
        fail(key, `render threw: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      } finally {
        console.warn = warn;
      }
      hashes[key] = a.hash.toString(16).padStart(8, '0');
      let peak = 0;
      for (const c of [a.l, a.r]) if (c) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
      peak *= meta.gain;
      const info = `${(a.l.length / 48000).toFixed(2)} s, peak ${peak.toFixed(2)}, ${a.ms.toFixed(0)} ms`;
      if (warnings.length) fail(key, warnings.join('; '));
      else if (a.hash !== b.hash) fail(key, 'not deterministic: two renders with one seed differ');
      else if (peak > 1) fail(key, `clips: peak ${peak.toFixed(2)} after gain ${meta.gain}`);
      else if (!update && baseline[key] && baseline[key] !== hashes[key]) fail(key, `changed: hash ${hashes[key]}, stored ${baseline[key]} (--update to accept)`);
      else console.log(`  ok       ${key}  (${info}${!update && !baseline[key] ? ', new: no stored hash' : ''})`);
    }
  }
  if (wavArg) {
    const takes = {};
    const render = (name) => (takes[name] ??= renderSound(sounds, name, 0, soundSeed(1, name, 0)));
    for (const spec of wavArg.split(',')) {
      const [list, loops = '1'] = spec.split(':');
      const names = list.split('+');
      const parts = names.map((n) => {
        if (!sounds[n]) throw new Error(`--wav: no sound "${n}"`);
        return { t: render(n), g: soundMeta(n, sounds[n]).gain };
      });
      const len = Math.max(...parts.map((p) => p.t.l.length)) * Math.max(1, Number(loops));
      const pcm = Buffer.alloc(44 + len * 4);
      let peak = 0;
      for (let i = 0; i < len; i++) {
        let l = 0;
        let r = 0;
        for (const { t, g } of parts) {
          const j = i % t.l.length;
          l += t.l[j] * g;
          r += (t.r ?? t.l)[j] * g;
        }
        peak = Math.max(peak, Math.abs(l), Math.abs(r));
        pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, l)) * 32767), 44 + i * 4);
        pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, r)) * 32767), 46 + i * 4);
      }
      pcm.write('RIFF', 0);
      pcm.writeUInt32LE(36 + len * 4, 4);
      pcm.write('WAVEfmt ', 8);
      pcm.writeUInt32LE(16, 16);
      pcm.writeUInt16LE(1, 20);
      pcm.writeUInt16LE(2, 22);
      pcm.writeUInt32LE(48000, 24);
      pcm.writeUInt32LE(48000 * 4, 28);
      pcm.writeUInt16LE(4, 32);
      pcm.writeUInt16LE(16, 34);
      pcm.write('data', 36);
      pcm.writeUInt32LE(len * 4, 40);
      const out = resolve(repo, 'captures', 'audio', `${deck}-${names.join('+')}.wav`);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, pcm);
      console.log(`  wav      ${out}  (${(len / 48000).toFixed(1)} s, peak ${peak.toFixed(2)})`);
    }
  }
} catch (err) {
  console.error(err);
  failed++;
} finally {
  await server.close();
}

const stale = Object.keys(baseline).filter((k) => !(k in hashes));
if (stale.length) console.log(`\n  stale hashes (no such take): ${stale.join(', ')}${update ? ' (removed)' : ''}`);
if (update && !failed) {
  mkdirSync(dirname(baselineFile), { recursive: true });
  writeFileSync(baselineFile, JSON.stringify(hashes, null, 2) + '\n');
  console.log(`\nstored ${Object.keys(hashes).length} hashes in tests/audio/${deck}.json`);
} else if (failed) {
  console.log(`\n${failed} failed${update ? ' (nothing stored)' : ''}`);
  process.exit(1);
} else {
  console.log(`\nall ${Object.keys(hashes).length} takes pass`);
}
