// Stardust sounds: all procedural, rendered in the synth worker while the deck
// loads. Beds are seamless loops; one-shots are short takes; transition sounds
// carry a `mark` the transition lands at its `at`.
import {
  Brown,
  defineSounds,
  env,
  mtof,
  OnePole,
  Osc,
  padsynth,
  pan as panGains,
  Pink,
  ramp,
  reverb,
  soft,
  SR,
  Svf,
  TAU,
  white,
  type SynthOut,
} from '@engine/audio/synth';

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
  const [gl, gr] = panGains(p);
  o.l[i]! += x * gl;
  o.r[i]! += x * gr;
}

/** A handful of short sine pings scattered in time (glints, sparkles). */
function pings(o: SynthOut, r: () => number, n: number, t0: number, spread: number, f: [number, number], amp: number): void {
  for (let k = 0; k < n; k++) {
    const start = t0 + r() ** 1.4 * spread;
    const freq = f[0] + r() * (f[1] - f[0]);
    const tau = 0.06 + r() * 0.2;
    const a = amp * (0.4 + r() * 0.6);
    const p = r() * 1.6 - 0.8;
    const osc = new Osc('sine', r());
    const s0 = Math.floor(start * o.sr);
    const len = Math.min(o.n - s0, Math.floor(tau * 7 * o.sr));
    for (let j = 0; j < len; j++) put(o, s0 + j, osc.next(freq) * env.hit(j / o.sr, 0.001, tau) * a, p);
  }
}

export const sounds = defineSounds({
  // ---------- beds ----------

  /** Deep space: a low, wide drone on D with a slow shimmer of fifths. */
  void: {
    dur: PAD_DUR,
    loop: true,
    tail: 0,
    gain: 0.28,
    render(o, r) {
      const partials: [number, number][] = [];
      for (let k = 1; k <= 18; k++) partials.push([k, (k % 2 ? 1 : 0.5) / k ** 1.5]);
      for (let k = 1; k <= 6; k++) partials.push([1.5 * k * 2, 0.12 / k]);
      addPad(o, r, mtof(38), partials, 26, 1);
    },
  },

  /** Inside a nebula: airy filtered noise drifting across the stereo field. */
  nebula: {
    dur: 10,
    loop: true,
    tail: 1.5,
    gain: 0.4,
    render(o, r) {
      const n = white(r);
      const chans = [o.l, o.r].map((buf, c) => ({ buf, pink: new Pink(), f: new Svf(900, 1.5), ph: c * 2.1 }));
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        for (const ch of chans) {
          const w = Math.sin(TAU * 0.07 * t + ch.ph) * 0.7 + Math.sin(TAU * 0.19 * t + ch.ph * 1.7) * 0.3;
          ch.f.set(900 * 2 ** (w * 1.1), 2.2);
          ch.f.run(ch.pink.next(n()));
          ch.buf[i] = ch.f.band * 1.4;
        }
      }
    },
  },

  /** A furnace: deep rumble with a slow roar and a little crackle. */
  furnace: {
    dur: 8,
    loop: true,
    tail: 1.5,
    gain: 0.5,
    render(o, r) {
      const n = white(r);
      const chans = [o.l, o.r].map((buf) => ({ buf, brown: new Brown(), lp: new Svf(120, 0.9), hp: new OnePole(2500) }));
      const sub = new Osc('sine');
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const roar = 0.6 + 0.4 * Math.sin(TAU * 0.11 * t) * Math.sin(TAU * 0.037 * t + 1);
        const s = sub.next(41) * 0.1;
        for (const ch of chans) {
          ch.lp.set(90 + 70 * roar, 1.1);
          ch.lp.run(ch.brown.next(n()));
          const crackle = r() > 0.9993 ? (r() * 2 - 1) * 0.6 : 0;
          ch.buf[i] = ch.lp.low * 2.4 * roar + s + ch.hp.hp(crackle);
        }
      }
    },
  },

  /** A warm, open chord (A major add 9) for the ending. */
  choir: {
    dur: PAD_DUR,
    loop: true,
    tail: 0,
    gain: 0.22,
    render(o, r) {
      const tones: [number, number][] = [
        [1, 1],
        [1.25, 0.7],
        [1.5, 0.8],
        [2, 0.55],
        [2.25, 0.4],
        [3, 0.3],
      ];
      const partials: [number, number][] = [];
      for (const [ratio, a] of tones) for (let k = 1; k <= 7; k++) partials.push([ratio * k, a / k ** 2.2]);
      addPad(o, r, mtof(57), partials, 60, 1);
    },
  },

  /** A pulsar: a soft periodic tick, 4 per second, with a resonant body. */
  pulsar: {
    dur: 4,
    loop: true,
    tail: 0.6,
    gain: 0.45,
    render(o, r) {
      const n = white(r);
      for (let k = 0; k < 16; k++) {
        const s0 = Math.floor(k * 0.25 * o.sr);
        const bp = new Svf(1400, 9);
        const osc = new Osc('sine');
        const len = Math.min(o.n - s0, Math.floor(0.2 * o.sr));
        for (let j = 0; j < len; j++) {
          const t = j / o.sr;
          bp.run(n() * env.decay(t, 0.002));
          const x = bp.band * 0.9 + osc.next(220) * env.hit(t, 0.001, 0.03) * 0.5;
          put(o, s0 + j, x, k % 2 ? 0.25 : -0.25);
        }
      }
      reverb(o.l, o.r, { size: 0.7, mix: 0.3, damp: 0.4 });
    },
  },

  // ---------- one-shots ----------

  /** FM bell, four pitches of a pentatonic scale. */
  chime: {
    dur: 3.6,
    variants: 4,
    gain: 0.22,
    render(o, _r, v) {
      const f = mtof([74, 76, 79, 81][v % 4]!);
      const car = new Osc('sine');
      const mod = new Osc('sine');
      const p = (v - 1.5) * 0.35;
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const m = mod.next(f * 2.01) * 1.8 * env.decay(t, 0.4);
        const x = Math.sin(TAU * car.phase + m) * env.hit(t, 0.003, 1);
        car.next(f);
        put(o, i, x * 0.8, p);
      }
      reverb(o.l, o.r, { size: 0.9, mix: 0.42, damp: 0.3, pre: 0.02 });
    },
  },

  /** Clumps collapsing: a long low swell of rumble. */
  rumble: {
    dur: 4,
    gain: 0.6,
    render(o, r) {
      const n = white(r);
      const brown = new Brown();
      const lp = new Svf(80, 1);
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const a = ramp(t, [[0, 0], [2, 1], [4, 0]]);
        lp.set(60 + 140 * a, 1.2);
        put(o, i, lp.run(brown.next(n())) * a * 2.5);
      }
    },
  },

  /** Jets: two hissing streams panned apart. */
  jet: {
    dur: 3,
    gain: 0.4,
    render(o, r) {
      const n = white(r);
      const f = [new Svf(3000, 2), new Svf(3200, 2)];
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const a = ramp(t, [[0, 0], [0.4, 1], [3, 0]]);
        for (let c = 0; c < 2; c++) {
          f[c]!.set(2000 + 2500 * a, 3);
          f[c]!.run(n());
          const x = f[c]!.band * a * 0.6;
          (c ? o.r : o.l)[i]! += x;
        }
      }
      reverb(o.l, o.r, { size: 0.6, mix: 0.25 });
    },
  },

  /** Ignition: a deep thump and a rising bright tone that settles. */
  ignite: {
    dur: 4.5,
    gain: 0.7,
    render(o, r) {
      const n = white(r);
      const sub = new Osc('sine');
      const lp = new OnePole(700);
      const tones = [62, 69, 74, 81].map(mtof);
      const oscs = tones.map(() => new Osc('tri', r()));
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const body = sub.next(32 + 60 * Math.exp(-t / 0.08)) * env.hit(t, 0.004, 0.7);
        const click = lp.lp(n()) * env.decay(t, 0.01);
        let tone = 0;
        for (let k = 0; k < oscs.length; k++) tone += oscs[k]!.next(tones[k]!) * 0.16;
        const x = soft((body + click) * 1.3) * 0.8 + tone * env.hit(t - 0.05, 0.5, 1.4);
        put(o, i, x);
      }
      reverb(o.l, o.r, { size: 0.9, mix: 0.4, damp: 0.3 });
    },
  },

  /** Fusion: a quick gathering whine and a bright pop. */
  fuse: {
    dur: 2.5,
    gain: 0.5,
    render(o, r) {
      const n = white(r);
      const hp = new OnePole(4000);
      const pop = [new Osc('sine'), new Osc('sine')];
      const f = [mtof(86), mtof(93)];
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const x = hp.hp(n()) * env.hit(t, 0.002, 0.04) * 0.5 + (pop[0]!.next(f[0]!) * 0.5 + pop[1]!.next(f[1]!) * 0.3) * env.hit(t, 0.002, 0.5);
        put(o, i, x);
      }
      pings(o, r, 8, 0.02, 0.4, [2500, 6000], 0.15);
      reverb(o.l, o.r, { size: 0.85, mix: 0.4, damp: 0.25 });
    },
  },

  /** The Sun swelling into a giant: a slow descending groan. */
  swell: {
    dur: 5.5,
    gain: 0.5,
    render(o) {
      const a = new Osc('saw');
      const b = new Osc('saw', 0.4);
      const lp = new Svf(400, 1.5);
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const f = 110 * 2 ** (-t / 5);
        const amp = ramp(t, [[0, 0], [1, 0.8], [4.5, 1], [5.5, 0]]);
        lp.set(900 - 650 * (t / 5.5), 1.5);
        const x = lp.run(a.next(f) * 0.5 + b.next(f * 1.007) * 0.5) * amp * 0.5;
        put(o, i, soft(x * 1.5), Math.sin(t * 0.8) * 0.3);
      }
      reverb(o.l, o.r, { size: 0.85, mix: 0.35 });
    },
  },

  /** Lifetime bars growing: three rising tones, quick for the giant, long for the dwarf. */
  rise: {
    dur: 3.5,
    gain: 0.25,
    render(o) {
      const notes = [mtof(64), mtof(68), mtof(71)];
      const oscs = notes.map(() => new Osc('sine'));
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        let x = 0;
        for (let k = 0; k < 3; k++) {
          const st = 0.3 * k;
          x += oscs[k]!.next(notes[k]! * (1 + 0.5 * Math.min(1, Math.max(0, t - st) / 1.5))) * env.hit(t - st, 0.05, 0.9) * 0.4;
        }
        put(o, i, x);
      }
      reverb(o.l, o.r, { size: 0.8, mix: 0.35 });
    },
  },

  /** Core collapse: everything rushes inward (a falling sweep) and stops dead. */
  implode: {
    dur: 2,
    gain: 0.6,
    render(o, r) {
      const n = white(r);
      const bp = new Svf(3000, 1.2);
      const pink = new Pink();
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const k = Math.min(1, t / 1.2);
        bp.set(4000 * 2 ** (-k * 5), 1.4);
        bp.run(pink.next(n()));
        const a = t < 1.2 ? k ** 2 : Math.exp(-(t - 1.2) / 0.03);
        put(o, i, bp.band * a * 2);
      }
    },
  },

  /** Supernova: an enormous sub hit, a roaring blast and a long glittering tail. */
  boom: {
    dur: 7,
    gain: 0.65,
    render(o, r) {
      const n = white(r);
      const sub = new Osc('sine');
      const brown = new Brown();
      const lp = new Svf(300, 0.8);
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const body = sub.next(28 + 50 * Math.exp(-t / 0.15)) * env.hit(t, 0.005, 1.4);
        lp.set(200 + 3000 * Math.exp(-t / 0.6), 0.9);
        const roar = lp.run(brown.next(n()) * 2 + n() * 0.2) * env.hit(t, 0.01, 1.8) * 1.6;
        put(o, i, soft((body + roar) * 1.2) * 0.9);
      }
      pings(o, r, 40, 0.3, 4, [1500, 7000], 0.08);
      reverb(o.l, o.r, { size: 0.95, mix: 0.4, damp: 0.35 });
    },
  },

  /** Into a black hole: a slow pitch drop into silence. */
  drop: {
    dur: 4,
    gain: 0.45,
    render(o) {
      const a = new Osc('sine');
      const b = new Osc('tri', 0.3);
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const f = 300 * 2 ** (-t * 1.6);
        const amp = ramp(t, [[0, 0], [0.2, 1], [3, 0.6], [4, 0]]);
        put(o, i, (a.next(f) * 0.6 + b.next(f * 1.5) * 0.25) * amp);
      }
      reverb(o.l, o.r, { size: 0.9, mix: 0.45 });
    },
  },

  /** Cells of the periodic table lighting up. */
  sparkle: {
    dur: 2.6,
    variants: 3,
    gain: 0.3,
    render(o, r) {
      pings(o, r, 18, 0, 0.9, [1800, 5200], 0.35);
      reverb(o.l, o.r, { size: 0.85, mix: 0.45, damp: 0.2 });
    },
  },

  /** Dust gathering into a planet: a soft rising shimmer that resolves. */
  gather: {
    dur: 6,
    gain: 0.6,
    render(o, r) {
      const n = white(r);
      const bp = new Svf(500, 2);
      const pink = new Pink();
      const notes = [57, 64, 69, 73].map(mtof);
      const oscs = notes.map(() => new Osc('sine', r()));
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const k = Math.min(1, t / 4.5);
        bp.set(400 * 2 ** (k * 3), 2);
        bp.run(pink.next(n()));
        let tone = 0;
        for (let j = 0; j < oscs.length; j++) tone += oscs[j]!.next(notes[j]!) * 0.15;
        const x = bp.band * ramp(t, [[0, 0], [3, 0.6], [4.5, 0.3], [6, 0]]) + tone * env.hit(t - 4.3, 0.3, 1.2);
        put(o, i, x);
      }
      reverb(o.l, o.r, { size: 0.9, mix: 0.4 });
    },
  },

  // ---------- transition sounds ----------

  /** Warp: a rising rush that peaks and doppler-falls away. */
  warp: {
    dur: 2.4,
    mark: 1.1,
    span: 1.7,
    gain: 0.9,
    render(o, r) {
      const n = white(r);
      const bp = new Svf(400, 1);
      const pink = new Pink();
      const tone = new Osc('saw');
      const lp = new Svf(500, 2);
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const shape = ramp(t, [[0, 0], [1.1, 1], [2.4, 0]]);
        bp.set(300 * 2 ** (shape * 4), 1.2);
        bp.run(pink.next(n()));
        const f = 80 * 2 ** (t < 1.1 ? t * 2 : 2.2 - (t - 1.1) * 1.5);
        lp.set(300 + 2500 * shape, 2);
        const x = bp.band * shape ** 1.5 * 1.5 + lp.run(tone.next(f)) * shape ** 2 * 0.25;
        put(o, i, x);
      }
      reverb(o.l, o.r, { size: 0.75, mix: 0.3 });
    },
  },

  /** Dust: a long granular hiss drifting from left to right. */
  drift: {
    dur: 2.8,
    mark: 1.2,
    span: 2,
    gain: 0.6,
    render(o, r) {
      const hp = new OnePole(3500);
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const dens = ramp(t, [[0, 0], [1.2, 1], [2.8, 0]]);
        const g = r() < 0.004 + dens * 0.03 ? (r() * 2 - 1) : 0;
        put(o, i, hp.hp(g) * 1.2, ramp(t, [[0, -0.7], [2.8, 0.7]]));
      }
      reverb(o.l, o.r, { size: 0.6, mix: 0.35, damp: 0.3 });
    },
  },

  /** Accrete: a swirling descending sweep, panning round. */
  swirl: {
    dur: 2.6,
    mark: 1.1,
    span: 2,
    gain: 0.5,
    render(o, r) {
      const n = white(r);
      const bp = new Svf(2000, 3);
      const pink = new Pink();
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const k = Math.min(1, t / 1.1);
        bp.set(t < 1.1 ? 2500 * 2 ** (-k * 3.5) : 220 * 2 ** ((t - 1.1) * 2.5), 4);
        bp.run(pink.next(n()));
        const a = ramp(t, [[0, 0], [0.9, 1], [1.2, 0.5], [2.6, 0]]);
        put(o, i, bp.band * a * 2.4, Math.sin(t * TAU * (0.6 + 1.5 * k)) * 0.7);
      }
      reverb(o.l, o.r, { size: 0.8, mix: 0.35 });
    },
  },

  /** Eclipse: a hush, then a crystalline shimmer at totality. */
  corona: {
    dur: 3,
    mark: 1.1,
    span: 2.2,
    gain: 0.6,
    render(o, r) {
      const notes = [76, 83, 88, 91].map(mtof);
      const oscs = notes.map(() => new Osc('sine', r()));
      const trem = new Osc('sine');
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const tr = 0.75 + 0.25 * trem.next(7);
        let x = 0;
        for (let k = 0; k < oscs.length; k++) x += oscs[k]!.next(notes[k]! * (1 + 0.002 * k)) * 0.2;
        put(o, i, x * tr * env.hit(t - 0.7, 0.4, 0.9));
      }
      reverb(o.l, o.r, { size: 0.92, mix: 0.5, damp: 0.2 });
    },
  },

  /** Spectrum: a glass glissando up across the bands and back down. */
  glass: {
    dur: 2.6,
    mark: 0.95,
    span: 1.9,
    gain: 0.3,
    render(o) {
      const a = new Osc('tri');
      const b = new Osc('sine');
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const up = t < 0.95 ? t / 0.95 : 1 - (t - 0.95) / 1.65;
        const f = mtof(72 + 19 * Math.max(0, up));
        const amp = ramp(t, [[0, 0], [0.2, 0.7], [0.95, 1], [2.6, 0]]);
        put(o, i, (a.next(f) * 0.4 + b.next(f * 2) * 0.3) * amp, (up - 0.5) * 1.2);
      }
      reverb(o.l, o.r, { size: 0.88, mix: 0.45, damp: 0.25 });
    },
  },
});
