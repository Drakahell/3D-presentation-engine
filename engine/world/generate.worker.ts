// Worker side of generate(): runs a named generator and sends the buffers back
// (transferred, not copied). Bundled inline by engine/world/generate.ts.
import { generators, type GeneratorName } from './generators';
import type { InstanceBuffers } from './instances';

interface Request {
  id: number;
  name: GeneratorName;
  params: unknown;
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<Request>) => void) | null;
  postMessage(m: unknown, transfer: Transferable[]): void;
};

scope.onmessage = (e) => {
  const { id, name, params } = e.data;
  try {
    const fn = generators[name] as ((p: unknown) => InstanceBuffers) | undefined;
    if (!fn) throw new Error(`unknown generator "${name}"`);
    const t = performance.now();
    const b = fn(params);
    const transfer = [b.pos, b.quat, b.scale, b.data, b.group].filter((x) => x).map((x) => x!.buffer as ArrayBuffer);
    scope.postMessage({ id, buffers: b, ms: performance.now() - t }, transfer);
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) }, []);
  }
};
