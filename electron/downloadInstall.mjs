// "Download from a link" on the load gate (issue #496, src/ui/gate.ts): fetch the archive behind a
// link the PLAYER pasted, unpack it, find the Warcraft III folder inside it wherever it is, and
// keep that folder. What the link means is electron/downloadLink.mjs; what counts as a Warcraft
// III folder is the picker's own rule (install.mjs `looksLikeInstall`), never a second one.
//
// Everything happens in ONE staging folder beside where the game will land — same disk, so the
// last step is a rename — and the staging folder goes whatever happens. Nothing downloaded is run.

import { createWriteStream, promises as fsp } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, rename, rm, unlink } from "node:fs/promises";
import { basename, dirname, extname, join, sep } from "node:path";
import { PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { describeRefusal, looksLikeInstall } from "./install.mjs";
import { isArchive, readText, request, resolveLink } from "./downloadLink.mjs";

export const STAGING_PREFIX = ".openwar3-download-";
const WORKER = join(dirname(fileURLToPath(import.meta.url)), "unpackWorker.cjs");
/** Reconnects in a row that bring NOTHING before the download gives up; any progress resets it. */
const TRIES = 6;
/** Archives inside archives (an Internet Archive zip of an item that holds a .rar; a .tar.gz). */
const MAX_DEPTH = 3;
const GAME_EXE = /^(warcraft iii|war3|frozen throne)\.exe$/i;

/** An error no reconnect will change. */
class Final extends Error {}

const gb = (n) => `${(n / 1e9).toFixed(1)} GB`;
const wait = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason ?? new Error("cancelled"));
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason ?? new Error("cancelled")); }, { once: true });
});

/** Refuse early what will not fit. Skipped where Node cannot say (before 18.15: the legacy shell). */
async function checkRoom(dir, need) {
  const s = await fsp.statfs?.(dir).catch(() => null);
  const free = s ? s.bavail * s.bsize : Infinity;
  if (need > free) throw new Final(`There is not enough room there: it needs ${gb(need)} and ${gb(free)} is free.`);
}

/** Why an answer that is not a file is not one, in terms the player can act on. */
async function notAFile(res, host) {
  const page = await readText(res, 256 << 10).catch(() => "");
  if (/quota (?:is |has been )?exceeded|too many users have/i.test(page)) {
    return new Final(`Too many people have downloaded that file from ${host} lately. Try again tomorrow, or use another link.`);
  }
  return new Final(`That link opened a web page instead of a file. Make sure it is public and points at an archive (.zip, .rar, .7z…).`);
}

/** Ask for `source` from `offset` on, and answer only with the file itself: `{ res, total }`. */
async function open(source, offset, signal) {
  const res = await request(source.url, { signal, headers: { range: `bytes=${offset}-` } }).catch((err) => {
    throw !offset && ["ENOTFOUND", "ECONNREFUSED"].includes(err.code) ? new Final(`Could not reach ${source.host}. Check the link and your connection.`) : err;
  });
  const refuse = (err) => { res.body.destroy(); throw err; };
  if (res.status === 509) refuse(new Final(`${source.host} says its download limit is used up. Try again later.`));
  if (res.status !== 200 && res.status !== 206) {
    // A missing or private file stays so; once bytes HAVE come, the same answer is an address that
    // expired, and the next try asks for a fresh one.
    refuse(!offset && [401, 403, 404, 410].includes(res.status)
      ? new Final(`${source.host} does not have that file, or it is not shared publicly (${res.status}).`)
      : new Error(`${source.host} answered with an error (${res.status}).`));
  }
  if (/text\/html/i.test(res.headers["content-type"] ?? "") && !/attachment/i.test(res.headers["content-disposition"] ?? "")) {
    throw await notAFile(res, source.host);
  }
  const whole = Number(/\/(\d+)$/.exec(res.headers["content-range"] ?? "")?.[1]) || 0;
  return { res, resumed: res.status === 206, total: whole || (res.status === 200 && Number(res.headers["content-length"])) || source.size || 0 };
}

/** Resolve a link and make sure a file answers behind it, before the player is asked where to put
 *  the game. Resolves to the source `downloadInstall` takes as `first`. */
export async function checkLink(link, signal) {
  const source = await resolveLink(link, signal);
  const { res, total } = await open(source, 0, signal);
  res.body.destroy();
  return { ...source, size: total, name: source.name || saidName(res) };
}

function saidName(res) {
  const said = /filename="?([^";]+)/i.exec(res.headers["content-disposition"] ?? "")?.[1] ?? basename(new URL(res.url).pathname);
  try { return decodeURIComponent(said); } catch { return said; }
}

/**
 * Fetch `link` into `dir`, resuming where it stopped whenever the connection drops: 2 GB at the
 * Internet Archive's megabyte a second is half an hour, and it does drop. Resolves to the file.
 */
export async function downloadArchive(link, dir, { first, onProgress, signal, retryMs = 1000 }) {
  let source = first;
  let file = null;
  let received = 0;
  let size = 0;
  let misses = 0;
  for (;;) {
    const before = received;
    try {
      source ??= await resolveLink(link, signal);
      const { res, resumed, total } = await open(source, received, signal);
      // A server that ignores `Range`, or a file that is no longer the same length, starts over —
      // and the second kind on the next request, since this one answers from the middle.
      if (received && !resumed) received = 0;
      else if (received && total !== size) { received = 0; res.body.destroy(); throw new Error("The file changed."); }
      size = total;
      if (!file) {
        const ext = extname(source.name || saidName(res));
        file = join(dir, `archive${/^\.\w{1,5}$/.test(ext) ? ext.toLowerCase() : ""}`);
        await checkRoom(dir, size);
      }
      const counter = new PassThrough();
      counter.on("data", (chunk) => { received += chunk.length; });
      const report = () => onProgress?.({ stage: "download", host: source.host, received, total: size });
      const timer = setInterval(report, 250);
      report();
      const from = received;
      try {
        await pipeline([
          res.body,
          ...(source.decipher ? [source.decipher(from)] : []),
          counter,
          createWriteStream(file, from ? { flags: "r+", start: from } : { flags: "w" }),
        ], { signal });
      } finally {
        clearInterval(timer);
        // The counter may have seen bytes the disk never took; the file's own length is the truth.
        received = (await lstat(file).catch(() => null))?.size ?? 0;
      }
      if (size && received < size) throw new Error("The connection dropped.");
      report();
      return file;
    } catch (err) {
      if (signal?.aborted || err instanceof Final || err?.code === "ENOSPC") throw err;
      // A link that never resolved has said why itself (a wrong link, a site's refusal).
      if (!source && !received) throw err;
      misses = received > before ? 0 : misses + 1;
      if (misses >= (received ? TRIES : 3)) throw new Error(`The download stopped at ${gb(received)} and could not be resumed: ${err.message}`);
      source = null;
      await wait(retryMs * 2 ** misses, signal);
    }
  }
}

/** One run of the unpacking thread: a listing without `out`, an extraction with it. */
function sevenZip(archive, out, onWritten, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER, { workerData: { archive, out } });
    const stop = () => void worker.terminate();
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    let result = null;
    worker.on("message", (m) => { if (m.done) result = m; else onWritten?.(m.written); });
    worker.on("error", reject);
    worker.on("exit", () => {
      signal?.removeEventListener("abort", stop);
      if (signal?.aborted) reject(signal.reason ?? new Error("cancelled"));
      else if (result) resolve(result);
      else reject(new Error("The archive could not be unpacked."));
    });
  });
}

const LOCKED = "That archive has a password, so it cannot be opened. Use one without a password.";

/** Unpack all of `archive` into `out`. */
export async function unpack(archive, out, { onProgress, signal } = {}) {
  const wrong = ({ errors }) => (/password/i.test(errors.join("\n")) ? LOCKED : null);
  const listing = await sevenZip(archive, null, null, signal);
  if (listing.encrypted) throw new Error(LOCKED);
  if (listing.code > 1) throw new Error(wrong(listing) ?? "That file is not an archive this can open. It takes .zip, .rar, .7z and the like.");
  await mkdir(out, { recursive: true });
  await checkRoom(out, listing.size);
  const report = (received) => onProgress?.({ stage: "unpack", received: Math.min(received, listing.size), total: listing.size });
  report(0);
  const res = await sevenZip(archive, out, report, signal);
  // 7-Zip refuses a link that points out of the folder and calls the run an error for it. That is
  // the answer we want, not a damaged archive.
  const links = res.errors.filter((l) => /Dangerous link path was ignored/.test(l)).length;
  const counted = Number(/^Sub items Errors: (\d+)/m.exec(res.lines)?.[1]);
  if (res.code > 1 && !(links && links === counted)) throw new Error(wrong(res) ?? "That archive is damaged, or part of it is missing.");
}

/**
 * Everything worth knowing about an unpacked tree, shallowest first: its folders, the archives
 * still in it, and which folders hold the game's exe. Symbolic links are REMOVED on the way — a
 * Warcraft III folder has none, and one is how an archive would reach outside itself — and a
 * folder or file the archive marked unreadable is made readable.
 */
export async function survey(root) {
  const dirs = [];
  const archives = [];
  const withExe = new Set();
  const queue = [root];
  while (queue.length) {
    const dir = queue.shift();
    const { mode } = await lstat(dir);
    if (process.platform !== "win32" && (mode & 0o700) !== 0o700) await chmod(dir, (mode & 0o777) | 0o700);
    dirs.push(dir);
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (!entry.isFile()) await unlink(full);
      else {
        const st = await lstat(full);
        if (process.platform !== "win32" && (st.mode & 0o600) !== 0o600) await chmod(full, (st.mode & 0o777) | 0o600);
        if (GAME_EXE.test(entry.name)) withExe.add(dir);
        if (isArchive(entry.name)) archives.push({ path: full, size: st.size });
      }
    }
  }
  return { dirs, archives: archives.sort((a, b) => b.size - a.size), withExe };
}

/**
 * Find the Warcraft III folder in an unpacked tree: the shallowest folder the picker would take,
 * one with the game's exe in it before one without. Failing that, the archives inside are unpacked
 * in turn, biggest first. `{ path }`, or `{ refused }` for a Warcraft III we do not play, or null.
 */
export async function findInstall(root, opts = {}, depth = 1) {
  const { dirs, archives, withExe } = await survey(root);
  const installs = dirs.filter(looksLikeInstall);
  const path = installs.find((d) => withExe.has(d)) ?? installs[0];
  if (path) return { path };
  // A game folder, but not one we play (Reforged, Reign of Chaos alone): said if nothing better is
  // in there. The exe has to be in it or below it (Reforged's is in `_retail_\\x86_64`), because
  // every Blizzard game has a `.build.info`.
  const holdsExe = (d) => [...withExe].some((e) => e === d || e.startsWith(d + sep));
  const other = dirs.filter(holdsExe).map(describeRefusal).find((r) => r.version || r.reignOfChaos);
  let refused = other ? { refused: other } : null;
  if (depth < MAX_DEPTH) {
    for (const [i, inner] of archives.slice(0, 3).entries()) {
      const out = join(dirname(inner.path), `${STAGING_PREFIX}${depth}-${i}`);
      try {
        await unpack(inner.path, out, opts);
      } catch (err) {
        if (opts.signal?.aborted || err instanceof Final || err.message === LOCKED) throw err;
        continue; // not one we can open: the next may be
      }
      const found = await findInstall(out, opts, depth + 1);
      if (found?.path) return found;
      refused ??= found;
      await rm(out, { recursive: true, force: true });
    }
  }
  return refused;
}

/** A folder of our own beside anything already there: a half-hour download is never thrown away
 *  because "Warcraft III" is taken, and never written over it either. */
async function keep(found, parent) {
  for (let n = 1; ; n++) {
    const target = join(parent, n === 1 ? "Warcraft III" : `Warcraft III (${n})`);
    if (await lstat(target).catch(() => null)) continue;
    // Windows: a virus scanner still reading the new files refuses the rename for a moment.
    for (let tries = 0; ; tries++) {
      try {
        await rename(found, target);
        return target;
      } catch (err) {
        if (tries >= 20 || !["EPERM", "EBUSY", "EACCES"].includes(err.code)) throw err;
        await wait(500);
      }
    }
  }
}

/**
 * The whole of it: download, unpack, find, keep. `first` is `checkLink`'s answer. `{ path }` — a folder in `parent` — or
 * `{ refused }`. Throws, in words for the player, on anything else; a cancel throws too, and the
 * caller knows it by its own signal. `onStaging` is told the folder to clear if the app dies.
 */
export async function downloadInstall(link, parent, { first, onProgress, signal, onStaging, retryMs } = {}) {
  const staging = await mkdtemp(join(parent, STAGING_PREFIX));
  onStaging?.(staging);
  try {
    const archive = await downloadArchive(link, staging, { first, onProgress, signal, retryMs });
    const out = join(staging, "unpacked");
    await unpack(archive, out, { onProgress, signal });
    await unlink(archive); // its bytes are on the disk twice now
    const found = await findInstall(out, { onProgress, signal });
    if (signal?.aborted) throw signal.reason ?? new Error("cancelled");
    if (!found) throw new Error("There is no Warcraft III folder in that download. It has to be a copy of the installed game, not its installer.");
    return found.path ? { path: await keep(found.path, parent) } : found;
  } finally {
    await rm(staging, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
      .then(() => onStaging?.(null), (err) => console.warn(`[download] could not clear ${staging}: ${err.message}`));
  }
}
