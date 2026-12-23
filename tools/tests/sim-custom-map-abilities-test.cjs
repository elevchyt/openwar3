// The ability rows NO stock unit, hero or item carries — they matter only when a custom map
// hands one out (docs/abilities-audit.md listed 27 of them as todo). Each case grants the row to
// a unit built from the install's own data and checks the effect against the row's own columns,
// so every number asserted is the game's column, not a transcription.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld, weaponsFromDef } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { loadAbilityRegistry, KNOWN_ABILITIES } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry, autoArmed } = require(join(REPO, ".sim-build", "src", "data", "units.js"));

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
const UNITS = loadUnitRegistry(vfs);

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

// A small item table of our own: one item per item row under test, plus two of level 3 for
// Random Item to choose between.
const item = (id, abils, over = {}) => ({
  id, name: id, description: "", icon: "", tip: "", hotkey: "", buttonX: -1, buttonY: -1,
  model: "", scale: 1, gold: 0, lumber: 0, level: 3, classType: "Permanent", abilities: abils,
  charges: 0, cooldownGroup: "", ignoreCooldown: false, usable: true, perishable: false,
  powerup: false, droppable: true, sellable: true, pawnable: true, pickRandom: true,
  maxHp: 75, stockMax: 1, stockRegen: 120, stockStart: 0, ...over,
});
const ITEM_LIST = [item("sigh", ["AIsi"]), item("soul", ["Asou"]), item("rand", ["AIri"], { usable: true, charges: 1, perishable: true }), item("tomd", ["AIaa"], { powerup: true }), item("lvl3", []), item("oth3", [])];
const ITEMS = new Map(ITEM_LIST.map((i) => [i.id, i]));
const ITEM_REG = {
  get: (id) => ITEMS.get(id), has: (id) => ITEMS.has(id),
  chooseRandom: (cls, level, rng) => {
    const pool = ITEM_LIST.filter((i) => (level < 0 || i.level === level) && (!cls || i.classType === cls));
    return pool.length ? pool[Math.floor(rng() * pool.length)] : null;
  },
};

const W = 200, H = 200;
const DT = 1 / 32;
function world() {
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  return new SimWorld(grid, 1, ABILITIES, ITEM_REG, UNITS);
}
let nextId = 1;
function spawn(w, typeId, x, y, owner, team) {
  const def = UNITS.get(typeId);
  if (!def) throw new Error(`no unit ${typeId}`);
  const abilities = [];
  for (const id of def.abilities) {
    const a = ABILITIES.get(id);
    if (a && KNOWN_ABILITIES[a.code]) abilities.push({ id, code: a.code, level: 1, cooldownLeft: 0, autocastOn: autoArmed(def, id, a.code) });
  }
  const flying = def.moveType === "fly";
  return w.add(
    {
      id: nextId++, owner, team, race: def.race, typeId: def.id, x, y, facing: 0,
      speed: def.speed, turnRate: def.turnRate, radius: def.collision || 16, flying, flyHeight: flying ? def.moveHeight : 0,
      sightDay: def.sightDay || 1400, sightNight: def.sightNight || 800,
      hp: def.hitPoints, maxHp: def.hitPoints, mana: def.mana, maxMana: def.mana,
      armor: def.armor, armorType: def.armorType, weapons: weaponsFromDef(def),
      castPoint: def.castPoint, castBackswing: def.castBackswing, targetedAs: flying ? "air" : "ground", moveType: flying ? "fly" : "foot",
      worker: null, depotGold: false, depotLumber: false, isHero: def.isHero,
    },
    null,
    { abilities, level: def.level, isPeon: def.classification.includes("peon"), building: def.isBuilding ? {} : undefined },
  );
}
/** Put ability `id` on a unit's sheet, as a map's w3u edit does. */
function grant(w, u, id, autocastOn = false) {
  const a = ABILITIES.get(id);
  u.abilities.push({ id, code: a.code, level: 1, cooldownLeft: 0, autocastOn });
  w.recomputeStats(u);
}
const BUILT = () => ({ constructionLeft: 0, buildTimeTotal: 60, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: 0, rallyY: 0, rallyKind: "point", rallyTargetId: 0, producesUnits: false });
const run = (w, secs) => { for (let t = 0; t < secs; t += DT) w.tick(DT); };
const C = 3200;
const lvl = (id, rank = 1) => ABILITIES.get(id).levelData[rank - 1];
function caster(w, typeId, x, y) {
  const u = spawn(w, typeId, x, y, 0, 0);
  u.baseMaxMana = u.maxMana = u.mana = 2000;
  u.weapons = [];
  return u;
}
function dummy(w, typeId, x, y, owner = 1, team = 1) {
  const u = spawn(w, typeId, x, y, owner, team);
  u.hpRegen = 0;
  u.baseManaRegen = u.manaRegen = 0;
  u.speed = 0;
  u.weapons = [];
  for (const a of u.abilities) a.autocastOn = false;
  return u;
}

console.log("Every row is on the engine's list now (KNOWN_ABILITIES)");
{
  const rows = ["Abdt", "Asod", "Asla", "Aetl", "Attu", "Achl", "Afir", "Afih", "Afin", "Afio", "Afiu", "ANmr", "Adch", "Arpb", "Amdf", "Acoa", "Acoh", "Atlp", "Atdp", "AAns", "Ansp", "AIri", "AIdm", "AIzb", "AIaa", "AIsi", "Asou"];
  check("27 rows, every one known", rows.filter((id) => KNOWN_ABILITIES[ABILITIES.get(id)?.code]).length, 27);
}

console.log("Mind Rot (ANmr): DataA mana a SECOND for Dur1 (HeroDur1 on a hero)");
{
  const w = world();
  const me = caster(w, "Hpal", C, C);
  grant(w, me, "ANmr");
  const sorc = dummy(w, "hsor", C + 200, C);
  sorc.baseMaxMana = sorc.maxMana = sorc.mana = 600;
  w.recomputeStats(sorc);
  check("the row: 5 a second, 30 s on a unit", [lvl("ANmr").data[0], lvl("ANmr").duration], [5, 30]);
  check("the press is accepted", w.issueCast(me.id, "ANmr", sorc.id), true);
  run(w, 11);
  const lost = 600 - sorc.mana;
  check("about 50 mana gone after 10 s of the drain", lost > 40 && lost < 60, true);
}

console.log("Disenchant (Adch): buffs off everything in Area1, DataB to a summon");
{
  const w = world();
  const me = caster(w, "Hpal", C, C);
  grant(w, me, "Adch");
  const foot = dummy(w, "hfoo", C + 300, C);
  w.applyBuffInternal(foot, { kind: "haste", group: "bloodlust", timeLeft: 30, sourceId: 0, value: 0.25, value2: 0.4 });
  const wolf = dummy(w, "osw1", C + 320, C + 20);
  wolf.isSummon = true;
  const hp0 = wolf.hp;
  check("the row: Area1 200, DataB 300", [lvl("Adch").area, lvl("Adch").data[1]], [200, 300]);
  check("the press is accepted", w.issueCast(me.id, "Adch", 0, C + 300, C), true);
  run(w, 2);
  check("the Footman's Bloodlust is gone", foot.buffs.some((b) => b.group === "bloodlust"), false);
  check("the summon took 300 (or died of it)", wolf.hp <= 0 || hp0 - wolf.hp === 300, true);
}

console.log("Replenish (Arpb): DataA life and DataB mana on one friend; refused when both are full");
{
  const w = world();
  const me = caster(w, "Hpal", C, C);
  grant(w, me, "Arpb");
  const ally = dummy(w, "hsor", C + 100, C, 0, 0);
  ally.hp = ally.maxHp - 100;
  ally.mana = 0;
  check("the row: 25 / 25", [lvl("Arpb").data[0], lvl("Arpb").data[1]], [25, 25]);
  const hp0 = ally.hp;
  check("the press is accepted", w.issueCast(me.id, "Arpb", ally.id), true);
  run(w, 2);
  // (a point or two of the Sorceress's own regeneration rides along over the two seconds)
  const gained = [ally.hp - hp0, ally.mana];
  check("25 life and 25 mana", gained.every((g) => g >= 25 && g < 28), true);
  ally.hp = ally.maxHp;
  ally.mana = ally.maxMana;
  check("…and nothing to do on a whole unit", w.targetError(me, ally, ABILITIES.get("Arpb").targetFlags, "Arpb") !== null, true);
}

console.log("Magic Defense (Amdf): a stance — immune and slowed by DataC while on");
{
  const w = world();
  const u = dummy(w, "hfoo", C, C, 0, 0);
  u.speed = u.baseSpeed;
  grant(w, u, "Amdf");
  const free = u.speed;
  check("off: not immune", u.magicImmune, false);
  w.toggleAutocast(u.id, "Amdf");
  w.recomputeStats(u);
  check("on: magic immune", u.magicImmune, true);
  check("on: walks at 1 − DataC (0.33)", Math.round(u.speed), Math.round(free * (1 - lvl("Amdf").data[2])));
}

console.log("Ethereal (Aetl): born ethereal");
{
  const w = world();
  const u = dummy(w, "hfoo", C, C);
  check("before", u.ethereal, false);
  grant(w, u, "Aetl");
  check("with Aetl on its sheet", u.ethereal, true);
}

console.log("Burrow Detection (Abdt): Rng1 900 — but only if its Detection Type is not 0");
{
  const w = world();
  const u = dummy(w, "hfoo", C, C);
  grant(w, u, "Abdt");
  check("the stock row's DataA is 0: it detects nothing", u.detectRadius, 0);
  const row = lvl("Abdt");
  const was = row.data[0];
  row.data[0] = 3;
  w.recomputeStats(u);
  check("a map that sets it: 900", u.detectRadius, 900);
  row.data[0] = was;
}

console.log("Spawn Skeleton (Asod): DataA of DataB where it died");
{
  const w = world();
  const u = dummy(w, "hfoo", C, C);
  grant(w, u, "Asod");
  w.drainSummonRequests();
  w.landDamage(u, 100000, 0, false);
  const kind = lvl("Asod").dataStr[1];
  // Spawning is the controller's (drainSummonRequests): what the sim asks for is the answer.
  const asked = w.drainSummonRequests().filter((r) => r.unitId === kind && r.owner === u.owner);
  check(`DataA (${lvl("Asod").data[0]}) ${kind} asked for where it fell`, asked.length, lvl("Asod").data[0]);
}

console.log("Mount Hippogryph (Acoa): the CLICKED partner, not the nearest");
{
  const w = world();
  const archer = dummy(w, "earc", C, C, 0, 0);
  grant(w, archer, "Acoa");
  const near = dummy(w, "ehip", C + 60, C, 0, 0);
  const far = dummy(w, "ehip", C + 90, C + 60, 0, 0);
  for (const h of [near, far]) { h.speed = h.baseSpeed; }
  check("the press is accepted", w.issueCast(archer.id, "Acoa", far.id), true);
  run(w, 6);
  check("the archer became the rider", archer.typeId, lvl("Acoa").summon);
  check("…with the clicked one, the other still there", [w.units.has(far.id), w.units.has(near.id)], [false, true]);
}

console.log("Spy (Ansp): priced per enemy structure, sold by a neutral building");
{
  const w = world();
  const lab = spawn(w, "ngad", C, C, 15, 15);
  lab.neutralPassive = true;
  lab.building = BUILT();
  lab.abilities.push({ id: "Ansp", code: "Ansp", level: 1, cooldownLeft: 0, autocastOn: false });
  dummy(w, "hfoo", C + 100, C, 0, 0);
  const enemyHall = spawn(w, "htow", C + 3000, C + 3000, 1, 1);
  enemyHall.building = BUILT();
  const enemyFarm = spawn(w, "hhou", C - 3000, C + 3000, 1, 1);
  enemyFarm.building = BUILT();
  w.stashOf(0).gold = 1000;
  w.stashOf(0).lumber = 0;
  check("two structures: 2 × DataA 100", w.neutralPrice(lab.id, 0, "Ansp"), { gold: 2 * lvl("Ansp").data[0], lumber: 0 });
  check("bought", w.neutralCast(lab.id, 0, "Ansp", 0, 0), true);
  check("…for 200", w.stashOf(0).gold, 800);
}

console.log("Charge Gold and Lumber (AAns): the owner pays DataA / DataB");
{
  const w = world();
  const u = caster(w, "Hpal", C, C);
  grant(w, u, "AAns");
  w.stashOf(0).gold = 100;
  w.stashOf(0).lumber = 0;
  check("the press is accepted", w.issueCast(u.id, "AAns"), true);
  run(w, 2);
  check("50 gold gone", w.stashOf(0).gold, 100 - lvl("AAns").data[0]);
}

console.log("Sight Range Bonus (AIsi) and the damage tome (AIaa)");
{
  const w = world();
  const h = spawn(w, "Hpal", C, C, 0, 0);
  const day = h.sightDay, night = h.sightNight;
  h.inventory[0] = { id: 9001, itemId: "sigh", charges: 0, cooldownLeft: 0 };
  w.recomputeStats(h);
  check("+DataA 500 by day and by night", [h.sightDay - day, h.sightNight - night], [500, 500]);
  const dmg = h.weapon.damage;
  w.applyPowerup(h, ITEMS.get("tomd"));
  check("+DataA 3 damage for good", h.weapon.damage - dmg, lvl("AIaa").data[0]);
}

console.log("Soul Possession (Asou): its buff worn while the item is carried");
{
  const w = world();
  const h = spawn(w, "Hpal", C, C, 0, 0);
  h.inventory[1] = { id: 9002, itemId: "soul", charges: 0, cooldownLeft: 0 };
  run(w, 0.1);
  check("carried: the BIsv mark is on", h.buffs.some((b) => b.group === "item:soulpossession"), true);
  h.inventory[1] = null;
  run(w, 0.1);
  check("dropped: gone", h.buffs.some((b) => b.group === "item:soulpossession"), false);
}

console.log("Random Item (AIri): the aimed item becomes another of its level");
{
  const w = world();
  const h = spawn(w, "Hpal", C, C, 0, 0);
  h.inventory[0] = { id: 9003, itemId: "rand", charges: 1, cooldownLeft: 0 };
  h.inventory[1] = { id: 9004, itemId: "lvl3", charges: 0, cooldownLeft: 0 };
  w.useItem(h.id, 0, 0, h.x, h.y, 9004);
  run(w, 1);
  const now = h.inventory[1]?.itemId;
  check("slot 2 holds a different level-3 item", !!now && now !== "lvl3" && ITEMS.get(now).level === 3, true);
}

console.log("Tank Turret (Attu): a swing does not wait for the hull to turn");
{
  const w = world();
  const u = dummy(w, "hfoo", C, C, 0, 0);
  u.facing = Math.PI;
  u.desiredFacing = 0;
  check("without it, facing the wrong way is not facing", w.facesTarget(u, 0.1), false);
  grant(w, u, "Attu");
  check("with it, the gun turns", w.facesTarget(u, 0.1), true);
}

console.log("Hwe2 (DataA): a summon row says how many bodies one cast makes");
{
  // The Phoenix Flames edits a Water Elemental row to five workers and a Hawk row to six.
  const summoned = (id, count) => {
    const l = lvl(id), was = l.data[0];
    if (count) l.data[0] = count;
    const w = world();
    const u = caster(w, "hfoo", C, C);
    grant(w, u, id);
    const ok = w.issueCast(u.id, id, 0, C + 100, C);
    let n = 0;
    for (let t = 0; t < 3; t += DT) { w.tick(DT); n += w.drainSummonRequests().length; }
    l.data[0] = was;
    return ok ? n : "refused";
  };
  for (const id of ["AHwe", "ANsw", "ANsg", "ANsq", "AEst", "AHpx", "AOsw"]) {
    check(`${id}: the stock row calls one`, summoned(id), 1);
    check(`${id}: edited to 6, it calls six`, summoned(id, 6), 6);
  }
}

if (failed) {
  console.log(`\n${failed} FAILED`);
  process.exit(1);
}
console.log("\nall passed");
