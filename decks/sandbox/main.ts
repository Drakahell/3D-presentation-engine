import { boot, type Pass } from '@engine';
import { ClampToEdgeWrapping, LinearFilter, NoColorSpace, Texture } from 'three';
import paletteUrl from './assets/palette.svg?url';
import fillFrag from './scenes/fill.frag.glsl';

async function loadTexture(url: string): Promise<Texture> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const tex = new Texture(img);
  tex.colorSpace = NoColorSpace; // shader linearises itself
  tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
  tex.minFilter = tex.magFilter = LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

let fill: Pass;

await boot({
  canvas: document.getElementById('stage') as HTMLCanvasElement,
  async setup(gfx) {
    fill = gfx.pass(fillFrag, { uPalette: await loadTexture(paletteUrl) });
  },
  frame(_gfx, time) {
    fill.uniforms.uTime!.value = time;
    fill.render();
  },
});
