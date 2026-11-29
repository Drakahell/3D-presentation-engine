# WebGL decks

Engine for cinematic single-file WebGL2 presentations. Architecture and roadmap: [ARCHITECTURE.md](ARCHITECTURE.md).

## Commands

```powershell
npm install
npm run dev -- sandbox      # dev server on http://localhost:5173, reloads on .ts/.glsl edits
npm run build -- sandbox    # -> dist/sandbox.html, one self-contained offline file
npm run typecheck
node tools/serve-dist.mjs   # serve dist/ on http://localhost:4173 to check built files
```

The deck name is a folder in `decks/`; `sandbox` is the default.

## Layout

```
engine/            shared engine (public API: engine/index.ts, import as '@engine')
  core/boot.ts     WebGL2 context, resize, frame loop
  gfx/gfx.ts       three.js renderer + fullscreen pass helper
  shaderlib/       GLSL library for #include "name"
  ui/              DOM fallback
decks/<name>/      one presentation: index.html, main.ts, scenes/, assets/
tools/             CLI, Vite GLSL-include plugin, dist server
```

## Shaders

`.glsl`, `.vert`, `.frag` files import as strings. `#include "color"` resolves to
`engine/shaderlib/color.glsl`; `#include "./x.glsl"` is relative to the file. Each file is
included once per shader; missing files and cycles fail with file and line. Production
builds strip comments and blank lines.

Pass fragments get this prologue automatically: `in vec2 vUv; out vec4 o; uniform vec2 uRes; uniform float uTime;`.
