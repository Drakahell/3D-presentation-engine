// The sounds of «Другие миры»: all procedural, rendered in the synth worker
// while the deck loads. Beds are seamless loops; the score is five layers on
// one 8-bar clock (score.ts); one-shots are cues; transition sounds carry a
// `mark` that the transition lands at its `at`.
//
// The palette is quieter and glassier than «Звёздная пыль»: a slow 3/4 in G
// minor, sine and FM bells, PADsynth air, a soft "data" pulse for the
// measurement scenes, and three places with their own air: open space, the
// telescope's hum, the sea of TRAPPIST-1e.
import {
  addNote,
  Brown,
  Delay,
  defineSounds,
  env,
  loopFx,
  mtof,
  OnePole,
  Osc,
  padsynth,
  pan as panGains,
  Pink,
  reverb,
  soft,
  SR,
  Svf,
  TAU,
  white,
  type SynthOut,
} from '@engine/audio/synth';
import { BAR, BEAT, BELLS, CHORD_N, CHORDS, LOOP_DUR, METER } from './score';

/** Pads loop over exactly 2^18 samples (≈ 5.5 s): padsynth output is periodic over its length. */
const PAD_N = 2 ** 18;
const PAD_DUR = PAD_N / SR;

function addPad(o: SynthOut, r: () => number, f0: number, partials: [number, number][], bw: number, gain: number): void {
  const L = padsynth({ n: PAD_N, f0, partials, bw, r });
  const R = padsynth({ n: PAD_N, f0, partials, bw, r });
  for (let i = 0; i < o.n; i++) {
    o.l[i]! += L[i % PAD_N]! * gain;
    o.r[i]! += R[i % PAD_N]! * gain;
  }
}

function put(o: SynthOut, i: number, x: number, p = 0): void {
  if (i < 0 || i >= o.n) return;
  const [gl, gr] = panGains(p);
  o.l[i]! += x * gl;
  o.r[i]! += x * gr;
}

/** An FM bell: a sine carrier, an inharmonic modulator whose index decays. */
function bell(o: SynthOut, t0: number, f: number, a: number, p: number, decay = 1.4, ratio = 3.5, index = 1.2): void {
  const car = new Osc('sine');
  const mod = new Osc('sine');
  addNote(
    o,
    t0,
    decay * 5,
    (t) => {
      const x = Math.sin(TAU * car.phase + mod.next(f * ratio) * index * env.decay(t, decay * 0.25)) * env.hit(t, 0.003, decay);
      car.next(f);
      return x * a;
    },
    p,
  );
}

/** Short sine pings scattered over [t0, t0 + spread] (sparkles, grains of light). */
function pings(o: SynthOut, r: () => number, n: number, t0: number, spread: number, f: [number, number], amp: number, shape = 1.4): void {
  for (let k = 0; k < n; k++) {
    const start = t0 + r() ** shape * spread;
    const freq = f[0] + r() * (f[1] - f[0]);
    const tau = 0.04 + r() * 0.16;
    const a = amp * (0.4 + r() * 0.6);
    const p = r() * 1.6 - 0.8;
    const osc = new Osc('sine', r());
    const s0 = Math.floor(start * o.sr);
    const len = Math.floor(tau * 7 * o.sr);
    for (let j = 0; j < len; j++) put(o, s0 + j, osc.next(freq) * env.hit(j / o.sr, 0.001, tau) * a, p);
  }
}

/** Filtered noise whose band centre, level and pan follow functions of t (whooshes). */
function whoosh(
  o: SynthOut,
  r: () => number,
  f: (t: number) => number,
  level: (t: number) => number,
  panAt: (t: number) => number,
  q = 1.2,
  colour: 'pink' | 'brown' = 'pink',
): void {
  const n = white(r);
  const src = colour === 'pink' ? new Pink() : new Brown();
  const bp = new Svf(500, q);
  for (let i = 0; i < o.n; i++) {
    const t = i / o.sr;
    bp.set(f(t), q);
    bp.run(src.next(n()));
    put(o, i, bp.band * level(t) * 2, panAt(t));
  }
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const sounds = defineSounds({
  // ---------- beds ----------

  /** Open space: a low, slow drone on G with a faint high air of fifths above it. */
  space: {
    dur: PAD_DUR,
    loop: true,
    tail: 0,
    gain: 0.14,
    render(o, r) {
      const low: [number, number][] = [];
      for (let k = 1; k <= 14; k++) low.push([k, (k % 2 ? 1 : 0.4) / k ** 1.7]);
      addPad(o, r, mtof(31), low, 14, 1);
      const air: [number, number][] = [
        [1, 1],
        [1.5, 0.6],
        [2, 0.35],
        [3, 0.15],
      ];
      addPad(o, r, mtof(74), air, 60, 0.12);
    },
  },

  /** The telescope: a cryocooler's slow pulse, an electrical hum, filtered air. */
  hum: {
    dur: 8,
    loop: true,
    tail: 1.5,
    gain: 0.6,
    render(o, r) {
      const n = white(r);
      const chans = [o.l, o.r].map((buf) => ({ buf, pink: new Pink(), bp: new Svf(420, 0.8) }));
      const h1 = new Osc('sine');
      const h2 = new Osc('sine');
      const h3 = new Osc('sine');
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const pump = 0.55 + 0.45 * Math.sin(TAU * 0.5 * t) ** 2; // a 1 Hz cooler stroke
        const hum = (h1.next(50) * 0.6 + h2.next(100) * 0.25 + h3.next(150) * 0.1) * 0.18 * pump;
        for (const ch of chans) {
          ch.bp.run(ch.pink.next(n()));
          ch.buf[i] = hum + ch.bp.band * 0.5;
        }
      }
    },
  },

  /** The sea of TRAPPIST-1e: slow swells breaking on rock, wind over the water. */
  sea: {
    dur: 16,
    loop: true,
    tail: 2,
    gain: 0.45,
    render(o, r) {
      const n = white(r);
      const chans = [o.l, o.r].map((buf, c) => ({ buf, c, brown: new Brown(), lp: new Svf(400, 0.7), pink: new Pink(), wind: new Svf(900, 2.5) }));
      // swells: each a few seconds, staggered between the channels
      const swells: { t: number; len: number; a: number; c: number }[] = [];
      for (let t = 0.3; t < o.dur; t += 3.4 + r() * 2.2) swells.push({ t, len: 3 + r() * 1.6, a: 0.6 + r() * 0.4, c: r() });
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        for (const ch of chans) {
          let s = 0.12;
          for (const w of swells) {
            const u = t - w.t;
            if (u < 0 || u > w.len) continue;
            const side = ch.c === 0 ? 1 - w.c * 0.6 : 0.4 + w.c * 0.6;
            s += Math.sin((Math.PI * u) / w.len) ** 3 * w.a * side;
          }
          ch.lp.set(260 + 1400 * s * s, 0.7);
          ch.lp.run(ch.brown.next(n()));
          const gust = 0.5 + 0.5 * Math.sin(TAU * 0.06 * t + ch.c * 2) * Math.sin(TAU * 0.023 * t + 1);
          ch.wind.set(700 + 500 * gust, 3);
          ch.wind.run(ch.pink.next(n()));
          ch.buf[i] = ch.lp.low * 2.2 * s + ch.wind.band * 0.35 * gust;
        }
      }
    },
  },

  // ---------- score layers (8 bars of 3/4, see score.ts) ----------

  /** Score: the chords as wide, soft PADsynth pads, crossfaded at each change (equal power, 1 s). */
  'score-pad': {
    dur: LOOP_DUR,
    loop: true,
    tail: 0,
    bus: 'music',
    gain: 0.28,
    render(o, r) {
      const f0 = mtof(26);
      const pads = CHORDS.map((c) => {
        const partials: [number, number][] = [];
        for (const m of c.notes) for (let k = 1; k <= 6; k++) partials.push([(mtof(m) / f0) * k, 1 / k ** 1.9]);
        return [0, 1].map(() => padsynth({ n: CHORD_N, f0, partials, bw: 30, r }));
      });
      const X = Math.round(1 * SR);
      for (let i = 0; i < o.n; i++) {
        const k = Math.floor(i / CHORD_N) % 4;
        const u = i - k * CHORD_N;
        let other = -1;
        let w = 1;
        if (u < X / 2) {
          other = (k + 3) % 4;
          w = Math.sin(((u + X / 2) / X) * (Math.PI / 2));
        } else if (u > CHORD_N - X / 2) {
          other = (k + 1) % 4;
          w = Math.cos(((u - (CHORD_N - X / 2)) / X) * (Math.PI / 2));
        }
        const j = i % CHORD_N;
        const wo = Math.sqrt(Math.max(0, 1 - w * w));
        for (let c = 0; c < 2; c++) {
          let x = pads[k]![c]![j]! * w;
          if (other >= 0) x += pads[other]![c]![j]! * wo;
          (c ? o.r : o.l)[i] = x * 0.55;
        }
      }
    },
  },

  /** Score: the roots, round and low, one long note per chord with a soft second-bar echo. */
  'score-bass': {
    dur: LOOP_DUR,
    loop: true,
    tail: 0,
    bus: 'music',
    gain: 0.48,
    render(o) {
      CHORDS.forEach((c, k) => {
        const f = mtof(c.root);
        for (const [at, a] of [[0, 1], [BAR, 0.45]] as const) {
          const osc = new Osc('sine');
          const oct = new Osc('sine');
          addNote(o, k * 2 * BAR + at, BAR * 1.9, (t) => soft((osc.next(f) + 0.18 * oct.next(f * 2)) * 1.3) * env.hit(t, 0.25, 1.6) * 0.45 * a);
        }
      });
    },
  },

  /** Score: eighth notes rising through the chord, glassy, with a dotted echo — the "searching" figure. */
  'score-arp': {
    dur: LOOP_DUR,
    loop: true,
    tail: 0,
    bus: 'music',
    gain: 0.2,
    render(o) {
      const shape = [0, 1, 2, 3, 2, 1];
      CHORDS.forEach((c, k) => {
        for (let e = 0; e < METER * 2 * 2; e++) {
          const m = c.notes[shape[e % 6]!]! + 12;
          const f = mtof(m);
          const a = e % 6 === 0 ? 1 : 0.55;
          const osc = new Osc('sine');
          const fm = new Osc('sine');
          addNote(
            o,
            k * 2 * BAR + e * (BEAT / 2),
            1.6,
            (t) => {
              const x = Math.sin(TAU * osc.phase + fm.next(f * 2) * 0.6 * env.decay(t, 0.05));
              osc.next(f);
              return x * env.hit(t, 0.002, 0.4) * 0.5 * a;
            },
            e % 2 ? 0.35 : -0.35,
          );
        }
      });
      loopFx(o.l, o.r, (l, r) => {
        const dl = new Delay(2, SR);
        const dr = new Delay(2, SR);
        const d = BEAT * 0.75 * SR;
        for (let i = 0; i < l.length; i++) {
          const el = dl.read(d);
          const er = dr.read(d);
          dl.write(l[i]! + er * 0.38);
          dr.write(r[i]! + el * 0.38);
          l[i]! += er * 0.32;
          r[i]! += el * 0.32;
        }
        reverb(l, r, { size: 0.85, mix: 0.3, damp: 0.4 });
      });
    },
  },

  /** Score: the data pulse — a soft high blip on each beat, the downbeat a fifth lower, like a sensor reading out. */
  'score-pulse': {
    dur: LOOP_DUR,
    loop: true,
    tail: 0,
    bus: 'music',
    gain: 0.2,
    render(o, r) {
      const n = white(r);
      for (let b = 0; b < 8 * METER; b++) {
        const down = b % METER === 0;
        const f = down ? mtof(86) : mtof(93);
        const osc = new Osc('sine');
        const hp = new Svf(6000, 1);
        addNote(o, b * BEAT, 0.5, (t) => {
          hp.run(n());
          return osc.next(f) * env.hit(t, 0.001, 0.05) * (down ? 0.9 : 0.55) + hp.band * env.hit(t, 0.0005, 0.004) * 0.4;
        }, down ? 0 : (b % 2 ? 0.25 : -0.25));
      }
      loopFx(o.l, o.r, (l, r2) => reverb(l, r2, { size: 0.7, mix: 0.25, damp: 0.5 }));
    },
  },

  /** Score: sparse FM bells from the scale, far away in a large room. */
  'score-bells': {
    dur: LOOP_DUR,
    loop: true,
    tail: 0,
    bus: 'music',
    gain: 0.2,
    render(o, r) {
      for (let b = 0; b < 8 * METER; b++) {
        if (r() < 0.55) continue;
        const m = BELLS[Math.floor(r() * BELLS.length)]!;
        const t0 = b * BEAT + (r() < 0.25 ? BEAT / 2 : 0);
        bell(o, t0, mtof(m), 0.3 + 0.35 * r(), r() * 1.4 - 0.7, 1.5);
      }
      loopFx(o.l, o.r, (l, r2) => reverb(l, r2, { size: 0.95, mix: 0.55, damp: 0.25, pre: 0.03 }));
    },
  },

  // ---------- cues ----------

  /** A star singled out: a sonar ping with a long, cool tail. */
  ping: {
    dur: 4,
    gain: 0.2,
    render(o) {
      bell(o, 0, mtof(88), 0.7, 0.2, 0.9, 2, 0.6);
      bell(o, 0, mtof(76), 0.35, -0.2, 1.2, 2, 0.3);
      reverb(o.l, o.r, { size: 0.92, mix: 0.45, damp: 0.25, pre: 0.02 });
    },
  },

  /** A contact of the transit: a small dry tick, like a timing mark. */
  tick: {
    dur: 0.6,
    variants: 2,
    gain: 0.6,
    render(o, r, v) {
      const n = white(r);
      const bp = new Svf(2600 + v * 500, 4);
      const osc = new Osc('sine');
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        bp.run(n());
        put(o, i, bp.band * env.hit(t, 0.0005, 0.008) * 1.4 + osc.next(1760) * env.hit(t, 0.001, 0.04) * 0.25, v ? 0.2 : -0.2);
      }
      reverb(o.l, o.r, { size: 0.5, mix: 0.2, damp: 0.4 });
    },
  },

  /** A key figure appears: a low warm note under a bell. */
  figure: {
    dur: 4,
    variants: 3,
    gain: 0.4,
    render(o, _r, v) {
      const m = [74, 77, 79][v]!;
      bell(o, 0, mtof(m), 0.45, 0, 1.3, 1.5, 0.5);
      const s = new Osc('sine');
      addNote(o, 0, 3, (t) => s.next(mtof(m - 24)) * env.hit(t, 0.02, 0.9) * 0.3);
      reverb(o.l, o.r, { size: 0.85, mix: 0.35, damp: 0.3 });
    },
  },

  /** The fall back from the Earth: a long rising breath of air and a high tone that thins away. */
  recede: {
    dur: 8,
    gain: 0.6,
    render(o, r) {
      whoosh(o, r, (t) => 300 + 2200 * smooth(0, 6.5, t), (t) => smooth(0, 3, t) * (1 - smooth(5, 7.8, t)) * 0.7, (t) => 0.3 * Math.sin(t * 0.8), 0.9);
      const a = new Osc('sine');
      const b = new Osc('sine');
      addNote(o, 0, 8, (t) => (a.next(mtof(81)) + 0.5 * b.next(mtof(88))) * smooth(0.5, 4, t) * (1 - smooth(4.5, 7.8, t)) * 0.12);
      reverb(o.l, o.r, { size: 0.95, mix: 0.5, damp: 0.3 });
    },
  },

  /** The ending: one open, bright chord (B♭ add 9 over D) that rings out. */
  resolve: {
    dur: 9,
    gain: 0.3,
    render(o, r) {
      const partials: [number, number][] = [];
      const f0 = mtof(26);
      for (const m of [50, 58, 62, 65, 69, 72]) for (let k = 1; k <= 5; k++) partials.push([(mtof(m) / f0) * k, 1 / k ** 2]);
      const L = padsynth({ n: PAD_N, f0, partials, bw: 24, r });
      const R = padsynth({ n: PAD_N, f0, partials, bw: 24, r });
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const e = env.hit(t, 1.2, 3.2);
        o.l[i]! += L[i % PAD_N]! * e * 0.6;
        o.r[i]! += R[i % PAD_N]! * e * 0.6;
      }
      bell(o, 0.05, mtof(82), 0.35, 0.3, 2);
      bell(o, 0.45, mtof(86), 0.25, -0.3, 2);
      reverb(o.l, o.r, { size: 0.95, mix: 0.4, damp: 0.25 });
    },
  },

  // ---------- transitions (each `mark` lands at the transition's `at`) ----------

  /** dolly-zoom: space stretching — a tone bending upwards over a swelling rush. */
  stretch: {
    dur: 3,
    mark: 1.3,
    span: 2.6,
    gain: 0.6,
    render(o, r) {
      whoosh(o, r, (t) => 200 + 1600 * smooth(0, 1.4, t) - 900 * smooth(1.4, 2.8, t), (t) => smooth(0, 1.3, t) * (1 - smooth(1.4, 2.9, t)), () => 0, 1.4);
      let ph = 0;
      addNote(o, 0, 3, (t) => {
        ph += (mtof(62) * (1 + 0.5 * smooth(0, 1.4, t))) / SR;
        return Math.sin(TAU * ph) * smooth(0.1, 1.2, t) * (1 - smooth(1.35, 2.6, t)) * 0.18;
      });
      reverb(o.l, o.r, { size: 0.8, mix: 0.3 });
    },
  },

  /** orbit: a wide airy sweep travelling from left to right as the camera comes round. */
  sweep: {
    dur: 3,
    mark: 1.4,
    span: 2.6,
    gain: 0.65,
    render(o, r) {
      whoosh(o, r, (t) => 350 + 1500 * Math.sin((Math.PI * Math.min(t, 2.8)) / 2.8), (t) => Math.sin((Math.PI * Math.min(t, 2.8)) / 2.8) ** 2, (t) => -0.85 + 1.7 * smooth(0, 2.8, t), 1.6);
      reverb(o.l, o.r, { size: 0.75, mix: 0.25 });
    },
  },

  /** morph: a swarm of tiny glints flying together and settling into a chord tone. */
  swarm: {
    dur: 3.6,
    mark: 1.2,
    span: 2.6,
    gain: 0.85,
    render(o, r) {
      pings(o, r, 140, 0.05, 2.2, [1800, 5200], 0.09, 0.8);
      for (const m of [67, 74, 79]) {
        const s = new Osc('sine');
        addNote(o, 1.6, 2, (t) => s.next(mtof(m)) * env.hit(t, 0.4, 0.6) * 0.07);
      }
      reverb(o.l, o.r, { size: 0.85, mix: 0.4, damp: 0.3 });
    },
  },

  /** ripple: a low drop into water, and rings of shimmer spreading out. */
  rings: {
    dur: 3,
    mark: 0.15,
    span: 1.9,
    gain: 0.4,
    render(o) {
      let ph = 0;
      addNote(o, 0, 2, (t) => {
        ph += (70 + 140 * Math.exp(-t / 0.12)) / SR;
        return Math.sin(TAU * ph) * env.hit(t, 0.003, 0.45) * 0.6;
      });
      for (let k = 0; k < 3; k++) bell(o, 0.15 + k * 0.38, mtof(79 + k * 5), 0.22 / (k + 1), (k - 1) * 0.5, 0.8, 1.41, 0.8);
      reverb(o.l, o.r, { size: 0.9, mix: 0.4, damp: 0.3 });
    },
  },

  /** segments: eighteen mirror segments clicking into place, then the dive through the middle. */
  'segments-snap': {
    dur: 3.4,
    mark: 1.3,
    span: 2.6,
    gain: 0.34,
    render(o, r) {
      const n = white(r);
      // the tiles falling away: a soft rising shimmer
      pings(o, r, 60, 0.05, 0.9, [2400, 6000], 0.05, 1);
      // the locks: metallic clicks with a short ring
      for (let k = 0; k < 18; k++) {
        const t0 = 0.75 + r() * 0.65;
        const bp = new Svf(3200 + r() * 2400, 9);
        const f = 1900 + r() * 1400;
        const s = new Osc('sine', r());
        const p = r() * 1.4 - 0.7;
        const s0 = Math.floor(t0 * o.sr);
        for (let j = 0; j < 0.25 * o.sr; j++) {
          const t = j / o.sr;
          bp.run(n());
          put(o, s0 + j, bp.band * env.hit(t, 0.0003, 0.006) * 0.8 + s.next(f) * env.hit(t, 0.001, 0.05) * 0.12, p);
        }
      }
      // the dive: a rush rising through the centre
      whoosh(o, r, (t) => 250 + 2600 * smooth(1.3, 2.6, t), (t) => smooth(1.3, 2.3, t) * (1 - smooth(2.45, 3.1, t)) * 0.8, () => 0, 1.1);
      reverb(o.l, o.r, { size: 0.8, mix: 0.3, damp: 0.35 });
    },
  },

  /** prism: a glass glissando climbing through the spectrum and settling. */
  glass: {
    dur: 3,
    mark: 0.9,
    span: 1.7,
    gain: 0.4,
    render(o, r) {
      for (let k = 0; k < 14; k++) {
        const t0 = 0.05 + k * 0.08;
        bell(o, t0, mtof(74 + k * 2), 0.2, -0.7 + (k / 13) * 1.4, 0.5, 1, 0.4);
      }
      pings(o, r, 30, 0.9, 0.6, [4000, 7000], 0.05);
      reverb(o.l, o.r, { size: 0.88, mix: 0.45, damp: 0.25 });
    },
  },

  /** occlusion: a dark body passing close in front of the lens — a deep doppler whoosh. */
  pass: {
    dur: 2.6,
    mark: 0.85,
    span: 1.6,
    gain: 0.4,
    render(o, r) {
      whoosh(o, r, (t) => 160 + 380 * Math.exp(-((t - 0.85) ** 2) / 0.08), (t) => Math.exp(-((t - 0.85) ** 2) / 0.12), (t) => -0.8 + 1.6 * smooth(0.2, 1.5, t), 0.8, 'brown');
      let ph = 0;
      addNote(o, 0, 2, (t) => {
        ph += (55 * (1 + 0.12 * Math.tanh((0.85 - t) * 5))) / SR;
        return Math.sin(TAU * ph) * Math.exp(-((t - 0.85) ** 2) / 0.1) * 0.35;
      });
    },
  },

  /** fly-through: falling towards a world — a rush that rises, a flash of light, and air. */
  rush: {
    dur: 3,
    mark: 1.15,
    span: 1.9,
    gain: 0.75,
    render(o, r) {
      whoosh(o, r, (t) => 300 + 3000 * smooth(0, 1.15, t) - 2200 * smooth(1.15, 2.6, t), (t) => smooth(0, 1.1, t) ** 2 * (1 - 0.6 * smooth(1.15, 2.8, t)), () => 0, 0.9);
      pings(o, r, 40, 1.12, 0.5, [3000, 7000], 0.08, 2);
      reverb(o.l, o.r, { size: 0.8, mix: 0.3 });
    },
  },

  /** disintegrate: the landscape falling apart into light — a granular hiss, sparkles drifting up, a long low swell. */
  scatter: {
    dur: 5,
    mark: 0.4,
    span: 2.6,
    gain: 0.85,
    render(o, r) {
      const n = white(r);
      const hp = new OnePole(3000);
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const grain = r() < 0.004 ? 1 : 0;
        put(o, i, hp.hp(n() * grain) * env.hit(t - 0.2, 0.3, 1.1) * 1.4, r() * 1.6 - 0.8);
      }
      pings(o, r, 110, 0.3, 2.6, [2000, 7500], 0.06, 1.2);
      for (const m of [43, 50, 55]) {
        const s = new Osc('sine');
        addNote(o, 0.1, 4.8, (t) => s.next(mtof(m)) * env.hit(t, 1.4, 1.4) * 0.12);
      }
      reverb(o.l, o.r, { size: 0.93, mix: 0.45, damp: 0.25 });
    },
  },
});
