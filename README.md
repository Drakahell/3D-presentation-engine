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
  text/              fonts, layout, SDF/coverage glyph atlas, TextBlock, text effects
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
  create({ gfx, view, text, rng }) {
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

## Text

```ts
create({ text }) {
  const title = text.block('Заголовок', { font: 'display', size: 120, x: 960, y: 540, anchor: [0.5, 0.5] });
  const rise = [text.fx.blurIn(), text.fx.rise()];       // build effects once
  return {
    update(s) { title.show(s.k(0, 0, 1.5), rise, { by: 'word', stagger: 0.6 }); },
    render(out) { pass.render(out); text.draw(out, title); },
  };
}
```

- Sizes and positions are logical stage units (1920x1080 frame). Content is a string or runs:
  `['plain ', { text: 'accent', font: 'serif', italic: true, color: '#ffc27a' }]`.
- Fonts: roles `display`, `text`, `mono` by default; a deck adds faces and roles with
  `createDeck({ fonts: { faces: [{ family, src }], roles: { serif: { family: 'Georgia, serif' } } } })`.
  Import font files with `?url` so builds inline them.
- Glyphs are distance fields (crisp at any scale, `blur`/`dilate`/`outline`/`glow`); screen text below
  18 px per em switches to coverage glyphs rasterised at the exact pixel size (`render: 'auto'`);
  those ignore `blur`/`dilate`/`outline`/`glow`, so `blurIn` on them is a plain fade.
- `show(p, fx, { by: 'glyph' | 'word' | 'line' | 'block', stagger, order, only, time })` bends units
  towards rest; calls in one frame compose, and a frame without `show` draws the block at rest.
  An effect is any `(unit, q, info) => void`.
- Layout: leading spaces at the start and after a line break are kept (indent code), wrapped lines drop them;
  no-break spaces (U+00A0, U+202F) never break; a spaced `—`/`–` stays with the word before it.
- `space: 'world'` makes a 3D object (`block.object`) to add to a three.js scene; `linear: true` for
  scenes that shade in linear light.
- `block.drawField(target)` renders the block's distance field for scene shaders.

Keys: → / space / click next, ← / right-click back, Home/End, F full screen, A auto, `.` black.
Dev console: `__deck.jump('orbits', 1)`, `__deck.debug.freeze(0.5)` holds transitions at p,
`__deck.debug.step(2)` runs 2 s of logic in fixed steps. The sandbox accepts `?t=2` in the URL for that,
so a headless screenshot shows an exact moment (keep `--virtual-time-budget` small or absent: frames
rendered during it move time on past `t`):
`msedge --headless=new --window-size=1920,1080 --screenshot=out.png "file:///…/dist/sandbox.html?t=2#type/4"`.

## Shaders

`.glsl`, `.vert`, `.frag` files import as strings. `#include "color"` resolves to
`engine/shaderlib/color.glsl`; `#include "./x.glsl"` is relative to the file. Each file is
included once per shader; missing files and cycles fail with file and line. Production
builds strip comments and blank lines.

Pass fragments get this prologue automatically: `in vec2 vUv; out vec4 o; uniform vec2 uRes; uniform float uTime;`.
