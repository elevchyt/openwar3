/**
 * `pnpm app:lan` — two small desktop-app windows side by side, for testing multiplayer on one
 * machine (docs/multiplayer.md "Two windows on one machine"). Needs a `pnpm build`, as `pnpm app`.
 *
 *   pnpm app:lan                    # 100 ms of simulated ping
 *   pnpm app:lan 250                # …250 ms; 0 is none
 *   pnpm app:lan 100 --memory=8     # each window closed past 8 GB instead of 5
 *   pnpm app:lan 100 --debug-port=9700   # DevTools on 9701 and 9702; any other flag is Electron's
 *
 * Each window is the REAL shell (electron/main.mjs) in a data folder of its own, `.lan-test/player1`
 * and `player2`, so neither closes the other and the developer's own game is not touched. Delete
 * `.lan-test/` to start afresh. Closing this command (Ctrl-C) closes both.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const args = process.argv.slice(2);
const take = (name, otherwise) => {
  const i = args.findIndex((a) => a.startsWith(`--${name}=`));
  return i < 0 ? otherwise : Number(args.splice(i, 1)[0].split("=")[1]);
};
const ping = /^\d+$/.test(args[0] ?? "") ? Number(args.shift()) : 100;
const memory = take("memory", 5);
const debugPort = take("debug-port", 0);

if (!existsSync(join(root, "dist", "index.html"))) {
  console.error("There is no build to open yet: run `pnpm build` first.");
  process.exit(1);
}

/** On Linux the kernel holds the limit as well, however fast a window grows; elsewhere the window's
 *  own watch (window.mjs) is the limit. */
const scoped = process.platform === "linux" && spawnSync("systemd-run", ["--user", "--scope", "-q", "true"], { stdio: "ignore" }).status === 0;
const cage = scoped ? ["systemd-run", "--user", "--scope", "-q", "-p", `MemoryMax=${memory}G`] : [];
const electron = createRequire(import.meta.url)("electron");
const install = process.env.OPENWAR3_INSTALL ?? join(root, "Warcraft III");

const open = new Set();
function start(player, onServing) {
  const [command, ...rest] = [...cage, electron, join(here, "window.mjs"), ...args, ...(debugPort ? [`--remote-debugging-port=${debugPort + player}`] : [])];
  const child = spawn(command, rest, {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...(existsSync(install) ? { OPENWAR3_INSTALL: install } : {}), OW3_LAN_TEST: JSON.stringify({ player, ping, memory, data: join(root, ".lan-test", `player${player}`) }) },
  });
  open.add(child);
  for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    let rest = "";
    from.setEncoding("utf8").on("data", (text) => {
      const lines = (rest + text).split("\n");
      rest = lines.pop();
      for (const line of lines) {
        if (line.trim()) to.write(`[player ${player}] ${line}\n`);
        if (line.includes("serving on")) { onServing?.(); onServing = undefined; }
      }
    });
  }
  child.on("exit", () => {
    open.delete(child);
    onServing?.(); // it never came up: the other is still worth having
    if (!open.size) process.exit(0);
  });
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { for (const child of open) child.kill("SIGTERM"); });

// The first must hold its port before the second asks for one.
start(1, () => start(2));
