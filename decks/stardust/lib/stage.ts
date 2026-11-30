// Scene background passes in stage coordinates (see space.glsl): uC / uH keep
// objects at their stage position and size on any aspect ratio.
import type { Fx, Gfx, Pass, PassOptions, SceneState, Uniforms } from '@engine';
import { Vector2 } from 'three';

export interface StagePass {
  pass: Pass;
  u: Uniforms;
  /** Call in update(): stage mapping, time and quality. */
  sync(s: SceneState): void;
}

export function stagePass(gfx: Gfx, fx: Fx, frag: string, uniforms: Record<string, unknown> = {}, options?: PassOptions): StagePass {
  const pass = gfx.pass(frag, { uC: new Vector2(0.5, 0.5), uH: 1, uDetail: 1, ...uniforms }, options);
  const u = pass.uniforms;
  return {
    pass,
    u,
    sync(s) {
      const [x, y] = fx.uv(960, 540);
      (u.uC!.value as Vector2).set(x, y);
      u.uH!.value = fx.len(1080);
      u.uTime!.value = s.t;
      u.uDetail!.value = s.quality;
    },
  };
}
