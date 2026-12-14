// The match's WORKER (docs/sim-worker.md): the authoritative game — the world, the map's script,
// the computers — run off the page's thread, as a LAN host whose one player sits at the page.
//
// It is the SAME scene the page runs (render/mapViewer.ts), built on a viewer with no picture
// (headlessViewer.ts) and an install made of the files the page handed over (memoryVfs.ts), and
// laid out the way a saved game is loaded: the map's start, then the page's own match written
// over it. From there it steps the world and sends the page what a LAN client is sent.

import { NOTHING } from "./shims";
import type { SimWorkerBoot, SimWorkerEvent, SimWorkerPrepare } from "./protocol";

const post = (e: SimWorkerEvent): void => (self as unknown as Worker).postMessage(e);

self.addEventListener("error", (e) => post({ k: "fault", error: String((e as ErrorEvent).error?.stack ?? (e as ErrorEvent).message) }));
self.addEventListener("unhandledrejection", (e) => post({ k: "fault", error: String((e as PromiseRejectionEvent).reason?.stack ?? (e as PromiseRejectionEvent).reason) }));

let laid: Promise<import("./host").LaidMatch> | null = null;

self.onmessage = (e: MessageEvent) => {
  const msg = e.data as SimWorkerPrepare | SimWorkerBoot;
  const t0 = performance.now();
  if (msg?.k === "prepare") {
    laid = prepare(msg);
    laid.then(
      () => post({ k: "laid", ms: Math.round(performance.now() - t0) }),
      (err) => post({ k: "failed", error: String((err as Error)?.stack ?? err) }),
    );
  } else if (msg?.k === "boot") {
    if (!laid) {
      post({ k: "failed", error: "booted before it was prepared" });
      return;
    }
    laid
      .then(async (m) => (await import("./host")).hostMatch(m, msg))
      .then(
        () => post({ k: "ready", ms: Math.round(performance.now() - t0) }),
        (err) => post({ k: "failed", error: String((err as Error)?.stack ?? err) }),
      );
  }
};

async function prepare(p: SimWorkerPrepare): Promise<import("./host").LaidMatch> {
  for (const [k, v] of p.storage) localStorage.setItem(k, v);
  const g = globalThis as Record<string, unknown>;
  g.ow3MobilePerf = p.mobilePerf;
  g.ow3Flags = p.flags;
  const { MemoryDataSource } = await import("./memoryVfs");
  const vfs = new MemoryDataSource(p.files, p.exists, p.absent);
  vfs.onMiss = (path) => post({ k: "missing", path });
  const { layMatch } = await import("./host");
  return layMatch(p, vfs, NOTHING);
}
