import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";

// "Open file location" and the trash for `pnpm dev` (src/assets/mapFiles.ts). The desktop app has
// Electron's `shell.showItemInFolder` and `trashItem`; the dev server has no Electron, so this asks
// the same things of the same programs. It opens a window on the machine the SERVER runs on, so a tester on
// another machine (`pnpm dev --host`) is refused.

const run = (cmd: string, args: string[]): Promise<boolean> =>
  new Promise((done) => {
    const p = spawn(cmd, args, { stdio: "ignore" });
    p.on("error", () => done(false));
    p.on("exit", (code) => done(code === 0));
  });

async function reveal(file: string): Promise<void> {
  if (process.platform === "win32") return void (await run("explorer.exe", [`/select,${file}`])); // exits 1 even when it opened
  if (process.platform === "darwin") return void (await run("open", ["-R", file]));
  const shown = await run("gdbus", [
    "call", "--session", "--dest", "org.freedesktop.FileManager1", "--object-path", "/org/freedesktop/FileManager1",
    "--method", "org.freedesktop.FileManager1.ShowItems", JSON.stringify([pathToFileURL(file).href]), "",
  ]);
  if (!shown && !(await run("xdg-open", [dirname(file)]))) throw new Error("No file manager answered.");
}

/** Is the page on THIS machine? */
export function fromHere(req: IncomingMessage): boolean {
  return /^(::1$|(::ffff:)?127\.)/.test(req.socket.remoteAddress ?? "");
}

/** The desktop's trash, by `gio` — Linux alone; `removeMap` (electron/install.mjs) deletes the file
 *  outright where this says no. */
export async function trashFile(file: string): Promise<void> {
  if (!(await run("gio", ["trash", file]))) throw new Error("gio trash refused");
}

/** Answer one "open file location" request for `file` (null: not a file the page may name). */
export async function answerReveal(req: IncomingMessage, res: ServerResponse, file: string | null): Promise<void> {
  try {
    if (!fromHere(req)) throw new Error("Only on the machine the dev server runs on.");
    if (!file || !existsSync(file)) throw new Error("The file is no longer there.");
    await reveal(file);
    res.statusCode = 204;
    res.end();
  } catch (err) {
    res.statusCode = 500;
    res.end((err as Error).message);
  }
}
