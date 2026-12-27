// Headless check of the AURA CLOCK and of which aura a body is under — the friendly auras, on a
// world that ticks.
//
// The rules (Hive "Game & Editor — Facts Megathread", measured on Reforged 3.0.x):
//   • fact 33: auras update every 2 s, so a unit that walks out keeps the effect for 2–4 s, and
//     one that walks in waits for the next update (issue #407);
//   • fact 33 again: two auras of the same type give only the strongest one CURRENTLY in range —
//     a weaker aura that keeps the buff alive does not keep the stronger value on it (issue #404).
//
// Devotion Aura (`AHad`): DataA "Armor Bonus" 1.5/3/4.5, Area1 900, targs1
// air,ground,friend,self,vuln,invu (Units\AbilityData.slk).
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const lvl = (armor) => ({ cost: 0, cooldown: 0, castRange: 0, area: 900, duration: 0, heroDuration: 0, castTime: 0, data: [armor], buffs: ["BHad"], summon: "" });
const DEVOTION = {
  id: "AHad", code: "AHad", target: "none", targetFlags: ["air", "ground", "friend", "self", "vuln", "invu"],
  buffFx: [], buffArt: "", targetArt: "", casterArt: "", specialArt: "", effectArt: "", areaArt: "", missileArt: "",
  levels: 3, levelData: [lvl(1.5), lvl(3), lvl(4.5)],
};

function world() {
  const W = 128, H = 128;
  const g = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [-(W * 32) / 2, -(H * 32) / 2]);
  const w = new SimWorld(g, 1);
  w.abilities = { get: (id) => (id === "AHad" ? DEVOTION : undefined), all: () => [DEVOTION], buffFx: () => [] };
  return w;
}

let nextId = 1;
function add(w, over) {
  const u = w.add({
    id: nextId++, owner: 0, team: 0, typeId: "hfoo", x: 0, y: 0, facing: 0,
    hp: 500, maxHp: 500, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 100, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
    weapon: null, weapons: [], oldWeapons: [],
    sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800,
    castPoint: 0, castBackswing: 0,
    flying: false, mechanical: false, invulnerable: false, race: "human",
    isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0,
    abilities: [], upgrades: [], moveType: "foot", collisionSize: 16,
    canFlee: true, targetedAs: "ground", deathTime: 2, name: "Unit",
    worker: null, depotGold: false, depotLumber: false,
    ...over,
  });
  u.x = over.x ?? 0;
  u.y = over.y ?? 0;
  return u;
}

const STEP = 0.05;
/** Tick the world for `seconds` of game time. */
const run = (w, seconds) => { for (let i = 0; i < Math.round(seconds / STEP); i++) w.tick(STEP); };
/** The Devotion Aura armour a unit is under, or null. */
const devotion = (u) => u.buffs.find((b) => b.group === "AHad:armor")?.value ?? null;
/** A Paladin at the origin with Devotion Aura at `rank`. */
const paladin = (w, rank, x = 0) => {
  const u = add(w, { x, name: "Paladin" });
  u.abilities = [{ id: "AHad", code: "AHad", level: rank, cooldownLeft: 0, autocastOn: false }]; // `add` builds the list from the unit row
  return u;
};

console.log("\nthe aura clock is two seconds (fact 33, issue #407), and half of one for a newcomer");
{
  // Walking OUT: the pass on the first step hands the footman the aura; he is carried out of
  // the circle straight after, and keeps it between two and four seconds.
  const w = world();
  paladin(w, 1);
  const footman = add(w, { x: 300 });
  run(w, STEP);
  check("the first step's pass hands the aura out", devotion(footman), 1.5);
  footman.x = 5000;
  run(w, 2.5);
  check("…and 2.5 s after leaving it is still on (the 2 s pass did not see him)", devotion(footman), 1.5);
  run(w, 1.3);
  check("…3.8 s after, still on (the TTL is two passes)", devotion(footman), 1.5);
  run(w, 0.4);
  check("…gone a little over 4 s after", devotion(footman), null);
}
{
  // Walking IN: the half-second pass takes a NEWCOMER in (the 1.30.4 client, tools/items-lab L: ten men
  // put into the ring a quarter of a second apart had it within half a second). Only the renewal
  // waits for the two.
  const w = world();
  paladin(w, 1);
  const footman = add(w, { x: 5000 });
  run(w, STEP);
  check("a unit out of range has no aura", devotion(footman), null);
  footman.x = 300;
  check("…nor the instant he walks in", devotion(footman), null);
  run(w, 0.55);
  check("…and has it within half a second", devotion(footman), 1.5);
}

console.log("\ntwo auras of one type: the strongest CURRENTLY in range (fact 33, issue #404)");
{
  const w = world();
  const strong = paladin(w, 3, -300); // Devotion rank 3: +4.5
  paladin(w, 1, 300); // rank 1: +1.5
  const footman = add(w, { x: 0 });
  run(w, STEP);
  check("between a rank-3 and a rank-1 Devotion Aura, the footman has the stronger", devotion(footman), 4.5);
  check("…one buff, not two", footman.buffs.filter((b) => b.group === "AHad:armor").length, 1);
  strong.x = -6000; // the rank-3 Paladin leaves; the rank-1 one stays beside him
  run(w, 1.5);
  check("…the stronger value holds until the next pass", devotion(footman), 4.5);
  run(w, 0.6);
  check("…and at it, the weaker aura still in range is what he has", devotion(footman), 1.5);
  strong.x = -300; // …and back
  run(w, 2);
  check("…until the stronger one comes back", devotion(footman), 4.5);
}

console.log(`\n${failed ? `${failed} FAILED` : "aura clock: all checks passed"}`);
process.exit(failed ? 1 : 0);
