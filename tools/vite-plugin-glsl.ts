// Imports .glsl/.vert/.frag files as strings and expands `#include "name"`.
//
//   #include "color"        -> engine/shaderlib/color.glsl
//   #include "./local.glsl" -> relative to the including file
//
// Every file is included at most once per shader (include-once semantics),
// cycles are reported as errors with the include chain. In production the
// output is stripped of comments and blank lines; preprocessor lines keep
// their own line breaks.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, relative, resolve } from 'node:path';
import type { Plugin } from 'vite';

const SHADER_EXT = /\.(glsl|vert|frag)$/;
const INCLUDE = /^\s*#include\s+["<]([^">]+)[">]\s*$/;

export interface GlslOptions {
  /** Directory for bare include names. */
  libDir: string;
}

export function glsl({ libDir }: GlslOptions): Plugin {
  let minify = false;

  return {
    name: 'glsl-include',
    enforce: 'pre',
    configResolved(config) {
      minify = config.command === 'build';
    },
    load(id) {
      const file = id.split('?')[0]!;
      if (!SHADER_EXT.test(file)) return null;

      const seen = new Set<string>();
      const src = expand(file, seen, [], libDir);
      for (const dep of seen) if (dep !== file) this.addWatchFile(dep);

      const out = minify ? strip(src) : src;
      let code = `const src = ${JSON.stringify(out)};\nexport default src;\n`;
      if (!minify) {
        // Dev: accept edits in place; engine/dev/hot.ts swaps the source in every live material.
        const name = JSON.stringify(relative(process.cwd(), file).replace(/\\/g, '/'));
        code += `if (import.meta.hot) import.meta.hot.accept((m) => { if (m) globalThis.__glslHot?.(${name}, src, m.default); });\n`;
      }
      return { code, map: null };
    },
  };
}

function resolveInclude(name: string, from: string, libDir: string): string {
  const base = name.startsWith('.') ? resolve(dirname(from), name) : resolve(libDir, name);
  return extname(base) ? base : `${base}.glsl`;
}

function expand(file: string, seen: Set<string>, stack: string[], libDir: string): string {
  if (stack.includes(file)) {
    const chain = [...stack, file].map((f) => relative(process.cwd(), f)).join(' -> ');
    throw new Error(`GLSL include cycle: ${chain}`);
  }
  if (seen.has(file)) return '';
  seen.add(file);

  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const out: string[] = [];
  lines.forEach((line, i) => {
    const m = INCLUDE.exec(line);
    if (!m) {
      out.push(line);
      return;
    }
    const target = resolveInclude(m[1]!, file, libDir);
    if (!existsSync(target)) {
      throw new Error(
        `GLSL include not found: "${m[1]}" (${relative(process.cwd(), file)}:${i + 1}) -> ${relative(process.cwd(), target)}`,
      );
    }
    out.push(expand(target, seen, [...stack, file], libDir));
  });
  return out.join('\n');
}

function strip(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .split('\n')
    .map((l) => l.trim().replace(/[ \t]+/g, ' '))
    .filter(Boolean)
    .join('\n');
}
