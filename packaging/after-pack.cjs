// electron-builder's `afterPack` hook (package.json `build.afterPack`): runs once per packed app,
// before any installer is made from it. It has one job, on Windows only: compile the HEADLESS TEST
// TOOL's launcher (packaging/headless-tests-launcher.nsi → build/headless-tests-launcher.exe), which
// packaging/windows-installer.nsh then lays into the install folder as "OpenWar3 Headless Tests.exe".
//
// Here, and not inside the installer script with `!makensis`: on Linux that directive finds the
// compiler to run through the shell's `$_` variable — whatever program the shell started LAST —
// so it ran `/usr/bin/timeout` under one wrapper and nothing under `pnpm dist:win` (docs/windows.md).
// A hook asks electron-builder for its own makensis by name and runs it, and because it belongs to
// the build rather than to a script, every command that builds Windows gets it: dist:win,
// release:win, or electron-builder run by hand.

const { spawnSync } = require("node:child_process");
const { createRequire } = require("node:module");
const { existsSync } = require("node:fs");
const { join } = require("node:path");

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "win32") return;
  const { packager } = context;
  const root = packager.projectDir;
  const icon = join(root, "build", "headless-tests.ico");
  if (!existsSync(icon)) throw new Error(`${icon} is missing: run \`node tools/make-icon.mjs\` first (dist:win does)`);
  // app-builder-lib is electron-builder's own dependency, not ours, so it is reached through it.
  const fromBuilder = createRequire(require.resolve("electron-builder"));
  const { getMakeNsisPath } = fromBuilder("app-builder-lib/out/toolsets/windows");
  const makensis = await getMakeNsisPath(packager.config.toolsets?.nsis, packager.config.nsis?.customNsisBinary);
  const args = [
    "-V2",
    `-DOUT=${join(root, "build", "headless-tests-launcher.exe")}`,
    `-DAPP_EXE=${packager.appInfo.productFilename}.exe`,
    `-DICON=${icon}`,
    `-DVERSION=${packager.appInfo.version}`,
    join(root, "packaging", "headless-tests-launcher.nsi"),
  ];
  const run = spawnSync(makensis.path, args, { env: { ...process.env, ...(makensis.env ?? {}) }, encoding: "utf8" });
  if (run.status !== 0) {
    throw new Error(`the headless test tool's launcher did not compile (makensis exit ${run.status}):\n${run.stdout ?? ""}${run.stderr ?? ""}${run.error ?? ""}`);
  }
};
