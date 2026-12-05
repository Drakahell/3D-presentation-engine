// Public engine API. Decks import only from here.
export {
  createDeck,
  type Deck,
  type DeckAudio,
  type DeckEvents,
  type DeckInfo,
  type DeckOptions,
  type DeckProfile,
  type DebugState,
  type MemoryReport,
  type StartupReport,
} from './core/deck';
export type { Distribution, ProfileReport, SectionStats } from './gfx/profiler';
export type { GlStats } from './gfx/glstats';
export type { SceneAudio, SceneContext, SceneDef, SceneInstance, ScenePointerEvent, WhenOptions } from './core/scene';
// Sound definitions and DSP live in '@engine/audio/synth' (also loaded by the synth worker).
export type { AudioOptions, AudioState, BedRef, MusicClock, MusicLevels, MusicState, PlayOptions, Quantize, SampleDef, ScoreDef, ScoreLayer, SoundRef, TransitionAudio, VoiceParams } from './audio/engine';
export type { BeatDef, Cue, PointerState, ProfileView, SceneState } from './core/beats';
export { Emitter } from './core/events';
export { clamp, ease, hashString, lerp, remap, rng, smoothstep, type Ease } from './core/math';
export type {
  BeforeFrame,
  StartInfo,
  TransitionContext,
  TransitionDef,
  TransitionFrame,
  TransitionInstance,
  TransitionNeed,
  TransitionParams,
  TransitionRef,
  Window,
} from './fx/transition';
export { cut, fade } from './fx/builtin';
export type { BlurOptions, Flow, Fx, PrepareOptions } from './fx/fx';
export { polyArea, polyCentroid, polyClip, quadToSquare, squareToQuad } from './fx/geom';
export { phase, stagger, timeline, type Phase } from './fx/timeline';
export { instanceHandoff } from './fx/handoff';
export { createStage, type Stage, type StageOptions, type StageRenderOptions } from './fx/stage';
export type {
  HandoffCamera,
  HandoffCameraValue,
  HandoffDepth,
  HandoffHdr,
  HandoffInstances,
  HandoffMesh,
  HandoffPortal,
  HandoffInfo,
  HandoffKind,
  HandoffMask,
  HandoffPalette,
  HandoffParticles,
  HandoffPoint,
  HandoffProvider,
  HandoffQuad,
  HandoffReader,
  Handoffs,
  HandoffValues,
  Side,
  Vec2,
} from './fx/handoff';
export type { DrawOptions, Gfx, Pass, PassOptions, PeekOptions, RenderTarget, Rgba, TargetInfo, TargetOptions, Transient, Uniforms } from './gfx/gfx';
export type { TemporalClock, TemporalOptions } from './gfx/temporal';
export { STAGE_H, STAGE_W, type View } from './gfx/view';
export {
  createWorld,
  loadTexture,
  type Pose,
  type Shot,
  type SteerPose,
  type TextureOptions,
  type Vec3,
  type World,
  type Volume,
  type VolumeOptions,
  type WorldLayer,
  type WorldOptions,
} from './gfx/world';
export type { InstanceBuffers, InstanceSet, InstanceSetOptions, InstanceStats, InstanceWrite, LodLevel, Quat } from './world/instances';
export type { ImpostorOptions } from './world/impostor';
export type { RigKey, RigPose } from './world/rig';
export { track, type TrackKey, type TrackPose } from './world/tracks';
export {
  toColor,
  type DirectionalLight,
  type LightColor,
  type LightPreset,
  type Lights,
  type PointLight,
  type PresetOptions,
  type SkyOptions,
} from './world/lights';
export type { CustomGlsl, Materials, PbrMaterial, PbrOptions, PbrUniforms } from './world/materials';
export type { ShadowOptions, Shadows } from './world/shadows';
export { generate, generateNow } from './world/generate';
export { createPlanet, type AtmosphereOptions, type Planet, type PlanetColor, type PlanetKind, type PlanetMaps, type PlanetOptions, type RingOptions } from './world/planet';
export type {
  ClusterParams,
  GeneratorName,
  Generators,
  InstanceLook,
  NoiseParams,
  PoissonParams,
  RingParams,
  ScatterParams,
} from './world/generators';
export { showFallback } from './ui/fallback';
export type { UiOptions } from './ui/show';
export type { Command, ShowState, TalkClock } from './ui/link';
export { THUMB_H, THUMB_W } from './ui/thumbs';
export type { Text, DrawTextOptions } from './text/text';
export type { BlockOptions, GlyphView, ShowOptions, TextBlock } from './text/block';
export type { ColorLike, LayoutOptions, Rgb, TextContent, TextRun, TextStyle } from './text/layout';
export type { FontFaceSpec, FontOptions, FontRole } from './text/fonts';
export { textFx, type FxInfo, type TextFx, type UnitState } from './text/fx';
export type { ChainOptions, Post, PostChain, PostOptions, PostParams, PostPreset } from './gfx/post';
export { identityLut, lutFromFunction, parseCube, type Lut } from './gfx/lut';
export {
  buildLadder,
  DEFAULT_ORDER,
  PROFILES,
  profileOf,
  type Knob,
  type PostCaps,
  type PostLevel,
  type ProfileName,
  type ProfilePatch,
  type QualityInfo,
  type QualityOptions,
  type QualityProfile,
  type QualityStep,
  type QualityTier,
  type ShadowCap,
} from './gfx/quality';
export { defaultLoader, type Loader } from './ui/loader';
