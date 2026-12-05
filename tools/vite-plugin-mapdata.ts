import { join, resolve } from "node:path";
import type { Plugin } from "vite";
// The same store the desktop shell reads and writes through (electron/mapDataStore.mjs).
import { createMapDataStore, MAP_DATA_MAX_FILE } from "../electron/mapDataStore.mjs";

/**
 * Dev: the PRELOAD FILES folder (issue #448, src/game/preloadFiles.ts) — the repo's own
 * `.mapdata/` (gitignored), standing in for the data folder's `CustomMapData/`. A build has no
 * endpoint (`apply: "serve"`); a shipped game keeps its files through the desktop shell
 * (electron/main.mjs, `ow3native.mapData`).
 *
 *   GET  /mapdata/all               → [{ path, b64 }]   every file, for a game to start from
 *   POST /mapdata/write?path=P  <bytes> → { ok }        writes P below the folder
 */
export function mapData(): Plugin {
  return {
    name: "openwar3-mapdata",
    apply: "serve",
    configureServer(server) {
      const root = resolve(server.config.root ?? process.cwd());
      const store = createMapDataStore(join(root, ".mapdata"), {
        warn: (msg: string) => server.config.logger.warn(`[mapdata] ${msg}`),
      });
      server.middlewares.use("/mapdata", (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://x");
        const json = (code: number, out: unknown): void => {
          res.statusCode = code;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(out));
        };
        if (req.method === "GET" && url.pathname === "/all") {
          return json(200, store.all().map((f) => ({ path: f.path, b64: Buffer.from(f.bytes).toString("base64") })));
        }
        if (req.method === "POST" && url.pathname === "/write") {
          const path = url.searchParams.get("path") ?? "";
          const chunks: Buffer[] = [];
          let size = 0;
          req.on("data", (c: Buffer) => {
            size += c.length;
            if (size > MAP_DATA_MAX_FILE) req.destroy();
            else chunks.push(c);
          });
          req.on("end", () => {
            const ok = store.write(path, Buffer.concat(chunks));
            if (ok) server.config.logger.info(`[mapdata] .mapdata/${path} (${size} bytes)`);
            json(ok ? 200 : 400, { ok });
          });
          return;
        }
        return next();
      });
    },
  };
}
