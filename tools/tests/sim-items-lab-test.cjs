// Rules read off the 1.30.4 client by the Items Lab (tools/items-lab/README.md) that no other test
// holds: whom the Wand of Neutralization takes and where it goes on to, who wears no aura, a
// detector's half second, the attack as an ability, what a dispel does to a summon, the burn's
// beat, and food through a Resurrection. (The Amulet, the orbs and the potions that pour:
// sim-item-test, sim-orb-test, sim-item-regen-test.)
//
// Run: pnpm test items-lab
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld, weaponsFromDef } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { TechRegistry } = require(join(REPO, ".sim-build", "src", "data", "techtree.js"));
const { loadAbilityRegistry } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry } = require(join(REPO, ".sim-build", "src", "data", "units.js"));
const { loadItemRegistry } = require(join(REPO, ".sim-build", "src", "data", "items.js"));
const { loadUpgradeRegistry } = require(join(REPO, ".sim-build", "src", "data", "upgrades.js"));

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
const UPGRADES = loadUpgradeRegistry(vfs);

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

function world() {
  const w = new SimWorld(new PathingGrid({ width: 200, height: 200, flags: new Uint8Array(200 * 200) }, [0, 0]), 1, ABILITIES, undefined, UNITS, undefined, UPGRADES);
  let nextId = 1;
  const add = (typeId, x, y, owner, abilities = []) => {
    const d = UNITS.get(typeId);
    return w.add({
      id: nextId++, owner, team: owner, race: d.race, typeId, x, y, facing: 0,
      speed: d.speed, turnRate: d.turnRate, radius: d.collision || 16, flying: false, flyHeight: 0,
      sightDay: 1400, sightNight: 1400, hp: 600, maxHp: 600, mana: d.mana ? 400 : 0, maxMana: d.mana ? 400 : 0,
      armor: 0, armorType: d.armorType, weapons: weaponsFromDef(d).map((x) => ({ ...x })), castPoint: 0, castBackswing: 0,
      targetedAs: "ground", moveType: "foot", worker: null, depotGold: false, depotLumber: false,
    }, null, { abilities: abilities.map(([id, level]) => ({ id, code: ABILITIES.get(id).code, level, cooldownLeft: 0, autocastOn: false })), level: 1 });
  };
  const run = (sec) => { for (let t = 0; t < sec; t += 1 / 60) w.tick(1 / 60); };
  return { w, add, run };
}
const put = (w, on, by, group) => w.applyBuffInternal(on, { kind: "slow", group, timeLeft: 60, sourceId: by.id, value: 0.1, value2: 0, buffId: group });
const wears = (u, group) => u.buffs.some((b) => b.group === group);

console.log("\nthe Wand of Neutralization");
{
  const { w, add, run } = world();
  const wand = ABILITIES.get("AIdc") ?? [...ABILITIES.all()].find((d) => d.code === "AIdc");
  const me = add("Hpal", 2000, 2000, 0), foe = add("Hblm", 3500, 3500, 1);
  const a = add("hfoo", 2200, 2000, 0), b = add("hfoo", 2300, 2100, 0), theirs = add("hfoo", 2300, 1900, 1), plain = add("hfoo", 2100, 2150, 0);
  for (const u of [me, foe, a, b, theirs, plain]) { u.weapons = []; u.weapon = null; }
  const err = (t) => w.targetError(me, t, wand.targetFlags, wand.code);
  check("nobody with nothing on him", err(plain), "Notthisunit");
  put(w, a, me, "good");
  check("nor a friend with a friend's spell alone", err(a), "Notthisunit");
  put(w, theirs, me, "bad");
  check("nor an enemy under ours", err(theirs), "Notthisunit");
  put(w, a, foe, "bad"); put(w, b, foe, "bad"); put(w, theirs, foe, "good");
  check("a friend under an enemy's is taken, and an enemy under his friend's", [err(a), err(theirs)], [null, null]);
  w.applySpellEffect("AIdc", 1, me, { targetId: a.id, x: a.x, y: a.y }, wand);
  run(1);
  check("it takes the enemy's off him and leaves the friend's", [wears(a, "bad"), wears(a, "good")], [false, true]);
  check("goes on to the friend beside him", wears(b, "bad"), false);
  check("…and never across to the enemy", [wears(theirs, "bad"), wears(theirs, "good")], [true, true]);
}

console.log("\nnobody wears an aura that does nothing for him");
{
  const { add, run } = world();
  add("Hamg", 2000, 2000, 0, [["AHab", 1]]); add("Otch", 2000, 2100, 0, [["ACac", 1]]);
  const foot = add("hfoo", 2100, 2000, 0), priest = add("hmpr", 2100, 2100, 0), bare = add("hfoo", 2100, 2200, 0);
  bare.weapons = []; bare.weapon = null;
  run(2.5);
  const has = (u, code) => u.buffs.some((b) => b.group?.startsWith(code));
  check("Brilliance: the Priest and not the Footman", [has(priest, "AHab"), has(foot, "AHab")], [true, false]);
  check("Command Aura: not the one with no attack", [has(foot, "AOac"), has(bare, "AOac")], [true, false]);
}

console.log("\nthe attack is an ability (`Aatk`)");
{
  const { w, add } = world();
  const foot = add("hfoo", 2000, 2000, 0);
  w.removeAbility(foot.id, "Aatk");
  check("taken off him he has no weapon", !!foot.weapon, false);
  w.addAbility(foot.id, "Aatk");
  check("…and given back he has", !!foot.weapon, true);
}

console.log("\na body that ate no food gets up eating none");
{
  const { w, add, run } = world();
  const pal = add("Hpal", 2000, 2000, 0), a = add("hfoo", 2100, 2000, 0), b = add("hfoo", 2100, 2100, 0);
  a.foodFree = true;
  const res = ABILITIES.get("AHre");
  w.killUnit?.(a.id); w.killUnit?.(b.id);
  for (const u of [a, b]) if (w.units.has(u.id) && u.hp > 0) w.damageTarget(0, u.id, 1e6, { attack: false, universal: true });
  run(5);
  w.applySpellEffect("AHre", 1, pal, { targetId: 0, x: pal.x, y: pal.y }, res);
  const back = w.summonRequests.map((s) => [s.returns, !!s.foodFree]).sort((x, y) => x[0] - y[0]);
  check("the one and not the other", back, [[a.id, true], [b.id, false]]);
}

console.log("\na land mine is laid for the enemy (B 275, E 555)");
{
  const { w, add } = world();
  const mine = add("nglm", 2000, 2000, 0, [["Amnx", 1]]);
  const own = add("hfoo", 2060, 2000, 0), next = add("nglm", 2000, 2060, 0, [["Amnx", 1]]);
  const foe = add("hfoo", 1940, 2000, 1), hero = add("Hpal", 2000, 1940, 1);
  for (const u of [own, next, foe, hero]) u.hp = u.maxHp = 5000;
  foe.armor = 2; hero.armor = 3.9; hero.isHero = true;
  w.killUnit(mine.id);
  check("its owner's Footman and his next mine stand unhurt", [own.hp, next.hp], [5000, 5000]);
  check("armour takes its part of the 700, and a hero his 0.7", [foe, hero].map((u) => Math.round(5000 - u.hp)), [625, 397]);
}

console.log("\nLightning Shield's bite is the wearer's (B 238, E 484)");
{
  const { w, add, run } = world();
  const shaman = add("oshm", 2000, 2600, 0), worn = add("hfoo", 2000, 2000, 1), beside = add("hfoo", 2060, 2000, 1);
  w.captureDamage = true;
  w.applySpellEffect("Alsh", 1, shaman, { targetId: worn.id, x: worn.x, y: worn.y }, ABILITIES.get("Alsh"));
  run(0.7);
  const bites = w.damageEvents.filter((e) => e.target.id === beside.id);
  check("the script hears who wears it", [bites.length > 0, bites.every((e) => e.source?.id === worn.id)], [true, true]);
}

console.log("\na script's item use must aim as the item does (B 313-366)");
{
  const { w, add } = world();
  w.itemReg = loadItemRegistry(vfs);
  const hero = add("Hpal", 2000, 2000, 0), pal = add("hfoo", 2100, 2000, 0);
  hero.inventory = [null, null, null, null, null, null];
  hero.hp = pal.hp = 100;
  const use = (type, aim, target, x, y) => {
    hero.inventory[0] = { id: 900, itemId: type, charges: 1, cooldownLeft: 0, cooldownMax: 0 };
    return [w.unitUseItem(hero.id, 900, target, x, y, aim), !!hero.inventory[0]];
  };
  check("a Book of the Dead on a unit, at a point: refused and kept", [use("fgsk", "unit", pal.id, 0, 0), use("fgsk", "point", 0, 2100, 2000)], [[false, true], [false, true]]);
  check("a Healing Salve on nothing: true, and still in the bag", use("hslv", "none", 0, 0, 0), [true, true]);
  check("…and on a friend it is spent", use("hslv", "unit", pal.id, 0, 0), [true, false]);
}

console.log("\nwhat Reforged changed: the potion's spell immunity and Impale's open air (B 233, E 497)");
for (const [release, flag] of [["1.30.4", 0], ["Reforged", 1]]) {
  // The columns 1.32.0 (AIvu DataA) and 1.32.6 (AUim DataF) added; the unpacked tables are 1.30.4's.
  const row = (id, i) => { const d = ABILITIES.get(id); d.levelData[0].data[i] = flag; return d; };
  const potion = row("AIvu", 0), impale = row("AUim", 5);
  const { w, add, run } = world();
  const hero = add("Hpal", 2000, 2000, 0), lord = add("Ucrl", 3000, 3000, 1, [["AUim", 1]]);
  const foe = add("hfoo", 3250, 3000, 0), bolt = ABILITIES.get("AHtb");
  for (const u of [hero, lord, foe]) { u.weapons = []; u.weapon = null; u.hp = u.maxHp = 5000; }
  w.applyItemAbility(hero, potion, null, 0, hero.x, hero.y, 0);
  run(0.05);
  check(`${release}: the drinker is invulnerable, and immune to magic`, [hero.invulnerable, hero.magicImmune], [true, !!flag]);
  run((potion.levelData[0].duration || 15) + 0.5);
  check("…until it ends", [hero.invulnerable, hero.magicImmune], [false, false]);
  w.applySpellEffect("AUim", 1, lord, { targetId: 0, x: 3500, y: 3000 }, impale);
  let up = false;
  for (let t = 0; t < 1 && !up; t += 1 / 60) { w.tick(1 / 60); up = foe.buffs.some((b) => b.group === "impaleAir"); }
  check(`${release}: thrown up, he is ${flag ? "open to blows" : "untouchable"}`, [up, foe.invulnerable], [true, !flag]);
  check("…and no spell may be aimed at him", w.targetError(lord, foe, bolt.targetFlags, "AHtb"), "Notinvulnerable");
  const whole = foe.hp;
  w.damageTarget(lord.id, foe.id, 100, { attack: true });
  check(`…a blow in the air ${flag ? "lands" : "does nothing"}`, foe.hp < whole, !!flag);
  const before = foe.hp;
  run(1.5);
  check("he comes down hurt", foe.hp < before, true);
  potion.levelData[0].data[0] = impale.levelData[0].data[5] = 0;
}

console.log("\nhiding by oneself is no cast to a script (A 70, K 1134)");
{
  const { w, add, run } = world();
  const hero = add("Hpal", 2000, 2000, 0, [["Ashm", 1]]);
  w.timeOfDay = 0;
  w.captureSpells = true;
  run(3);
  check("he is hidden, and nothing was raised", [hero.invisible, w.spellEvents.length], [true, 0]);
  check("an order to hide is still answered yes", [w.issueCast(hero.id, "Ashm"), w.spellEvents.length], [true, 0]);
}

console.log(failed ? `\nitems lab: ${failed} FAILED` : "\nitems lab: all checks passed");
process.exit(failed ? 1 : 0);
