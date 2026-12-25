// A Sentinel's owl is magic sitting on a TREE, and every area dispel whose `targs1` names `tree`
// (Dispel Magic, Devour Magic, the dispel items) takes it off: its sight closes and its model is
// ended by key (SimWorld.dispelTrees). Founders of the North re-dresses the owl as the log over a
// chopped tree and clears it with a dummy's Devour Magic; it used to hang there for `DataE` 300 s.
// Also: that re-dressing itself, an edit of the EFFECT OBJECT `[XEsn]` in a map's war3map.w3h.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { SimWorld } = B("sim", "world.js");
const { PathingGrid } = B("sim", "pathing.js");
const { loadAbilityRegistry } = B("data", "abilities.js");
const { rebuffAbilities } = B("data", "objectData.js");

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(join(EXTRACT, "Units", "AbilityData.slk"))) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
const vfs = {
  label: "ExtractedData",
  rawBytes(p) {
    let dir = EXTRACT;
    for (const part of p.split("\\")) {
      const hit = fs.readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase());
      if (!hit) return null;
      dir = join(dir, hit);
    }
    return fs.statSync(dir).isFile() ? new Uint8Array(fs.readFileSync(dir)) : null;
  },
  exists: () => false,
  list: () => [],
};
const ABILITIES = loadAbilityRegistry(vfs);

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const DT = 1 / 32;
const run = (w, secs) => { for (let t = 0; t < secs; t += DT) w.tick(DT); };
/** A huntress-like scout beside a tree and an ENEMY caster with `dispel`; the owl is sent at once. */
function scene(dispel) {
  const grid = new PathingGrid({ width: 200, height: 200, flags: new Uint8Array(200 * 200) }, [0, 0]);
  const w = new SimWorld(grid, 1, ABILITIES);
  const body = (id, owner, x, code) => w.add({
    id, owner, team: owner, race: "nightelf", typeId: "test", x, y: 3200, facing: 0, speed: 270, turnRate: 0.6, radius: 16,
    flying: false, flyHeight: 0, sightDay: 1400, sightNight: 800, hp: 500, maxHp: 500, mana: 500, maxMana: 500, armor: 0,
    armorType: "none", weapons: [], castPoint: 0, castBackswing: 0, targetedAs: "ground", moveType: "foot", worker: null,
    depotGold: false, depotLumber: false, isHero: false,
  }, null, { abilities: [{ id: code, code: ABILITIES.get(code).code, level: 1, cooldownLeft: 0, autocastOn: false }], level: 1 });
  const scout = body(1, 0, 3000, "Aesn");
  const mage = body(2, 1, 3600, dispel);
  const tree = w.addTree(3200, 3200);
  w.issueCast(scout.id, "Aesn", 0, tree.x, tree.y);
  return { w, mage, tree, eyes: () => [...w.activeItemReveals()].length };
}

console.log("a dispel takes the owl off its tree");
for (const [id, code] of [["Adis", "Adis"], ["Advm", "Advm"]]) {
  const { w, mage, tree, eyes } = scene(id);
  run(w, 2);
  const owl = w.drainSpellEffects().find((f) => /Owl/i.test(f.art));
  check(`${id}: the owl is up, held, and named`, [eyes(), owl?.anim, owl?.key > 0], [1, "hold", true]);
  w.issueCast(mage.id, code, 0, tree.x + 400, tree.y);
  run(w, 2);
  check(`${id} cast elsewhere leaves it`, eyes(), 1);
  mage.abilities[0].cooldownLeft = 0;
  w.drainSpellEffects();
  w.issueCast(mage.id, code, 0, tree.x, tree.y);
  run(w, 2);
  check(`${id} over the tree sends it off, and the tree stands`,
    [eyes(), w.drainSpellEffects().filter((f) => f.end).map((f) => f.key === owl.key), w.trees.has(tree.id)], [0, [true], true]);
}

console.log("\na map's edit of the effect object [XEsn]");
{
  const stock = ABILITIES.get("Aesn").fxTargetArt;
  check("the stock owl", /Owl\.mdx$/i.test(stock), true);
  const base = ABILITIES.baseBuffSource("XEsn");
  ABILITIES.setCustomBuff("XEsn", { f: { string: (k) => (k.toLowerCase() === "targetart" ? "war3mapImported\\Log.mdl" : base.f.string(k)) }, s: base.s, bareTip: false });
  rebuffAbilities(ABILITIES, ABILITIES.customBuffIds());
  check("re-dressed as the map's log", ABILITIES.get("Aesn").fxTargetArt, "war3mapImported\\Log.mdx");
  ABILITIES.clearCustom();
  check("…and back off the map", ABILITIES.get("Aesn").fxTargetArt, stock);
}

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall Sentinel checks passed");
