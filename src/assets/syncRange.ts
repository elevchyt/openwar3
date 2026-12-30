// A file of the player's install read ON DEMAND and synchronously — a phone's MPQ archives
// (assets/nativeInstall.ts, vfs/mpqEra.ts).
//
// A 1.2x install is four MPQs, ~860 MB, and the MPQ reader is synchronous (`rawBytes`). Mounted
// the desktop's way the page fetched each archive whole and its parser then copied every file's
// bytes out of it, so a phone's renderer held well over a gigabyte — a 4 GB tablet's memory
// killer took the page down while a match loaded (a fault report from an SM-T720). Read this
// way, the archive stays in the player's folder: the MPQ parser asks for the header, the tables
// and then each file's bytes as it is decoded (mdx-m3-viewer's `ow3LoadLazy`), and this answers
// from 256 KB chunks it reads synchronously and keeps a window of (`MAX_CHUNKS`).
//
// The read is the Android app's JavaScript interface (`SyncReader`), or without one its install
// route (`…/file?path=…&range=a-b`, InstallStore); a synchronous XMLHttpRequest may not ask for an
// ArrayBuffer in a page, so there the bytes come as `x-user-defined` text, one char a byte.

/** What the MPQ reader reads an on-demand archive through (mdx-m3-viewer's `ow3LoadLazy`). */
export interface LazyBytes {
  readonly byteLength: number;
  ow3ReadSync(at: number, length: number): Uint8Array;
}

const CHUNK = 1 << 18;
/** Chunks kept, most recently used last, across EVERY archive read on demand — 24 MB. A load
 *  reads an archive's files roughly in the order they were packed, so a small window catches
 *  nearly every repeat. (It was 48 MB per archive: the four of a 1.27 install held ~190 MB of
 *  chunks for the whole match, of a phone's 32-bit renderer that has room for little more than
 *  the match itself.) */
const MAX_CHUNKS = 96;
/** The kept chunks of all archives, by `<archive>:<chunk>`, least recently used first. */
const kept = new Map<string, Uint8Array>();
let archives = 0;
/** How many chunks past the one being read are asked for ahead of time (`readAhead`). Ours. */
const READ_AHEAD = 8;

/** The Android app's synchronous reader (android/…/InstallSyncReader.java): the bytes as
 *  base64, or null. */
interface SyncReader {
  read64(path: string, start: number, length: number): string | null;
}

/** Base64 to bytes: the engine's own decoder where it has one (Chrome 140+), else `atob`. */
function fromBase64(b64: string): Uint8Array {
  const native = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
  if (native) return native(b64);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) out[k] = bin.charCodeAt(k);
  return out;
}

/** What is at `url`, now. */
export function syncBytes(url: string): Uint8Array {
  const xhr = new XMLHttpRequest();
  xhr.open("GET", url, false);
  xhr.overrideMimeType("text/plain; charset=x-user-defined");
  xhr.send();
  if (xhr.status !== 200 && xhr.status !== 206) throw new Error(`${url}: ${xhr.status}`);
  const text = xhr.responseText;
  const bytes = new Uint8Array(text.length);
  for (let k = 0; k < text.length; k++) bytes[k] = text.charCodeAt(k) & 0xff;
  return bytes;
}

/** `rangeUrl(start, endInclusive)` is the URL of those bytes of the file; `path` its install path,
 *  for the app's synchronous reader when it has one (a far quicker way in than a synchronous
 *  request — see InstallSyncReader). */
export function syncRangeFile(size: number, rangeUrl: (start: number, end: number) => string, path?: string): LazyBytes {
  const reader = path !== undefined ? (globalThis as { ow3InstallSync?: SyncReader }).ow3InstallSync : undefined;
  const id = ++archives;
  // This archive's chunks in the shared window (`kept`).
  const cache = {
    has: (i: number): boolean => kept.has(`${id}:${i}`),
    get: (i: number): Uint8Array | undefined => kept.get(`${id}:${i}`),
    delete: (i: number): boolean => kept.delete(`${id}:${i}`),
    set: (i: number, b: Uint8Array): void => void kept.set(`${id}:${i}`, b),
  };
  const chunks = Math.ceil(size / CHUNK);
  /** Chunks on their way in by an ordinary (asynchronous) request — see `readAhead`. */
  const coming = new Set<number>();
  const keep = (i: number, bytes: Uint8Array): void => {
    cache.set(i, bytes);
    if (kept.size > MAX_CHUNKS) kept.delete(kept.keys().next().value!);
  };
  /**
   * The next few chunks, asked for now WITHOUT waiting: a load reads an archive nearly in order,
   * so by the time the reader gets there they are usually in. A synchronous request holds the
   * page while the app reads the folder (a fifth of a phone's loading screen was spent so), and
   * hands the bytes over as text to be unpicked one by one; these arrive as an ArrayBuffer while
   * the page goes on decoding. A chunk asked for synchronously while one of these is still on its
   * way is simply read twice.
   */
  const readAhead = (i: number): void => {
    for (let j = i + 1; j <= i + READ_AHEAD && j < chunks; j++) {
      if (cache.has(j) || coming.has(j)) continue;
      coming.add(j);
      const start = j * CHUNK;
      const end = Math.min(size, start + CHUNK);
      fetch(rangeUrl(start, end - 1))
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((buf) => {
          if (buf.byteLength === end - start && !cache.has(j)) {
            keep(j, new Uint8Array(buf));
          }
        })
        .catch(() => undefined) // the synchronous read is still there to fall back on
        .finally(() => coming.delete(j));
    }
  };
  const chunk = (i: number): Uint8Array => {
    const hit = cache.get(i);
    if (hit) {
      cache.delete(i);
      cache.set(i, hit);
      readAhead(i);
      return hit;
    }
    readAhead(i);
    const start = i * CHUNK;
    const end = Math.min(size, start + CHUNK);
    const b64 = reader ? reader.read64(path!, start, end - start) : null;
    if (b64 !== null) {
      const bytes = fromBase64(b64);
      if (bytes.length !== end - start) throw new Error(`install read [${start},${end}): ${bytes.length} bytes`);
      keep(i, bytes);
      return bytes;
    }
    const bytes = syncBytes(rangeUrl(start, end - 1));
    if (bytes.length !== end - start) throw new Error(`install read [${start},${end}): ${bytes.length} bytes`);
    keep(i, bytes);
    return bytes;
  };
  return {
    byteLength: size,
    ow3ReadSync(at: number, length: number): Uint8Array {
      const end = Math.min(size, at + length);
      const out = new Uint8Array(Math.max(0, end - at));
      let pos = at;
      while (pos < end) {
        const i = Math.floor(pos / CHUNK);
        const c = chunk(i);
        const from = pos - i * CHUNK;
        const n = Math.min(c.length - from, end - pos);
        out.set(c.subarray(from, from + n), pos - at);
        pos += n;
      }
      return out;
    },
  };
}
