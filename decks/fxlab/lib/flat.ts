// A flat procedural picture (no world): point and palette handoffs, and for
// the dot lattice its dots as particles.
import { ease, STAGE_H, STAGE_W, type ColorLike, type SceneDef, type TransitionRef } from '@engine';
import frag from './flat.frag.glsl';

export interface FlatSpec {
  id: string;
  title: string;
  look: 0 | 1 | 2 | 3;
  palette: ColorLike[];
  /** Focal point, logical units. */
  point: [number, number];
  enter?: TransitionRef;
}

export function flat(spec: FlatSpec): SceneDef {
  return {
    id: spec.id,
    title: spec.title,
    enter: spec.enter,
    beats: [{ dur: 1.6 }, { dur: 1.6 }],
    notes: [`${spec.title}.`, 'A small change.'],
    create({ gfx, view }) {
      const pass = gfx.pass(frag, { uLook: spec.look, uK: 0, uShift: 0, uSun: [0.5, 0.5] }, { label: spec.id });
      const u = pass.uniforms;
      // the dots of the lattice look, in logical units (its grid is 14 rows of the frame height)
      const dots = (() => {
        const out: number[] = [];
        const n = 14;
        const step = view.h / n;
        for (let y = view.y0 + step / 2; y < view.y0 + view.h; y += step) for (let x = view.x0 + step / 2; x < view.x0 + view.w; x += step) out.push(x, y);
        return new Float32Array(out);
      })();
      return {
        update(s) {
          u.uK!.value = s.k(0, 0, 1.6, ease.out3);
          u.uShift!.value = s.k(1, 0, 1.6, ease.io2);
          const sx = (spec.point[0] - view.x0) / view.w;
          const sy = 1 - (spec.point[1] - view.y0) / view.h;
          u.uSun!.value = [sx, sy];
        },
        render(out) {
          pass.render(out);
        },
        handoff: {
          point: () => ({ x: spec.point[0], y: spec.point[1], r: 80 }),
          palette: () => ({ colors: spec.palette }),
          particles: spec.look === 2 ? () => ({ positions: dots, count: dots.length / 2 }) : undefined,
        },
        dispose: () => pass.dispose(),
      };
    },
  };
}

export const CENTRE: [number, number] = [STAGE_W / 2, STAGE_H / 2];
