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
export type { Text, DrawTextOptions } from './text/text';
export type { BlockOptions, GlyphView, ShowOptions, TextBlock } from './text/block';
export type { ColorLike, LayoutOptions, Rgb, TextContent, TextRun, TextStyle } from './text/layout';
export type { FontFaceSpec, FontOptions, FontRole } from './text/fonts';
export { textFx, type FxInfo, type TextFx, type UnitState } from './text/fx';
export type { Post, PostChain, PostOptions, PostParams, PostPreset } from './gfx/post';
export { identityLut, lutFromFunction, parseCube, type Lut } from './gfx/lut';
export { DEFAULT_TIERS, type QualityInfo, type QualityOptions, type QualityTier } from './gfx/quality';
export { defaultLoader, type Loader } from './ui/loader';
