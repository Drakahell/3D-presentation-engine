// What the show window has besides the canvas: the slide overview (O), key
// help (H), short notices, and the link to presenter windows (P) — state,
// thumbnails, a live picture of the canvas and the talk timer go out; commands
// come back. All plain DOM over the canvas; the deck knows nothing of it but
// the ShowHost interface.
import type { DeckInfo } from '../core/deck';
import type { SceneDef } from '../core/scene';
import { hashString } from '../core/math';
import { Link, type Command, type PresenterMessage, type ScreenBox, type ShowMessage, type ShowState, type TalkClock } from './link';
import { thumbKey, type Thumbs } from './thumbs';

export interface ShowHost {
  canvas: HTMLCanvasElement;
  scenes: readonly SceneDef[];
  title: string;
  thumbs: Thumbs | null;
  info(): DeckInfo;
  status(): Pick<ShowState, 'black' | 'sound' | 'muted' | 'reduced' | 'autoLeft' | 'fallback' | 'ready'>;
  advance(): void;
  back(): void;
  jump(index: number, beat: number): void;
  setAuto(on: boolean): void;
  toggleBlack(): void;
  toggleMute(): void;
}

export interface UiOptions {
  /** O: slide overview (default true). */
  overview?: boolean;
  /** H / ?: key help (default true). */
  help?: boolean;
  /** P: presenter window; also answers presenters opened by hand with ?presenter (default true). */
  presenter?: boolean;
  /** Short notices on the stage (auto on/off, sound off, blocked pop-up…) (default true). */
  toasts?: boolean;
  /** Live picture sent to presenter windows: frames per second and width in pixels (default 6, 480). */
  mirror?: { fps?: number; width?: number } | false;
}

const CSS = `
.deck-ui{position:fixed;z-index:30;font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#e8eaf0}
.deck-ui[hidden]{display:none}
.deck-ov{inset:0;overflow:auto;padding:48px 56px;background:rgba(7,8,12,.86);backdrop-filter:blur(10px)}
.deck-ov h2{margin:0 0 20px;font-size:13px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:#8d93a5}
.deck-ov .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:22px}
.deck-ov .card{all:unset;cursor:pointer;display:block;border-radius:8px;outline:2px solid transparent;outline-offset:4px;transition:outline-color .15s}
.deck-ov .card.sel{outline-color:#7f9cff}
.deck-ov .pic{position:relative;aspect-ratio:16/9;border-radius:6px;overflow:hidden;background:#161922;display:grid;place-items:center;color:#5d6375;font-size:22px}
.deck-ov .pic img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.deck-ov .card.cur .pic{box-shadow:0 0 0 2px #ffc27a}
.deck-ov .cap{display:flex;gap:8px;align-items:baseline;margin-top:8px}
.deck-ov .num{color:#8d93a5;font-variant-numeric:tabular-nums}
.deck-ov .dots{margin-left:auto;color:#5d6375;letter-spacing:2px;font-size:10px}
.deck-help{inset:0;display:grid;place-items:center;background:rgba(7,8,12,.7);backdrop-filter:blur(6px)}
.deck-help .box{min-width:360px;padding:26px 30px;border-radius:10px;background:#12141b;box-shadow:0 10px 40px rgba(0,0,0,.5)}
.deck-help h2{margin:0 0 14px;font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#8d93a5}
.deck-help table{border-collapse:collapse}
.deck-help td{padding:3px 0;vertical-align:top}
.deck-help td:first-child{padding-right:22px;color:#ffc27a;white-space:nowrap;font-family:ui-monospace,Consolas,monospace}
.deck-toast{left:50%;bottom:28px;transform:translateX(-50%);padding:7px 14px;border-radius:999px;background:rgba(14,16,22,.82);
  font-size:13px;pointer-events:none;opacity:0;transition:opacity .25s}
.deck-toast.on{opacity:1}
`;

const HELP: [string, string][] = [
  ['→  Space  click', 'next'],
  ['←  right-click', 'back'],
  ['Home  End', 'first / last slide'],
  ['O', 'overview'],
  ['P', 'presenter window'],
  ['F', 'full screen (with a presenter window: on the other monitor)'],
  ['A', 'auto mode'],
  ['.  B', 'black screen'],
  ['M', 'sound on / off'],
  ['H  ?', 'this help'],
];

const ALIVE_MS = 3500;

export class ShowUi {
  /** Where the presenter window is, while one is connected (for full screen on the other monitor). */
  presenterScreen: ScreenBox | null = null;
  private readonly off: (() => void)[] = [];
  private readonly opts: Required<Omit<UiOptions, 'mirror'>>;
  private readonly mirror: { fps: number; width: number } | null;
  private ov: HTMLElement | null = null;
  private help: HTMLElement | null = null;
  private toastEl: HTMLElement | null = null;
  private toastTimer = 0;
  private sel = 0;
  private link: Link<PresenterMessage, ShowMessage> | null = null;
  private popup: Window | null = null;
  private alive = 0;
  /** "Presenter window connected" was said for the presenter that pings us. */
  private announced = false;
  private stateQueued = false;
  private lastThumbPush = 0;
  private mirrorCanvas: HTMLCanvasElement | null = null;
  private mirrorAt = 0;
  private mirrorBusy = false;
  private talk: TalkClock = { since: null, acc: 0 };

  constructor(
    private readonly host: ShowHost,
    opts: UiOptions = {},
  ) {
    this.opts = { overview: opts.overview ?? true, help: opts.help ?? true, presenter: opts.presenter ?? true, toasts: opts.toasts ?? true };
    const m = opts.mirror === false ? null : { fps: opts.mirror?.fps ?? 6, width: opts.mirror?.width ?? 480 };
    this.mirror = m;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    this.off.push(() => style.remove());

    // Keys while a panel is open are the panel's (capture phase, before the deck's input).
    const onKey = (e: KeyboardEvent) => {
      if (!this.modal || e.metaKey || e.ctrlKey || e.altKey) return;
      if (this.help && !this.help.hidden) {
        if (e.key === 'Escape' || e.key === 'h' || e.key === 'H' || e.key === '?' || e.key === 'Enter') this.toggleHelp();
      } else this.overviewKey(e);
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, { capture: true });
    this.off.push(() => window.removeEventListener('keydown', onKey, { capture: true }));

    if (this.opts.presenter) {
      this.link = new Link<PresenterMessage, ShowMessage>('show', (m) => this.onMessage(m));
      const beat = window.setInterval(() => this.alive && this.pushState(), 1000);
      const bye = () => this.link?.send({ t: 'bye' });
      window.addEventListener('pagehide', bye);
      this.off.push(() => {
        clearInterval(beat);
        window.removeEventListener('pagehide', bye);
        bye();
        this.link?.close();
      });
      const thumbs = host.thumbs;
      if (thumbs) this.off.push(thumbs.onAdd((key, blob) => this.connected && this.link!.send({ t: 'thumb', key, blob })));
    }
  }

  /** A panel (overview, help) has the keyboard; auto mode waits meanwhile. */
  get modal(): boolean {
    return (this.ov !== null && !this.ov.hidden) || (this.help !== null && !this.help.hidden);
  }

  /** A presenter window answered recently. */
  get connected(): boolean {
    return performance.now() - this.alive < ALIVE_MS && this.alive > 0;
  }

  /** The talk began (first navigation): start the timer once. */
  touch(): void {
    if (this.talk.since === null && this.talk.acc === 0) {
      this.talk.since = Date.now();
      this.changed();
    }
  }

  /** Something presenters show changed: send the state (once per task). */
  changed(): void {
    if (this.ov && !this.ov.hidden) this.renderOverview();
    if (!this.link || this.stateQueued) return;
    this.stateQueued = true;
    queueMicrotask(() => {
      this.stateQueued = false;
      if (this.connected) this.pushState();
    });
  }

  toast(msg: string): void {
    if (!this.opts.toasts) return;
    if (!this.toastEl) {
      this.toastEl = document.createElement('div');
      this.toastEl.className = 'deck-ui deck-toast';
      this.toastEl.setAttribute('role', 'status');
      document.body.append(this.toastEl);
      this.off.push(() => this.toastEl?.remove());
    }
    const el = this.toastEl;
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.remove('on'), 1800);
  }

  // ---------- overview ----------
  toggleOverview(on?: boolean): void {
    if (!this.opts.overview) return;
    const show = on ?? (!this.ov || this.ov.hidden);
    if (show && this.help && !this.help.hidden) this.help.hidden = true;
    if (!this.ov) {
      if (!show) return;
      this.ov = document.createElement('div');
      this.ov.className = 'deck-ui deck-ov';
      this.ov.setAttribute('role', 'dialog');
      this.ov.setAttribute('aria-label', 'Slide overview');
      this.ov.addEventListener('click', (e) => {
        const card = (e.target as Element).closest<HTMLElement>('.card');
        if (card) this.pick(Number(card.dataset.i));
        else this.toggleOverview(false);
      });
      document.body.append(this.ov);
      this.off.push(() => this.ov?.remove());
    }
    if (show) {
      this.sel = this.host.info().index;
      this.renderOverview();
    }
    this.ov.hidden = !show;
  }

  private renderOverview(): void {
    const ov = this.ov!;
    const info = this.host.info();
    const scenes = this.host.scenes;
    let grid = ov.querySelector('.grid');
    if (!grid || grid.childElementCount !== scenes.length) {
      ov.textContent = '';
      const h = document.createElement('h2');
      h.textContent = `${this.host.title} — ${scenes.length} slides`;
      grid = document.createElement('div');
      grid.className = 'grid';
      scenes.forEach((s, i) => {
        const card = document.createElement('button');
        card.className = 'card';
        card.dataset.i = String(i);
        card.tabIndex = -1;
        const pic = document.createElement('div');
        pic.className = 'pic';
        pic.textContent = String(i + 1);
        const cap = document.createElement('div');
        cap.className = 'cap';
        const num = document.createElement('span');
        num.className = 'num';
        num.textContent = String(i + 1).padStart(2, '0');
        const name = document.createElement('span');
        name.textContent = s.title ?? s.id;
        const dots = document.createElement('span');
        dots.className = 'dots';
        dots.textContent = '●'.repeat(s.beats.length);
        cap.append(num, name, dots);
        card.append(pic, cap);
        grid!.append(card);
      });
      ov.append(h, grid);
    }
    [...grid.children].forEach((el, i) => {
      const card = el as HTMLElement;
      card.classList.toggle('cur', i === info.index);
      card.classList.toggle('sel', i === this.sel);
      const url = this.host.thumbs?.url(thumbKey(i, scenes[i]!.beats.length - 1));
      const pic = card.firstElementChild as HTMLElement;
      let img = pic.querySelector('img');
      if (url && img?.getAttribute('src') !== url) {
        img ??= pic.appendChild(document.createElement('img'));
        img.alt = '';
        img.src = url;
      }
    });
    (grid.children[this.sel] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
  }

  private overviewKey(e: KeyboardEvent): void {
    const n = this.host.scenes.length;
    const grid = this.ov!.querySelector('.grid') as HTMLElement;
    const cols = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').length);
    const k = e.key;
    const move = (d: number) => {
      this.sel = Math.max(0, Math.min(n - 1, this.sel + d));
      this.renderOverview();
    };
    if (k === 'ArrowRight') move(1);
    else if (k === 'ArrowLeft') move(-1);
    else if (k === 'ArrowDown') move(cols);
    else if (k === 'ArrowUp') move(-cols);
    else if (k === 'Home') move(-n);
    else if (k === 'End') move(n);
    else if (k === 'Enter' || k === ' ') this.pick(this.sel);
    else if (k === 'Escape' || k === 'o' || k === 'O') this.toggleOverview(false);
    else if (/^[1-9]$/.test(k)) move(Number(k) - 1 - this.sel);
  }

  private pick(i: number): void {
    this.toggleOverview(false);
    this.touch();
    if (i !== this.host.info().index) this.host.jump(i, 0);
  }

  // ---------- help ----------
  toggleHelp(): void {
    if (!this.opts.help) return;
    if (!this.help) {
      this.help = document.createElement('div');
      this.help.className = 'deck-ui deck-help';
      this.help.hidden = true;
      this.help.setAttribute('role', 'dialog');
      this.help.setAttribute('aria-label', 'Keys');
      const box = document.createElement('div');
      box.className = 'box';
      const h = document.createElement('h2');
      h.textContent = 'Keys';
      const table = document.createElement('table');
      for (const [k, v] of HELP) {
        const tr = table.insertRow();
        tr.insertCell().textContent = k;
        tr.insertCell().textContent = v;
      }
      box.append(h, table);
      this.help.append(box);
      this.help.addEventListener('click', () => this.toggleHelp());
      document.body.append(this.help);
      this.off.push(() => this.help?.remove());
    }
    const show = this.help.hidden;
    if (show && this.ov) this.ov.hidden = true;
    this.help.hidden = !show;
  }

  // ---------- presenter ----------
  openPresenter(): void {
    if (!this.link) return;
    if (this.popup && !this.popup.closed) {
      this.popup.focus();
      return;
    }
    const url = new URL(location.href);
    url.search = '?presenter';
    url.hash = '';
    const w = Math.min(1400, screen.availWidth);
    const h = Math.min(900, screen.availHeight);
    const name = `deck-presenter-${hashString(location.pathname).toString(36)}`;
    this.popup = window.open(url.href, name, `popup,width=${w},height=${h}`);
    if (!this.popup) {
      this.toast('The browser blocked the presenter window — allow pop-ups for this page');
      return;
    }
    this.link.addPeer(this.popup);
  }

  private onMessage(m: PresenterMessage): void {
    // a presenter that follows another show window: tell it we exist, nothing more
    if (m.t === 'ping' && m.follow !== null && m.follow !== this.link!.id) {
      this.pushState();
      return;
    }
    if (m.t === 'bye') {
      this.alive = 0;
      this.announced = false;
      this.presenterScreen = null;
      return;
    }
    const fresh = !this.connected;
    this.alive = performance.now();
    if (m.t === 'hello') {
      // a new presenter says hello to every show window, then to the one it follows
      this.pushState();
      this.pushThumbs();
    } else if (m.t === 'ping') {
      // a presenter that follows this show (or has not chosen yet)
      this.presenterScreen = m.screen;
      if (fresh) this.pushState();
      if (fresh || !this.announced) {
        this.announced = true;
        this.toast('Presenter window connected');
      }
      if (m.have < (this.host.thumbs?.size ?? 0) && performance.now() - this.lastThumbPush > 2500) this.pushThumbs();
    } else if (m.t === 'cmd') this.run(m.cmd);
  }

  private run(c: Command): void {
    const h = this.host;
    switch (c.do) {
      case 'advance':
        this.touch();
        h.advance();
        break;
      case 'back':
        this.touch();
        h.back();
        break;
      case 'jump':
        this.touch();
        h.jump(c.index, c.beat);
        break;
      case 'auto':
        h.setAuto(c.on);
        break;
      case 'black':
        h.toggleBlack();
        break;
      case 'mute':
        h.toggleMute();
        break;
      case 'timer': {
        const t = this.talk;
        if (c.action === 'reset') this.talk = { since: null, acc: 0 };
        else if (t.since !== null) this.talk = { since: null, acc: t.acc + Date.now() - t.since };
        else this.talk = { since: Date.now(), acc: t.acc };
        this.changed();
        break;
      }
    }
  }

  private pushState(): void {
    const i = this.host.info();
    this.link?.send({
      t: 'state',
      s: {
        title: this.host.title,
        index: i.index,
        beat: i.beat,
        beats: i.beats,
        count: i.count,
        transitioning: i.transitioning,
        auto: i.auto,
        ...this.host.status(),
        talk: { ...this.talk },
        thumbs: this.host.thumbs?.size ?? 0,
      },
    });
  }

  private pushThumbs(): void {
    this.lastThumbPush = performance.now();
    for (const [key, blob] of this.host.thumbs?.entries() ?? []) this.link!.send({ t: 'thumb', key, blob });
  }

  /** Right after a frame was drawn (same task: the drawing buffer is intact): feed the live picture. */
  afterRender(): void {
    const m = this.mirror;
    if (!m || !this.link || this.mirrorBusy || !this.connected) return;
    const now = performance.now();
    if (now - this.mirrorAt < 1000 / m.fps) return;
    this.mirrorAt = now;
    const src = this.host.canvas;
    if (!src.width || !src.height) return;
    const c = (this.mirrorCanvas ??= document.createElement('canvas'));
    const w = m.width;
    const h = Math.max(2, Math.round((w * src.height) / src.width));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const g = c.getContext('2d');
    if (!g) return;
    g.drawImage(src, 0, 0, w, h);
    this.mirrorBusy = true;
    c.toBlob(
      (blob) => {
        this.mirrorBusy = false;
        if (blob) this.link?.send({ t: 'frame', blob });
      },
      'image/jpeg',
      0.72,
    );
  }

  dispose(): void {
    clearTimeout(this.toastTimer);
    for (const f of this.off.splice(0)) f();
  }
}
