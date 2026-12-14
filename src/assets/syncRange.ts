// A file of the player's install read ON DEMAND and synchronously — a phone's MPQ archives
// (assets/nativeInstall.ts, vfs/mpqEra.ts).
//
// A 1.2x install is four MPQs, ~860 MB, and the MPQ reader is synchronous (`rawBytes`). Mounted
// the desktop's way the page fetched each archive whole and its parser then copied every file's
// bytes out of it, so a phone's renderer held well over a gigabyte — a 4 GB tablet's memory
// killer took the page down while a match loaded (a fault report from an SM-T720). Read this
// way, the archive stays in the player's folder: the MPQ parser asks for the header, the tables
// and then each file's bytes as it is decoded (mdx-m3-viewer's `ow3LoadLazy`), and this answers
// from 1 MB chunks it fetches with a synchronous request and keeps a few dozen of.
//
// The request is the Android app's own install route (`…/file?path=…&range=a-b`, InstallStore),
// served from the folder off the page's thread; a synchronous XMLHttpRequest may not ask for an
// ArrayBuffer in a page, so the bytes come as `x-user-defined` text, one char a byte.

/** What the MPQ reader reads an on-demand archive through (mdx-m3-viewer's `ow3LoadLazy`). */
export interface LazyBytes {
  readonly byteLength: number;
  ow3ReadSync(at: number, length: number): Uint8Array;
}

const CHUNK = 1 << 20;
/** Chunks kept, most recently used last — 48 MB. A load reads an archive's files roughly in
 *  the order they were packed, so a small window catches nearly every repeat. */
const MAX_CHUNKS = 48;

/** `rangeUrl(start, endInclusive)` is the URL of those bytes of the file. */
export function syncRangeFile(size: number, rangeUrl: (start: number, end: number) => string): LazyBytes {
  const cache = new Map<number, Uint8Array>();
  const chunk = (i: number): Uint8Array => {
    const hit = cache.get(i);
    if (hit) {
      cache.delete(i);
      cache.set(i, hit);
      return hit;
    }
    const start = i * CHUNK;
    const end = Math.min(size, start + CHUNK);
    const xhr = new XMLHttpRequest();
    xhr.open("GET", rangeUrl(start, end - 1), false);
    xhr.overrideMimeType("text/plain; charset=x-user-defined");
    xhr.send();
    if (xhr.status !== 200 && xhr.status !== 206) throw new Error(`install read [${start},${end}): ${xhr.status}`);
    const text = xhr.responseText;
    const bytes = new Uint8Array(text.length);
    for (let k = 0; k < text.length; k++) bytes[k] = text.charCodeAt(k) & 0xff;
    if (bytes.length !== end - start) throw new Error(`install read [${start},${end}): ${bytes.length} bytes`);
    cache.set(i, bytes);
    if (cache.size > MAX_CHUNKS) cache.delete(cache.keys().next().value!);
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
