# WebGL decks

Engine for cinematic single-file WebGL2 presentations. Architecture (as built): [ARCHITECTURE.md](ARCHITECTURE.md); audit, measurements and the next stages: [ENGINE_ROADMAP.md](ENGINE_ROADMAP.md).

## Commands

```powershell
npm install
npm run dev -- sandbox      # dev server on http://localhost:5173, reloads on .ts/.glsl edits
npm run build -- sandbox    # -> dist/sandbox.html, one self-contained offline file
npm run build -- sandbox --stills   # + a still image of every beat for browsers without WebGL (~1 MB for the sandbox)
npm run typecheck
node tools/serve-dist.mjs   # serve dist/ on http://localhost:4173 to check built files
npm run capture -- sandbox "orbits/2@1.4" "orbits>prism@0.5"   # PNGs into captures/
npm run test:visual -- sandbox           # compare tests/visual/sandbox against baselines (--update to accept)
npm run test:audio -- sandbox            # render every sound twice: no errors/NaN/clipping, deterministic, hashes = tests/audio/sandbox.json
npm run test:audio -- stardust --wav score-pad+score-arp:2   # …and write captures/audio/*.wav to listen to (+ mixes, :n repeats)
npm run test:music                       # real Web Audio in headless Edge: score clock and layers, voices, when, sync, levels
npm run test:show -- sandbox             # dress rehearsal: presenter window, overview, auto, reduced motion, lost context, no WebGL
npm run test:passes -- bench             # render-pass counts over time: a static shadow is drawn once, cascades follow the camera
npm run test:temporal -- stardust        # temporal passes / TAA: PSNR against a full-resolution reference (tests/temporal)
npm run test:impostors                   # impostors vs their mesh on the bench lab: silhouette area, IoU, ghosts per size (tests/impostors)
npm run test:quality                     # adaptive quality stand on the real GPU: sandbox abyss under sandboxLoad(4), order, 60 fps, 5 s recovery, pinned profile
npm run bench -- stardust                # performance on this machine's GPU: every beat and transition (see below)
npm run bench -- bench --sections        # the stress deck, with GPU ms per pass
npm run bench -- stardust --check        # compare with tests/perf/stardust/<machine>@1920x1080.json (--save writes it)
```

The deck name is a folder in `decks/`; `sandbox` is the default.

## Decks

- `sandbox` — engine test bed: one scene or transition per feature.
- `bench` — stress cases for measurements (not a talk): 10k / 100k instanced and 10k separate objects, 50k
  animated particles and 1M points, a 2 km procedural field of 170k objects (no culling, no LOD), the same kind
  of field on the world core (`world`: 100k objects of 3 meshes with LOD chains, chunk culling, camera rig,
  generated in a worker), PBR with 8 point lights and a shadow
  map (`lights`, three's materials) and the same kind of scene on the engine's materials (`pbr`: IBL, static
  shadow, cascades in flight, a material showcase), 2 000 translucent panes, 200 world-space text blocks, post
  v2 on a world (`optics`: TAA + GTAO, depth of field, motion blur, volumetric light), the rock belt with
  impostors (`impostors`, beats 4–5: the lab of `npm run test:impostors`); every transition puts two of them
  on screen.
- `fxlab` — the transition library on a stand (stage 16): 9 scenes (a gallery with a window, a particle swarm,
  instanced crystals, titles, four flat looks), each library transition between neighbours that hand it what it
  reads; `swarm > crystals` is the reference where particles of A become geometry of B.
- `cinelab` — the cinematic transitions (`cinematic`, below) on a stand: 23 scenes borrowed from `fxlab` plus a
  gate (a ring among columns) and a planet; each transition runs between a world scene with a mesh subject, items
  or a flat picture on either side, then again with other params (variants: a ring occluder, a truck whip pan,
  ribbed glass, a hexagonal tunnel, the planet as occluder…).
- `planetlab` — the engine planets (`createPlanet`, below) on a stand: terran, ocean, rock, ice, lava and a ringed
  gas giant, each seen whole, at the terminator and against the light (visual tests `tests/visual/planetlab`).
- `stardust` — «Звёздная пыль», the first real talk (Russian, ~20 min): the life of a star from a cold cloud to
  the atoms we are made of. 14 scenes, 48 beats with speaker notes, transitions `warp`, `dust` (real grains),
  `accrete`, `eclipse`, `spectrum`. Every scene but the raymarched cloud is 3D: opening (ESO Milky Way
  panorama + parallax stars), scale (a 200k-point spiral galaxy with multiplied dust lanes, flown out of into a
  field of 48 galaxies), protostar (150k-grain Keplerian disk, jets), fusion (instanced nucleons), Sun (textured
  photosphere, prominence tubes, corona), balance (cut-away star, gravity and pressure streaks), mass, red giant
  (textured planets on orbits), planetary nebula (240k grains in shells), supernova (cut-away onion shells,
  debris), remnants (pulsar with beams and dipole loops, then a black hole pass that traces photons and lenses
  the panorama), elements (instanced periodic-table cells), finale (Earth with clouds, city lights,
  atmosphere). Shared pieces in `decks/stardust/lib`: `bodies.ts` (stars, planets, sky, orbits, prominences,
  star points), `galaxy.ts` (point galaxies and galaxy fields), `corona.frag.glsl` (depth-aware glow), `space.glsl` +
  `stage.ts` (2D shader scenes in stage coordinates), `ui.ts` (headers, body text, facts, per-beat timeline).
  Textures: `decks/stardust/assets` (sources and licences in `CREDITS.md`).
  `npm run dev -- stardust`, `npm run build -- stardust --stills`, tests with `stardust` as the deck name.
- `worlds` — «Другие миры», the second talk (Russian, ~15 min): how we find planets around other stars and look
  for a second Earth. 10 scenes, 30 beats with speaker notes; fully procedural (no textures), the engine's
  embedded fonts. Sky with ringed planet hosts → 51 Pegasi wobbling, its spectral lines shifting → a transit
  drawing its own light curve → a census of 6 000 orbits by class → the habitable zone of the Sun and of a red
  dwarf → James Webb in 3D (18 gold segments, five-layer sunshield, PBR and shadows) → the K2-18 b
  transmission spectrum through a lit atmosphere ring → the seven TRAPPIST-1 planets to scale → standing on
  TRAPPIST-1e (Gerstner ocean on pbr hooks, basalt terrain, cascaded shadows, volumetric haze, neighbours in
  the sky) → the pale blue dot (the Earth shrinking to a sub-pixel point in a sunbeam). Library transitions
  (`dolly-zoom`, `orbit`, `morph`, `ripple`, `prism`, `occlusion`, `fly-through`, `disintegrate`) given sounds
  by the deck, and its own `segments` (`decks/worlds/transitions`: the frame breaks into gold hexagons that
  lock into the Webb mirror; the camera dives through its centre). Score: G minor, slow 3/4 at ≈ 65.9 bpm,
  5 layers; beds for space, the telescope and the sea. Script and honesty notes: `decks/worlds/SCRIPT.md`.

## Layout

```
engine/              shared engine (public API: engine/index.ts, import as '@engine')
  core/deck.ts       createDeck: navigation, transitions, frame graph, hash, auto mode
  core/scene.ts      scene contract + SceneHost (lazy init, parking, error guard)
  core/beats.ts      beat progress model, k/seg/at helpers, cues
  core/input.ts      keys, click/tap, swipe, right-click, idle cursor
  core/events.ts     typed event bus (DeckEvents)
  core/loop.ts       requestAnimationFrame loop (dt capped at 50 ms)
  core/math.ts       clamp/remap/ease/rng
  core/color.ts      colour parsing shared by gfx and text
  gfx/gfx.ts         renderer, owned targets with parking, shared transient pool, pass, copy, draw, present, compile
  gfx/post.ts        post chain: world stages (AO, DOF, TAA, motion blur), bloom, CA, halation, exposure,
                     tonemap, grade, LUT, vignette, grain
  gfx/lut.ts         3D LUTs: .cube parsing, lutFromFunction
  gfx/quality.ts     dynamic resolution tiers, GPU timer
  gfx/temporal.ts    temporal core: jitter sequence, history resolve, converged captures
  gfx/view.ts        logical 1920x1080 stage, y-down ortho camera
  gfx/world.ts       createWorld: 3D scene + camera, HDR MSAA target, world passes, layers, origin; loadTexture
  fx/                transitions: contract, registry, TransitionHost, handoff, fx helpers, geom; cut and fade
  text/              fonts, layout, SDF/coverage glyph atlas, TextBlock, text effects
  audio/             sound: AudioEngine (buses, beds, voices), synth worker, DSP toolkit, sound definitions
  world/             world core: InstanceSet (chunk grid, LOD), impostors, generators + worker, camera rig,
                     tracks; lights (presets, environment), materials (pbr, custom hooks), shadows (static,
                     cascades), volumetric light (shaders/volume.frag.glsl), planets (planet.ts: baked maps,
                     per-pixel sphere, atmosphere, rings)
  shaderlib/         GLSL library: color, tonemap, hash, dither, noise, sdf, homography, filter (bicubic sampling),
                     camera, msaa, instance + instance-fade (InstanceSet materials), impostor,
                     lighting (GGX/Smith/Schlick/Lambert), ibl, shadow, lights (a world's light in a shader),
                     simplex (3D simplex noise, fbm, ridged, warp), atmosphere (single scattering, Chapman)
  ui/                loading screen, overview/help/notices (show.ts), presenter window and its link,
                     runtime thumbnails, still-image fallback, full screen on the other monitor + wake lock
  gfx/profiler.ts    frame profiler: GPU ms per labelled section, CPU ms, draw counters (debug.profile)
  gfx/glstats.ts     GL counters for measurements: GPU memory requested, compile time, instances drawn
  dev/               frame addresses, dev HUD, shader hot reload (dev builds only)
decks/<name>/        one presentation: index.html, main.ts, scenes/, transitions/, audio/, assets/
tools/               CLI, Vite GLSL-include plugin, dist server, capture / visual tests, stills, audio, show,
                     pass, temporal and impostor checks, benchmark
tests/visual/<deck>/ frames.json + baseline PNGs
tests/audio/<deck>.json  stored hashes of every sound take (npm run test:audio)
tests/perf/<deck>/   benchmark results per machine and size (npm run bench -- <deck> --save)
tests/passes/<deck>.json  render-pass count checks over time (npm run test:passes)
tests/temporal/<deck>.json  PSNR limits of temporal passes and TAA (npm run test:temporal)
tests/impostors/bench.json  impostor vs mesh limits per size (npm run test:impostors)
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
- Worlds and post chains render through **transient** targets from one pool shared by the deck: a lease
  lasts from first use in a frame until the frame is presented, so a frame holds at most two sets (two
  scenes in a transition) instead of a set per live scene. Their content does not survive the frame:
  write `chain.input` in full before blending into it, and read `world.target` in the frame that drew
  it. A scene that builds on its previous frame asks for `createWorld(gfx, { persistent: true })` or
  `post.chain(preset, overrides, { persistent: true })`. With `?debug` (and in dev) the deck warns when
  a pass reads, or blends over, a transient target not yet written in the frame.
  `gfx.transient(options)` gives scenes and transitions the same kind of target.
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
- Embedded fonts (`engine/text/faces`, SIL OFL, licences beside the files): Inter (upright + italic), Manrope,
  Unbounded, JetBrains Mono — variable, any weight, subset to Latin, Greek and Cyrillic (~640 KB for all five
  in the .html, only in decks that import them). `createDeck({ fonts: embeddedFonts() })` sets the roles
  `display` (Manrope 600), `title` (Unbounded 500), `text` (Inter 400), `strong` (Inter 600), `mono`
  (JetBrains Mono); `embeddedFonts({ display: { family: FAMILY.unbounded, weight: 500 } })` overrides one.
  `INTER`, `MANROPE`, `UNBOUNDED`, `JETBRAINS_MONO` are the face lists for a deck that wants only some.
  Re-subset (other characters, a newer version): `python tools/subset-fonts.py <folder with the sources>`.
- Glyphs are distance fields (crisp at any scale, `blur`/`dilate`/`outline`/`glow`); screen text below
  18 px per em switches to coverage glyphs rasterised at the exact pixel size (`render: 'auto'`);
  those ignore `blur`/`dilate`/`outline`/`glow`, so `blurIn` on them is a plain fade. From 96 px per em
  (`HD_ABOVE`) a glyph uses the fine field (192 texels per em instead of 64): a one-channel field rounds
  corners by about one of its texels, so large titles in 4K keep sharp corners and serifs.
  `render: 'sdf' | 'hd' | 'raster'` forces one kind (world blocks default to `'sdf'`).
- `show(p, fx, { by: 'glyph' | 'word' | 'line' | 'block', stagger, order, only, time })` bends units
  towards rest; calls in one frame compose, and a frame without `show` draws the block at rest.
  An effect is any `(unit, q, info) => void`.
- Layout: leading spaces at the start and after a line break are kept (indent code), wrapped lines drop them;
  no-break spaces (U+00A0, U+202F) never break; a spaced `—`/`–` stays with the word before it.
- `space: 'world'` makes a 3D object (`block.object`) to add to a three.js scene; `linear: true` for
  scenes that shade in linear light.
- `block.drawField(target)` renders the block's distance field for scene shaders.

## Transitions

```ts
export const ripple: TransitionDef = {
  id: 'ripple',
  dur: 1.4,                                  // or ({ params, reverse }) => seconds
  params: { power: 1 },                      // defaults; a scene's { use, params } overrides them
  needs: ['mips', 'handoff:point'],          // A/B arrive mipmapped; reads a focus point
  linked: { exit: [0, 0.6], enter: [0.3, 1] },  // windows of p for the scenes' s.exit / s.enter
  reverse: 'mirror',                         // 'own' | 'mirror' | another ref, e.g. 'fade'
  create({ gfx, fx }) {
    const pass = gfx.pass(frag, { tA: null, tB: null, p: 0, uC: [0.5, 0.5] });
    return {
      render({ A, B, out, p, handoff }) {
        const pt = handoff.first('point', 'a', 'b')?.value;   // null -> fallback
        pass.uniforms.uC!.value = fx.uv(pt?.x ?? 960, pt?.y ?? 540);
        // …
        pass.render(out);
      },
    };
  },
};
```

- Frame: `A`, `B`, `out`, `p` (0 = A, 1 = B), `q` (time progress, 0 -> 1 both ways), `reverse`,
  `time`, `dt`, `params`, scene states `a`/`b` and ids `ida`/`idb`, `handoff`.
- Going back: `'mirror'` (default) replays with p 1 -> 0, A/B in deck order; `'own'` plays forward
  again with A = the scene leaving; a ref uses another transition. `reverseScale` (0.55) shortens it.
- Pressing again during a run speeds it up (`hurry`, default ×3.5) and queues the next step.
- A transition's targets (its own, its `fx` slots, the prepared A/B copies) are parked at 2×2 whenever
  it is not running: heavy effects (MSAA, depth) cost memory only during their run.
- Warm-up renders each transition between the actual neighbours that use it (and the ref a scene
  goes back with), with handoffs on and off, so masks, blur passes and fallback paths are compiled
  before the show; neighbours warmed in the background get the same.
- `needs`: `'mips'` (textureLod on A/B), `'linear'` (A/B in linear light, half float; write
  display-referred `out` yourself), `'handoff:<kind>'` (documentation; handoffs are read lazily).
- Handoff: a scene gives data through `handoff: { point(s, info) { return { x, y, r } } }` — kinds
  `point`, `quad`, `mask` (texture, coverage in red), `particles`, `depth`, `palette` (positions in
  logical stage units). Providers run on request after the scene rendered this frame; a provider that
  throws or returns garbage is logged once and reads as null. **Every transition needs a fallback.**
- `fx` (transitions and scenes): `prepare(src, { mips, linear })`, `blur(src, radius)` (separable
  gaussian, radius in frame heights), `flow()` (ping-pong pair), `uv(x, y)`, `len(d)`. Targets are
  cached per slot and owned by the caller. Pure helpers: `squareToQuad` / `quadToSquare`
  (homography as a `mat3`, apply with `hgMap` / `hgCover` from `#include "homography"`),
  `polyClip`, `polyArea`, `polyCentroid`.
- Sandbox references: `lens` (point + palette, mips), `silhouette` (mask + blur), `splinter`
  (polyClip shards in 3D, point, `reverse: 'own'`), `veil`.
- 3D handoffs (stage 16): `camera` (a world, + look point; the value is the pose: `pos`, `quat`, `fov`,
  `near`, `far`, `look`), `instances` (world positions of many things, + linear colours, sizes, a matrix;
  `instanceHandoff(set, world, { max, color, size })` builds one from an InstanceSet), `hdr` (the frame in
  linear light before tone mapping, exposure, + depth), `portal` (4 world corners of a window: tl, tr, br, bl,
  facing the viewer), `mesh` (geometry + matrix + world). A scene gives `camera` (its first world) and `hdr`
  (`post.last()`) without a provider; a provider of the same kind replaces them, null means none.
- `before(frame)` runs each frame before A and B are drawn (same fields as `render` without targets): steer
  the scenes' cameras there with `world.steer({ pos, quat | look, fov, roll })`, a pose for the next draw only
  — the scene's own camera is restored after it. `phase`, `stagger`, `timeline({ fly: [0, 0.9, io3] })(p)`
  (`engine/fx/timeline.ts`) give named eased windows of p.

### Transition library (`engine/fx/library`, optional)

```ts
import { library } from '@engine/fx/library';         // or { portal, morph, … }
createDeck({ transitions: [...library], scenes: [a, { ...b, enter: { use: 'morph', params: { swirl: 1 } } }] });
```

| id | what happens | handoffs (else a fallback) | params |
|---|---|---|---|
| `liquid` | B pours in as ink, simulated in `fx.flow`; back: `'own'` | point, palette | `steps` 96, `seed` |
| `shatter` | Voronoi shards (dense at the impact) burst past the viewer; `mode: 'gather'` | point, palette | `cells` 42, `seed`, `spread`, `mode` |
| `portal` | A's camera flies through a window of its world into B | portal, camera, hdr, point | `pull` 0.6 |
| `morph` | A's items fly to B's: instances, else mesh surface, else particles, else a grid of the frame | instances, mesh, particles | `max`, `samples`, `grid`, `seed`, `swirl`, `gain` |
| `ripple` | a ring wave from a point opens B | point, palette | `rings` 4, `amp` |
| `fold` | the frame pleats into strips and swings away about a hinge | palette, point | `strips` 7, `from` ('auto', 'left', 'right') |
| `dissolve` | burns away along noise, A's mask last, the edge flares with A's light | hdr, mask, palette | `scale`, `seed`, `edge` |
| `pixelate` | blocks grow from a point, flip and resolve into B | point, palette | `size` 48, `quantise` |

Every one works with and without its handoffs, both ways, hurried and scrubbed (liquid replays its
simulation to any p, so it is deterministic too). The `fxlab` deck shows each between fitting neighbours.

### Cinematic transitions (`cinematic`, same package)

```ts
import { cinematic } from '@engine/fx/library';       // or { whipPan, match, tunnel, … }
createDeck({ transitions: [...library, ...cinematic], scenes: [a, { ...b, enter: { use: 'orbit', params: { direction: 'up', angle: 50 } } }] });
```

Common params (each transition reads only what it needs): `duration` (seconds), `ease` (a name of `ease`, remaps
p), `intensity` (1 = as designed), `direction` ('left', 'up-right', degrees, `[x, y]`), `seed`; and for the ones
that are *about* something, `target` / `radius` / `origin`. **Subjects** (`engine/fx/library/cine.ts`): a
transition never looks for a named object — it asks the scene's handoffs, in order `mesh` (bounding sphere) ›
`instances` (centre and spread) › `portal` › the camera's look target; `target` overrides with a world point or
one of those kinds, per side as `{ a, b }`. A scene without a world has a 2D subject: `origin`, the `point`
handoff, else the centre. Everything works with no handoff at all (visual tests `#fallback`).

| id | what happens | handoffs | params (besides the common ones) |
|---|---|---|---|
| `glitch` | bands slip, channels part, macroblocks flash in clusters, rows flip to B; stepped like a broken stream | — | `frequency`, `split`, `blocks`, `rate` 22 |
| `whip-pan` | a snap turn (or slide) of the camera; the cut at peak motion blur; B continues the swing | camera, hdr | `angle` 55, `mode` 'pan' \| 'truck', `blur` |
| `dolly-zoom` | vertigo: travel along the line to the subject while the lens keeps it the same size; B continues the move | camera, mesh, instances, point, hdr | `amount` 1.4 (log2 of the distance; < 0 pushes in), `blur` |
| `prism` | cut glass: facets shift, magnify and turn the picture and split it by wavelength; they pass to B along a sweep | point | `shape` 'facets' \| 'bars' \| 'radial', `cells` 5, `dispersion` |
| `liquid-portal` | an SDF membrane (rippling core, fbm warp, stretch, merging droplets) opens and floods; meniscus refraction | point, palette | `stretch`, `wobble`, `scale`, `viscosity`, `lobes`, `rim` |
| `occlusion` | the camera trucks past something at the lens; the cut follows its centre line, behind it | camera, mesh, palette | `occluder` 'pillar' \| 'wall' \| 'ring' \| 'arch' \| 'frame' \| 'mesh' \| a BufferGeometry, `travel`, `color`, `focus`, `spin` |
| `orbit` | both cameras fly one arc about their subjects; B comes round along a curved front | camera, mesh, instances, point, hdr | `angle` 70, `zoom`, `blur` |
| `disintegrate` | the frame falls apart into grains (GPU, from `gl_VertexID`), A's mesh bursts in 3D; B gathers on the same flow | point, mesh, camera, mask, palette | `front` 'auto' \| 'sweep' \| 'radial' \| 'noise' \| 'object', `drift`, `swirl`, `turbulence`, `density`, `samples` |
| `fly-through` | the camera rushes through A's subject (along a ring's or gate's axis, a portal's normal) or through a structure it brings; flash at the crossing | camera, mesh, portal, point, hdr, palette | `structure` 'ring' \| … \| a BufferGeometry \| 'none', `exit` [x, y, z], `pull`, `flash`, `blur` |
| `match` | both subjects framed alike, A's turns into B's as dense splats paired in place (no shared topology needed) | mesh, instances, camera, point | `frame` 0.3, `samples`, `bulge` |
| `tunnel` | A tears open, a procedural tube races past, the far end opens on B | camera, palette, hdr | `style` 'rings' \| 'grid' \| 'hex' \| 'stream', `sides`, `twist`, `bend`, `density`, `glow`, `speed`, `colors` |

Camera moves steer the scenes' own worlds (`before`) and blur them by their real motion (a clip-to-clip
reprojection from the two poses, with the scene's depth when its `hdr` handoff carries it); flat scenes get a 2D
equivalent (slide, warp, turning card, zoom). Props (`props.ts`: `PropLayer`, built-in shapes) are drawn by the
transition with a lens matching the scene's, so a scene's world is never modified. Quality: taps follow the
profile's `detail` and `post.mb`, grains and splats its `particles`.

### 3D transitions of your own: the stage (`createStage`, `engine/fx/stage.ts`) and models (`engine/fx/gltf.ts`)

A deck is not tied to the library: any transition may build a 3D moment of its own. The stage is a full engine
world owned by the transition (engine materials, lights, shadows, instance sets, planets, models), drawn
between the scenes and laid over A, B or the transition's own mix of them.

```ts
import { createStage } from '@engine';
import { loadModel } from '@engine/fx/gltf';              // separate module: only decks that load models carry the loader
import shipUrl from '../assets/ship.glb?url';            // the single-file build inlines it

create({ gfx, view }) {
  const stage = createStage({ gfx, view }, { lights: 'space' });   // fov/near/far/samples, any light preset
  void loadModel(stage.world, shipUrl, { fit: 2 }).then((m) => stage.world.scene.add(m));
  return {
    render({ A, B, out, p, handoff }) {
      stage.follow(handoff, p);                           // A's camera at 0, B's at 1 (fov, lens shift, slerp)
      // … pose objects (world units of the followed scene, or in the camera's frame) …
      stage.render(p < .5 ? A : B, out, handoff, { occlude: p < .5 ? 'a' : 'b' });
    },
    dispose: () => stage.dispose(),
  };
}
```

- `follow(handoff, 'a' | 'b' | t)`: the stage camera takes a scene's pose (its `camera` handoff) or a blend of
  both; objects placed in that scene's world coordinates appear in it. With no camera handoff it keeps the pose
  you set (flat scenes).
- `render(base, out, handoff, { occlude, exposure, opacity, tonemap })`: the stage's linear HDR is exposed with
  the scene's own chain exposure (its `hdr` handoff) and tone mapped like a post chain, then laid over `base`
  (display-referred: A, B or your mix). `occlude: side` hides stage objects behind that scene's own geometry —
  both depths linearised; valid while following that side.
- `loadModel(world, src, { fit, castShadow, material })`: glTF/GLB (URL or bytes) with every mesh on the world's
  own materials (`world.mat.pbr` from base colour, metal-roughness, normal, emission maps, opacity, sides), so
  stage lights, IBL and shadows apply; `disposeModel(root)`. Static meshes (skins drawn as saved, no animation).
- Examples: `voyager` in `decks/worlds/transitions` (a procedural Voyager probe crosses the lens, B opens from
  behind its dish; the probe is built from engine materials with GLSL hooks for panel seams and crinkled foil)
  and `rock-pass` in `decks/planetlab/transitions` (a glTF asteroid rises from behind A's planet — hidden by A's
  depth — and tumbles past while A dissolves into B; `assets/make-asteroid.mjs` writes the GLB).

## 3D worlds

```ts
create({ gfx, view, post }) {
  const world = createWorld(gfx, { fov: 30, view });     // three.js scene + camera, HDR MSAA target, depth texture
  world.focus = [1320, 540];                              // the look target appears here (stage units), any aspect
  const glow = world.pass(frag, { uStar: new Vector3() }); // full-screen pass that knows the camera
  const chain = post.chain('deep');
  return {
    async init() { const tex = await loadTexture(gfx, url, { srgb: true }); world.scene.add(mesh(tex)); },
    update(s) { world.shots(s, { pos: [0, 1, 8] }, [{ beat: 1, pos: [2, 0.5, 5] }], 0.04); },
    render(out) { world.draw(); glow.render(chain.input); chain.render(out); },
  };
}
```

- `createWorld(gfx, { fov, near, far, samples, background, scale, view, msaaEncode, persistent })`: linear
  HDR (half float, 4× MSAA by default) with `target.depthTexture`; three's colour management stays off, so
  light and emissive values are linear for the post chain. `world.draw()` renders; copy `world.target` into
  `chain.input` or composite it with a world pass. `target` is transient unless `persistent` (above).
- `msaaEncode: true` resolves MSAA in an encoded space (`shaderlib/msaa.glsl`): a plain resolve averages
  in linear light, so the edge of anything much brighter than 1 on black stays a staircase after the
  tonemap. The world patches every opaque material to write `c / (1 + max(c))`, resolves, decodes back
  into the multisampled buffer, then draws blended materials (additive, alpha, custom) in linear light,
  depth-tested against the opaque part; `target` holds linear HDR as before. Nothing to change in
  materials; a fragment shader without `main()` is reported. Cost on an RTX 5060: ~0.22 ms per world in
  1080p (a second resolve and the decode). Off with WEBGL_multisampled_render_to_texture (mobile).
- `world.shots(s, base, shots, drift)`: the camera starts at `base` and blends towards each shot during
  its beat (`from`/`to` seconds, `ease`); `drift` adds a slow handheld sway unless `s.reduced`.
- `world.focus`: shifts the projection so the look target lands on a stage point (text columns stay free
  on 16:9, 4:3 and 21:9). `world.project(v)` gives the stage position of a world point (labels).
- `world.pass(frag, uniforms, options)`: gets `tScene`, `tDepth`, `uInvViewProj`, `uCamPos`, `uNear`,
  `uFar`; `#include "camera"` for `viewRay(uv)`, `worldAt(uv, depth)`, `sceneDist(uv)`, `sphereHits`.
- `loadTexture(gfx, url, { srgb, repeatX, mips, anisotropy, shared })` (await in `init()`; after a context
  restore set `needsUpdate`). Loads of the same URL and options share one texture — one decode, one copy
  in GPU memory (twelve stardust scenes use one 45 MB sky); `shared: false` for a texture to modify. `TargetOptions.depthTexture` gives any target a sampleable depth.
- `SceneState.durs` holds each beat's duration (timelines that must finish inside their beat).
- Varyings can be extrapolated slightly outside a triangle with MSAA: clamp before `pow`/`sqrt`, or a NaN
  turns into black blocks after bloom.

### World core: many objects, camera paths, large spaces (`engine/world/`)

```ts
const rocks = world.instances({
  lods: [{ geometry: rockHi }, { geometry: rockMid, below: 28 }, { geometry: rockLo, below: 9 }, { geometry: 'points', below: 2.2 }],
  count: 70_000,
  material: rockMat,            // RawShaderMaterial: #include "instance" (vertex), "instance-fade" (fragment)
  data: 4,                      // custom floats per instance -> instanceData(it, 0)
});
async init() { rocks.fill(await generate('ring', { count: 70_000, radius: 600, width: 90, height: 25, seed: 1 })); }
update(s) { world.rig(s, { pos: [0, 400, 1500], look: [0, 0, 0] }, [{ beat: 1, pos: [-380, 140, 900], look: [0, 0, 300] }], 3); }
```

- `world.instances(options, parent?)` → `InstanceSet`: tens of thousands of objects from a few meshes, no
  `Object3D` each. Data (position, rotation, scale, group, `data` floats) lives in a float texture written in
  place (`set.write(i, { pos, rot | quat, scale, data, group })`, bulk `set.fill(buffers, offset)`; only
  changed rows are uploaded). Each LOD level is one instanced draw of a list of instance references.
- Every `world.draw()` culls the set's chunks (cubes of `chunk` units, default 64, a sparse grid) against the
  camera and picks levels by projected radius in pixels (`below` per level; `hide` drops tiny ones; `detail`
  scales it). Around each threshold a fade band (`fade`, default 0.15) cross-fades two levels with a dither
  keyed to pixel and instance id: no pop, and no state — a frame is a function of the camera, so seek and
  reverse give the same picture. The CPU sorts each chunk by radius and copies the runs that surely sit in one
  level; instances near a threshold are sent to every level they may be in and the vertex shader decides
  (`instance()` culls the rest). RTX 5060, 1080p, 100 000 objects: 0.5–0.8 ms CPU per frame.
- Material contract: vertex `Instance it = instance(); instanceApply(it, position)` (set space, then
  `modelMatrix`), `instanceNormal`, `instanceData(it, k)`, `vRef = it.ref` (flat uint); fragment
  `instanceFade(vRef)` first (also discards culled points). The `'points'` level gets a copy of the material
  with `INSTANCE_POINTS` defined (same uniforms): set `gl_PointSize = instancePointSize(it, depth)`. Animate
  many instances in the vertex shader (uniforms, `data`); writes are for placement (moving one rebuilds the
  grid). `margin` grows chunk bounds for displacement done in the shader.
- `{ geometry: 'impostor', below: 9, impostor: { source, views: 8, size: 64 } }` (engine materials,
  `world.mat`): one camera-facing quad per instance, textured from albedo and object-space normals of the
  source mesh (default: the first level's) baked from 8 x 8 directions over the sphere at warm-up. Lit at
  run time like the mesh (rotated instances and moving lights stay right); each pixel blends the four nearest
  views where its ray meets their planes, so turning around an object morphs instead of popping (also across
  the border of the octahedral grid). `size` is rounded to a power of two; mip levels are built per view and
  keep the silhouette's area at every distance (`npm run test:impostors` compares with the mesh). Impostors
  cast shadows as quads turned to the light, cut out by the atlas. Custom vertex/surface hooks are not
  baked. Bench `impostors` (70 000 rocks, RTX 5060, 1080p): 2.3 ms GPU with impostors as the far level
  instead of 3.6 ms with the 80-triangle mesh.
- `groups: n` (≤ 16) + `set.groups[g]` (an `Object3D`, not in the scene): whole groups move, culled with their
  transform — animate them with `track()`.
- `generate(name, params)` runs a deterministic generator in a worker (imported on first use) and caches the
  result per page: `scatter` (box/sphere/disc), `clusters`, `ring` (belts, spiral `arms`), `noise` (3D fbm
  density), `poisson` (blue noise, `spacing`); shared look options `scale: [min, max, skew]`, `stretch`,
  `spin`, `groups`. `generateNow` is the same on the main thread.
- `world.rig(s, base, keys, drift)`: the camera on a centripetal Catmull-Rom curve through key poses (pos,
  look, fov, roll); key i moves from key i-1 during its beat's `from..to`. No kink at a key (unlike `shots`);
  keys must not overlap in time.
- `track(s, target, base, keys)`: the `shots` model for any `Object3D` (pos, rot as Euler, scale) or a
  `{ value }` uniform. Channels missing from `base` start from the target's pose at its first `track()` call.
- `world.layer({ near, far })`: a scene drawn behind the main one with its own depth range (depth cleared in
  between), following the camera — a planet 10⁶ units away behind a field 1 unit from the eye. Works with
  `msaaEncode` (the layers' result is encoded again before the next one). `layer.dispose()` also disposes the
  instance sets added under its scene.
- `world.origin` (`Vector3`, float64): drawing happens shifted by `-origin`, so positions in shaders stay
  near 0 and keep float32 precision 10⁶ units out. The camera and objects stay in world units; uniforms in
  world units that a shader compares with positions (an eye position for fog) must subtract `origin`.

### Light, materials, shadows (`world.lights`, `world.mat`, `world.shadows`)

```ts
const { lights, mat } = world;
lights.preset('studio');                                    // or 'space' | 'sunset' | 'fog'; { intensity, rotation, fog }
lights.point({ position: [0, 3, 0], color: 0xffaa66, intensity: 40, range: 20, radius: 0.3 });
world.shadows({ mode: 'static', size: 2048 });              // or { mode: 'csm', cascades: 3, distance: 300 }
const steel = mat.pbr({ color: 0x8a8f99, metalness: 1, roughness: 0.3 });
const glow = mat.custom({ vertex: twistGlsl, fragment: bandsGlsl }, { uniforms: { uGlow: new Color(4, 1.4, 0.4) } });
mesh.castShadow = true; rocks.castShadow = true;            // casters opt in, as in three
update(s) { mat.time = s.t; }                               // uTime of every material of the world
```

- `world.lights`: up to 4 directional lights (`direction` towards the light; the first is the shadowed one), up
  to 8 point or sphere lights (`range` fades to zero, `radius` widens highlights; more lights than that are
  ignored with a warning), `ambient`, `fog` (colour,
  density), and an environment: `sky({ zenith, horizon, ground, sun, boxes })` (procedural, studio softboxes)
  or `environment(equirectTexture)`, prefiltered for roughness by three's PMREMGenerator at warm-up (again
  after a context restore; a texture still loading is built once it has loaded); `env.intensity`, `env.rotation`. Units are three's physical ones: directional
  intensity is irradiance (≈ π lights white to its albedo), point intensity is candela. Colours as numbers or
  strings are sRGB, arrays and `Color`s linear. Values are read at every draw — animate them directly.
- `world.mat.pbr(options)`: a `RawShaderMaterial` on the engine's GLSL (shaderlib `lighting`: GGX, Smith,
  Schlick, Lambert; `ibl`; `shadow`; `lights`), metal/roughness as glTF: `color`, `map` (sRGB), `roughness`,
  `metalness`, `orm` (occlusion/roughness/metalness), `normalMap` (no tangents needed), `emissive` (+ map),
  `opacity` / `transparent` (premultiplied: the body fades with opacity, reflections and emission do not, so
  glass keeps its highlights), `alphaTest`, `side`, `fog`. `instanced: true` for three's `InstancedMesh`; as
  an InstanceSet material it switches to the instance path by itself (LOD fade, points level). Works with
  `msaaEncode` and hot reload like any material; not `MeshStandardMaterial`.
- `world.mat.custom(glsl, options)`: the same plus hooks — fragment `void surface(inout Surface s)` (albedo,
  roughness, metalness, normal, emission, alpha, `discard`), vertex `void vertex(inout vec3 position, inout
  vec3 normal, inout vec2 uv)` (object space). Hooks declare their own uniforms (values in `uniforms`) and may
  `#include` shaderlib files. A hand-written material gets the world's light with `#include "lights"`,
  `lightsShade(s)`, `lightsFog(c, pos, eye)` and `{ ...world.lights.uniforms }`.
- `world.shadows({ mode, size, cascades, distance, split, reach, bounds, margin, bias, normal, softness, strength })`:
  one depth map over the casters (`'static'`, default) or 2–3 cascades following the camera (`'csm'`,
  texel-snapped, blended over the last tenth of each), sampled with a rotated 12-tap Poisson PCF, offset along
  the geometric normal (not the normal map's). `margin` grows automatic static bounds for vertex-shader
  displacement. The map is re-drawn only when what it shows
  changed: the light direction, the camera (cascades), or a caster's transform, visibility, geometry,
  instance data or a uniform its shaders use for coverage — so a static scene draws it once and a frame
  stays a function of the scene (seek and reverse are exact). The check writes the casters' state into one
  buffer, compared in place, each shared material described once: ~0.06 µs per caster per frame (RTX 5060:
  +0.6 ms CPU for 10 000 separate meshes). `shadows.invalidate()` for changes it cannot
  see; `shadows.renders` counts draws. InstanceSets in the map are culled and LOD-chosen for the light by
  shadow-map texel size; their points level does not cast. `null` turns shadows off.
- Bench `pbr` (RTX 5060, 1080p): the `lights` scene on engine materials with IBL and a static shadow 2.2 ms GPU
  (three's version 1.6 ms, re-drawing its shadow every frame); 20 000 rocks at sunset with 3 cascades 1.1 ms
  held, 2.9 ms in flight (1.5 ms of it re-drawing the cascades), CPU ≤ 0.6 ms.

### Planets (`createPlanet`, `engine/world/planet.ts`)

```ts
const earth = createPlanet(gfx, { kind: 'terran', radius: 2, seed: 3, clouds: .55, cities: 1, atmosphere: true });
world.scene.add(earth.object);                       // transform it: tilt, spin, position (uniform scale = radius)
update(s) { earth.setSun(sunDir, 6); earth.update(s.t); earth.object.rotation.y = s.t * .02; }
restore() { earth.rebake(); }                        // maps are baked once: redo them after a context loss
dispose() { earth.dispose(); }
```

- The world is baked once on the GPU into two equirectangular maps (`shaders/planet-bake.frag.glsl`, simplex
  noise from `shaderlib/simplex`): albedo + height (half float) and clouds / ocean / glow / ice (8 bit), 4096×2048
  by default (`resolution`; 2048 on the `low` profile, 512 on a software renderer so tests stay fast), in
  strips (no watchdog resets on small GPUs). Each planet compiles only its own generator (`KIND`, `STAGE`
  defines). Kinds: `terran` (continents from warped fbm, ridged ranges, climate biomes, snow, polar caps,
  shelves, city lights in clusters, towns and roads), `ocean`, `rock` (four octaves of craters, young ones with
  bright rims and rays), `ice` (lineae, chaos terrain), `lava` (glowing cracks and lakes), `gas` (sheared zonal
  bands, vortices). Clouds: weather belts, cyclones with log-spiral arms and eyes, wind streaks. Palettes:
  `colors`, six per kind (see `PALETTES` in the file).
- Drawn per pixel: a coarse proxy sphere (back faces, so it works inside the air too) marks the pixels, the
  fragment shader intersects the exact sphere and writes its true depth — a sharp limb at any size, the maps'
  full detail, procedural grain when the camera comes closer than the maps reach. Lighting: height-map relief,
  the sun through the air (reddened near the terminator), cloud shadows on the ground and relief on the cloud
  tops, a GGX glint on water (Fresnel, sky reflection at the limb), glossy ice, city lights on the night side
  under the clouds or molten glow everywhere, skylight in the shadows.
- `atmosphere: true | { rayleigh, mie, ozone, height, mieHeight, top, g }`: single scattering
  (`shaderlib/atmosphere`: Rayleigh, Mie, an ozone-like absorber, Chapman column densities, the planet's
  shadow in its air) between the eye and the ground in the surface pass, and against space in a blended shell
  (premultiplied). Scale heights are exaggerated from Earth's (default .007 radii) so the air reads at deck
  scale; tint other skies with `rayleigh` (warm for a hazy giant).
- `ring: { inner, outer, colors, opacity, seed }`: a radial profile (broad and fine bands, a division, soft
  edges) lit on the sunny face (Lommel–Seeliger, bright at grazing sun) and glowing by forward scattering from
  the dark face; the planet's shadow crosses it and it shades the planet.
- Light units: `setSun(dir, irradiance)` with the world's linear exposure (≈ 3–8 for a deck's night grade).
  Memory per planet at 4096: ~130 MB with mips; give background planets `resolution: 2048` (~32 MB).
- Real maps: `maps: { day, water, night? }` (or `planet.useMaps(maps)` once the textures load, `null` to go
  back) replaces the generator: albedo from `day` (sRGB), the ocean (glint, shelves) from the `water` mask, city
  lights from `night`; clouds, relief grain and the air stay procedural. The «Другие миры» Earth uses NASA's
  Blue Marble and Black Marble (`decks/worlds/assets`, public domain, credited in its `SCRIPT.md`).
- The sun as a point: `sunAt(position | null, irradiance)` lights the planet from a world position each frame
  (a star in the same scene); `fade` (0..1) fades surface, air and ring together.

### Post v2: TAA, occlusion, depth of field, motion blur, volumes, temporal passes (stage 15)

```ts
const chain = post.chain('film', { taa: { on: true }, ao: { strength: 0.8, radius: 0.6 } }, { world });
const vol = world.volume({ density: 0.03, anisotropy: 0.6, steps: 48 });      // light shafts from world.shadows
const sky = gfx.pass(raymarchGlsl, { … }, { temporal: { scale: 0.5 } });        // a quarter of the pixels a frame
update(s) { chain.params.dof.aperture = 0.01 * s.k(1); chain.params.motionBlur.shutter = 0.5; }
render(out) { world.draw(); gfx.copy(world.target, chain.input); vol.render(chain.input); chain.render(out); }
```

- A chain made with `{ world }` runs **world stages** before bloom, each off at its zero value:
  `ao` (GTAO at half resolution from depth alone: 2 slices × 4 steps, a 4x4 pattern, a depth-aware blur and
  upsample; `strength`, `radius` in world units) → `dof` (`aperture` = blur of infinity as a fraction of the frame height, `focus` in world units or `null` for
  the camera's look target from `shots`/`rig`, `maxBlur`, `samples`; half resolution, scatter-as-gather on a
  golden-angle spiral, so a sharp subject keeps its edge and small highlights become bokeh discs) →
  `taa` (`on`, `clamp`, `frames` = live history length, default 10, `still`) → `motionBlur` (`shutter` in 60 Hz frames, 0.5 = 180°; camera motion from depth and the camera of the last
  two logic steps — not frames, so it does not depend on the refresh rate and seeks reproduce it; objects
  moving on their own are not blurred). Draw the world in the same frame, before `chain.render`.
  The noise patterns of AO and DOF move every frame only with TAA on (it averages them before motion blur);
  without TAA, and in motion blur always, they hold still, so nothing flickers.
- **TAA**: the world draws with a Halton sub-pixel jitter (after shadows and culling, which do not see it) and
  the chain folds each frame into a history: reprojected with depth and both cameras, read with Catmull-Rom,
  clipped to the current neighbourhood in YCoCg, blended in a perceptual space. It smooths what MSAA cannot:
  shader noise, specular, thin rods, sub-pixel points. The clip also smooths away highlights thinner than a
  pixel that only some jitter positions catch (sparkles on thin rods). For held shots of static scenery
  `still: 6` clips 6 times wider and blends in linear light where the history did not move (the camera
  holds), and keeps them (bench `optics/1`, see ENGINE_ROADMAP stage 15); content that changes on its own
  under a still camera then ghosts more (bench `pbr/3` with animated hooks), so the default is 1 (off).
  `clamp: 0` drops the clip everywhere, also where the camera moves.
- **Temporal passes** (`gfx.pass(…, { temporal: { scale, clamp, frames } })`, also `world.pass`): render
  `scale` (1/2, 1/3, 1/4) of the pixels each frame at a jittered position inside each n x n block and resolve
  into a history at full resolution; each pixel gets an exact sample of its own every n² frames. The shader
  sees `uRes` = the output size and vUv at its sample; seed per-frame noise with `uFrame`. A `world.pass` is
  reprojected with the world's camera motion. Below full resolution only pixels that got their own sample
  clip the history (faint stars stay). stardust `cloud` runs this way: 3.4–3.7 ms instead of 10–12.5 ms
  (RTX 5060, 1080p).
- **Volumetric light** (`world.volume()` → `{ params, render(target), dispose }`): the world's lights scattered
  by the air up to the first surface (Henyey-Greenstein, `density`, `anisotropy`, `height`/`falloff`), the
  first directional light shadowed by `world.shadows` (one hardware-filtered tap per step), marched at half
  resolution as a temporal pass and added over the image. Extinction of what lies behind is the fog's.
- **Determinism**: a live history depends on the frames before it, so captures converge instead —
  `debug.capture()` renders the same instant as many times as the temporal users ask (TAA 8, a pass at 1/2:
  16) with the jitter sequence restarted, and every history is the exact mean of its samples (no reprojection,
  no clipping): the supersampled frame, identical on every run and in any seek order. Frames without
  temporal users render once, as before. `npm run test:temporal -- stardust` checks quality: PSNR of the
  converged frame, of a live history after 32 frames, and of a single full-resolution frame against a
  full-resolution 16-sample reference, plus "moving": the live history after 32 frames while the scene runs,
  against the converged frame of the instant it reaches (lag, ghosting, cell grids in motion)
  (`tests/temporal/<deck>.json` with per-address `limits`, `--out dir` saves the images).
- Cost on an RTX 5060 in 1080p (bench `optics`): AO 0.22 ms, TAA 0.11 ms, DOF 0.27 ms (32 samples), motion
  blur 0.15 ms (16 samples).

## Post and quality

Target hardware: a discrete GPU of the RTX 5060 class, at full quality and with headroom in the frame budget.
Integrated graphics is not a target (measured ~42× slower, ENGINE_ROADMAP §2.3): the main presentation is not
cut down for it; a weak-device variant, if ever needed, is a separate profile that leaves strong GPUs unchanged.

```ts
create({ gfx, post }) {
  const chain = post.chain('night', { bloom: { strength: 0.4 } });  // deck preset + overrides
  return {
    update(s) { chain.params.exposure = -1 + s.k(0, 0, 2); u.uSteps.value = s.quality; },
    render(out) { pass.render(chain.input); chain.render(out); },     // linear HDR in, display out
    dispose: () => chain.dispose(),
  };
}
```

- A chain starts neutral (AgX, nothing else). Looks belong to the deck:
  `createDeck({ post: { presets: { night: { bloom: {…}, grain: {…} } } } })`. All stages share one
  shader program; a stage with amount 0 costs nothing but its uniforms. Bloom runs only when
  `bloom.strength` or `halation.amount` > 0. `chain.input` and the bloom pyramid are transient
  (`{ persistent: true }` as the third argument keeps an input of the chain's own).
- `chain.params` is a plain object: tonemap `'agx' | 'aces' | 'soft' | 'none'`, exposure (EV),
  white balance, lift/gamma/gain, contrast, saturation, LUT (`parseCube(text)` of a `.cube?raw`
  import, or `lutFromFunction`), vignette, grain (canvas pixels), fade.
- Dynamic resolution: scenes and resizable targets run at the render size = canvas x tier scale;
  below scale 1 `present` upscales edge-directed (EASU-like, one pass: 12 texels, a Lanczos-2-like kernel
  stretched along edges, clamped to the 2x2 texels so it cannot ring) with clamped extra contrast.
  Tiers go down a ladder of single steps (below); `s.quality` (detail) drops last, to 0.75 and 0.5.
- Quality profiles (stage 17): a `QualityProfile` sets every knob — `scale`, `detail` (`s.quality`),
  `particles` (share to draw), `lodBias` (instance LOD: each unit halves the sizes the level choice sees),
  `shadows` (`'off' | 'static' | 'csm'`) and `shadowSize`, `post` (`bloomLevels`; `dof`, `mb`, `ao`, `volume`:
  0 off, 1 reduced — half the taps, AO at quarter resolution, half the volume steps —, 2 as set; `taa`),
  `raymarch` (step multiplier), `memory` (MB ceiling). Presets `ultra` (nothing capped: tier 0, the frames of
  before), `high`, `mid`, `low` (`PROFILES`). The automatic ladder starts at `quality.top` (default ultra)
  and follows `quality.order` (default `DEFAULT_ORDER`: volume, AO, DOF, raymarch, motion blur, then
  particles, LOD, shadows, and resolution only after them). A step whose knob no scene on screen reads is
  skipped: scenes and engine parts report what they read (`gfx.use(knob)`; reading `s.profile.*` or
  `s.quality` does it). Up again with a GPU timer: straight to the best tier that fits with margin, after 3 s of
  calm (1 s when the GPU time is under 45 % of the budget) — 0.7–2.4 s after the load goes away on the
  stand; hysteresis per step (a failed probe doubles that step's wait).
  ```ts
  update(s) {
    u.uSteps.value = 96 * s.profile.raymarch;              // honours the raymarch knob
    points.count = Math.round(N * s.profile.particles);    // and the particles knob
  }
  createDeck({ quality: { order: [['ao', 0], ['scale', 0.8], ['particles', 0.5]] } });   // a deck's own order
  createDeck({ quality: { profile: 'mid' } });              // a fixed profile (no adaptation)
  ```
  `?quality=mid` (or `ultra`, `high`, `low`; `auto` = the ladder) pins a profile from the URL, the HUD has a
  selector, `__deck.debug.quality('low' | { … } | null)` does it from code.
- Memory budget: over `profile.memory` MB (WebGL bytes when `?debug`/`?profile` counts them, else the
  render-target estimate) the current scene's neighbours are parked as well and background warm-up stops;
  still over 2 s later the scale steps down (automatic mode). Below 70 % for 5 s everything comes back. ultra has no ceiling
  (`quality.memory` sets one for the ladder), high 2048, mid 1024, low 512.
- The tier belongs to the scene: each scene is timed during the warm-up and gets the best tier its own
  cost fits (shown at once on arrival, start included), a transition the tier both scenes fit together.
  One heavy scene no longer lowers the others: on an RTX 5060 in 4K every stardust scene starts at full
  resolution except `cloud` (scale 0.5). `SceneDef.quality = { tier, cost }`: `tier` is the best tier the
  scene is ever shown at (a floor), `cost` its GPU ms at full resolution until it is measured.
  `debug.state().scenes[i]` shows each scene's measured `cost` and its `tier`. Without a GPU timer
  (Firefox, Safari) a scene's cost stays the warm-up estimate, so the tier frames settled it on is
  remembered and the next visit starts there. Down fast, up slow, never up during a transition; with
  `EXT_disjoint_timer_query_webgl2` the GPU time decides (late frames with an idle GPU are ignored).
  Without it, a step down that does not make frames faster (after up to 3 more tries, since vsync
  hides small gains) is undone and the interval is taken as a frame-rate cap (30 Hz projector,
  power saver) until frames get faster again; `deck.quality().capMs` shows it.
- Below full resolution, screen text that a scene draws into its `out` is drawn over the upscaled
  frame at canvas resolution (`sharpText`, default on; not during transitions). It always ends up
  above the rest of the frame, so draw text last; text drawn into other targets stays as it is.
  Before a transition the tier drops ahead of time if the two scenes' known costs do not fit.
  Options: `createDeck({ quality: { fps, profile, top, order, memory, tiers, auto, initial }, maxPixels })`
  (`initial`: a fixed tier for the first scene; `tiers`: the pre-stage-17 ladder of `{ scale, detail }`).
- Warm-up: before the first frame every scene is initialised (loads overlap), every transition the
  warm-up plays is created, and the programs of every pass and world are created at once
  (`gfx.compile()`: hidden objects included, msaaEncode patches applied) so the driver compiles them in
  parallel (`KHR_parallel_shader_compile`; the loader shows "Compiling shaders"). Then every scene is
  rendered at every beat and every transition once; each scene's last beat is timed (best of two frames)
  for its tier. Far scenes are parked again right after their turn. stardust on an RTX 5060: ready in
  2.9 s in 1080p (was 8.0 s with a cold shader cache) and 3.4 s in 4K (was 10.0 s).
  `warm: 'near'` warms only the start scene's neighbours and the rest in the background.
- Lost WebGL context (also while loading): the deck stops, waits for the restore, calls `restore()`
  on scenes and transitions (redraw anything baked once), warms up again and continues at the same
  position. Browsers log harmless "object does not belong to this context" warnings meanwhile.
- Captures: the start tier depends on the machine, so pin it (`debug.tier(0)`, or
  `quality: { auto: false, initial: 0 }`); the sandbox's `?t=` does that.

Keys: → / space / click next, ← / right-click back, Home/End, F full screen, A auto, `.` or B black, M mute,
O overview, P presenter window, H help (see Presenting).
Dev console: `__deck.debug.seek('orbits/2@1.4')`, `__deck.jump('orbits', 1)`, `__deck.debug.freeze(0.5)` holds transitions at time progress q,
`__deck.debug.handoff(false)` makes every handoff absent (to see the fallbacks),
`__deck.debug.step(2)` runs 2 s of logic in fixed steps, `__deck.debug.tier(3)` pins a quality tier
(`null` = auto), `__deck.debug.quality('mid')` pins a profile, `__deck.quality()` shows tier, profile and
timings. Sandbox: `?load=4` multiplies the raymarch steps of `abyss` and `ember` to stress dynamic
resolution; `sandboxLoad(n)` in the console changes it live (`npm run test:quality` drives that). The sandbox accepts `?t=2` in the URL for that,
so a headless screenshot shows an exact moment (keep `--virtual-time-budget` small or absent: frames
rendered during it move time on past `t`):
`msedge --headless=new --window-size=1920,1080 --screenshot=out.png "file:///…/dist/sandbox.html?t=2#type/4"`.

## Presenting

Press **P** in the show: a presenter window opens (the same file with `?presenter`; it runs no WebGL and
no sound). It shows a live picture of the show, the next beat or slide, the notes of the current beat
(`SceneDef.notes`, one string per beat; A− / A+ size, remembered), beat dots, every slide as a clickable
strip, a talk timer (starts with the first slide change; click or T pauses it, reset), the clock and the
auto / black / mute state. Its keys and buttons drive the show; the show's keys update it. It reconnects
by itself after either window reloads; a window opened by hand with `?presenter` connects too (same
browser). The link is a BroadcastChannel plus direct postMessage from same-origin windows (`engine/ui/link.ts`).
A presenter window follows one show only — the window that opened it, else the first it finds — and warns
when another show window of the deck is open (a forgotten tab); its commands reach only that show, and
none are taken while the show is still loading (the show's state says when it takes navigation, `ready`,
and the presenter sends none before that, so a press made during loading cannot wait in the show's message
queue and land right after it starts; the presenter shows "show loading" meanwhile).

- **Second monitor:** open the deck, press P, then F in the show. With the presenter window on the same
  monitor, F sends the show full screen to another monitor (Window Management API in Chrome / Edge; the
  browser asks once, and if that question used up the key press, F again does it). Elsewhere F is plain
  full screen on the show's monitor. The display is kept awake while the show is visible (Wake Lock).
- **Overview (O):** every slide as its runtime thumbnail; arrows / 1–9 / Home / End choose, Enter or a
  click jumps, Escape closes. Auto mode waits while it (or the help, H) is open.
- **Thumbnails** are taken while the deck warms up (each beat's end is rendered then anyway): 320×180
  JPEG of the 1920×1080 safe frame; beats warm-up could not picture (tiny window while loading,
  `warm: 'near'`) are taken the first time the beat is complete on screen. `deck.thumbnail(scene, beat?)`.
- **Auto mode (A):** each beat rests `hold` seconds (beat's own, else `auto.hold`, default 3) after it
  finishes. `createDeck({ auto: { hold, loop, start } })`, or `?auto` / `?loop` in the URL for a kiosk.
- **Reduced motion:** with `prefers-reduced-motion: reduce` every transition is replaced by its `calm`
  ref (`TransitionDef.calm`, default `'fade'`; `false` keeps it) and scenes see `s.reduced` to calm their
  own camera moves. `reducedMotion: true | false | 'auto'`, `?motion=reduce|full`. Seeks and visual tests
  are not affected.
- **No WebGL 2:** the deck shows still images of each beat (built with `--stills`: every beat rendered
  headless at 1280×720 as WebP, `--stills-size`, `--stills-quality`) with the same keys and hash; N shows
  the notes. Without stills, a title card per beat. `createDeck` resolves to null then (and in a presenter window).
- **Context lost for good:** if a lost WebGL context is not back within `lostFallback` seconds (default 4),
  the still images (or the runtime thumbnails) take over at the same beat; navigation, the presenter
  window and the hash keep working, and when the context returns the show continues where the stills are.
- `createDeck({ ui: { overview, help, presenter, toasts, mirror: { fps, width } } })` switches parts off
  (`ui: false`: none); `title` names the deck in the presenter window (default `document.title`).

## Sound

Sounds are code: a deck defines them in `audio/sounds.ts` and a two-line worker renders them while the
deck loads (in the order the show reaches them, start scene first). Every take is computed at 48 kHz from
a seed, so the same deck sounds the same every time (bit for bit within one JS engine — V8 in Chrome, Edge
and Node; Firefox and Safari may differ in the last bits of `Math.sin`/`exp`); nothing is downloaded or
decoded at show time.

```ts
// audio/sounds.ts — DSP toolkit and types from '@engine/audio/synth'
export const sounds = defineSounds({
  drone: { dur: 2 ** 19 / SR, loop: true, tail: 0, gain: 0.3,              // padsynth output loops by itself
    render(o, r) { const x = padsynth({ n: 2 ** 19, f0: 55, partials: [[1, 1], [2, 0.5]], r }); o.l.set(x); o.r.set(x); } },
  ping: { dur: 1.5, variants: 4, render(o, r, v) { /* write o.l / o.r per sample */ } },
  whoosh: { dur: 1.9, mark: 0.85, span: 1.4, render(o, r) { /* … */ } },  // mark = the hit, span = its length
});
// audio/synth.worker.ts
import { serveSynth } from '@engine/audio/worker';
import { sounds } from './sounds';
serveSynth(sounds);
// main.ts
import SynthWorker from './audio/synth.worker?worker&inline';
await createDeck({ …, audio: { synth: () => new SynthWorker(), volume: 0.8, seed: 1 } });
```

Where sounds play:
- **Cues:** `{ at: 0.4, sfx: 'ping' }` or `sfx: { use: 'ping', pan: -0.5, gain: 0.7, detune: 100 }` — forward
  only, once, like every cue. A sound with `variants` plays a different take each time, never twice in a row.
- **Beds:** `SceneDef.audio = { bed: { use: 'drone', gain: (s) => s.p[1], cutoff: (s) => 400 + 4000 * s.p[2] } }`
  (one ref or a list; numbers or functions of the scene state, cutoff = low-pass Hz). Transitions crossfade
  beds by time progress; a bed both scenes use keeps playing at its level. Blacking out ducks beds and music.
- **Transitions:** `TransitionDef.audio = { sound: 'whoosh', at: 0.5 }` lands the sound's `mark` at time
  progress 0.5. The sound is stretched (playback rate within 0.6–1.6, `stretch: false` / `[lo, hi]`) so its
  `span` matches the run, speeds up with a hurry, goes quiet while a scrubber holds the run and fades
  when a jump cuts it short; a sound due at the very end (`at` near 1, or skipped over by a hurry) starts
  as the run ends instead of being lost. Going back: `reverse: 'mirror'` (default for mirrored transitions) plays it
  reversed, `'same'` forwards (default for `reverse: 'own'`), another ref or `false`.
- **Interaction:** `ctx.audio.play('ping', { pan })` in a scene's `pointer` handler; `deck.audio.play(…)` from deck code.
- **Animation events:** `ctx.audio.when(key, condition, sound, opts?)` from `update` plays the sound the
  frame the condition turns true and re-arms when it turns false — `audio.when('ring', ring > 0.97, 'thud')`,
  a beam facing the camera, a distance crossing a line. Arriving at a pose (entering, going back, a seek)
  only notes the condition; nothing fires while the scene plays backwards unless `back: true`.
- **Animation voices:** `ctx.audio.voice(key, 'wind', { gain, rate, pan, cutoff })` from `update` keeps a
  looping sound whose level, pitch, pan and low-pass follow the animation; it fades out when the scene stops
  asking. Mixed by the scene's share of the screen, like beds.
- **Music (the score):** `audio: { score: { bpm, meter?, layers: { pad: 'score-pad', arp: { use: 'score-arp', enter: 'beat', fade?, gain? } }, default? } }`
  — looping layers (each a whole number of bars; a warning says when one is not) on one clock. Scenes set
  layer levels: `SceneDef.audio.music = { pad: 0.7, arp: (s) => s.p[1] }` (numbers or functions of the state:
  layers follow beats). Transitions crossfade the levels; a layer comes in on the next bar (or beat, or `now`)
  at the offset the clock says, so layers that come and go stay in time; level changes glide over `fade`
  (default one bar). A scene with no levels (and no `default`) lets the music fade out; when nothing plays
  the clock stops and the next layer starts a new downbeat. `bars(n, bpm)` / `bpmFor(samples, n)` (synth)
  size the layers; `addNote` writes notes whose decay wraps round the loop point and `loopFx` runs reverb or
  delay over a loop without a seam.
- **Stingers on the grid:** `sfx: { use: 'sparkle', sync: 'beat' }` (cues, `play`, `when`) starts on the
  score's next beat or bar while it plays (right away when it does not). `deck.audio.clock()` → bar, beat, phase.
- **Samples** (music, recordings): `audio: { samples: { theme: { src: themeUrl, loop: true } } }` with an
  imported Opus/MP3/WAV file; decoded while loading, then used by name like any synth sound (loops go to the
  music bus).

Groups → buses `sfx`, `bed`, `music` → master → limiter. A sound joins a **group** with `group: 'accents'`
(SoundDef or SampleDef; `AudioOptions.groups` sets starting levels); `deck.audio.level(name, v?)` reads or sets
the live level of `'master'`, a bus or a group (the dev HUD has a slider; `state().levels` lists them). The AudioContext starts on the presenter's first key or
click (browser rule; before that the deck is silent; sounds of that first gesture already play).
Scene updates run during warm-up and background prewarm are silent too. M mutes and suspends the audio thread. Seeks,
`debug.step`, captures and visual tests make no sound; headless runs (webdriver) and `?audio=off` get no
audio at all (`?audio=on` forces it). `deck.audio.state()` lists every take with its samples hash (equal hash
= identical audio), synth and main-thread milliseconds, the score (`music`: clock, layer levels and the beat
each started on), scene voices, levels and one-shot counters; the dev HUD shows the state, the score's bar
and layers, a level slider and a mute button.
Sandbox: 15 sounds in 22 takes (3 beds, 2 score layers, 1 voice loop, 5 one-shots, 4 transition sounds), <1 ms
each on the main thread. Stardust: 30 sounds in 36 takes; its score — 5 layers, D minor, 8 bars at ≈ 87.9 bpm —
doubles the synth work (Node: 3.0 s for the score and the two animation sounds, 3.1 s for the rest), rendered in
the worker while the deck loads, the opening scene's layers first.

## Dev tools, captures and visual tests

**Frame addresses** name any reproducible frame: `orbits` / `orbits/2` (end of beat 2),
`orbits/2@1.25` (1.25 s after beat 2 started, delay included), `orbits>prism@0.4` (the transition at time
progress 0.4), `prism>orbits@0.4` (the same pair going back); in `capture` and `frames.json` a `#fallback`
suffix renders the frame with handoffs off (`debug.handoff(false)`). `deck.debug.seek(address)` reaches it in fixed
1/60 s steps from a reset with deck time 0 (earlier beats complete, the leaving scene of a transition at
the end of its last beat), so the same address always gives the same pixels; a seeked transition is held
until the presenter navigates. `debug.pause(on)`, `debug.address()`, `debug.capture()` (PNG data URL of a
frame rendered right now; with TAA or temporal passes on screen, the converged frame — see Post v2),
`debug.temporal({ scale, frames, live })` (tests: force every temporal pass's scale, the subframes per
capture, or plain live frames), `debug.state()`. Scenes must derive what they draw from `SceneState`
(and their own seeds): a scene that accumulates hidden state across frames will not reproduce.

**Dev HUD** (dev server; `` ` `` toggles it, `?dev` shows it at start): scene / beat / time, fps, frame and GPU
ms, quality tier, render targets and their memory, the running transition. Drag the beat bar to scrub the
scene, pick a neighbour pair and drag q to scrub a transition (both pause), +1 frame, handoffs on/off,
pin a tier, copy the address for `npm run capture`. After a click the HUD gives the keyboard back, so Space and the arrows navigate again.
The memory line adds what the deck really asked WebGL for (textures, renderbuffers, buffers). **profile** shows
GPU ms per section (self and with children) and draw calls, over 1 s windows.

**Inspector** (dev server; **I** toggles it, `?inspect` or `?inspect=scene|camera|targets|perf` opens it at start),
for the worlds of the scenes on screen (both during a transition; pick one at the top):

- **scene** — objects, meshes, triangles, lights, origin; every instance set with its count, visible / total
  chunks, instances per LOD level and the ones the vertex shader decides, and live `detail`, visibility and
  shadow switches; the object tree (layers included) with visibility boxes. Select an object to see its
  transform and copy it as a `track()` key.
- **camera** — the camera's pose as `world.shots` thinks of it (`pos`, `look`, `fov`, `roll`; the look target
  is `world.lookDist` ahead). **copy shot** / **copy rig key** / **copy base pose** give code such as
  `{ beat: 2, pos: [12.5, 3, -40], look: [0, 0, 0], fov: 35 }` (beat, from, to from the fields; the beat follows
  the deck until you edit it). **fly** (or **C** while the inspector is open) draws the world from a free
  camera: WASD, Q/E down/up, Z/X roll, drag to look, wheel = speed, Shift ×4; copies then take the free camera.
  The scene's own camera is untouched (`devSteer` in engine/gfx/world.ts), so scene logic and `project` go on
  as before; keys and drags on the canvas do not reach the deck while flying.
- **targets** — every render target: label and owner (`frame A`, `world · scene optics`, `post bloom 3 ·
  transition warp`...), size and scale, format (`half×4 +zt`: 4× MSAA with a depth texture, `+zc`: a compare
  sampler), memory, `leased` / `idle` for the shared pool. Click a row to see the target live in a box over the
  frame: `rgb` as it is, `linear` HDR made viewable (exposure, x/(1+x), sRGB), `alpha`, or `depth`
  (1 − d^k); NaN and infinite texels show magenta. The box is drawn into the canvas, so captures show it too.
  Give your own targets a name with `gfx.target({ label })` / `gfx.transient({ label })`.
- **perf** — the last two minutes: CPU and GPU frame time (median and p95 per second), GPU time per section
  stacked by self time (the heaviest seven and the rest), GPU memory (all GL, textures, the target estimate)
  against the memory budget.

The HUD's profile and the perf graphs share one profiler (engine/dev/feed.ts): it runs while either is open.
The last copied snippet stays in the panel (and in the console) when the clipboard is unavailable.

**Profiler** (`deck.debug.profile(true | false)`, any build with `?debug`): the frame is cut into consecutive
timer-query segments, one per labelled section — `scene:<id>`, `transition:<id>`, and inside them `world`,
`post` (`bloom.down`, `bloom.up`, `composite`), `text`, `fx.prepare`, `fx.blur`, `copy`, `present`, and any
`gfx.pass(…, { label })` / `gfx.draw(…, { label })` / `gfx.profiler.push(label)`…`pop()` of a deck. The report
has per frame: CPU ms of the deck's frame function, GPU ms (sum of the segments), draw calls, triangles, points,
objects (instances drawn); per section: mean GPU self / total ms and counters; plus memory and startup (time to
ready, warm-up, programs linked). Timer queries cannot nest, so while it runs the profiler's segments also feed
the quality controller. GL statistics (`engine/gfx/glstats.ts`) are installed in dev builds and with `?debug`
or `?profile`: they wrap a few GL calls; no pixel changes (visual tests run with them).

**Benchmark** (`npm run bench -- <deck> [address...]`): builds, opens `?debug&profile` in headless Edge on the
**real GPU**, pins tier 0, and for every beat end and every neighbour transition at q 0.5 (or the given
addresses), 3 rounds of 1 s each; the rounds go across all addresses in turn (round 1 of every address, then
round 2, ...), so a stretch of outside load spoils one round of many rows, not every round of a few. Each round
seeks, settles (0.5 s, then 0.15 s) and throws away warm-up frames (0.6 s, then 0.3 s). Frames are rendered
back to back by `debug.measure()` with the live loop silent: at a 60 Hz cap a light frame lets GPU clocks drop
and its time inflate several-fold, and a heavy frame drawn by the live loop between batches doubled times at
random. The best round is kept (other GPU users only add time); rows whose rounds differ by more than 10 % are
marked UNSTABLE. A `--check` right after `--save` (RTX 5060): GPU-bound rows within ±2 %, CPU-bound rows
within 0.1 ms. `--save` writes `tests/perf/<deck>/<machine>@<WxH>.json` (stored: RTX 5060 for stardust and bench, Intel UHD
for stardust, sandbox and bench), `--check` compares against it
(slower = GPU median +10 % and +0.3 ms, or CPU median +10 % and 3 ticks of the browser clock), measures the
slower rows again in a fresh page, keeps the better result and exits 1 if they are still slower;
`--sections` prints the section tree, `--json file`, `--size`, `--tier`, `--seconds`, `--rounds`; unknown
options are refused. A `*` after the GPU time marks a **CPU-bound** row (CPU ≥ 80 % of GPU): timer queries
measure the GPU timeline including its idle gaps, so there the "GPU" time is really the submission time.
CPU times are multiples of the browser's coarsened clock (0.1 ms on a file:// page; printed as "cpu clock").
Without GPU timer queries (Firefox, some drivers; SwiftShader exposes them but never answers, which is detected
after 3 s) each measured frame ends with `gl.finish()` and its wall time is the GPU time (`gpuSource: 'finish'`,
no per-section GPU times). Compile time is what WebGL calls wait for: ANGLE compiles in the background, so most
of the cost shows in the warm-up time instead.

**Shader hot reload** (dev server): saving a `.glsl` swaps the new source into every live material that
uses it (also through `#include`) and recompiles it; position, state and targets stay. A compile error is
logged by three and that material draws nothing until the next save. Editing `.ts` still reloads the page
(the hash keeps scene and beat).

**Show test** (`npm run test:show -- <deck>`): builds with stills and rehearses in headless Edge — presenter
window (connects, mirrors, notes, controls both ways, either window reloaded, presses while the show loads,
a second show tab, opened by hand), overview, help, black, auto,
reduced motion, a lost context taken over by stills and restored at their position, every beat walked
with the keyboard, and a browser started without WebGL. Any error the pages log fails it (1–2 min).

**Captures and visual tests** drive the built single file (`dist/<deck>.html?debug` exposes `__deck` in any
build) in headless Edge (Chrome as fallback) via `playwright-core`; no browser download. By default WebGL
runs on SwiftShader, so pixels match across machines (`--gpu` for the real GPU; baselines made one way
only match that way). Tier 0 is pinned and logic paused.
- `npm run capture -- <deck> <address...> [--out dir] [--size 1280x720] [--no-build]`
- `npm run test:visual -- <deck> [--update] [--only text] [--no-build]` reads
  `tests/visual/<deck>/frames.json` (`size`, `tolerance` per channel, `maxDiff` fraction of pixels, `frames`).
  Baselines are `<address as file name>.png` beside it; failures write `.actual.png` and `.diff.png`
  (differing pixels in yellow over a dimmed frame) to `__diff__/` and exit with 1.
  Sandbox: 22 frames at 640x360 (grain and dither keep PNGs from compressing: ~8 MB), bit-identical run to run.
  Errors the page logs fail the run: during a frame they fail that frame, while loading (warm-up compiles
  every shader, so a broken shader shows up there) they fail the whole run, and `--update` then stores
  nothing. A deck that crashes or shows its fallback while loading fails at once. Baselines no frame names
  are reported as stale (`--update` removes them). A failing run lists the uncommitted changes in the deck,
  engine and tools it was built from.
  Run tests on a tree you are not editing: they build what is on disk at that moment.
- `npm run test:passes -- <deck> [--no-build] [--gpu]` reads `tests/passes/<deck>.json`: from an address, logic
  steps `step` seconds (`debug.step`) before each of `frames` rendered frames, and a profiler section must run in
  none or every one of them (`"expect": "none" | "every"`). Bench: the static shadow of `pbr` is not re-drawn
  while the camera and 8 lights move or a surface animates; its cascades are re-drawn every frame of a flight.
  Frames the profiler drops (a disjoint timer event) are not counted.

## Shaders

`.glsl`, `.vert`, `.frag` files import as strings. `#include "color"` resolves to
`engine/shaderlib/color.glsl`; `#include "./x.glsl"` is relative to the file. Each file is
included once per shader; missing files and cycles fail with file and line. Production
builds strip comments and blank lines.

Pass fragments get this prologue automatically: `in vec2 vUv; out vec4 o; uniform vec2 uRes; uniform float uTime;`.
