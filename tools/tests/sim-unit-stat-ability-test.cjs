// An ITEM's stat ability put straight on a UNIT gives the unit its bonus (docs/items.md, "A stat
// ability on a unit"). `SimWorld.itemBonuses` only walked the bag, so a map that lists one in a
// unit's `abilList`, or adds it by script, got nothing for it.
//
// The second half is Test of Balance 1.57 on its own objects and `war3map.j`: `TobStackRecalc` gives
// every extra charge of a stackable as such an ability, its number written into the hero's own row.
//
// Run: pnpm sim:test   (reads the install's tables and scripts, and the map in Maps\Download)
const { join } = require("node:path");
const { existsSync, readFileSync } = require("node:fs");
const { openStockWorld } = require("../stock-world.cjs");
const { requireInstallScripts } = require("../jass-install-scripts.cjs");

const S = openStockWorld({ dataSet: "custom" });
if (!S) {
  console.log("skip  (no Warcraft III/ExtractedData — run `pnpm data:extract`)");
  process.exit(0);
}
const { abilities, items, units, vfs, world, spawn, check, finish, load, REPO, C } = S;
const r2 = (n) => Math.round(n * 100) / 100;

console.log("each stock stat ability, added to a Footman and taken off again");
{
  const w = world();
  // [ability, its base code, what it moves, by how much]
  const rows = [
    ["AItg", "AIat", (u) => u.weapon.damage],
    ["AId1", "AIde", (u) => u.armor],
    ["AIsx", "AIas", (u) => 1 / u.weapon.cooldown],
    ["AIms", "AIms", (u) => u.speed],
    ["AIl1", "AIml", (u) => u.maxHp],
    ["Arel", "Arel", (u) => u.hpRegen],
    ["AIsr", "AIsr", (u) => u.magicReduction],
    ["AIsi", "AIsi", (u) => u.sightDay],
  ];
  for (const [id, code, read] of rows) {
    const def = abilities.get(id);
    if (!def || def.code !== code) { check(`${id} is a ${code} row`, def && def.code, code); continue; }
    const u = spawn(w, "hfoo", C, C, 0);
    w.recomputeStats(u);
    const before = read(u);
    w.addAbility(u.id, id);
    const got = read(u) - before;
    w.removeAbility(u.id, id);
    const by = def.levelData[0].data[code === "AIsr" ? 1 : 0];
    const want = code === "AIas" ? got : by; // the swing time has its own arithmetic: only that it is faster
    check(`${id} (${code})`, [r2(got), got > 0, r2(read(u) - before)], [r2(want), true, 0]);
  }
  const full = spawn(w, "hfoo", C, C, 0);
  w.recomputeStats(full);
  w.addAbility(full.id, "AIl1");
  check("a unit at full health stays full under a raised ceiling", full.hp, full.maxHp);
  const foot = spawn(w, "hfoo", C, C, 0);
  w.recomputeStats(foot);
  w.addAbility(foot.id, "AIa1");
  check("an attribute bonus on a unit with no attributes shows none", [foot.bonusStr, foot.bonusAgi, foot.bonusInt], [0, 0, 0]);
}

console.log("\na unit whose TYPE lists one is born with it");
{
  const w = world();
  const def = units.get("hfoo");
  const plain = spawn(w, "hfoo", C, C, 0);
  w.recomputeStats(plain);
  const list = def.abilities;
  def.abilities = [...list, "AId1"];
  const born = w.buildAbilitiesFor(def);
  def.abilities = list;
  check("the ability is on it", born.some((a) => a.id === "AId1" && a.level === 1), true);
  plain.abilities = born;
  const before = plain.armor;
  w.recomputeStats(plain);
  check("…and counts", r2(plain.armor - before), abilities.get("AId1").levelData[0].data[0]);
}

const MAP = join(REPO, "Warcraft III", "Maps", "Download", "Test of Balance 1.57.w3x");
if (!existsSync(MAP)) {
  console.log("skip  (no Test of Balance 1.57.w3x in Maps\\Download)");
  finish();
  process.exit(process.exitCode ?? 0);
}
const mpq = require("mdx-m3-viewer/dist/cjs/parsers/mpq");
const archive = new (mpq.default ?? mpq).Archive();
archive.load(new Uint8Array(readFileSync(MAP)), true);
const file = (name) => archive.get(name).bytes();
const latin = (bytes) => new TextDecoder("windows-1252").decode(bytes);
const O = load("data", "objectData.js");
const wts = file("war3map.wts");
O.applyMapUnitData(units, file("war3map.w3u"), wts);
O.applyMapAbilityData(abilities, file("war3map.w3a"), vfs.rawBytes("Units\\AbilityMetaData.slk"), wts);
O.applyMapItemData(items, file("war3map.w3t"), wts);

const { simHooks, rosterHooks } = load("game", "jassHooks.js");
const { buildInterpreter } = load("jass", "headless.js");
const { COMPAT_PRELUDE } = load("compat", "prelude.js");
const SCRIPTS = requireInstallScripts("common.j", "Blizzard.j");
// The map recalculates from a trigger that also keeps its shop's books; this one only recalculates.
const glue = `
function OW3_Recalc takes nothing returns nothing
    call TobStackRecalc(GetTriggerUnit())
endfunction
function OW3_Arm takes nothing returns nothing
    local trigger t = CreateTrigger()
    set TobAIHash = InitHashtable()
    call TriggerRegisterAnyUnitEventBJ(t, EVENT_PLAYER_UNIT_PICKUP_ITEM)
    call TriggerAddAction(t, function OW3_Recalc)
endfunction
`;
const w = world();
w.captureItems = true;
const warn = console.warn;
console.warn = () => {};
const interp = buildInterpreter([latin(readFileSync(join(SCRIPTS, "common.j"))), COMPAT_PRELUDE, latin(readFileSync(join(SCRIPTS, "Blizzard.j"))), latin(file("war3map.j")), glue], {
  hooks: { ...simHooks(w, (p) => p), ...rosterHooks(w, units, (p) => p) }, // …which answers IsUnitType
  blzIndexBase: 0,
});
interp.callFunction("OW3_Arm", []);

const carrying = (itemId, n) => {
  const u = spawn(w, "Hpal", C, C, 0, { level: 10 });
  for (let i = 0; i < n; i++) {
    w.unitAddItem(u.id, w.createItem(itemId, u.x, u.y));
    interp.pumpItemEvents(w.drainItemEvents());
  }
  w.recomputeStats(u);
  return u;
};
const KEYS = ["str", "agi", "int", "damage", "armor", "manaRegenPct"];
/** What `n` copies give over ONE, i.e. what the script's own abilities add. */
const extra = (itemId, n) => {
  const one = w.itemBonuses(carrying(itemId, 1)), many = w.itemBonuses(carrying(itemId, n));
  return Object.fromEntries(KEYS.map((k) => [k, r2(many[k] - one[k])]).filter(([, v]) => v));
};
console.log("\nTest of Balance 1.57: what three copies give over one, by TobStackRecalc's own numbers");
// `n` there is charges - 1, so three copies are twice the number in the script.
for (const [id, want] of [
  ["rat6", { damage: 30 }], // A9XD, `Iatt` 15 a charge
  ["rde2", { armor: 4 }], // A9XR, `Idef` 2
  ["ches", { damage: 20, armor: 2 }], // both at once
  ["rwiz", { manaRegenPct: 1 }], // A9MR, `Imrp` 0.5
  ["tmmt", { str: 20 }], // A9XS (Aamk), which already counted
]) check(`${id} (${items.get(id)?.name})`, extra(id, 3), want);
{
  const u = carrying("rat6", 3), one = carrying("rat6", 1);
  check("…and it is in the hero's blow", u.weapon.damage - one.weapon.damage, 30);
}
console.warn = warn;

finish();
