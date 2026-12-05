// Music test: drives the built sandbox deck with real Web Audio in headless
// Edge (`?audio=on`) and checks the stage-9b audio features as the show uses them:
//   - the score starts on its clock, layers follow scene levels beat by beat,
//     enter on the grid (bar or beat), crossfade on transitions and stop
//     (clock reset) in a scene without music;
//   - a cue with `sync` starts on the score's grid;
//   - scene voices (`audio.voice`) sound while asked for and go away after;
//   - animation events (`audio.when`) fire once per change the audience watches,
//     not while rewinding and not during seeks;
//   - live levels of master, buses and groups.
// Any page error, console error or [audio] warning fails the run.
//
//   npm run test:music -- [deck] [--no-build] [--keep-going]
import { buildDeck, checkDeck, fileUrl, launch, parseArgs, trapErrors, waitForDeck, watchErrors } from './browser.mjs';

const { flags, positional } = parseArgs(process.argv.slice(2), ['--browser']);
const deck = positional[0] ?? 'sandbox';
if (deck !== 'sandbox') console.log('[music-test] the checks are written for the sandbox score; other decks only get the generic ones');
checkDeck(deck);
const html = buildDeck(deck, flags);
const keepGoing = flags.has('--keep-going');

const problems = [];
let failed = 0;
async function step(name, fn) {
  const t = Date.now();
  const before = problems.length;
  try {
    await fn();
    const errs = problems.slice(before);
    if (errs.length) throw new Error(`the page logged:\n    ${errs.join('\n    ')}`);
    console.log(`  ok    ${name}  (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(err.message ?? err).split('\n').join('\n        ')}`);
    if (!keepGoing) throw err;
  }
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps;

const browser = await launch({ browser: flags.get('--browser'), extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
try {
  const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
  watchErrors(page, problems);
  page.on('console', (m) => {
    if (m.type() === 'warning' && m.text().startsWith('[audio]')) problems.push(`warning: ${m.text()}`);
  });
  await trapErrors(page);
  await page.goto(fileUrl(html, '?debug&audio=on'), { waitUntil: 'commit' });
  const started = await waitForDeck(page);
  if (started !== 'ok') throw new Error(`the deck did not start: ${started}`);

  const audio = () => page.evaluate(() => window.__deck.audio.state());
  const info = () => page.evaluate(() => window.__deck.info());
  const layer = (a, name) => a.music?.layers.find((l) => l.name === name);
  const wait = (ms) => page.waitForTimeout(ms);
  /** Poll until `fn(audioState)` is true (or fail with `msg` and the last state). */
  const until = async (fn, msg, ms = 10_000) => {
    const end = Date.now() + ms;
    let a;
    while (Date.now() < end) {
      a = await audio();
      if (fn(a)) return a;
      await wait(100);
    }
    throw new Error(`${msg}\n    last: ${JSON.stringify({ music: a?.music, voices: a?.sceneVoices, played: a?.played })}`);
  };
  const go = (fn) => page.evaluate(fn);
  const settle = async () => {
    // the transition (if any) is over
    const end = Date.now() + 15_000;
    while (Date.now() < end && (await page.evaluate(() => window.__deck.debug.state().transition !== null))) await wait(100);
  };

  await step('the first gesture starts audio; every take renders', async () => {
    await page.keyboard.press('Shift');
    const a = await until((s) => s.running && s.ready === s.total && s.total > 0, 'audio did not start or sounds did not render', 90_000);
    expect(a.music, 'no score in the audio state');
    expect(a.errors.length === 0, `audio errors: ${a.errors.join('; ')}`);
  });

  const bpm = (await audio()).music.bpm;
  const beatMs = 60_000 / bpm;

  await step('scene levels drive the layers; the clock starts on a downbeat', async () => {
    expect((await info()).id === 'lattice', 'the deck did not start on lattice');
    const a = await until((s) => layer(s, 'pad')?.playing, 'pad did not start in lattice');
    expect(near(layer(a, 'pad').level, 0.4, 0.02), `pad level ${layer(a, 'pad').level}, want 0.4 at beat 1`);
    expect(layer(a, 'pad').at === 0, `the first layer starts the clock at beat 0, not ${layer(a, 'pad').at}`);
    expect(!layer(a, 'pulse').playing, 'pulse plays in lattice (level 0)');
    await go(() => window.__deck.advance());
    await until((s) => layer(s, 'pad').level > 0.98, 'pad did not rise with beat 2 (0.4 + 0.6·p1)', 6000);
  });

  await step('a layer enters on the grid (pulse: next beat), the running one keeps its place', async () => {
    await go(() => window.__deck.jump('orbits', 0));
    await settle();
    let a = await audio();
    expect(layer(a, 'pad').playing && near(layer(a, 'pad').level, 1, 0.02), 'pad does not hold 1 in orbits');
    expect(!layer(a, 'pulse').playing, 'pulse plays at orbits beat 1 (level p1 = 0)');
    const padAt = layer(a, 'pad').at;
    await go(() => window.__deck.advance());
    a = await until((s) => layer(s, 'pulse')?.playing, 'pulse did not come in with orbits beat 2');
    const at = layer(a, 'pulse').at;
    expect(Number.isInteger(at) || near(at, Math.round(at)), `pulse started off the beat grid: beat ${at}`);
    expect(layer(a, 'pad').at === padAt, 'pad was restarted (lost its place on the clock)');
    expect(a.music.running && a.music.clock, 'clock not running');
  });

  await step('scene voice follows the animation, then goes away', async () => {
    const a = await until((s) => s.sceneVoices.includes('orbits/whir'), 'orbits/whir voice did not start while the moons split');
    expect(a.voices >= 3, `voices ${a.voices}`);
  });

  await step('animation event and synced cue fire once on the way forward', async () => {
    await wait(3200); // beat 2 done (2.8 s), its chimes played
    const { played: before, synced } = await audio();
    await go(() => window.__deck.advance());
    // ring closes at 0.97 of a 2.2 s io4 ease; the cue at 1.5 s is synced to the beat
    await until((s) => s.played >= before + 2, 'the ring thud (when) and the bloom cue did not both play', 6000);
    await wait(800);
    const b = await audio();
    expect(b.played === before + 2, `played ${b.played - before} one-shots in beat 3, want 2 (thud once, bloom once)`);
    expect(b.synced === synced + 1, `synced cues ${b.synced - synced}, want 1`);
    await until((s) => !s.sceneVoices.includes('orbits/whir'), 'whir did not stop after the ring closed', 6000);
  });

  await step('going back re-arms the event without firing it; forward again fires it once more', async () => {
    const before = (await audio()).played;
    await go(() => window.__deck.back());
    await wait(2500);
    const a = await audio();
    expect(a.played === before, `going back played ${a.played - before} one-shots`);
    await go(() => window.__deck.advance());
    // beat 3 again: its synced cue and the thud
    await until((s) => s.played >= before + 2, 'the event did not fire again after re-arming', 6000);
  });

  await step('seeking lands on a pose silently', async () => {
    const before = (await audio()).played;
    await go(() => window.__deck.debug.seek('orbits/2@2.5'));
    await wait(600);
    await go(() => window.__deck.debug.pause(false));
    await wait(600);
    expect((await audio()).played === before, 'a seek played sounds');
  });

  await step('live levels: master, bus and group', async () => {
    const lv = await go(() => {
      const d = window.__deck.audio;
      d.level('ui', 0.5);
      d.level('music', 0.3);
      d.level('master', 0.7);
      return d.state().levels;
    });
    expect(lv.ui === 0.5 && lv.music === 0.3 && near(lv.master, 0.7), `levels ${JSON.stringify(lv)}`);
    expect(['sfx', 'bed', 'music'].every((b) => b in lv), 'buses missing from levels');
    await go(() => {
      const d = window.__deck.audio;
      d.level('ui', 1);
      d.level('music', 1);
      d.level('master', 0.8);
    });
  });

  await step('a scene without music fades the score out; the clock stops', async () => {
    await go(() => window.__deck.jump('type', 0));
    await settle();
    const fade = (4 * beatMs) / 1000;
    const a = await until((s) => !s.music.running && s.music.layers.every((l) => !l.playing), 'the score kept playing in type', (fade * 2 + 4) * 1000);
    expect(a.music.clock === null, 'clock still reported');
  });

  await step('the score comes back on a new downbeat', async () => {
    await go(() => window.__deck.jump('prism', 0));
    await settle();
    const a = await until((s) => layer(s, 'pad')?.playing && layer(s, 'pulse')?.playing, 'layers did not come back in prism');
    expect(layer(a, 'pad').at % 4 === 0, `pad came back off the bar grid: beat ${layer(a, 'pad').at}`);
  });
} catch (err) {
  if (!failed) {
    failed++;
    console.error(err);
  }
} finally {
  await browser.close();
}
if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall music checks pass');
