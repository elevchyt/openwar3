// The map list's right-click menu, on the disk (electron/install.mjs `mapOnDisk` / `removeMap`) —
// and where a replay is (electron/replayStore.mjs `locate`). These are the only two things a PAGE
// can have done to a file it names, so what is tested is mostly what they refuse.

import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mapOnDisk, removeMap } from "../../electron/install.mjs";
import { createReplayStore } from "../../electron/replayStore.mjs";

let failed = 0;
const ok = (name, cond) => {
  console.log(`  ${cond ? "ok  " : "FAIL"}  ${name}`);
  if (!cond) failed++;
};

const top = mkdtempSync(join(tmpdir(), "ow3-map-files-"));
const root = join(top, "Warcraft III");
const put = (...parts) => {
  const file = join(root, ...parts);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, "x");
  return file;
};
try {
  const echo = put("Maps", "FrozenThrone", "(2)EchoIsles.w3x");
  const second = put("Maps", "Download", "My Map.w3m");
  const third = put("Maps", "Loose.w3x");
  put("War3.mpq");
  put("Data", "data.000");
  put("Data", "sneaky.w3x");
  writeFileSync(join(top, "outside.w3x"), "x");

  console.log("which file a map's key names");
  ok("a map in a folder", mapOnDisk(root, "Maps\\FrozenThrone\\(2)EchoIsles.w3x") === echo);
  ok("a map at the top", mapOnDisk(root, "Maps\\Loose.w3x") === third);
  for (const bad of [
    "War3.mpq", "Data\\data.000", "Data\\sneaky.w3x", "Maps\\..\\War3.mpq", "Maps\\..\\Data\\sneaky.w3x",
    "Maps\\..\\..\\outside.w3x", "Maps/../../outside.w3x", join(top, "outside.w3x"), "Maps", "Maps\\", "", null, 7,
  ]) ok(`refused: ${typeof bad === "string" ? JSON.stringify(bad.replace(top, "<elsewhere>")) : bad}`, mapOnDisk(root, bad) === null);
  ok("refused with no install chosen", mapOnDisk(null, "Maps\\Loose.w3x") === null);

  console.log("deleting one");
  const trash = [];
  await removeMap(root, "Maps\\FrozenThrone\\(2)EchoIsles.w3x", async (f) => { trash.push(f); renameSync(f, join(top, "trashed")); });
  ok("it goes to the trash", trash[0] === echo && !existsSync(echo) && existsSync(join(top, "trashed")));
  console.warn = () => {};
  await removeMap(root, "Maps\\Download\\My Map.w3m", async () => { throw new Error("no trash here"); });
  ok("with no trash it is deleted outright", !existsSync(second));
  let asked = false;
  await removeMap(root, "Maps\\Download\\My Map.w3m", async () => { asked = true; });
  ok("one already gone is gone", !asked);
  const refused = await removeMap(root, "Maps\\..\\War3.mpq", async () => { asked = true; }).then(() => false, () => true);
  ok("anything but a map is refused", refused && !asked && existsSync(join(root, "War3.mpq")));

  console.log("where a replay is");
  const store = createReplayStore(join(top, "replays"));
  store.saveLast(new Uint8Array([1]), "Auto");
  ok("the last one", store.locate("LastReplay.o3r") === join(top, "replays", "LastReplay.o3r"));
  ok("an autosaved one", store.locate("Autosaved/Auto.o3r") === join(top, "replays", "Autosaved", "Auto.o3r"));
  ok("none that is not there", store.locate("Nothing.o3r") === null);
  ok("nothing outside the folder", store.locate("../outside.w3x") === null);
} finally {
  rmSync(top, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} FAILED` : "\nmap files: all good");
process.exit(failed ? 1 : 0);
