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
engine/              shared engine (public API: engine/index.ts, import as '@engine')
  core/deck.ts       createDeck: navigation, transitions, frame graph, hash, auto mode
  core/scene.ts      scene contract + SceneHost (lazy init, parking, error guard)
  core/beats.ts      beat progress model, k/seg/at helpers, cues
  core/input.ts      keys, click/tap, swipe, right-click, idle cursor
  core/math.ts       clamp/remap/ease/rng
  gfx/gfx.ts         renderer, owned target pool with parking, pass, copy, draw, present
  gfx/view.ts        logical 1920x1080 stage, y-down ortho camera
  fx/                transition contract + registry; built-in cut and fade
  shaderlib/         GLSL library: color, hash, dither, noise, sdf
  ui/                DOM fallback
decks/<name>/        one presentation: index.html, main.ts, scenes/, transitions/, assets/
tools/               CLI, Vite GLSL-include plugin, dist server
```

## Writing a deck

```ts
const scene: SceneDef = {
  id: 'intro',                       // used in the URL: #intro/2
  enter: { use: 'myWipe', params: { dir: [1, 0] } },  // transition that brings it on
  beats: [{ dur: 1.5 }, { dur: 2, delay: 0.3, cues: [{ at: 1, emit: 'hit' }] }],
  create({ gfx, view, rng }) {
    const pass = gfx.pass(frag, { uK: 0 });
    return {
      update(s) { pass.uniforms.uK!.value = s.k(1, 0, 2, ease.io3); },  // seconds 0..2 of beat 2
      render(out) { pass.render(out); },          // display-referred colour into out
    };
  },
};
await createDeck({ canvas, scenes: [scene], transitions: [myWipe] });
```

- Beat progress is reversible: going back rewinds animations; one-shot effects go through `cues`.
- `s.enter` / `s.exit` follow the running transition, so a scene can take part in it.
- Transitions get `A` (earlier scene), `B` (later scene) and `p` 0 -> 1; backwards they replay with p 1 -> 0.
- Create GPU targets through `ctx.gfx` so the deck can park them when the scene is far away.
- Colour management is off: shaders write the values they mean (`toLin`/`toSrgb` from `color`).

Keys: → / space / click next, ← / right-click back, Home/End, F full screen, A auto, `.` black.
Dev console: `__deck.jump('orbits', 1)`, `__deck.debug.freeze(0.5)` holds transitions at p.

## Shaders

`.glsl`, `.vert`, `.frag` files import as strings. `#include "color"` resolves to
`engine/shaderlib/color.glsl`; `#include "./x.glsl"` is relative to the file. Each file is
included once per shader; missing files and cycles fail with file and line. Production
builds strip comments and blank lines.

Pass fragments get this prologue automatically: `in vec2 vUv; out vec4 o; uniform vec2 uRes; uniform float uTime;`.
