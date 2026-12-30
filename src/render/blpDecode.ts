// A phone's BLP textures decoded OFF the page's thread (render/mobilePerf.ts).
//
// A BLP1 texture is a chain of JPEGs, and mdx-m3-viewer decodes each with a JavaScript JPEG
// decoder the moment the texture is made — a quarter of a phone's loading screen (Mini RPG on a
// Snapdragon 835: ~8 s of 30), and the hitch of every unit or effect whose skin is new mid-game.
// The viewer's BLP handler (our patch) asks `__OW3_BLP_DECODE__` instead when it is installed:
// the texture is made at once from its smallest mipmap (a few pixels, decoded on the spot), and
// its whole chain arrives from one of these workers a moment later. Two to three workers — a
// phone has four big cores and the page holds one.

import { BlpImage } from "mdx-m3-viewer/dist/cjs/parsers/blp/image";
import { completeBlpMipmaps } from "./blpMipmaps";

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

/** One texture's job: `bytes` is the caller's own, kept so the page can decode it itself. */
interface Job {
  worker: Worker;
  bytes: Uint8Array;
  levels: number[];
  resolve: (m: Mip[]) => void;
  reject: (e: Error) => void;
}

/** The workers still alive; null until the first texture asks. */
let workers: Worker[] | null = null;
let next = 0;
let seq = 0;
const pending = new Map<number, Job>();

/** Decode a job HERE: the page stands still for it, but the skin is never left at the few pixels
 *  it was made from. A task of its own, so a pool that dies with a queue is worked off in turns. */
function decodeHere(job: Pick<Job, "bytes" | "levels" | "resolve" | "reject">): void {
  setTimeout(() => {
    try {
      const image = new BlpImage();
      image.load(job.bytes);
      completeBlpMipmaps(image);
      job.resolve(job.levels.map((level) => image.getMipmap(level)));
    } catch (e) {
      job.reject(e instanceof Error ? e : new Error(String(e))); // the file itself is bad
    }
  }, 0);
}

/** A worker that would not load, or crashed: it answers nothing more, so it takes no more jobs
 *  and the ones it held are decoded here. */
function lost(w: Worker, why: unknown): void {
  if (!workers?.includes(w)) return;
  console.warn("[blp] a decode worker was lost; its textures are decoded on the page:", why);
  workers = workers.filter((x) => x !== w);
  w.terminate();
  for (const [id, job] of pending) {
    if (job.worker !== w) continue;
    pending.delete(id);
    decodeHere(job);
  }
}

function pool(): Worker[] {
  if (workers) return workers;
  workers = [];
  const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 2));
  for (let i = 0; i < n; i++) {
    let w: Worker;
    try {
      w = new Worker(new URL("./blpDecode.worker.ts", import.meta.url), { type: "module" });
    } catch (e) {
      console.warn("[blp] no decode worker; textures are decoded on the page:", e);
      break;
    }
    w.onmessage = (e: MessageEvent<Reply>): void => {
      const job = pending.get(e.data.id);
      if (!job) return;
      pending.delete(e.data.id);
      if (e.data.mips) job.resolve(e.data.mips);
      else decodeHere(job); // a worker short of memory says so this way; a bad file fails again
    };
    w.onerror = (e): void => lost(w, e.message);
    w.onmessageerror = (): void => lost(w, "its answer could not be read");
    workers.push(w);
  }
  return workers;
}

/** The given mipmap levels of a BLP1 file, decoded in a worker — on the page when there is none.
 *  `bytes` is copied, not moved. */
export function decodeBlpMips(bytes: Uint8Array, levels: number[]): Promise<Mip[]> {
  const ws = pool();
  return new Promise((resolve, reject) => {
    if (!ws.length) return decodeHere({ bytes, levels, resolve, reject });
    const id = ++seq;
    const worker = ws[next++ % ws.length];
    pending.set(id, { worker, bytes, levels, resolve, reject });
    const copy = bytes.slice();
    worker.postMessage({ id, bytes: copy, levels }, [copy.buffer]);
  });
}

/** Let the viewer's BLP handler decode through the pool (a phone's build). */
export function installBlpDecode(): void {
  (globalThis as { __OW3_BLP_DECODE__?: typeof decodeBlpMips }).__OW3_BLP_DECODE__ = decodeBlpMips;
}

// `?mobileperf` measures the phone's levers on a desktop (render/mobilePerf.ts) — this one too.
if (typeof location !== "undefined" && new URLSearchParams(location.search).has("mobileperf")) installBlpDecode();
