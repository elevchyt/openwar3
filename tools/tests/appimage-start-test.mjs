// What an AppImage starts when it starts itself again, and when an update has put a new one in its
// place (electron/appImage.mjs). NixOS unpacks the AppImage for us, and the packed file cannot run
// inside its sandbox.
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { restartProgram, startPacked } from "../../electron/appImage.mjs";

let failed = 0;
const ok = (name, cond) => {
  console.log(`  ${cond ? "ok  " : "FAIL"}  ${name}`);
  if (!cond) failed++;
};

const APPIMAGE = "/home/p/OpenWar3-1.0.0.AppImage";
const NEW = "/home/p/OpenWar3-1.0.1.AppImage";
const MOUNTED = "/tmp/.mount_OpenWaXyZ123/openwar3";
const UNPACKED = "/home/p/.cache/appimage-run/44d39b5d/openwar3";
const RUNNER = "/usr/bin/appimage-exec.sh";

console.log("this app again");
const program = (execPath, env = { APPIMAGE }) => restartProgram({ env, execPath });
ok("an AppImage running from its own mount: the file", program(MOUNTED) === APPIMAGE);
ok("…or from the runtime's temporary unpacking", program("/tmp/appimage_extracted_0a1b2c/openwar3") === APPIMAGE);
ok("one NixOS's appimage-run unpacked: our own executable", program(UNPACKED) === UNPACKED);
ok("no AppImage: Electron's own relaunch", program("/opt/openwar3/openwar3", {}) === null);

console.log("the version an update installed");
const start = (execPath, { env = {}, exists = (p) => p === RUNNER } = {}) =>
  JSON.stringify(startPacked(NEW, ["--x"], { env: { APPIMAGE, PATH: "bin:/run/wrappers/bin:/usr/bin", ...env }, execPath, exists }));
const itself = JSON.stringify([NEW, ["--x"]]);
ok("from its own mount: the new file", start(MOUNTED) === itself);
ok("under appimage-run: its unpacker, given the new file", start(UNPACKED) === JSON.stringify([RUNNER, [NEW, "--x"]]));
ok("unpacked by something else: the new file", start(UNPACKED, { exists: () => false }) === itself);
ok("a runner in a relative PATH entry is not trusted", start(UNPACKED, { exists: (p) => !p.startsWith("/usr") && !p.startsWith("/run") }) === itself);

// updates.mjs replaces `spawnLog` on the updater, so an electron-updater that started the new file
// some other way would go round it without a word.
console.log("electron-updater still starts the new file through spawnLog");
{
  const { AppImageUpdater } = createRequire(import.meta.url)("electron-updater/out/AppImageUpdater.js");
  const dir = mkdtempSync(join(tmpdir(), "ow3-appimage-"));
  const old = join(dir, "OpenWar3-1.0.0.AppImage");
  const now = join(dir, "OpenWar3-1.0.1.AppImage");
  const fetched = join(dir, "pending", "OpenWar3-1.0.1.AppImage");
  mkdirSync(join(dir, "pending"));
  writeFileSync(old, "old");
  writeFileSync(fetched, "new");
  const had = process.env.APPIMAGE;
  process.env.APPIMAGE = old;
  const started = [];
  const done = AppImageUpdater.prototype.doInstall.call(
    { installerPath: fetched, emit() {}, dispatchError(e) { throw e; }, spawnLog(cmd, args) { started.push([cmd, args]); } },
    { isForceRunAfter: true },
  );
  if (had === undefined) delete process.env.APPIMAGE; else process.env.APPIMAGE = had;
  ok("once, with the new file and no arguments", done === true && JSON.stringify(started) === JSON.stringify([[now, []]]));
  ok("after the old one is gone", !existsSync(old) && readFileSync(now, "utf8") === "new");
  rmSync(dir, { recursive: true });
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
