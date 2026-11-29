import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { glsl } from './tools/vite-plugin-glsl.ts';

const repo = dirname(fileURLToPath(import.meta.url));
const deck = process.env.DECK ?? 'sandbox';

export default defineConfig({
  root: resolve(repo, 'decks', deck),
  publicDir: false,
  resolve: {
    alias: [
      { find: /^@engine$/, replacement: resolve(repo, 'engine/index.ts') },
      { find: /^@engine\//, replacement: `${resolve(repo, 'engine')}/` },
    ],
  },
  plugins: [
    glsl({ libDir: resolve(repo, 'engine/shaderlib') }),
    // Inlines JS, CSS and every asset into index.html -> one offline file.
    viteSingleFile({ removeViteModuleLoader: true }),
  ],
  server: {
    port: 5173,
    strictPort: true,
    fs: { allow: [repo] },
  },
  build: {
    outDir: resolve(repo, 'dist', deck),
    emptyOutDir: true,
    target: 'es2022',
    reportCompressedSize: false,
  },
});
