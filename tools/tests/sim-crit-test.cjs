// Headless check of CRITICAL STRIKE and the floating combat text the engine raises off it —
// the Blademaster's AOcr, the Pandaren Brewmaster's Drunken Brawler (ANdb), and the DENY mark
// left over a unit killed by its own side. See src/sim/world.ts (CombatText, criticalStrikeLevel).
//
// Every number below is the real 1.30.4 one from Units\AbilityData.slk:
//   AOcr  Blade Master - Critical Strike  DataA 15/15/15 (chance %)  DataB 2/3/4  DataD 0
//   ANdb  Brewmaster - Drunken Brawler    DataA 10/10/10 (chance %)  DataB 2/3/4  DataD .07/.14/.21
//   AEev  Demon Hunter - Evasion          DataA 0.1/0.2/0.3 (a FRACTION — Ocr4 is maxVal=1)
// The two rows share one field group: AbilityMetaData.slk declares Ocr1..Ocr6 with
// `useSpecific=AOcr,ACct,ANdb`, which is why one implementation serves both. The clones fold
// in for free off their `code` column — ACct/AIcs carry code=AOcr, Chen's Acdb carries code=ANdb.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));

const lvl = (data) => ({
  cost: 0, cooldown: 0, duration: 0, heroDuration: 0, castRange: 0, area: 0, castTime: 0,
  data: Object.assign(new Array(9).fill(NaN), data), dataStr: new Array(9).fill(""), buffs: [], summon: "",
});
const abil = (id, code, levels) => ({
  id, code, levels: levels.length, levelData: levels.map(lvl), missileArt: "", targetArt: "",
  targetAttach: [], casterArt: "", specialArt: "", buffFx: [], buffArt: "", targetFlags: [],
});

// dataA = chance %, dataB = multiplier, dataC = flat bonus, dataD = chance to evade.
const AOcr = abil("AOcr", "AOcr", [[15, 2, 0, 0], [15, 3, 0, 0], [15, 4, 0, 0]]);
const ANdb = abil("ANdb", "ANdb", [[10, 2, 0, 0.07], [10, 3, 0, 0.14], [10, 4, 0, 0.21]]);
// Chen's campaign clone and the creep/item crits: different alias, same base `code`.
const Acdb = abil("Acdb", "ANdb", [[10, 2, 0, 0.07]]);
const ACct = abil("ACct", "AOcr", [[20, 2, 0, 0]]);
// Evasion is its OWN ability, and its chance sits in dataA as a fraction.
const AEev = abil("AEev", "AEev", [[0.1], [0.2], [0.3]]);
// The Talisman of Evasion's item row: its own alias, Evasion's `code`, one level of 15%.
const AIev = abil("AIev", "AEev", [[0.15]]);

const ABILITIES = Object.fromEntries([AOcr, ANdb, Acdb, ACct, AEev, AIev].map((a) => [a.id, a]));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

function world(roll = 0.5) {
  const w = new SimWorld({ width: 4, height: 4, cell: 128, blocked: new Uint8Array(16) }, 1);
  w.abilities = { get: (id) => ABILITIES[id], all: () => Object.values(ABILITIES) };
  w.rng = () => roll; // every chance in the sim reads this one source
  return w;
}

let nextId = 1;
function unit(w, over = {}) {
  const u = {
    id: nextId++, owner: 0, team: 0, x: 100, y: 200, hp: 1000, maxHp: 1000, mana: 0, maxMana: 0,
    buffs: [], abilities: [], inventory: [], weapons: [], garrison: [], orderQueue: [],
    arrowShot: null, blackArrow: null, incinerate: null, isHero: false, isSummon: false,
    building: null, mechanical: false, flying: false, invulnerable: false, neutralPassive: false,
    isIllusion: false, race: "orc", typeId: "Obla", level: 1, baseMaxHp: 1000, baseMaxMana: 0,
    baseArmor: 0, armor: 0, baseSpeed: 270, speed: 270, hpRegen: 0, manaRegen: 0, lifesteal: 0,
    thorns: 0, swingCrit: false, swingBash: false, cloaked: false, devouring: 0, devouredBy: 0,
    garrisonHost: 0, constructing: 0, inMine: false, resId: 0, linkShare: 0, linkT: 0, linkGroup: [],
    ...over,
  };
  w.units.set(u.id, u);
  return u;
}
const skill = (id, level = 1) => ({ id, code: ABILITIES[id].code, level, cooldownLeft: 0, autocastOn: false });
// A plain melee weapon: 100 flat damage, no dice, so the roll is exactly 100.
const weapon = () => ({ damage: 100, dice: 0, sides: 0, cooldown: 1, damagePoint: 0, backswing: 0, range: 90, ranged: false, attackType: "normal", weaponSound: "MetalHeavyChop" });

console.log("\nCritical Strike is ONE implementation over two rows (AOcr + ANdb)");
{
  const w = world(0.05); // under both 15% and 10%
  const bm = unit(w, { isHero: true, abilities: [skill("AOcr", 3)] });
  const pm = unit(w, { isHero: true, typeId: "Npbm", abilities: [skill("ANdb", 2)] });
  const chen = unit(w, { isHero: true, typeId: "Nbrn", abilities: [skill("Acdb")] });
  const grunt = unit(w, { abilities: [skill("ACct")] });
  const plain = unit(w, {});
  check("a Blademaster rolls a crit", w.rollCriticalStrike(bm), true);
  check("a Brewmaster rolls one too (Drunken Brawler)", w.rollCriticalStrike(pm), true);
  check("…and so does Chen's campaign clone, off its `code`", w.rollCriticalStrike(chen), true);
  check("…and the creep crit, off the same `code`", w.rollCriticalStrike(grunt), true);
  check("a unit with neither rolls nothing", w.rollCriticalStrike(plain), false);
}
{
  // dataA is a PERCENT (Ocr1 maxVal=100): a 0.12 roll is over the Brewmaster's 10% and under
  // the Blademaster's 15%. Reading it as a fraction would make both fire on every swing.
  const w = world(0.12);
  const bm = unit(w, { isHero: true, abilities: [skill("AOcr")] });
  const pm = unit(w, { isHero: true, abilities: [skill("ANdb")] });
  check("15% fires at a 0.12 roll", w.rollCriticalStrike(bm), true);
  check("10% does not", w.rollCriticalStrike(pm), false);
}
{
  const w = world();
  const bm = unit(w, { isHero: true, swingCrit: true, abilities: [skill("AOcr", 3)] });
  const pm = unit(w, { isHero: true, swingCrit: true, abilities: [skill("ANdb", 2)] });
  const cold = unit(w, { isHero: true, abilities: [skill("AOcr", 3)] });
  check("AOcr rank 3 multiplies by 4", w.applyCriticalStrike(bm, 50), 200);
  check("ANdb rank 2 multiplies by 3", w.applyCriticalStrike(pm, 50), 150);
  check("a swing that did not roll one is untouched", w.applyCriticalStrike(cold, 50), 50);
}

console.log("\nDrunken Brawler's dodge is the OTHER half of the same row (dataD, a fraction)");
{
  const w = world(0.1);
  const pm1 = unit(w, { isHero: true, abilities: [skill("ANdb", 1)] }); // 7%
  const pm2 = unit(w, { isHero: true, abilities: [skill("ANdb", 2)] }); // 14%
  const dh = unit(w, { isHero: true, abilities: [skill("AEev", 1)] }); // 10% — dataA
  const bm = unit(w, { isHero: true, abilities: [skill("AOcr", 3)] }); // dataD is 0
  check("rank 1 (7%) does not dodge a 0.1 roll", w.tryEvade(pm1), false);
  check("rank 2 (14%) does", w.tryEvade(pm2), true);
  check("Evasion still reads its own dataA", w.tryEvade(dh), false); // 0.1 < 0.1 is false
  check("a Blademaster dodges nothing", w.tryEvade(bm), false);
}

console.log("\nseveral sources: crits roll independently (ONE multiplier lands); evasion takes the LARGEST source");
{
  // Evasion does NOT stack: the LARGEST source is the chance. The Talisman's own Ubertip
  // "Does not stack with Evasion or Drunken Brawler." (ItemStrings [evtl]); Dr Super Good,
  // hiveworkshop 236026: "use the largest evasion source as your evasion amount".
  const w = world(0.16);
  const tal = () => ({ id: nextId++, typeId: "evtl" });
  w.itemReg = {};
  w.itemAbilitiesOf = () => ["AIev"];
  w.itemAbilityDefOf = () => AIev;
  const one = unit(w, { isHero: true, inventory: [tal()] });
  const two = unit(w, { isHero: true, inventory: [tal(), tal()] });
  check("one Talisman (15%) misses a 0.16 roll", w.tryEvade(one), false);
  check("…and a second Talisman adds nothing", w.tryEvade(two), false);
  const dh1 = unit(w, { isHero: true, abilities: [skill("AEev", 1)], inventory: [tal()] });
  const w2 = world(0.14); w2.itemReg = {}; w2.itemAbilitiesOf = () => ["AIev"]; w2.itemAbilityDefOf = () => AIev;
  const dh1b = unit(w2, { isHero: true, abilities: [skill("AEev", 1)], inventory: [tal()] });
  check("Evasion rank 1 (10%) + a Talisman is the Talisman's 15% (0.14 dodged)", w2.tryEvade(dh1b), true);
  check("…not 23.5% (0.16 not dodged)", w.tryEvade(dh1), false);
  const dh3 = unit(w, { isHero: true, abilities: [skill("AEev", 3)], inventory: [tal()] });
  const w3 = world(0.29); w3.itemReg = {}; w3.itemAbilitiesOf = () => ["AIev"]; w3.itemAbilityDefOf = () => AIev;
  const dh3b = unit(w3, { isHero: true, abilities: [skill("AEev", 3)], inventory: [tal()] });
  check("Evasion rank 3 (30%) makes the Talisman useless (0.29 dodged)", w3.tryEvade(dh3b), true);
  const w4 = world(0.31); w4.itemReg = {}; w4.itemAbilitiesOf = () => ["AIev"]; w4.itemAbilityDefOf = () => AIev;
  check("…and 0.31 is not (not 40.5%)", w4.tryEvade(unit(w4, { isHero: true, abilities: [skill("AEev", 3)], inventory: [tal()] })), false);
}
{
  // Evasion and Drunken Brawler: the larger of the two. AEev rank 1 10% vs ANdb rank 3 21%.
  const wa = world(0.2);
  check("Evasion + Drunken Brawler rank 3: Brawler's 21% (0.2 dodged)", wa.tryEvade(unit(wa, { isHero: true, abilities: [skill("AEev", 1), skill("ANdb", 3)] })), true);
  const wb = world(0.22);
  check("…not 28.9% (0.22 not dodged)", wb.tryEvade(unit(wb, { isHero: true, abilities: [skill("AEev", 1), skill("ANdb", 3)] })), false);
}
{
  // A crit ITEM rolls (it was never asked before) — and beside a hero's own crit both roll.
  const w = world(0.17);
  w.itemReg = {}; w.itemAbilitiesOf = () => ["ACct"]; w.itemAbilityDefOf = () => ACct; // 20% ×2
  const bm = unit(w, { isHero: true, abilities: [skill("AOcr", 3)], inventory: [{ id: nextId++, typeId: "ocsb" }] });
  check("a carried crit item fires where AOcr's 15% would not", w.rollCriticalStrike(bm), true);
  bm.swingCrit = true; // engage() stores the roll here
  check("…with the item's own multiplier (×2), not the hero's ×4", w.applyCriticalStrike(bm, 50), 100);
}
{
  // Both fire on one swing: ONE crit's worth — the higher — never ×4 × ×2 nor ×4 + ×2.
  const w = world(0.01);
  w.itemReg = {}; w.itemAbilitiesOf = () => ["ACct"]; w.itemAbilityDefOf = () => ACct;
  const bm = unit(w, { isHero: true, abilities: [skill("AOcr", 3)], inventory: [{ id: nextId++, typeId: "ocsb" }] });
  let draws = 0; const r = w.rng; w.rng = () => { draws++; return r(); };
  check("a double proc is a crit", w.rollCriticalStrike(bm), true);
  check("…every source drew its own roll", draws, 2);
  bm.swingCrit = true;
  check("…and deals ONE multiplier, the FIRST to fire (the hero's own ×4)", w.applyCriticalStrike(bm, 50), 200);
  // Critical Strike + Drunken Brawler on one hero (a map can give it both).
  const both = unit(w, { isHero: true, swingCrit: false, abilities: [skill("AOcr", 1), skill("ANdb", 2)] });
  check("Critical Strike + Drunken Brawler: both roll", w.rollCriticalStrike(both), true);
  both.swingCrit = true;
  check("…and the swing is the FIRST's ×2 (Dr Super Good, hive 273163), not ×6 or ×5", w.applyCriticalStrike(both, 50), 100);
  // …but BOTH numbers are shown: "Numbers will be shown for all procing critical attacks".
  const foe = unit(w, { owner: 1, team: 1 });
  w.drainCombatTexts();
  w.dealDamage(both, foe, weapon());
  check("both crits print a number; only the first's (×2 → 200) was dealt", w.drainCombatTexts().map((t) => t.text), ["200!", "300!"]);
  check("…and the target lost the first's 200", 1000 - foe.hp, 200);
}

console.log("\nevasion is switched off on a doomed, sleeping, hexed or paused unit (hive 273163)");
{
  const w = world(0.01);
  const dh = () => unit(w, { isHero: true, abilities: [skill("AEev", 3)] });
  check("a Demon Hunter dodges a 0.01 roll", w.tryEvade(dh()), true);
  check("…not while Doomed", w.tryEvade(Object.assign(dh(), { doomed: { abilityId: "ANdo", rank: 1, sourceId: 0, owner: 1, team: 1 } })), false);
  check("…nor asleep", w.tryEvade(Object.assign(dh(), { buffs: [{ kind: "sleep" }] })), false);
  check("…nor hexed", w.tryEvade(Object.assign(dh(), { buffs: [{ kind: "hex" }] })), false);
  check("…nor paused", w.tryEvade(Object.assign(dh(), { paused: true })), false);
}

console.log("\na RANGED crit: the arrow carries it, outranks every orb but Searing Arrows, and does not bounce");
{
  const w = world();
  const shooter = unit(w, { isHero: true, swingCrit: true, abilities: [skill("AOcr", 1)] }); // ×2
  const foe = unit(w, { owner: 1, team: 1, x: 600 });
  shooter.swingTargetId = foe.id;
  const bow = { ...weapon(), ranged: true, weaponType: "mbounce", targetCount: 3, areaFull: 200, splashTargets: [], missileSpeed: 900, launchX: 0, launchY: 0, launchZ: 0, impactZ: 0 };
  w.spawnProjectile(shooter, foe, bow);
  const p = [...w.projectiles.values()].pop();
  check("the shot carries the multiplied roll (×2 of 100)", p.damage, 200);
  check("…is marked a crit", p.crit, true);
  check("…and a Moon Glaive does not bounce on it", p.bounce, undefined);
  shooter.swingCrit = false;
  w.spawnProjectile(shooter, foe, bow);
  const q = [...w.projectiles.values()].pop();
  check("an ordinary shot is untouched and bounces", [q.damage, !!q.crit, !!q.bounce], [100, false, true]);
  const orb = (code) => ({ def: { code }, rank: 1, lvl: {} });
  check("a ranged crit throws Slow Poison off", w.critBlocksOrb(orb("Aspo")), true);
  check("…and Cold Arrows", w.critBlocksOrb(orb("AHca")), true);
  check("…but keeps Searing Arrows", w.critBlocksOrb(orb("AHfa")), false);
}
{
  // The crit's swing is rolled for a ranged attacker now (was melee-only).
  const w = world(0.01);
  const archer = unit(w, { abilities: [skill("ACct")] });
  const foe = unit(w, { owner: 1, team: 1 });
  check("a ranged unit rolls its crit", w.rollCriticalStrike(archer, foe), true);
}

console.log("\na crit prints the damage DEALT in red, with an exclamation mark");
{
  const w = world();
  const bm = unit(w, { isHero: true, swingCrit: true, abilities: [skill("AOcr", 1)] }); // ×2
  const foe = unit(w, { owner: 1, team: 1 });
  w.dealDamage(bm, foe, weapon());
  const texts = w.drainCombatTexts();
  check("one text, over the unit that was struck", texts.map((t) => [t.kind, t.unitId, t.text, t.colorSlot]), [["crit", foe.id, "200!", -1]]);
  check("…and the queue is drained", w.drainCombatTexts().length, 0);
}
{
  // A Brewmaster's crit prints the same way — that is the whole point of one implementation.
  const w = world();
  const pm = unit(w, { isHero: true, swingCrit: true, abilities: [skill("ANdb", 3)] }); // ×4
  const foe = unit(w, { owner: 1, team: 1 });
  w.dealDamage(pm, foe, weapon());
  check("Drunken Brawler prints its crit too", w.drainCombatTexts().map((t) => t.text), ["400!"]);
}
{
  const w = world();
  const bm = unit(w, { isHero: true, abilities: [skill("AOcr", 1)] });
  const foe = unit(w, { owner: 1, team: 1 });
  w.dealDamage(bm, foe, weapon());
  check("an ordinary swing prints nothing", w.drainCombatTexts().length, 0);
}
{
  // Nothing landed, nothing printed: an invulnerable target eats the whole blow.
  const w = world();
  const bm = unit(w, { isHero: true, swingCrit: true, abilities: [skill("AOcr", 1)] });
  const foe = unit(w, { owner: 1, team: 1, invulnerable: true });
  w.dealDamage(bm, foe, weapon());
  check("a crit that dealt nothing prints nothing", w.drainCombatTexts().length, 0);
}

console.log("\na deny leaves a '!' in the colour of the player who owned the unit");
{
  const w = world();
  const mine = unit(w, { owner: 3, team: 0, x: 640, y: 512 });
  const myOther = unit(w, { owner: 3, team: 0 });
  w.kill(mine, myOther.id);
  check("killing your own unit denies", w.drainCombatTexts().map((t) => [t.kind, t.text, t.colorSlot, t.x, t.y]), [["deny", "!", 3, 640, 512]]);
}
{
  const w = world();
  const ally = unit(w, { owner: 5, team: 0 });
  const me = unit(w, { owner: 3, team: 0 });
  w.kill(ally, me.id);
  check("…and so does killing an ALLY's unit, in the ally's colour", w.drainCombatTexts().map((t) => t.colorSlot), [5]);
}
{
  const w = world();
  const mine = unit(w, { owner: 0, team: 0, building: { queue: [], builderIds: [], constructionLeft: 0 } });
  const foe = unit(w, { owner: 1, team: 1 });
  w.kill(mine, foe.id);
  check("an enemy's kill is not a deny", w.drainCombatTexts().length, 0);
}
{
  const w = world();
  const creep = unit(w, { owner: -1, team: -1 });
  const otherCreep = unit(w, { owner: -1, team: -1 });
  w.kill(creep, otherCreep.id);
  check("a creep camp culling its own is not a deny", w.drainCombatTexts().length, 0);
}
{
  const w = world();
  const sapper = unit(w, { owner: 2, team: 0 });
  w.kill(sapper, sapper.id);
  check("a unit that killed itself denied nobody", w.drainCombatTexts().length, 0);
}
{
  const w = world();
  const orphan = unit(w, { owner: 2, team: 0 });
  w.kill(orphan, 0);
  check("an unattributed death is not a deny", w.drainCombatTexts().length, 0);
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
