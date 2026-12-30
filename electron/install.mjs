// Reading the player's own Warcraft III folder, from the desktop app's Node side.
//
// **Why this is not an HTTP route.** The dev server has one (tools/vite-plugin-dev-install.ts)
// and its header states the rule it lives by: `apply: "serve"`, so the asset route is not code
// that got switched off in a build, it is code that was never emitted. The shipped app must keep
// that rule, and it serves its page on a LAN-facing port — so an install route there would be
// addressable from another machine. Instead the app answers a CUSTOM SCHEME
// (`ow3-install://`), which is not a server at all: it exists only inside this app's session and
// nothing outside the process can reach it. The bytes never touch a socket.
//
// **Why the walk lives HERE and the dev plugin imports it.** Two enumerations of an install are
// two answers to "which files are the CASC config" that agree until the day they do not — and
// the one that would drift is the one only the other path exercises. The SHIPPED file is the
// home and the dev-only one borrows it, never the other way round: `tools/` is not packaged.
//
// The manifest's shape is the renderer's `InstallManifest` (src/assets/remoteInstall.ts), and
// paths in it speak WC3's `\` separator so they can be used as `InstallFiles` keys verbatim.

import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { Readable } from "node:stream";

const MPQ = /\.mpq$/i;
const MAP = /\.(w3m|w3x)$/i;
const IDX = /^[0-9a-f]{10}\.idx$/i;
const DATA_FILE = /^data\.\d{3}$/i;
const CONFIG_HASH = /^[0-9a-f]{32}$/i;
const BUILD_INFO = ".build.info";

/**
 * The page is served over http from the app's own port, so a fetch of `ow3-install://` is
 * CROSS-ORIGIN and Chromium blocks it without these — which shows up as "Failed to fetch" in the
 * renderer and NOTHING at all in the main process, the whole failure looking exactly like a
 * handler that was never registered. Cost an hour once.
 *
 * `*` is not a hole here: the scheme is registered on THIS app's session, so it exists only
 * inside this process. Another machine loading the page over the LAN runs in its own browser,
 * where `ow3-install://` resolves to nothing at all — which is the property that lets the
 * desktop app read an install while serving a LAN-facing page, and the reason the install is
 * not on that port in the first place.
 *
 * `Range` has to be allowed BY NAME: it is not a CORS-safelisted request header, and a ranged
 * read of `data.NNN` is how every boot works.
 */
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "range",
  "access-control-expose-headers": "content-length, content-range, accept-ranges",
};

/** Reject anything that escapes the install root — `..`, absolute paths, symlink games. */
export function safeJoin(root, rel) {
  const full = resolve(root, rel.replace(/\\/g, sep));
  return full === root || full.startsWith(root + sep) ? full : null;
}

/**
 * A folder's entries, or none if it cannot be read. For the folders the game merely LISTS — the
 * maps and the custom campaigns — never for what it is made of: one subfolder Windows will not
 * let us into (an access-denied `Maps\Download\…`, a folder another account made) threw out of
 * the whole manifest, so the install never mounted and the load gate sat on a greyed-out button
 * with no way to choose another folder. A map we cannot read is a map missing from the list.
 */
async function readdirOrNone(dir) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (err) {
    console.warn(`[install] skipped ${dir}: ${err.code ?? err.message}`);
    return [];
  }
}

async function collectMaps(dir, prefix, into) {
  for (const entry of await readdirOrNone(dir)) {
    const rel = `${prefix}\\${entry.name}`;
    if (entry.isDirectory()) await collectMaps(join(dir, entry.name), rel, into);
    else if (MAP.test(entry.name)) into.push(rel);
  }
}

/** The CASC pieces a mount needs (src/vfs/casc.ts), as install-relative paths. Null for an
 *  MPQ-era folder, which is how the renderer tells the two storages apart. */
async function collectCasc(root) {
  if (!existsSync(join(root, BUILD_INFO)) || !existsSync(join(root, "Data"))) return null;
  const out = { buildInfo: BUILD_INFO, config: [], idx: [], data: {} };
  const walk = async (dir, prefix, depth) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const rel = `${prefix}\\${entry.name}`;
      if (entry.isDirectory()) {
        // config/ is a two-level hash fan-out, data/ and indices/ are flat — three levels of
        // recursion covers both without walking anything deeper.
        if (depth < 3) await walk(join(dir, entry.name), rel, depth + 1);
      } else if (IDX.test(entry.name)) out.idx.push(rel);
      else if (DATA_FILE.test(entry.name)) out.data[Number(entry.name.slice(5))] = rel;
      else if (CONFIG_HASH.test(entry.name)) out.config.push(rel);
    }
  };
  await walk(join(root, "Data"), "Data", 0);
  return out;
}

/** Everything in a folder that an install is made of. Throws if it is not one. */
export async function enumerateInstall(root) {
  const entries = await readdir(root, { withFileTypes: true });
  const archives = entries.filter((e) => e.isFile() && MPQ.test(e.name)).map((e) => e.name);
  const maps = [];
  const mapsDir = entries.find((e) => e.isDirectory() && e.name.toLowerCase() === "maps");
  if (mapsDir) await collectMaps(join(root, mapsDir.name), mapsDir.name, maps);
  // …and the custom campaigns, `Campaigns\*.w3n` (src/data/customCampaigns.ts), in the same list
  // under their own prefix — the page splits them off (src/main.ts `mountInstall`).
  const campaignsDir = entries.find((e) => e.isDirectory() && e.name.toLowerCase() === "campaigns");
  if (campaignsDir) {
    for (const e of await readdirOrNone(join(root, campaignsDir.name))) {
      if (e.isFile() && /\.w3n$/i.test(e.name)) maps.push(`Campaigns\\${e.name}`);
    }
  }
  const casc = await collectCasc(root);
  // The player's own hotkeys/tooltips, a loose file in the folder (issue #142) — named here
  // rather than assumed, because most folders have none. See src/data/customKeys.ts.
  const customKeys = entries.some((e) => e.isFile() && e.name.toLowerCase() === "customkeys.txt")
    ? "CustomKeys.txt"
    : null;
  return { archives, maps, casc, customKeys };
}

/**
 * Write the folder's `CustomKeys.txt` — the hotkey editor's Save (issue #156).
 *
 * The one write this module does, and deliberately narrow: the page hands over BYTES and names no
 * path, and the file lands beside the exe under whatever case the folder already spells it with
 * (`enumerateInstall` found it case-insensitively, and a second `customkeys.txt` beside the first
 * is exactly what a case-sensitive disk would otherwise get). The bytes are encoded already.
 */
export async function writeCustomKeys(root, bytes) {
  if (!root || !existsSync(root)) throw new Error("No Warcraft III folder is selected.");
  const entries = await readdir(root, { withFileTypes: true });
  const name = entries.find((e) => e.isFile() && e.name.toLowerCase() === "customkeys.txt")?.name ?? "CustomKeys.txt";
  await writeFile(join(root, name), Buffer.from(bytes));
}

/**
 * Keep a map a LAN game handed us in the install's `Maps\Download\` — Warcraft III's own folder
 * for maps another player sent (src/assets/downloadedMaps.ts).
 *
 * As narrow as `writeCustomKeys`: the page names a FILE and no folder, and a name that is not a
 * plain `.w3m`/`.w3x` file name — a separator, a `..`, anything that could climb out — is refused
 * here whatever the page already checked. `Maps` and `Download` are found under whatever case the
 * folder spells them with and made when they are missing.
 */
export async function writeDownloadedMap(root, name, bytes, { overwrite = true } = {}) {
  if (!root || !existsSync(root)) throw new Error("No Warcraft III folder is selected.");
  if (typeof name !== "string" || !/^[^\\/:*?"<>|\u0000-\u001f]+\.(w3m|w3x)$/i.test(name) || name.startsWith(".")) {
    throw new Error("Not a map file name.");
  }
  const folder = async (parent, want) => {
    const found = (await readdir(parent, { withFileTypes: true }))
      .find((e) => e.isDirectory() && e.name.toLowerCase() === want.toLowerCase());
    const dir = join(parent, found?.name ?? want);
    if (!found) await mkdir(dir, { recursive: true });
    return dir;
  };
  const dir = await folder(await folder(root, "Maps"), "Download");
  const data = Buffer.from(bytes);
  // `overwrite: false` is for a file a WEB PAGE handed us (electron/mapSitesView.mjs): a map
  // already there under that name with OTHER bytes is the player's, and a page that offers a
  // download of the same name must not be able to replace it. The same bytes again is the same
  // map and is simply kept; different ones are written beside it as "Name (2).w3x".
  let written = name;
  if (!overwrite) {
    const dot = name.lastIndexOf(".");
    const stem = name.slice(0, dot);
    const ext = name.slice(dot);
    for (let n = 2; ; n++) {
      const existing = await readFile(join(dir, written)).catch(() => null);
      if (!existing) break;
      if (existing.equals(data)) return written;
      if (n > 99) throw new Error("Too many maps of that name in Maps\\Download.");
      written = `${stem} (${n})${ext}`;
    }
  }
  await writeFile(join(dir, written), data);
  return written;
}

/**
 * The file a map on the page's list stands for, or null — the map list's right-click menu
 * (src/assets/mapFiles.ts). The page names it by the key the MANIFEST gave it, and nothing else in
 * the folder answers: it must be a `.w3m`/`.w3x` under `Maps\`, and still inside the install once
 * resolved. So neither of the two things done with it can reach the game's own archives.
 */
export function mapOnDisk(root, path) {
  if (!root || typeof path !== "string" || !/^maps[\\/]/i.test(path) || !MAP.test(path)) return null;
  const full = safeJoin(root, path);
  const maps = full && resolve(root, path.slice(0, 4));
  return full && full.startsWith(maps + sep) ? full : null;
}

/**
 * Delete a map (the player has said Yes). `trash` is the shell's way to the system's trash, tried
 * first because the file is the player's own; a disk that has none — a network share, a USB stick,
 * a Linux desktop without one — loses the file outright, which is what was asked. A map already
 * gone (deleted in the file manager meanwhile) is simply gone.
 */
export async function removeMap(root, path, trash) {
  const full = mapOnDisk(root, path);
  if (!full) throw new Error("Not a map of this install.");
  if (!existsSync(full)) return;
  await trash(full).catch((err) => console.warn(`[install] no trash for ${full}: ${err?.message ?? err}`));
  if (existsSync(full)) await unlink(full);
}

/** The build every install is turned INTO (src/vfs/normalize.ts). MUST equal `REQUIRED_VERSION` in src/vfs/version.ts, which states
 *  WHY there is a version rule at all and says it to the player; this side only has to agree, so
 *  that a folder the game would refuse is never remembered in the first place. `pnpm app:test`
 *  compares the two. */
export const REQUIRED_VERSION = "1.30.4";

/** The stores the game's mount turns into REQUIRED_VERSION (src/vfs/version.ts, which says why):
 *  1.30.1, brought forward, and 1.31.1, turned back. `pnpm app:test` compares the two lists. */
export const NORMALIZED_STORES = ["1.30.1", "1.31.1"];

/** What `.build.info` says this folder is — "1.30.4.11274" — or null if it says nothing. The
 *  file is a `|`-separated table with a header row; the row to read is the ACTIVE branch. */
export function installVersion(root) {
  try {
    const lines = readFileSync(join(root, BUILD_INFO), "utf8").split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) return null;
    const columns = lines[0].split("|").map((c) => c.split("!")[0].trim());
    const rows = lines.slice(1).map((l) => {
      const cells = l.split("|");
      return Object.fromEntries(columns.map((c, i) => [c, cells[i] ?? ""]));
    });
    return (rows.find((r) => r.Active === "1") ?? rows[0]).Version || null;
  } catch {
    return null; // absent, unreadable, or not that file
  }
}

/**
 * Is this folder the Warcraft III OpenWar3 plays?
 *
 * Asked of what the player picked, so the answer arrives at the moment of choosing rather than as
 * a mount failing three steps later — and, more importantly, so a folder the game would refuse is
 * never SAVED as the remembered one. The game checks again every launch (src/vfs/version.ts);
 * this is the same rule asked earlier, not a second one.
 *
 * An MPQ-era folder (every build before 1.30, and the Legacy install Battle.net ships beside
 * Reforged) is told by its ARCHIVES: the base game and The Frozen Throne beside the exe. It may
 * carry a `.build.info` as well — Legacy's says "1.29.2.9232-legacy-tft" — and that is not what
 * is asked. MUST agree with `isMpqEraInstall` in src/vfs/mpqEra.ts.
 */
export function isMpqEraFolder(root) {
  try {
    const have = new Set(readdirSync(root).map((n) => n.toLowerCase()));
    return have.has("war3.mpq") && have.has("war3x.mpq");
  } catch {
    return false;
  }
}

export function looksLikeInstall(root) {
  if (!root || !existsSync(root)) return false;
  if (isMpqEraFolder(root)) return true;
  if (!existsSync(join(root, "Data"))) return false;
  const version = installVersion(root);
  const build = version?.split(".").slice(0, 3).join(".");
  return !!build && (build === REQUIRED_VERSION || NORMALIZED_STORES.includes(build));
}

/** Why a picked folder was refused, for the page to say (src/vfs/version.ts `refusedFolderMessage`):
 *  the version its store claims, and whether it is Reign of Chaos alone. */
export function describeRefusal(root) {
  let names = [];
  try {
    names = readdirSync(root).map((n) => n.toLowerCase());
  } catch { /* unreadable: nothing to say about it */ }
  return { version: installVersion(root), reignOfChaos: names.includes("war3.mpq") };
}

/**
 * Answer one `ow3-install://` request against `root`.
 *
 * Two routes, the same two the dev server has, so one renderer path reads both:
 *   /manifest.json          → what the folder holds
 *   /file?path=<encoded>    → the bytes, honouring `Range`
 *
 * `Range` is not a nicety on 1.30.4: the content store is a pair of `data.NNN` files totalling
 * 1.7 GB and the mount reads scattered slices of them. Reading those whole would make every
 * boot unusable.
 *
 * Takes a `Request` and returns a `Response`, which is exactly `protocol.handle`'s contract and
 * also plain web types — so this is testable without an Electron window (tools/electron-server-test).
 */
export async function serveInstall(root, request) {
  const url = new URL(request.url);
  const notFound = () => new Response("not found", { status: 404, headers: CORS });

  if (url.pathname === "/manifest.json") {
    if (!root) return notFound();
    // A throw out of a protocol handler reaches the page as a bare "Failed to fetch" and the
    // reason only in the shell's stderr, so the reason is SENT: the load gate prints it.
    try {
      return Response.json(await enumerateInstall(root), { headers: CORS });
    } catch (err) {
      console.warn(`[install] could not list ${root}:`, err);
      return new Response(err?.message ?? String(err), { status: 500, headers: CORS });
    }
  }

  if (url.pathname === "/file") return serveFile(root, url.searchParams.get("path"), request);
  return notFound();
}

/** `/mod?id=<mod>&path=<encoded>`: a file of one of the player's mods. `locate` is the mod store's
 *  (electron/modStore.mjs), and answers with a folder only for a mod on the list. */
export function serveMod(locate, request) {
  const { searchParams } = new URL(request.url);
  return serveFile(locate(searchParams.get("id")), searchParams.get("path"), request, searchParams.get("range"));
}

/** `part` is a range said in the address, `a-b`: a synchronous request (assets/syncRange.ts) sends no header. */
function serveFile(root, rel, request, part = null) {
  const full = root && rel && safeJoin(root, rel);
  if (!full || !existsSync(full) || !statSync(full).isFile()) return new Response("not found", { status: 404, headers: CORS });
  const size = statSync(full).size;
  const headers = { ...CORS, "accept-ranges": "bytes", "content-type": "application/octet-stream" };

  // `bytes=<start>-<end>`, end inclusive, as the fetch Range header spells it.
  const range = /^bytes=(\d+)-(\d*)$/.exec(part ? `bytes=${part}` : request.headers.get("range") ?? "");
  if (range) {
    const start = Number(range[1]);
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { ...CORS, "content-range": `bytes */${size}` } });
    }
    return new Response(Readable.toWeb(createReadStream(full, { start, end })), {
      status: 206,
      headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) },
    });
  }
  return new Response(Readable.toWeb(createReadStream(full)), {
    status: 200,
    headers: { ...headers, "content-length": String(size) },
  });
}
