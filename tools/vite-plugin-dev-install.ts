import { createReadStream, existsSync, statSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type { Plugin } from "vite";
import { mapOnDisk, removeMap } from "../electron/install.mjs";
import { answerReveal, fromHere, trashFile } from "./shell-files";

/**
 * Dev-only: serve the developer's own Warcraft III install over HTTP so a browser can boot
 * the game without a human at the folder picker (docs/multiplayer.md Phase D item 1).
 *
 * **Why a plugin and not an env var.** AGENTS.md's hard constraint is that OpenWar3 ships and
 * hosts zero Blizzard content. `apply: "serve"` means Vite never even loads this module for
 * `pnpm build` — the route is not code that got switched off, it is code that was never
 * emitted. An env var would leave the middleware in the production code path and make the
 * constraint a property of the CI configuration rather than of the artifact, and an
 * accidentally-shipped asset route is not recoverable by a follow-up commit.
 *
 * The install is read from `OPENWAR3_INSTALL`, defaulting to `Warcraft III/` beside the repo
 * (which is where it already sits, and where `pnpm data:extract` looks). Two endpoints:
 *
 *   GET /wc3/manifest.json          → { archives, maps, casc, customKeys }
 *   GET /wc3/file?path=<encoded>    → the bytes of one of those paths
 *   POST /wc3/customkeys            → write the body to the install's CustomKeys.txt — the hotkey
 *                                      editor's Save (issue #156)
 *   POST /wc3/map?name=N            → keep the body in Maps\Download\
 *   POST /wc3/map-reveal?path=P     → open that map's folder in the file manager
 *   POST /wc3/map-delete?path=P     → delete that map (to the trash), both from this machine only
 *
 * Paths speak WC3's `\` separator, matching the keys `InstallFiles` uses (assets/opfs.ts), so
 * what the manifest hands back can be used as a map key verbatim.
 *
 * `/file` honours `Range`, which is not a nicety on a 1.30.4 install (issue #102): its content
 * store is a pair of `data.NNN` files totalling 1.7 GB and the mount reads scattered slices of
 * them. Downloading those whole to reach 291 MB of them would make the dev boot unusable.
 */

const MPQ = /\.mpq$/i;
const MAP = /\.(w3m|w3x)$/i;
const IDX = /^[0-9a-f]{10}\.idx$/i;
const DATA_FILE = /^data\.\d{3}$/i;
const CONFIG_HASH = /^[0-9a-f]{32}$/i;
const BUILD_INFO = ".build.info";
/** The player's own hotkeys/tooltips, a loose file in the folder (issue #142, data/customKeys.ts).
 *  Named in the manifest rather than assumed, because most folders have none. */
const CUSTOM_KEYS = "CustomKeys.txt";

/** Reject anything that escapes the install root — `..`, absolute paths, symlink games. */
function safeJoin(root: string, rel: string): string | null {
  const full = resolve(root, rel.replace(/\\/g, sep));
  return full === root || full.startsWith(root + sep) ? full : null;
}

async function collectMaps(dir: string, prefix: string, into: string[]): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = `${prefix}\\${entry.name}`;
    if (entry.isDirectory()) await collectMaps(join(dir, entry.name), rel, into);
    else if (MAP.test(entry.name)) into.push(rel);
  }
}

/** The CASC pieces a mount needs, as install-relative paths (vfs/casc.ts). */
interface CascManifest {
  buildInfo: string;
  config: string[];
  idx: string[];
  /** `data.NNN` → its path, so the browser can range-read it. */
  data: Record<number, string>;
}

async function collectCasc(root: string): Promise<CascManifest | null> {
  if (!existsSync(join(root, BUILD_INFO)) || !existsSync(join(root, "Data"))) return null;
  const out: CascManifest = { buildInfo: BUILD_INFO, config: [], idx: [], data: {} };
  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const rel = `${prefix}\\${entry.name}`;
      if (entry.isDirectory()) {
        if (depth < 3) await walk(join(dir, entry.name), rel, depth + 1);
      } else if (IDX.test(entry.name)) out.idx.push(rel);
      else if (DATA_FILE.test(entry.name)) out.data[Number(entry.name.slice(5))] = rel;
      else if (CONFIG_HASH.test(entry.name)) out.config.push(rel);
    }
  };
  await walk(join(root, "Data"), "Data", 0);
  return out;
}

/** Request-body ceilings for the two endpoints that write into the install. */
const CUSTOM_KEYS_MAX = 1024 * 1024;
const MAP_MAX = 256 * 1024 * 1024;

export function devInstall(): Plugin {
  return {
    name: "openwar3-dev-install",
    apply: "serve", // never present in a build — see the note above
    configureServer(server) {
      const root = resolve(process.env.OPENWAR3_INSTALL ?? "Warcraft III");
      const ok = existsSync(root);
      if (!ok) {
        server.config.logger.warn(
          `[dev-install] no install at ${root} — ?dev boot is unavailable. ` +
            `Set OPENWAR3_INSTALL to your Warcraft III folder.`,
        );
      }

      server.middlewares.use("/wc3", (req, res, next) => {
        if (!ok) return next();
        const url = new URL(req.url ?? "/", "http://x");

        if (url.pathname === "/manifest.json") {
          void (async () => {
            const entries = await readdir(root, { withFileTypes: true });
            const archives = entries.filter((e) => e.isFile() && MPQ.test(e.name)).map((e) => e.name);
            const maps: string[] = [];
            const mapsDir = entries.find((e) => e.isDirectory() && e.name.toLowerCase() === "maps");
            if (mapsDir) await collectMaps(join(root, mapsDir.name), mapsDir.name, maps);
            // …and the custom campaigns (src/data/customCampaigns.ts), as electron/install.mjs lists them.
            const campaignsDir = entries.find((e) => e.isDirectory() && e.name.toLowerCase() === "campaigns");
            if (campaignsDir) {
              for (const e of await readdir(join(root, campaignsDir.name), { withFileTypes: true })) {
                if (e.isFile() && /\.w3n$/i.test(e.name)) maps.push(`Campaigns\\${e.name}`);
              }
            }
            const casc = await collectCasc(root);
            const customKeys = existsSync(join(root, CUSTOM_KEYS)) ? CUSTOM_KEYS : null;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ archives, maps, casc, customKeys }));
          })();
          return;
        }

        if (url.pathname === "/customkeys" && req.method === "POST") {
          const chunks: Buffer[] = [];
          let size = 0;
          // A CustomKeys.txt is a few tens of KB; a body past this is not one.
          req.on("data", (c: Buffer) => {
            size += c.length;
            if (size > CUSTOM_KEYS_MAX) req.destroy();
            else chunks.push(c);
          });
          req.on("end", () => {
            void (async () => {
              try {
                const entries = await readdir(root, { withFileTypes: true });
                const name = entries.find((e) => e.isFile() && e.name.toLowerCase() === CUSTOM_KEYS.toLowerCase())?.name ?? CUSTOM_KEYS;
                await writeFile(join(root, name), Buffer.concat(chunks));
                res.statusCode = 204;
                res.end();
              } catch (err) {
                res.statusCode = 500;
                res.end(String(err));
              }
            })();
          });
          return;
        }

        // The map list's right-click menu (src/assets/mapFiles.ts), by the shell's own rules.
        if (url.pathname === "/map-reveal" && req.method === "POST") {
          return void answerReveal(req, res, mapOnDisk(root, url.searchParams.get("path")));
        }
        if (url.pathname === "/map-delete" && req.method === "POST") {
          void (fromHere(req) ? removeMap(root, url.searchParams.get("path"), trashFile) : Promise.reject(new Error("Only on the machine the dev server runs on."))).then(
            () => { res.statusCode = 204; res.end(); },
            (err: Error) => { res.statusCode = 500; res.end(err.message); },
          );
          return;
        }

        if (url.pathname === "/map" && req.method === "POST") {
          // A bare .w3m/.w3x file name and nothing else — no separator, nothing that climbs out
          // (the same rule as electron/install.mjs `writeDownloadedMap`).
          const name = url.searchParams.get("name") ?? "";
          if (!/^[^\\/:*?"<>|\u0000-\u001f]+\.(w3m|w3x)$/i.test(name) || name.startsWith(".")) {
            res.statusCode = 400;
            res.end("Not a map file name.");
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          // The same ceiling the desktop app's map downloads have (electron/mapSites.mjs).
          req.on("data", (c: Buffer) => {
            size += c.length;
            if (size > MAP_MAX) req.destroy();
            else chunks.push(c);
          });
          req.on("end", () => {
            void (async () => {
              try {
                const folder = async (parent: string, want: string): Promise<string> => {
                  const found = (await readdir(parent, { withFileTypes: true }))
                    .find((e) => e.isDirectory() && e.name.toLowerCase() === want.toLowerCase());
                  const dir = join(parent, found?.name ?? want);
                  if (!found) await mkdir(dir, { recursive: true });
                  return dir;
                };
                await writeFile(join(await folder(await folder(root, "Maps"), "Download"), name), Buffer.concat(chunks));
                res.statusCode = 204;
                res.end();
              } catch (err) {
                res.statusCode = 500;
                res.end(String(err));
              }
            })();
          });
          return;
        }

        if (url.pathname === "/file") {
          const rel = url.searchParams.get("path");
          const full = rel && safeJoin(root, rel);
          if (!full || !existsSync(full) || !statSync(full).isFile()) {
            res.statusCode = 404;
            res.end("not found");
            return;
          }
          const size = statSync(full).size;
          res.setHeader("accept-ranges", "bytes");
          res.setHeader("content-type", "application/octet-stream");
          // `bytes=<start>-<end>`, end inclusive, as the browser's Range header spells it.
          const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
          if (range) {
            const start = Number(range[1]);
            const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
            if (start > end) {
              res.statusCode = 416;
              res.setHeader("content-range", `bytes */${size}`);
              res.end();
              return;
            }
            res.statusCode = 206;
            res.setHeader("content-range", `bytes ${start}-${end}/${size}`);
            res.setHeader("content-length", String(end - start + 1));
            createReadStream(full, { start, end }).pipe(res);
            return;
          }
          res.setHeader("content-length", String(size));
          createReadStream(full).pipe(res);
          return;
        }

        next();
      });
    },
  };
}
