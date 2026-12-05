// Rock pass (planetlab transition): a glTF asteroid (assets/asteroid.glb,
// engine/fx/gltf.ts) on the engine stage (engine/fx/stage.ts) — it rises from
// behind A's planet (hidden by it: the stage camera follows A's camera and
// reads A's depth), tumbles past the lens while A dissolves into B under it,
// and falls away in front of B's planet. Exercises loading, world materials,
// camera following and depth occlusion.
import { createStage, ease, type TransitionDef } from '@engine';
import { loadModel } from '@engine/fx/gltf';
import { Group, Vector3 } from 'three';
import rockUrl from '../assets/asteroid.glb?url';
import mixFrag from './mix.frag.glsl';

const P0 = new Vector3(-0.6, 0.15, -2.6);
const P1 = new Vector3(1.1, 0.25, 5.2);
const P2 = new Vector3(3.5, -1.2, -4);
const pos = new Vector3();

export const rockPass: TransitionDef = {
  id: 'rock-pass',
  dur: 3,
  needs: ['handoff:camera', 'handoff:hdr'],
  create({ gfx, view }) {
    const stage = createStage({ gfx, view }, { lights: 'space', near: 0.01, far: 2000 });
    stage.world.lights.directional[0]!.direction.set(1, 0.25, 0.5);
    stage.world.lights.directional[0]!.intensity = 6;
    const holder = new Group();
    stage.world.scene.add(holder);
    let rock: Group | null = null;
    void loadModel(stage.world, rockUrl, { fit: 0.35 }).then((m) => {
      rock = m;
      holder.add(m);
    });
    const mix = gfx.pass(mixFrag, { tA: null, tB: null, k: 0 }, { label: 'rock-pass mix' });
    const base = gfx.target({ label: 'rock-pass base' });
    return {
      render({ A, B, out, p, handoff }) {
        const side = p < 0.5 ? 'a' : 'b';
        stage.follow(handoff, side);
        const t = ease.io2(p);
        // a curve through the two worlds' shared frame (planet at the origin)
        if (t < 0.5) pos.lerpVectors(P0, P1, ease.out2(t / 0.5));
        else pos.lerpVectors(P1, P2, ease.in2((t - 0.5) / 0.5));
        holder.position.copy(pos);
        holder.rotation.set(p * 2.1, p * 3.3, p * 0.7);
        mix.uniforms.tA!.value = A.texture;
        mix.uniforms.tB!.value = B.texture;
        mix.uniforms.k!.value = ease.io2(Math.min(1, Math.max(0, (p - 0.4) / 0.2)));
        mix.render(base);
        stage.render(base, out, handoff, { occlude: side, opacity: rock ? 1 : 0 });
      },
      dispose() {
        mix.dispose();
        gfx.free(base);
        stage.dispose();
      },
    };
  },
};
