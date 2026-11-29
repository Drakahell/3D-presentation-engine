// Text test scene: display title (SDF + glow), justified paragraph with mixed
// runs, small mono text (pixel-exact coverage glyphs), effects by glyph / word /
// line, and a block's distance field reused by the background shader.
import { ease, STAGE_H, STAGE_W, type SceneDef, type TextFx } from '@engine';
import frag from './type.frag.glsl';

const PARAGRAPH = [
  'Каждый глиф — отдельный инстанс: у него свои смещение, масштаб, поворот, наклон, ',
  { text: 'размытие', font: 'serif', italic: true, color: '#ffc27a' },
  ' и цвет. Поле расстояний держит край чётким на любом масштабе, а мелкий текст растрируется ',
  { text: 'пиксель в пиксель', font: 'serif', italic: true, color: '#ffc27a' },
  '. Mixed Latin, kerning: AVATAR, Ty, Wo, «ёлочки» — 1234567890.',
];

const CODE = `title.show(s.k(0, 0, 1.6), [fx.blurIn(), fx.rise()], {
  by: 'glyph', stagger: 0.7,
});`;

export const type: SceneDef = {
  id: 'type',
  title: 'Type',
  enter: 'silhouette',
  beats: [
    { dur: 1.6, delay: 0.2, hold: 2 },
    { dur: 1.4, hold: 3 },
    // the code types itself: one tick per burst of characters (takes vary, never twice in a row)
    { dur: 2.4, hold: 3, cues: [0.1, 0.35, 0.55, 0.8, 1.05, 1.3, 1.5, 1.75, 2.0, 2.2].map((at) => ({ at, sfx: 'tick' })) },
    { dur: 1.6, hold: 3, cues: [{ at: 0.05, sfx: 'chime' }] },
  ],
  audio: { bed: { use: 'glow', gain: 0.6, cutoff: 900 } },
  notes: [
    'Title focuses in glyph by glyph.',
    'Paragraph stands up line by line.',
    'Code types itself; small text uses coverage glyphs.',
    'One word pops; the background traces the distance field of a giant word.',
  ],
  create({ gfx, text }) {
    const fx = text.fx;
    const title = text.block('Текст, который держит форму', {
      font: 'display',
      size: 112,
      tracking: -0.02,
      x: 160,
      y: 150,
      color: '#f4f1ea',
      glow: { radius: 0.14, color: '#6f8cff', strength: 0.45 },
    });
    const para = text.block(PARAGRAPH, {
      font: 'text',
      size: 38,
      lineHeight: 1.45,
      maxWidth: 1000,
      align: 'justify',
      x: 160,
      y: 330,
      color: '#c9ccd6',
    });
    const code = text.block(CODE, { font: 'mono', size: 20, lineHeight: 1.5, x: 1240, y: 345, color: '#9fe3c1' });
    const caption = text.block('мелкий текст · small text is rasterised as coverage at the exact pixel size it is shown at', {
      font: 'text',
      size: 15,
      maxWidth: 640,
      lineHeight: 1.5,
      x: 1240,
      y: 470,
      color: '#7d8191',
    });
    const giant = text.block('Aa', { font: 'serif', size: 900, x: STAGE_W - 120, y: STAGE_H + 60, anchor: [1, 1] });
    giant.visible = false; // only its distance field is used

    const field = gfx.target({ scale: 0.5, type: 'half' });

    // Effects are plain closures: build them once, not every frame.
    const titleIn = [fx.blurIn({ amount: 0.2 }), fx.rise({ dist: 0.35 })];
    const paraIn = fx.lean({ skew: 0.5, slide: 1.2 });
    const typeIn = fx.typewriter();
    const fadeIn = fx.fade();
    const warm = fx.tint({ color: '#ffc27a' });
    const wave = fx.wave({ amp: 0.05 });
    const swell: TextFx = (g, q) => {
      const k = 1 + 0.16 * Math.sin(Math.PI * q);
      g.sx *= k;
      g.sy *= k;
    };
    const bg = gfx.pass(frag, { tField: field.texture, uLines: 0, uExit: 0 });
    const u = bg.uniforms;

    return {
      update(s) {
        title.show(s.k(0, 0, 1.6), titleIn, { by: 'glyph', stagger: 0.7 });
        para.show(s.k(1, 0, 1.4), paraIn, { by: 'line', stagger: 0.55 });
        code.show(s.k(2, 0, 2), typeIn, { by: 'glyph', stagger: 1 });
        caption.show(s.k(2, 1.6, 2.4), fadeIn, { by: 'block' });
        // beat 3: the last word swells once and turns warm (an inline effect), then keeps a gentle wave
        const pop = s.k(3, 0, 1.2);
        if (pop > 0) {
          const last = title.wordCount - 1;
          const first = title.glyphs.findIndex((g) => g.word === last);
          title.show(pop, swell, { by: 'word', only: [last, last] });
          title.show(1 - pop, warm, { by: 'word', only: [last, last] });
          title.show(pop, wave, { by: 'glyph', only: [first, title.glyphs.length - 1], time: s.t });
        }
        u.uLines!.value = s.k(3, 0.2, 1.6, ease.io2);
        u.uExit!.value = ease.in2(s.exit);
        u.uTime!.value = s.t;
        const fadeOut = 1 - ease.in2(s.exit);
        title.opacity = para.opacity = code.opacity = caption.opacity = fadeOut;
      },
      handoff: {
        // Centre of the title's last word: splinter cracks from there.
        point() {
          const last = title.wordCount - 1;
          const gs = title.glyphs.filter((g) => g.word === last);
          if (!gs.length) return null;
          // glyph centres are block-local: add the block's position minus its anchor offset
          const x = gs.reduce((a, g) => a + g.cx, 0) / gs.length + title.x - title.anchor[0] * title.width;
          const y = gs.reduce((a, g) => a + g.cy, 0) / gs.length + title.y - title.anchor[1] * title.height;
          return { x, y, r: 80 };
        },
      },
      render(out) {
        giant.drawField(field);
        bg.render(out);
        text.draw(out, [para, code, caption, title]);
      },
      dispose() {
        bg.dispose();
        gfx.free(field);
      },
    };
  },
};
