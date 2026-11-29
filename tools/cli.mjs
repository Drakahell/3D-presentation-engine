// Entry point for dev/build: `npm run dev -- <deck>`, `npm run build -- <deck>`.
// The deck name is passed to vite.config.ts through process.env.DECK.
import { existsSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [cmd, deck = 'sandbox'] = process.argv.slice(2);

if (cmd !== 'dev' && cmd !== 'build') {
  console.error('usage: node tools/cli.mjs <dev|build> [deck]');
  process.exit(1);
}
if (!/^[a-z0-9][a-z0-9-]*$/.test(deck) || !existsSync(resolve(repo, 'decks', deck, 'index.html'))) {
  console.error(`deck "${deck}" not found (expected decks/${deck}/index.html)`);
  process.exit(1);
}

process.env.DECK = deck;
process.env.VITE_DECK = deck; // import.meta.env.VITE_DECK (dev HUD shows capture commands)
const { createServer, build } = await import('vite');
const configFile = resolve(repo, 'vite.config.ts');

if (cmd === 'dev') {
  const server = await createServer({ configFile });
  await server.listen();
  server.printUrls();
} else {
  await build({ configFile });
  // dist/<deck>/index.html -> dist/<deck>.html
  const outDir = resolve(repo, 'dist', deck);
  const out = resolve(repo, 'dist', `${deck}.html`);
  rmSync(out, { force: true });
  renameSync(resolve(outDir, 'index.html'), out);
  rmSync(outDir, { recursive: true, force: true });
  const kb = (statSync(out).size / 1024).toFixed(1);
  console.log(`\n  single file: dist/${deck}.html (${kb} KB)\n`);
}
