// Dev inspector (dev builds only; I toggles it, ?inspect or ?inspect=<tab> opens it at start).
//
//   scene    the worlds of the scenes on screen: instance sets (chunks, LOD levels, detail),
//            lights and shadows, the object tree; select an object to copy it as a track() key
//   camera   the live camera pose; copy it as a world.shots Shot, a world.rig key or a base
//            pose; fly a free camera (WASD, Q/E, drag, wheel) and copy where you are
//   targets  every render target (owner, size, format, memory, pooled or own) and a live
//            picture of any of them over the frame: colour, linear HDR, alpha or depth
//   perf     graphs over the last two minutes: CPU and GPU frame time, GPU time per
//            section (stacked), GPU memory against the budget
//
// It reads the deck through deck.debug and deck.gfx only; the free camera
// draws the world from its own pose (devSteer) and leaves the scene's camera
// alone, so what the scene computes and what you copy stay the scene's.
import { Euler, Mesh, Points, Quaternion, Vector3, type BufferGeometry, type Object3D, type PerspectiveCamera } from 'three';
import type { DebugState, Deck } from '../core/deck';
import type { PeekOptions, TargetInfo } from '../gfx/gfx';
import { devSteer, type World } from '../gfx/world';
import type { InstanceSet } from '../world/instances';
import { profileFeed } from './feed';

type Tab = 'scene' | 'camera' | 'targets' | 'perf';
const TABS: Tab[] = ['scene', 'camera', 'targets', 'perf'];

const CSS = `
#deck-insp{position:fixed;right:10px;top:10px;z-index:11;width:440px;max-height:calc(100vh - 20px);overflow:auto;
  padding:8px 12px 10px;border-radius:8px;background:rgba(9,11,17,.9);color:#d9deea;
  font:12px/1.45 ui-monospace,Consolas,monospace;box-shadow:0 4px 24px rgba(0,0,0,.4);backdrop-filter:blur(6px)}
#deck-insp[hidden],#deck-insp [hidden]{display:none!important}
#deck-insp .tabs{display:flex;gap:4px;margin-bottom:6px;position:sticky;top:-8px;background:rgba(9,11,17,.96);padding:4px 0}
#deck-insp .row{display:flex;gap:6px;align-items:center;margin:3px 0;flex-wrap:wrap}
#deck-insp .dim{color:#8a91a6}
#deck-insp .hot{color:#ffc27a}
#deck-insp .ok{color:#9fe3c1}
#deck-insp .err{color:#ff7a7a}
#deck-insp h4{margin:8px 0 3px;font-size:11px;color:#8a91a6;font-weight:normal;text-transform:uppercase;letter-spacing:.06em}
#deck-insp button,#deck-insp select,#deck-insp input[type=number]{font:inherit;color:#d9deea;background:#1e2433;
  border:1px solid #333c52;border-radius:4px;padding:2px 7px;cursor:pointer}
#deck-insp input[type=number]{width:58px;cursor:text}
#deck-insp button:hover,#deck-insp select:hover{border-color:#5b6d9f}
#deck-insp button.on{background:#2f4ba8;border-color:#5b78d9}
#deck-insp input[type=range]{flex:1;accent-color:#5b78d9}
#deck-insp code,#deck-insp pre{color:#9fe3c1;white-space:pre-wrap;word-break:break-all;margin:0}
#deck-insp table{border-collapse:collapse;width:100%;font-size:11px}
#deck-insp td{padding:1px 4px;vertical-align:top;white-space:nowrap}
#deck-insp td.w{white-space:normal}
#deck-insp tr.sel td{background:#2a3350}
#deck-insp tbody tr{cursor:pointer}
#deck-insp tbody tr:hover td{background:#1e2433}
#deck-insp .tree{max-height:38vh;overflow:auto;font-size:11px;line-height:1.5}
#deck-insp .node{white-space:nowrap;cursor:pointer}
#deck-insp .node:hover{background:#1e2433}
#deck-insp .node.sel{background:#2a3350}
#deck-insp .node .tw{display:inline-block;width:12px;color:#8a91a6}
#deck-insp .node input{margin:0 4px 0 0;vertical-align:-2px}
#deck-insp canvas.g{width:100%;height:110px;display:block;background:#10131c;border-radius:4px;margin:2px 0}
#deck-insp .legend span{margin-right:8px;white-space:nowrap}
#deck-insp .legend i{display:inline-block;width:8px;height:8px;margin-right:3px;border-radius:2px}
#deck-peek{position:fixed;z-index:9;pointer-events:none;outline:1px solid rgba(91,120,217,.9);
  font:11px/1.3 ui-monospace,Consolas,monospace;color:#d9deea}
#deck-peek span{position:absolute;left:0;top:-17px;background:rgba(9,11,17,.85);padding:1px 5px;border-radius:3px;white-space:nowrap}
#deck-fly{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:9;pointer-events:none;
  padding:3px 10px;border-radius:4px;background:rgba(47,75,168,.85);color:#fff;font:12px ui-monospace,Consolas,monospace}
`;

const COLORS = ['#5b78d9', '#e0a050', '#59c08f', '#d9607a', '#a07ae0', '#4cc3d9', '#c9c56a', '#8a91a6'];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const mb = (b: number) => (b / 2 ** 20).toFixed(1);

/** A number as it reads well in code: fewer decimals for larger values, no trailing zeros. */
export function num(n: number): string {
  const a = Math.abs(n);
  const d = a >= 1000 ? 1 : a >= 10 ? 2 : 3;
  const s = String(Number(n.toFixed(d)));
  return s === '-0' ? '0' : s;
}
const vec = (v: { x: number; y: number; z: number }) => `[${num(v.x)}, ${num(v.y)}, ${num(v.z)}]`;

/** Camera pose in the terms of world.shots / rig: position, look target `dist` ahead, fov, roll. */
export interface CameraPose {
  pos: Vector3;
  look: Vector3;
  fov: number;
  roll: number;
}

const ax = new Vector3();
const ay = new Vector3();
/**
 * The pose that world.shots would turn into this orientation: look = pos + forward·dist;
 * roll from the camera's right axis, which lookAt keeps perpendicular to the up hint (sin r, cos r, 0).
 */
export function poseOf(pos: Vector3, quat: Quaternion, fov: number, dist: number, out: CameraPose): CameraPose {
  out.pos.copy(pos);
  out.look.set(0, 0, -1).applyQuaternion(quat).multiplyScalar(dist).add(pos);
  ax.set(1, 0, 0).applyQuaternion(quat);
  ay.set(0, 1, 0).applyQuaternion(quat);
  let r = Math.atan2(-ax.y, ax.x);
  if (Math.sin(r) * ay.x + Math.cos(r) * ay.y < 0) r += Math.PI;
  r = Math.atan2(Math.sin(r), Math.cos(r));
  out.fov = fov;
  out.roll = Math.abs(r) < 1e-4 ? 0 : r;
  return out;
}

/** `{ beat, from?, to?, pos, look, fov, roll? }`: a Shot and a RigKey alike (base poses leave out the beat). */
export function poseCode(p: CameraPose, key: { beat: number; from?: number | null; to?: number | null } | null): string {
  const parts: string[] = [];
  if (key) {
    parts.push(`beat: ${key.beat}`);
    if (key.from !== null && key.from !== undefined) parts.push(`from: ${num(key.from)}`);
    if (key.to !== null && key.to !== undefined) parts.push(`to: ${num(key.to)}`);
  }
  parts.push(`pos: ${vec(p.pos)}`, `look: ${vec(p.look)}`, `fov: ${num(p.fov)}`);
  if (p.roll) parts.push(`roll: ${num(p.roll)}`);
  return `{ ${parts.join(', ')} }`;
}

const eul = new Euler();
/** An object's local transform as a track() key (engine/world/tracks.ts). */
export function trackCode(o: Object3D, beat: number): string {
  eul.copy(o.rotation);
  if (eul.order !== 'XYZ') eul.reorder('XYZ');
  const s = o.scale;
  const parts = [`beat: ${beat}`, `pos: ${vec(o.position)}`];
  if (Math.abs(eul.x) + Math.abs(eul.y) + Math.abs(eul.z) > 1e-6) parts.push(`rot: [${num(eul.x)}, ${num(eul.y)}, ${num(eul.z)}]`);
  const uniform = Math.abs(s.x - s.y) < 1e-6 && Math.abs(s.x - s.z) < 1e-6;
  if (!uniform) parts.push(`scale: ${vec(s)}`);
  else if (Math.abs(s.x - 1) > 1e-6) parts.push(`scale: ${num(s.x)}`);
  return `{ ${parts.join(', ')} }`;
}

const trianglesOf = (g: BufferGeometry): number => {
  const n = g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0);
  return Math.floor(n / 3);
};

interface WorldRef {
  key: string;
  scene: string;
  world: World;
  label: string;
}

export function mountInspector(deck: Deck): () => void {
  const params = new URLSearchParams(location.search);
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const root = document.createElement('div');
  root.id = 'deck-insp';
  root.dataset.deckHud = '';
  const startTab = params.get('inspect');
  root.hidden = startTab === null;
  root.innerHTML = `
    <div class="tabs">${TABS.map((t) => `<button data-tab="${t}">${t}</button>`).join('')}
      <span style="flex:1"></span><button data-k="close" title="close (I)">×</button></div>
    <div class="row"><select data-k="world" title="world of a scene on screen"></select><span class="dim" data-k="wnote"></span></div>
    <pre data-k="out" hidden title="last copied: also in the console, select it here if the clipboard is unavailable"></pre>
    <section data-p="scene">
      <div class="dim" data-k="sum"></div>
      <h4>instance sets</h4><div data-k="sets"></div>
      <h4>objects <button data-k="expand" title="expand every node">expand all</button></h4>
      <div class="tree" data-k="tree"></div>
      <div data-k="obj"></div>
    </section>
    <section data-p="camera">
      <pre data-k="cam"></pre>
      <div class="row">beat <input type="number" data-k="beat" min="0" step="1" title="beat index (0-based, as in SceneDef.beats)">
        from <input type="number" data-k="from" min="0" step="0.1" placeholder="–" title="seconds into the beat (empty: 0)">
        to <input type="number" data-k="to" min="0" step="0.1" placeholder="–" title="seconds into the beat (empty: its end)"></div>
      <div class="row"><button data-k="cshot" title="world.shots(s, base, [ … ]) entry">copy shot</button>
        <button data-k="crig" title="world.rig(s, base, [ … ]) key">copy rig key</button>
        <button data-k="cbase" title="the base pose of shots / rig">copy base pose</button></div>
      <h4>free camera</h4>
      <div class="row"><button data-k="fly" title="fly (C): WASD move, Q/E down/up, Z/X roll, drag to look, wheel = speed, Shift ×4">fly</button>
        <button data-k="flyreset" title="put the free camera where the scene's camera is">from scene camera</button>
        <span class="dim" data-k="flyinfo"></span></div>
      <div class="row">fov <input type="range" data-k="fov" min="5" max="120" step="0.5"><span data-k="fovv"></span></div>
      <div class="row">look distance <input type="range" data-k="dist" min="-2" max="4" step="0.01" title="distance of the copied look target (log10 units)"><span data-k="distv"></span></div>
      <div class="dim">copies use the free camera while it flies, else the scene's camera (handheld drift included).</div>
    </section>
    <section data-p="targets">
      <div class="dim" data-k="tsum"></div>
      <div class="row"><select data-k="pmode" title="how to show the selected target">
          <option value="auto">auto</option><option value="rgb">rgb</option><option value="linear">linear HDR</option><option value="alpha">alpha</option><option value="depth">depth</option></select>
        exp <input type="range" data-k="pexp" min="-4" max="8" step="0.25" value="0" title="exposure (log2); depth: the power"><span data-k="pexpv"></span>
        <select data-k="psize"><option value="0.25">¼</option><option value="0.4" selected>40%</option><option value="0.6">60%</option><option value="1">full</option></select>
        <button data-k="poff">hide</button></div>
      <table><thead class="dim"><tr><td>#</td><td>label · owner</td><td>size</td><td>fmt</td><td>MB</td><td></td></tr></thead><tbody data-k="tlist"></tbody></table>
    </section>
    <section data-p="perf">
      <div class="legend"><span><i style="background:${COLORS[0]}"></i>gpu</span><span><i style="background:${COLORS[1]}"></i>cpu</span><span class="dim">median per second · dashed p95 · line 16.7 ms</span></div>
      <canvas class="g" data-k="gframe"></canvas>
      <div class="legend" data-k="lsec"></div>
      <canvas class="g" data-k="gsec"></canvas>
      <div class="legend" data-k="lmem"></div>
      <canvas class="g" data-k="gmem"></canvas>
      <div class="dim" data-k="pnote">collecting…</div>
    </section>`;
  document.body.appendChild(root);
  const el = <T extends HTMLElement = HTMLElement>(k: string) => root.querySelector<T>(`[data-k="${k}"]`)!;
  const canvas = deck.gfx.renderer.domElement;
  let tab: Tab = (TABS as string[]).includes(startTab ?? '') ? (startTab as Tab) : 'camera';
  let st: DebugState = deck.debug.state();

  const peekBox = document.createElement('div');
  peekBox.id = 'deck-peek';
  peekBox.hidden = true;
  peekBox.innerHTML = '<span></span>';
  document.body.appendChild(peekBox);
  const flyBadge = document.createElement('div');
  flyBadge.id = 'deck-fly';
  flyBadge.hidden = true;
  document.body.appendChild(flyBadge);

  let msgTimer = 0;
  const note = (text: string, cls = 'dim') => {
    const m = el('wnote');
    m.className = cls;
    m.textContent = text;
    clearTimeout(msgTimer);
    if (text) msgTimer = window.setTimeout(() => (m.textContent = ''), 4000);
  };
  const copy = (text: string, what: string) => {
    const out = el('out');
    out.hidden = false;
    out.textContent = text;
    void navigator.clipboard?.writeText(text).then(
      () => note(`copied ${what}`, 'ok'),
      () => note('clipboard unavailable', 'err'),
    );
    console.log(`[inspector] ${what}:`, text);
  };

  // ---------------- worlds on screen ----------------
  let worlds: WorldRef[] = [];
  let worldKey = '';
  let current: WorldRef | null = null;
  const worldSel = el<HTMLSelectElement>('world');
  const onScreen = (): number[] => {
    const ids = st.transition ? [st.transition.from, st.transition.to] : [st.scene.id];
    return ids.map((id) => st.scenes.findIndex((s) => s.id === id)).filter((i) => i >= 0);
  };
  const syncWorlds = () => {
    const list: WorldRef[] = [];
    for (const i of onScreen()) {
      const id = st.scenes[i]!.id;
      deck.debug.worlds(i).forEach((w, k, all) => list.push({ key: `${id}:${k}`, scene: id, world: w, label: all.length > 1 ? `${id} · world ${k + 1}` : id }));
    }
    const key = list.map((w) => w.key).join('|');
    worlds = list;
    if (key !== worldKey) {
      worldKey = key;
      worldSel.innerHTML = list.length ? list.map((w) => `<option value="${esc(w.key)}">${esc(w.label)}</option>`).join('') : '<option value="">no 3D world on screen</option>';
    }
    const keep = current && list.find((w) => w.world === current!.world);
    const pick = keep ?? list.find((w) => w.key === worldSel.value) ?? list.find((w) => w.scene === st.scene.id) ?? list[0] ?? null;
    if (pick !== current) select(pick);
    if (pick) worldSel.value = pick.key;
  };
  const select = (w: WorldRef | null) => {
    if (current && current.world !== w?.world) {
      if (fly.on) stopFly();
      selected = null;
      openNodes.clear();
      treeSig = '';
    }
    current = w;
  };
  worldSel.addEventListener('change', () => select(worlds.find((w) => w.key === worldSel.value) ?? null));

  // ---------------- scene tab ----------------
  let selected: Object3D | null = null;
  const openNodes = new Set<number>();
  let treeSig = '';
  let expandAll = false;
  const setOf = (w: World, o: Object3D): InstanceSet | undefined => w.sets.find((s) => s.root === o);
  const nodeName = (w: World, o: Object3D): string => {
    const set = setOf(w, o);
    if (set) return `InstanceSet ${set.name}`;
    return o.name ? `${o.name} <span class="dim">${o.type}</span>` : o.type;
  };
  const MAX_CHILDREN = 200;
  const treeHtml = (w: World, o: Object3D, depth: number, out: string[]) => {
    const kids = setOf(w, o) ? [] : o.children; // a set's level meshes are its own business
    const open = expandAll || openNodes.has(o.id) || depth === 0;
    const tw = kids.length ? (open ? '▾' : '▸') : '';
    out.push(
      `<div class="node${selected === o ? ' sel' : ''}" data-id="${o.id}" style="padding-left:${depth * 12}px">` +
        `<span class="tw" data-tw="${o.id}">${tw}</span><input type="checkbox" data-vis="${o.id}"${o.visible ? ' checked' : ''}>` +
        `${nodeName(w, o)}${kids.length ? ` <span class="dim">(${kids.length})</span>` : ''}</div>`,
    );
    if (!open) return;
    for (let i = 0; i < Math.min(kids.length, MAX_CHILDREN); i++) treeHtml(w, kids[i]!, depth + 1, out);
    if (kids.length > MAX_CHILDREN) out.push(`<div class="dim" style="padding-left:${(depth + 1) * 12}px">… ${kids.length - MAX_CHILDREN} more</div>`);
  };
  const byId = (w: World, id: number): Object3D | undefined => w.scene.getObjectById(id) ?? w.layers.map((l) => l.scene.getObjectById(id)).find(Boolean);
  const tree = el('tree');
  tree.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const w = current?.world;
    if (!w) return;
    const vis = t.dataset.vis;
    if (vis !== undefined) {
      const o = byId(w, Number(vis));
      if (o) o.visible = (t as HTMLInputElement).checked;
      treeSig = '';
      return;
    }
    const tw = t.dataset.tw;
    if (tw !== undefined && t.textContent) {
      const id = Number(tw);
      if (openNodes.has(id)) openNodes.delete(id);
      else openNodes.add(id);
      expandAll = false;
      treeSig = '';
      return;
    }
    const n = t.closest<HTMLElement>('.node');
    if (n) {
      selected = byId(w, Number(n.dataset.id)) ?? null;
      treeSig = '';
    }
  });
  el('expand').addEventListener('click', () => {
    expandAll = !expandAll;
    if (!expandAll) openNodes.clear();
    el('expand').classList.toggle('on', expandAll);
    treeSig = '';
  });
  const setsBox = el('sets');
  setsBox.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    const set = current?.world.sets[Number(t.dataset.set)];
    if (!set) return;
    if (t.dataset.f === 'detail') set.detail = Math.max(0.01, Number(t.value) || 1);
    if (t.dataset.f === 'visible') set.visible = t.checked;
    if (t.dataset.f === 'shadow') set.castShadow = t.checked;
  });
  let setsSig: string | null = null;

  const refreshScene = () => {
    const w = current?.world;
    if (!w) {
      el('sum').textContent = '';
      setsBox.innerHTML = '';
      tree.innerHTML = '<span class="dim">the scene has no 3D world</span>';
      el('obj').innerHTML = '';
      treeSig = '';
      setsSig = null;
      return;
    }
    // summary: objects, meshes, triangles, lights
    let objects = 0;
    let meshes = 0;
    let tris = 0;
    const scenes = [w.scene, ...w.layers.map((l) => l.scene)];
    for (const sc of scenes)
      sc.traverse((o) => {
        objects++;
        if ((o as Mesh).isMesh && !(o as Points).isPoints) {
          meshes++;
          if (o.visible) tris += trianglesOf((o as Mesh).geometry);
        }
      });
    const L = w.lights;
    const o = w.origin;
    el('sum').innerHTML =
      `${objects} objects · ${meshes} meshes · ${(tris / 1e3).toFixed(1)}k tris (one copy each)${w.layers.length ? ` · ${w.layers.length} layers` : ''}<br>` +
      `lights: ${L.directional.length} sun, ${L.points.length} point · env ${num(L.env.intensity)} · fog ${num(L.fog.density)}` +
      `${o.lengthSq() ? ` · origin ${vec(o)}` : ''}`;
    // instance sets
    const sig = w.sets.map((s) => s.name + s.capacity).join('|');
    if (sig !== setsSig) {
      setsSig = sig;
      setsBox.innerHTML = w.sets.length
        ? `<table><thead class="dim"><tr><td>set</td><td>count</td><td>chunks</td><td>per level</td><td>detail</td><td>vis</td><td>shad</td></tr></thead><tbody>` +
          w.sets
            .map(
              (s, i) =>
                `<tr><td>${esc(s.name)}</td><td data-c="${i}"></td><td data-ch="${i}"></td><td class="w" data-lv="${i}"></td>` +
                `<td><input type="number" data-set="${i}" data-f="detail" step="0.1" min="0.05" value="${s.detail}"></td>` +
                `<td><input type="checkbox" data-set="${i}" data-f="visible"${s.visible ? ' checked' : ''}></td>` +
                `<td><input type="checkbox" data-set="${i}" data-f="shadow"${s.castShadow ? ' checked' : ''}></td></tr>`,
            )
            .join('') +
          '</tbody></table>'
        : '<span class="dim">none</span>';
    }
    w.sets.forEach((s, i) => {
      const c = setsBox.querySelector(`[data-c="${i}"]`);
      if (!c) return;
      c.textContent = `${s.count}/${s.capacity}`;
      setsBox.querySelector(`[data-ch="${i}"]`)!.textContent = `${s.stats.visibleChunks}/${s.stats.chunks}`;
      setsBox.querySelector(`[data-lv="${i}"]`)!.textContent =
        s.stats.drawn.map((n, k) => `L${k} ${n}`).join(' · ') + (s.stats.deciding ? ` · deciding ${s.stats.deciding}` : '');
    });
    // tree: rebuilt when its shape, visibility or selection changes
    const parts: string[] = [];
    for (const sc of scenes) treeHtml(w, sc, 0, parts);
    const html = parts.join('');
    if (html !== treeSig) {
      treeSig = html;
      tree.innerHTML = html;
    }
    // selected object
    const sel = selected;
    if (!sel || !byId(w, sel.id)) {
      el('obj').innerHTML = '';
      return;
    }
    const lines = [`<h4>${nodeName(w, sel)}</h4>`, `<pre>pos ${vec(sel.position)}\nrot ${vec(sel.rotation)} ${sel.rotation.order}\nscale ${vec(sel.scale)}`];
    sel.getWorldPosition(ax);
    lines.push(`\nworld ${vec(ax)}`);
    if ((sel as Mesh).isMesh) {
      const m = sel as Mesh;
      const mat = Array.isArray(m.material) ? m.material.map((x) => x.type).join(', ') : m.material.type;
      const inst = (m.geometry as { instanceCount?: number }).instanceCount;
      lines.push(`\n${trianglesOf(m.geometry)} tris · ${mat}${inst !== undefined && Number.isFinite(inst) ? ` · ${inst} instances` : ''}`);
    }
    const set = setOf(w, sel);
    if (set) lines.push(`\n${set.count} instances · ${set.groups.length} groups · version ${set.version}`);
    lines.push('</pre><div class="row"><button data-k="ctrack">copy track key</button><span class="dim">beat from the camera tab</span></div>');
    const objBox = el('obj');
    const html2 = lines.join('');
    if (objBox.dataset.html !== html2) {
      objBox.dataset.html = html2;
      objBox.innerHTML = html2;
    }
  };
  el('obj').addEventListener('click', (e) => {
    if ((e.target as HTMLElement).dataset.k !== 'ctrack' || !selected) return;
    copy(trackCode(selected, beatKey().beat), 'track key');
  });

  // ---------------- camera tab ----------------
  const beatIn = el<HTMLInputElement>('beat');
  const fromIn = el<HTMLInputElement>('from');
  const toIn = el<HTMLInputElement>('to');
  let beatTouched = false;
  beatIn.addEventListener('input', () => (beatTouched = true));
  const optNum = (i: HTMLInputElement) => (i.value.trim() === '' ? null : Number(i.value));
  const beatKey = () => ({ beat: Math.max(0, Math.floor(Number(beatIn.value) || 0)), from: optNum(fromIn), to: optNum(toIn) });
  const livePose: CameraPose = { pos: new Vector3(), look: new Vector3(), fov: 35, roll: 0 };
  const fovIn = el<HTMLInputElement>('fov');
  const distIn = el<HTMLInputElement>('dist');

  const fly = {
    on: false,
    pos: new Vector3(),
    yaw: 0,
    pitch: 0,
    roll: 0,
    fov: 35,
    dist: 10,
    speed: 1,
    quat: new Quaternion(),
    keys: new Set<string>(),
    drag: null as { id: number; x: number; y: number } | null,
    last: 0,
    pose: { pos: new Vector3(), quat: new Quaternion(), fov: 35 },
  };
  const camDist = (w: World) => w.lookDist ?? 10;
  const flyFromCamera = (w: World) => {
    const cam: PerspectiveCamera = w.camera;
    fly.pos.copy(cam.position);
    eul.setFromQuaternion(cam.quaternion, 'YXZ');
    fly.pitch = eul.x;
    fly.yaw = eul.y;
    fly.roll = eul.z;
    fly.fov = cam.fov;
    fly.dist = camDist(w);
    fly.speed = Math.max(0.05, fly.dist * 0.5);
    fovIn.value = String(fly.fov);
    distIn.value = String(Math.log10(Math.max(0.01, fly.dist)));
  };
  const applyFly = () => {
    eul.set(fly.pitch, fly.yaw, fly.roll, 'YXZ');
    fly.quat.setFromEuler(eul);
    fly.pose.pos.copy(fly.pos);
    fly.pose.quat.copy(fly.quat);
    fly.pose.fov = fly.fov;
  };
  const startFly = () => {
    const w = current?.world;
    if (!w) return note('no 3D world to fly in', 'err');
    flyFromCamera(w);
    applyFly();
    fly.on = true;
    fly.last = performance.now();
    devSteer(w, fly.pose);
    el('fly').classList.add('on');
  };
  function stopFly() {
    if (current) devSteer(current.world, null);
    fly.on = false;
    fly.keys.clear();
    fly.drag = null;
    el('fly').classList.remove('on');
    flyBadge.hidden = true;
  }
  el('fly').addEventListener('click', () => (fly.on ? stopFly() : startFly()));
  el('flyreset').addEventListener('click', () => {
    if (!current) return;
    flyFromCamera(current.world);
    applyFly();
  });
  fovIn.addEventListener('input', () => {
    fly.fov = Number(fovIn.value);
    applyFly();
  });
  distIn.addEventListener('input', () => (fly.dist = 10 ** Number(distIn.value)));

  const FLY_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyZ', 'KeyX', 'ShiftLeft', 'ShiftRight']);
  const isField = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName));
  // Capture phase on window: runs before the deck's own keys (A = auto, F = fullscreen...).
  const onKeyDown = (e: KeyboardEvent) => {
    if (isField(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyI' && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      toggle();
      return;
    }
    if (root.hidden) return;
    if (e.code === 'KeyC' && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (fly.on) stopFly();
      else startFly();
      return;
    }
    if (fly.on && FLY_KEYS.has(e.code)) {
      e.preventDefault();
      e.stopPropagation();
      fly.keys.add(e.code);
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (fly.keys.delete(e.code)) e.stopPropagation();
  };
  const onBlur = () => fly.keys.clear();
  // Pointer on the canvas while flying looks around instead of reaching the deck (no tap / swipe navigation).
  const onPointerDown = (e: PointerEvent) => {
    if (!fly.on || e.target !== canvas) return;
    e.stopPropagation();
    e.preventDefault();
    fly.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = fly.drag;
    if (!fly.on || !d || d.id !== e.pointerId) return;
    e.stopPropagation();
    const k = (fly.fov / 60) * 0.004;
    fly.yaw -= (e.clientX - d.x) * k;
    fly.pitch = Math.max(-1.55, Math.min(1.55, fly.pitch - (e.clientY - d.y) * k));
    d.x = e.clientX;
    d.y = e.clientY;
    applyFly();
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!fly.on || e.target !== canvas) return;
    e.stopPropagation();
    if (fly.drag?.id === e.pointerId) fly.drag = null;
  };
  const onContext = (e: MouseEvent) => {
    if (fly.on && e.target === canvas) {
      e.stopPropagation();
      e.preventDefault();
    }
  };
  const onWheel = (e: WheelEvent) => {
    if (!fly.on || e.target !== canvas) return;
    e.preventDefault();
    fly.speed = Math.max(1e-3, fly.speed * (e.deltaY < 0 ? 1.25 : 0.8));
  };
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('blur', onBlur);
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('pointermove', onPointerMove, true);
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('contextmenu', onContext, true);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  const fwd = new Vector3();
  const right = new Vector3();
  const stepFly = (now: number) => {
    const dt = Math.min(0.1, (now - fly.last) / 1000);
    fly.last = now;
    if (!fly.keys.size) return;
    const k = fly.keys;
    const sp = fly.speed * (k.has('ShiftLeft') || k.has('ShiftRight') ? 4 : 1) * dt;
    fwd.set(0, 0, -1).applyQuaternion(fly.quat);
    right.set(1, 0, 0).applyQuaternion(fly.quat);
    if (k.has('KeyW')) fly.pos.addScaledVector(fwd, sp);
    if (k.has('KeyS')) fly.pos.addScaledVector(fwd, -sp);
    if (k.has('KeyD')) fly.pos.addScaledVector(right, sp);
    if (k.has('KeyA')) fly.pos.addScaledVector(right, -sp);
    if (k.has('KeyE')) fly.pos.y += sp;
    if (k.has('KeyQ')) fly.pos.y -= sp;
    if (k.has('KeyZ')) fly.roll += dt * 0.6;
    if (k.has('KeyX')) fly.roll -= dt * 0.6;
    applyFly();
  };

  const posePicked = (): CameraPose | null => {
    const w = current?.world;
    if (!w) return null;
    if (fly.on) return poseOf(fly.pos, fly.quat, fly.fov, fly.dist, livePose);
    return poseOf(w.camera.position, w.camera.quaternion, w.camera.fov, camDist(w), livePose);
  };
  el('cshot').addEventListener('click', () => {
    const p = posePicked();
    if (p) copy(poseCode(p, beatKey()), 'shot');
  });
  el('crig').addEventListener('click', () => {
    const p = posePicked();
    if (p) copy(poseCode(p, beatKey()), 'rig key');
  });
  el('cbase').addEventListener('click', () => {
    const p = posePicked();
    if (p) copy(poseCode(p, null), 'base pose');
  });

  const refreshCamera = () => {
    if (!beatTouched && document.activeElement !== beatIn) beatIn.value = String(st.scene.beat);
    const w = current?.world;
    if (!w) {
      el('cam').textContent = 'no 3D world on screen';
      return;
    }
    const c = w.camera;
    const p = posePicked()!;
    el('cam').textContent =
      `${fly.on ? 'free camera' : 'scene camera'}\npos  ${vec(p.pos)}\nlook ${vec(p.look)}  (${num(fly.on ? fly.dist : camDist(w))} ahead)\n` +
      `fov ${num(p.fov)} · roll ${num(p.roll)} · near ${num(c.near)} · far ${num(c.far)}${w.focus ? ` · focus [${w.focus.join(', ')}]` : ''}`;
    if (!fly.on && document.activeElement !== fovIn) fovIn.value = String(c.fov);
    el('fovv').textContent = num(fly.on ? fly.fov : c.fov);
    el('distv').textContent = num(fly.on ? fly.dist : camDist(w));
    el('flyinfo').textContent = fly.on ? `speed ${num(fly.speed)}/s` : '';
  };

  // ---------------- targets tab ----------------
  let peekId: number | null = null;
  const tlist = el('tlist');
  const pmode = el<HTMLSelectElement>('pmode');
  const pexp = el<HTMLInputElement>('pexp');
  const psize = el<HTMLSelectElement>('psize');
  tlist.addEventListener('click', (e) => {
    const tr = (e.target as HTMLElement).closest<HTMLElement>('tr');
    if (!tr) return;
    const id = Number(tr.dataset.id);
    peekId = peekId === id ? null : id;
    listSig = '';
  });
  el('poff').addEventListener('click', () => {
    peekId = null;
    listSig = '';
  });
  let listSig = '';
  let targetsCache: TargetInfo[] = [];
  const modeFor = (t: TargetInfo): PeekOptions['mode'] => {
    const m = pmode.value as PeekOptions['mode'] | 'auto';
    if (m === 'depth' && (!t.depthTexture || t.compare)) return 'rgb';
    if (m !== 'auto') return m;
    return t.type === 'u8' ? 'rgb' : 'linear';
  };
  const refreshTargets = () => {
    const list = deck.gfx.targetList().sort((a, b) => a.owner.localeCompare(b.owner) || a.label.localeCompare(b.label) || a.id - b.id);
    targetsCache = list;
    let own = 0;
    let pooled = 0;
    let leased = 0;
    for (const t of list) {
      if (t.kind === 'own') own += t.bytes;
      else pooled += t.bytes;
      if (t.kind === 'leased') leased++;
    }
    el('tsum').textContent = `${list.length} targets · own ${mb(own)} MB · pool ${mb(pooled)} MB (${leased} leased in the last frame) · click a row to see it`;
    const rows = list.map((t) => {
      const fmt = `${t.type}${t.samples ? `×${t.samples}` : ''}${t.depthTexture ? (t.compare ? ' +zc' : ' +zt') : t.depth ? ' +z' : ''}${t.mips ? ' mip' : ''}`;
      const state = t.parked ? '<span class="dim">parked</span>' : t.kind === 'leased' ? '<span class="ok">leased</span>' : t.kind === 'idle' ? '<span class="dim">idle</span>' : '';
      return (
        `<tr data-id="${t.id}"${t.id === peekId ? ' class="sel"' : ''}><td class="dim">${t.id}</td>` +
        `<td class="w">${esc(t.label || '—')} <span class="dim">· ${esc(t.owner)}</span></td>` +
        `<td>${t.width}×${t.height}${t.scale !== null && t.scale !== 1 ? ` <span class="dim">×${num(t.scale)}</span>` : ''}</td><td>${fmt}</td><td>${mb(t.bytes)}</td><td>${state}</td></tr>`
      );
    });
    const html = rows.join('');
    if (html !== listSig) {
      listSig = html;
      tlist.innerHTML = html;
    }
  };
  const updatePeek = () => {
    const t = peekId === null || root.hidden ? undefined : targetsCache.find((x) => x.id === peekId);
    if (!t) {
      deck.gfx.peek(null);
      peekBox.hidden = true;
      return;
    }
    const mode = modeFor(t);
    const e = Number(pexp.value);
    const exposure = mode === 'depth' ? 2 ** (e + 4) : 2 ** e;
    el('pexpv').textContent = mode === 'depth' ? `d^${num(exposure)}` : `×${num(exposure)}`;
    const r = canvas.getBoundingClientRect();
    const fw = Number(psize.value);
    let fh = (fw * (t.height / t.width) * r.width) / r.height;
    let w = fw;
    if (fh > 1) {
      w = fw / fh;
      fh = 1;
    }
    const x = 0.01;
    const y = 1 - fh - 0.01 > 0 ? 1 - fh - 0.01 : 0;
    const rect = [x, y, w, fh] as const;
    deck.gfx.peek({ id: t.id, mode, exposure, rect });
    peekBox.hidden = false;
    Object.assign(peekBox.style, {
      left: `${r.left + x * r.width}px`,
      top: `${r.top + y * r.height}px`,
      width: `${w * r.width}px`,
      height: `${fh * r.height}px`,
    });
    const why = pmode.value === 'depth' && mode !== 'depth' ? (t.compare ? ' (depth: compare sampler, not readable)' : ' (no depth texture)') : '';
    peekBox.firstElementChild!.textContent = `#${t.id} ${t.label || '—'} · ${t.owner} · ${t.width}×${t.height} ${t.type} · ${mode}${why}${t.kind === 'idle' ? ' · earlier frame' : ''}${t.parked ? ' · parked' : ''}`;
  };

  // ---------------- perf tab ----------------
  const feed = profileFeed(deck);
  let unfeed: (() => void) | null = null;
  const sizeCanvas = (c: HTMLCanvasElement) => {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(c.clientWidth * dpr);
    const h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, c.clientWidth, c.clientHeight);
    return { g, w: c.clientWidth, h: c.clientHeight };
  };
  const HIST = 120;
  /** x of window i of n (newest at the right edge). */
  const xAt = (i: number, n: number, w: number) => w - (n - 1 - i) * (w / (HIST - 1));
  const axis = (g: CanvasRenderingContext2D, w: number, h: number, max: number, unit: string, marks: number[]) => {
    g.font = '10px ui-monospace,Consolas,monospace';
    g.fillStyle = '#8a91a6';
    g.fillText(`${num(max)} ${unit}`, 4, 11);
    g.strokeStyle = 'rgba(138,145,166,.35)';
    g.setLineDash([2, 3]);
    for (const m of marks) {
      if (m > max) continue;
      const y = h - (m / max) * (h - 4);
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }
    g.setLineDash([]);
  };
  const line = (g: CanvasRenderingContext2D, vals: (number | null)[], max: number, w: number, h: number, color: string, dash = false) => {
    g.strokeStyle = color;
    g.lineWidth = 1.5;
    g.setLineDash(dash ? [3, 3] : []);
    g.beginPath();
    let pen = false;
    vals.forEach((v, i) => {
      if (v === null) return void (pen = false);
      const x = xAt(i, vals.length, w);
      const y = h - (v / max) * (h - 4);
      if (pen) g.lineTo(x, y);
      else g.moveTo(x, y);
      pen = true;
    });
    g.stroke();
    g.setLineDash([]);
  };
  const niceMax = (v: number) => {
    const p = 10 ** Math.floor(Math.log10(Math.max(v, 1e-3)));
    for (const m of [1, 2, 2.5, 5, 10]) if (v <= m * p) return m * p;
    return 10 * p;
  };
  const drawPerf = () => {
    const hist = feed.history.slice(-HIST);
    if (!hist.length) return;
    const last = hist[hist.length - 1]!;
    // frame time
    {
      const { g, w, h } = sizeCanvas(el<HTMLCanvasElement>('gframe'));
      const gpu = hist.map((x) => x.frames.gpu?.median ?? null);
      const gpu95 = hist.map((x) => x.frames.gpu?.p95 ?? null);
      const cpu = hist.map((x) => x.frames.cpu.median);
      const cpu95 = hist.map((x) => x.frames.cpu.p95);
      const max = niceMax(Math.max(20, ...gpu95.map((v) => v ?? 0), ...cpu95));
      axis(g, w, h, max, 'ms', [16.7, 33.3]);
      line(g, gpu95, max, w, h, COLORS[0]!, true);
      line(g, cpu95, max, w, h, COLORS[1]!, true);
      line(g, gpu, max, w, h, COLORS[0]!);
      line(g, cpu, max, w, h, COLORS[1]!);
    }
    // GPU per section, stacked by self time: the heaviest 7 over the shown windows, the rest as "other"
    {
      const sum = new Map<string, number>();
      for (const x of hist) for (const s of x.frames.sections) sum.set(s.path, (sum.get(s.path) ?? 0) + (s.selfMs ?? 0));
      const top = [...sum.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7).map((e) => e[0]);
      const stacks = hist.map((x) => {
        const row = top.map((p) => x.frames.sections.find((s) => s.path === p)?.selfMs ?? 0);
        const all = x.frames.sections.reduce((a, s) => a + (s.selfMs ?? 0), 0);
        row.push(Math.max(0, all - row.reduce((a, b) => a + b, 0)));
        return row;
      });
      const { g, w, h } = sizeCanvas(el<HTMLCanvasElement>('gsec'));
      const max = niceMax(Math.max(1, ...stacks.map((r) => r.reduce((a, b) => a + b, 0))));
      axis(g, w, h, max, 'ms gpu', [16.7]);
      const bw = Math.max(1, w / (HIST - 1));
      stacks.forEach((row, i) => {
        let y = h;
        const x = xAt(i, stacks.length, w) - bw;
        row.forEach((v, k) => {
          const hh = (v / max) * (h - 4);
          g.fillStyle = COLORS[k] ?? '#555';
          g.fillRect(x, y - hh, bw, hh);
          y -= hh;
        });
      });
      const cur = stacks[stacks.length - 1]!;
      el('lsec').innerHTML = [...top, 'other']
        .map((p, k) => `<span title="${esc(p)}"><i style="background:${COLORS[k]}"></i>${esc(p.split(' > ').slice(-2).join(' › '))} ${cur[k]!.toFixed(2)}</span>`)
        .join('');
    }
    // memory
    {
      const { g, w, h } = sizeCanvas(el<HTMLCanvasElement>('gmem'));
      const glm = hist.map((x) => (x.memory.gl ? x.memory.gl.total / 2 ** 20 : null));
      const tex = hist.map((x) => (x.memory.gl ? x.memory.gl.textures / 2 ** 20 : null));
      const tgt = hist.map((x) => x.memory.targets.bytes / 2 ** 20);
      const budget = st.memory.budget;
      const max = niceMax(Math.max(64, budget, ...glm.map((v) => v ?? 0), ...tgt));
      axis(g, w, h, max, 'MB', budget ? [budget] : []);
      line(g, glm, max, w, h, COLORS[0]!);
      line(g, tex, max, w, h, COLORS[2]!);
      line(g, tgt, max, w, h, COLORS[1]!);
      const m = last.memory;
      el('lmem').innerHTML =
        `<span><i style="background:${COLORS[0]}"></i>gl ${m.gl ? mb(m.gl.total) : '–'}</span>` +
        `<span><i style="background:${COLORS[2]}"></i>textures ${m.gl ? mb(m.gl.textures) : '–'}</span>` +
        `<span><i style="background:${COLORS[1]}"></i>targets (est.) ${mb(m.targets.bytes)}</span>` +
        `<span class="dim">${budget ? `budget ${budget} MB (dashed)` : 'no budget'}${st.memory.tight ? ' · tight' : ''}</span>`;
    }
    const f = last.frames;
    el('pnote').textContent = `${f.frames} frames/s · ${f.calls} calls · ${(f.triangles / 1e3).toFixed(0)}k tris · ${(f.points / 1e3).toFixed(0)}k pts · gpu from ${f.gpuSource ?? 'n/a'}`;
  };
  const syncFeed = () => {
    const want = !root.hidden && tab === 'perf';
    if (want && !unfeed) unfeed = feed.subscribe(drawPerf);
    else if (!want && unfeed) {
      unfeed();
      unfeed = null;
    }
  };

  // ---------------- tabs, toggle, refresh ----------------
  const showTab = (t: Tab) => {
    tab = t;
    root.querySelectorAll<HTMLElement>('[data-p]').forEach((s) => (s.hidden = s.dataset.p !== t));
    root.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    worldSel.parentElement!.hidden = t === 'targets' || t === 'perf';
    syncFeed();
    if (t === 'perf') drawPerf();
  };
  root.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab as Tab)));
  function toggle() {
    root.hidden = !root.hidden;
    if (root.hidden && fly.on) stopFly();
    syncFeed();
    updatePeek();
  }
  el('close').addEventListener('click', toggle);
  // Give the keyboard back to the deck after a button or a list (Space must not press the button again).
  root.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('button,tr,.node') && !isField(t)) (document.activeElement as HTMLElement | null)?.blur?.();
  });
  root.addEventListener('change', (e) => {
    if ((e.target as HTMLElement).tagName === 'SELECT' || (e.target as HTMLInputElement).type === 'range' || (e.target as HTMLInputElement).type === 'checkbox')
      (e.target as HTMLElement).blur();
  });
  showTab(tab);

  let raf = 0;
  let lastUi = 0;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (fly.on) {
      stepFly(now);
      flyBadge.hidden = false;
      flyBadge.textContent = `free camera · ${current?.label ?? ''} · C or I to stop`;
    }
    if (root.hidden || now - lastUi < 100) return;
    lastUi = now;
    st = deck.debug.state();
    syncWorlds();
    if (fly.on && !current) stopFly();
    if (tab === 'scene') refreshScene();
    else if (tab === 'camera') refreshCamera();
    if (tab === 'targets' || peekId !== null) refreshTargets();
    updatePeek();
  };
  raf = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(raf);
    if (fly.on) stopFly();
    unfeed?.();
    deck.gfx.peek(null);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('contextmenu', onContext, true);
    canvas.removeEventListener('wheel', onWheel);
    root.remove();
    peekBox.remove();
    flyBadge.remove();
    style.remove();
  };
}
