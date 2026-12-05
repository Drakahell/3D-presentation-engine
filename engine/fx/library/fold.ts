// Fold: the leaving frame pleats into an accordion of strips hinged at one
// side, then the pleated stack swings away like a door, showing the back of
// the paper in the next scene's colour ('palette' of B, then A), and the next
// scene is uncovered behind it. Params: strips (default 7), from 'left' |
// 'right' (the hinge; default: the side away from B's 'point', else left).
// Reverse: mirror (the door swings back and the pleats flatten).
import { BufferAttribute, BufferGeometry, DoubleSide, GLSL3, Mesh, RawShaderMaterial, Scene, Sphere, Vector3, Vector4 } from 'three';
import { ease } from '../../core/math';
import type { TransitionDef } from '../transition';
import { timeline } from '../timeline';
import frag from './fold.frag.glsl';
import vert from './fold.vert.glsl';
import { paletteLinear } from './util';

function strips(n: number): BufferGeometry {
  const pos: number[] = [];
  for (let j = 0; j < n; j++) {
    // two triangles per strip, front facing the viewer when flat
    pos.push(j, 0, j, 1, j + 1, 0, j + 1, 0, j, 1, j + 1, 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 2));
  g.boundingSphere = new Sphere(new Vector3(), 1e6);
  return g;
}

export const fold: TransitionDef = {
  id: 'fold',
  dur: 1.9,
  needs: ['handoff:palette', 'handoff:point'],
  params: { strips: 7, from: 'auto' },
  linked: { exit: [0, 0.6], enter: [0.4, 1] },
  create({ gfx, view }) {
    const scratch = gfx.target({ type: 'half', depth: true, samples: 4, label: 'fold scratch' });
    const back = new Vector3();
    const uView = new Vector4();
    const material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        tSrc: { value: null },
        uView: { value: uView },
        uStrips: { value: 7 },
        uFold: { value: 0 },
        uSwing: { value: 0 },
        uFlip: { value: 0 },
        uBack: { value: back },
        uFade: { value: 1 },
      },
      side: DoubleSide,
      transparent: true,
    });
    const mesh = new Mesh(new BufferGeometry(), material);
    mesh.frustumCulled = false;
    const scene = new Scene();
    scene.add(mesh);
    let n = 0;
    const tl = timeline({ fold: [0, 0.55, ease.io3], swing: [0.3, 0.92, ease.in2], fade: [0.82, 1] });
    return {
      render({ A, B, out, p, params, handoff }) {
        const want = Math.max(2, Math.min(24, Math.round(Number(params.strips) || 7)));
        if (want !== n) {
          n = want;
          mesh.geometry.dispose();
          mesh.geometry = strips(n);
        }
        let flip = params.from === 'right';
        if (params.from !== 'left' && params.from !== 'right') {
          const pt = handoff.get('point', 'b');
          flip = pt ? pt.x < view.x0 + view.w / 2 : false; // hinge away from where the next subject is
        }
        const k = tl(p);
        uView.set(view.x0, view.y0, view.w, view.h);
        const u = material.uniforms;
        u.tSrc.value = A.texture;
        u.uStrips.value = n;
        u.uFold.value = k.fold * 1.3;
        u.uSwing.value = k.swing * 1.75;
        u.uFlip.value = flip ? 1 : 0;
        u.uFade.value = 1 - k.fade;
        paletteLinear(handoff, ['b', 'a'], 0, [0.85, 0.82, 0.76], back);
        // B behind the stack, revealed as the strips swing away
        gfx.clear(scratch);
        gfx.copy(B, scratch);
        gfx.draw(scene, view.camera, scratch, { clear: false, label: 'fold' });
        gfx.copy(scratch, out);
      },
      dispose() {
        mesh.geometry.dispose();
        material.dispose();
        gfx.free(scratch);
      },
    };
  },
};
