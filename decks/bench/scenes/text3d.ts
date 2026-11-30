// 3D text: 200 world-space text blocks on a helix (one draw call each today),
// depth-tested against each other, in linear light for the post chain.
import type { SceneDef, TextBlock } from '@engine';
import { Group } from 'three';
import { shell } from '../lib/common';

const WORDS = ['водород', 'гелий', 'углерод', 'кислород', 'кремний', 'железо', 'никель', 'золото', 'уран', 'неон'];

export const text3d: SceneDef = {
  id: 'text3d',
  title: '3D text',
  beats: [{ dur: 4 }],
  notes: ['200 world-space text blocks.'],
  create(ctx) {
    const sh = shell(ctx, ['200 world-space text blocks · 1 draw call per block'], 45);
    const helix = new Group();
    const blocks: TextBlock[] = [];
    for (let i = 0; i < 200; i++) {
      const b = ctx.text.block(`${WORDS[i % WORDS.length]} ${String(i + 1).padStart(3, '0')}`, {
        space: 'world',
        font: 'display',
        size: 60,
        anchor: [0.5, 0.5],
        color: i % 7 === 0 ? '#ffc27a' : '#cfd9ff',
        linear: true,
        depthWrite: true,
      });
      const a = i * 0.32;
      b.object.position.set(Math.sin(a) * 9, i * 0.12 - 12, Math.cos(a) * 9);
      b.object.rotation.y = a;
      helix.add(b.object);
      blocks.push(b);
    }
    sh.world.scene.add(helix);
    return {
      update(s) {
        helix.rotation.y = s.t * 0.15;
        sh.world.camera.position.set(0, 2, 30);
        sh.world.camera.lookAt(0, 0, 0);
        sh.sync(s, []);
      },
      render(out) {
        sh.render(out);
      },
      dispose() {
        sh.world.scene.remove(helix); // blocks are disposed with the scene's text
        sh.dispose();
      },
    };
  },
};
