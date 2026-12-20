// Headless check of Shadow Meld (`Ashm`) — the night elf racial, and the one invisibility
// that is a STANCE rather than a spell.
//
// Two halves are verified, because the ability lives in two places:
//   1. the handler (spells.ts)  — which Data column it spends, and the buff it builds
//   2. tickMeld (world.ts)      — the two break conditions no other invisibility has
//
// Numbers are the real ones from Units\AbilityData.slk, with the column meanings from
// AbilityMetaData.slk Shm1/2/3 → UI\WorldEditStrings.txt:
//   DataA "Fade Duration"      1.5   (Sshm, the instant variant, 0.1)
//   DataB "Day/Night Duration" 2.5   — unspent: named but no source says what it measures
//   DataC "Action Duration"    0.5   — likewise
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SPELL_HANDLERS } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

// --- the handler ---------------------------------------------------------------------

function def(data) {
  return {
    id: "Ashm", code: "Ashm", missileArt: "", targetArt: "", casterArt: "", specialArt: "",
    effectArt: "", areaArt: "", buffArt: "", buffFx: [], buffEffectArt: "", buffSpecialArt: "",
    levelData: [{ cost: 0, cooldown: 0, duration: 0, heroDuration: 0, castRange: 0, area: 0, castTime: 0, data, buffs: [], summon: "" }],
  };
}

function cast(data, isDay, byDay = false) {
  const caster = { id: 1, owner: 0, team: 0, hp: 500, x: 0, y: 0 };
  const log = { buffs: [], held: [] };
  const api = {
    rng: () => 0.5,
    getUnit: () => caster,
    unitsInArea: () => [caster],
    hostile: () => false,
    ally: () => true,
    spellDamage: () => {}, spellHeal: () => {}, dispel: () => {}, emitEffect: () => {},
    isDay: () => isDay,
    meldsByDay: () => byDay,
    holdPosition: (u) => log.held.push(u.id),
    applyBuff: (t, b) => log.buffs.push({ id: t.id, kind: b.kind, group: b.group, timeLeft: b.timeLeft, delay: b.delay, meld: b.meld, value: b.value }),
  };
  SPELL_HANDLERS.Ashm(api, caster, def(data), 1);
  return log;
}

// Ashm at night: one invisible buff, no duration, faded in over DataA.
{
  const log = cast([1.5, 2.5, 0.5], false);
  check("melds at night", log.buffs.length, 1);
  check("…as an invisibility", log.buffs[0].kind, "invisible");
  // Spelled out rather than compared against Infinity directly: `check` goes through
  // JSON.stringify, which turns Infinity into null and would pass for anything non-finite.
  check("…with no duration — the conditions are the duration", log.buffs[0].timeLeft === Infinity, true);
  check("…faded in over DataA \"Fade Duration\" 1.5", log.buffs[0].delay, 1.5);
  check("…marked as a meld, so tickMeld will police it", log.buffs[0].meld, true);
  check("…carrying no Backstab Damage (that is Wind Walk's)", log.buffs[0].value, 0);
  check("…and holding position, so it can't walk out of hiding", log.held, [1]);
}

// Sshm, the instant variant, is the SAME code with a shorter fade.
{
  const log = cast([0.1, 2.5, 0.5], false);
  check("the instant variant fades in 0.1s", log.buffs[0].delay, 0.1);
}

// By day the button is dead — nothing happens at all.
{
  const log = cast([1.5, 2.5, 0.5], true);
  check("refuses to meld by day", log.buffs.length, 0);
  check("…and does not take the stance either", log.held, []);
}

// …unless the unit's meld works by day: 1.31.0's Cloak of Shadows (`AIhm`, DataD `Shm4` = 1).
{
  const log = cast([1.5, 2.5, 0.5, 1], true, true);
  check("a meld that works by day melds by day", log.buffs.length, 1);
}

// --- the break conditions (tickMeld) ---------------------------------------------------

const world = new SimWorld({ width: 8, height: 8, cell: 128, blocked: new Uint8Array(64) }, 1);

function melded(over = {}) {
  const u = {
    id: 1, owner: 0, team: 0, hp: 100, x: 0, y: 0, prevX: 0, prevY: 0,
    detectRadius: 0, invisible: true, cloaked: true, inventory: [], weapons: [], abilities: [],
    baseArmor: 0, baseMaxHp: 100, baseMaxMana: 0, baseMoveSpeed: 270, baseSight: 1800,
    buffs: [{ kind: "invisible", group: "shadowmeld", timeLeft: Infinity, sourceId: 1, value: 0, value2: 0, art: "", fx: [], delay: 0, meld: true }],
    ...over,
  };
  world.units.set(u.id, u);
  return u;
}
const stillMelded = (u) => u.buffs.some((b) => b.kind === "invisible");

// Standing still in the dark: the meld holds. This is the case the whole ability exists for.
{
  world.timeOfDay = 22; // night
  const u = melded();
  world.tickMeld(u);
  check("standing still at night keeps the meld", stillMelded(u), true);
}

// Moving breaks it — Shadow Meld's own condition, the one Wind Walk does NOT have.
{
  world.timeOfDay = 22;
  const u = melded({ x: 40, prevX: 0 });
  world.tickMeld(u);
  check("moving breaks the meld", stillMelded(u), false);
}

// A shove counts as moving. Displacement is tested, not the ORDER: a melded Archer pushed by
// a collision resolve has moved whether she meant to or not.
{
  world.timeOfDay = 22;
  const u = melded({ y: 12, prevY: 0, order: "hold", moving: false });
  world.tickMeld(u);
  check("being shoved while on hold still breaks it", stillMelded(u), false);
}

// Dawn breaks a meld already in force — it is not merely a bar on casting.
{
  world.timeOfDay = 12; // midday
  const u = melded();
  world.tickMeld(u);
  check("daybreak breaks a meld already in force", stillMelded(u), false);
}

// A NON-meld invisibility (Wind Walk) is untouched by both: it survives movement and daylight.
{
  world.timeOfDay = 12;
  const u = melded({ x: 500, prevX: 0 });
  u.buffs[0].meld = false;
  u.buffs[0].group = "windwalk";
  world.tickMeld(u);
  check("Wind Walk survives moving in broad daylight", stillMelded(u), true);
}

// AKAMA (`[Naka] abilList = AInv,Apiv,Ahid`): invisible for good (`Apiv`), and his `Ahid` "Hide"
// — folded to Ashm — is the stance "Stops the unit from auto-acquiring enemies". Walking off ends
// the STANCE and nothing else: through breakInvisibility it shed his permanent invisibility too,
// and he stood visible for its two-second fade every time he stepped out of hiding.
const PERM = { kind: "invisible", group: "permInvis", timeLeft: Infinity, sourceId: 1, value: 0, value2: 0, art: "", fx: [], delay: 0 };
{
  world.timeOfDay = 22;
  const u = melded({ x: 40, prevX: 0, abilities: [{ id: "Apiv", code: "Apiv", level: 1 }] });
  u.buffs.push({ ...PERM });
  world.tickMeld(u);
  check("Akama walking out of Hide ends the meld…", u.buffs.some((b) => b.meld), false);
  check("…and keeps his permanent invisibility", u.buffs.some((b) => b.group === "permInvis"), true);
}
// …and the same for any other invisibility worn under a meld: walking is not giving yourself away.
{
  world.timeOfDay = 22;
  const u = melded({ x: 40, prevX: 0 });
  u.buffs.push({ ...PERM, group: "invisibility" });
  world.tickMeld(u);
  check("a Sorceress's Invisibility outlives the meld it was worn under", u.buffs.some((b) => b.group === "invisibility"), true);
}
// By day his Hide is a stance he may take (the invisibility it would add he has already), and
// dawn does not end it — but a plain Shadow Meld is still night-only.
{
  world.timeOfDay = 12;
  const akama = { abilities: [{ id: "Apiv", code: "Apiv", level: 1 }, { id: "Ahid", code: "Ashm", level: 1 }], inventory: [] };
  check("Akama's Hide is not barred by day", world.barredByDay(akama, "Ashm"), false);
  const u = melded({ abilities: akama.abilities });
  u.buffs.push({ ...PERM });
  world.tickMeld(u);
  check("…and midday does not end it", u.buffs.some((b) => b.meld), true);
}

// By day the BUTTON is dead, not just the effect: every door into the sim refuses the order
// (so the unit is not parked on Hold for a meld that never comes), and the card greys it off
// the same answer. At night the same ability is live.
{
  world.timeOfDay = 12;
  const archer = { abilities: [], inventory: [] };
  check("Shadow Meld is barred by day", world.barredByDay(archer, "Ashm"), true);
  check("…Wind Walk is not", world.barredByDay(archer, "AOwk"), false);
  world.timeOfDay = 22;
  check("…and Shadow Meld is live at night", world.barredByDay(archer, "Ashm"), false);
}

// HIDE TAKES ITSELF — but never out of a fight. Measured live on Echo Isles before the fix:
// an Archer on Hold re-melded between every two arrows, and one whose ATTACK target died was
// handed back as idle for a tick and melded with the next Footman still shooting at her.
{
  const w = new SimWorld({ width: 8, height: 8, cell: 128, blocked: new Uint8Array(64) }, 1);
  w.timeOfDay = 22;
  let casts = 0;
  let enemyNear = false;
  w.issueCast = () => { casts++; return true; };
  w.techMeets = () => true;
  w.acquireTarget = () => (enemyNear ? { id: 99 } : null);
  const archer = (over = {}) => ({
    id: 3, owner: 0, hp: 100, x: 0, y: 0, prevX: 0, prevY: 0, order: "idle", moving: false, swingLeft: -1,
    targetId: null, inCombat: false, cloaked: false, stunned: false, paused: false, isCreep: false,
    weapon: { acquire: 700, range: 500 }, inventory: [], buffs: [],
    abilities: [{ id: "Ashm", code: "Ashm", level: 1 }], ...over,
  });
  const tries = (over, near = false) => { casts = 0; enemyNear = near; w.tickAutoMeld(archer(over)); return casts; };
  check("an idle Archer alone at night melds", tries({}), 1);
  check("…on Hold with nobody about too", tries({ order: "hold" }), 1);
  check("an Archer on Hold shooting (between arrows) does not", tries({ order: "hold", targetId: 9, inCombat: true }), 0);
  check("…nor one still holding a target it has not reached", tries({ order: "hold", targetId: 9 }), 0);
  check("an attack's target died, an enemy still in acquisition range: no meld", tries({}, true), 0);
  check("…nor on Hold with one in range", tries({ order: "hold" }, true), 0);
  check("an Archer on an attack order never melds", tries({ order: "attack", targetId: 9 }), 0);
  check("…nor one attack-moving", tries({ order: "attackmove" }), 0);
  // A cinematic's actors stand idle between lines because the script is directing them.
  w.inCinematic = () => true;
  check("nobody hides of their own accord during a cinematic", tries({}), 0);
  w.inCinematic = () => false;
  check("…and melds again once it is over", tries({}), 1);
}

// The Hero Abilities page lists a hero's SKILLS only. The Warden carries Shadow Meld as an
// innate unit ability beside her heroAbilList; it is not learnable and a point cannot rank it.
{
  const defs = new Map([
    ["Ashm", { id: "Ashm", code: "Ashm", research: false, levels: 3, reqLevel: 1, levelSkip: 2, levelData: [{}, {}, {}] }],
    ["AEbl", { id: "AEbl", code: "AEbl", research: true, levels: 3, reqLevel: 1, levelSkip: 2, levelData: [{}, {}, {}] }],
  ]);
  defs.set("AUdd", { id: "AUdd", code: "AUdd", research: true, levels: 3, reqLevel: 1, levelSkip: 2, levelData: [{}, {}, {}] });
  const w = new SimWorld({ width: 8, height: 8, cell: 128, blocked: new Uint8Array(64) }, 1);
  w.abilities = defs;
  // The Warden's own UnitAbilities.slk row: heroAbilList AEbl,AEfk,AEsh,AEsv beside abilList AInv,Ashm.
  w.unitReg = new Map([["Ewar", { id: "Ewar", heroAbilities: ["AEbl", "AEfk", "AEsh", "AEsv"] }]]);
  const hero = {
    id: 7, typeId: "Ewar", isHero: true, level: 1, skillPoints: 1, owner: 0,
    abilities: [{ id: "Ashm", code: "Ashm", level: 1 }, { id: "AEbl", code: "AEbl", level: 0 }],
  };
  w.units.set(hero.id, hero);
  check("a hero's innate Shadow Meld is not learnable", w.learnable(hero, "Ashm"), false);
  check("…her Blink is", w.learnable(hero, "AEbl"), true);
  // A hero-class ability a SCRIPT added is not on the page either: "Abilities added through
  // triggers will not show up in the skill level list" (hiveworkshop 257081) — the whole of
  // Test of Balance's reward dialog, which adds hero spells at rank 1 and levels them by trigger.
  hero.abilities.push({ id: "AUdd", code: "AUdd", level: 1 });
  check("a trigger-added hero ability is not learnable, hero flag or no", w.learnable(hero, "AUdd"), false);
  check("…so a hero with only those has no learn page", w.hasHeroSkills({ ...hero, abilities: [{ id: "AUdd", code: "AUdd", level: 1 }] }), false);
  check("…while one with a skill of its own does", w.hasHeroSkills(hero), true);
  // (given three ranks here, so it is the learnable gate that refuses and not "already maxed")
  check("learnskill refuses Shadow Meld", w.learnAbility(7, "Ashm"), false);
  check("…and keeps the point", hero.skillPoints, 1);
}

// THE CLOAK OF SHADOWS: `[clsd] abilList = Ashm`, "Provides the Shadowmeld ability." The
// carrier gets the ability on its SHEET — so the card's button, the hotkey and issueCast all
// see it — and loses it with the cloak, along with any meld the cloak was holding.
{
  const w = new SimWorld({ width: 8, height: 8, cell: 128, blocked: new Uint8Array(64) }, 1);
  w.abilities = new Map([["Ashm", { id: "Ashm", code: "Ashm", research: false, levels: 1, levelData: [{ data: [1.5, 2.5, 0.5] }] }]]);
  w.itemReg = new Map([["clsd", { id: "clsd", abilities: ["Ashm"] }], ["rat6", { id: "rat6", abilities: ["AItg"] }]]);
  const hero = { id: 8, owner: 0, abilities: [], buffs: [], inventory: [{ id: 1, itemId: "clsd", charges: 0 }, null], pendingCast: null };
  w.syncCarriedAbilities(hero);
  check("a hero carrying a Cloak of Shadows has Shadow Meld on its sheet", hero.abilities.map((a) => [a.code, a.level]), [["Ashm", 1]]);
  w.syncCarriedAbilities(hero);
  check("…once, however many ticks pass", hero.abilities.length, 1);
  let broke = 0;
  w.breakInvisibility = () => { broke++; };
  hero.buffs.push({ kind: "invisible", group: "shadowmeld", meld: true });
  hero.inventory[0] = null;
  w.syncCarriedAbilities(hero);
  check("dropping the cloak takes the ability back off", hero.abilities.length, 0);
  check("…and ends the meld it was holding", broke, 1);
  const warden = { id: 9, owner: 0, abilities: [{ id: "Ashm", code: "Ashm", level: 1, cooldownLeft: 0, autocastOn: false }], buffs: [], inventory: [{ id: 2, itemId: "clsd", charges: 0 }] };
  w.syncCarriedAbilities(warden);
  check("a Warden's own Shadow Meld is not doubled by a cloak", warden.abilities.length, 1);
  warden.inventory[0] = null;
  w.syncCarriedAbilities(warden);
  check("…nor taken away when she drops it", warden.abilities.length, 1);
  const other = { id: 10, owner: 0, abilities: [], buffs: [], inventory: [{ id: 3, itemId: "rat6", charges: 0 }] };
  w.syncCarriedAbilities(other);
  check("an ordinary item puts nothing on the sheet", other.abilities.length, 0);
}

// NO GESTURE. `[Ashm]`/`[Sshm]` in NightElfAbilityFunc carry no `Animnames`, so the unit just
// stands and fades. Through the wound-up pipeline the Warden played her "Spell" clip every time
// tickAutoMeld hid her at night; the press must now resolve at once and start no cast clip.
{
  const w = new SimWorld({ width: 8, height: 8, cell: 128, blocked: new Uint8Array(64) }, 1);
  w.timeOfDay = 22;
  w.techMeets = () => true;
  w.abilities = new Map([["Ashm", {
    id: "Ashm", code: "Ashm", target: "none", targetFlags: [], animNames: [],
    buffFx: [], effectArt: [], casterArt: [], targetArt: [], specialArt: [], lightning: [],
    levelData: [{ cost: 0, cooldown: 0, castTime: 0, castRange: 0, area: 0, data: [1.5, 2.5, 0.5], dataStr: [] }],
  }]]);
  const warden = {
    id: 5, owner: 0, team: 0, hp: 500, x: 0, y: 0, prevX: 0, prevY: 0, mana: 0, order: "idle", moving: false,
    swingLeft: -1, targetId: null, inCombat: false, cloaked: false, stunned: false, silenced: false, paused: false,
    isCreep: false, castPoint: 0.3, castBackswing: 0.5, pendingCast: null, inventory: [], buffs: [], weapons: [],
    abilities: [{ id: "Ashm", code: "Ashm", level: 1, cooldownLeft: 0 }],
  };
  w.units.set(warden.id, warden);
  check("an automatic meld is accepted", w.issueCast(5, "Ashm", 0, 0, 0, true), true);
  check("…resolves at once, with no pending cast to wind up", warden.pendingCast, null);
  check("…starts no cast animation", w.drainCastStarts().length, 0);
  check("…still plays its Effectsound", w.drainCastFires().length, 1);
  check("…and lays the meld", warden.buffs.map((b) => b.group), ["shadowmeld"]);
}

// THE 1.31.0 CLOAK OF SHADOWS: `[clsd] abilList = AIhm`, a Shadow Meld row (code `Ashm`) with
// the day flag that release added (DataD, `Shm4` = 1; 0 on `Ashm`). It hides its Hero "by day
// and by night", by hand and by itself — and the same release lets it make a unit's OWN Shadow
// Meld work by day ("the cloak's Hide also works on a unit that has Shadowmeld").
{
  const w = new SimWorld({ width: 8, height: 8, cell: 128, blocked: new Uint8Array(64) }, 1);
  const lvl = (data) => ({ cost: 0, cooldown: 0, castTime: 0, castRange: 0, area: 0, data, dataStr: [] });
  w.abilities = new Map([
    ["Ashm", { id: "Ashm", code: "Ashm", isItem: false, research: false, levels: 1, levelData: [lvl([1.5, 2.5, 0.5, 0])] }],
    ["AIhm", { id: "AIhm", code: "Ashm", isItem: true, research: false, levels: 1, levelData: [lvl([1.5, 2.5, 0.5, 1])] }],
  ]);
  w.itemReg = new Map([["clsd", { id: "clsd", abilities: ["AIhm"] }]]);
  w.timeOfDay = 12; // midday
  const hero = { id: 11, owner: 0, abilities: [], buffs: [], inventory: [{ id: 4, itemId: "clsd", charges: 0 }], pendingCast: null };
  w.syncCarriedAbilities(hero);
  check("a 1.31 cloak puts its AIhm Hide on the sheet", hero.abilities.map((a) => [a.id, a.code]), [["AIhm", "Ashm"]]);
  check("…which is live by day", w.barredByDay(hero, "Ashm"), false);
  // tickMeld: dawn does not break a meld that works by day…
  const melded = (u) => {
    Object.assign(u, { hp: 100, x: 0, y: 0, prevX: 0, prevY: 0, cloaked: true, invisible: true });
    u.buffs = [{ kind: "invisible", group: "shadowmeld", timeLeft: Infinity, sourceId: u.id, value: 0, value2: 0, art: "", fx: [], delay: 0, meld: true }];
    w.units.set(u.id, u);
    return u;
  };
  w.tickMeld(melded(hero));
  check("…and a cloaked Hero standing in daylight stays hidden", hero.buffs.length, 1);
  const archer = { id: 12, owner: 0, abilities: [{ id: "Ashm", code: "Ashm", level: 1 }], buffs: [], inventory: [], weapons: [],
    baseArmor: 0, baseMaxHp: 100, baseMaxMana: 0, baseMoveSpeed: 270, baseSight: 1800, detectRadius: 0 };
  check("an Archer's own Shadow Meld is still barred by day", w.barredByDay(archer, "Ashm"), true);
  w.tickMeld(melded(archer));
  check("…and dawn still breaks hers", archer.buffs.length, 0);
  const warden = { id: 13, owner: 0, abilities: [{ id: "Ashm", code: "Ashm", level: 1 }], buffs: [], inventory: [{ id: 5, itemId: "clsd", charges: 0 }] };
  w.syncCarriedAbilities(warden);
  check("a Warden wearing the cloak keeps ONE Hide button", warden.abilities.map((a) => a.id), ["Ashm"]);
  check("…and it works by day while she wears it", w.barredByDay(warden, "Ashm"), false);
  warden.inventory[0] = null;
  check("…and not once she takes it off", w.barredByDay(warden, "Ashm"), true);
  // HIDE TAKES ITSELF by day too: a Hero standing about with the cloak melds of its own accord.
  let casts = 0;
  w.issueCast = () => { casts++; return true; };
  w.techMeets = () => true;
  w.acquireTarget = () => null;
  const idle = { hp: 100, x: 0, y: 0, prevX: 0, prevY: 0, order: "idle", moving: false, swingLeft: -1, targetId: null,
    inCombat: false, cloaked: false, stunned: false, paused: false, isCreep: false, weapon: { acquire: 600, range: 100 } };
  w.tickAutoMeld({ ...idle, id: 14, owner: 0, abilities: [{ id: "AIhm", code: "Ashm", level: 1 }], buffs: [], inventory: [{ id: 6, itemId: "clsd", charges: 0 }] });
  check("a cloaked Hero standing about by day melds by itself", casts, 1);
  casts = 0;
  w.tickAutoMeld({ ...idle, id: 15, owner: 0, abilities: [{ id: "Ashm", code: "Ashm", level: 1 }], buffs: [], inventory: [] });
  check("…an Archer by day does not", casts, 0);
}

// HIDE STOPS THE UNIT FROM AUTO-ACQUIRING ENEMIES ([Ashm] Ubertip) — issue #202. The press puts
// the unit on Hold, and Hold's own scan (tickHold) strikes anything inside weapon range. A
// hero who pressed Hide beside an enemy swung at it at once and spent the meld on it. Run
// through a real world: the same Hold, with and without the meld on, beside the same enemy.
{
  const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
  const WEAPON = () => ({
    enabled: true, targets: ["ground", "air", "structure"], ranged: false,
    damage: 12, baseDamage: 12, dice: 1, baseDice: 1, sides: 6,
    cooldown: 1.2, baseCooldown: 1.2, range: 90, baseRange: 90, rangeBuffer: 250,
    damagePoint: 0.4, baseDamagePoint: 0.4, backswing: 0.3, baseBackswing: 0.3,
    spillDist: 0, spillRadius: 0, baseSpillDist: 0, baseSpillRadius: 0, damageLoss: 0,
    acquire: 500, attackType: "normal", missileArt: "", missileSpeed: 0,
    launchX: 0, launchY: 0, launchZ: 0, impactZ: 0,
  });
  const spec = (id, owner, x, y, armed = true) => {
    const weapons = armed ? [WEAPON()] : [];
    return {
      id, owner, team: owner, typeId: "hfoo", x, y, facing: 0,
      hp: 100000, maxHp: 100000, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
      speed: 270, turnRate: 6, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
      sightDay: 3000, sightNight: 3000, flying: false, mechanical: false, invulnerable: false, race: "human",
      isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0, upgrades: [], moveType: "foot", collisionSize: 16,
      canFlee: true, targetedAs: "ground", deathTime: 2, name: "Footman", worker: null, depotGold: false, depotLumber: false,
      castPoint: 0, castBackswing: 0, weapons, oldWeapons: weapons,
    };
  };
  const swungAt = (hide) => {
    const w = new SimWorld(new PathingGrid({ width: 96, height: 96, flags: new Uint8Array(96 * 96) }, [0, 0]), 2);
    w.timeOfDay = 0; // midnight: a meld that dawn would end is not what this measures
    const u = w.add(spec(1, 0, 1500, 1500));
    // Unarmed, so the only blow that can land on it is the hider's — inside 90 of weapon range.
    const foe = w.add(spec(2, 1, 1560, 1500, false));
    w.issueHold(1);
    w.tick(1 / 60); // let add()'s placement settle, or the snap onto the grid reads as a step out of hiding
    if (hide) {
      u.buffs.push({ kind: "invisible", group: "shadowmeld", timeLeft: Infinity, sourceId: 1, value: 0, value2: 0, art: "", fx: [], delay: 1.5, meld: true });
      w.dropAggression(u); // what the press does as it lands (castImmediate → resolveCast)
    }
    for (let i = 0; i < 180; i++) w.tick(1 / 60);
    return foe.hp < foe.maxHp || u.targetId === 2;
  };
  check("a unit on Hold strikes an enemy inside weapon range", swungAt(false), true);
  check("…but not while it is hiding (fading in or melded)", swungAt(true), false);
}

console.log(`\n${failed ? `${failed} FAILED` : "all passed"}`);
process.exit(failed ? 1 : 0);
