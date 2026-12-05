// A Voyager-class probe in an engine world, procedural, to scale (metres):
// the 3.7 m high-gain dish (gores and seams in front; ribs, a hub and the feed
// cone behind), the ten-sided bus in gold and amber foil with black louvres and
// the Golden Record, three radioisotope generators on their boom, the science
// platform with its cameras, the 13 m magnetometer boom and two whip antennas.
// Every boom starts on the bus (rod(): a cylinder from a point to a point).
// Engine materials (world.mat.pbr), so the stage's lights, environment and
// shadows apply. Origin at the bus; the dish opens towards +z.
import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, LatheGeometry, Mesh, Quaternion, Vector2, Vector3, type BufferGeometry, type Material } from 'three';
import type { World } from '@engine';
import dishGlsl from './probe-dish.glsl';
import foilGlsl from './probe-foil.glsl';

export interface Probe {
  group: Group;
  dispose(): void;
}

const Y = new Vector3(0, 1, 0);

export function buildProbe(world: World): Probe {
  const geos: BufferGeometry[] = [];
  const mats: Material[] = [];
  const g = <T extends BufferGeometry>(x: T): T => (geos.push(x), x);
  const m = <T extends Material>(x: T): T => (mats.push(x), x);

  // colours after the photographs: a cream-white dish, gold and amber blankets, black louvres and platform blanket
  const dishMat = m(world.mat.custom(dishGlsl, { color: [0.9, 0.86, 0.76], roughness: 0.5, metalness: 0, side: 'double' }));
  const backMat = m(world.mat.pbr({ color: [0.78, 0.76, 0.72], roughness: 0.65, metalness: 0.1, side: 'double' }));
  const gold = m(world.mat.custom(foilGlsl, { color: [1, 0.7, 0.28], roughness: 0.28, metalness: 1 }));
  const amber = m(world.mat.custom(foilGlsl, { color: [0.75, 0.38, 0.12], roughness: 0.35, metalness: 1 }));
  const dark = m(world.mat.pbr({ color: [0.035, 0.035, 0.04], roughness: 0.4, metalness: 0.5 }));
  const blanket = m(world.mat.custom(foilGlsl, { color: [0.05, 0.05, 0.06], roughness: 0.55, metalness: 0.2 }));
  const steel = m(world.mat.pbr({ color: [0.7, 0.7, 0.72], roughness: 0.3, metalness: 1 }));
  const white = m(world.mat.pbr({ color: [0.85, 0.83, 0.78], roughness: 0.6 }));
  const rtgMat = m(world.mat.pbr({ color: [0.2, 0.17, 0.14], roughness: 0.45, metalness: 0.8 }));
  const record = m(world.mat.pbr({ color: [1, 0.76, 0.36], roughness: 0.18, metalness: 1 }));

  const group = new Group();
  const add = (geo: BufferGeometry, mat: Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const mesh = new Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const q = new Quaternion();
  const d = new Vector3();
  /** A cylinder of radius r from a to b. */
  const rod = (a: [number, number, number], b: [number, number, number], r: number, mat: Material, sides = 8) => {
    const A = new Vector3(...a);
    d.set(...b).sub(A);
    const len = d.length();
    const mesh = add(g(new CylinderGeometry(r, r, len, sides)), mat);
    mesh.position.copy(A).addScaledVector(d, 0.5);
    mesh.quaternion.copy(q.setFromUnitVectors(Y, d.normalize()));
    return mesh;
  };

  // ---- high-gain antenna: a paraboloid (f = 1.2 m), a rim, the sub-reflector on its tripod
  const R = 1.83;
  const Z0 = 0.55;
  const depth = (r: number) => (r * r) / 4.8;
  const prof: Vector2[] = [];
  for (let i = 0; i <= 48; i++) {
    const r = (i / 48) * R;
    prof.push(new Vector2(r, depth(r)));
  }
  add(g(new LatheGeometry(prof, 96)), dishMat, 0, 0, Z0, Math.PI / 2);
  add(g(new LatheGeometry(prof.map((v) => new Vector2(v.x * 1.002, v.y - 0.025)), 96)), backMat, 0, 0, Z0, Math.PI / 2);
  add(g(new CylinderGeometry(R + 0.03, R + 0.03, 0.06, 96, 1, true)), steel, 0, 0, Z0 + depth(R), Math.PI / 2);
  // the sub-reflector: a shallow convex mirror facing the dish, its back in amber foil, on a short feed
  const sub: Vector2[] = [];
  for (let i = 0; i <= 12; i++) sub.push(new Vector2((i / 12) * 0.22, 0.05 * (1 - (i / 12) ** 2)));
  add(g(new LatheGeometry(sub, 40)), white, 0, 0, 1.76, -Math.PI / 2);
  add(g(new CylinderGeometry(0.225, 0.225, 0.05, 40)), m(world.mat.pbr({ color: [0.85, 0.5, 0.2], roughness: 0.32, metalness: 1 })), 0, 0, 1.785, Math.PI / 2);
  add(g(new CylinderGeometry(0.12, 0.08, 0.08, 24)), dark, 0, 0, 1.83, Math.PI / 2);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    const r = 0.62;
    rod([Math.cos(a) * r, Math.sin(a) * r, Z0 + depth(r) + 0.01], [0, 0, 1.7], 0.014, steel, 6);
  }
  // behind the dish: 16 radial ribs following the back, a ring truss, the hub and the feed cone into the bus
  const ribR = [0.45, 0.8, 1.15, 1.5, R - 0.05];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    // in short chords, so the rib follows the curve of the back
    for (let k = 0; k + 1 < ribR.length; k++) {
      const r0 = ribR[k]!, r1 = ribR[k + 1]!;
      rod([c * r0, s * r0, Z0 + depth(r0) - 0.06], [c * r1, s * r1, Z0 + depth(r1) - 0.06], 0.018, backMat, 5);
    }
  }
  const ringR = 1.2;
  add(g(new CylinderGeometry(ringR, ringR, 0.05, 64, 1, true)), backMat, 0, 0, Z0 + depth(ringR) - 0.08, Math.PI / 2);
  add(g(new ConeGeometry(0.5, 0.42, 32, 1, true)), white, 0, 0, 0.32, -Math.PI / 2);
  add(g(new CylinderGeometry(0.46, 0.46, 0.05, 32)), backMat, 0, 0, Z0 - 0.02, Math.PI / 2);

  // ---- the bus: a decagon in gold foil, amber bays, black louvres, the Golden Record on one face
  add(g(new CylinderGeometry(0.89, 0.89, 0.47, 10)), gold, 0, 0, 0.2, Math.PI / 2, Math.PI / 10);
  add(g(new CylinderGeometry(0.9, 0.9, 0.04, 10)), amber, 0, 0, 0.44, Math.PI / 2, Math.PI / 10);
  add(g(new CylinderGeometry(0.9, 0.9, 0.04, 10)), amber, 0, 0, -0.04, Math.PI / 2, Math.PI / 10);
  const louvre = g(new BoxGeometry(0.02, 0.34, 0.3));
  for (let i = 0; i < 10; i += 2) {
    const a = ((i + 0.5) / 10) * Math.PI * 2;
    if (i === 4) continue; // the record's face
    add(louvre, dark, Math.cos(a) * 0.86, Math.sin(a) * 0.86, 0.2, 0, 0, a);
    // slats
    for (let k = -2; k <= 2; k++) add(g(new BoxGeometry(0.03, 0.3, 0.012)), steel, Math.cos(a) * 0.875, Math.sin(a) * 0.875, 0.2 + k * 0.055, 0, 0, a);
  }
  {
    const a = (4.5 / 10) * Math.PI * 2;
    add(g(new CylinderGeometry(0.155, 0.155, 0.012, 48)), record, Math.cos(a) * 0.87, Math.sin(a) * 0.87, 0.2, 0, 0, a - Math.PI / 2);
    add(g(new CylinderGeometry(0.03, 0.03, 0.016, 16)), dark, Math.cos(a) * 0.872, Math.sin(a) * 0.872, 0.2, 0, 0, a - Math.PI / 2);
  }
  add(g(new CylinderGeometry(0.42, 0.5, 0.35, 24)), blanket, 0, 0, -0.2, Math.PI / 2); // propellant tank, black blanket
  add(g(new CylinderGeometry(0.12, 0.2, 0.18, 16)), steel, 0, 0, -0.45, Math.PI / 2); // thruster cluster

  // ---- RTG boom (down-left) with three finned generators
  const rtgA = 0.35;
  rod([-0.8, -0.28, 0.1], [-2.75, -0.99, 0.1], 0.03, steel);
  const rtg = g(new CylinderGeometry(0.2, 0.2, 0.55, 24));
  const fin = g(new BoxGeometry(0.62, 0.02, 0.5));
  for (let i = 0; i < 3; i++) {
    const x = -1.15 - i * 0.55, y = -0.42 - i * 0.2;
    add(rtg, rtgMat, x, y, 0.1, 0, 0, Math.PI / 2 - rtgA);
    for (let k = 0; k < 3; k++) add(fin, rtgMat, x, y, 0.1, (k / 3) * Math.PI, 0, -rtgA);
  }

  // ---- science boom (right) and the scan platform: black blanket, white cameras
  rod([0.8, -0.2, 0.15], [2.35, -0.66, 0.2], 0.035, steel);
  rod([0.82, 0.05, 0.1], [2.35, -0.55, 0.15], 0.012, steel, 5);
  add(g(new BoxGeometry(0.5, 0.36, 0.42)), blanket, 2.55, -0.7, 0.2);
  add(g(new BoxGeometry(0.34, 0.24, 0.3)), amber, 2.55, -0.95, 0.2);
  add(g(new CylinderGeometry(0.09, 0.09, 0.55, 20)), white, 2.6, -0.45, 0.45, Math.PI / 2);
  add(g(new CylinderGeometry(0.06, 0.06, 0.4, 20)), white, 2.42, -0.48, 0.42, Math.PI / 2);
  add(g(new CylinderGeometry(0.05, 0.05, 0.06, 20)), dark, 2.6, -0.45, 0.74, Math.PI / 2);

  // ---- magnetometer boom: 13 m of thin truss up and back from the bus, a sensor at its tip
  const top: [number, number, number] = [0.9, 13.2, -0.6];
  rod([0.3, 0.86, -0.05], top, 0.03, white, 6);
  rod([0.38, 0.84, -0.05], [0.98, 13.2, -0.6], 0.008, steel, 4);
  rod([0.22, 0.88, -0.05], [0.82, 13.2, -0.6], 0.008, steel, 4);
  add(g(new BoxGeometry(0.14, 0.14, 0.14)), white, ...top);
  // two whip antennas (plasma wave), 10 m, in a V from the bus's back
  rod([-0.55, 0.45, -0.3], [-5.2, 6.9, -6.3], 0.007, steel, 4);
  rod([-0.55, -0.45, -0.3], [-6.4, -3.6, -6.3], 0.007, steel, 4);
  add(g(new BoxGeometry(0.1, 0.12, 0.08)), dark, -0.58, 0, -0.3);

  return {
    group,
    dispose() {
      for (const x of geos) x.dispose();
      for (const x of mats) x.dispose();
      group.removeFromParent();
    },
  };
}
