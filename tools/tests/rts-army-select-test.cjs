// "-" / the army button: who `RtsController.selectAllArmy` picks up, with the real unit rows.
//
// The wards are the reason for the file: a planted Sentry Ward or Stasis Trap came along with the
// army, and it cannot walk, so it only filled the group.
//
// Run: pnpm test army-select
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { loadAbilityRegistry } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry } = require(join(REPO, ".sim-build", "src", "data", "units.js"));

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(join(EXTRACT, "Units", "AbilityData.slk"))) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
/** The unpacked install as a DataSource, case-insensitively (see sim-creep-spells-test.cjs). */
const vfs = {
  label: "ExtractedData",
  rawBytes(p) {
    let dir = EXTRACT;
    for (const part of p.split("\\")) {
      const hit = fs.readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase());
      if (!hit) return null;
      dir = join(dir, hit);
    }
    return new Uint8Array(fs.readFileSync(dir));
  },
  exists: () => false,
  list: () => [],
};
const ABILITIES = loadAbilityRegistry(vfs);
const UNITS = loadUnitRegistry(vfs);

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

(async () => {
// The controller is the page's (it is not in .sim-build), so it is bundled here, as it stands.
const BUILD_FLAGS = ["__OW3_BLP_DECODE__", "__OW3_COMMIT__", "__OW3_MEM_FETCH__", "__OW3_PERF_CONSOLE__", "__OW3_PERF_LOWPERF__", "__OW3_PERF_MS__", "__OW3_PERF_SNAPSHOT_MS__", "__OW3_SIM_FINGERPRINT__", "__OW3_VERSION__"];
const { build } = await import("vite");
const { output } = await build({
  root: REPO, configFile: false, logLevel: "error", publicDir: false, define: Object.fromEntries(BUILD_FLAGS.map((n) => [n, "0"])),
  build: { ssr: join(REPO, "src", "game", "rts.ts"), write: false, minify: false, rollupOptions: { output: { format: "cjs", inlineDynamicImports: true } } },
});
const mod = { exports: {} };
new Function("module", "exports", "require", output[0].code)(mod, mod.exports, require);
const { RtsController } = mod.exports;

const w = new SimWorld(new PathingGrid({ width: 100, height: 100, flags: new Uint8Array(100 * 100) }, [0, 0]), 1, ABILITIES, undefined, UNITS);
const entries = [];
let nextId = 1;
/** A unit of this type as `spawnUnit` hands it to the sim: its classification off its own row. */
function add(typeId, owner = 0) {
  const def = UNITS.get(typeId);
  const id = nextId++;
  w.add({
    id, owner, team: owner, race: def.race, typeId, x: 500 + id * 90, y: 500, facing: 0,
    speed: def.speed, turnRate: 3, radius: 16, flying: false, flyHeight: 0, sightDay: 1400, sightNight: 800,
    hp: 500, maxHp: 500, mana: 0, maxMana: 0, armor: 0, armorType: "medium", weapons: [], castPoint: 0.1, castBackswing: 0.1,
    worker: null, depotGold: false, depotLumber: false,
  }, null, { abilities: [], level: 1, isPeon: def.classification.includes("peon"), ward: def.classification.includes("ward") });
  entries.push({ simId: id });
}

const ARMY = ["hfoo", "ogru", "earc", "ugho", "Ewar", "umtw"];
const WARDS = ["oeye", "ohwd", "otot", "osp1", "osp4", "uplg", "nglm", "nlur"];
for (const id of [...ARMY, ...WARDS, "hpea", "opeo", "nzep", "ngir"]) add(id);
add("hfoo", 1);

const rts = Object.create(RtsController.prototype);
const fields = {
  sim: w, abilities: ABILITIES, registry: UNITS, entries, localPlayer: 0, selected: new Set(), selectedMine: null, selectedItem: null,
  selectionAction() {}, refocus() {}, announceSelection() {},
};
for (const k in fields) Object.defineProperty(rts, k, { value: fields[k], writable: true, configurable: true });
const picked = () => [...rts.selected].map((id) => w.units.get(id).typeId);

check("there is an army to take", rts.selectAllArmy(), true);
check("the soldiers and the hero, and no ward, worker, transport or enemy", picked(), ARMY);

entries.splice(0, entries.length, ...entries.filter((e) => WARDS.includes(w.units.get(e.simId).typeId)));
check("wards alone are no army", rts.selectAllArmy(), false);
check("…and the selection is left as it was", picked(), ARMY);

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
})();
