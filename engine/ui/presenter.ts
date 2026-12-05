// Presenter window: the same deck file opened with ?presenter (P in the show
// opens it). It runs no WebGL and no sound; everything it shows comes from the
// show window over the link (engine/ui/link.ts) plus the deck's own scene
// definitions (titles, beat labels, notes) from the same bundle.
//
//   header   deck title, slide / beat, auto countdown, black, sound, connection, talk timer, clock
//   now      live picture of the show (thumbnail while none arrives), beat dots
//   next     what the next press shows: the next beat or the next slide
//   notes    speaker notes of the current beat (A- / A+ size, remembered)
//   strip    every slide; click to jump
//
// Keys work as in the show (→ ← Space Home End A . M); F is this window's own
// full screen; T pauses the timer; + / - change the notes size.
import { ownKey, routeKey } from '../core/input';
import type { SceneDef } from '../core/scene';
import { Link, type Command, type PresenterMessage, type ShowMessage, type ShowState } from './link';
import { thumbKey } from './thumbs';

export interface PresenterOptions {
  scenes: readonly SceneDef[];
  title: string;
}

const CSS = `
html,body{height:100%;margin:0;background:#0b0c10;color:#e6e8ef;overflow:hidden}
body>canvas{display:none!important}
.pr{position:fixed;inset:0;display:grid;grid-template-rows:auto minmax(0,1fr) auto;grid-template-columns:minmax(0,1fr);gap:14px;padding:14px 18px;box-sizing:border-box;
  font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
.pr button{font:inherit;color:#e6e8ef;background:#1b1f2a;border:1px solid #2c3242;border-radius:6px;padding:6px 12px;cursor:pointer}
.pr button:hover{border-color:#56617f}
.pr button.on{background:#33427a;border-color:#6276c4}
.pr header{display:flex;gap:14px;align-items:center;flex-wrap:wrap}
.pr header .title{font-weight:600}
.pr .dim{color:#8a90a2}
.pr .pos{font-variant-numeric:tabular-nums}
.pr .flag{padding:2px 8px;border-radius:999px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;background:#262b38;color:#c5cad8}
.pr .flag.warn{background:#5a2a2a;color:#ffd1c4}
.pr .flag.hot{background:#4a3a1c;color:#ffd38a}
.pr .grow{flex:1}
.pr .timer{font:600 26px/1 ui-monospace,Consolas,monospace;font-variant-numeric:tabular-nums}
.pr .timer.stopped{color:#8a90a2}
.pr .clock{font:22px/1 ui-monospace,Consolas,monospace;color:#b9bfce}
.pr main{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:18px;min-height:0}
.pr .col{display:flex;flex-direction:column;gap:10px;min-height:0}
.pr .label{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#8a90a2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pr .label b{color:#e6e8ef;letter-spacing:0;text-transform:none;font-size:15px;margin-left:6px}
.pr .screen{position:relative;aspect-ratio:16/9;max-height:100%;background:#000;border-radius:6px;overflow:hidden}
.pr .screen img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
.pr .screen .ph{position:absolute;inset:0;display:grid;place-items:center;color:#4a5060;font-size:28px}
.pr .beats{display:flex;gap:6px}
.pr .beats i{flex:1;height:5px;border-radius:3px;background:#262b38}
.pr .beats i.done{background:#6276c4}
.pr .beats i.now{background:#ffc27a}
.pr .notes{flex:1;min-height:0;overflow:auto;padding:14px 16px;border-radius:8px;background:#12151d;white-space:pre-wrap}
.pr .notes.empty{color:#5b6172}
.pr .tools{display:flex;gap:8px;flex-wrap:wrap}
.pr footer{display:flex;gap:10px;align-items:stretch;min-height:0}
.pr .strip{flex:1;min-width:0;display:flex;gap:8px;overflow-x:auto;padding-bottom:4px}
.pr .strip button{flex:0 0 auto;width:132px;padding:4px;display:grid;gap:4px;text-align:left;font-size:12px}
.pr .strip button.cur{border-color:#ffc27a}
.pr .strip .pic{position:relative;aspect-ratio:16/9;background:#000;border-radius:3px;overflow:hidden}
.pr .strip .pic img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.pr .strip span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pr .nav{display:flex;gap:8px;align-items:center}
.pr .nav button{font-size:22px;padding:10px 22px}
.pr .wait{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);max-width:520px;padding:22px 26px;border-radius:10px;
  background:#161a24;box-shadow:0 10px 40px rgba(0,0,0,.6);text-align:center}
.pr .wait[hidden]{display:none}
`;

const ALIVE_MS = 3500;
const LIVE_MS = 2000;
const SIZE_KEY = 'deck-presenter-notes-size';

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`;
};

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

export function mountPresenter({ scenes, title }: PresenterOptions): () => void {
  document.title = `Presenter — ${title}`;
  const style = h('style');
  style.textContent = CSS;
  document.head.append(style);

  // ---------- DOM ----------
  const root = h('div', 'pr');
  root.dataset.presenter = 'waiting';
  const header = h('header');
  const titleEl = h('span', 'title', title);
  const pos = h('span', 'pos dim');
  const flags = h('span', 'tools');
  const conn = h('span', 'flag warn', 'not connected');
  const timer = h('button', 'timer stopped', '00:00');
  timer.title = 'talk timer: click (or T) to pause / resume';
  const reset = h('button', '', 'reset');
  reset.title = 'reset the timer (it starts again with the next slide change)';
  const clock = h('span', 'clock');
  header.append(titleEl, pos, flags, conn, h('span', 'grow'), timer, reset, clock);

  const main = h('main');
  const nowCol = h('div', 'col');
  const nowLabel = h('div', 'label');
  const nowScreen = h('div', 'screen');
  const nowPh = h('div', 'ph');
  const nowThumb = h('img');
  const live = h('img');
  nowThumb.alt = live.alt = '';
  nowScreen.append(nowPh, nowThumb, live);
  const beatsEl = h('div', 'beats');
  nowCol.append(nowLabel, nowScreen, beatsEl);

  const side = h('div', 'col');
  const nextLabel = h('div', 'label');
  const nextScreen = h('div', 'screen');
  const nextPh = h('div', 'ph');
  const nextImg = h('img');
  nextImg.alt = '';
  nextScreen.append(nextPh, nextImg);
  nextScreen.style.width = 'min(100%, 66vh)'; // keeps 16:9 and leaves the notes room
  const notesHead = h('div', 'tools');
  const notesLabel = h('div', 'label grow', 'Notes');
  const smaller = h('button', '', 'A−');
  const bigger = h('button', '', 'A+');
  notesHead.append(notesLabel, smaller, bigger);
  const notes = h('div', 'notes');
  side.append(nextLabel, nextScreen, notesHead, notes);
  main.append(nowCol, side);

  const footer = h('footer');
  const strip = h('div', 'strip');
  const nav = h('div', 'nav');
  const prev = h('button', '', '◀');
  const next = h('button', '', '▶');
  prev.title = 'back (←)';
  next.title = 'next (→, Space)';
  const autoBtn = h('button', '', 'auto');
  autoBtn.title = 'auto mode (A)';
  const blackBtn = h('button', '', 'black');
  blackBtn.title = 'black screen (. or B)';
  const muteBtn = h('button', '', 'sound');
  muteBtn.title = 'sound on / off (M)';
  nav.append(autoBtn, blackBtn, muteBtn, prev, next);
  footer.append(strip, nav);

  const wait = h('div', 'wait');
  wait.innerHTML =
    '<b>Waiting for the show…</b><p class="dim">Open the presentation and press <b>P</b> there, or keep this window open — it connects by itself when the show is running in the same browser.</p>';
  root.append(header, main, footer, wait);
  document.body.append(root);

  const stripBtns = scenes.map((s, i) => {
    const b = h('button');
    const pic = h('div', 'pic');
    b.append(pic, h('span', '', `${i + 1}. ${s.title ?? s.id}`));
    b.addEventListener('click', () => cmd({ do: 'jump', index: i, beat: 0 }));
    strip.append(b);
    return b;
  });

  // ---------- state ----------
  let st: ShowState | null = null;
  let stAt = 0;
  let seen = 0;
  let liveAt = 0;
  let liveUrl = '';
  let scrolledTo = -1;
  const thumbs = new Map<string, string>();
  let size = Number(localStorage.getItem(SIZE_KEY)) || 26;

  // One show only: the window that opened this one, else the first heard; another
  // takes over when it goes silent. Other show windows of the deck are only counted.
  let show: string | null = null;
  let showIsOpener = false;
  const heard = new Map<string, number>();
  const alive = (id: string) => performance.now() - (heard.get(id) ?? -Infinity) < ALIVE_MS;
  const shows = () => [...heard.keys()].filter(alive).length;
  const bind = (id: string, opener: boolean) => {
    show = id;
    showIsOpener = opener;
    st = null;
    seen = 0;
    link.send({ t: 'hello' }, id); // its state and thumbnails
  };

  const link = new Link<ShowMessage, PresenterMessage>('presenter', (m, o) => {
    if (m.t === 'bye') {
      heard.delete(o.from);
      if (o.from === show) {
        show = null;
        seen = 0;
      }
      render();
      return;
    }
    heard.set(o.from, performance.now());
    if (show === null || (o.opener && show !== o.from) || !alive(show)) bind(o.from, o.opener);
    if (o.from !== show) return;
    seen = performance.now();
    if (m.t === 'state') {
      st = m.s;
      stAt = performance.now();
      render();
    } else if (m.t === 'thumb') {
      const old = thumbs.get(m.key);
      if (old) URL.revokeObjectURL(old);
      thumbs.set(m.key, URL.createObjectURL(m.blob));
      render();
    } else if (m.t === 'frame') {
      if (liveUrl) URL.revokeObjectURL(liveUrl);
      liveUrl = URL.createObjectURL(m.blob);
      live.src = liveUrl;
      liveAt = performance.now();
    }
  });
  link.addPeer(window.opener as Window | null);
  // Navigation waits until the show says it takes it (see ShowState.ready); the talk timer and sound do not.
  const cmd = (c: Command) => {
    if (!show || !connected()) return;
    if (c.do !== 'timer' && c.do !== 'mute' && !st?.ready) return;
    link.send({ t: 'cmd', cmd: c }, show);
  };
  // To every show, naming the one followed (a reloaded show has a new id and is found again this way).
  const ping = () =>
    link.send({
      t: 'ping',
      follow: show && alive(show) ? show : null,
      have: thumbs.size,
      screen: { x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight },
    });
  link.send({ t: 'hello' });
  const pinger = window.setInterval(ping, 1000);
  const bye = () => link.send({ t: 'bye' }, show);
  window.addEventListener('pagehide', bye);

  const connected = () => show !== null && seen > 0 && performance.now() - seen < ALIVE_MS;

  const setImg = (img: HTMLImageElement, url: string | undefined) => {
    if (url) {
      if (img.getAttribute('src') !== url) img.src = url;
      img.hidden = false;
    } else img.hidden = true;
  };

  // render() runs up to 4×/s (live picture, auto countdown): rebuild a node only
  // when what it shows changed, so selections in it (the notes) survive
  const shown = new WeakMap<HTMLElement, string>();
  const fill = (el: HTMLElement, key: string, build: () => void) => {
    if (shown.get(el) === key) return;
    shown.set(el, key);
    build();
  };

  function render(): void {
    const on = connected() && st !== null;
    root.dataset.presenter = on ? 'connected' : 'waiting';
    wait.hidden = on;
    conn.hidden = on;
    notes.style.fontSize = `${size}px`;
    root.dataset.show = on && st?.ready ? 'ready' : 'loading'; // navigation is sent only when 'ready'
    if (!st) return;
    const s = st;
    const scene = scenes[s.index];
    root.dataset.index = String(s.index);
    root.dataset.beat = String(s.beat);
    titleEl.textContent = s.title;
    pos.textContent = `slide ${s.index + 1} / ${s.count} · beat ${s.beat + 1} / ${s.beats}`;

    const want: [string, string][] = [];
    const flag = (text: string, cls = '') => want.push([text, cls]);
    if (s.auto) flag(s.autoLeft !== null ? `auto ${Math.max(0, Math.ceil(s.autoLeft - (performance.now() - stAt) / 1000))} s` : 'auto', 'hot');
    if (s.black) flag('black', 'warn');
    if (s.sound && s.muted) flag('muted');
    if (s.reduced) flag('reduced motion');
    if (s.fallback) flag('still images (WebGL lost)', 'warn');
    else if (!s.ready) flag('show loading', 'warn');
    if (shows() > 1) flag(`${shows()} show windows open — following ${showIsOpener ? 'the one that opened this window' : 'the first one found'}`, 'warn');
    if (s.transitioning) flag('transition');
    fill(flags, JSON.stringify(want), () => {
      flags.textContent = '';
      for (const [text, cls] of want) flags.append(h('span', `flag ${cls}`, text));
    });

    autoBtn.classList.toggle('on', s.auto);
    blackBtn.classList.toggle('on', s.black);
    muteBtn.hidden = !s.sound;
    muteBtn.classList.toggle('on', !s.muted);
    muteBtn.textContent = s.muted ? 'sound off' : 'sound on';

    const sceneTitle = (i: number) => scenes[i]?.title ?? scenes[i]?.id ?? `#${i + 1}`;
    const label = (i: number, b: number) => scenes[i]?.beats[b]?.label;
    const nowText = `${sceneTitle(s.index)}${label(s.index, s.beat) ? ` — ${label(s.index, s.beat)}` : ''}`;
    fill(nowLabel, nowText, () => {
      nowLabel.innerHTML = '';
      nowLabel.append('Now', h('b', '', nowText));
    });
    nowPh.textContent = sceneTitle(s.index);
    setImg(nowThumb, thumbs.get(thumbKey(s.index, s.beat)));
    live.hidden = performance.now() - liveAt > LIVE_MS;

    fill(beatsEl, `${s.beat}/${s.beats}`, () => {
      beatsEl.textContent = '';
      for (let b = 0; b < s.beats; b++) beatsEl.append(h('i', b < s.beat ? 'done' : b === s.beat ? 'now' : ''));
    });

    let ni = s.index;
    let nb = s.beat + 1;
    if (nb >= s.beats) {
      ni = s.index + 1;
      nb = 0;
    }
    const setNext = (head: string, what: string) =>
      fill(nextLabel, `${head}
${what}`, () => {
        nextLabel.innerHTML = '';
        nextLabel.append(head, h('b', '', what));
      });
    if (ni >= s.count) {
      setNext('Next', 'end of the deck');
      nextPh.textContent = 'end';
      setImg(nextImg, undefined);
    } else {
      const what = ni === s.index ? `beat ${nb + 1} / ${s.beats}${label(ni, nb) ? ` — ${label(ni, nb)}` : ''}` : `slide ${ni + 1}: ${sceneTitle(ni)}`;
      setNext(ni === s.index ? 'Next beat' : 'Next slide', what);
      nextPh.textContent = sceneTitle(ni);
      setImg(nextImg, thumbs.get(thumbKey(ni, nb)));
    }

    const text = scene?.notes?.[s.beat]?.trim() ?? '';
    fill(notes, text, () => (notes.textContent = text || 'No notes for this beat.'));
    notes.classList.toggle('empty', !text);

    stripBtns.forEach((b, i) => {
      b.classList.toggle('cur', i === s.index);
      const pic = b.firstElementChild as HTMLElement;
      const url = thumbs.get(thumbKey(i, (scenes[i]?.beats.length ?? 1) - 1));
      let img = pic.querySelector('img');
      if (url && img?.getAttribute('src') !== url) {
        img ??= pic.appendChild(h('img'));
        img.alt = '';
        img.src = url;
      }
    });
    if (scrolledTo !== s.index) {
      scrolledTo = s.index;
      stripBtns[s.index]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  const tick = () => {
    const now = new Date();
    clock.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const t = st?.talk;
    if (t) {
      timer.textContent = fmt(t.acc + (t.since !== null ? Date.now() - t.since : 0));
      timer.classList.toggle('stopped', t.since === null);
    }
    const was = root.dataset.presenter;
    if ((was === 'connected') !== connected() || st?.auto || !live.hidden) render();
  };
  const ticker = window.setInterval(tick, 250);
  tick();

  // ---------- controls ----------
  prev.addEventListener('click', () => cmd({ do: 'back' }));
  next.addEventListener('click', () => cmd({ do: 'advance' }));
  autoBtn.addEventListener('click', () => cmd({ do: 'auto', on: !st?.auto }));
  blackBtn.addEventListener('click', () => cmd({ do: 'black' }));
  muteBtn.addEventListener('click', () => cmd({ do: 'mute' }));
  timer.addEventListener('click', () => cmd({ do: 'timer', action: 'toggle' }));
  reset.addEventListener('click', () => cmd({ do: 'timer', action: 'reset' }));
  const resize = (d: number) => {
    size = Math.max(14, Math.min(64, size + d));
    localStorage.setItem(SIZE_KEY, String(size));
    render();
  };
  smaller.addEventListener('click', () => resize(-2));
  bigger.addEventListener('click', () => resize(2));
  // buttons give the keyboard back, so Space and the arrows keep navigating
  root.addEventListener('click', (e) => {
    if ((e.target as Element).closest('button')) (document.activeElement as HTMLElement | null)?.blur();
  });

  const onKey = (e: KeyboardEvent) => {
    if (ownKey(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '+' || e.key === '=') return resize(2);
    if (e.key === '-' || e.key === '_') return resize(-2);
    if (e.key === 't' || e.key === 'T') return cmd({ do: 'timer', action: 'toggle' });
    routeKey(e, {
      advance: () => cmd({ do: 'advance' }),
      back: () => cmd({ do: 'back' }),
      first: () => cmd({ do: 'jump', index: 0, beat: 0 }),
      last: () => cmd({ do: 'jump', index: scenes.length - 1, beat: 0 }),
      toggleAuto: () => cmd({ do: 'auto', on: !st?.auto }),
      toggleBlack: () => cmd({ do: 'black' }),
      toggleMute: () => cmd({ do: 'mute' }),
      toggleFullscreen: () => {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen().catch(() => {});
      },
    });
  };
  window.addEventListener('keydown', onKey);
  render();

  return () => {
    clearInterval(pinger);
    clearInterval(ticker);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('pagehide', bye);
    bye();
    link.close();
    for (const u of thumbs.values()) URL.revokeObjectURL(u);
    if (liveUrl) URL.revokeObjectURL(liveUrl);
    root.remove();
    style.remove();
  };
}
