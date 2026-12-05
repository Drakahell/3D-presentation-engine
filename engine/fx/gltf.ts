// glTF / GLB models in an engine world (a scene's, or a transition stage's):
// three's GLTFLoader reads the file, then every mesh gets the world's own
// material (world.mat.pbr: its lights, environment, shadows, msaaEncode, hot
// reload) built from the glTF one — base colour, metal-roughness, normal and
// emission maps, opacity, double-sidedness. Separate module: decks that never
// load a model do not carry the loader.
//
//   const ship = await loadModel(world, shipUrl, { castShadow: true, fit: 2 });   // in init()
//   world.scene.add(ship);
//
// `src`: a URL (Vite: `import shipUrl from './assets/ship.glb?url'`; the build
// inlines it), or the file's bytes. Static meshes only: skins and morph targets
// are drawn with the pose they were saved in; animations are not played.
import { Box3, Group, Mesh, MeshStandardMaterial, Vector3, type Material, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { World } from '../gfx/world';
import type { PbrOptions } from '../world/materials';

export interface ModelOptions {
  /** Meshes cast shadows into world.shadows (default false). */
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** Scale and centre the model so its bounding sphere has this radius (world units); default: as authored. */
  fit?: number;
  /** Change the options of each converted material (tint, roughness…). */
  material?: (o: PbrOptions, source: Material, mesh: Mesh) => PbrOptions;
}

const box = new Box3();

/** Load a glTF/GLB into a group of meshes lit by `world`. */
export async function loadModel(world: World, src: string | ArrayBuffer, o: ModelOptions = {}): Promise<Group> {
  const loader = new GLTFLoader();
  const gltf = typeof src === 'string' ? await loader.loadAsync(src) : await loader.parseAsync(src, '');
  const root = new Group();
  root.add(gltf.scene);
  const made = new Map<Material, Material>();
  root.traverse((ob: Object3D) => {
    const m = ob as Mesh;
    if (!m.isMesh) return;
    const convert = (src: Material): Material => {
      let mat = made.get(src);
      if (mat) return mat;
      const s = src as MeshStandardMaterial;
      let po: PbrOptions = { name: s.name || undefined };
      if (s.isMeshStandardMaterial) {
        po = {
          ...po,
          color: s.color.clone(),
          map: s.map,
          roughness: s.roughness,
          metalness: s.metalness,
          // glTF keeps roughness in G and metalness in B of one texture: the engine's ORM layout
          orm: s.roughnessMap ?? s.metalnessMap ?? null,
          normalMap: s.normalMap,
          normalScale: s.normalScale ? s.normalScale.x : 1,
          emissive: s.emissive.clone(),
          emissiveIntensity: s.emissiveIntensity,
          emissiveMap: s.emissiveMap,
          opacity: s.opacity,
          transparent: s.transparent,
          alphaTest: s.alphaTest || undefined,
          side: s.side === 2 ? 'double' : s.side === 1 ? 'back' : 'front',
        };
      }
      if (o.material) po = o.material(po, src, m);
      mat = world.mat.pbr(po);
      made.set(src, mat);
      src.dispose();
      return mat;
    };
    m.material = Array.isArray(m.material) ? m.material.map(convert) : convert(m.material);
    m.castShadow = !!o.castShadow;
    m.receiveShadow = o.receiveShadow ?? true;
  });
  if (o.fit) {
    root.updateMatrixWorld(true);
    box.setFromObject(root);
    const c = box.getCenter(new Vector3());
    const r = box.getSize(new Vector3()).length() / 2 || 1;
    gltf.scene.position.sub(c);
    root.scale.setScalar(o.fit / r);
  }
  return root;
}

/** Dispose the geometries, materials and textures of a loaded model. */
export function disposeModel(root: Object3D): void {
  root.traverse((ob) => {
    const m = ob as Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      for (const v of Object.values(mat)) if (v && typeof v === 'object' && (v as { isTexture?: boolean }).isTexture) (v as { dispose(): void }).dispose();
      const u = (mat as { uniforms?: Record<string, { value: unknown }> }).uniforms;
      if (u) for (const x of Object.values(u)) if ((x.value as { isTexture?: boolean } | null)?.isTexture) (x.value as { dispose(): void }).dispose();
      mat.dispose();
    }
  });
  root.removeFromParent();
}
