// The macOS update notice (electron/macUpdates.mjs): which release is offered, and that a Yes
// opens the DMG rather than anything being fetched or installed. GitHub is a stub here.

import { macAsset, newerVersion, startMacUpdates } from "../../electron/macUpdates.mjs";

let failed = 0;
const ok = (name, cond) => {
  console.log(`  ${cond ? "ok  " : "FAIL"}  ${name}`);
  if (!cond) failed++;
};

ok("a later patch is newer", newerVersion("0.4.53", "0.4.52"));
ok("versions compare as numbers, not text", newerVersion("v0.4.10", "0.4.9"));
ok("the same version is not newer", !newerVersion("0.4.52", "0.4.52"));
ok("an older version is not newer", !newerVersion("0.3.99", "0.4.0"));
ok("the universal DMG is preferred", macAsset({ assets: [{ name: "OpenWar3-1.dmg" }, { name: "OpenWar3-1-universal.dmg" }] })?.name === "OpenWar3-1-universal.dmg");
ok("a release with no DMG offers nothing", macAsset({ assets: [{ name: "OpenWar3-1.AppImage" }] }) === null);

const release = (tag, assets) => async () => ({ ok: true, json: async () => ({ tag_name: tag, assets }) });
const dmg = [{ name: "OpenWar3-0.4.53-universal.dmg", browser_download_url: "https://example.invalid/OpenWar3-0.4.53-universal.dmg" }];

{
  const opened = [];
  const u = startMacUpdates({ currentVersion: "0.4.52", openExternal: (url) => opened.push(url), fetchFn: release("v0.4.53", dmg) });
  await u.check();
  ok("a newer release with a DMG is offered", u.state.phase === "available" && u.state.version === "0.4.53" && u.state.manual === true);
  u.download();
  ok("Yes opens the DMG in the browser", opened.length === 1 && opened[0] === dmg[0].browser_download_url);
  ok("and the notice is done", u.state.phase === "none");
  u.download();
  ok("a second Yes opens nothing more", opened.length === 1);
}
{
  const u = startMacUpdates({ currentVersion: "0.4.52", openExternal: () => {}, fetchFn: release("v0.4.53", []) });
  await u.check();
  ok("a release whose DMG is not up yet is not offered", u.state.phase === "none");
}
{
  const u = startMacUpdates({ currentVersion: "0.4.53", openExternal: () => {}, fetchFn: release("v0.4.53", dmg) });
  await u.check();
  ok("the running version is not offered", u.state.phase === "none");
}
{
  const u = startMacUpdates({ currentVersion: "0.4.52", openExternal: () => {}, fetchFn: async () => ({ ok: false, status: 403 }) });
  await u.check();
  ok("an unreachable GitHub is an error, not a throw", u.state.phase === "error");
}

process.exit(failed ? 1 : 0);
