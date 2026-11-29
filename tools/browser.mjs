// Shared by capture, stills and the show test: start headless Edge (or Chrome)
// through playwright-core and open a built deck until it is running.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};

/** Parse argv into positional args and flags (`valued` flags take the next arg). */
export function parseArgs(argv, valued = []) {
  const flags = new Map();
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) positional.push(a);
    else if (a.includes('=')) flags.set(a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1));
    else if (valued.includes(a)) flags.set(a, argv[++i]);
    else flags.set(a, true);
  }
  return { flags, positional };
}

export function checkDeck(deck) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(deck) || !existsSync(resolve(repo, 'decks', deck, 'index.html'))) fail(`deck "${deck}" not found`);
}

/** Build dist/<deck>.html unless --no-build; returns its path. `extra`: more cli build args. */
export function buildDeck(deck, flags, extra = []) {
  const html = resolve(repo, 'dist', `${deck}.html`);
  if (!flags.has('--no-build')) {
    const r = spawnSync(process.execPath, [resolve(repo, 'tools', 'cli.mjs'), 'build', deck, ...extra], { cwd: repo, stdio: ['ignore', 'ignore', 'inherit'] });
    if (r.status !== 0) fail('build failed');
  }
  if (!existsSync(html)) fail(`${relative(repo, html)} missing (build first)`);
  return html;
}

/**
 * Headless Edge, else Chrome. SwiftShader unless `gpu` (the same pixels on any machine).
 * `extraArgs`: more Chromium switches (e.g. --disable-3d-apis).
 */
export async function launch({ gpu = false, browser: wanted = 'msedge', extraArgs = [] } = {}) {
  const { chromium } = await import('playwright-core');
  const args = gpu ? ['--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-gl=angle'];
  for (const channel of [wanted, ...['msedge', 'chrome'].filter((c) => c !== wanted)]) {
    try {
      return await chromium.launch({ channel, headless: true, args: [...args, ...extraArgs] });
    } catch (err) {
      if (channel === wanted) console.warn(`[browser] ${channel} unavailable (${String(err.message).split('\n')[0]})`);
    }
  }
  fail('no Edge or Chrome found for playwright-core');
}

/** Collect page errors and console errors of `page` into `problems`. */
export function watchErrors(page, problems, label = '') {
  const pre = label ? `${label}: ` : '';
  page.on('pageerror', (e) => problems.push(`${pre}page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`${pre}console: ${m.text()}`);
  });
}

/** Remember the first uncaught error, so a deck that crashes while loading fails at once. */
export async function trapErrors(page) {
  await page.addInitScript(() => {
    window.__deckError = null;
    window.addEventListener('error', (e) => (window.__deckError ??= String(e.message)));
    window.addEventListener('unhandledrejection', (e) => (window.__deckError ??= String(e.reason?.message ?? e.reason)));
  });
}

export const fileUrl = (html, query = '', hash = '') => `${pathToFileURL(html).href}${query}${hash}`;

/**
 * Wait until `window.__deck` exists (?debug), or the deck gave up: an uncaught
 * error or a fallback message (role=alert). Returns 'ok' or what went wrong.
 */
export async function waitForDeck(page, timeout = 300_000) {
  const h = await page.waitForFunction(
    () => (window.__deck ? 'ok' : window.__deckError ? `error: ${window.__deckError}` : (document.querySelector('[role="alert"]')?.textContent ?? null)),
    null,
    { timeout, polling: 250 },
  );
  return h.jsonValue();
}
