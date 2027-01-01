// The armed reticle over a unit, for a spell that is aimed at the GROUND: red over an enemy the
// spell would strike, teal over everybody else, with the real rows (RtsController.reticleAim).
//
// Shockwave, Breath of Fire and Carrion Swarm take a point, so nothing asked who was standing under
// the pointer and the reticle stayed teal over a creep. It is read off each row's Targets Allowed.
//
// Run: pnpm test point-reticle
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { loadAbilityRegistry, aoeCursorRadius } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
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
let nextId = 1;
const add = (owner, extra = {}, abilities = []) => w.add({
  id: nextId++, owner, team: owner, race: "orc", typeId: "ogru", x: 500 + nextId * 90, y: 500, facing: 0,
  speed: 0, turnRate: 3, radius: 16, flying: false, flyHeight: 0, sightDay: 1400, sightNight: 800,
  hp: 500, maxHp: 500, mana: 1000, maxMana: 1000, armor: 0, armorType: "medium", weapons: [], castPoint: 0.1, castBackswing: 0.1,
  targetedAs: "ground", moveType: "foot", worker: null, depotGold: false, depotLumber: false, ...extra,
}, null, { abilities, level: 5 });

const SPELLS = ["AOsh", "ANbf", "AUcs", "AUim", "AHbz", "AHfs", "ANrf", "AUdd", "ANsi", "AUin", "ANst", "ANhs", "AOfs", "AEbl", "AEfn", "ANto", "Aeye", "Asta"];
const caster = add(0, {}, SPELLS.map((id) => ({ id, code: ABILITIES.get(id).code, level: 1, cooldownLeft: 0, autocastOn: false })));
const who = {
  grunt: add(1),
  flyer: add(1, { targetedAs: "air", flying: true, moveType: "fly" }),
  hall: add(1, { typeId: "ogre", targetedAs: "structure", moveType: "none" }),
  immune: add(1),
  invulnerable: add(1),
  ours: add(0),
};
who.hall.building = { constructionLeft: 0, queue: [] };
who.immune.magicImmune = true;
who.invulnerable.invulnerable = true;

const rts = Object.create(RtsController.prototype);
const fields = {
  sim: w, abilities: ABILITIES, primary: caster.id, localPlayer: 0, observing: false, orderees: new Set([caster.id]), orderMode: "cast",
  hoveredMine: null, hoveredItem: null, controls: (id) => id === caster.id, passiveFoe: () => false, guised: () => false,
  coverGold: () => null, localAlly: (o) => o === 0, armedCast: null, armedItem: null,
};
for (const k in fields) Object.defineProperty(rts, k, { value: fields[k], writable: true, configurable: true });
/** Who under the pointer turns it red. */
const red = (id, arm) => {
  arm(ABILITIES.get(id));
  return Object.keys(who).filter((k) => { rts.hovered = who[k].id; return rts.reticleAim() === "enemy"; }).join(" ");
};
const spell = (id) => red(id, (def) => { rts.orderMode = "cast"; rts.armedCast = { code: def.code, target: "point", area: aoeCursorRadius(def) }; });

check("the hover itself says enemy and friend", [(rts.hovered = who.grunt.id, rts.hoverInfo().category), (rts.hovered = who.ours.id, rts.hoverInfo().category)], ["enemy", "friendly"]);
console.log("the three waves of the report");
check("Shockwave: the ground and buildings", spell("AOsh"), "grunt hall");
check("Breath of Fire: flyers too", spell("ANbf"), "grunt flyer hall");
check("Carrion Swarm: units alone", spell("AUcs"), "grunt flyer");
console.log("every other point spell, by its row");
check("Impale: flesh on the ground (its row says organic)", spell("AUim"), "grunt");
check("Flame Strike", spell("AHfs"), "grunt hall");
check("Blizzard and Rain of Fire name nobody and burn everybody", [spell("AHbz"), spell("ANrf")], ["grunt flyer hall", "grunt flyer hall"]);
check("Death and Decay", spell("AUdd"), "grunt flyer hall");
check("Silence leaves a building", spell("ANsi"), "grunt flyer");
check("Inferno and Stampede", [spell("AUin"), spell("ANst")], ["grunt hall", "grunt hall"]);
console.log("a spell for friends, or for a place, stays teal");
for (const id of ["ANhs", "AOfs", "AEbl", "AEfn", "ANto", "Aeye", "Asta"]) check(ABILITIES.get(id).name || id, spell(id), "");
console.log("an item aimed the same way");
check("Staff of Silence", red("AIse", (def) => { rts.orderMode = "item"; rts.armedCast = null; rts.armedItem = { slot: 0, mode: "usepoint", abilityId: def.id, area: aoeCursorRadius(def) }; }), "grunt flyer");

console.log("the hand with somebody ELSE's unit selected, which is only being looked at");
{
  const creep = add(-1, { team: -1 }), other = add(-1, { team: -1 }), shop = add(-1, { team: -1, typeId: "ngme", targetedAs: "structure", moveType: "none" });
  const pig = add(-1, { team: -1 });
  shop.neutralPassive = pig.neutralPassive = true;
  shop.building = { constructionLeft: 0, queue: [] };
  Object.assign(rts, { orderMode: null, armedCast: null, armedItem: null });
  const hand = (u) => { rts.hovered = u.id; return rts.hoverInfo().category; };
  const looks = () => [who.grunt, other, who.ours, shop, pig].map(hand).join(" ");
  const want = "enemy enemy friendly neutral neutral";
  for (const [name, u] of Object.entries({ "nothing": null, "our own unit": caster, "a creep": creep, "an opponent's unit": who.flyer, "a shop": shop, "a critter": pig })) {
    rts.primary = u?.id ?? null;
    check(`${name}: an enemy and a creep are red, ours green, a shop and a critter yellow`, looks(), want);
  }
  rts.observing = true;
  rts.localAlly = (o) => o >= 0;
  rts.primary = creep.id;
  check("a watcher reads every player as a friend and a creep as an enemy, whatever is selected", [hand(who.grunt), hand(other)], ["friendly", "enemy"]);
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
})();
