// Shader hot reload (dev only). The GLSL plugin makes every shader module
// self-accepting: on an edit it hands the old and new source here. Every
// material three has compiled is known (recorded in onBeforeCompile), so each
// one whose shader contains the old source gets the new one and recompiles —
// the show keeps its position, state and targets. A compile error is logged by
// three; the material draws nothing until the next save fixes it.
import { Material, type ShaderMaterial } from 'three';

type Listener = (file: string) => void;

const live = new Set<WeakRef<ShaderMaterial>>();
const known = new WeakSet<Material>();
const listeners = new Set<Listener>();
let installed = false;

/** Called once, before the first material compiles. */
export function installShaderHotReload(): void {
  if (installed) return;
  installed = true;
  const original = Material.prototype.onBeforeCompile;
  Material.prototype.onBeforeCompile = function (this: Material, ...args: Parameters<Material['onBeforeCompile']>) {
    const m = this as ShaderMaterial;
    if (typeof m.fragmentShader === 'string' && !known.has(m)) {
      known.add(m);
      live.add(new WeakRef(m));
    }
    return original.apply(this, args);
  };
  (globalThis as { __glslHot?: (file: string, before: string, after: string) => void }).__glslHot = swap;
}

/** Notified after each reload (the dev HUD shows it). */
export function onShaderReload(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function swap(file: string, before: string, after: string): void {
  if (before === after) return;
  let n = 0;
  for (const ref of live) {
    const m = ref.deref();
    if (!m) {
      live.delete(ref);
      continue;
    }
    let hit = false;
    if (m.fragmentShader.includes(before)) {
      m.fragmentShader = m.fragmentShader.split(before).join(after);
      hit = true;
    }
    if (m.vertexShader.includes(before)) {
      m.vertexShader = m.vertexShader.split(before).join(after);
      hit = true;
    }
    if (hit) {
      m.needsUpdate = true;
      n++;
    }
  }
  console.debug(`[hot] ${file}: ${n} material${n === 1 ? '' : 's'} recompiled`);
  for (const fn of listeners) fn(file);
}
