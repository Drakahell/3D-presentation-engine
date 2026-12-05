// Dev HUD (dev builds only; ` toggles it, ?dev shows it at start).
//
//   stats       scene / beat / time, frame and GPU ms, quality tier, targets and memory
//   timeline    the current scene's beats; drag to scrub (seek + pause)
//   transition  pick a neighbour pair and direction, drag q to scrub it
//   audio       context state, rendered sounds, voices, mute; score clock and layers; live levels
//   controls    pause, +1 frame, handoffs on/off, quality tier, copy the frame address
//   profile     GPU ms per section (self / with children), draw calls, over 1 s windows
//
// I opens the inspector (engine/dev/inspector.ts): scene tree, camera, render targets, graphs.
//
// Every scrub goes through deck.debug.seek, so what you see is exactly what
// `npm run capture -- <deck> "<address>"` renders.
import type { DebugState, Deck } from '../core/deck';
import { profileFeed, type ProfileWindow } from './feed';
import { onShaderReload } from './hot';
import { mountInspector } from './inspector';

const CSS = `
#deck-hud{position:fixed;left:10px;top:10px;z-index:10;width:480px;padding:10px 12px;border-radius:8px;
  background:rgba(9,11,17,.86);color:#d9deea;font:12px/1.45 ui-monospace,Consolas,monospace;
  box-shadow:0 4px 24px rgba(0,0,0,.4);user-select:none;backdrop-filter:blur(6px)}
#deck-hud[hidden]{display:none}
#deck-hud .row{display:flex;gap:8px;align-items:center;margin:3px 0;flex-wrap:wrap}
#deck-hud .dim{color:#8a91a6}
#deck-hud .hot{color:#ffc27a}
#deck-hud .err{color:#ff7a7a}
#deck-hud .bar{position:relative;height:22px;display:flex;gap:2px;margin:6px 0 2px;cursor:ew-resize}
#deck-hud .seg{position:relative;flex:1 1 0;background:#1e2433;border-radius:3px;overflow:hidden}
#deck-hud .seg.on{background:#2a3350}
#deck-hud .seg span{position:absolute;left:4px;top:3px;color:#8a91a6;pointer-events:none}
#deck-hud .fill{position:absolute;left:0;top:0;bottom:0;background:#3d5bd9;opacity:.55;pointer-events:none}
#deck-hud button,#deck-hud select{font:inherit;color:#d9deea;background:#1e2433;border:1px solid #333c52;
  border-radius:4px;padding:2px 7px;cursor:pointer}
#deck-hud button:hover,#deck-hud select:hover{border-color:#5b6d9f}
#deck-hud button.on{background:#2f4ba8;border-color:#5b78d9}
#deck-hud input[type=range]{flex:1;accent-color:#5b78d9}
#deck-hud code{color:#9fe3c1;word-break:break-all}
#deck-hud .prof{white-space:pre;font-size:11px;line-height:1.35;max-height:40vh;overflow:auto;color:#c3cad9}
`;

export function mountHud(deck: Deck, { show = false } = {}): () => void {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const root = document.createElement('div');
  root.id = 'deck-hud';
  root.dataset.deckHud = '';
  root.hidden = !show;
  root.innerHTML = `
    <div class="row"><b data-k="scene"></b><span class="dim" data-k="beat"></span></div>
    <div class="row dim" data-k="perf"></div>
    <div class="row dim" data-k="mem"></div>
    <div class="row dim"><span data-k="aud"></span><button data-k="mute" title="mute (M)">mute</button></div>
    <div class="row dim" data-k="music" hidden></div>
    <div class="row dim" data-k="lvls" hidden>
      <select data-k="lvl" title="level: master, bus or group"></select>
      <input type="range" data-k="lvlv" min="0" max="1.5" step="0.01" value="1">
      <span data-k="lvlt"></span>
    </div>
    <div class="row" data-k="trans"></div>
    <div class="bar" data-k="bar"></div>
    <div class="row">
      <select data-k="pair" title="transition to scrub"></select>
      <input type="range" data-k="q" min="0" max="1" step="0.001" value="0" title="transition progress q">
      <span data-k="qv" class="dim">q</span>
    </div>
    <div class="row">
      <button data-k="pause" title="pause logic (space still navigates)">pause</button>
      <button data-k="frame" title="one 1/60 s step">+1f</button>
      <button data-k="handoff" title="scene handoff data on/off (off = fallbacks)">handoff</button>
      <select data-k="prof3" title="quality profile (manual pins it; auto = the ladder)">
        <option value="auto">quality auto</option><option value="ultra">ultra</option><option value="high">high</option><option value="mid">mid</option><option value="low">low</option>
      </select>
      <select data-k="tier" title="quality tier (a step of the ladder: the knob it lowers)"></select>
      <button data-k="copy" title="copy the frame address">copy address</button>
      <button data-k="prof" title="GPU time per section (1 s windows)">profile</button>
    </div>
    <div class="prof" data-k="profout" hidden></div>
    <div class="row"><code data-k="addr"></code></div>
    <div class="row" data-k="msg"></div>`;
  document.body.appendChild(root);
  const el = (k: string) => root.querySelector<HTMLElement>(`[data-k="${k}"]`)!;
  const bar = el('bar');
  const pair = el('pair') as HTMLSelectElement;
  const q = el('q') as HTMLInputElement;
  const tier = el('tier') as HTMLSelectElement;
  const preset = el('prof3') as HTMLSelectElement;
  const deckName = (import.meta.env.VITE_DECK as string | undefined) ?? '<deck>';

  // --- seeks are async: run one at a time, always the latest wish
  let pending: string | null = null;
  let seeking = false;
  const want = async (address: string) => {
    pending = address;
    if (seeking) return;
    seeking = true;
    while (pending !== null) {
      const a = pending;
      pending = null;
      try {
        deck.debug.pause(true);
        await deck.debug.seek(a);
        msg('');
      } catch (err) {
        msg(String((err as Error).message ?? err), 'err');
      }
    }
    seeking = false;
  };

  let msgTimer = 0;
  const msg = (text: string, cls = 'dim') => {
    const m = el('msg');
    m.className = `row ${cls}`;
    m.textContent = text;
    clearTimeout(msgTimer);
    if (text) msgTimer = window.setTimeout(() => (m.textContent = ''), 4000);
  };

  // --- scene timeline
  let st: DebugState = deck.debug.state();
  let segKey = '';
  const buildBar = () => {
    const sc = st.scenes[st.scene.index]!;
    const key = `${sc.id}:${sc.beats.join(',')}`;
    if (key === segKey) return;
    segKey = key;
    bar.innerHTML = sc.beats.map((len, i) => `<div class="seg" style="flex-grow:${Math.max(0.3, len)}"><div class="fill"></div><span>${i + 1}</span></div>`).join('');
  };
  const scrubBar = (e: PointerEvent) => {
    const segs = [...bar.children] as HTMLElement[];
    const sc = st.scenes[st.scene.index]!;
    for (let i = 0; i < segs.length; i++) {
      const r = segs[i]!.getBoundingClientRect();
      if (e.clientX <= r.right + 1 || i === segs.length - 1) {
        const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        void want(`${sc.id}/${i + 1}@${(f * sc.beats[i]!).toFixed(3)}`);
        return;
      }
    }
  };
  bar.addEventListener('pointerdown', (e) => {
    bar.setPointerCapture(e.pointerId);
    scrubBar(e);
  });
  bar.addEventListener('pointermove', (e) => {
    if (bar.hasPointerCapture(e.pointerId)) scrubBar(e);
  });

  // --- transition scrubber: neighbour pairs, both directions
  let pairKey = '';
  const buildPairs = () => {
    const i = st.scene.index;
    const opts: [string, string][] = [];
    const add = (a: number, b: number) => {
      const A = st.scenes[a];
      const B = st.scenes[b];
      if (!A || !B) return;
      // forward: the later scene's enter transition; back: what leaving it backwards plays
      const later = st.scenes[Math.max(a, b)]!;
      const name = b < a ? later.back : later.enter;
      opts.push([`${A.id}>${B.id}`, `${A.id} → ${B.id} (${name}${b < a ? ', back' : ''})`]);
    };
    add(i - 1, i);
    add(i, i + 1);
    add(i, i - 1);
    add(i + 1, i);
    const key = opts.map((o) => o[0]).join('|');
    if (key === pairKey) return;
    pairKey = key;
    const keep = pair.value;
    pair.innerHTML = opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
    if (opts.some((o) => o[0] === keep)) pair.value = keep;
  };
  const scrubPair = () => void want(`${pair.value}@${Number(q.value).toFixed(4)}`);
  q.addEventListener('input', scrubPair);
  pair.addEventListener('change', scrubPair);

  // --- controls
  el('pause').addEventListener('click', () => deck.debug.pause(!st.paused));
  el('frame').addEventListener('click', () => {
    deck.debug.pause(true);
    deck.debug.step(1 / 60);
  });
  el('handoff').addEventListener('click', () => deck.debug.handoff(!st.handoffs));
  el('mute').addEventListener('click', () => deck.audio.toggleMute());
  const lvl = el('lvl') as HTMLSelectElement;
  const lvlv = el('lvlv') as HTMLInputElement;
  lvlv.addEventListener('input', () => void deck.audio.level(lvl.value, Number(lvlv.value)));
  lvl.addEventListener('change', () => (lvlv.value = String(deck.audio.level(lvl.value))));
  // --- profiler: 1 s windows (restarting keeps each report cheap and current), shared with the inspector
  const feed = profileFeed(deck);
  let unfeed: (() => void) | null = null;
  const profOut = el('profout');
  el('prof').addEventListener('click', () => {
    if (unfeed) {
      unfeed();
      unfeed = null;
    } else unfeed = feed.subscribe(showProfile);
    const on = unfeed !== null;
    profOut.hidden = !on;
    profOut.textContent = on ? 'collecting…' : '';
    el('prof').classList.toggle('on', on);
  });
  const ms = (v: number | null | undefined) => (v === null || v === undefined ? '   –  ' : v.toFixed(2).padStart(6));
  function showProfile(w: ProfileWindow) {
    const f = w.frames;
    const lines = [
      `${f.frames} frames · cpu ${f.cpu.median.toFixed(2)} (p95 ${f.cpu.p95.toFixed(2)}) · gpu ${f.gpu ? `${f.gpu.median.toFixed(2)} (p95 ${f.gpu.p95.toFixed(2)})` : 'n/a'} ms`,
      `${f.calls} calls · ${(f.triangles / 1e3).toFixed(0)}k tris · ${(f.points / 1e3).toFixed(0)}k pts · ${f.instances} objects`,
      '  self   total  calls  section',
    ];
    for (const s of f.sections) {
      if ((s.totalMs ?? 0) < 0.01 && s.calls < 0.5) continue;
      lines.push(`${ms(s.selfMs)} ${ms(s.totalMs)} ${s.calls.toFixed(0).padStart(5)}  ${'  '.repeat(s.depth)}${s.path.split(' > ').pop()}`);
    }
    profOut.textContent = lines.join('\n');
  }
  tier.addEventListener('change', () => deck.debug.tier(tier.value === 'auto' ? null : Number(tier.value)));
  preset.addEventListener('change', () => deck.debug.quality(preset.value === 'auto' ? null : (preset.value as 'ultra' | 'high' | 'mid' | 'low')));
  el('copy').addEventListener('click', () => {
    const a = deck.debug.address();
    void navigator.clipboard?.writeText(a).then(
      () => msg(`copied — npm run capture -- ${deckName} "${a}"`),
      () => msg('clipboard unavailable', 'err'),
    );
  });

  const offReload = onShaderReload((file) => msg(`↻ ${file}`, 'hot'));
  const unmountInspector = mountInspector(deck);

  // Give the keyboard back to the deck after using a control: otherwise Space
  // would press the focused button and arrows would move the slider instead of
  // navigating (deck input ignores keys aimed at form controls).
  const release = () => {
    const a = document.activeElement;
    if (a instanceof HTMLElement && root.contains(a)) a.blur();
  };
  root.addEventListener('click', (e) => {
    if ((e.target as Element).closest('button')) release();
  });
  q.addEventListener('pointerup', release);
  q.addEventListener('change', release);
  pair.addEventListener('change', release);
  tier.addEventListener('change', release);
  preset.addEventListener('change', release);
  lvl.addEventListener('change', release);
  lvlv.addEventListener('change', release);

  // --- refresh ~12 times a second
  let raf = 0;
  let last = 0;
  const refresh = (now: number) => {
    raf = requestAnimationFrame(refresh);
    if (root.hidden || now - last < 80) return;
    last = now;
    st = deck.debug.state();
    const s = st.scene;
    const qi = st.quality;
    el('scene').textContent = `#${s.index + 1}/${st.scenes.length} ${s.id}`;
    el('beat').textContent = `beat ${s.beat + 1}/${s.beats} · t ${s.t.toFixed(2)} s · deck ${st.time.toFixed(1)} s`;
    el('perf').textContent =
      `${(1000 / Math.max(1, qi.frameMs)).toFixed(0)} fps · ${qi.frameMs.toFixed(1)} ms · gpu ${qi.gpuMs?.toFixed(1) ?? '–'} ms` +
      ` · ${qi.manual ? `${qi.profile.name} (manual)` : `tier ${qi.tier}${qi.knob ? ` −${qi.knob}` : ''}`} ×${qi.scale} d${qi.detail}` +
      `${qi.floor ? ` · floor ${qi.floor}` : ''}${qi.capMs ? ` · cap ${qi.capMs.toFixed(0)} ms` : ''}` +
      ` · uses ${st.used.join(' ')}`;
    const t = st.targets;
    const g = deck.gfx.glstats; // counters only: no profile report 12 times a second
    const mb = (b: number) => (b / 2 ** 20).toFixed(0);
    const m = st.memory;
    el('mem').textContent =
      (m.budget ? `budget ${mb(m.bytes)}/${m.budget} MB${m.tight ? ' (tight)' : ''} · ` : '') +
      `targets ${t.targets} (${t.parked} parked, ${t.pooled} pooled) · ~${mb(t.bytes)} MB` +
      (g ? ` · gl ${mb(g.textures + g.renderbuffers + g.buffers)} MB (tex ${mb(g.textures)}, rb ${mb(g.renderbuffers)}, buf ${mb(g.buffers)})` : '');

    const a = st.audio;
    el('aud').textContent = !a.enabled
      ? 'audio off'
      : `audio ${a.muted ? 'muted' : a.running ? 'on' : 'locked (key or click)'} · ${a.ready}/${a.total} sounds · ${a.voices} voices` +
        (a.errors.length ? ` · ${a.errors.length} errors` : '');
    el('mute').hidden = !a.enabled;
    const mu = a.music;
    el('music').hidden = !a.enabled || !mu;
    if (mu) {
      const c = mu.clock;
      const on = mu.layers.filter((l) => l.playing).map((l) => `${l.name} ${l.level.toFixed(2)}`);
      el('music').textContent =
        `score ${mu.bpm.toFixed(1)} bpm ${mu.meter}/4 · ${c ? `bar ${c.bar + 1}.${c.beat + 1}` : 'stopped'}` +
        ` · ${on.length ? on.join(' · ') : 'no layers'}${a.sceneVoices.length ? ` · voices ${a.sceneVoices.join(' ')}` : ''}`;
    }
    const names = Object.keys(a.levels);
    el('lvls').hidden = !a.enabled;
    if (lvl.options.length !== names.length) {
      const keep = lvl.value;
      lvl.innerHTML = names.map((n) => `<option value="${n}">${n}</option>`).join('');
      lvl.value = names.includes(keep) ? keep : 'master';
    }
    if (document.activeElement !== lvlv && lvl.value) lvlv.value = String(a.levels[lvl.value] ?? 1);
    el('lvlt').textContent = (a.levels[lvl.value] ?? 1).toFixed(2);
    el('mute').classList.toggle('on', a.muted);
    const tr = st.transition;
    el('trans').innerHTML = tr
      ? `<span class="hot">${tr.name}</span> ${tr.from} → ${tr.to}${tr.reverse ? ' (back)' : ''} · q ${tr.q.toFixed(3)} / ${tr.dur.toFixed(2)} s${st.frozen !== null ? ' · held' : ''}`
      : '<span class="dim">no transition</span>';
    buildBar();
    const sc = st.scenes[s.index]!;
    [...bar.children].forEach((seg, i) => {
      const f = i < s.beat ? 1 : i > s.beat ? 0 : Math.min(1, s.t / Math.max(1e-3, sc.beats[i]!));
      (seg.firstElementChild as HTMLElement).style.width = `${(f * 100).toFixed(1)}%`;
      seg.classList.toggle('on', i === s.beat);
    });
    buildPairs();
    if (tr && document.activeElement !== q) q.value = String(tr.q);
    el('qv').textContent = `q ${Number(q.value).toFixed(3)}`;
    el('pause').textContent = st.paused ? 'play' : 'pause';
    el('pause').classList.toggle('on', st.paused);
    el('handoff').classList.toggle('on', st.handoffs);
    if (tier.options.length !== st.tiers + 1) {
      tier.innerHTML =
        `<option value="auto">tier auto</option>` + Array.from({ length: st.tiers }, (_, i) => `<option value="${i}">tier ${i}${i ? ` −${st.ladder[i]}` : ''}</option>`).join('');
    }
    if (document.activeElement !== preset) preset.value = qi.manual ? qi.profile.name : 'auto';
    if (document.activeElement !== tier) tier.value = st.pinned === null ? 'auto' : String(st.pinned);
    el('addr').textContent = st.address;
  };
  raf = requestAnimationFrame(refresh);

  const onKey = (e: KeyboardEvent) => {
    if (e.code !== 'Backquote' || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    root.hidden = !root.hidden;
  };
  window.addEventListener('keydown', onKey);

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('keydown', onKey);
    offReload();
    unfeed?.();
    unmountInspector();
    root.remove();
    style.remove();
  };
}
