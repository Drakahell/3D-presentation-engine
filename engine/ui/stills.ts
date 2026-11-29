// Still-image fallback: the show as pictures when WebGL cannot run it — no
// WebGL 2 at all, or a context that stays lost. Same keys, hash and beats as
// the deck; each beat is the picture of its end.
//
// Pictures: stills built into the file (`npm run build -- <deck> --stills`
// renders every beat headless and embeds them as #deck-stills), else the
// deck's runtime thumbnails (context loss only), else a title card.
// N shows the speaker notes of the beat.
import { attachInput } from '../core/input';
import type { SceneDef } from '../core/scene';

export interface StillsPosition {
  index: number;
  beat: number;
}

export interface StillsOptions {
  scenes: readonly SceneDef[];
  /** Picture of a beat's end, or null (a title card is shown). */
  image(index: number, beat: number): string | null;
  /** Shown at the top for a while (role=alert). */
  message: string;
  /** Start here (default: the URL hash, else the first slide). */
  at?: StillsPosition;
  /** Sync `#scene/beat` (default true). */
  hash?: boolean;
  /** Called on every move. */
  onMove?(p: StillsPosition): void;
}

export interface StillsViewer {
  position(): StillsPosition;
  advance(): void;
  back(): void;
  go(index: number, beat: number): void;
  /** Remove the viewer; returns where it was. */
  close(): StillsPosition;
}

/** Stills embedded by the build (`<script type="application/json" id="deck-stills">`), keyed `scene-id/beat` (0-based). */
export function embeddedStills(): Map<string, string> | null {
  const el = document.getElementById('deck-stills');
  if (!el?.textContent) return null;
  try {
    const data = JSON.parse(el.textContent) as { frames?: Record<string, string> };
    return data.frames ? new Map(Object.entries(data.frames)) : null;
  } catch (err) {
    console.warn('[deck] embedded stills unreadable', err);
    return null;
  }
}

const CSS = `
.deck-stills{position:fixed;inset:0;z-index:40;background:#000;color:#e8eaf0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;
  user-select:none;touch-action:none}
.deck-stills img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
.deck-stills .card{position:absolute;inset:0;display:grid;place-content:center;text-align:center;gap:10px;background:#0d0e12}
.deck-stills .card h1{margin:0;font-size:clamp(28px,6vw,84px);font-weight:600;letter-spacing:-.01em}
.deck-stills .card p{margin:0;color:#8d93a5}
.deck-stills .msg{position:absolute;left:50%;top:18px;transform:translateX(-50%);max-width:min(720px,90vw);padding:8px 16px;border-radius:8px;
  background:rgba(20,22,30,.88);font-size:14px;text-align:center;transition:opacity .6s}
.deck-stills .msg.gone{opacity:0}
.deck-stills .notes{position:absolute;left:0;right:0;bottom:0;max-height:45%;overflow:auto;padding:18px 28px;background:rgba(10,11,16,.9);
  white-space:pre-wrap;font-size:22px}
.deck-stills .notes[hidden]{display:none}
.deck-stills .black{position:absolute;inset:0;background:#000;opacity:0;transition:opacity .4s;pointer-events:none}
.deck-stills .black.on{opacity:1}
`;
const HASH = /^#([^/]+)(?:\/(\d+))?$/;
const HOLD = 3;

export function showStills(o: StillsOptions): StillsViewer {
  const scenes = o.scenes;
  const useHash = o.hash !== false;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const root = document.createElement('div');
  root.className = 'deck-stills';
  root.dataset.deckStills = '';
  const img = document.createElement('img');
  img.alt = '';
  const card = document.createElement('div');
  card.className = 'card';
  const msg = document.createElement('div');
  msg.className = 'msg';
  msg.setAttribute('role', 'alert');
  msg.textContent = o.message;
  const notes = document.createElement('div');
  notes.className = 'notes';
  notes.hidden = true;
  const black = document.createElement('div');
  black.className = 'black';
  root.append(img, card, notes, black, msg);
  document.body.append(root);
  const msgTimer = window.setTimeout(() => msg.classList.add('gone'), 8000);

  const fromHash = (): StillsPosition | null => {
    const m = HASH.exec(decodeURIComponent(location.hash));
    const i = m ? scenes.findIndex((s) => s.id === m[1]) : -1;
    if (i < 0) return null;
    return { index: i, beat: Math.min(scenes[i]!.beats.length - 1, Math.max(0, m![2] ? Number(m![2]) - 1 : 0)) };
  };
  let at: StillsPosition = o.at ?? fromHash() ?? { index: 0, beat: 0 };
  let auto = 0;
  let autoOn = false;

  const show = () => {
    const s = scenes[at.index]!;
    const url = o.image(at.index, at.beat);
    img.hidden = !url;
    card.hidden = !!url;
    if (url) img.src = url;
    else {
      card.textContent = '';
      const h1 = document.createElement('h1');
      h1.textContent = s.title ?? s.id;
      const p = document.createElement('p');
      const label = s.beats[at.beat]?.label;
      p.textContent = `${at.index + 1} / ${scenes.length}${s.beats.length > 1 ? ` · ${at.beat + 1} / ${s.beats.length}` : ''}${label ? ` · ${label}` : ''}`;
      card.append(h1, p);
    }
    const n = s.notes?.[at.beat]?.trim() ?? '';
    notes.textContent = n || 'No notes for this beat.';
    root.dataset.index = String(at.index);
    root.dataset.beat = String(at.beat);
    if (useHash) {
      const hash = `#${s.id}${at.beat ? `/${at.beat + 1}` : ''}`;
      if (location.hash !== hash) history.replaceState(null, '', hash);
    }
    o.onMove?.({ ...at });
    if (autoOn) schedule();
  };

  const go = (index: number, beat: number) => {
    index = Math.max(0, Math.min(scenes.length - 1, index));
    beat = Math.max(0, Math.min(scenes[index]!.beats.length - 1, beat));
    if (index === at.index && beat === at.beat) return;
    at = { index, beat };
    show();
  };
  const advance = () => {
    const n = scenes[at.index]!.beats.length;
    if (at.beat < n - 1) go(at.index, at.beat + 1);
    else if (at.index < scenes.length - 1) go(at.index + 1, 0);
    else setAuto(false);
  };
  const back = () => {
    if (at.beat > 0) go(at.index, at.beat - 1);
    else if (at.index > 0) go(at.index - 1, scenes[at.index - 1]!.beats.length - 1);
  };
  const schedule = () => {
    clearTimeout(auto);
    const b = scenes[at.index]!.beats[at.beat]!;
    auto = window.setTimeout(advance, ((b.delay ?? 0) + b.dur + (b.hold ?? HOLD)) * 1000);
  };
  const setAuto = (on: boolean) => {
    autoOn = on;
    if (on) schedule();
    else clearTimeout(auto);
  };

  const detach = attachInput(root, {
    advance,
    back,
    first: () => go(0, 0),
    last: () => go(scenes.length - 1, 0),
    toggleAuto: () => setAuto(!autoOn),
    toggleBlack: () => black.classList.toggle('on'),
    toggleMute: () => {},
    toggleFullscreen: () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen().catch(() => {});
    },
    toggleNotes: () => (notes.hidden = !notes.hidden),
  });
  const onHash = () => {
    const p = fromHash();
    if (p) go(p.index, p.beat);
  };
  if (useHash) window.addEventListener('hashchange', onHash);
  show();

  return {
    position: () => ({ ...at }),
    advance,
    back,
    go,
    close() {
      detach();
      clearTimeout(auto);
      clearTimeout(msgTimer);
      window.removeEventListener('hashchange', onHash);
      root.remove();
      style.remove();
      return { ...at };
    },
  };
}
