// THE STEERER (src/w3g/steer.ts) — a re-enacted match held to the original's `.w3ga` state,
// against a world MADE HERE. The steerer sees the match through `SteerHost` alone, so a handful
// of plain objects stand in for it and `fix` writes down each correction (and applies the ones
// that change what the next sample reads). What this pins: the bank is set, a count must differ
// for the grace before it is corrected and then the most wounded go, a missing unit is made
// beside the others of its kind, a hero is paired by type and levelled, killed, revived and its
// belt set, a building the original lost goes, research is granted, and nothing is corrected
// twice for one difference.
//
// Run: pnpm test (tools/tests.mjs)
const { join } = require("node:path");
const BUILD = join(__dirname, "..", "..", ".w3g-build");
require("node:fs").writeFileSync(join(BUILD, "package.json"), '{"type":"commonjs"}');
const { Steerer } = require(join(BUILD, "src", "w3g", "steer.js"));
const { parseW3ga } = require(join(BUILD, "src", "w3g", "w3ga.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

// --- the world: seat 3 of ours re-enacts the .w3ga's seat 0 --------------------------------
const units = new Map();
let nextId = 100;
function unit(typeId, x, y, extra = {}) {
  const u = {
    id: nextId++, owner: 3, typeId, x, y, hp: 100, maxHp: 100, mana: 0, maxMana: 0, isHero: false, isIllusion: false,
    level: 0, xp: 0, building: null, inventory: [], ...extra,
  };
  units.set(u.id, u);
  return u;
}
const hall = unit("htow", 0, 0, { maxHp: 1500, hp: 1500, building: { constructionLeft: 0 } });
const farm = unit("hhou", 500, 0, { building: { constructionLeft: 0 } });
const f1 = unit("hfoo", 1000, 1000, { hp: 90 });
const f2 = unit("hfoo", 1100, 1000, { hp: 20 });
const f3 = unit("hfoo", 1200, 1000, { hp: 60 });
const hero = unit("Hpal", 800, 800, { isHero: true, level: 1, hp: 575, maxHp: 575, mana: 255, maxMana: 255, inventory: [null, null, null, null, null, null] });
const bank = { gold: 0, lumber: 0 };
const fallen = [];
let research = 0;
const fixes = [];
const host = {
  units: () => units.values(),
  bank: () => bank,
  fallenHeroes: () => fallen,
  researchLevel: () => research,
  upgradesTo: (t) => ({ htow: ["hkee"], hkee: ["hcas"] })[t] ?? [],
  fix: (p, f) => {
    fixes.push({ p, ...f });
    // Apply what the next sample would see, as the game does.
    if (f.f === "bank") Object.assign(bank, { gold: f.gold, lumber: f.lumber });
    if (f.f === "kill") {
      const u = units.get(f.unit);
      units.delete(f.unit);
      if (u?.isHero) fallen.push({ id: u.id, typeId: u.typeId });
    }
    if (f.f === "spawn") unit(f.type, f.x, f.y, f.type === "hbar" ? { building: { constructionLeft: 0 } } : {});
    if (f.f === "morph") units.get(f.unit).typeId = f.type;
    if (f.f === "revive") {
      fallen.splice(fallen.findIndex((x) => x.id === f.unit), 1);
      units.set(f.unit, { ...hero, id: f.unit, hp: 650, level: 2, xp: 200, mana: 285, maxHp: 650, maxMana: 285, inventory: hero.inventory });
    }
    if (f.f === "hero") Object.assign(units.get(f.unit), { level: f.level, xp: f.xp, hp: f.hp, mana: f.mana });
    if (f.f === "research") research = f.level;
    if (f.f === "slot") units.get(f.unit).inventory[f.slot] = f.item ? { itemId: f.item, charges: f.charges } : null;
    return true;
  },
};

// --- the original ------------------------------------------------------------------------
const w3ga = parseW3ga([
  "W3GA 2",
  "0 H v=2 source=observer-api refresh=200",
  "0 pl 0 1 0 1 1 100 Someone",
  "1000 s 0 500 200 10 20 0 0 0 0 0 0 100",
  "1000 ut 0 hfoo 3 3 0 0 0",
  "1000 st 0 htow/100/0 hhou/100/0",
  "1000 h 0 0 Hpal 1 0 575 575 255 255 0 0 0 0 0 0 0 0 0 1000",
  // A Footman dies there and not here; the farm goes.
  "2000 ut 0 hfoo 2 3 0 0 0",
  "2000 st 0 htow/100/0",
  "3000 s 0 520 200 10 20 20 0 0 0 0 0 100",
  "4000 s 0 540 200 10 20 40 0 0 0 0 0 100",
  "6800 s 0 560 200 10 20 60 0 0 0 0 0 100",
  // The hero levels and takes a scroll; research lands.
  "7000 h 0 0 Hpal 2 200 400 650 200 285 0 0 0 0 0 0 0 0 0 7000",
  "7000 hi 0 0 0 sreg 1",
  "7000 up 0 Rhde 1 2 0",
  // Two Riflemen there, none here — for longer than the grace.
  "8000 ut 0 hrif 2 2 0 0 0",
  "9000 s 0 580 200 10 20 80 0 0 0 0 0 100",
  "12500 s 0 600 200 10 20 100 0 0 0 0 0 100",
  // The hero dies there; then stands again.
  "13000 h 0 0 Hpal 2 200 0 650 200 285 0 0 0 0 1 0 0 0 0 7000",
  "20000 h 0 0 Hpal 2 200 650 650 285 285 0 0 0 0 1 0 0 0 0 7000",
  // The original's hall is a Keep now, and a finished Barracks stands; ours has neither.
  "22000 st 0 hkee/100/0 hbar/100/0",
  "26500 s 0 600 200 10 20 100 0 0 0 0 0 100",
  "27000 s 0 600 200 10 20 100 0 0 0 0 0 100",
].join("\n"));

// The .w3g's build orders for our seat 3: a Barracks first ordered right beside the hall (a
// plot our hall now covers, so passed over), then at a free spot.
const sites = new Map([[3, [
  { ms: 14000, type: "hbar", x: 40, y: 0 },
  { ms: 15000, type: "hbar", x: 2000, y: 500 },
  { ms: 30000, type: "hbar", x: 3000, y: 500 },
]]]);
const s = new Steerer(host, w3ga, new Map([[0, 3]]), sites);
const at = (ms) => {
  fixes.length = 0;
  s.tick(ms);
  return fixes.map(({ p, ...f }) => f);
};

check("the bank is set at the first sample, the counts are not yet", at(1000), [{ f: "bank", gold: 500, lumber: 200 }]);
check("a count that differs waits out the grace", at(2000), []);
check("…still waiting", at(4000).filter((f) => f.f !== "bank"), []);
check("past the grace: the most wounded Footman dies, and the farm the original lost", at(6800).filter((f) => f.f !== "bank"), [
  { f: "kill", unit: f2.id },
  { f: "kill", unit: farm.id },
]);
check("nothing is corrected twice", at(7000).filter((f) => f.f === "kill"), []);
check("the hero is levelled and its life and mana set; its belt slot filled; research granted",
  fixes.filter((f) => f.f !== "bank").map(({ p, ...f }) => f), [
    { f: "hero", unit: hero.id, level: 2, xp: 200, hp: 400, mana: 200 },
    { f: "slot", unit: hero.id, slot: 0, item: "sreg", charges: 1 },
    { f: "research", tech: "Rhde", level: 1 },
  ]);
at(8000);
check("Riflemen the original had are made beside… nothing of theirs here, so at the hall", at(12500).filter((f) => f.f === "spawn"), [
  { f: "spawn", type: "hrif", x: hall.x, y: hall.y },
  { f: "spawn", type: "hrif", x: hall.x, y: hall.y },
]);
check("the hero dies when the original's does", at(13000).filter((f) => f.f === "kill"), [{ f: "kill", unit: hero.id }]);
check("…and is revived at the hall when the original's stands again", at(20000).filter((f) => f.f === "revive"), [{ f: "revive", unit: hero.id, x: hall.x, y: hall.y }]);
check("a hall the original has upgraded waits out the grace too", at(22000).filter((f) => f.f !== "bank"), []);
check("…then is UPGRADED, never destroyed; the Barracks is made at the first free plot ordered so far", at(26500).filter((f) => f.f !== "bank"), [
  { f: "morph", unit: hall.id, type: "hkee" },
  { f: "spawn", type: "hbar", x: 2000, y: 500 },
]);
check("…and neither is done twice", at(27000).filter((f) => f.f !== "bank"), []);
check("the stats count each kind", s.stats, { bank: 4, hero: 1, morph: 1, kill: 3, spawn: 3, revive: 1, slot: 1, research: 1 });

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
