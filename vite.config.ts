import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { devInstall } from "./tools/vite-plugin-dev-install";
import { sameOriginWrites } from "./tools/vite-plugin-same-origin";
import { mapSiteProxy } from "./tools/vite-plugin-mapsite-proxy";
import { matchLog } from "./tools/vite-plugin-match-log";
import { perfLog, perfLogDefines } from "./tools/vite-plugin-perf-log";
import { relay } from "./tools/vite-plugin-relay";
import { replays } from "./tools/vite-plugin-replays";
import { saves } from "./tools/vite-plugin-saves";
import { w3gReplays } from "./tools/vite-plugin-w3g";
import { mapData } from "./tools/vite-plugin-mapdata";
import { simFingerprint } from "./tools/sim-fingerprint.mjs";

// Static build, engine code only — no assets are ever bundled or hosted (see plan §0, §8).
//
// `devInstall` serves the developer's own Warcraft III folder to a `?dev` boot so the game can
// be driven without a human at the folder picker. It carries `apply: "serve"`, so Vite never
// loads it for `pnpm build` — the asset route is not disabled in production, it is absent from
// it. See the plugin's own header for why that distinction is the one that matters.
//
// `perfLog` is the other `apply: "serve"` plugin, and exists for the same reason in reverse: a
// browser cannot append to a file in the project, so a match's performance log needs the dev
// server to write it. It owns `.logs/` (gitignored) and is opt-in — `pnpm dev:log`.
//
// `matchLog` writes every match's plain-text record into the same `.logs/` — ALWAYS, not opt-in:
// it costs a line a game-second. A shipped game writes through the desktop shell instead
// (electron/logStore.mjs is the one writer both use; docs/match-log.md).
//
// `relay` is the third, and the reason LAN play is one process: it mounts the socket-free relay
// core on the dev server's own port at `/relay`, so `pnpm dev --host` is the whole of hosting a
// LAN game. `server/relay.mjs` stays the standalone artifact that deploys to a cloud box.
//
// `mapSiteProxy` is the fourth: the map list's download panel reaches EpicWar through it
// (src/ui/mapSites.ts), under the allow-list the desktop app's main process uses too (electron/mapSites.mjs).
//
// Its `define`s, though, are declared HERE and unconditionally, OUTSIDE the serve-only plugin:
// a build has no flag, and the client's `__OW3_PERF_MS__` must fold to the constant 0 rather
// than survive as an undefined free identifier. See src/dev/perfLog.ts.
// The version the game PRINTS, taken from the one thing that already decides it: package.json,
// which is also what electron-builder stamps the artifact with and what the updater compares
// against. A second copy in the source would be a second answer to "which version is this", and
// the day they differ the one on screen is the one nobody trusts.
const version = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version as string;

// What a REPLAY is stamped with beside the version (issue #158, src/game/replay.ts): the commit
// the build was cut from, and the sim fingerprint that says whether two builds play each other's
// replays (tools/sim-fingerprint.mjs). Both are read once, when the config is: a dev server's
// fingerprint is the tree's as it stood at start-up.
const root = fileURLToPath(new URL(".", import.meta.url));
const commit = (() => {
  try {
    return execSync("git rev-parse --short HEAD", { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return ""; // a source archive with no repository around it
  }
})();
const fingerprint = simFingerprint(root);

export default defineConfig({
  plugins: [sameOriginWrites(), devInstall(), mapSiteProxy(), perfLog(), matchLog(), replays(), saves(), w3gReplays(), mapData(), relay()],
  define: {
    ...perfLogDefines(),
    __OW3_VERSION__: JSON.stringify(version),
    __OW3_COMMIT__: JSON.stringify(commit),
    __OW3_SIM_FINGERPRINT__: JSON.stringify(fingerprint),
  },
  server: {
    port: 5173,
    // Cross-origin ISOLATION, so Voice Control's recogniser may use threads (SharedArrayBuffer):
    // single-threaded, Whisper took ~4.7 s to answer a two-second command. `credentialless` rather
    // than `require-corp`, so a cross-origin fetch that sends no CORP header still loads.
    headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "credentialless" },
  },
  // A profiling build (OW3_PERF_CONSOLE, src/dev/perfLog.ts) keeps its names, so a phone's profile reads.
  build: {
    target: "es2022",
    outDir: "dist",
    ...(process.env.OW3_PERF_CONSOLE ? { minify: false } : {}),
    // Two pages: the game, and the headless test tool's window (docs/headless-tests.md), which
    // the desktop app opens with `--test-lab` and nothing else links to.
    rollupOptions: {
      input: { main: fileURLToPath(new URL("./index.html", import.meta.url)), "headless-tests": fileURLToPath(new URL("./headless-tests.html", import.meta.url)) },
    },
  },
  // Voice Control's recogniser runs in a MODULE worker (src/voice/whisperWorker.ts) that code-
  // splits transformers.js; the default "iife" worker format cannot.
  worker: { format: "es" },
  // transformers.js and onnxruntime-web ship their own WebAssembly glue; pre-bundling them breaks
  // the relative paths that glue resolves at runtime.
  optimizeDeps: { exclude: ["@huggingface/transformers", "onnxruntime-web"] },
});
