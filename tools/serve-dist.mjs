// Tiny static server for dist/ to check built single-file decks over http.
// usage: node tools/serve-dist.mjs [port]
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const port = Number(process.argv[2] ?? 4173);

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  if (path === '/') {
    const files = existsSync(dist) ? readdirSync(dist).filter((f) => f.endsWith('.html')) : [];
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(files.map((f) => `<p><a href="/${f}">${f}</a></p>`).join('') || 'dist/ is empty');
    return;
  }
  const file = normalize(join(dist, path));
  if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': file.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' });
  createReadStream(file).pipe(res);
}).listen(port, () => console.log(`dist: http://localhost:${port}/`));
