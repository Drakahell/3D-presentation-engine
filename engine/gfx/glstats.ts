// GL statistics for measurements (debug/dev builds and the benchmark only):
// wraps a few WebGL2 calls on the context object to count what three.js and the
// deck really allocate and draw.
//
//   memory   bytes requested by texImage*/texStorage*, renderbufferStorage* and
//            bufferData, per live object, released by delete*. This is what the
//            application asked for; drivers may pad or compress it.
//   programs linkProgram count and the wall time spent in the calls where
//            compilation is waited for (compile/link and their status queries).
//            A driver that defers work to the first draw hides part of the cost.
//   draws    draw calls and instances drawn (1 per non-instanced draw), so that
//            "objects on screen" counts instanced objects. WEBGL_multi_draw calls
//            (three's BatchedMesh) are not seen here.
//
// Installed before three creates anything; costs a JS call per wrapped GL call.

export interface GlStats {
  readonly textures: number;
  readonly renderbuffers: number;
  readonly buffers: number;
  readonly programs: number;
  /** Total ms spent waiting for shader compile / link. */
  readonly compileMs: number;
  /** Slowest single program (compile + link + status), ms. */
  readonly maxCompileMs: number;
  /** Monotonic counters (subtract two readings). */
  readonly draws: number;
  readonly instances: number;
}

type Gl = WebGL2RenderingContext;
type Obj = WebGLTexture | WebGLBuffer | WebGLRenderbuffer;

// Bytes per texel of sized internal formats.
const SIZED: Record<number, number> = {
  0x8229: 1, // R8
  0x822b: 2, // RG8
  0x8051: 3, // RGB8
  0x8058: 4, // RGBA8
  0x8c43: 4, // SRGB8_ALPHA8
  0x8c41: 3, // SRGB8
  0x822d: 2, // R16F
  0x822f: 4, // RG16F
  0x881b: 6, // RGB16F
  0x881a: 8, // RGBA16F
  0x822e: 4, // R32F
  0x8230: 8, // RG32F
  0x8815: 12, // RGB32F
  0x8814: 16, // RGBA32F
  0x8c3a: 4, // R11F_G11F_B10F
  0x8059: 4, // RGB10_A2
  0x8056: 2, // RGBA4
  0x8d62: 2, // RGB565
  0x8057: 2, // RGB5_A1
  0x8232: 1, // R8UI
  0x8236: 4, // R32UI
  0x8235: 4, // R32I
  0x8d7c: 16, // RGBA32UI
  0x81a5: 2, // DEPTH_COMPONENT16
  0x81a6: 4, // DEPTH_COMPONENT24
  0x8cac: 4, // DEPTH_COMPONENT32F
  0x88f0: 4, // DEPTH24_STENCIL8
  0x8cad: 8, // DEPTH32F_STENCIL8
  0x8d48: 1, // STENCIL_INDEX8
};

// Block-compressed formats (texStorage2D / compressedTexImage2D): bytes per texel.
const COMPRESSED: Record<number, number> = {
  0x83f0: 0.5, // RGB_S3TC_DXT1
  0x83f1: 0.5, // RGBA_S3TC_DXT1
  0x83f2: 1, // RGBA_S3TC_DXT3
  0x83f3: 1, // RGBA_S3TC_DXT5
  0x8c4c: 0.5, // SRGB_S3TC_DXT1
  0x8c4d: 0.5, // SRGB_ALPHA_S3TC_DXT1
  0x8c4e: 1, // SRGB_ALPHA_S3TC_DXT3
  0x8c4f: 1, // SRGB_ALPHA_S3TC_DXT5
  0x8dbb: 0.5, // RED_RGTC1
  0x8dbd: 1, // RED_GREEN_RGTC2
  0x8e8c: 1, // RGBA_BPTC_UNORM (BC7)
  0x8e8d: 1, // SRGB_ALPHA_BPTC_UNORM
  0x8e8e: 1, // RGB_BPTC_SIGNED_FLOAT (BC6H)
  0x8e8f: 1, // RGB_BPTC_UNSIGNED_FLOAT
  0x9274: 0.5, // RGB8_ETC2
  0x9275: 0.5, // SRGB8_ETC2
  0x9278: 1, // RGBA8_ETC2_EAC
  0x9279: 1, // SRGB8_ALPHA8_ETC2_EAC
  0x9270: 0.5, // R11_EAC
  0x9272: 1, // RG11_EAC
  0x93b0: 1, // RGBA_ASTC_4x4
  0x93d0: 1, // SRGB8_ALPHA8_ASTC_4x4
};

// Unsized formats (texImage2D with internalformat = format): channels x type size.
const CHANNELS: Record<number, number> = { 0x1908: 4, 0x1907: 3, 0x1909: 1, 0x1906: 1, 0x190a: 2, 0x1903: 1, 0x8227: 2, 0x1902: 1 };
const TYPE_BYTES: Record<number, number> = { 0x1401: 1, 0x1400: 1, 0x1403: 2, 0x1402: 2, 0x140b: 2, 0x8d61: 2, 0x1405: 4, 0x1404: 4, 0x1406: 4 };

function texelBytes(internal: number, format?: number, type?: number): number {
  const s = SIZED[internal] ?? COMPRESSED[internal];
  if (s) return s;
  const ch = CHANNELS[format ?? internal] ?? 4;
  if (type === 0x8363 || type === 0x8033 || type === 0x8034) return 2; // packed 16-bit
  return ch * (TYPE_BYTES[type ?? 0x1401] ?? 1);
}

interface Sized {
  w: number;
  h: number;
}
function sourceSize(src: unknown): Sized {
  const s = src as { naturalWidth?: number; naturalHeight?: number; videoWidth?: number; videoHeight?: number; width?: number; height?: number; displayWidth?: number; displayHeight?: number };
  return {
    w: s.naturalWidth || s.videoWidth || s.displayWidth || s.width || 0,
    h: s.naturalHeight || s.videoHeight || s.displayHeight || s.height || 0,
  };
}

const CUBE_FACES = [0x8515, 0x8516, 0x8517, 0x8518, 0x8519, 0x851a];
const TEXTURE_CUBE_MAP = 0x8513;
const TEXTURE_3D = 0x806f;
const ELEMENT_ARRAY_BUFFER = 0x8893;

export function instrumentGl(gl: Gl, canvas?: HTMLCanvasElement): GlStats {
  const stats = { textures: 0, renderbuffers: 0, buffers: 0, programs: 0, compileMs: 0, maxCompileMs: 0, draws: 0, instances: 0 };

  // Per object: bytes per storage slot (texture: `${target}:${level}`), so re-uploads replace.
  const texBytes = new WeakMap<Obj, Map<string, number>>();
  const single = new WeakMap<Obj, number>();
  const progMs = new WeakMap<WebGLProgram, number>();
  const shaderProg = new WeakMap<WebGLShader, WebGLProgram>();

  let unit = 0;
  const units: Map<number, WebGLTexture | null>[] = [];
  const bound = (target: number): WebGLTexture | null | undefined => {
    const t = CUBE_FACES.includes(target) ? TEXTURE_CUBE_MAP : target;
    return units[unit]?.get(t);
  };
  const buffers = new Map<number, WebGLBuffer | null>();
  let vao: WebGLVertexArrayObject | null = null;
  const vaoElements = new Map<WebGLVertexArrayObject | null, WebGLBuffer | null>();
  let rb: WebGLRenderbuffer | null = null;

  const setTex = (target: number, key: string, bytes: number | Map<string, number>) => {
    const tex = bound(target);
    if (!tex) return;
    let m = texBytes.get(tex);
    if (!m) texBytes.set(tex, (m = new Map()));
    if (bytes instanceof Map) {
      for (const v of m.values()) stats.textures -= v;
      m.clear();
      for (const [k, v] of bytes) {
        m.set(k, v);
        stats.textures += v;
      }
      return;
    }
    stats.textures += bytes - (m.get(key) ?? 0);
    m.set(key, bytes);
  };

  const wrap = <K extends keyof Gl>(name: K, fn: (orig: (...a: unknown[]) => unknown) => (...a: unknown[]) => unknown) => {
    const orig = (gl[name] as unknown as (...a: unknown[]) => unknown).bind(gl);
    (gl as unknown as Record<string, unknown>)[name] = fn(orig);
  };
  const timed = (prog: WebGLProgram | null | undefined, ms: number) => {
    stats.compileMs += ms;
    if (!prog) return;
    const t = (progMs.get(prog) ?? 0) + ms;
    progMs.set(prog, t);
    if (t > stats.maxCompileMs) stats.maxCompileMs = t;
  };

  // ---- textures
  wrap('activeTexture', (o) => (u) => {
    unit = (u as number) - gl.TEXTURE0;
    return o(u);
  });
  wrap('bindTexture', (o) => (target, tex) => {
    (units[unit] ??= new Map()).set(target as number, tex as WebGLTexture | null);
    return o(target, tex);
  });
  wrap('texImage2D', (o) => (...a) => {
    const [target, level, internal] = a as number[];
    let w: number, h: number, format: number, type: number;
    if (a.length >= 9) [w, h, , format, type] = (a as number[]).slice(3) as [number, number, number, number, number];
    else {
      ({ w, h } = sourceSize(a[5]));
      format = a[3] as number;
      type = a[4] as number;
    }
    setTex(target!, `${target}:${level}`, w * h * texelBytes(internal!, format, type));
    return o(...a);
  });
  wrap('texImage3D', (o) => (...a) => {
    const [target, level, internal, w, h, d, , format, type] = a as number[];
    setTex(target!, `${target}:${level}`, w! * h! * d! * texelBytes(internal!, format, type));
    return o(...a);
  });
  wrap('texStorage2D', (o) => (target, levels, internal, w, h) => {
    const per = texelBytes(internal as number);
    const faces = target === TEXTURE_CUBE_MAP ? 6 : 1;
    const m = new Map<string, number>();
    for (let l = 0; l < (levels as number); l++) m.set(`s:${l}`, Math.max(1, (w as number) >> l) * Math.max(1, (h as number) >> l) * per * faces);
    setTex(target as number, '', m);
    return o(target, levels, internal, w, h);
  });
  wrap('texStorage3D', (o) => (target, levels, internal, w, h, d) => {
    const per = texelBytes(internal as number);
    const m = new Map<string, number>();
    for (let l = 0; l < (levels as number); l++) {
      const depth = target === TEXTURE_3D ? Math.max(1, (d as number) >> l) : (d as number);
      m.set(`s:${l}`, Math.max(1, (w as number) >> l) * Math.max(1, (h as number) >> l) * depth * per);
    }
    setTex(target as number, '', m);
    return o(target, levels, internal, w, h, d);
  });
  wrap('compressedTexImage2D', (o) => (...a) => {
    const [target, level] = a as number[];
    const data = a[6] as ArrayBufferView | number;
    setTex(target!, `${target}:${level}`, typeof data === 'number' ? data : data.byteLength);
    return o(...a);
  });
  wrap('deleteTexture', (o) => (tex) => {
    const m = tex ? texBytes.get(tex as WebGLTexture) : undefined;
    if (m) {
      for (const v of m.values()) stats.textures -= v;
      texBytes.delete(tex as WebGLTexture);
    }
    return o(tex);
  });

  // ---- renderbuffers
  wrap('bindRenderbuffer', (o) => (target, r) => {
    rb = r as WebGLRenderbuffer | null;
    return o(target, r);
  });
  const setRb = (bytes: number) => {
    if (!rb) return;
    stats.renderbuffers += bytes - (single.get(rb) ?? 0);
    single.set(rb, bytes);
  };
  wrap('renderbufferStorage', (o) => (target, internal, w, h) => {
    setRb((w as number) * (h as number) * texelBytes(internal as number));
    return o(target, internal, w, h);
  });
  wrap('renderbufferStorageMultisample', (o) => (target, samples, internal, w, h) => {
    setRb((w as number) * (h as number) * texelBytes(internal as number) * Math.max(1, samples as number));
    return o(target, samples, internal, w, h);
  });
  wrap('deleteRenderbuffer', (o) => (r) => {
    if (r) {
      stats.renderbuffers -= single.get(r as WebGLRenderbuffer) ?? 0;
      single.delete(r as WebGLRenderbuffer);
    }
    return o(r);
  });

  // ---- buffers (the element binding belongs to the bound vertex array)
  wrap('bindVertexArray', (o) => (v) => {
    vao = v as WebGLVertexArrayObject | null;
    buffers.set(ELEMENT_ARRAY_BUFFER, vaoElements.get(vao) ?? null);
    return o(v);
  });
  wrap('bindBuffer', (o) => (target, b) => {
    buffers.set(target as number, b as WebGLBuffer | null);
    if (target === ELEMENT_ARRAY_BUFFER) vaoElements.set(vao, b as WebGLBuffer | null);
    return o(target, b);
  });
  wrap('bindBufferBase', (o) => (target, index, b) => {
    buffers.set(target as number, b as WebGLBuffer | null);
    return o(target, index, b);
  });
  wrap('bindBufferRange', (o) => (target, index, b, offset, size) => {
    buffers.set(target as number, b as WebGLBuffer | null);
    return o(target, index, b, offset, size);
  });
  wrap('bufferData', (o) => (...a) => {
    const b = buffers.get(a[0] as number);
    if (b) {
      const src = a[1] as number | ArrayBufferView | ArrayBuffer | null;
      let bytes = typeof src === 'number' ? src : (src?.byteLength ?? 0);
      if (a.length >= 5 && src && typeof src === 'object' && 'BYTES_PER_ELEMENT' in src) bytes = (a[4] as number) * (src as Float32Array).BYTES_PER_ELEMENT;
      stats.buffers += bytes - (single.get(b) ?? 0);
      single.set(b, bytes);
    }
    return o(...a);
  });
  wrap('deleteBuffer', (o) => (b) => {
    if (b) {
      stats.buffers -= single.get(b as WebGLBuffer) ?? 0;
      single.delete(b as WebGLBuffer);
    }
    return o(b);
  });

  // ---- programs
  wrap('attachShader', (o) => (p, s) => {
    shaderProg.set(s as WebGLShader, p as WebGLProgram);
    return o(p, s);
  });
  for (const name of ['compileShader', 'getShaderParameter'] as const) {
    wrap(name, (o) => (...a) => {
      const t = performance.now();
      const r = o(...a);
      timed(shaderProg.get(a[0] as WebGLShader), performance.now() - t);
      return r;
    });
  }
  wrap('linkProgram', (o) => (p) => {
    stats.programs++;
    const t = performance.now();
    const r = o(p);
    timed(p as WebGLProgram, performance.now() - t);
    return r;
  });
  wrap('getProgramParameter', (o) => (p, pname) => {
    const t = performance.now();
    const r = o(p, pname);
    timed(p as WebGLProgram, performance.now() - t);
    return r;
  });
  wrap('deleteProgram', (o) => (p) => {
    if (p) stats.programs--;
    return o(p);
  });

  // ---- draws
  wrap('drawArrays', (o) => (...a) => {
    stats.draws++;
    stats.instances++;
    return o(...a);
  });
  wrap('drawElements', (o) => (...a) => {
    stats.draws++;
    stats.instances++;
    return o(...a);
  });
  wrap('drawRangeElements', (o) => (...a) => {
    stats.draws++;
    stats.instances++;
    return o(...a);
  });
  wrap('drawArraysInstanced', (o) => (...a) => {
    stats.draws++;
    stats.instances += a[3] as number;
    return o(...a);
  });
  wrap('drawElementsInstanced', (o) => (...a) => {
    stats.draws++;
    stats.instances += a[4] as number;
    return o(...a);
  });

  // A lost context frees everything; the deck re-creates its resources after the restore.
  canvas?.addEventListener('webglcontextlost', () => {
    stats.textures = stats.renderbuffers = stats.buffers = stats.programs = 0;
  });
  return stats;
}
