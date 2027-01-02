import type { PickedInstall, InstallFiles } from "./opfs";
import type { ModShare } from "../mods/files";
import { plain } from "../mods/links";
import { modsBridge } from "../mods/list";
import type { MapFileOps } from "./mapFiles";
import { isMpqEraInstall, MPQ_ERA_ORDER } from "../vfs/mpqEra";
import type { RefusedFolder } from "../vfs/version";
import { type LazyBytes, syncRangeFile } from "./syncRange";
import {
  fetchCasc, fetchInstallGameText, fetchInstallFile, lazyMapFile,
  type FileUrl, type InstallManifest,
} from "./remoteInstall";

// The player's install as the DESKTOP app reads it (docs/multiplayer.md, step 2 of the export).
//
// On the web the folder is picked every session and lives behind the File System Access API,
// with OPFS quota and a permission dance around it. The desktop app has none of that: it asks
// the operating system once, remembers the answer, and reads the folder straight off disk —
// which is most of the reason the export is Electron at all (OpenWar3_PLAN.md §8).
//
// The bytes arrive over `ow3-install://`, this app's own scheme, which is not a server: it
// exists inside the app's session only, so nothing outside the process can address it. That
// matters here specifically, because the same app serves its PAGE on a LAN-facing port —
// see electron/install.mjs.
//
// Only two things come over the preload bridge, and neither is a byte: where the folder is, and
// a request to ask the player for a new one.

/** What `electron/preload.cjs` exposes. Absent in a browser, which is how the gate tells the
 *  two boots apart. */
interface NativeBridge {
  installPath(): Promise<InstalledFolder>;
  pickInstall(): Promise<PickedFolder | null>;
  /** The load gate's "Download from a link". Absent on an older shell and in the Android app. */
  downloadInstall?(link: string, onProgress: (p: DownloadProgress) => void): Promise<PickedFolder | null>;
  cancelDownload?(): void;
  servers(): Promise<Array<{ id: string; url: string }>>;
  onServers(fn: (peers: Array<{ id: string; url: string }>) => void): () => void;
  vsync?: {
    get(): Promise<boolean>;
    set(on: boolean): Promise<void>;
  };
  relaunch?(): Promise<void>;
  /** A match is being played: keep the mouse in the window. Absent on an older shell and on Android. */
  confineMouse?(on: boolean): void;
  /** The no-WebGL screen's two calls (src/ui/noWebgl.ts). Absent on an older shell. */
  gpu?: {
    report(probe: string): Promise<GpuReport>;
    setSoftware(on: boolean): Promise<void>;
  };
  /** Options → Video → "Renderer" (electron/main.mjs RENDERER). Absent on an older shell. */
  renderer?: {
    get(): Promise<RendererState>;
    set(rung: Renderer): Promise<void>;
    ok(): Promise<void>;
  };
  /** Options → Video → "Graphics Card" (electron/graphicsCard.mjs). Absent on an older shell. */
  graphicsCard?: {
    get(): Promise<GraphicsCardState>;
    set(card: GraphicsCard): Promise<void>;
  };
  /** The window is closing; the shell waits for `fn` before it does. `ask` is true while nobody has
   *  confirmed the close, and `false` back keeps the window open. Absent on an older shell. */
  onClosing?(fn: (ask: boolean) => Promise<boolean | void> | boolean | void): void;
  /** Write the install's CustomKeys.txt (issue #156). Absent on a shell older than the editor. */
  saveCustomKeys?(bytes: Uint8Array): Promise<void>;
  /** Keep a map a LAN game handed us in `Maps\Download\`. Absent on a shell older than it. */
  saveMap?(name: string, bytes: Uint8Array): Promise<void>;
  /** The map list's right-click menu (assets/mapFiles.ts). Absent on a shell older than it. */
  mapFiles?: MapFileOps;
  /** Where the install's two routes are served, when not at `ow3-install://local` — the Android
   *  app serves them on the page's own origin (src/platform/android.ts), because its WebView
   *  will not fetch a scheme it does not know. */
  installBase?: string;
  /** "android" in the Android app (src/platform/android.ts); absent on the desktop. */
  platform?: string;
  /** Quit the app — Exit Program. Every shell has one but a desktop app from before it did. */
  exit?(): void;
  update: {
    state(): Promise<UpdateState>;
    download(): Promise<void>;
    install(): Promise<void>;
    onChange(fn: (state: UpdateState) => void): () => void;
  };
}

/** Where an update has got to (electron/updates.mjs). `idle`/`checking`/`none` need no words;
 *  `available` and `ready` are the two the player is asked about. */
export interface UpdateState {
  phase: "idle" | "checking" | "none" | "available" | "downloading" | "ready" | "error";
  version: string | null;
  percent: number;
  error: string | null;
  /** The macOS app (electron/macUpdates.mjs): it cannot replace itself, so `download()` opens
   *  the new DMG in the browser and there is no download screen and no restart. */
  manual?: boolean;
}

const bridge = (): NativeBridge | null =>
  (window as unknown as { ow3native?: NativeBridge }).ow3native ?? null;

/** Watch the updater. A no-op in a browser, which updates by being reloaded. Like the beacon's,
 *  this ASKS as well as subscribing: the check finishes seconds after launch and this is called
 *  when the menu appears, which is a minute later. */
export function onUpdateState(fn: (state: UpdateState) => void): () => void {
  const native = bridge();
  if (!native?.update) return () => {};
  let live = true;
  const stop = native.update.onChange((state) => { if (live) fn(state); });
  void native.update.state().then((state) => { if (live && state) fn(state); });
  return () => { live = false; stop(); };
}

/**
 * Options → Video → "Vertical Sync". Null in a browser, where vsync is the BROWSER's and a page
 * cannot turn it off. In the desktop app it is a Chromium launch switch (electron/main.mjs), so
 * the shell keeps the choice and this is the SAVED one — which the next launch will use, not
 * necessarily the one this window is running with. The Options screen offers that launch at once
 * (`relaunchNative`).
 */
export const nativeVsync = async (): Promise<boolean | null> => {
  const vsync = bridge()?.vsync;
  return vsync ? vsync.get().catch(() => null) : null;
};
export const setNativeVsync = async (on: boolean): Promise<void> => { await bridge()?.vsync?.set(on); };
/** Quit and start the desktop app again (electron/main.mjs `ow3:relaunch`). */
export const relaunchNative = (): void => void bridge()?.relaunch?.();

let confined = false;
/** Keep the mouse in the window, or let it go. Asked every frame of a match; the shell is told when
 *  it changes. Nothing happens in a browser tab, which can only hide the mouse to hold it. */
export function confineMouse(on: boolean): void {
  if (on === confined) return;
  confined = on;
  bridge()?.confineMouse?.(on);
}

/** What the shell did with a GPU report: the `.logs/` file it wrote (null if it could not), and
 *  whether software rendering was already on for THIS launch. `renderer` and `experimentalFailed`
 *  are absent from a shell older than the Renderer row. */
export interface GpuReport {
  file: string | null;
  softwareGl: boolean;
  renderer?: Renderer;
  experimentalFailed?: boolean;
}

/** Options → Video → "Renderer": the three launch switches the desktop shell knows
 *  (electron/main.mjs RENDERER, which says what each one does). */
export type Renderer = "webgl" | "software" | "experimental";
/** The rung the shell has SAVED (the next launch's), the one this launch is RUNNING, and whether
 *  this launch is webgl only because an Experimental one never reached the menu. */
export interface RendererState {
  saved: Renderer;
  running: Renderer;
  experimentalFailed: boolean;
}

/** The shell's renderer, or null in a browser (whose GPU is the browser's) or an older shell. */
export const nativeRenderer = async (): Promise<RendererState | null> => {
  const r = bridge()?.renderer;
  return r ? r.get().catch(() => null) : null;
};
/** Save a renderer for the next launch; `relaunchNative` applies it. */
export const setNativeRenderer = async (rung: Renderer): Promise<void> => { await bridge()?.renderer?.set(rung); };
/** This launch reached the main menu drawing — what keeps an Experimental renderer chosen. */
export const confirmNativeRenderer = (): void => void bridge()?.renderer?.ok().catch(() => {});

/** Options → Video → "Graphics Card": the system's choice, or one of a machine's two by role. */
export type GraphicsCard = "auto" | "integrated" | "dedicated";
/** The SAVED card (the next launch's) and the two there are by maker ("" when the shell cannot say
 *  whose is which), or null where there is nothing to choose. */
export interface GraphicsCardState {
  saved: GraphicsCard;
  cards: { integrated: string; dedicated: string } | null;
}
/** The shell's graphics cards, or null in a browser, on Android and in an older shell. */
export const nativeGraphicsCard = async (): Promise<GraphicsCardState | null> => {
  const g = bridge()?.graphicsCard;
  return g ? g.get().catch(() => null) : null;
};
/** Save a card for the next launch; `relaunchNative` applies it. */
export const setNativeGraphicsCard = async (card: GraphicsCard): Promise<void> => { await bridge()?.graphicsCard?.set(card); };

/** Write the GPU report (electron/main.mjs `ow3:gpu-report`). Null in a browser, or on a shell
 *  older than the no-WebGL screen. */
export const reportGpu = async (probe: string): Promise<GpuReport | null> => {
  const gpu = bridge()?.gpu;
  return gpu ? gpu.report(probe).catch(() => null) : null;
};
/** Save the software-rendering launch switch; `relaunchNative` applies it. */
export const setNativeSoftwareGl = async (on: boolean): Promise<void> => { await bridge()?.gpu?.setSoftware(on); };

export const downloadUpdate = (): void => void bridge()?.update?.download();
export const installUpdate = (): void => void bridge()?.update?.install();

/**
 * Subscribe to the OpenWar3s this machine can hear on the network (electron/beacon.mjs). A no-op
 * returning a no-op in a browser, which has no way to hear anything.
 *
 * It ASKS as well as subscribing. The push only fires when the set changes, and this is called
 * when the LAN screen opens — long after the beacon found whoever was already running — so a
 * subscription on its own would leave a machine that had been there the whole time unmentioned
 * until it quit and came back. Cost a two-app run to find.
 */
export function onServersFound(fn: (urls: string[]) => void): () => void {
  const native = bridge();
  if (!native) return () => {};
  let live = true;
  const stop = native.onServers((peers) => { if (live) fn(peers.map((p) => p.url)); });
  void native.servers().then((peers) => { if (live) fn(peers.map((p) => p.url)); });
  return () => { live = false; stop(); };
}

/** Running inside the desktop app — or the Android app, which hands the page the same bridge
 *  (src/platform/android.ts) and is a "desktop app" in every sense the page asks about: a shell
 *  that remembers the install and keeps our files. */
export const isDesktopApp = (): boolean => bridge() !== null;

/** Running inside the Android app (src/platform/android.ts). */
export const isAndroidApp = (): boolean => bridge()?.platform === "android";

/** Quit the app (Exit Program): the shell's own exit where it has one, else close the window. */
export function exitApp(): void {
  const native = bridge();
  if (native?.exit) native.exit();
  else window.close();
}

/** Answer the desktop window's close (`ow3native.onClosing`): `false` to one that is only being
 *  asked about keeps it open, anything else says goodbye first and lets it go. A no-op in a browser,
 *  where `pagehide` is all there is (LanLobby's constructor). */
export function onShellClosing(fn: (ask: boolean) => Promise<boolean | void> | boolean | void): void {
  bridge()?.onClosing?.(fn);
}

/** The remembered folder, and why it is not usable when it is not. A folder that has been MOVED
 *  and one that has been PATCHED to another Warcraft III are both `valid: false` and are not the
 *  same news to the player. */
export interface InstalledFolder {
  path: string | null;
  valid: boolean;
  /** The folder is still on disk. False means it moved or went away. */
  present: boolean;
  /** What it says it is, when it is there and says anything. */
  version: string | null;
}

export async function rememberedInstall(): Promise<InstalledFolder> {
  return (await bridge()?.installPath()) ?? { path: null, valid: false, present: false, version: null };
}

/** What the OS folder picker came back with: the folder, or why it was refused. */
export interface PickedFolder {
  path?: string;
  refused?: RefusedFolder;
}

/** Open the OS folder picker. Null if the player cancelled. A folder that is not one OpenWar3
 *  plays comes back `refused` — the shell checks that where the disk is, rather than letting a
 *  mount fail three steps later. */
export async function pickNativeInstall(): Promise<PickedFolder | null> {
  return (await bridge()?.pickInstall()) ?? null;
}

/** How far a download has got (electron/downloadInstall.mjs). `total` is 0 when the site does not say. */
export interface DownloadProgress {
  stage: "download" | "unpack";
  /** Who the bytes come from, as a phrase: "Google Drive", "the Internet Archive". */
  host?: string;
  received: number;
  total: number;
}

/** Can this app fetch the game from a link the player pastes (issue #496)? The desktop app only: a
 *  web page may not read another site's files, which is what every one of these hosts is. */
export const canDownloadInstall = (): boolean => !!bridge()?.downloadInstall;

/** Download the archive behind `link` and keep the Warcraft III folder in it. Null if the player
 *  cancelled; `refused` for a Warcraft III we do not play. */
export async function downloadNativeInstall(link: string, onProgress: (p: DownloadProgress) => void): Promise<PickedFolder | null> {
  try {
    return (await bridge()?.downloadInstall?.(link, onProgress)) ?? null;
  } catch (err) {
    // An IPC rejection arrives wrapped in Electron's own words around the shell's message.
    throw new Error((err as Error).message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: |Error: )?/, ""));
  }
}
export const cancelNativeDownload = (): void => bridge()?.cancelDownload?.();

/** `local` is the scheme's host and means nothing: a `standard` scheme needs an origin, and
 *  there is only ever one install. */
const installBase = (): string => bridge()?.installBase ?? "ow3-install://local";
const fileUrl: FileUrl = (path) => `${installBase()}/file?path=${encodeURIComponent(path)}`;

/**
 * Read the remembered folder into the same `PickedInstall` the browser's picker produces, so
 * everything downstream — `loadProfile`, the map list, the whole engine — cannot tell which door
 * it came through.
 *
 * The maps are LAZY (`lazyMapFile`). An install's `Maps\` folder is hundreds of files, and
 * reading them all so the Custom Game screen can print their names would spend a few hundred
 * megabytes on a list — where the browser's picker, whose `File`s are handles, spends none.
 */
export async function loadNativeInstall(): Promise<PickedInstall> {
  const res = await fetch(`${installBase()}/manifest.json`);
  // The shell sends its reason as the body (electron/install.mjs `serveInstall`).
  if (!res.ok) throw new Error((await res.text().catch(() => "")) || `The install could not be read (${res.status}).`);
  const manifest = (await res.json()) as InstallManifest;

  const files: InstallFiles = new Map();
  for (const path of manifest.maps) files.set(path, lazyMapFile(fileUrl, path));

  // Only an MPQ-era folder needs its archives: a CASC mount reads the content store instead,
  // and `loadProfile` never asks `files` for one (src/vfs/loader.ts). It is told by the archives
  // themselves — the Legacy install has a `.build.info` and a `Data\` as well, and they are the
  // launcher's (src/vfs/mpqEra.ts).
  const mpqEra = isMpqEraInstall(manifest.archives);
  if (mpqEra) {
    for (const name of manifest.archives) {
      if (!(MPQ_ERA_ORDER as readonly string[]).includes(name.toLowerCase())) continue;
      // The Android app reads an archive ON DEMAND (assets/syncRange.ts) — fetched whole, a
      // 1.2x install's ~860 MB was more than a 4 GB tablet's renderer was allowed.
      const lazy = (bridge() as { platform?: string } | null)?.platform === "android" ? await lazyArchive(fileUrl, name) : null;
      files.set(name.toLowerCase(), lazy ?? (await fetchInstallFile(fileUrl, name)));
    }
  }

  // The player's own hotkeys, if they keep any (issue #142) — text, not a handle: it is a few
  // kilobytes and it is parsed at mount either way.
  const customKeys = manifest.customKeys ? await fetchInstallGameText(fileUrl, manifest.customKeys) : null;

  // The hotkey editor's Save goes back through the SHELL, which knows the folder: the page has
  // no path to name, and `ow3-install://` is a read-only scheme on purpose (electron/install.mjs).
  const native = bridge();
  const saveCustomKeys = native?.saveCustomKeys ? (bytes: Uint8Array) => native.saveCustomKeys!(bytes) : undefined;
  // …and so does a map a LAN game hands us (assets/downloadedMaps.ts), for the same reason.
  const saveMap = native?.saveMap ? (name: string, bytes: Uint8Array) => native.saveMap!(name, bytes) : undefined;

  // The mods that are switched on (Options → Mods). One the shell cannot list is a game without it.
  const on = await modsBridge()?.started?.().catch((err: unknown) => (console.warn("[mods]", err), null));
  const mods = on?.map((m): ModShare => ({ ...m, title: plain(m.title), archives: m.archives ?? [], game: m.game === true, url: `${installBase()}/mod?id=${encodeURIComponent(m.id)}&path=` }));

  return { files, casc: manifest.casc && !mpqEra ? await fetchCasc(fileUrl, manifest.casc) : null, customKeys, saveCustomKeys, saveMap, mapFiles: native?.mapFiles, mods };
}

/** An archive the Android app reads on demand (assets/syncRange.ts): a File with nothing in it,
 *  carrying the reader the MPQ mount takes instead (vfs/mpqEra.ts `lazy`). Null when the install
 *  route cannot say the size or does not take a range in the query (then it is fetched whole). */
async function lazyArchive(fileUrl: (path: string) => string, name: string): Promise<(File & { lazy: LazyBytes }) | null> {
  const head = await fetch(fileUrl(name), { method: "HEAD" }).catch(() => null);
  if (!head?.ok || head.headers.get("x-ow3-ranges") !== "query") return null;
  const size = Number(head.headers.get("x-ow3-size") ?? head.headers.get("content-length") ?? 0);
  if (!(size > 0)) return null;
  const url = fileUrl(name);
  return Object.assign(new File([], name.split("\\").pop() ?? name), { lazy: syncRangeFile(size, (a, b) => `${url}&range=${a}-${b}`, name) });
}
