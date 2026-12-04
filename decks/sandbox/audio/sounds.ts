// Sandbox sounds: all procedural, rendered in the synth worker while the deck
// loads (see synth.worker.ts). Beds are seamless loops; one-shots are short
// takes, several variants where they repeat (ticks, chimes).
import {
  addNote,
  Brown,
  defineSounds,
  env,
  mtof,
  Osc,
  OnePole,
  pan as panGains,
  padsynth,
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
import { BEAT, LOOP_DUR, LOOP_N } from './score';

/** Pads loop over exactly 2^19 samples (≈ 10.9 s): padsynth output is periodic over its length. */
const PAD_N = 2 ** 19;
const PAD_DUR = PAD_N / SR;

/** Two independent PADsynth renders (one per channel) added into the output: a wide, still texture. */
function addPad(o: SynthOut, r: () => number, f0: number, partials: [number, number][], bw: number, gain: number): void {
  const L = padsynth({ n: PAD_N, f0, partials, bw, r });
  const R = padsynth({ n: PAD_N, f0, partials, bw, r });
  for (let i = 0; i < o.n; i++) {
    o.l[i]! += L[i % PAD_N]! * gain;
    o.r[i]! += R[i % PAD_N]! * gain;
  }
}

/** Stereo copy of a mono source, panned. */
function put(o: SynthOut, i: number, x: number, p = 0): void {
  const [gl, gr] = panGains(p);
  o.l[i]! += x * gl;
  o.r[i]! += x * gr;
}

export const sounds = defineSounds({
  // ---------- beds ----------

  /** Low drone on A1 with its fifth; breathes three times per loop. */
  hum: {
    dur: PAD_DUR,
    loop: true,
    tail: 0,
    gain: 0.25,
    render(o, r) {
      const partials: [number, number][] = [];
      for (let k = 1; k <= 24; k++) partials.push([k, (k % 2 ? 1 : 0.6) / k ** 1.4]);
      for (let k = 1; k <= 10; k++) partials.push([1.5 * k, 0.35 / k ** 1.6]);
      addPad(o, r, 55, partials, 22, 1);
      // amplitude breathing with a period that divides the loop: stays seamless
      const f = 3 / PAD_DUR;
      for (let i = 0; i < o.n; i++) {
        const b = 0.8 + 0.2 * Math.sin((TAU * f * i) / o.sr);
        o.l[i]! *= b;
        o.r[i]! *= b;
      }
    },
  },

  /** Bright, slowly shimmering A-minor-add9 cluster. */
  glow: {
    dur: PAD_DUR,
    loop: true,
    tail: 0,
    gain: 0.2,
    render(o, r) {
      const tones: [number, number][] = [
        [1, 1],
        [1.2, 0.7],
        [1.5, 0.8],
        [2, 0.5],
        [2.25, 0.45],
        [3, 0.25],
      ];
      const partials: [number, number][] = [];
      for (const [ratio, a] of tones) for (let k = 1; k <= 8; k++) partials.push([ratio * k, a / k ** 2]);
      addPad(o, r, 220, partials, 55, 1);
    },
  },

  /** Deep wind: brown noise through a wandering band-pass, with a faint sub underneath. */
  air: {
    dur: 12,
    loop: true,
    tail: 1.5,
    gain: 0.45,
    render(o, r) {
      const n = white(r);
      const chans = [o.l, o.r].map((buf, c) => ({ buf, brown: new Brown(), pink: new Pink(), f: new Svf(400, 1.2), hp: new OnePole(3000), ph: c * 1.7 }));
      const sub = new Osc('sine');
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const s = sub.next(38) * 0.12 * (0.6 + 0.4 * Math.sin(TAU * 0.07 * t));
        for (const ch of chans) {
          const wander = Math.sin(TAU * 0.05 * t + ch.ph) * 0.6 + Math.sin(TAU * 0.13 * t + ch.ph * 2.3) * 0.4;
          ch.f.set(380 * 2 ** (wander * 1.2), 1.4);
          ch.f.run(ch.brown.next(n()));
          const band = ch.f.band;
          const hiss = ch.hp.hp(ch.pink.next(n())) * 0.05;
          ch.buf[i] = band * 1.6 + hiss + s;
        }
      }
    },
  },

  // ---------- one-shots ----------

  /** Short glassy tick (typing, small arrivals). */
  tick: {
    dur: 0.25,
    variants: 5,
    group: 'ui',
    gain: 0.3,
    render(o, r, v) {
      const n = white(r);
      const osc = new Osc('sine', r());
      const f = 2300 * 2 ** ((v - 2) * 0.09);
      const hp = new OnePole(1500);
      const p = (r() - 0.5) * 0.8;
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const x = osc.next(f) * env.hit(t, 0.0008, 0.025) * 0.7 + hp.hp(n()) * env.decay(t, 0.0025) * 0.5;
        put(o, i, x, p);
      }
      reverb(o.l, o.r, { size: 0.5, mix: 0.18, damp: 0.5 });
    },
  },

  /** FM bell; three pitches of a pentatonic scale. */
  chime: {
    dur: 3.6,
    variants: 3,
    gain: 0.26,
    render(o, _r, v) {
      const f = mtof([81, 84, 88][v % 3]!);
      const car = new Osc('sine');
      const mod = new Osc('sine');
      const p = (v - 1) * 0.5;
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const index = 2.2 * env.decay(t, 0.35);
        const m = mod.next(f * 1.4) * index;
        const x = Math.sin(TAU * car.phase + m) * env.hit(t, 0.002, 0.9);
        car.next(f);
        put(o, i, x * 0.8, p);
      }
      reverb(o.l, o.r, { size: 0.88, mix: 0.38, damp: 0.25, pre: 0.02 });
    },
  },

  /** Sub hit: a falling sine with a soft click on top. */
  thud: {
    dur: 1.8,
    gain: 0.75,
    render(o, r) {
      const n = white(r);
      const osc = new Osc('sine');
      const lp = new OnePole(900);
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const f = 36 + 70 * Math.exp(-t / 0.05);
        const body = osc.next(f) * env.hit(t, 0.003, 0.38);
        const click = lp.lp(n()) * env.decay(t, 0.006) * 0.8;
        put(o, i, soft((body + click) * 1.4) * 0.8);
      }
      reverb(o.l, o.r, { size: 0.6, mix: 0.1, damp: 0.6 });
    },
  },

  /** Light coming up: a short noise swell into a bright cluster that rings out. */
  bloom: {
    dur: 3.4,
    mark: 0.45,
    gain: 0.6,
    render(o, r) {
      const n = white(r);
      const pink = new Pink();
      const bp = new Svf(800, 0.8);
      const notes = [69, 76, 81, 83, 88].map(mtof);
      const oscs = notes.map(() => new Osc('tri', r()));
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        bp.set(600 * 2 ** (ramp(t, [[0, 0], [0.45, 3], [1.2, 1]]) * 1.3), 0.7);
        bp.run(pink.next(n()));
        const swell = bp.band * ramp(t, [[0, 0], [0.4, 0.8], [0.5, 0.3], [2, 0]]);
        let tone = 0;
        for (let k = 0; k < oscs.length; k++) tone += oscs[k]!.next(notes[k]!) * 0.22;
        const x = swell + tone * env.hit(t - 0.42, 0.04, 0.9);
        o.l[i] = x;
        o.r[i] = x;
      }
      reverb(o.l, o.r, { size: 0.9, mix: 0.45, damp: 0.3 });
    },
  },

  /** A dozen glass pings scattered over a fraction of a second. */
  shard: {
    dur: 2.2,
    variants: 2,
    gain: 0.28,
    render(o, r) {
      for (let k = 0; k < 12; k++) {
        const start = r() * 0.18;
        const f = 2000 + r() * 4500;
        const p = r() * 2 - 1;
        const tau = 0.05 + r() * 0.12;
        const a = 0.3 + r() * 0.5;
        const osc = new Osc('sine', r());
        const s0 = Math.floor(start * o.sr);
        const len = Math.min(o.n - s0, Math.floor((start + tau * 8) * o.sr) - s0);
        for (let j = 0; j < len; j++) {
          const t = j / o.sr;
          put(o, s0 + j, osc.next(f) * env.hit(t, 0.0005, tau) * a, p);
        }
      }
      reverb(o.l, o.r, { size: 0.85, mix: 0.4, damp: 0.2 });
    },
  },

  // ---------- transition sounds (mark = the moment the transition lands it) ----------

  /** Air sweeping across the stereo field (veil). */
  whoosh: {
    dur: 1.9,
    mark: 0.85,
    span: 1.4,
    gain: 1.2,
    render(o, r) {
      const n = white(r);
      const pink = new Pink();
      const bp = new Svf(500, 1.1);
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const shape = ramp(t, [[0, 0], [0.85, 1], [1.9, 0]]);
        bp.set(250 * 2 ** (shape * 4), 1.1);
        bp.run(pink.next(n()));
        put(o, i, bp.band * shape ** 1.5 * 1.8, ramp(t, [[0, -0.8], [1.9, 0.8]]));
      }
      reverb(o.l, o.r, { size: 0.7, mix: 0.25 });
    },
  },

  /** Rising tone and noise that open into a soft pop (lens). */
  swell: {
    dur: 2.6,
    mark: 1.5,
    span: 1.6,
    gain: 0.6,
    render(o, r) {
      const n = white(r);
      const saw = new Osc('saw');
      const saw2 = new Osc('saw', 0.3);
      const lp = new Svf(300, 2);
      const hp = new OnePole(2000);
      const popF = [mtof(81), mtof(88)];
      const pops = popF.map(() => new Osc('sine'));
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const rise = Math.min(1, t / 1.5);
        const f = 110 * 2 ** rise;
        lp.set(200 * 2 ** (rise * 4.5), 2.5);
        const tone = lp.run(saw.next(f) + saw2.next(f * 1.006)) * 0.35 * rise ** 2 * (t < 1.5 ? 1 : Math.exp(-(t - 1.5) / 0.08));
        const air = hp.hp(n()) * 0.12 * rise ** 3 * (t < 1.5 ? 1 : Math.exp(-(t - 1.5) / 0.05));
        let pop = 0;
        for (let k = 0; k < pops.length; k++) pop += pops[k]!.next(popF[k]!) * 0.3;
        const x = tone + air + pop * env.hit(t - 1.5, 0.003, 0.35);
        o.l[i] = x;
        o.r[i] = x;
      }
      reverb(o.l, o.r, { size: 0.85, mix: 0.4, damp: 0.3 });
    },
  },

  /** Resonant filter sweep over a low saw pair (silhouette). */
  sweep: {
    dur: 2.6,
    mark: 1.0,
    span: 1.8,
    gain: 0.3,
    render(o) {
      const a = new Osc('saw');
      const b = new Osc('saw', 0.5);
      const fl = new Svf(200, 3);
      const fr = new Svf(200, 3);
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const shape = ramp(t, [[0, 0], [1, 1], [2.6, 0]]);
        const amp = ramp(t, [[0, 0], [0.3, 0.7], [1, 1], [2.6, 0]]);
        fl.set(140 * 2 ** (shape * 4.2), 4);
        fr.set(150 * 2 ** (shape * 4.0), 4);
        const sa = a.next(55);
        const sb = b.next(55.4);
        o.l[i] = soft(fl.run(sa * 0.7 + sb * 0.3) * 1.2) * amp;
        o.r[i] = soft(fr.run(sa * 0.3 + sb * 0.7) * 1.2) * amp;
      }
      reverb(o.l, o.r, { size: 0.75, mix: 0.3 });
    },
  },

  /** A crack, shards flying apart, a low rumble under them (splinter). */
  crack: {
    dur: 2.8,
    mark: 0.3,
    span: 2,
    gain: 0.7,
    render(o, r) {
      const n = white(r);
      const hp = new OnePole(1200);
      const rumble = new Svf(90, 0.9);
      const brown = new Brown();
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        const crack = hp.hp(n()) * env.hit(t - 0.3, 0.001, 0.03) * 1.2;
        const low = rumble.run(brown.next(n())) * env.hit(t - 0.28, 0.05, 0.7) * 2.2;
        put(o, i, soft(crack + low));
      }
      for (let k = 0; k < 22; k++) {
        const start = 0.32 + r() ** 1.6 * 1.3;
        const f = 1800 + r() * 5000;
        const tau = 0.03 + r() * 0.1;
        const a = (0.15 + r() * 0.35) * Math.exp(-(start - 0.32) * 1.2);
        const p = r() * 2 - 1;
        const osc = new Osc('sine', r());
        const s0 = Math.floor(start * o.sr);
        const len = Math.min(o.n - s0, Math.floor(tau * 8 * o.sr));
        for (let j = 0; j < len; j++) put(o, s0 + j, osc.next(f) * env.hit(j / o.sr, 0.0005, tau) * a, p);
      }
      reverb(o.l, o.r, { size: 0.85, mix: 0.35, damp: 0.25 });
    },
  },

  // ---------- score layers (4 bars, see score.ts) ----------

  /** Score: A minor pad, still and wide (periodic over the loop: PADsynth). */
  'score-pad': {
    dur: LOOP_DUR,
    loop: true,
    tail: 0,
    bus: 'music',
    gain: 0.22,
    render(o, r) {
      const partials: [number, number][] = [];
      for (const [ratio, a] of [[1, 1], [1.2, 0.7], [1.5, 0.8], [2, 0.5], [3, 0.25]] as const)
        for (let k = 1; k <= 6; k++) partials.push([ratio * k, a / k ** 1.3]);
      const L = padsynth({ n: LOOP_N, f0: mtof(57), partials, bw: 18, r });
      const R = padsynth({ n: LOOP_N, f0: mtof(57), partials, bw: 18, r });
      for (let i = 0; i < o.n; i++) {
        o.l[i] = L[i]! * 0.8;
        o.r[i] = R[i]! * 0.8;
      }
    },
  },

  /** Score: eighth-note plucks over the pad, decays wrapping round the loop point. */
  'score-pulse': {
    dur: LOOP_DUR,
    loop: true,
    tail: 0,
    bus: 'music',
    gain: 0.3,
    render(o) {
      const notes = [69, 72, 76, 79, 76, 72, 74, 76];
      for (let k = 0; k < 32; k++) {
        const f = mtof(notes[k % 8]! + (k >= 16 && k % 8 === 3 ? 2 : 0));
        const accent = k % 4 === 0 ? 1 : 0.65;
        const osc = new Osc('tri');
        const lp = new OnePole(2400);
        addNote(o, k * (BEAT / 2), 1.4, (t) => lp.lp(osc.next(f)) * env.hit(t, 0.003, 0.22) * 0.5 * accent, (k % 2 ? 0.35 : -0.35));
      }
    },
  },

  /** A whirring loop for a scene voice: its rate and gain follow the moons (orbits). */
  whir: {
    dur: 2,
    loop: true,
    tail: 0.5,
    gain: 0.35,
    render(o, r) {
      const n = white(r);
      const bp = new Svf(900, 3);
      const osc = new Osc('saw', r());
      const lp = new OnePole(700);
      for (let i = 0; i < o.n; i++) {
        const t = i / o.sr;
        bp.run(n());
        const wob = 0.5 + 0.5 * Math.sin(TAU * 6 * t);
        put(o, i, bp.band * 0.5 * wob + lp.lp(osc.next(110 + 4 * Math.sin(TAU * 1.5 * t))) * 0.3, Math.sin(TAU * 0.5 * t) * 0.3);
      }
    },
  },
});
