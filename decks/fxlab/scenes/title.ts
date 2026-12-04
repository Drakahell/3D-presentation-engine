// A title on a soft gradient: its glyph coverage as a 'mask' handoff (dissolve
// burns the title last when leaving), its centre as a 'point'.
import { ease, STAGE_W, type SceneDef, type TransitionRef } from '@engine';
import BG from './title.frag.glsl';



export function titleScene(id: string, text: string, enter: TransitionRef, colours: { a: [number, number, number]; b: [number, number, number]; ink: string }): SceneDef {
  return {
    id,
    title: text,
    enter,
    beats: [{ dur: 1.4 }, { dur: 1.2 }],
    notes: ['Title.', 'Subtitle.'],
    create({ gfx, text: tx }) {
      const bg = gfx.pass(BG, { uA: colours.a, uB: colours.b, uK: 0 }, { label: id });
      const title = tx.block(text, { font: 'display', size: 150, x: STAGE_W / 2, y: 470, anchor: [0.5, 0.5], color: colours.ink });
      // the same title in white: its coverage is the mask (the visible one may be dark ink)
      const white = tx.block(text, { font: 'display', size: 150, x: STAGE_W / 2, y: 470, anchor: [0.5, 0.5], color: '#ffffff' });
      const sub = tx.block('transition lab · stage 16', { font: 'mono', size: 28, x: STAGE_W / 2, y: 610, anchor: [0.5, 0.5], color: colours.ink });
      const mask = gfx.target({ scale: 0.5 });
      const fadeIn = tx.fx.fade();
      return {
        update(s) {
          title.show(s.k(0, 0, 1.4, ease.out3), fadeIn, { by: 'glyph', stagger: 0.6 });
          white.show(s.k(0, 0, 1.4, ease.out3), fadeIn, { by: 'glyph', stagger: 0.6 });
          sub.show(s.k(1, 0, 1.2), fadeIn, { by: 'block' });
          bg.uniforms.uK!.value = s.k(0, 0, 1.4);
        },
        render(out) {
          bg.render(out);
          tx.draw(out, [title, sub]);
        },
        handoff: {
          mask: () => {
            gfx.clear(mask, [0, 0, 0, 1]);
            tx.draw(mask, white);
            return { texture: mask.texture };
          },
          point: () => ({ x: STAGE_W / 2, y: 470, r: 200 }),
          palette: () => ({ colors: [colours.ink, '#ff7a3d'] }),
        },
        dispose() {
          bg.dispose();
          gfx.free(mask);
        },
      };
    },
  };
}
