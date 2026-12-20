import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import type { Plugin } from "vite";

/**
 * Dev: a folder of WARCRAFT III replays (.w3g) for the translation layer (src/w3g/, issue
 * #459) to re-enact — `?dev&w3g=<name>`. Read from `OPENWAR3_W3G`, defaulting to the repo's own
 * `.w3g/` (gitignored: a replay is somebody's match and is never committed). Read-only, and a
 * build has no endpoint at all (`apply: "serve"`).
 *
 *   GET /w3g/list             → ["1v1/6b15c5b529….w3g", …]   every .w3g under the folder
 *   GET /w3g/file?name=N      → <bytes>                     one of them, by that relative path
 *                                                           (or the `.w3ga` beside it: docs/w3ga.md)
 */
export function w3gReplays(): Plugin {
  return {
    name: "openwar3-w3g",
    apply: "serve",
    configureServer(server) {
      const root = resolve(process.env.OPENWAR3_W3G ?? join(server.config.root ?? process.cwd(), ".w3g"));
      const walk = async (dir: string, out: string[]): Promise<void> => {
        for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
          const p = join(dir, e.name);
          if (e.isDirectory()) await walk(p, out);
          else if (e.name.toLowerCase().endsWith(".w3g")) out.push(relative(root, p).split(sep).join("/"));
        }
      };
      server.middlewares.use("/w3g", (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://x");
        if (req.method !== "GET") return next();
        if (url.pathname === "/list") {
          const out: string[] = [];
          void walk(root, out).then(() => {
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify(out.sort()));
          });
          return;
        }
        if (url.pathname === "/file") {
          const name = url.searchParams.get("name") ?? "";
          const path = resolve(root, name);
          // Nothing outside the folder, whatever the name says.
          if (!path.startsWith(root + sep) || !/\.w3ga?$/.test(path.toLowerCase())) {
            res.statusCode = 400;
            return res.end();
          }
          void readFile(path).then(
            (bytes) => {
              res.setHeader("content-type", "application/octet-stream");
              res.end(bytes);
            },
            () => {
              res.statusCode = 404;
              res.end();
            },
          );
          return;
        }
        return next();
      });
    },
  };
}
