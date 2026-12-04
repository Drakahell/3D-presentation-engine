// 02 Cloud: stars are born in cold clouds of gas and dust.
import { ease, type SceneDef } from '@engine';
import { stagePass } from '../lib/stage';
import { typesetter, X0 } from '../lib/ui';
import frag from './cloud.frag.glsl';

export const cloud: SceneDef = {
  id: 'cloud',
  title: 'Колыбель',
  enter: 'dust',
  beats: [
    { dur: 2.4, hold: 3 },
    { dur: 1.6, hold: 4, cues: [{ at: 0.2, sfx: 'chime' }] },
    { dur: 3.5, hold: 4, cues: [{ at: 0.3, sfx: 'rumble' }] },
  ],
  audio: {
    bed: [{ use: 'nebula', gain: 0.9 }, { use: 'void', gain: 0.4 }],
    music: { pad: 0.5, glow: 0.35 },
  },
  notes: [
    'Звёзды рождаются в гигантских облаках газа и пыли — молекулярных облаках. Это тёмные области, которые светятся там, где их подсвечивают молодые звёзды.',
    'Внутри холодно: около минус двухсот шестидесяти градусов. Состав — в основном водород, почти четверть — гелий, и щепотка всего остального.',
    'Облако неоднородно. Где газ гуще, собственная гравитация побеждает: сгусток начинает сжиматься и нагреваться. Так начинается звезда.',
  ],
  create({ gfx, fx, text, post }) {
    // The raymarch is the deck's heaviest pass: a quarter of the pixels per frame, accumulated
    // over frames at full resolution (each pixel gets its own exact sample every 4th frame).
    const bg = stagePass(gfx, fx, frag, { uIn: 0, uClump: 0 }, { temporal: { scale: 0.5, clamp: 1.5, frames: 4 }, label: 'cloud' });
    const chain = post.chain('deep', { bloom: { strength: 0.4 } });
    const ts = typesetter(text);
    ts.header(2, 'колыбель', 'Облака газа и пыли');
    const intro = ts.body('Звёзды рождаются в холодных облаках — размером в десятки световых лет.', 270);
    const f1 = ts.fact('−260 °C', 'внутри молекулярного облака', X0, 410, { width: 360 });
    const f2 = ts.fact('≈ 74 %', 'водород, ещё ≈ 24 % — гелий', X0 + 380, 410, { width: 300 });
    const fall = ts.body('Где газ гуще, гравитация берёт верх: сгустки сжимаются и нагреваются.', 600, { color: '#e2c7b4' });
    ts.at(0, intro, { at: 0.8 });
    ts.at(1, [...f1, ...f2]);
    ts.at(2, fall, { at: 0.6 });

    return {
      update(s) {
        bg.sync(s);
        bg.u.uIn!.value = s.k(0, 0, 2.4, ease.io2);
        bg.u.uClump!.value = s.k(2, 0, 3.5, ease.io2);
        chain.params.exposure = -0.2 + 0.25 * s.k(2, 0, 3.5);
        ts.update(s);
      },
      handoff: {
        // the densest knot: accrete swirls into it
        point: () => ({ x: 1320, y: 560, r: 50 }),
        palette: () => ({ colors: ['#e5485f', '#5b86ff', '#ffb27a'] }),
      },
      render(out) {
        bg.pass.render(chain.input);
        chain.render(out);
        text.draw(out, ts.all);
      },
      dispose() {
        bg.pass.dispose();
        chain.dispose();
      },
    };
  },
};
