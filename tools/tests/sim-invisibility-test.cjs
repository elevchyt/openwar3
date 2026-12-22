// Headless check of THE FADE — the one rule every invisibility in the game shares.
//
// Nothing here is instant. A unit that presses Wind Walk, drinks a Potion of Invisibility or
// is hidden by a Sorceress keeps the movement bonus straight away and stays perfectly
// targetable for the length of its Transition Time: a shot already in the air lands, and an
// attack ordered inside the window connects. What the window BUYS, for Wind Walk, is the
// Backstab Damage — which is therefore owed only once the fade has landed.
//
// The numbers are the install's own (Units\AbilityData.slk, column meanings from
// AbilityMetaData.slk → UI\WorldEditStrings.txt):
//
//   [AOwk] Wind Walk     DataA "Transition Time"  0.6    DataB speed 0.1/0.4/0.7   DataC 40/70/100
//   [Ashm] Shadow Meld   DataA "Fade Duration"    1.5    (Sshm, the instant variant, 0.1)
//   [Aivs] Invisibility  DataA                    0      Dur1 120, BuffID1 Binv
//   [AIvi] the Potions   no Data column at all           Dur1 120 / 180, BuffID1 Binv
//
// The last two are why `invisTransition` exists: a 0.00 transition is finalised on the
// engine's own ~0.25s reaction-delay loop rather than on the frame of the press. That 0.25 is
// OURS (see the function's comment and its sources); every other number above is the game's
// and is kept exactly as stated, 0.1 included.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SPELL_HANDLERS, invisTransition } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

// --- the fade rule itself --------------------------------------------------------------

check("a stated fade is the game's and is kept", invisTransition(0.6), 0.6);
check("…however short it is stated (Sshm)", invisTransition(0.1), 0.1);
check("a row that states 0.00 fades over the engine's reaction delay", invisTransition(0), 0.25);
check("…and so does one with no column at all", invisTransition(NaN), 0.25);

// --- the handlers ----------------------------------------------------------------------

function def(id, data, duration, over = {}) {
  return {
    id, code: id, missileArt: "", targetArt: "", casterArt: "", specialArt: "", effectArt: "",
    areaArt: "", buffArt: "", buffFx: [], buffEffectArt: "", buffSpecialArt: "", lightning: [],
    targetFlags: [],
    levelData: data.map((d, i) => ({
      cost: 0, cooldown: 0, duration: duration[i] ?? duration[0] ?? 0, heroDuration: duration[i] ?? duration[0] ?? 0,
      castRange: 0, area: 0, castTime: 0, data: d, buffs: [], summon: "",
    })),
    ...over,
  };
}

/** Runs one handler against a stub world and records the buffs it laid down. */
function cast(code, d, target) {
  const caster = { id: 1, owner: 0, team: 0, hp: 500, maxHp: 500, x: 0, y: 0 };
  const log = { buffs: [], effects: [] };
  const api = {
    rng: () => 0.5,
    getUnit: (id) => (target && target.id === id ? target : caster),
    unitsInArea: () => [caster],
    hostile: (a, b) => a.team !== b.team,
    ally: (a, b) => a.team === b.team,
    admits: () => true,
    allows: () => true,
    isDay: () => false,
    holdPosition: () => {},
    emitEffect: (art) => log.effects.push(art),
    applyBuff: (t, b) => log.buffs.push({ id: t.id, kind: b.kind, group: b.group, timeLeft: b.timeLeft, delay: b.delay ?? 0, value: b.value ?? 0 }),
  };
  SPELL_HANDLERS[code](api, caster, d, 1, { targetId: target ? target.id : 0, x: 0, y: 0 });
  return log;
}

// Wind Walk lays down TWO buffs and they land at different times — the speed at the press,
// the fade (and the backstab it carries) after DataA.
{
  const log = cast("AOwk", def("AOwk", [[0.6, 0.1, 40]], [20]));
  const haste = log.buffs.find((b) => b.kind === "haste");
  const invis = log.buffs.find((b) => b.kind === "invisible");
  check("Wind Walk applies a haste and an invisibility", log.buffs.length, 2);
  check("…the Movement Speed Increase is DataB, and lands at once", [haste.value, haste.delay], [0.1, 0]);
  check("…the fade is DataA \"Transition Time\"", invis.delay, 0.6);
  check("…carrying DataC \"Backstab Damage\"", invis.value, 40);
  check("…both under one group, so the break ends the speed too", [haste.group, invis.group], ["windwalk", "windwalk"]);
  check("…for Dur1 seconds", invis.timeLeft, 20);
}

// A map that edits the Transition Time away does not get an instant vanish.
{
  const log = cast("AOwk", def("AOwk", [[0, 0.7, 100]], [50]));
  check("a Wind Walk edited to 0.00 still fades over the reaction delay", log.buffs.find((b) => b.kind === "invisible").delay, 0.25);
}

// The Potion of Invisibility: no Data column at all, so the floor is the whole of its fade.
{
  const log = cast("AIvi", def("AIvi", [[]], [120]));
  const invis = log.buffs[0];
  check("the Potion of Invisibility fades in over the reaction delay", invis.delay, 0.25);
  check("…for Dur1 seconds", invis.timeLeft, 120);
  check("…and carries no Backstab Damage (that is Wind Walk's DataC)", invis.value, 0);
}

// The Sorceress's Invisibility — the same buff, cast on somebody ELSE.
{
  const t = { id: 2, owner: 0, team: 0, hp: 300, maxHp: 300, x: 100, y: 0 };
  const log = cast("Aivs", def("Aivs", [[0]], [120], { targetArt: "InvisibilityTarget.mdl" }), t);
  check("Invisibility hides the TARGET, not the caster", log.buffs.map((b) => b.id), [2]);
  check("…over the reaction delay, since DataA1 reads 0", log.buffs[0].delay, 0.25);
  check("…for Dur1 = 120", log.buffs[0].timeLeft, 120);
  check("…and plays the ability's own Targetart as the cast flash", log.effects, ["InvisibilityTarget.mdl"]);
}

// …and refuses an enemy: `targs1` says "friend", and the handler asks `ally` outright.
{
  const t = { id: 2, owner: 1, team: 1, hp: 300, maxHp: 300, x: 100, y: 0 };
  const log = cast("Aivs", def("Aivs", [[0]], [120]), t);
  check("Invisibility refuses an enemy", log.buffs.length, 0);
}

// --- the break, and what it is worth (world.ts) -----------------------------------------

// A real (empty) grid: the melee checks ask it which region each body stands in.
const world = new SimWorld(new PathingGrid({ width: 8, height: 8, flags: new Uint8Array(64) }, [0, 0]), 1);

function walking(delay) {
  const u = {
    id: 1, owner: 0, team: 0, hp: 100, x: 0, y: 0, prevX: 0, prevY: 0,
    detectRadius: 0, invisible: delay <= 0, cloaked: true, inventory: [], weapons: [], abilities: [],
    baseArmor: 0, baseMaxHp: 100, baseMaxMana: 0, baseMoveSpeed: 270, baseSight: 1800,
    buffs: [
      { kind: "haste", group: "windwalk", timeLeft: 20, sourceId: 1, value: 0.4, value2: 0, art: "", fx: [], delay: 0 },
      { kind: "invisible", group: "windwalk", timeLeft: 20, sourceId: 1, value: 70, art: "", value2: 0, fx: [], delay },
    ],
  };
  world.units.set(u.id, u);
  return u;
}

// Struck the moment the fade landed: the blow is the backstab.
{
  const u = walking(0);
  const bonus = world.breakInvisibility(u);
  check("a blow out of a LANDED fade earns the Backstab Damage", bonus, 70);
  check("…and ends the whole ability, speed included", u.buffs.length, 0);
}

// Struck INSIDE the Transition Time: the walk is still given away — attacking is attacking —
// but it has bought nothing yet, so the blow is an ordinary blow.
{
  const u = walking(0.35);
  const bonus = world.breakInvisibility(u);
  check("a blow struck inside the transition earns nothing", bonus, 0);
  check("…but still breaks the walk", u.buffs.length, 0);
}

// The derived flags: under the effect from the press, faded only after the transition. This is
// the vulnerability window — `invisible` is what canSee and the attack paths ask, and it is
// false for the whole of it.
{
  const u = walking(0.35);
  world.recomputeStats(u);
  check("mid-transition the unit is cloaked…", u.cloaked, true);
  check("…and NOT yet invisible", u.invisible, false);
  u.buffs[1].delay = 0;
  world.recomputeStats(u);
  check("once the transition elapses it is invisible", u.invisible, true);
}

// --- and the button that must not be pressed twice ---------------------------------------
//
// `[AOwk] Cool1` is 5 seconds against a `Dur1` of 20-50, so the cooldown is long gone while
// the Blademaster is still walking. `alreadyHidden` is what both the greyed card button and
// every door into the sim ask so the press cannot happen in between.

{
  const u = walking(0.35);
  check("a hero mid-fade is already wind walking", world.alreadyHidden(u, "AOwk"), true);
  check("…and so is one whose fade has landed", world.alreadyHidden(walking(0), "AOwk"), true);
  // Asked of the BUFF's group, so being hidden by something else is a different fact: a
  // Blademaster who drank a Potion of Invisibility has not spent his own cooldown.
  const drunk = walking(0);
  drunk.buffs = drunk.buffs.filter((b) => b.kind === "invisible");
  drunk.buffs[0].group = "item:invis";
  check("a Potion's invisibility is not a Wind Walk", world.alreadyHidden(drunk, "AOwk"), false);
  // …and an ability with no self-invisibility at all is never refused by this rule.
  check("Bladestorm is not an invisibility", world.alreadyHidden(walking(0), "AOww"), false);
  const clear = walking(0);
  clear.buffs = [];
  check("a hero standing in the open may press it", world.alreadyHidden(clear, "AOwk"), false);
}

// --- the fight is over at the press ------------------------------------------------------
//
// `[AOwk]` is IMMEDIATE and leaves the caster's order alone, which is what lets the
// Blademaster fade mid-stride — and is also how a fade got spent on whatever was already in
// front of him. Two rules now stop that: the press DROPS the fight, and no swing may begin
// while the fade is still coming on.

function fighter(over = {}) {
  const u = {
    id: 7, owner: 0, team: 0, hp: 500, maxHp: 500, x: 0, y: 0, prevX: 0, prevY: 0, radius: 16,
    facing: 0, desiredFacing: 0, turnRate: 0, detectRadius: 0, invisible: false, cloaked: false,
    // A collision RADIUS and no grid footprint: `settle` reserves blocks for the footprinted
    // (buildings, and the walkers this bare 8x8 world has no block index for) and returns at
    // once for everything else, which is what these checks want — the ORDERS, not the snap.
    footprint: 0, path: [], hasReservation: false,
    inventory: [], abilities: [], buffs: [], baseArmor: 0, baseMaxHp: 500, baseMaxMana: 0,
    baseMoveSpeed: 270, baseSight: 1800, baseSpeed: 270,
    order: "attack", targetId: 99, arrowShot: { code: "AHfa" }, inCombat: true, moving: true,
    swingLeft: 0.2, swingTargetId: 99, cooldownLeft: 0, swingSeq: 0,
    weapons: [{ enabled: true, targets: [], range: 90, rangeBuffer: 250, cooldown: 1.5, damagePoint: 0.3, damage: 30, dice: 1, sides: 1, ranged: false, weaponType: "normal" }],
    ...over,
  };
  world.units.set(u.id, u);
  return u;
}

// The press: the swing is cancelled, the body is let go, and the ATTACK order ends.
{
  const u = fighter();
  world.dropAggression(u);
  check("the press cancels the swing", u.swingLeft, -1);
  check("…lets the body go", u.targetId, null);
  check("…calls off an aimed arrow", u.arrowShot, null);
  check("…and ends the attack order", u.order, "idle");
}

// A WALK is not aggression: the escape is half of what the ability is for, so a hero that
// pressed it on the run keeps running.
{
  const u = fighter({ order: "move" });
  world.dropAggression(u);
  check("a walk survives the press", u.order, "move");
  check("…but the body it was fighting does not", u.targetId, null);
}

// And no swing may BEGIN inside the transition — the one gate every route into a strike
// (an ordered attack, a Hold, an attack-move, an auto-acquire) comes through.
{
  const t = fighter({ id: 99, team: 1, x: 60, y: 0, order: "idle", targetId: null, swingLeft: -1, arrowShot: null });
  const u = fighter({ id: 7, order: "attack", swingLeft: -1, cooldownLeft: 0, cloaked: true, invisible: false });
  world.engage(u, t);
  check("a fading unit starts no swing", u.swingLeft, -1);
  // …and swings the instant it is actually hidden.
  u.invisible = true;
  world.engage(u, t);
  check("a hidden one does", u.swingLeft > 0, true);
}

// "Attack Slam" is the BACKSTAB's strike, not invisibility's: a hero hidden by a Cloak of
// Shadows' meld or a Sorceress's Invisibility swings his plain attack, since the blow carries
// nothing extra. Only Wind Walk's buff states Backstab Damage (`value`, AOwk DataC).
{
  const t = fighter({ id: 99, team: 1, x: 60, y: 0, order: "idle", targetId: null, swingLeft: -1, arrowShot: null });
  const melded = fighter({ id: 7, order: "attack", swingLeft: -1, cooldownLeft: 0, cloaked: true, invisible: true,
    buffs: [{ kind: "invisible", group: "meld", timeLeft: Infinity, sourceId: 7, delay: 0, meld: true }] });
  world.engage(melded, t);
  check("a melded hero's swing begins", melded.swingLeft > 0, true);
  check("…with his plain attack, not the slam", melded.swingSlam, false);
  const wk = fighter({ id: 8, order: "attack", swingLeft: -1, cooldownLeft: 0, cloaked: true, invisible: true,
    buffs: [{ kind: "invisible", group: "windwalk", timeLeft: 20, sourceId: 8, delay: 0, value: 40 }] });
  world.engage(wk, t);
  check("a Wind Walker's backstab swing is the slam", wk.swingSlam, true);
}

// --- an enemy nobody on our side can see is aimed at by nobody (issue #378) ---------------
//
// A Wind Walking Blademaster beside a Mountain King with no detector near: not drawn, so a
// player cannot click him — and the cast doors refuse a computer and a script the same way.
// `castableTarget` is what issueCast and a wind-up (tickCast) ask; `castError` the click's.
{
  const STORM_BOLT = ["air", "ground", "enemy", "neutral", "organic", "vuln"];
  const mk = fighter({ id: 20, team: 0, order: "idle", targetId: null });
  const bm = fighter({ id: 21, owner: 1, team: 1, x: 300, order: "idle", targetId: null, cloaked: true, invisible: true });
  check("an undetected invisible enemy cannot be targeted", world.castableTarget(mk, bm, STORM_BOLT, "AHtb"), false);
  const shade = fighter({ id: 22, team: 0, x: 250, order: "idle", targetId: null, detectRadius: 900 });
  check("…but can once a detector of ours covers him", world.castableTarget(mk, bm, STORM_BOLT, "AHtb"), true);
  world.units.delete(shade.id);
  // …and a unit is never hidden from its OWN side: an ally may still aim at it.
  const ghoul = fighter({ id: 23, team: 1, x: 320, order: "idle", targetId: null });
  check("a friend's spell still reaches an invisible ally", world.castableTarget(ghoul, bm, ["air", "ground", "friend"], "Ainf"), true);
  // …and a visible enemy is untouched by the rule.
  bm.invisible = false;
  check("a visible enemy can be targeted", world.castableTarget(mk, bm, STORM_BOLT, "AHtb"), true);
  for (const id of [20, 21, 23]) world.units.delete(id);
}

// --- an ORDERED attack on one of our OWN invisible units is carried out -------------------
//
// "It vanished mid-fight: lose it" (tickAttack) is about vanishing from the ATTACKER's side.
// A Night Elf Archer standing idle at night is Shadowmelded, and "attack my own Archer" was
// dropped the tick it was given whenever the target happened to be melded (The Broken Isles).
{
  const W = { enabled: true, targets: [], range: 500, rangeBuffer: 250, cooldown: 1.5, damagePoint: 0.3, damage: 15, dice: 1, sides: 1, ranged: true, weaponType: "missile" };
  const archer = fighter({ id: 30, team: 0, x: 0, orderQueue: [], order: "idle", targetId: null, swingLeft: -1, arrowShot: null, inCombat: false, moving: false, weapons: [W], weapon: W });
  const melded = fighter({ id: 31, team: 0, x: 200, order: "idle", targetId: null, swingLeft: -1, arrowShot: null, inCombat: false, moving: false, cloaked: true, invisible: true });
  check("a forced attack on our own melded unit is accepted", world.issueAttack(archer.id, melded.id, true, true), true);
  world.tickAttack(archer, 1 / 60);
  check("…and is still held after a tick", [archer.order, archer.targetId], ["attack", 31]);
  // …while an ENEMY that turns invisible with nobody of ours detecting it is still lost.
  const foe = fighter({ id: 32, owner: 1, team: 1, x: 200, order: "idle", targetId: null, swingLeft: -1, arrowShot: null, inCombat: false, moving: false });
  check("an attack on a visible enemy is accepted", world.issueAttack(archer.id, foe.id, false, true), true);
  foe.cloaked = true;
  foe.invisible = true;
  world.tickAttack(archer, 1 / 60);
  check("…and dropped when it vanishes undetected", archer.targetId === 32 && archer.order === "attack", false);
  for (const id of [30, 31, 32]) world.units.delete(id);
}

console.log(`\n${failed ? `${failed} FAILED` : "all passed"}`);
process.exit(failed ? 1 : 0);
