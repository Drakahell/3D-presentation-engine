import { ClampToEdgeWrapping, LinearFilter, NoColorSpace, Texture } from 'three';

/** Load an image (inlined data URL in builds) as a raw, unconverted texture. */
export async function loadTexture(url: string): Promise<Texture> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const tex = new Texture(img);
  tex.colorSpace = NoColorSpace; // shaders linearise themselves
  tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
  tex.minFilter = tex.magFilter = LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
