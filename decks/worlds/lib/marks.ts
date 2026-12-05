// Screen-size rings and a reticle at world points (see marks.vert.glsl).
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, GLSL3, Points, RawShaderMaterial, type IUniform } from 'three';
import frag from './marks.frag.glsl';
import vert from './marks.vert.glsl';

export interface Mark {
  pos: readonly [number, number, number];
  /** Radius in stage pixels. */
  r: number;
  reticle?: boolean;
  /** Reveal order 0..1. */
  delay?: number;
}

export interface Marks {
  points: Points;
  u: { uPx: IUniform<number>; uShow: IUniform<number>; uFocus: IUniform<number>; uSpin: IUniform<number>; uTime: IUniform<number>; uAvoid: IUniform<[number, number, number, number]>; uColor: IUniform<Color>; uFocusColor: IUniform<Color> };
  dispose(): void;
}

export function marks(list: readonly Mark[], color: Color, focusColor: Color): Marks {
  const pos = new Float32Array(list.length * 3);
  const mk = new Float32Array(list.length * 3);
  list.forEach((m, i) => {
    pos.set(m.pos, i * 3);
    mk.set([m.r, m.reticle ? 1 : 0, m.delay ?? 0], i * 3);
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('aMark', new BufferAttribute(mk, 3));
  const u = { uPx: { value: 1 }, uShow: { value: 0 }, uFocus: { value: 0 }, uSpin: { value: 0 }, uTime: { value: 0 }, uAvoid: { value: [0, 0, 0, 0] as [number, number, number, number] }, uColor: { value: color }, uFocusColor: { value: focusColor } };
  const m = new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: vert, fragmentShader: frag, uniforms: u, blending: AdditiveBlending, transparent: true, depthWrite: false, depthTest: false });
  const points = new Points(g, m);
  points.frustumCulled = false;
  points.renderOrder = 10;
  return {
    points,
    u,
    dispose() {
      g.dispose();
      m.dispose();
    },
  };
}
