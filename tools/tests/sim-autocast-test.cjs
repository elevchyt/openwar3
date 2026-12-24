// Headless check of autocast PRIORITY and autocast REACH (issue #94).
//
// Two rules, both taken from the game rather than invented:
//
//  * An order suppresses autocast, but attack-move / patrol / stop do not — Liquipedia
//    (Autocast): "If a unit is given a order, it usually prioritizes this order and does not
//    cast the autocast ability until the order is finished", with attack-move, patrol, stop
//    and hold position called out as leaving autocast active. An attack the Priest picked up
//    by ITSELF never beats his Heal. What an EXPLICIT single-target Attack command
//    (`attackOrdered`) buys is the WALK, not the fight: while he is still closing on the
//    target the group was pointed at he marches with them and casts nothing, and once he is
//    in striking distance of it the Heal comes first again — an army's healer is not an
//    archer, and a group order that turned him into one is the bug this half guards.
//  * The search reaches the caster's ACQUISITION range, not the spell's cast range —
//    "Any friendly unit within acquisition range of the Priest will be automatically healed"
//    (Warcraft Wiki, Priest), and autocast "can cause it to move in order to cast their
//    spell" (Liquipedia). Real real numbers: Priest `acquire` 600 (Units\UnitWeapons.slk)
//    against Heal `Rng1` 250 / `Cost1` 5 (Units\AbilityData.slk).
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

// Heal (`Ahea`) as the real row has it.
const HEAL = {
  id: "Ahea", code: "Ahea", target: "unit",
  targetFlags: ["air", "ground", "friend", "vuln", "invu", "self", "organic", "nonancient", "neutral"],
  levelData: [{ cost: 5, cooldown: 1, castRange: 250, area: 0, duration: 0, heroDuration: 0, castTime: 0, data: [25], buffs: [], summon: "" }],
};

/**
 * Abolish Magic (`Aadm`) as the 1.30.4 row has it — `targs1` with NO allegiance flag, `Rng1`
 * 500, `Cost1` 50. The missing flag is the whole of the last section of this file: read as "not
 * friendly" it made the Dryad a hunter, firing at the nearest enemy whether or not it carried
 * anything, and never freeing an ally from anything.
 */
const ABOLISH = {
  id: "Aadm", code: "Aadm", target: "unit", autocast: true,
  targetFlags: ["air", "ground", "ward", "invu", "vuln", "tree"],
  levelData: [{ cost: 50, cooldown: 0, castRange: 500, area: 0, duration: 0, heroDuration: 0, castTime: 0, data: [0, 250], buffs: [], summon: "" }],
};

/** Bloodlust (`Ablo`) as the 1.30.4 row has it — `targs1` "air,ground,friend,organic,self,neutral",
 *  `Cost1` 35, `Rng1` 600, `Cool1` 1, `BuffID1` Bblo. */
const BLOODLUST = {
  id: "Ablo", code: "Ablo", target: "unit", autocast: true,
  targetFlags: ["air", "ground", "friend", "organic", "self", "neutral"],
  levelData: [{ cost: 35, cooldown: 1, castRange: 600, area: 0, duration: 60, heroDuration: 60, castTime: 0, data: [0.4, 0.25], buffs: ["Bblo"], summon: "" }],
};

/** Slow (`Aslo`) as the 1.30.4 row has it — `targs1` "air,ground,enemy", `Cost1` 50, `Rng1` 700,
 *  `Dur1` 60 / `HeroDur1` 10, DataA 0.6 move / DataB 0.25 attack, `BuffID1` Bslo. `buffFx` empty
 *  so the real handler's `fx(def)` stamps `buffId` off `buffs` and nothing else. */
const SLOW = {
  id: "Aslo", code: "Aslo", target: "unit", autocast: true, buffFx: [], buffArt: "", targetArt: "",
  targetFlags: ["air", "ground", "enemy"],
  levelData: [{ cost: 50, cooldown: 1, castRange: 700, area: 0, duration: 60, heroDuration: 10, castTime: 0, data: [0.6, 0.25], buffs: ["Bslo"], summon: "" }],
};

/** The Priest's ranged slot — `acquire` 600 is the number this whole issue turns on. */
// Every `base*` twin is spelled out because recomputeStats REBUILDS the live fields off them
// each tick (`w.range = w.baseRange + upg.range`) — leave one out and the weapon's range comes
// back NaN, which reads as "never in range of anything" everywhere a band is measured.
const PRIEST_WEAPON = {
  enabled: true, targets: ["ground", "air", "structure"], acquire: 600, range: 600, baseRange: 600, rangeBuffer: 250,
  dice: 1, baseDice: 1, sides: 2, base: 9, damage: 9, baseDamage: 9, cooldown: 1.9, baseCooldown: 1.9, rangeMotionBuffer: 250,
  damagePoint: 0.3, baseDamagePoint: 0.3, backswing: 0.3, baseBackswing: 0.3, baseSpillDist: 0, baseSpillRadius: 0,
  attackType: "magic", ranged: true,
  projectile: "", projectileSpeed: 900, areaFull: 0, areaMid: 0, areaSmall: 0,
  factorMid: 0, factorSmall: 0, dieUp: 0, launchX: 0, launchY: 0, launchZ: 0,
  spillDist: 0, spillRadius: 0, damageLoss: 0,
};
const FOOTMAN_WEAPON = { ...PRIEST_WEAPON, acquire: 500, range: 90, baseRange: 90, ranged: false, attackType: "normal" };

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

/** A fresh world over open ground. Each case gets its own so nothing leaks between them. */
function world() {
  const W = 64, H = 64;
  const g = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [-(W * 32) / 2, -(H * 32) / 2]);
  const w = new SimWorld(g, 1);
  const rows = { Ahea: HEAL, Aadm: ABOLISH, Ablo: BLOODLUST, Aslo: SLOW };
  w.abilities = { get: (id) => rows[id], all: () => Object.values(rows) };
  return w;
}

let nextId = 1;
function add(w, over) {
  const u = w.add({
    id: nextId++, owner: 0, team: 0, typeId: "hfoo", x: 0, y: 0, facing: 0,
    hp: 500, maxHp: 500, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 0.6, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
    weapon: FOOTMAN_WEAPON, weapons: [FOOTMAN_WEAPON], oldWeapons: [FOOTMAN_WEAPON],
    sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800,
    castPoint: 0, castBackswing: 0,
    flying: false, mechanical: false, invulnerable: false, race: "human",
    isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0,
    abilities: [], upgrades: [], moveType: "foot", collisionSize: 16,
    canFlee: true, targetedAs: "ground", deathTime: 2, name: "Footman",
    worker: null, depotGold: false, depotLumber: false,
    ...over,
  });
  // add() settles a spawn onto a free cell; put it back where the case asked for it.
  u.x = over.x ?? 0;
  u.y = over.y ?? 0;
  return u;
}

/** A Priest with Heal on autocast. */
function priest(w, over = {}) {
  const u = add(w, {
    typeId: "hmpr", hp: 290, maxHp: 290, mana: 200, maxMana: 200,
    weapon: PRIEST_WEAPON, weapons: [PRIEST_WEAPON], oldWeapons: [PRIEST_WEAPON], name: "Priest",
    ...over,
  });
  u.abilities = [{ id: "Ahea", code: "Ahea", level: 1, cooldownLeft: 0, autocastOn: true }];
  u.mana = 200;
  return u;
}

// --- reach: the search runs to acquisition range and walks the rest ---
{
  const w = world();
  const p = priest(w, { x: 0, y: 0 });
  const hurt = add(w, { x: 500, y: 0, hp: 100, maxHp: 220 }); // past Heal's 250, inside acquire 600
  check("a wounded ally past cast range but inside acquisition range is taken", w.tickAutocast(p), true);
  check("…as a cast order aimed at it", [p.order, p.pendingCast.targetId], ["cast", hurt.id]);
  check("…flagged as autocast, so the approach can give up", p.pendingCast.auto, true);
  check("…with Heal's own 250 as the range to close to", p.pendingCast.range, 250);
}

// --- reach: and stops at acquisition range ---
{
  const w = world();
  const p = priest(w, { x: 0, y: 0 });
  add(w, { x: 900, y: 0, hp: 100, maxHp: 220 }); // past acquire 600
  check("a wounded ally past acquisition range is not", w.tickAutocast(p), false);
  check("…and the Priest keeps its order", p.order, "idle");
}

// --- priority: an attack the unit picked up itself yields ---
{
  const w = world();
  const p = priest(w, { x: 0, y: 0 });
  const foe = add(w, { owner: 1, team: 1, x: 300, y: 0 });
  const hurt = add(w, { x: 200, y: 0, hp: 100, maxHp: 220 });
  w.issueAttack(p.id, foe.id); // no `ordered` flag: this is the unit's own auto-acquisition
  check("…which really is an attack order", [p.order, p.attackOrdered], ["attack", false]);
  w.tickAttack(p, 0.1);
  check("an AUTO-acquired attack gives way to Heal", [p.order, p.pendingCast && p.pendingCast.targetId], ["cast", hurt.id]);
}

// --- priority: an explicit Attack command buys the WALK, not the fight ---
{
  // The group is told to attack something across the field. The Priest marches with it —
  // he does not peel off to heal a straggler behind him — and that is the whole of what the
  // Attack command wins: while he is still closing, the order holds.
  const w = world();
  const p = priest(w, { x: 0, y: 0 });
  const foe = add(w, { owner: 1, team: 1, x: 1500, y: 0 }); // past the Priest's 600 range
  add(w, { x: 200, y: 0, hp: 100, maxHp: 220 });
  w.issueAttack(p.id, foe.id, false, true); // the player clicked Attack on that one unit
  w.tickAttack(p, 0.1);
  check("marching to a commanded target, the Priest keeps marching", [p.order, p.targetId], ["attack", foe.id]);
}

// --- priority: …and once the fight is joined, Heal comes first anyway ---
{
  const w = world();
  const p = priest(w, { x: 0, y: 0 });
  const foe = add(w, { owner: 1, team: 1, x: 300, y: 0 }); // inside the Priest's 600 — he is in it
  const hurt = add(w, { x: 200, y: 0, hp: 100, maxHp: 220 });
  w.issueAttack(p.id, foe.id, false, true);
  w.tickAttack(p, 0.1);
  check("in the fight, Heal outranks the commanded attack", [p.order, p.pendingCast && p.pendingCast.targetId], ["cast", hurt.id]);
  check("…and he goes back to the target he was told to kill", p.pendingCast.resume, { kind: "attack", id: foe.id, force: false });
  // Run the cast out: instant (castTime 0, no castPoint/backswing) → endCast on the next tick.
  w.tickCast(p, 0.1);
  w.tickCast(p, 0.1);
  check("…which is exactly what he does", [p.order, p.targetId, p.attackOrdered], ["attack", foe.id, true]);
  check("…having actually healed", hurt.hp > 100, true);
}

// --- priority: a commanded fight with nothing to heal is just a fight ---
{
  const w = world();
  const p = priest(w, { x: 0, y: 0 });
  const foe = add(w, { owner: 1, team: 1, x: 300, y: 0 });
  const hurt = add(w, { x: 200, y: 0, hp: 100, maxHp: 220 });
  w.issueAttack(p.id, foe.id, false, true);
  hurt.hp = hurt.maxHp; // nobody needs healing…
  w.tickAttack(p, 0.1);
  check("nothing to heal: the Priest attacks", [p.order, p.targetId], ["attack", foe.id]);
  hurt.hp = 100;
  p.mana = 4; // …and neither does an empty mana pool stop the fight (Heal costs 5)
  w.tickAttack(p, 0.1);
  check("no mana: the Priest attacks", [p.order, p.targetId], ["attack", foe.id]);
}

// --- priority: in the fight the autocast reaches as far as it does anywhere else ---
{
  // A Priest's weapon is 600 and his Heal is 250, so in a real fight the men he is there to
  // keep alive are past his cast range and he has to walk. Refusing that would have been a
  // healer who heals whatever happens to be beside him and nothing else.
  const w = world();
  const p = priest(w, { x: 0, y: 0 });
  const foe = add(w, { owner: 1, team: 1, x: 300, y: 0 });
  const hurt = add(w, { x: 500, y: 0, hp: 100, maxHp: 220 }); // past Heal's 250, inside acquire 600
  w.issueAttack(p.id, foe.id, false, true);
  w.tickAttack(p, 0.1);
  check("a wounded ally out of Heal's range but inside his own is walked to", [p.order, p.pendingCast && p.pendingCast.targetId], ["cast", hurt.id]);
  check("…and the commanded target is still waiting for him", p.pendingCast.resume, { kind: "attack", id: foe.id, force: false });
}

// --- priority: attack-move heals before it shoots ---
{
  const w = world();
  const p = priest(w, { x: 0, y: 0 });
  add(w, { owner: 1, team: 1, x: 400, y: 0 }); // an enemy well inside acquisition range
  const hurt = add(w, { x: 200, y: 0, hp: 100, maxHp: 220 });
  p.order = "attackmove";
  p.amDestX = 2000;
  p.amDestY = 0;
  w.tickAttackMove(p, 0.1);
  check("attack-move casts instead of acquiring the enemy", [p.order, p.pendingCast && p.pendingCast.targetId], ["cast", hurt.id]);
  check("…and remembers to resume the march afterwards", p.pendingCast.resume, { kind: "attackmove", x: 2000, y: 0 });
}

// --- the off switches: autocast toggled off, and no mana ---
{
  const w = world();
  const p = priest(w, { x: 0, y: 0 });
  add(w, { x: 200, y: 0, hp: 100, maxHp: 220 });
  p.abilities[0].autocastOn = false;
  check("autocast off: nothing is cast", w.tickAutocast(p), false);
  p.abilities[0].autocastOn = true;
  p.mana = 4; // Heal costs 5
  check("not enough mana: nothing is cast", w.tickAutocast(p), false);
}

// --- nobody is hurt ---
{
  const w = world();
  const p = priest(w, { x: 0, y: 0 });
  add(w, { x: 200, y: 0, hp: 220, maxHp: 220 });
  check("a full-health ally is not healed", w.tickAutocast(p), false);
}

// --- give up mid-walk when somebody else heals the target first ---
{
  const w = world();
  const p = priest(w, { x: 0, y: 0 });
  const hurt = add(w, { x: 500, y: 0, hp: 100, maxHp: 220 });
  w.tickAutocast(p);
  check("the Priest sets off", p.order, "cast");
  w.tickCast(p, 0.1);
  check("…still walking while the ally is hurt", p.order, "cast");
  hurt.hp = hurt.maxHp; // somebody else got there first
  w.tickCast(p, 0.1);
  check("…and turns back once it is topped up", p.order, "idle");
}

// ==========================================================================================
// A DISPEL AUTOCAST GOES BOTH WAYS, and only at a body with something on it.
// ==========================================================================================
// `tickAutocast` reads friendly-versus-hostile off the ability's allegiance flags, which is
// right for every other autocast in the game and cannot describe this one: Abolish Magic has no
// allegiance flag at all, because it strips a buff off their Grunt AND frees our Huntress from
// Entangling Roots. See `dispelAutocastTarget` and `worthDispelling` (sim/spells.ts).
function dryad(w, over = {}) {
  const u = add(w, { typeId: "edry", hp: 380, maxHp: 380, mana: 200, maxMana: 200, name: "Dryad", ...over });
  u.abilities = [{ id: "Aadm", code: "Aadm", level: 1, cooldownLeft: 0, autocastOn: true }];
  u.mana = 200;
  return u;
}
/** A buff hung by `src` — the source's TEAM is what says whether it is a buff or a debuff. */
const from = (src, over = {}) => ({
  kind: "haste", group: "bloodlust", timeLeft: 45, sourceId: src.id, value: 0, value2: 0,
  art: "", fx: [], buffId: "Bblo", delay: 0, ...over,
});
{
  const w = world();
  const d = dryad(w, { x: 0, y: 0 });
  add(w, { owner: 1, team: 1, x: 300, y: 0 });
  check("a plain enemy with nothing on it is not dispelled", w.tickAutocast(d), false);
  check("…and the Dryad keeps its mana", d.mana, 200);
}
{
  const w = world();
  const d = dryad(w, { x: 0, y: 0 });
  const shaman = add(w, { owner: 1, team: 1, x: 400, y: 0 });
  const lusted = add(w, { owner: 1, team: 1, x: 300, y: 0 });
  lusted.buffs = [from(shaman)];
  check("…one their own side has Bloodlusted is", w.tickAutocast(d), true);
  check("…aimed at it", d.pendingCast && d.pendingCast.targetId, lusted.id);
}
{
  // THE HALF THAT DID NOT EXIST. Entangling Roots hangs its `root` with the enemy Keeper's own
  // `sourceId`, so the same comparison that reads Bloodlust as a buff on their Grunt reads the
  // roots as a debuff on our Huntress.
  const w = world();
  const d = dryad(w, { x: 0, y: 0 });
  const keeper = add(w, { owner: 1, team: 1, x: -400, y: 0 });
  const rooted = add(w, { x: 300, y: 0 });
  rooted.buffs = [from(keeper, { kind: "root", group: "roots", timeLeft: 9, buffId: "BEer" })];
  check("an ENTANGLED friendly unit is freed", w.tickAutocast(d), true);
  check("…aimed at it", d.pendingCast && d.pendingCast.targetId, rooted.id);
}
{
  // …and OUR summon is never a target: a dispel damages summons, so that is a reason not to
  // cast rather than a reason to.
  const w = world();
  const d = dryad(w, { x: 0, y: 0 });
  // `summonLeft` is set by the SUMMON path, never by `add`'s init — so it is stamped on here.
  const elemental = add(w, { x: 300, y: 0 });
  elemental.summonLeft = 45;
  check("our own summon is not dispelled", w.tickAutocast(d), false);
}
{
  // …AND NEITHER IS THEIRS, which is the `AbolishMagicDispelSmart` = 1 half (MiscGame.txt):
  // the toggle is a SMART dispel and it strips buffs. Killing a summon costs the same 50 mana
  // and is a decision about the fight, so it stays the player's own press — which still works,
  // and is what the next case checks.
  const w = world();
  const d = dryad(w, { x: 0, y: 0 });
  const wolf = add(w, { owner: 1, team: 1, x: 300, y: 0 });
  wolf.summonLeft = 45;
  check("an enemy summon is NOT taken by the autocast", w.tickAutocast(d), false);
  check("…and the Dryad keeps its mana for a buff worth stripping", d.mana, 200);
}
{
  // The MANUAL press at the same wolf is accepted: nothing about the smart autocast changes
  // what the button may be pointed at (`issueCast` asks `targetError`, never `worthDispelling`).
  const w = world();
  const d = dryad(w, { x: 0, y: 0 });
  const wolf = add(w, { owner: 1, team: 1, x: 300, y: 0 });
  wolf.summonLeft = 45;
  check("a player may still point Abolish Magic at it", w.issueCast(d.id, "Aadm", wolf.id), true);
}
{
  // …and a buff on an enemy summon IS autocast at, because then there is a buff to strip.
  const w = world();
  const d = dryad(w, { x: 0, y: 0 });
  const shaman = add(w, { owner: 1, team: 1, x: 400, y: 0 });
  const wolf = add(w, { owner: 1, team: 1, x: 300, y: 0 });
  wolf.summonLeft = 45;
  wolf.buffs = [from(shaman)];
  check("a Bloodlusted enemy summon is", w.tickAutocast(d), true);
  check("…aimed at it", d.pendingCast && d.pendingCast.targetId, wolf.id);
}

// ==========================================================================================
// A STUN IS NOT DISPELLED — the developer's rule (`survivesDispel`, sim/spells.ts).
// ==========================================================================================
// A Storm Bolt holds for its whole duration whatever lands on it, so the autocast must not
// spend mana on a stunned ally that has nothing else on it, and the dispel itself must leave the
// stun standing while it takes everything around it.
{
  const w = world();
  const d = dryad(w, { x: 0, y: 0 });
  const mk = add(w, { owner: 1, team: 1, x: -400, y: 0 });
  const bolted = add(w, { x: 300, y: 0 });
  bolted.buffs = [from(mk, { kind: "stun", group: "", timeLeft: 5, buffId: "BHtb" })];
  check("a STUNNED friendly unit is not autocast at", w.tickAutocast(d), false);
  check("…and the Dryad keeps its mana", d.mana, 200);
  // …but one that is stunned AND slowed is, because the slow is something to take.
  bolted.buffs.push(from(mk, { kind: "slow", group: "slow", timeLeft: 9, buffId: "Bslo" }));
  check("stunned and slowed: the slow is worth the cast", w.tickAutocast(d), true);
}
{
  const w = world();
  const mk = add(w, { owner: 1, team: 1, x: -400, y: 0 });
  const u = add(w, { x: 300, y: 0 });
  u.buffs = [
    from(mk, { kind: "stun", group: "", timeLeft: 5, buffId: "BHtb" }),          // Storm Bolt
    from(mk, { kind: "slow", group: "slow", timeLeft: 9, buffId: "Bslo" }),       // Slow
    from(mk, { kind: "stun", group: "cyclone", timeLeft: 20, buffId: "Bcy2" }),  // Cyclone — [Acyc] "Can Be Dispelled" = 1
    from(u, { kind: "stun", group: "ANsa", timeLeft: Infinity, untilHealed: true, buffId: "BNsa" }), // Sanctuary
    from(mk, { kind: "stun", group: "possession", timeLeft: 1, buffId: "Bpos" }), // Possession's hold
  ];
  w.dispelUnit(u);
  check("a dispel leaves exactly the stun and Possession's hold",
    u.buffs.map((b) => `${b.kind}:${b.group}`).join(","), "stun:,stun:possession");
}

// ==========================================================================================
// A FROST SLOW IS NOT DISPELLED (issue #181). The generic Slowed buff `Bfro` — Frost Attack,
// Frost Breath, Frost Nova, the Orb of Frost — is "dispellable=no" on Liquipedia's buff card.
// ==========================================================================================
{
  const w = world();
  const d = dryad(w, { x: 0, y: 0 });
  const wyrm = add(w, { owner: 1, team: 1, x: -400, y: 0 });
  const chilled = add(w, { x: 300, y: 0 });
  chilled.buffs = [from(wyrm, { kind: "slow", group: "frostattack", timeLeft: 10, buffId: "Bfro" })];
  check("a friendly unit under Frost Attack is not autocast at", w.tickAutocast(d), false);
  check("…and the Dryad keeps her mana", d.mana, 200);
  chilled.buffs.push(from(wyrm, { kind: "slow", group: "slow", timeLeft: 9, buffId: "Bslo" }));
  w.dispelUnit(chilled);
  check("a dispel takes the Slow and leaves the frost", chilled.buffs.map((b) => b.buffId).join(","), "Bfro");
}

// ==========================================================================================
// POISON AND THE ROLL-CALL ARE NOT DISPELLED — every poison (the developer's rule) and the
// debuffs Liquipedia's Dispel page says nothing removes: Thunder Clap, Acid Bomb, Shadow Strike.
// ==========================================================================================
// Applied through the REAL doors (`applyPoison`, the spell handlers), because the flag is set
// where the buff is made: a hand-built buff here would prove only `survivesDispel` itself.
{
  const { SPELL_HANDLERS } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));
  const lvlOf = (over) => ({ cost: 0, cooldown: 0, castRange: 600, area: 0, duration: 0, heroDuration: 0, castTime: 0, data: [], buffs: [], summon: "", ...over });
  const FOE_FLAGS = ["air", "ground", "enemy", "neutral", "organic"];
  // Slow Poison (`Aspo`): DataA damage per second, DataB/DataC the move/attack factors, Dur1 5.
  const SLOW_POISON = { id: "Aspo", code: "Aspo", target: "none", targetFlags: FOE_FLAGS, buffFx: [], levelData: [lvlOf({ duration: 5, buffs: ["Bspo"] })] };
  // Shadow Strike (`AEsh`): Esh1 10 every Cast1 3 s for Dur1 15.1, Esh2 0.5 slow, Esh5 75 on the hit.
  const SHADOW_STRIKE = { id: "AEsh", code: "AEsh", target: "unit", targetFlags: FOE_FLAGS, buffFx: [], levelData: [lvlOf({ duration: 15.1, castTime: 3, data: [10, 0.5, 0, 0, 75] })] };
  // Acid Bomb (`ANab`): DataC 3 armour, DataD/DataE 6/4 damage, DataF 1 s interval, Area1 200, Dur1 15.
  const ACID_BOMB = { id: "ANab", code: "ANab", target: "unit", targetFlags: FOE_FLAGS, buffFx: [], levelData: [lvlOf({ duration: 15, area: 200, data: [0, 0, 3, 6, 4, 1] })] };
  // Thunder Clap (`AHtc`): DataA 60, DataC/DataD 0.5 move/attack, Area1 250, Dur1 5.
  const THUNDER_CLAP = { id: "AHtc", code: "AHtc", target: "none", targetFlags: FOE_FLAGS, buffFx: [], levelData: [lvlOf({ duration: 5, area: 250, data: [60, 0, 0.5, 0.5] })] };
  const cases = [
    ["Slow Poison", (w, foe, t) => w.applyPoison(foe, t, SLOW_POISON, 5, 4, 0.25, 0.5, 1)],
    ["Shadow Strike", (w, foe, t) => SPELL_HANDLERS.AEsh(w.spellApi, foe, SHADOW_STRIKE, 1, { targetId: t.id, x: t.x, y: t.y })],
    ["Acid Bomb", (w, foe, t) => SPELL_HANDLERS.ANab(w.spellApi, foe, ACID_BOMB, 1, { targetId: t.id, x: t.x, y: t.y })],
    ["Thunder Clap", (w, foe, t) => SPELL_HANDLERS.AHtc(w.spellApi, foe, THUNDER_CLAP, 1, { targetId: 0, x: foe.x, y: foe.y })],
  ];
  for (const [name, hit] of cases) {
    const w = world();
    const d = dryad(w, { x: 0, y: 0 });
    const foe = add(w, { owner: 1, team: 1, x: 350, y: 0 });
    const t = add(w, { x: 300, y: 0 });
    hit(w, foe, t);
    const worn = t.buffs.map((b) => `${b.kind}:${b.group}`).sort().join(",");
    check(`${name} lands on the ally`, t.buffs.length > 0, true);
    check(`${name}: every half is undispellable`, t.buffs.every((b) => b.undispellable === true), true);
    check(`${name}: the Dryad's autocast leaves the ally alone`, w.tickAutocast(d), false);
    check(`${name}: …and keeps her mana`, d.mana, 200);
    // …but a Slow beside it is still worth the cast, and the dispel takes ONLY the Slow.
    t.buffs.push(from(foe, { kind: "slow", group: "slow", timeLeft: 9, buffId: "Bslo" }));
    check(`${name} + Slow: the Slow is worth the cast`, w.tickAutocast(d), true);
    w.dispelUnit(t);
    check(`${name}: a dispel leaves it standing`, t.buffs.map((b) => `${b.kind}:${b.group}`).sort().join(","), worn);
    // An invulnerability wipe keeps it too — only Mirror Image removes such effects.
    w.clearStatusForInvulnerable(t);
    check(`${name}: an invulnerability wipe leaves it standing`, t.buffs.map((b) => `${b.kind}:${b.group}`).sort().join(","), worn);
  }
}

// ==========================================================================================
// BLOODLUST'S AUTOCAST IS FOR A FIGHTER (issue #213): only an ally that is itself attacking an
// enemy, and never a worker — while a Bloodlust pressed by hand still goes on either.
// ==========================================================================================
function shaman(w, over = {}) {
  const u = add(w, {
    typeId: "oshm", hp: 335, maxHp: 335, mana: 200, maxMana: 200, race: "orc",
    weapon: PRIEST_WEAPON, weapons: [PRIEST_WEAPON], oldWeapons: [PRIEST_WEAPON], name: "Shaman",
    ...over,
  });
  u.abilities = [{ id: "Ablo", code: "Ablo", level: 1, cooldownLeft: 0, autocastOn: true }];
  u.mana = 200;
  return u;
}
{
  const w = world();
  const s = shaman(w, { x: 0, y: 0 });
  add(w, { typeId: "ogru", x: 200, y: 0, hp: 200, maxHp: 700, race: "orc" }); // hurt, but standing about
  check("a wounded Grunt that is not fighting is not Bloodlusted", w.tickAutocast(s), false);
}
{
  const w = world();
  const s = shaman(w, { x: 0, y: 0 });
  const g = add(w, { typeId: "ogru", x: 200, y: 0, race: "orc" });
  const foe = add(w, { owner: 1, team: 1, x: 260, y: 0 });
  foe.order = "attack";
  foe.targetId = g.id;
  check("…nor one being hit that has not hit back", w.tickAutocast(s), false);
  w.issueAttack(g.id, foe.id);
  check("a Grunt attacking an enemy is", w.tickAutocast(s), true);
  check("…as a cast aimed at it", [s.order, s.pendingCast.targetId], ["cast", g.id]);
}
{
  const w = world();
  const s = shaman(w, { x: 0, y: 0 });
  const g = add(w, { typeId: "ogru", x: 200, y: 0, race: "orc" });
  const pal = add(w, { typeId: "ogru", x: 260, y: 0, race: "orc" });
  g.order = "attack";
  g.targetId = pal.id; // a forced attack on its own side
  check("a Grunt attacking an ALLY is not Bloodlusted", w.tickAutocast(s), false);
}
{
  const w = world();
  const s = shaman(w, { x: 0, y: 0 });
  const peon = add(w, { typeId: "opeo", x: 200, y: 0, race: "orc", name: "Peon" });
  peon.isPeon = true;
  const foe = add(w, { owner: 1, team: 1, x: 260, y: 0 });
  peon.order = "attack";
  peon.targetId = foe.id;
  check("a Peon attacking an enemy is not Bloodlusted by autocast", w.tickAutocast(s), false);
  check("…but a player may still Bloodlust it by hand", w.issueCast(s.id, "Ablo", peon.id), true);
}
{
  const w = world();
  const s = shaman(w, { x: 0, y: 0 });
  const g = add(w, { typeId: "ogru", x: 200, y: 0, race: "orc" });
  const foe = add(w, { owner: 1, team: 1, x: 260, y: 0 });
  w.issueAttack(g.id, foe.id);
  check("the Shaman sets off for a Grunt in the fight", w.tickAutocast(s), true);
  g.order = "idle";
  g.targetId = null;
  check("…and gives it up once the Grunt stops fighting", w.autocastStillWanted(s, g, BLOODLUST), false);
}

// ==========================================================================================
// ONE CASTER PER JOB (issue #317). An army of Dryads facing ONE Bloodlusted enemy sends ONE
// Dryad; the rest look for other work, and stand if there is none. The same rule for every
// unit-target autocast — Slow, Bloodlust, Heal — and the job is released when the effect lands
// (then the target's own state answers) or when the claimant stops. And a target the effect is
// ALREADY on is no job at all, whoever put it there.
// ==========================================================================================
function sorceress(w, over = {}) {
  const u = add(w, {
    typeId: "hsor", hp: 325, maxHp: 325, mana: 200, maxMana: 200,
    weapon: PRIEST_WEAPON, weapons: [PRIEST_WEAPON], oldWeapons: [PRIEST_WEAPON], name: "Sorceress",
    ...over,
  });
  u.abilities = [{ id: "Aslo", code: "Aslo", level: 1, cooldownLeft: 0, autocastOn: true }];
  u.mana = 200;
  return u;
}
/** Run the world until `pred` holds (or `max` seconds pass) — the casts land on their own. */
function runUntil(w, pred, max = 5) {
  for (let t = 0; t < max && !pred(); t += 0.05) w.tick(0.05);
  return pred();
}
{
  const w = world();
  const dryads = [0, 1, 2, 3].map((i) => dryad(w, { x: -40 * i, y: 0 }));
  const shaman = add(w, { owner: 1, team: 1, x: -800, y: 0 });
  const grunt = add(w, { owner: 1, team: 1, typeId: "ogru", x: 300, y: 0 });
  grunt.buffs = [from(shaman)];
  const took = dryads.map((d) => w.tickAutocast(d));
  check("four Dryads, one Bloodlusted Grunt: exactly ONE sets off to dispel it", took, [true, false, false, false]);
  check("…aimed at the Grunt", dryads[0].pendingCast?.targetId, grunt.id);
  check("…and the other three keep their orders and their mana",
    dryads.slice(1).map((d) => [d.order, d.mana]), [["idle", 200], ["idle", 200], ["idle", 200]]);
  // A second Bloodlusted enemy is the next Dryad's job, not the first one's.
  const grunt2 = add(w, { owner: 1, team: 1, typeId: "ogru", x: 320, y: 120 });
  grunt2.buffs = [from(shaman)];
  check("a second Bloodlusted Grunt is taken by the next Dryad", w.tickAutocast(dryads[1]), true);
  check("…aimed at the second Grunt", dryads[1].pendingCast?.targetId, grunt2.id);
  check("…and the third still finds nothing left to do", w.tickAutocast(dryads[2]), false);
  // The claimant stopping frees the job.
  w.stop(dryads[0].id);
  check("once the first Dryad is stopped, the next free one takes the Grunt", w.tickAutocast(dryads[2]), true);
  check("…aimed at the first Grunt", dryads[2].pendingCast?.targetId, grunt.id);
}
{
  // Slow, through the REAL handler: one Sorceress per Footman, and a slowed Footman is no
  // job for anybody — not for the caster that slowed it and not for its neighbour.
  const { SPELL_HANDLERS } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));
  const w = world();
  const a = sorceress(w, { x: 0, y: 0 });
  const b = sorceress(w, { x: -40, y: 0 });
  const foot = add(w, { owner: 1, team: 1, x: 400, y: 0 });
  check("two Sorceresses, one Footman: the first sets off to Slow it", w.tickAutocast(a), true);
  check("…and the second leaves it to her", w.tickAutocast(b), false);
  check("the Slow lands", runUntil(w, () => foot.buffs.some((x) => x.buffId === "Bslo")), true);
  check("…from the first Sorceress", foot.buffs.find((x) => x.buffId === "Bslo")?.sourceId, a.id);
  check("a SLOWED Footman is not a target for the second Sorceress", w.tickAutocast(b), false);
  check("…nor for the first, once her cooldown is up", (a.abilities[0].cooldownLeft = 0, w.tickAutocast(a)), false);
  check("…and the second keeps her mana", b.mana, 200);
  // Slowed by ANOTHER player's Sorceress (an ally's): still already affected.
  const w2 = world();
  const mine = sorceress(w2, { x: 0, y: 0 });
  const allyS = sorceress(w2, { owner: 2, team: 0, x: 0, y: 200 });
  const foot2 = add(w2, { owner: 1, team: 1, x: 400, y: 0 });
  SPELL_HANDLERS.Aslo(w2.spellApi, allyS, SLOW, 1, { targetId: foot2.id, x: foot2.x, y: foot2.y });
  check("an ally's Slow on the Footman lands with the row's buff id", foot2.buffs.map((x) => x.buffId), ["Bslo"]);
  check("…so the Footman is not a Slow target for us either", w2.tickAutocast(mine), false);
}
{
  // The claim is per PLAYER: an ally's Sorceress walking to the Footman does not hold it for us.
  const w = world();
  const allyS = sorceress(w, { owner: 2, team: 0, x: 0, y: 200 });
  const mine = sorceress(w, { x: 0, y: 0 });
  add(w, { owner: 1, team: 1, x: 400, y: 0 });
  check("an ally's Sorceress sets off for the Footman", w.tickAutocast(allyS), true);
  check("…and that does not take the job off OUR Sorceress", w.tickAutocast(mine), true);
}
{
  // A spell MISSILE in the air towards the target is a claim too (Web nets on impact).
  const w = world();
  const a = sorceress(w, { x: 0, y: 0 });
  const b = sorceress(w, { x: -40, y: 0 });
  const foot = add(w, { owner: 1, team: 1, x: 400, y: 0 });
  w.projectiles.set(999, { id: 999, x: 0, y: 0, z: 0, sourceId: a.id, targetId: foot.id, speed: 900, damage: 0, art: "",
    spell: { code: "Aslo", rank: 1, abilityId: "Aslo" }, startZ: 0, impactZ: 0, startDist: 400 });
  check("a Slow missile in flight at the Footman keeps the second Sorceress off it", w.tickAutocast(b), false);
  w.projectiles.delete(999);
  check("…and with the missile gone the Footman is work again", w.tickAutocast(b), true);
}
{
  // Bloodlust: two Shamans, two Grunts in the fight — one Bloodlust each, not two on one.
  const w = world();
  const s1 = shaman(w, { x: 0, y: 0 });
  const s2 = shaman(w, { x: -40, y: 0 });
  const g1 = add(w, { typeId: "ogru", x: 200, y: 0, race: "orc" });
  const g2 = add(w, { typeId: "ogru", x: 200, y: 100, race: "orc" });
  const foe = add(w, { owner: 1, team: 1, x: 260, y: 50 });
  w.issueAttack(g1.id, foe.id);
  w.issueAttack(g2.id, foe.id);
  check("two Shamans both take a job", [w.tickAutocast(s1), w.tickAutocast(s2)], [true, true]);
  check("…on two DIFFERENT Grunts", new Set([s1.pendingCast?.targetId, s2.pendingCast?.targetId]).size, 2);
}

// --- a map's Heal for a neutral building: Founders of the North's "Gather Pearls" ---
{
  // `Ahea` with Targets Allowed "invulnerable,neutral,structure", 0 healed, 20 s cooldown; the map
  // sets every Pearl Reef (Neutral Passive, `Avul`) to 90 % of its life so that the autocast wants it.
  const PEARLS = {
    id: "A038", code: "Ahea", target: "unit", autocast: true, targetFlags: ["invu", "neutral", "structure"],
    levelData: [{ cost: 0, cooldown: 20, castRange: 110, area: 0, duration: 0, heroDuration: 0, castTime: 0, data: [0], buffs: [], summon: "" }],
  };
  const setup = (hp) => {
    const w = world();
    w.setAbilityRegistry?.({ get: (id) => (id === "A038" ? PEARLS : undefined) });
    w.abilities = { get: (id) => (id === "A038" ? PEARLS : undefined) };
    const boat = add(w, { x: 0, y: 0, name: "Pearling Boat", weapon: null, weapons: [], oldWeapons: [] }); // unarmed: it looks no farther than it casts
    boat.abilities = [{ id: "A038", code: "Ahea", level: 1, cooldownLeft: 0, autocastOn: true }];
    const reef = add(w, { owner: -1, team: -2, typeId: "n015", x: 100, y: 0, isBuilding: true, invulnerable: true, hp, maxHp: 500, speed: 0 });
    reef.neutralPassive = true;
    reef.building ??= { constructionLeft: 0 };
    return { w, boat, reef };
  };
  const hurt = setup(450);
  check("a neutral building below full life is what the autocast goes on", [hurt.w.tickAutocast(hurt.boat), hurt.boat.pendingCast?.targetId === hurt.reef.id], [true, true]);
  check("…and it still wants it on the walk there", hurt.w.autocastStillWanted(hurt.boat, hurt.reef, PEARLS), true);
  const whole = setup(500);
  check("…and a whole one is left alone, as any Heal leaves it", whole.w.tickAutocast(whole.boat), false);
  // The boat stands where casting by hand left it: in reach of the reef's edge as the cast measures
  // it (castGap), 16 past it as two collision hulls are measured. It gathered once and stopped.
  const beside = setup(450);
  beside.boat.x = beside.reef.x - (110 + beside.reef.radius + beside.boat.radius + 16);
  check("a building is reached by the autocast wherever the cast itself would reach it", beside.w.tickAutocast(beside.boat), true);
  const far = setup(450);
  far.boat.x = far.reef.x - (110 + far.reef.radius + far.boat.radius + 200);
  check("…and no farther", far.w.tickAutocast(far.boat), false);
  const off = setup(450);
  off.boat.abilities[0].autocastOn = false;
  check("…and so is every one with the autocast off", off.w.tickAutocast(off.boat), false);
}
{
  // The stock Heal names `friend` beside `neutral`, and lists no `structure`: unchanged by the above.
  const w = world();
  const p = priest(w, { x: 0, y: 0 });
  const critter = add(w, { owner: -1, team: -2, x: 100, y: 0, hp: 100 });
  critter.neutralPassive = true;
  const farm = add(w, { x: 100, y: 100, isBuilding: true, hp: 100 });
  farm.building ??= { constructionLeft: 0 };
  check("a Priest still passes over a critter and a hurt building", w.tickAutocast(p), false);
}

console.log(`\n${failed ? `${failed} FAILED` : "all passed"}`);
process.exit(failed ? 1 : 0);
