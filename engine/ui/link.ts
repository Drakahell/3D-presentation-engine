// Messages between the show window and presenter windows.
//
// Two transports at once: a BroadcastChannel (any window of the same deck file,
// also one opened by hand with ?presenter) and postMessage to the windows we
// know directly (the popup the show opened, the presenter's opener, any window
// that wrote to us). postMessage keeps working where file:// pages get opaque
// origins and BroadcastChannel stays silent; a reloaded show is reached again
// through the presenter's `opener`. Every message carries the sender's id and
// a sequence number, so one that arrives on both transports is handled once.
//
// Several show windows of one deck (a forgotten second tab) all hear a
// presenter: a presenter therefore follows one show only — its opener, else
// the first it hears — and addresses its commands to that show's id (`to`).
// Its pings go to every show and name the one it follows; the others answer
// with their state only, so the presenter can tell that they are there.
// postMessage is taken only from windows of the same origin.

export interface TalkClock {
  /** Epoch ms the running stretch started, or null while stopped. */
  since: number | null;
  /** Milliseconds counted before that stretch. */
  acc: number;
}

export interface ShowState {
  title: string;
  index: number;
  beat: number;
  beats: number;
  count: number;
  transitioning: boolean;
  auto: boolean;
  /** Seconds until auto mode moves on (null: not counting). */
  autoLeft: number | null;
  black: boolean;
  /** The deck has sound at all, and whether it is muted. */
  sound: boolean;
  muted: boolean;
  reduced: boolean;
  /** The show runs the still-image fallback (WebGL context lost). */
  fallback: boolean;
  /**
   * The show takes navigation (advance, back, jump, auto, black): false while it loads
   * or recovers a lost context. Presenters send those commands only once they have
   * seen it true: a press sent earlier could wait in the show's message queue while
   * startup holds its main thread and be handled right after the show starts.
   */
  ready: boolean;
  talk: TalkClock;
  /** Thumbnails the show has. */
  thumbs: number;
}

export type Command =
  | { do: 'advance' }
  | { do: 'back' }
  | { do: 'jump'; index: number; beat: number }
  | { do: 'auto'; on: boolean }
  | { do: 'black' }
  | { do: 'mute' }
  | { do: 'timer'; action: 'toggle' | 'reset' };

export interface ScreenBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ShowMessage =
  | { t: 'state'; s: ShowState }
  | { t: 'thumb'; key: string; blob: Blob }
  | { t: 'frame'; blob: Blob }
  | { t: 'bye' };

export type PresenterMessage =
  | { t: 'hello' }
  /** To every show; `follow` = the show this presenter follows (null: none yet). */
  | { t: 'ping'; follow: string | null; have: number; screen: ScreenBox }
  | { t: 'cmd'; cmd: Command }
  | { t: 'bye' };

type Role = 'show' | 'presenter';

interface Envelope {
  deckLink: string;
  role: Role;
  from: string;
  /** Only this receiver handles it (null: everyone). */
  to: string | null;
  seq: number;
  m: unknown;
}

export interface Origin {
  /** The sender's id (a show or presenter window, new on every load). */
  from: string;
  /** It came from the window that opened this one. */
  opener: boolean;
}

/** One name per deck file: two decks open side by side do not talk to each other. */
export const linkName = () => `deck:${location.pathname}`;

export class Link<In, Out> {
  /** This window's id on the link. */
  readonly id = Math.random().toString(36).slice(2);
  private seq = 0;
  private readonly seen = new Map<string, number>();
  private readonly bc: BroadcastChannel | null;
  private readonly peers = new Set<Window>();
  private readonly name = linkName();
  /** Id of the window that opened this one, once it has written to us directly. */
  private openerId: string | null = null;
  private readonly onWindow = (e: MessageEvent) => {
    // file:// pages all have the origin "null"; anything else must match exactly
    if (e.origin !== location.origin) return;
    const source = e.source as Window | null;
    const opener = source !== null && source === (window.opener as Window | null);
    if (this.take(e.data, opener) && source && typeof source.postMessage === 'function') this.peers.add(source);
  };

  constructor(
    private readonly role: Role,
    private readonly receive: (m: In, origin: Origin) => void,
  ) {
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel(this.name);
      bc.onmessage = (e) => this.take(e.data, false);
    } catch {
      bc = null; // old browser or a sandboxed frame: postMessage still works
    }
    this.bc = bc;
    window.addEventListener('message', this.onWindow);
  }

  /** A window to reach directly (the opened popup, the opener). */
  addPeer(w: Window | null): void {
    if (w && w !== window) this.peers.add(w);
  }

  /** Send to every window on the link, or only to the one with id `to`. */
  send(m: Out, to: string | null = null): void {
    const env: Envelope = { deckLink: this.name, role: this.role, from: this.id, to, seq: ++this.seq, m };
    const target = location.origin === 'null' ? '*' : location.origin;
    try {
      this.bc?.postMessage(env);
    } catch (err) {
      console.warn('[deck] link: broadcast failed', err);
    }
    for (const w of this.peers) {
      if (w.closed) {
        this.peers.delete(w);
        continue;
      }
      try {
        w.postMessage(env, target);
      } catch {
        this.peers.delete(w);
      }
    }
  }

  close(): void {
    this.bc?.close();
    window.removeEventListener('message', this.onWindow);
    this.peers.clear();
  }

  private take(data: unknown, opener: boolean): boolean {
    const env = data as Envelope | null;
    if (!env || typeof env !== 'object' || env.deckLink !== this.name || env.role === this.role || typeof env.from !== 'string') return false;
    // before the duplicate check: the broadcast copy of an opener's message may come first
    if (opener) this.openerId = env.from;
    const last = this.seen.get(env.from) ?? 0;
    if (env.seq <= last) return true; // the same message on the other transport
    this.seen.set(env.from, env.seq);
    if (env.to && env.to !== this.id) return true; // meant for another window
    try {
      this.receive(env.m as In, { from: env.from, opener: env.from === this.openerId });
    } catch (err) {
      console.error('[deck] link message failed', err);
    }
    return true;
  }
}
