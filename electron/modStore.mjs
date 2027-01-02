// The MODS folder's one writer (Options → Mods, src/ui/modsPanel.ts): `mods/` in the data folder,
// beside `replays/` and `saves/`. The player's Warcraft III folder is never touched.
//
//   mods/mods.json       the order, highest priority first, and which are on: [{ id, enabled }]
//   mods/<id>/mod.json   what it is: { title, file, from, about, added }
//   mods/<id>/files/     its files, laid out as the game's own are (`Units\…`, `Textures\…`, *.mpq)
//
// A link goes through the load gate's own downloader (downloadLink.mjs, downloadInstall.mjs), so it
// takes the same hosts, resumes the same way and says the same things when it cannot. What differs
// is only what is looked for in the archive: the folder the mod's game files start in, whatever it
// was wrapped in. A mod is DATA here: programs in it are deleted unrun, a launcher's included.
//
// The game reads the ones that are on through `started` and the install scheme's `/mod` route
// (electron/install.mjs `serveMod`), and lays them over the install (src/vfs/mods.ts). An MPQ inside
// a mod is read as files of the mod's own, unless it is a whole GAME (mpqPeek.mjs): that one is
// played from the main menu's switcher instead (src/vfs/gameMod.ts), one at a time.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, open, readdir, rename, rm, unlink } from "node:fs/promises";
import { basename, dirname, extname, join, relative } from "node:path";
import { randomBytes } from "node:crypto";
import { isArchive } from "./downloadLink.mjs";
import { checkLink, downloadArchive, survey, unpack } from "./downloadInstall.mjs";
import { peekMpq } from "./mpqPeek.mjs";

const STAGING = ".importing-";
/** Where a pack with no game folders goes: its files are known by name alone (src/vfs/mods.ts). */
const LOOSE = "_loose";
/** The folders the game's own files start in (lower case): what tells a mod's root from its wrapper. */
const GAME_DIRS = new Set([
  "abilities", "buildings", "campaigns", "doodads", "environment", "font", "fonts", "maps", "movies", "objects",
  "replaceabletextures", "scripts", "sharedmodels", "sound", "splats", "terrainart", "textures", "ui", "units",
  "war3.w3mod", "_hd.w3mod", "_locales", "melee_v0", "custom_v0", "custom_v1",
]);
const GAME_FILE = /\.(mdx|mdl|blp|dds|tga|wav|mp3|flac|slk|fdf|w3x|w3m|w3n|mpq)$/i;
/** What a model names with no folder at all: a texture at the top of the mod is at the top of the game. */
const ROOT_ART = /\.(mdx|blp|dds|tga)$/i;
const PROGRAM = /\.(exe|dll|msi|com|bat|cmd|ps1|vbs|scr|reg|lnk|sh|asi|mix)$/i;
/** Archives inside the archive that are opened when it holds no game files itself (a mod in parts). */
const MAX_INNER = 40;
const README_BYTES = 4000;
const MAX_PAGE = 1 << 20;

/** An MPQ whatever it is called: some mods ship theirs with no extension at all. */
async function isMpq(path) {
  if (/\.mpq$/i.test(path)) return true;
  if (extname(path)) return false;
  const f = await open(path, "r");
  try {
    const head = Buffer.alloc(4);
    await f.read(head, 0, 4, 0);
    return head.equals(Buffer.from("MPQ\x1a", "latin1"));
  } finally {
    await f.close();
  }
}

/** Move `from`'s tree into `to`, keeping what is already there. */
async function merge(from, to) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const a = join(from, entry.name);
    const b = join(to, entry.name);
    if (!(await lstat(b).catch(() => null))) await rename(a, b);
    else if (entry.isDirectory()) await merge(a, b);
  }
}

/** The mod's own words about itself: the first readme in it, when it is text we can read. */
async function readmeIn(dirs) {
  for (const dir of dirs) {
    const name = (await readdir(dir)).find((n) => /^(read[ _-]?me|about|description)\b.*\.(txt|md)$/i.test(n));
    if (!name) continue;
    const f = await open(join(dir, name), "r");
    try {
      const { buffer, bytesRead } = await f.read(Buffer.alloc(README_BYTES), 0, README_BYTES, 0);
      const text = buffer.subarray(0, bytesRead).toString("utf8").replace(/^\ufeff/, "").replace(/\ufffd{1,3}$/, "");
      if (!/[\ufffd\0]/.test(text)) return text.replace(/\r\n?/g, "\n").trim(); // else: some other encoding
    } finally {
      await f.close();
    }
  }
  return "";
}

const depthOf = (root, dir) => (dir === root ? 0 : relative(root, dir).split(/[\\/]/).length);

/** The folders of an unpacked tree that hold a mod: every one at the shallowest depth with a game
 *  folder or an MPQ in it; failing that, the shallowest that holds loose game files. */
async function modRoots(root, dirs) {
  const found = [];
  let loose = null;
  for (const dir of dirs) {
    if (found.length && depthOf(root, dir) > depthOf(root, found[0])) break; // `dirs` is shallowest first
    const entries = await readdir(dir, { withFileTypes: true });
    let hit = entries.some((e) => e.isDirectory() && GAME_DIRS.has(e.name.toLowerCase()));
    for (const e of entries) hit ||= e.isFile() && (await isMpq(join(dir, e.name)));
    if (hit) found.push(dir);
    else if (!loose && entries.some((e) => e.isFile() && GAME_FILE.test(e.name))) loose = dir;
  }
  return { roots: found.length ? found : loose ? [loose] : [], loose: !found.length };
}

/** Put the files of a pack where its readme says a map would import them: "Roof_HD.blp => Textures/Roof_HD.blp"
 *  in the page Hive packs with every model. A readme speaks for the files beside it. */
async function placeByReadme(root, dirs, files) {
  for (const dir of dirs) {
    if (relative(root, dir).startsWith("..")) continue;
    const page = (await readdir(dir)).find((n) => /^readme\.html?$/i.test(n));
    if (!page || (await lstat(join(dir, page))).size > MAX_PAGE) continue;
    const text = readFileSync(join(dir, page), "utf8").replace(/<[^>]*>/g, "\n").replace(/&gt;/g, ">").replace(/&#0?39;/g, "'").replace(/&amp;/g, "&");
    for (const [, name, to] of text.matchAll(/([^\n\\/]+?)\s*=>\s*([^\n]+)/g)) {
      const parts = to.trim().split(/[\\/]/);
      if (!GAME_FILE.test(name) || parts.length < 2 || !GAME_DIRS.has(parts[0].toLowerCase()) || parts.some((p) => !p || /^\.+$|[:*?"<>|]/.test(p))) continue;
      const from = join(dir, name.trim());
      const at = join(files, ...parts);
      if (!(await lstat(from).catch(() => null))?.isFile() || (await lstat(at).catch(() => null))) continue;
      await mkdir(dirname(at), { recursive: true });
      await rename(from, at);
    }
  }
}

/** Take the mod out of the unpacked `root` and into `files`. Its readme's text, or null when there is no mod in it. */
async function collect(root, files, opts, depth = 0) {
  const { dirs, archives } = await survey(root);
  const { roots, loose } = await modRoots(root, dirs);
  if (!roots.length) {
    if (depth) return null;
    let about = null;
    for (const [i, inner] of archives.slice(0, MAX_INNER).entries()) {
      const out = join(dirname(inner.path), `${STAGING}${i}`);
      await unpack(inner.path, out, opts);
      const said = await collect(out, files, opts, depth + 1);
      about = about || said;
    }
    return about;
  }
  for (const dir of dirs) {
    for (const e of await readdir(dir, { withFileTypes: true })) if (e.isFile() && PROGRAM.test(e.name)) await unlink(join(dir, e.name));
  }
  const about = await readmeIn(dirs);
  if (loose) await placeByReadme(roots[0], dirs, files);
  for (const dir of roots) await merge(dir, loose ? join(files, LOOSE) : files);
  return about;
}

/** Of one archive shipped in several languages, each in a folder of its own beside the first, the
 *  English one: it is the language the rest of the game's text is likeliest to be in. */
function oneLanguage(archives) {
  const nameOf = (a) => basename(a.path).toLowerCase();
  return archives.filter((a) => {
    const twins = archives.filter((o) => nameOf(o) === nameOf(a));
    return a === (twins.find((o) => /english|\beng?\b/i.test(dirname(o.path))) ?? twins[0]);
  });
}

/** Every file under `dir`: how many, how big, and the game paths two mods can clash on. A file at
 *  the root is art (`ROOT_ART`), or else a readme or an archive, which have no game path. `paths`: in lower case → as the disk has it.
 *  `archives`: the MPQs to read. `game`: one of them is a whole game. `locked`: one says it is an MPQ and is not. */
async function measure(dir) {
  const paths = new Map();
  let archives = [];
  let locked = false;
  let files = 0;
  let bytes = 0;
  const queue = [dir];
  while (queue.length) {
    const at = queue.shift();
    for (const e of await readdir(at, { withFileTypes: true })) {
      const full = join(at, e.name);
      if (e.isDirectory()) { queue.push(full); continue; }
      files++;
      const { size } = await lstat(full);
      bytes += size;
      const path = relative(dir, full).replace(/\\/g, "/");
      if (await isMpq(full)) {
        const mpq = await peekMpq(full);
        if (mpq) archives.push({ path, size, game: mpq.game });
        else locked = true;
      } else if (at !== dir || ROOT_ART.test(e.name)) paths.set(path.toLowerCase(), path);
    }
  }
  archives = oneLanguage(archives);
  return { files, bytes, paths, archives, game: archives.some((a) => a.game), locked };
}

const readJson = (file) => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; } };

export function createModStore(dir, { warn = () => {} } = {}) {
  const orderFile = join(dir, "mods.json");
  /** id → what `measure` said. A mod's files never change once it is in. */
  const measured = new Map();

  // An import the app died in the middle of.
  try {
    for (const name of readdirSync(dir)) if (name.startsWith(STAGING)) rmSync(join(dir, name), { recursive: true, force: true });
  } catch { /* no folder yet */ }

  /** The mods that are really there, in the saved order; one the file does not know goes last. */
  const rows = () => {
    let ids = [];
    try {
      ids = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(dir, e.name, "mod.json"))).map((e) => e.name);
    } catch { /* no folder yet */ }
    const saved = readJson(orderFile);
    const known = (Array.isArray(saved) ? saved : []).filter((r) => ids.includes(r?.id)).map((r) => ({ id: r.id, enabled: r.enabled !== false }));
    return [...known, ...ids.filter((id) => !known.some((r) => r.id === id)).map((id) => ({ id, enabled: true }))];
  };
  const write = (next) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${orderFile}.part`, JSON.stringify(next, null, 2));
    renameSync(`${orderFile}.part`, orderFile);
  };

  const sizeUp = async (id) => {
    if (!measured.has(id)) measured.set(id, await measure(join(dir, id, "files")).catch(() => ({ files: 0, bytes: 0, paths: new Map(), archives: [], game: false, locked: false })));
    return measured.get(id);
  };

  /** Run `fill(staging)` → the folders it unpacked, and keep the mod found in them. */
  async function add(about, fill, { onProgress, signal } = {}) {
    mkdirSync(dir, { recursive: true });
    const staging = await mkdtemp(join(dir, STAGING));
    try {
      const { trees, file } = await fill(staging);
      const mod = join(staging, "mod");
      const files = join(mod, "files");
      let words = null;
      for (const tree of trees) {
        const said = await collect(tree, files, { onProgress, signal });
        words = words || said;
      }
      if (signal?.aborted) throw signal.reason ?? new Error("cancelled");
      if (words === null) throw new Error("There are no Warcraft III files in that download. If it is an installer, install it somewhere and import its files.");
      writeFileSync(join(mod, "mod.json"), JSON.stringify({ ...about, about: words, file: file ?? "", added: new Date().toISOString() }, null, 2));
      const id = randomBytes(6).toString("hex");
      const next = rows();
      await rename(mod, join(dir, id));
      write([{ id, enabled: true }, ...next]); // on top: it is the one the player wants to see
      return id;
    } finally {
      await rm(staging, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch((err) => warn(`could not clear ${staging}: ${err.message}`));
    }
  }
  const unpacked = async (archive, staging, i, opts) => {
    const out = join(staging, `tree${i}`);
    await unpack(archive, out, opts);
    return out;
  };

  return {
    dir,

    /** The list, highest priority first. `shares` is how many game paths a mod has in common with another. */
    async list() {
      const out = [];
      for (const { id, enabled } of rows()) {
        const about = readJson(join(dir, id, "mod.json")) ?? {};
        const { files, bytes, paths, game, locked } = await sizeUp(id);
        const shares = {};
        for (const other of out) {
          let n = 0;
          for (const p of measured.get(other.id).paths.keys()) if (paths.has(p)) n++;
          if (n) shares[other.id] = n;
        }
        out.push({ id, enabled, title: String(about.title ?? ""), file: String(about.file ?? ""), from: String(about.from ?? ""), about: String(about.about ?? ""), files, bytes, shares, game, locked });
      }
      return out;
    },

    /** What the game reads (src/vfs/mods.ts): the mods that are on, in order, and their files. */
    async started() {
      const out = [];
      for (const { id, enabled } of rows()) {
        if (!enabled) continue;
        const about = readJson(join(dir, id, "mod.json")) ?? {};
        const { paths, archives, game } = await sizeUp(id);
        out.push({ id, title: String(about.title || about.file || ""), paths: [...paths.values()], archives: archives.map(({ path, size }) => ({ path, size })), game });
      }
      return out;
    },

    /** Save the order and the switches. Only mods that are there count, and none is lost by leaving it out. */
    arrange(next) {
      const now = rows();
      const wanted = (Array.isArray(next) ? next : []).filter((r, i, all) => now.some((n) => n.id === r?.id) && all.findIndex((o) => o?.id === r.id) === i);
      write([...wanted.map((r) => ({ id: r.id, enabled: r.enabled !== false })), ...now.filter((n) => !wanted.some((r) => r.id === n.id))]);
    },

    /** Where a mod's files are, or null when it is not on the list ("Open file location"). */
    locate: (id) => (rows().some((r) => r.id === id) ? join(dir, id, "files") : null),

    async remove(id) {
      if (!rows().some((r) => r.id === id)) return false;
      await rm(join(dir, id), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      measured.delete(id);
      write(rows());
      return true;
    },

    /** The archive behind a link. */
    importLink: (link, { title, from }, opts = {}) => add({ title, from }, async (staging) => {
      const first = await checkLink(link, opts.signal);
      const archive = await downloadArchive(link, staging, { ...opts, first });
      return { trees: [await unpacked(archive, staging, 0, opts)], file: first.name };
    }, opts),

    /** A download that arrives some other way: `fetchTo(staging)` resolves to `{ path, name }`, or null if there was none. */
    async importFetched(fetchTo, { title, from }, opts = {}) {
      const NONE = new Error("nothing was downloaded");
      try {
        return await add({ title, from }, async (staging) => {
          const got = await fetchTo(staging);
          if (!got) throw NONE;
          return { trees: [await unpacked(got.path, staging, 0, opts)], file: got.name };
        }, opts);
      } catch (err) {
        if (err === NONE) return null;
        throw err;
      }
    },

    /** Files from this computer, as ONE mod: archives are unpacked, anything else is taken as it is. */
    importFiles: (paths, { title }, opts = {}) => add({ title, from: "" }, async (staging) => {
      const trees = [];
      const loose = join(staging, "loose");
      for (const [i, path] of paths.entries()) {
        if (isArchive(basename(path))) trees.push(await unpacked(path, staging, i, opts));
        else {
          await mkdir(loose, { recursive: true });
          await copyFile(path, join(loose, basename(path)));
          if (!trees.includes(loose)) trees.push(loose);
        }
      }
      return { trees, file: basename(paths[0]) };
    }, opts),
  };
}
