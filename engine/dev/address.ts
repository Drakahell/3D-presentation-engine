// Frame addresses: one string names any reproducible frame of a deck.
//
//   orbits            scene, first beat, at its end
//   orbits/2          beat 2 (1-based, like the URL hash), at its end
//   orbits/2@1.25     1.25 s after beat 2 started (delay included)
//   orbits>prism@0.4  the transition from orbits to prism at time progress 0.4
//   prism>orbits@0.4  the same pair going back (reverse)
//
// Scene frames step the scene from a reset in fixed 1/60 s steps; transition
// frames place the leaving scene at the end of its last beat (going back: of
// its first), start the transition and step to q. Deck time starts at 0, so
// noise, grain and dither are the same on every run.

export type FrameAddress =
  | { kind: 'scene'; scene: string; beat: number; t: number | null }
  | { kind: 'transition'; from: string; to: string; q: number };

const SCENE = /^([^/@>]+)(?:\/(\d+))?(?:@([\d.]+))?$/;
const TRANS = /^([^/@>]+)>([^/@>]+)(?:@([\d.]+))?$/;

export function parseAddress(s: string): FrameAddress {
  const str = s.trim();
  let m = TRANS.exec(str);
  if (m) {
    const q = m[3] === undefined ? 0.5 : Number(m[3]);
    if (!(q >= 0 && q <= 1)) throw new Error(`bad transition progress in "${s}" (0..1)`);
    return { kind: 'transition', from: m[1]!, to: m[2]!, q };
  }
  m = SCENE.exec(str);
  if (m) {
    const beat = m[2] === undefined ? 0 : Number(m[2]) - 1;
    const t = m[3] === undefined ? null : Number(m[3]);
    if (beat < 0 || (t !== null && !(t >= 0))) throw new Error(`bad frame address "${s}"`);
    return { kind: 'scene', scene: m[1]!, beat, t };
  }
  throw new Error(`bad frame address "${s}" (scene, scene/beat, scene/beat@t, from>to@q)`);
}

const num = (x: number, digits: number) => String(Number(x.toFixed(digits)));

export function formatAddress(a: FrameAddress): string {
  if (a.kind === 'transition') return `${a.from}>${a.to}@${num(a.q, 4)}`;
  return `${a.scene}/${a.beat + 1}${a.t === null ? '' : `@${num(a.t, 3)}`}`;
}
