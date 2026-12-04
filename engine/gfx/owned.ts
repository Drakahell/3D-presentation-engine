// Worlds by the owner of the gfx that made them (a scene host), so the scene
// host can hand a transition its camera without importing the world module.
import type { World } from './world';

const owned = new WeakMap<object, World[]>();

/** Worlds created through a gfx scoped to `owner`, in creation order (disposed ones removed). */
export function worldsOf(owner: object): readonly World[] {
  return owned.get(owner) ?? [];
}

export function addOwned(owner: object, w: World): void {
  const list = owned.get(owner) ?? [];
  list.push(w);
  owned.set(owner, list);
}

export function removeOwned(owner: object, w: World): void {
  const list = owned.get(owner);
  const i = list ? list.indexOf(w) : -1;
  if (i >= 0) list!.splice(i, 1);
}
