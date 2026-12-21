// The one place a logical asset path becomes bytes for the match's viewer — the "path solver"
// mdx-m3-viewer calls for every model and texture the scene loads (MapViewerScene.create).
//
// Three layers, first hit wins:
//
//   1. the running MAP's archive. A map's imported art (`war3mapImported\Santa.mdx` and the
//      textures it names) is inside the .w3x and nowhere else, and the search order puts the
//      map first — the viewer's own map handler does exactly that for the units the map PLACES
//      (`pathSolver` in handlers/w3x/map.js). Without this layer a pre-placed custom hero looked
//      right while every unit a trigger created or a shop sold came out with no model, no body
//      and so no command card at all (Test of Balance's drafted heroes). The audio half is
//      SoundBoard.mountMap.
//   2. the map's TILESET archive (issue #152). Cliff faces, water frames and ubersplats are one
//      path per set and one SET PER TILESET, told apart by the archive they sit in — see
//      vfs/tileset.ts. The viewer hands the tileset letter down with every load the map handler
//      makes, its own models and their textures included.
//   3. the install.
//
// Every path resolves to a STABLE, cached blob-url string — never a Promise<bytes>. This is the
// load-time win behind issue #14: the viewer only DEDUPES a resource when the solver hands it a
// string it can key its promiseMap/resourceMap on. A Promise (what `vfs.read()` returns) sends
// the load down the viewer's __DIRECT_LOAD path, which mints a unique id and parses a *fresh*
// resource EVERY call — so a map with hundreds of trees all referencing one LordaeronTree.mdx
// re-read and re-parsed that model once per tree, the dominant cost of map init. One blob url
// per path (tracked in `created` for revocation) means each shared model/texture is fetched
// once and parsed exactly once.

import type { DataSource } from "../vfs/types";
import { tilesetOverlay } from "../vfs/tileset";

/**
 * A PHONE's assets handed to the viewer from memory (render/mobilePerf.ts): an `ow3mem:` url the
 * viewer's fetch answers from here (our patch, `__OW3_MEM_FETCH__`). A blob url costs a phone a
 * copy into the browser's blob store, an object url and a fetch back across the process — for
 * every model and texture a load touches (~2 s of a Mini RPG loading screen on a Snapdragon 835).
 * The bytes are let go once the viewer has them; a second ask reads the archive again.
 */
let memAssets = false;
const memBytes = new Map<string, Uint8Array>();
let memSeq = 0;
function memUrl(bytes: Uint8Array, read: () => Uint8Array | null): string {
  const url = `ow3mem:${++memSeq}`;
  memBytes.set(url, bytes);
  memReread.set(url, read);
  return url;
}
const memReread = new Map<string, () => Uint8Array | null>();
export function installMemAssets(): void {
  if (memAssets) return;
  memAssets = true;
  // A scene revokes the urls it was handed when it ends (`created`): an `ow3mem:` one is let go
  // here, or the old match's archive would stay reachable through its re-read.
  const revoke = URL.revokeObjectURL.bind(URL);
  URL.revokeObjectURL = (url: string): void => {
    if (url.startsWith("ow3mem:")) {
      memBytes.delete(url);
      memReread.delete(url);
    } else revoke(url);
  };
  (globalThis as { __OW3_MEM_FETCH__?: (url: string) => Uint8Array | null }).__OW3_MEM_FETCH__ = (url) => {
    const held = memBytes.get(url);
    memBytes.delete(url);
    if (held instanceof Uint8Array) return held;
    return memReread.get(url)?.() ?? null;
  };
}
if (typeof location !== "undefined" && new URLSearchParams(location.search).has("mobileperf")) installMemAssets();

/**
 * A HEADLESS instance (src/headlessBoot.ts) draws nothing, so it decodes no picture: every image
 * the viewer asks for — a model's skin, a terrain tile, a cliff, the water — is ONE shared 1×1
 * PNG, which the viewer dedupes by its URL into one texture. Nothing the SIM reads is an image
 * fetched through here (a building's pathing texture is read off the install directly,
 * MapViewerScene `footprintFor`), so the match is unchanged; what goes is the decode time and the
 * texture memory, which is most of what an instance would otherwise hold. Set before the scene
 * exists, for the life of the window.
 */
let headlessImages: string | null = null;
const ONE_PIXEL_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
export function useHeadlessImages(): void {
  if (headlessImages) return;
  const bytes = Uint8Array.from(atob(ONE_PIXEL_PNG), (c) => c.charCodeAt(0));
  headlessImages = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
}
const IMAGE_EXT = /\.(blp|dds|tga|png|jpe?g)$/i;

/** The viewer calls the solver as (src, solverParams) — params carry the map's tileset letter
 *  once war3map.w3i is parsed. */
export type Solver = (src: unknown, params?: { tileset?: string }) => unknown;

/** The running map's archive, as the solver sees it. `epoch` moves on every mount, so a second
 *  map's `war3mapImported\x.mdx` is never handed the first map's bytes. */
export interface MapFileLayer {
  archive: DataSource | null;
  epoch: number;
}

/**
 * @param baseUrls the base SLKs, already minted before the viewer existed (and dropped from the
 *   map once the viewer has them).
 * @param created every blob URL minted, in order — the scene revokes them.
 */
export function createAssetSolver(vfs: DataSource, mapFiles: MapFileLayer, baseUrls: Map<string, string>, created: string[]): Solver {
  const blobUrls = new Map<string, string | null>();
  const overlay = tilesetOverlay(vfs);
  const mint = (key: string, read: () => Uint8Array | null): string | null => {
    let url = blobUrls.get(key);
    if (url === undefined) {
      const bytes = read(); // MPQ decode is synchronous (mpq.ts)
      url = !bytes ? null : memAssets ? memUrl(bytes, read) : URL.createObjectURL(new Blob([bytes as BlobPart]));
      blobUrls.set(key, url);
      if (url) created.push(url);
    }
    return url;
  };
  const solve = (logical: string, tileset: string | undefined): string | null => {
    const map = mapFiles.archive;
    if (map) {
      const url = mint(`map${mapFiles.epoch}:${logical.toLowerCase()}`, () => map.rawBytes(logical));
      if (url) return url;
    }
    const { key, source, path } = overlay(logical, tileset);
    const cached = baseUrls.get(key);
    if (cached) return cached; // preloaded base SLKs
    return mint(key, () => source.rawBytes(path)); // string ⇒ the viewer caches+dedupes by this url
  };
  return (src, params) => {
    if (typeof src !== "string") return src; // in-memory loads pass through
    const logical = src.replace(/\//g, "\\");
    if (headlessImages && IMAGE_EXT.test(logical)) return headlessImages;
    const hit = solve(logical, params?.tileset);
    if (hit) return hit;
    // …and a texture that is not there under its own extension is found under a sibling's
    // (imageTwins). The viewer picks the decoder off the bytes' magic, never off the name.
    for (const twin of imageTwins(logical)) {
      const url = solve(twin, params?.tileset);
      if (url) return url;
    }
    return src;
  };
}

/**
 * The other names an IMAGE may be filed under: the same path with each of the game's three
 * texture extensions in turn. A map saved for a 1.32+ client names a texture one way and ships
 * it another, because that client finds it either way — Direct Strike 6.5.13f's
 * `LoadingScreen.mdx` wears `FullScreen.tga` and the archive holds `FullScreen.dds`, and with no
 * fallback the plane drew as the viewer's missing-texture white. Asked only after the named file
 * was not found, so a map that ships what it names reads exactly what it did.
 */
export function imageTwins(path: string): string[] {
  const m = /\.(blp|tga|dds)$/i.exec(path);
  if (!m) return [];
  const stem = path.slice(0, -m[0].length);
  return [".blp", ".dds", ".tga"].filter((e) => e !== `.${m[1].toLowerCase()}`).map((e) => stem + e);
}

/**
 * An image's bytes for a UI picture: the path as named, `.blp` after a bare name (the skin table
 * leaves it off — `ConsoleTexture01`), then its `imageTwins`. Direct Strike's own
 * war3mapSkin.txt names `UI\HUD_Override\options-menu-background.blp` for every escape-menu
 * button's face and ships the `.dds`; without the twin, every script button was a gold frame
 * around nothing.
 */
export function imageBytes(path: string, read: (path: string) => Uint8Array | null | undefined): Uint8Array | null {
  const named = read(path);
  if (named) return named;
  const bare = !/\.\w{3,4}$/.test(path);
  if (bare) return read(`${path}.blp`) ?? read(`${path}.dds`) ?? read(`${path}.tga`) ?? null;
  for (const twin of imageTwins(path)) {
    const bytes = read(twin);
    if (bytes) return bytes;
  }
  return null;
}
