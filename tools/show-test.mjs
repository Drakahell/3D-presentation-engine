// Dress rehearsal, automated: drives the built deck and its presenter window in
// headless Edge the way a talk uses them, and fails on anything a presenter
// would have to work around.
//
//   npm run test:show -- <deck> [--no-build] [--gpu] [--keep-going]
//
// Builds with --stills, then checks: runtime thumbnails; the presenter window
// opened with P (connects, mirrors the show, notes of the beat, timer, controls
// both ways, reconnects after either window reloads and ignores presses while
// the show loads, keeps to its own show when a second show tab is open, one
// opened by hand with ?presenter connects too); overview and help; auto mode; reduced
// motion turning transitions into fades; a WebGL context lost long enough for
// the still images to take over and coming back at the same place; the whole
// deck walked from the first beat to the last; and a browser with no WebGL at
// all getting the still-image fallback. Any error the pages log fails the run.
import { buildDeck, checkDeck, fileUrl, launch, parseArgs, trapErrors, waitForDeck, watchErrors } from './browser.mjs';

const { flags, positional } = parseArgs(process.argv.slice(2), ['--browser']);
const deck = positional[0] ?? 'sandbox';
checkDeck(deck);
const html = buildDeck(deck, flags, ['--stills']);
const keepGoing = flags.has('--keep-going');

const problems = [];
let failed = 0;
const results = [];
async function step(name, fn) {
  const t = Date.now();
  const before = problems.length;
  try {
    await fn();
    const errs = problems.slice(before);
    if (errs.length) throw new Error(`the pages logged errors:\n    ${errs.join('\n    ')}`);
    console.log(`  ok    ${name}  (${((Date.now() - t) / 1000).toFixed(1)} s)`);
    results.push([name, true]);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(err.message ?? err).split('\n').join('\n        ')}`);
    results.push([name, false]);
    if (!keepGoing) throw err;
  }
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

const browser = await launch({ gpu: flags.has('--gpu'), browser: flags.get('--browser') });
const t0 = Date.now();
try {
  const context = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  watchErrors(page, problems, 'show');
  await trapErrors(page);
  await page.goto(fileUrl(html, '?debug'), { waitUntil: 'commit' });
  const started = await waitForDeck(page);
  if (started !== 'ok') throw new Error(`the deck did not start: ${started}`);
  console.log(`[show-test] ${deck} ready in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  // every event the deck sends, for the checks below
  const meta = await page.evaluate(() => {
    window.__evts = [];
    for (const type of ['move', 'transition:start', 'auto', 'black', 'motion', 'fallback', 'context']) {
      window.__deck.events.on(type, (e) => window.__evts.push({ type, e: JSON.parse(JSON.stringify(e ?? null)), at: performance.now() }));
    }
    const st = window.__deck.debug.state();
    return { scenes: st.scenes.map((s) => ({ id: s.id, beats: s.beats.length, enter: s.enter })) };
  });
  const total = meta.scenes.reduce((a, s) => a + s.beats, 0);
  const count = meta.scenes.length;
  const info = () => page.evaluate(() => window.__deck.info());
  const waitInfo = (pred, arg, timeout = 30_000) => page.waitForFunction(pred, arg, { timeout, polling: 100 });
  const settle = () => waitInfo(() => !window.__deck.info().transitioning);
  const events = (type) => page.evaluate((t) => window.__evts.filter((x) => x.type === t), type);

  await step(`thumbnails of all ${total} beats`, async () => {
    await waitInfo((n) => window.__deck.debug.state().ui.thumbs === n, total, 20_000);
  });

  let pop;
  await step('P opens the presenter window and it connects', async () => {
    [pop] = await Promise.all([context.waitForEvent('page'), page.keyboard.press('p')]);
    watchErrors(pop, problems, 'presenter');
    await pop.waitForFunction(() => document.querySelector('.pr')?.dataset.presenter === 'connected', null, { timeout: 15_000 });
    await pop.waitForFunction((n) => document.querySelectorAll('.pr .strip img').length === n, count, { timeout: 15_000 });
    expect((await page.evaluate(() => window.__deck.debug.state().ui.presenter)) === true, 'the show does not see the presenter');
  });

  await step('presenter mirrors the show (live picture, position, notes)', async () => {
    await pop.waitForFunction(() => {
      const imgs = [...document.querySelectorAll('.pr main .screen img')];
      return imgs.some((i) => !i.hidden && i.src.startsWith('blob:') && i.naturalWidth > 0);
    }, null, { timeout: 10_000 });
    const i = await info();
    const shown = await pop.evaluate(() => ({ ...document.querySelector('.pr').dataset, notes: document.querySelector('.pr .notes').textContent }));
    expect(Number(shown.index) === i.index && Number(shown.beat) === i.beat, `presenter at ${shown.index}/${shown.beat}, show at ${i.index}/${i.beat}`);
    expect(shown.notes === (i.notes || 'No notes for this beat.'), `notes differ: "${shown.notes}" vs "${i.notes}"`);
  });

  await step('presenter controls the show (button, keys, slide strip)', async () => {
    const a = await info();
    await pop.click('.pr .nav button:last-child'); // ▶
    await waitInfo((b) => window.__deck.info().beat === b, a.beat + 1);
    await pop.keyboard.press('ArrowLeft');
    await waitInfo((b) => window.__deck.info().beat === b, a.beat);
    await pop.click(`.pr .strip button:nth-child(${Math.min(count, 4)})`);
    await waitInfo((n) => window.__deck.info().index === n, Math.min(count, 4) - 1);
    await settle();
  });

  await step('show navigation reaches the presenter; timer runs', async () => {
    await page.keyboard.press('ArrowRight');
    const i = await info();
    await pop.waitForFunction((b) => document.querySelector('.pr').dataset.beat === String(b), i.beat, { timeout: 5000 });
    await pop.waitForFunction(() => !document.querySelector('.pr .timer').classList.contains('stopped') && document.querySelector('.pr .timer').textContent !== '00:00', null, { timeout: 5000 });
  });

  await step('black screen from the presenter', async () => {
    await pop.click('.pr .nav button:nth-child(2)');
    await waitInfo(() => window.__evts.some((x) => x.type === 'black' && x.e === true));
    await pop.waitForFunction(() => [...document.querySelectorAll('.pr .flag')].some((f) => f.textContent === 'black'), null, { timeout: 5000 });
    await page.keyboard.press('.');
    await waitInfo(() => window.__evts.filter((x) => x.type === 'black').at(-1)?.e === false);
  });

  await step('overview: O, arrows, Enter jumps; Escape closes', async () => {
    await page.keyboard.press('o');
    await page.waitForFunction((n) => {
      const ov = document.querySelector('.deck-ov');
      return ov && !ov.hidden && ov.querySelectorAll('img').length === n;
    }, count, { timeout: 5000 });
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await waitInfo(() => window.__deck.info().index === 1 && !window.__deck.info().transitioning);
    expect(await page.evaluate(() => document.querySelector('.deck-ov').hidden), 'overview still open');
    await page.keyboard.press('o');
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => document.querySelector('.deck-ov').hidden), 'Escape did not close the overview');
    expect((await info()).index === 1, 'keys in the overview moved the show');
  });

  await step('help: H opens, Escape closes', async () => {
    await page.keyboard.press('h');
    expect(await page.evaluate(() => !document.querySelector('.deck-help').hidden), 'help not shown');
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => document.querySelector('.deck-help').hidden), 'help not closed');
  });

  await step('auto mode moves on by itself and shows a countdown', async () => {
    const before = (await events('move')).length;
    await page.keyboard.press('a');
    await pop.waitForFunction(() => [...document.querySelectorAll('.pr .flag')].some((f) => f.textContent.startsWith('auto')), null, { timeout: 5000 });
    await waitInfo((n) => window.__evts.filter((x) => x.type === 'move').length > n, before, 20_000);
    await page.keyboard.press('a');
    await waitInfo(() => !window.__deck.info().auto);
    await settle();
  });

  await step('presenter window survives a reload', async () => {
    await pop.reload();
    await pop.waitForFunction(() => document.querySelector('.pr')?.dataset.presenter === 'connected', null, { timeout: 15_000 });
    await pop.waitForFunction((n) => document.querySelectorAll('.pr .strip img').length === n, count, { timeout: 15_000 });
    const n = (await events('move')).length;
    await pop.click('.pr .nav button:last-child');
    await waitInfo((k) => window.__evts.filter((x) => x.type === 'move').length > k, n);
    await settle();
  });

  await step('a second show tab: the presenter keeps to its own show and warns', async () => {
    const other = await context.newPage();
    watchErrors(other, problems, 'second show');
    await other.goto(fileUrl(html, '?debug'), { waitUntil: 'commit' });
    expect((await waitForDeck(other)) === 'ok', 'the second show did not start');
    await pop.waitForFunction(() => [...document.querySelectorAll('.pr .flag')].some((f) => f.textContent.startsWith('2 show windows')), null, { timeout: 8000 });
    const a = await info();
    const b0 = await other.evaluate(() => window.__deck.info());
    await pop.click('.pr .nav button:last-child');
    await waitInfo((x) => window.__deck.info().beat !== x.beat || window.__deck.info().index !== x.index, a);
    await pop.waitForTimeout(500);
    const b1 = await other.evaluate(() => window.__deck.info());
    expect(b1.index === b0.index && b1.beat === b0.beat, `the second show moved too (${b0.index}/${b0.beat} -> ${b1.index}/${b1.beat})`);
    await other.close();
    await settle();
  });

  await step('show reloaded mid-talk: presenter presses while it loads are ignored, then it reconnects', async () => {
    const before = await info();
    // the presenter's data-show: 'ready' once it may send navigation to the show it follows
    await pop.evaluate(() => {
      window.__left = false;
      const pr = document.querySelector('.pr');
      new MutationObserver(() => pr.dataset.show !== 'ready' && (window.__left = true)).observe(pr, { attributes: true, attributeFilter: ['data-show'] });
    });
    const reload = page.reload();
    // press away while the show loads (it reconnects to the presenter before warm-up).
    // Check and press in one task of the presenter: a press is made only while the
    // presenter has not heard that the reloaded show takes navigation, so none of them
    // may move it, however its startup and the messages interleave.
    let pressed = 0;
    for (let k = 0; k < 300; k++) {
      const s = await pop.evaluate(() => {
        const pr = document.querySelector('.pr');
        if (pr.dataset.show === 'ready') return window.__left ? 'ready' : 'old show';
        pr.querySelector('.nav button:last-child').click();
        pr.querySelector('.strip button:nth-child(2)').click();
        return 'pressed';
      });
      if (s === 'ready') break;
      if (s === 'pressed') pressed++;
      await pop.waitForTimeout(100);
    }
    expect(pressed > 0, 'the presenter never noticed the show reloading: no presses made while it loaded');
    await reload;
    expect((await waitForDeck(page)) === 'ok', 'the show did not start again');
    const i = await info();
    expect(i.index === before.index && i.beat === before.beat, `after the reload the show is at ${i.index}/${i.beat}, it was at ${before.index}/${before.beat} (hash)`);
    await pop.waitForFunction(() => document.querySelector('.pr')?.dataset.presenter === 'connected', null, { timeout: 15_000 });
    // the instrumentation died with the page: set it up again
    await page.evaluate(() => {
      window.__evts = [];
      for (const type of ['move', 'transition:start', 'auto', 'black', 'motion', 'fallback', 'context']) {
        window.__deck.events.on(type, (e) => window.__evts.push({ type, e: JSON.parse(JSON.stringify(e ?? null)), at: performance.now() }));
      }
    });
    await pop.click('.pr .nav button:last-child');
    await waitInfo((x) => window.__deck.info().beat !== x.beat || window.__deck.info().index !== x.index, i);
    await settle();
  });

  await step('reduced motion turns transitions into fades (and back)', async () => {
    const boundary = async () => {
      // to the last beat of the first scene whose next scene does not enter with a fade, then across
      const k = meta.scenes.findIndex((s, i) => i > 0 && s.enter !== 'fade');
      expect(k > 0, 'every scene enters with a fade: nothing to check');
      await page.evaluate(({ id, b }) => window.__deck.jump(id, b), { id: meta.scenes[k - 1].id, b: meta.scenes[k - 1].beats - 1 });
      await settle();
      const n = (await events('transition:start')).length;
      await page.keyboard.press('ArrowRight');
      await waitInfo((k) => window.__evts.filter((x) => x.type === 'transition:start').length > k, n);
      const t = (await events('transition:start')).at(-1).e;
      await settle();
      return { name: t.name, expected: meta.scenes[k].enter };
    };
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await waitInfo(() => window.__deck.info().reduced === true, null, 5000);
    const calm = await boundary();
    expect(calm.name === 'fade', `with reduced motion the transition was "${calm.name}"`);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await waitInfo(() => window.__deck.info().reduced === false, null, 5000);
    const full = await boundary();
    expect(full.name === full.expected, `without reduced motion the transition was "${full.name}", expected "${full.expected}"`);
  });

  await step('lost WebGL context: still images take over, the show comes back at their place', async () => {
    await page.evaluate(() => window.__deck.jump(0, 0));
    await settle();
    // a lost context logs nothing on purpose; three may warn
    await page.evaluate(() => {
      window.__lc = window.__deck.gfx.gl.getExtension('WEBGL_lose_context');
      window.__lc.loseContext();
    });
    await page.waitForFunction(() => {
      const img = document.querySelector('.deck-stills img');
      return img && !img.hidden && img.naturalWidth > 0;
    }, null, { timeout: 15_000 });
    await pop.waitForFunction(() => [...document.querySelectorAll('.pr .flag')].some((f) => f.textContent.startsWith('still images')), null, { timeout: 5000 });
    await page.keyboard.press('ArrowRight'); // in the stills
    await pop.click('.pr .nav button:last-child'); // and from the presenter
    await page.waitForFunction(() => document.querySelector('.deck-stills')?.dataset.beat === '2', null, { timeout: 5000 });
    await page.evaluate(() => window.__lc.restoreContext());
    await page.waitForFunction(() => !document.querySelector('.deck-stills') && !window.__deck.debug.state().ui.fallback, null, { timeout: 120_000 });
    await settle();
    const i = await info();
    expect(i.index === 0 && i.beat === 2, `after the restore the show is at ${i.index}/${i.beat}, the stills were at 0/2`);
  });

  await step(`walk the whole deck (${total} beats) with the keyboard`, async () => {
    await page.keyboard.press('Home');
    await waitInfo(() => window.__deck.info().index === 0 && window.__deck.info().beat === 0 && !window.__deck.info().transitioning);
    // one press per beat; a press during a transition only hurries it (and queues one step), so wait it out
    for (let n = 1; n < total; n++) {
      const a = await info();
      await page.keyboard.press('ArrowRight');
      await waitInfo(
        ({ index, beat }) => {
          const i = window.__deck.info();
          return (i.index !== index || i.beat !== beat) && !i.transitioning;
        },
        a,
      );
    }
    await waitInfo(
      (c) => {
        const i = window.__deck.info();
        return i.index === c - 1 && i.beat === i.beats - 1 && !i.transitioning;
      },
      count,
      60_000,
    );
    await pop.waitForFunction(() => document.querySelector('.pr .label:nth-of-type(1)') && document.body.textContent.includes('end of the deck'), null, { timeout: 5000 });
  });

  await step('closing the presenter window is noticed', async () => {
    await pop.close({ runBeforeUnload: true });
    await waitInfo(() => !window.__deck.debug.state().ui.presenter, null, 8000);
  });
  await step('a presenter window opened by hand (?presenter) connects too', async () => {
    const hand = await context.newPage();
    watchErrors(hand, problems, 'presenter (by hand)');
    await hand.goto(fileUrl(html, '?presenter'));
    await hand.waitForFunction(() => document.querySelector('.pr')?.dataset.presenter === 'connected', null, { timeout: 10_000 });
    await hand.close();
  });
  await context.close();

  // ---------- a browser without WebGL ----------
  const plain = await launch({ browser: flags.get('--browser'), extraArgs: ['--disable-3d-apis'] });
  try {
    await step('no WebGL: still images with keys, hash and notes', async () => {
      const p = await plain.newPage({ viewport: { width: 960, height: 540 } });
      const local = [];
      watchErrors(p, local, 'no-webgl');
      await p.goto(fileUrl(html, '', `#${meta.scenes[1].id}`));
      await p.waitForFunction(() => {
        const img = document.querySelector('.deck-stills img');
        return img && !img.hidden && img.naturalWidth > 0;
      }, null, { timeout: 15_000 });
      expect(await p.evaluate(() => document.querySelector('.deck-stills [role=alert]').textContent.includes('still images')), 'no message');
      expect(await p.evaluate(() => document.querySelector('.deck-stills').dataset.index === '1'), 'the hash was not honoured');
      await p.keyboard.press('ArrowRight');
      await p.waitForFunction((id) => location.hash === `#${id}/2`, meta.scenes[1].id, { timeout: 5000 });
      await p.keyboard.press('n');
      expect(await p.evaluate(() => !document.querySelector('.deck-stills .notes').hidden), 'N did not show the notes');
      problems.push(...local);
    });
  } finally {
    await plain.close();
  }
} catch (err) {
  if (!results.length || results.at(-1)[1]) console.log(`  ERROR ${err.message ?? err}`);
  failed ||= 1;
} finally {
  await browser.close();
}
const okN = results.filter((r) => r[1]).length;
console.log(failed ? `\n${failed} check(s) failed (${okN} passed)` : `\nall ${okN} checks passed in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(failed ? 1 : 0);
