// The James Webb Space Telescope, in metres, deployed: a five-layer sunshield
// (21 × 14 m) over the spacecraft bus and its solar array; above it, on a
// tower, the primary mirror (18 gold hexagons, 6.5 m across) with its
// backplane, and the secondary mirror on three struts 7 m in front. Built from
// primitives with the world's pbr materials; the proportions follow the real
// craft, the details are simplified.
import type { World } from '@engine';
import { BoxGeometry, BufferAttribute, BufferGeometry, CircleGeometry, CylinderGeometry, Group, Mesh, Object3D, PlaneGeometry, Quaternion, Vector3 } from 'three';
import membrane from './membrane.glsl';
import panel from './panel.glsl';

/** Flat-to-flat width of a segment (m) and the gap between segments. */
const FLAT = 1.32;
const GAP = 0.035;
/** Radius of curvature of the primary (m): each segment tilts to share the focus. */
const ROC = 15.9;

export interface Jwst {
  group: Group;
  /** The primary mirror's group: its local +z is the optical axis; origin at the vertex. */
  mirror: Group;
  segments: Mesh[];
  secondary: Mesh;
  shield: Group;
  /** World centre of the primary (for labels and focus), updated by `update`. */
  readonly mirrorCentre: Vector3;
  update(): void;
  dispose(): void;
}

/** Outline of the sunshield in the xz plane (long axis along z). */
const OUTLINE: readonly [number, number][] = [
  [-2.6, 10.6],
  [2.6, 10.6],
  [7.1, 3.2],
  [7.1, -3.2],
  [2.6, -10.6],
  [-2.6, -10.6],
  [-7.1, -3.2],
  [-7.1, 3.2],
];

/** One layer: a fan of rings from the centre to the outline, lifted by `lift(r)` (r 0..1 from the centre). */
function layerGeometry(lift: (r: number) => number, rings = 28, perEdge = 18): BufferGeometry {
  const rim: [number, number][] = [];
  for (let i = 0; i < OUTLINE.length; i++) {
    const a = OUTLINE[i]!;
    const b = OUTLINE[(i + 1) % OUTLINE.length]!;
    for (let k = 0; k < perEdge; k++) {
      const t = k / perEdge;
      rim.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  const n = rim.length;
  const pos: number[] = [0, lift(0), 0];
  const uv: number[] = [0, 0];
  for (let r = 1; r <= rings; r++) {
    const t = r / rings;
    for (const [x, z] of rim) {
      pos.push(x * t, lift(t), z * t);
      uv.push((x * t) / 4, (z * t) / 4);
    }
  }
  const idx: number[] = [];
  for (let k = 0; k < n; k++) idx.push(0, 1 + k, 1 + ((k + 1) % n));
  for (let r = 1; r < rings; r++) {
    const a = 1 + (r - 1) * n;
    const b = 1 + r * n;
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      idx.push(a + k, b + k, b + k1, a + k, b + k1, a + k1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Hex centres of the primary: rings 1 and 2 of a pointy-top hex grid (the centre holds the aft optics). */
function hexCentres(): [number, number][] {
  const s = (FLAT + GAP) / Math.sqrt(3);
  const out: [number, number][] = [];
  for (let q = -2; q <= 2; q++) {
    for (let r = -2; r <= 2; r++) {
      const d = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
      if (d === 0 || d > 2) continue;
      out.push([s * Math.sqrt(3) * (q + r / 2), s * 1.5 * r]);
    }
  }
  return out;
}

export function jwst(world: World): Jwst {
  const { mat } = world;
  const geos: BufferGeometry[] = [];
  const mats: { dispose(): void }[] = [];
  const keep = <T extends BufferGeometry>(g: T) => (geos.push(g), g);
  const own = <T extends { dispose(): void }>(m: T) => (mats.push(m), m);

  const gold = own(mat.pbr({ color: [1, 0.7, 0.27], metalness: 1, roughness: 0.16, name: 'jwst gold' }));
  const black = own(mat.pbr({ color: [0.028, 0.028, 0.032], roughness: 0.55, name: 'jwst composite' }));
  const strut = own(mat.pbr({ color: [0.05, 0.05, 0.055], roughness: 0.42, metalness: 0.3, name: 'jwst strut' }));
  const silver = own(mat.pbr({ color: [0.62, 0.62, 0.64], roughness: 0.3, metalness: 1, name: 'jwst silver' }));
  const bus = own(mat.pbr({ color: [0.11, 0.11, 0.12], roughness: 0.5, metalness: 0.4, name: 'jwst bus' }));
  const cells = own(mat.custom(panel, { roughness: 0.25, uniforms: { uCells: 10 }, side: 'double', name: 'jwst array' }));

  const group = new Group();
  const shadow = (o: Object3D) => o.traverse((c) => ((c as Mesh).isMesh ? (c.castShadow = true) : null));

  // ---- sunshield: five layers fanning out towards the edges (the V-grooves that radiate heat away)
  const shield = new Group();
  group.add(shield);
  const tints = ['#b7a4c9', '#c4c2cc', '#c4c2cc', '#c4c2cc', '#cdbfdc'];
  for (let i = 0; i < 5; i++) {
    const g = keep(layerGeometry((r) => 1.05 + i * (0.1 + 0.36 * r * r) + 0.05 * Math.sin(r * 9 + i)));
    const m = own(
      mat.custom(membrane, {
        roughness: 0.24,
        metalness: 0.78,
        side: 'double',
        uniforms: { uTint: lin3(tints[i]!), uCrinkle: i === 4 ? 1 : 0.7 },
        name: `jwst layer ${i}`,
      }),
    );
    shield.add(new Mesh(g, m));
  }
  // spreader booms along the long axis and the pallets at the ends
  for (const z of [-1, 1]) {
    const boom = new Mesh(keep(new CylinderGeometry(0.06, 0.06, 10.2, 8)), strut);
    boom.rotation.x = Math.PI / 2;
    boom.position.set(0, 1.25, z * 5.3);
    shield.add(boom);
  }
  // ---- spacecraft bus (sun side, under the shield), solar array, antenna
  const busBox = new Mesh(keep(new BoxGeometry(3, 1.1, 3)), bus);
  busBox.position.set(0, 0.35, -2.2);
  group.add(busBox);
  const array = new Mesh(keep(new PlaneGeometry(2.4, 5.8)), cells);
  array.rotation.x = -Math.PI / 2 + 0.35;
  array.position.set(0, -0.05, -6.6);
  group.add(array);
  const dish = new Mesh(keep(new CylinderGeometry(0.42, 0.05, 0.25, 32, 1, true)), silver);
  dish.position.set(1.3, -0.35, -1.2);
  dish.rotation.x = Math.PI;
  group.add(dish);
  // the deployable tower
  const tower = new Mesh(keep(new CylinderGeometry(0.22, 0.26, 1.8, 16)), strut);
  tower.position.set(0, 2.4, -1.6);
  group.add(tower);

  // ---- optical telescope: the mirror stands on the tower, looking along +z and a little up
  const mirror = new Group();
  mirror.position.set(0, 6.1, -2.1);
  mirror.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), -0.24);
  group.add(mirror);
  const hex = keep(new CylinderGeometry(FLAT / Math.sqrt(3), FLAT / Math.sqrt(3), 0.07, 6).rotateX(Math.PI / 2));
  const back = keep(new CylinderGeometry((FLAT + GAP * 1.6) / Math.sqrt(3), (FLAT + GAP * 1.6) / Math.sqrt(3), 0.5, 6).rotateX(Math.PI / 2));
  const segments: Mesh[] = [];
  const focus = new Vector3(0, 0, ROC);
  const q = new Quaternion();
  const zAxis = new Vector3(0, 0, 1);
  for (const [x, y] of hexCentres()) {
    const sag = (x * x + y * y) / (2 * ROC);
    const seg = new Mesh(hex, gold);
    seg.position.set(x, y, sag);
    q.setFromUnitVectors(zAxis, focus.clone().sub(seg.position).normalize());
    seg.quaternion.copy(q);
    mirror.add(seg);
    segments.push(seg);
    const b = new Mesh(back, black);
    b.position.set(x, y, sag - 0.3);
    b.quaternion.copy(q);
    mirror.add(b);
  }
  // backplane and the instrument module behind it
  const isim = new Mesh(keep(new BoxGeometry(2.2, 2.2, 1.6)), black);
  isim.position.set(0, -0.6, -1.3);
  mirror.add(isim);
  // aft optics in the centre hole
  const aft = new Mesh(keep(new CylinderGeometry(0.32, 0.4, 0.7, 24).rotateX(Math.PI / 2)), black);
  aft.position.set(0, 0, 0.2);
  mirror.add(aft);
  // secondary mirror and its three struts
  const secondaryAt = new Vector3(0, 0, 7.15);
  const secondary = new Mesh(keep(new CylinderGeometry(0.37, 0.37, 0.08, 48).rotateX(Math.PI / 2)), gold);
  secondary.position.copy(secondaryAt);
  secondary.rotation.y = Math.PI;
  mirror.add(secondary);
  const secBack = new Mesh(keep(new CylinderGeometry(0.42, 0.3, 0.3, 24).rotateX(Math.PI / 2)), black);
  secBack.position.copy(secondaryAt).add(new Vector3(0, 0, 0.18));
  mirror.add(secBack);
  const feet = [new Vector3(0, -3.35, 0.15), new Vector3(-3.05, 1.55, 0.15), new Vector3(3.05, 1.55, 0.15)];
  const rodGeo = keep(new CylinderGeometry(0.045, 0.045, 1, 8));
  for (const f of feet) {
    const top = secondaryAt.clone().add(f.clone().setZ(0).normalize().multiplyScalar(0.42));
    const rod = new Mesh(rodGeo, strut);
    const d = top.clone().sub(f);
    rod.scale.set(1, d.length(), 1);
    rod.position.copy(f).addScaledVector(d, 0.5);
    rod.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), d.normalize());
    mirror.add(rod);
  }
  // a dark baffle disc behind the mirror reads as the backplane wings at a distance
  const plate = new Mesh(keep(new CircleGeometry(3.1, 6).rotateZ(Math.PI / 6)), black);
  plate.position.set(0, 0, -0.62);
  plate.rotation.y = Math.PI;
  mirror.add(plate);

  shadow(group);
  const mirrorCentre = new Vector3();
  return {
    group,
    mirror,
    segments,
    secondary,
    shield,
    mirrorCentre,
    update() {
      group.updateMatrixWorld();
      mirrorCentre.setFromMatrixPosition(mirror.matrixWorld);
    },
    dispose() {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}

function lin3(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.04045) / 1.055, 2.4);
  };
  return [c((n >> 16) & 255), c((n >> 8) & 255), c(n & 255)];
}
