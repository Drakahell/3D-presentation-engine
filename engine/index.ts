// Public engine API. Decks import only from here.
export { createDeck, type Deck, type DeckEvents, type DeckInfo, type DeckOptions } from './core/deck';
export type { SceneContext, SceneDef, SceneInstance, ScenePointerEvent } from './core/scene';
export type { BeatDef, Cue, PointerState, SceneState } from './core/beats';
export { Emitter } from './core/events';
export { clamp, ease, hashString, lerp, remap, rng, smoothstep, type Ease } from './core/math';
export type {
  TransitionContext,
  TransitionDef,
  TransitionFrame,
  TransitionInstance,
  TransitionParams,
  TransitionRef,
} from './fx/transition';
export { cut, fade } from './fx/builtin';
export type { DrawOptions, Gfx, Pass, PassOptions, RenderTarget, Rgba, TargetOptions, Uniforms } from './gfx/gfx';
export { STAGE_H, STAGE_W, type View } from './gfx/view';
export { showFallback } from './ui/fallback';
