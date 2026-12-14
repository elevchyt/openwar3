// Reading a map file OFF the page's thread.
//
// A row of the map list is four facts that live inside the map, and getting them out means
// opening an MPQ and inflating a trigger script of a megabyte or two: 2 ms for a stock melee map,
// 140 ms for a big custom one. Done on the page, a folder of twenty downloads stopped the Custom
// Game screen six times for 60–220 ms while its panels were still swinging in (and the list's own
// working ring with them). Here the page only waits: the ring turns, and nothing is dropped.
//
// With no worker to be had (it would not load, or it crashed) every job is done on the page, as
// it always was.

import { parseMapInfo, type MapInfo } from "./mapInfo";
import { readMapPreview, type MapPreview } from "./mapPreview";

export type MapReadJob =
  | { id: number; op: "info"; src: File | Uint8Array; name: string }
  | { id: number; op: "preview"; src: File | Uint8Array }
  | { id: number; op: "picture"; bytes: Uint8Array };
export type MapReadReply = { id: number; value: unknown } | { id: number; error: string };

/** A decoded picture: RGBA, row by row. */
export interface Pixels { width: number; height: number; data: Uint8ClampedArray }

interface Waiting {
  resolve: (value: unknown) => void;
  reject: (e: Error) => void;
  /** Do it here instead — the worker is gone. */
  here: () => void;
}

let worker: Worker | null | undefined; // undefined = not started; null = there is none
let seq = 0;
const waiting = new Map<number, Waiting>();

function lost(why: unknown): void {
  if (!worker) return;
  console.warn("[maps] the map reader's worker was lost; maps are read on the page:", why);
  worker.terminate();
  worker = null;
  const left = [...waiting.values()];
  waiting.clear();
  for (const w of left) w.here();
}

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    const w = new Worker(new URL("./mapRead.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<MapReadReply>): void => {
      const job = waiting.get(e.data.id);
      if (!job) return;
      waiting.delete(e.data.id);
      if ("error" in e.data) job.reject(new Error(e.data.error));
      else job.resolve(e.data.value);
    };
    w.onerror = (e): void => lost(e.message);
    w.onmessageerror = (): void => lost("its answer could not be read");
    worker = w;
  } catch (e) {
    console.warn("[maps] no worker; maps are read on the page:", e);
    worker = null;
  }
  return worker;
}

type Ask = MapReadJob extends infer J ? (J extends MapReadJob ? Omit<J, "id"> : never) : never;

function ask<T>(job: Ask, here: () => T | Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onPage = (): void => void Promise.resolve().then(here).then(resolve, reject);
    const w = getWorker();
    if (!w) return onPage();
    const id = ++seq;
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, here: onPage });
    w.postMessage({ ...job, id });
  });
}

/** What to hand the worker: a real File is a HANDLE and is read over there; the app's own lazy
 *  stand-in (assets/remoteInstall.ts `lazyMapFile`) is an object only the page can read. Its bytes
 *  are COPIED, since it keeps them for the next reader. */
const source = async (file: File): Promise<File | Uint8Array> =>
  file instanceof File ? file : new Uint8Array(await (file as File).arrayBuffer());

const bytesHere = async (file: File): Promise<Uint8Array> => new Uint8Array(await file.arrayBuffer());

/** `parseMapInfo` of a map file. Rejects as it throws, for a file that is not a map. */
export async function readMapInfoOf(file: File, name: string): Promise<MapInfo> {
  return ask<MapInfo>({ op: "info", src: await source(file), name }, async () => parseMapInfo(await bytesHere(file), name));
}

/** `readMapPreview` of a map file. `showsMinimapIcon` is only called for a map that carries no
 *  marker list of its own, so it may be dear to answer. */
export async function readMapPreviewOf(file: File, showsMinimapIcon: (typeId: string) => boolean): Promise<MapPreview | null> {
  const here = async (): Promise<MapPreview | null> => readMapPreview(await bytesHere(file), showsMinimapIcon);
  const got = await ask<MapPreview | null | "needs-units">({ op: "preview", src: await source(file) }, here);
  return got === "needs-units" ? here() : got;
}

/** A BLP's pixels — the minimap picture, a JPEG that takes ~50 ms to decode. Null when there is no
 *  worker or it is not a BLP: the caller then decodes it as it would any other image. */
export function decodeMinimap(bytes: Uint8Array): Promise<Pixels | null> {
  return ask<Pixels | null>({ op: "picture", bytes }, () => null).catch(() => null);
}
