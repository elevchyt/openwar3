// A phone's BLP textures decoded OFF the page's thread (render/mobilePerf.ts).
//
// A BLP1 texture is a chain of JPEGs, and mdx-m3-viewer decodes each with a JavaScript JPEG
// decoder the moment the texture is made — a quarter of a phone's loading screen (Mini RPG on a
// Snapdragon 835: ~8 s of 30), and the hitch of every unit or effect whose skin is new mid-game.
// The viewer's BLP handler (our patch) asks `__OW3_BLP_DECODE__` instead when it is installed:
// the texture is made at once from its smallest mipmap (a few pixels, decoded on the spot), and
// its whole chain arrives from one of these workers a moment later. Two to three workers — a
// phone has four big cores and the page holds one.

interface Mip {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
interface Reply {
  id: number;
  mips?: Mip[];
  error?: string;
}

let workers: Worker[] = [];
let next = 0;
let seq = 0;
const pending = new Map<number, { resolve: (m: Mip[]) => void; reject: (e: Error) => void }>();

function pool(): Worker[] {
  if (workers.length) return workers;
  const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 2));
  for (let i = 0; i < n; i++) {
    const w = new Worker(new URL("./blpDecode.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<Reply>): void => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.mips) p.resolve(e.data.mips);
      else p.reject(new Error(e.data.error ?? "decode failed"));
    };
    workers.push(w);
  }
  return workers;
}

/** The given mipmap levels of a BLP1 file, decoded in a worker. `bytes` is copied, not moved. */
export function decodeBlpMips(bytes: Uint8Array, levels: number[]): Promise<Mip[]> {
  const ws = pool();
  const id = ++seq;
  const copy = bytes.slice();
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws[next++ % ws.length].postMessage({ id, bytes: copy, levels }, [copy.buffer]);
  });
}

/** Let the viewer's BLP handler decode through the pool (a phone's build). */
export function installBlpDecode(): void {
  (globalThis as { __OW3_BLP_DECODE__?: typeof decodeBlpMips }).__OW3_BLP_DECODE__ = decodeBlpMips;
}

// `?mobileperf` measures the phone's levers on a desktop (render/mobilePerf.ts) — this one too.
if (typeof location !== "undefined" && new URLSearchParams(location.search).has("mobileperf")) installBlpDecode();
