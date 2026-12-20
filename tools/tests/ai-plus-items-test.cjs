// Headless checks of the three Computer+ behaviours that all turn on the HERO:
// its belt (src/ai/plus/items.ts), its creeping clock (src/ai/plus/profile.ts) and where its
// scout stops (src/ai/plus/index.ts `scoutRing`).
//
// What each is here to pin:
//
//   1. THE SCOUT STOPS OUTSIDE. Leg 0 used to be the enemy town centre, which walks a lone
//      worker through the front door; it dies, `scoutDone` latches, and that one walk is the
//      whole of what the AI ever learns about the map.
//   2. NORMAL AND INSANE ACTUALLY CREEP. `creeps: true` did not produce a computer that creeps,
//      because creeping was a rung of `pickTarget` and `pickTarget` sits behind the WAVE gates —
//      so a Normal computer's first camp came at five minutes. The clock is now its own.
//   3. THE BELT. Which button a hero presses, and when. `hopeless`-style: both directions
//      matter and the false one matters more — a hero that drinks its Potion of Invulnerability
//      because a Peasant walked past has wasted the game's most expensive save.
//
// None of these numbers are Warcraft III's (nothing in the install describes an AI that shops)
// so this pins OUR tuning. What IS the game's is the item data every case is built from — the
// ability codes in `abilList`, and the shop rows quoted in items.ts.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { PlusItems, drinkBar, lootGrabDelay } = require(join(REPO, ".sim-build", "src", "ai", "plus", "items.js"));
const { scoutRing, SCOUT_RING_LEGS, lumberCrew, reliefCount } = require(join(REPO, ".sim-build", "src", "ai", "plus", "index.js"));
const { PLUS_EASY, PLUS_NORMAL, PLUS_INSANE } = require(join(REPO, ".sim-build", "src", "ai", "plus", "profile.js"));

let failed = 0;
function check(what, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

// ==========================================================================================
console.log("\n-- the scout looks at a base, it does not walk into one --------------------");
// ==========================================================================================

// A melee start pair: our hall bottom-left, theirs top-right, the usual Echo Isles diagonal.
const HOME = { x: -3000, y: -3000 };
const BASE = { x: 3000, y: 3000 };
// A generous read of "their base": a melee start location's buildings sit well inside this.
const BASE_RADIUS = 700;

for (let leg = 0; leg < SCOUT_RING_LEGS; leg++) {
  const p = scoutRing(BASE, HOME, leg);
  const d = Math.hypot(p.x - BASE.x, p.y - BASE.y);
  check(`leg ${leg} stops outside the base (${Math.round(d)} units out)`, d > BASE_RADIUS, true);
}
// EVERY leg is on OUR side of it — the side the scout reaches first. Anything else is a walk
// round the whole base, which on a map whose main sits on a plateau with one ramp is the
// pathfinder routing the scout straight back through the base it was standing off. (Leg 0 alone
// used to be checked here, and the two beside it swept 63 degrees each way.)
for (let leg = 0; leg < SCOUT_RING_LEGS; leg++) {
  const p = scoutRing(BASE, HOME, leg);
  const toHome = Math.hypot(p.x - HOME.x, p.y - HOME.y);
  const baseToHome = Math.hypot(BASE.x - HOME.x, BASE.y - HOME.y);
  check(`leg ${leg} is on the approach side (nearer home than the base is)`, toHome < baseToHome, true);
}
// …and the other two are genuinely different vantage points, not the same spot again.
{
  const [a, b, c] = [0, 1, 2].map((l) => scoutRing(BASE, HOME, l));
  check("the three stops are three different places",
    Math.hypot(a.x - b.x, a.y - b.y) > 500 && Math.hypot(a.x - c.x, a.y - c.y) > 500, true);
  check("…on the same ring", Math.abs(Math.hypot(b.x - BASE.x, b.y - BASE.y) - Math.hypot(c.x - BASE.x, c.y - BASE.y)) < 1, true);
}

// ==========================================================================================
console.log("\n-- the undead keeps ghouls in the forest -------------------------------------");
// ==========================================================================================
// The reported bug: "undead ai doesn't use the ghouls to gather lumber at all". A Ghoul is not
// `isPeon`, so it is a fighter by every test in the sim, and `recruit` took every one of them
// into the wave the moment it was trained — `captainHeld` then kept `applyHarvest` off it, and
// an undead computer chopped nothing for the whole match. It is the one race whose lumber comes
// out of its army, and undead.ai says so by name (`WG`, the wood ghouls).
//
// The BANK's rule and both its numbers are BLIZZARD'S — undead.ai 205-219, ported at
// `UNDEAD_AI.waveGate` — so what is pinned here is that we took it whole rather than picking a
// constant: the crew shrinks by one per 120 lumber standing in the bank.
check("120 lumber banked releases one of the ten", lumberCrew(120, 30), 9);
check("600 releases five", lumberCrew(600, 30), 5);
// …down to a FLOOR of two, which is ours and not undead.ai's. Taken literally the formula
// reaches zero at 1200 lumber, which is a bank an undead player passes through in the middle of
// every game: every ghoul joined the wave, the wood stopped, the bank drained back down with
// nothing chopping, and the AI never noticed. Two ghouls on the trees is what a player keeps
// back for exactly that reason and it costs the wave almost nothing.
check("…a full bank leaves the FLOOR chopping", lumberCrew(1200, 20), 2);
check("…and however full it gets, still two", lumberCrew(5000, 20), 2);
check("…but never more ghouls than there are", lumberCrew(5000, 1), 1);
check("…and none at all with no ghouls", lumberCrew(5000, 0), 0);
check("a race with no ghoul-shaped fighter reserves nobody", lumberCrew(0, 0), 0);

// THE SECOND CEILING, and it is ours: never more than a THIRD of the ghouls, whatever the bank
// says. The bank's rule alone is a LATE-game rule read onto an opening — a melee undead's first
// ghouls arrive with 150 lumber banked, where it asks for nine choppers and there are five, so
// every ghoul chopped, the hero was the only thing in the squad, and it stood in its own base
// until the bank had grown enough to release a party. That is the reported bug: "its hero seems
// to like to stay in their base for quite a while until going out to creep".
check("an empty bank does NOT put the whole crypt in the forest", lumberCrew(0, 6), 2);
check("…four ghouls: two chop, two fight", lumberCrew(0, 4), 2);
check("…seven: three chop, four fight", lumberCrew(0, 7), 3);
check("…and twelve: four chop, eight fight", lumberCrew(0, 12), 4);
// The LOWER of the two ceilings wins, so the bank still returns the crew to the wave as the wood
// piles up — a third of thirty is ten, and 600 lumber banked is five.
check("the bank still binds when it is the smaller", lumberCrew(600, 30), 5);
// The self-regulating half, which is why the bank's rule is worth taking whole: it can never ask
// for more lumberjacks than there are ghouls, so a two-ghoul opening puts two in the forest and
// leaves the wave to everything else.
check("it never asks for more choppers than exist", lumberCrew(0, 2), 2);
check("…nor when the floor is above the whole crypt", lumberCrew(0, 1), 1);

// ==========================================================================================
console.log("\n-- …and swaps the hurt ones for the rested ones ------------------------------");
// ==========================================================================================
// The developer's own rule: "send hurt ghouls to mine lumber and get some healthy ghouls from
// lumber". It is free healing rather than a rotation for its own sake — a Ghoul regenerates
// 2 hp/s on BLIGHT and nowhere else (UnitBalance `regenType`), and the trees a base chops stand
// on the blight its own Necropolis painted.
//
// Both sides arrive sorted: the ones SERVING worst-off first, the ones RESTING best-off first.
check("a half-dead ghoul is exchanged for a whole one", reliefCount([0.3], [1]), 1);
check("…and two of them for two", reliefCount([0.2, 0.4], [1, 0.95]), 2);
// It stops at the first pair not worth exchanging, which is what keeps it one pass rather than
// a churn: a scratched ghoul is not relieved, and a ghoul is not relieved by another hurt one.
check("a scratched ghoul keeps its place", reliefCount([0.8], [1]), 0);
check("…and nothing is relieved by a body just as hurt", reliefCount([0.2], [0.6]), 0);
check("…the second pair being unworthy ends it, not the first", reliefCount([0.2, 0.8], [1, 1]), 1);
check("nobody in the forest, nobody relieved", reliefCount([0.1, 0.1], []), 0);
check("…and nobody in the wave, nothing to relieve", reliefCount([], [1, 1]), 0);
// THE GAP between the two thresholds is the whole of "it must not go back and forth": the ghoul
// that leaves is under half and the one that arrives is all but whole, so no exchange can be
// undone by the same rule on the next pass.
check("a ghoul is never swapped for one barely better", reliefCount([0.49], [0.51]), 0);

// ==========================================================================================
console.log("\n-- Normal and Insane farm creep camps --------------------------------------");
// ==========================================================================================

for (const [name, p] of [["Normal", PLUS_NORMAL], ["Insane", PLUS_INSANE]]) {
  check(`${name} creeps at all`, p.creeps, true);
  // THE BUG. Creeping used to be reached only after the wave gates opened, so this comparison
  // is the whole fix: the creep clock has to be well BEFORE the attack clock or the AI is
  // creeping with the army it built to attack with, at the time it meant to attack.
  check(`${name} creeps well before it attacks (${p.creepAt}s vs ${p.firstAttack}s)`,
    p.creepAt < p.firstAttack, true);
  // …and with a party, not a wave. Waiting for `attackFood` is waiting until creeping is over.
  check(`${name} creeps with less than a wave (${p.creepFood} vs ${p.attackFood} food)`,
    p.creepFood < p.attackFood, true);
}
// Easy creeps a LITTLE — the developer's "only one to two green camps that are close to its base
// and that's it": two runs, green only, near home; the other two rungs are unlimited.
check("Easy creeps, but only two camps", PLUS_EASY.creeps && PLUS_EASY.creepCamps, 2);
check("…green ones", PLUS_EASY.creepCampMax <= 9, true);
check("…near its own base", PLUS_EASY.creepRange <= 3000, true);
check("…before its first wave", PLUS_EASY.creepAt < PLUS_EASY.firstAttack, true);
check("Normal and Insane creep without a limit", PLUS_NORMAL.creepCamps === Infinity && PLUS_INSANE.creepCamps === Infinity, true);
// …but Normal creeps SLOWLY ("creeping both heroes to level 3 quite fast for newer players"):
// a rest at home between camps and green camps only early on, where Insane goes camp to camp.
check("Normal rests between camps", PLUS_NORMAL.creepRest > 0 && PLUS_INSANE.creepRest === 0, true);
check("Normal takes green camps only at first", PLUS_NORMAL.creepGreenUntil > PLUS_NORMAL.creepAt, true);
check("Insane starts creeping before Normal", PLUS_INSANE.creepAt < PLUS_NORMAL.creepAt, true);

console.log("\n-- …and shops ---------------------------------------------------------------");
check("Easy never shops", PLUS_EASY.shopping, 0);
check("Normal shops", PLUS_NORMAL.shopping > 0, true);
check("Insane fills the whole belt", PLUS_INSANE.shopping, 6);
check("Insane keeps a Town Portal", PLUS_INSANE.keepPortal, true);
check("…and so does Normal, so both replace it", PLUS_NORMAL.keepPortal, true);
check("Easy does not", PLUS_EASY.keepPortal, false);
check("Insane parts with more gold than Normal", PLUS_INSANE.itemReserve < PLUS_NORMAL.itemReserve, true);

// ==========================================================================================
console.log("\n-- the belt: which button, and when ----------------------------------------");
// ==========================================================================================

// The real item rows, from ItemData.slk (`abilList`, `usable`, `goldcost`) — see items.ts.
const ITEMS = {
  stwp: { id: "stwp", gold: 350, usable: true, abilities: ["AItp"] }, // Scroll of Town Portal
  phea: { id: "phea", gold: 150, usable: true, abilities: ["AIh1"] }, // Potion of Healing
  pghe: { id: "pghe", gold: 400, usable: true, abilities: ["AIh2"] }, // Potion of Greater Healing (a drop)
  pnvl: { id: "pnvl", gold: 150, usable: true, abilities: ["AIvl"] }, // Potion of Lesser Invuln.
  shea: { id: "shea", gold: 250, usable: true, abilities: ["AIha"] }, // Scroll of Healing
  hslv: { id: "hslv", gold: 100, usable: true, abilities: ["AIrl"] }, // Healing Salve
  pclr: { id: "pclr", gold: 160, usable: true, abilities: ["AIpr"] }, // Clarity Potion
  plcl: { id: "plcl", gold: 70, usable: true, abilities: ["AIpl"] }, // Lesser Clarity Potion
  oven: { id: "oven", gold: 325, usable: false, abilities: ["AIpv"] }, // Orb of Venom
  oli2: { id: "oli2", gold: 375, usable: false, abilities: ["AIll"] }, // Orb of Lightning
  gcel: { id: "gcel", gold: 125, usable: false, abilities: ["AIsx"] }, // Gloves of Haste
  rat6: { id: "rat6", gold: 125, usable: false, abilities: ["AIt6"] }, // Claws of Attack +6
  cnob: { id: "cnob", gold: 175, usable: false, abilities: ["AIx2"] }, // Circlet of Nobility
  spre: { id: "spre", gold: 150, usable: true, abilities: ["ANpr"] }, // Staff of Preservation
  ssan: { id: "ssan", gold: 250, usable: true, abilities: ["ANsa"] }, // Staff of Sanctuary
  spro: { id: "spro", gold: 150, usable: true, abilities: ["AIda"] }, // Scroll of Protection
  pman: { id: "pman", gold: 200, usable: true, abilities: ["AIm1"] }, // Potion of Mana
  sreg: { id: "sreg", gold: 100, usable: true, abilities: ["AIsl"] }, // Scroll of Regeneration
  whwd: { id: "whwd", gold: 450, usable: true, abilities: ["AIhw"] }, // Healing Wards (`AIhw` on `Ahwd`)
  prep: { id: "prep", gold: 100, usable: true, abilities: ["AIp1"] }, // Replenishment Potion
  bspd: { id: "bspd", gold: 250, usable: false, abilities: ["AIms"] }, // Boots of Speed — passive
  will: { id: "will", gold: 150, usable: true, abilities: ["AIil"] }, // Wand of Illusion
  wcyc: { id: "wcyc", gold: 200, usable: true, charges: 3, abilities: ["AIcy"] }, // Wand of the Wind
  // --- UNSCRIPTED items, for the generic rungs (items.ts `fallbackUse`) ---
  fgrd: { id: "fgrd", gold: 400, usable: true, charges: 1, perishable: true, abilities: ["AIfd"] }, // Red Drake Egg
  infs: { id: "infs", gold: 500, usable: true, charges: 1, perishable: true, abilities: ["AIin"] }, // Inferno Stone
  thdm: { id: "thdm", gold: 500, usable: true, charges: 3, abilities: ["AIcl"] }, // Thunderlizard Diamond
  tret: { id: "tret", gold: 300, usable: true, charges: 1, perishable: true, abilities: ["Aret"] }, // Tome of Retraining
  woms: { id: "woms", gold: 400, usable: true, charges: 2, perishable: true, abilities: ["Aste"] }, // Wand of Mana Stealing
  sres: { id: "sres", gold: 400, usable: true, abilities: ["AIra"] }, // Scroll of Restoration
  crys: { id: "crys", gold: 150, usable: true, pawnable: true, charges: 3, abilities: ["AIta"] }, // Crystal Ball
  wswd: { id: "wswd", gold: 150, usable: true, pawnable: true, charges: 2, abilities: ["AIsw"] }, // Sentry Wards
  rnec: { id: "rnec", gold: 150, usable: true, charges: 4, perishable: true, abilities: ["AIrd"] }, // Rod of Necromancy
  // --- the permanent drops, for the PAWNING pass. What separates them is whether the game adds
  // a second one to the first (`itemBonuses`' own switch, mirrored as `STACKS`).
  clsd: { id: "clsd", gold: 150, usable: false, pawnable: true, charges: 0, abilities: ["Ashm"] }, // Cloak of Shadows
  rat3: { id: "rat3", gold: 100, usable: false, pawnable: true, charges: 0, abilities: ["AIat"] }, // Claws of Attack +3
  qbot: { id: "qbot", gold: 50, usable: false, pawnable: false, charges: 0, abilities: ["Ashm"] }, // a quest item: not pawnable
  tdex: { id: "tdex", gold: 150, usable: false, powerup: true, abilities: [] }, // Tome of Agility — a POWERUP (consumed on contact)
  // --- the ATTRIBUTE items and tomes (`attrOf`): `AIab` and the tomes carry agi/int/str in DataA/B/C.
  bgst: { id: "bgst", gold: 400, usable: false, pawnable: true, charges: 0, abilities: ["AIs6"] }, // Belt of Giant Strength +6
  tint: { id: "tint", gold: 150, usable: false, powerup: true, abilities: ["AIim"] }, // Tome of Intelligence
  ratc: { id: "ratc", gold: 500, usable: false, pawnable: true, charges: 0, abilities: ["AIat"] }, // Claws of Attack +12
};
// The ability rows: the `target` that is the whole of how an item is AIMED (items.ts `aim`), the
// base `code` that decides what pressing it is FOR (items.ts `USE_OF`), and — for the one code
// that is four different items — the columns that tell them apart (items.ts `regenUse`).
//
// **`alias` and `code` are DIFFERENT, and this stub used to pretend they were not.** Every row
// below is `AbilityData.slk`'s own pair, and the reason to spell them out is the bug this file
// failed to catch: `USE_OF` was keyed on the aliases, `useOf` looks a card up by `code`, and a
// stub that set `code` to the alias made all of it agree with itself while the real game could
// press none of it. An AI that had bought a Potion of Healing, a Potion of Mana, a Healing Salve
// and a Clarity Potion could use no single one of the four.
const lvl = (o = {}) => ({ area: 0, castRange: 0, duration: 0, data: [NaN, NaN], ...o });
const ABILS = {
  // alias   code            what the row carries
  AItp: { code: "AItp", target: "point", levelData: [lvl({ area: 1100, castTime: 5 })] },
  AIh1: { code: "AIhe", target: "", levelData: [lvl({ castRange: 100, data: [250, NaN] })] },
  AIh2: { code: "AIhe", target: "", levelData: [lvl({ castRange: 100, data: [500, NaN] })] },
  AIm1: { code: "AIma", target: "", levelData: [lvl({ castRange: 100, data: [150, NaN] })] },
  AIvl: { code: "AIvu", target: "", levelData: [lvl({ duration: 7 })] },
  AIha: { code: "AIha", target: "", levelData: [lvl({ area: 600, data: [250, NaN] })] },
  // The `AIrg` family — one code, four answers, each read off its own row.
  AIrl: { code: "AIrg", target: "unit", levelData: [lvl({ castRange: 500, duration: 45, data: [400, 0] })] },
  AIsl: { code: "AIrg", target: "", levelData: [lvl({ area: 600, duration: 45, data: [225, 0] })] },
  AIhw: { code: "Ahwd", target: "point", levelData: [lvl({ castRange: 500, duration: 30, summon: "ohwd" })] },
  Aoar: { code: "Aoar", target: "", levelData: [lvl({ area: 500 })] }, // the ward's own aura
  AIpr: { code: "AIrg", target: "", levelData: [lvl({ duration: 45, data: [0, 200] })] },
  AIpl: { code: "AIrg", target: "", levelData: [lvl({ duration: 30, data: [0, 100] })] },
  AIp1: { code: "AIrg", target: "", levelData: [lvl({ duration: 30, data: [100, 25] })] },
  AIda: { code: "AIda", target: "", levelData: [lvl()] },
  AIra: { code: "AIra", target: "", levelData: [lvl({ area: 600, data: [300, 150] })] },
  // `[AIcy] code = Acyc` — Cyclone off a wand: `targs1` ground,enemy,neutral, `Rng1` 600,
  // `Dur1` 20, `HeroDur1` 5.6.
  AIcy: { code: "Acyc", target: "unit", levelData: [lvl({ castRange: 600, duration: 20 })] },
  // The figurines keep their unit types in DATA C/D, not `UnitID1` (sim/spells.ts `AIfs`).
  AIfd: { code: "AIfs", target: "passive", targetFlags: [], levelData: [lvl({ area: 200, duration: 180, dataStr: ["1", "0", "nrdk", ""] })] },
  // `[AIin] code = AUin`: Rng1 900, Area1 250, UnitID1 ninf.
  AIin: { code: "AUin", target: "point", targetFlags: ["ground", "structure", "debris", "enemy", "neutral"], levelData: [lvl({ castRange: 900, area: 250, summon: "ninf" })] },
  // `[AIcl] code = AOcl`: Chain Lightning, Rng1 700.
  AIcl: { code: "AOcl", target: "unit", targetFlags: ["air", "ground", "enemy", "neutral", "organic"], levelData: [lvl({ castRange: 700 })] },
  Aret: { code: "Aret", target: "none", targetFlags: [], levelData: [lvl()] },
  // `[Aste]` — DataA 50 mana a charge, `Rng1` 650 (sim/spells.ts `Aste`).
  Aste: { code: "Aste", target: "unit", levelData: [lvl({ castRange: 650, data: [50, NaN] })] },
  AIta: { code: "AIta", target: "point", levelData: [lvl({ area: 900, duration: 10 })] },
  AIsw: { code: "Aeye", target: "point", levelData: [lvl({ castRange: 500, duration: 300 })] },
  // `[AIil] targs1` = "ground,air,friend,self", `Rng1` = 500, `Dur1` = 60, and DataA "Damage
  // Dealt (%)" is EMPTY — the 0 that makes the copy harmless (docs/illusions.md).
  AIil: { code: "AIil", target: "unit", levelData: [lvl({ castRange: 500, duration: 60, data: [0, 2] })] },
  AIms: { code: "AIms", target: "", levelData: [lvl()] },
  // ROD OF NECROMANCY. `[AIrd]` keeps its OWN code — it is Raise Dead in every other respect,
  // which is precisely the trap sim/corpses.ts warns about — and carries the `Rai1..Rai4` group:
  // `Rng1` 600 (the bodies it can reach), `Area1` 900, `Dur1` 65, DataA 2 (skeletons per body),
  // DataC `uske`. No `target`, exactly as Raise Dead has none: the press finds its own corpse.
  AIrd: { code: "AIrd", target: "", levelData: [lvl({ castRange: 600, area: 900, duration: 65, data: [2, 0] })] },
  // Shadow Meld — a granted ABILITY. A hero carrying two of them melds exactly as well as one
  // carrying one, which is the whole of why the second is worth pawning.
  Ashm: { code: "Ashm", target: "", levelData: [lvl()] },
  // …and Claws of Attack, which IS in `itemBonuses`' switch: two of them are +6 damage.
  AIat: { code: "AIat", target: "", levelData: [lvl({ data: [3, NaN] })] },
  // `[AIs6] code = AIab` (DataC 6 strength) and `[AIim]` (DataB 1 intelligence).
  AIs6: { code: "AIab", target: "", levelData: [lvl({ data: [0, 0, 6] })] },
  AIim: { code: "AIim", target: "", levelData: [lvl({ data: [0, 1, 0] })] },
  AIsx: { code: "AIas", target: "", levelData: [lvl({ data: [0.15] })] },
};

let nextId = 1;
const unit = (o = {}) => ({
  id: nextId++, owner: 0, x: 0, y: 0, radius: 16, hp: 1000, maxHp: 1000, mana: 100, maxMana: 100,
  isHero: false, isPeon: false, building: null, paused: false, stunned: false, isIllusion: false,
  morphT: 0, spawning: 0, level: 1, typeId: "hfoo", inventory: [], buffs: [], ...o,
});
/** A unit already pouring a regeneration item — `applyItemAbility`'s `AIrg` branch hangs this
 *  buff (group `item:regen`) for the row's own `Dur1`. A second charge on it is thrown away,
 *  which is what `PlusItems.regenerating` is for. */
const regenBuff = () => ({ kind: "hot", group: "item:regen", timeLeft: 40, buffId: "BIrl" });
const hero = (o = {}) => unit({ isHero: true, typeId: "Hamg", inventory: [null, null, null, null, null, null], ...o });
const belt = (h, ...ids) => { ids.forEach((id, i) => { h.inventory[i] = { itemId: id, charges: 1 }; }); return h; };

/** Drive one pass and report the `useitem` command it produced, if any. */
function pressed(units, profile, ctx, opts = {}) {
  const orders = [];
  const world = {
    units: new Map(units.map((u) => [u.id, u])),
    // Ground items — what the `loot` pass walks. Empty unless a case puts something on the
    // grass, since every case here is about which BUTTON is pressed rather than what is picked
    // up (see tools/tests/ai-plus-army-test.cjs for the pricing side of the belt).
    items: new Map((opts.ground ?? []).map((it) => [it.id, it])),
    itemReadyError: () => opts.notReady ?? null,
    itemUseError: () => opts.badTarget ?? null,
    // A pressed item breaks the presser's own channel in the sim (SimWorld.useItem).
    holdsChannel: (id) => (opts.channelling ?? []).includes(id),
    shopReaches: () => false,
    shopStock: () => -1,
    missingForShop: () => [],
    isShopUnit: () => false,
    canUseShop: () => false,
    canPawnAt: () => false,
    // The `loot` pass asks the terrain before it sends anybody — a drop can land where no body
    // can stand (`SimWorld.canWalkTo`).
    canWalkTo: () => !opts.noPath,
  };
  const items = new PlusItems({
    world, player: 0,
    def: (id) => ABILS[id],
    // Three sides, not two: seat 1 is the enemy, seat 2 an ALLY and seat 12 the neutral shops.
    // A neutral is in neither pool — a Goblin Merchant is not a fight and not somebody to heal.
    hostile: (u) => u.owner === 1,
    allied: (u) => u.owner === 2,
    order: (cmd) => { orders.push(cmd); return true; },
    item: (id) => ITEMS[id],
    wares: () => [],
    gold: () => opts.gold ?? 0,
  }, profile, opts.race ?? "human");
  items.pass(opts.now ?? 100, ctx);
  // …and `wait` seconds later, the per-step look that bends for a drop at a hero's feet once
  // its pause (`lootGrabDelay`) is over. `between` changes the world in the meantime.
  if (opts.wait !== undefined) {
    opts.between?.();
    items.tickGrabs((opts.now ?? 100) + opts.wait);
  }
  lastOrders = orders;
  return orders.find((c) => c.c === "useitem") ?? null;
}

/** Everything the pass ordered, for the halves of it that are not a press — see `looted`. */
let lastOrders = [];

/** Drive one pass with drops on the grass and report the `getitem` errand it produced, if any. */
function looted(units, opts = {}) {
  pressed(units, opts.profile ?? PLUS_INSANE, AWAY, opts);
  return lastOrders.find((c) => c.c === "getitem") ?? null;
}

/** One drop lying on the ground. `phea` is an ordinary item: it needs a free slot. */
const drop = (o = {}) => ({ id: nextId++, itemId: "phea", x: 0, y: 0, ...o });

const CTX = { home: { x: 0, y: 0 }, losing: false, mayShop: false, portalWorthIt: true, creeping: false };
const AWAY = { ...CTX, home: { x: 9000, y: 9000 } }; // the fight is far from home
const enemy = (o = {}) => unit({ owner: 1, ...o });
const itemOf = (cmd) => (cmd ? cmd.slot : null);

// --- nothing is pressed when nothing is happening ------------------------------------------
{
  const h = belt(hero(), "phea", "pnvl", "stwp");
  check("a healthy hero standing alone presses nothing", pressed([h], PLUS_INSANE, AWAY), null);
}

// --- the healing potion, in a fight ----------------------------------------------------------
{
  // THE DRINKING BAND — the developer's "around 45 to 60 percent health". Every hero gets its own
  // bar inside it (`drinkBar`), off its id, so two heroes do not drink on the same blow and a
  // client replays the same answer.
  const bars = Array.from({ length: 500 }, (_, i) => drinkBar(i + 1));
  check("every hero's bar is inside 45–60 %", bars.every((b) => b >= 0.45 && b <= 0.6), true);
  check("…and they are spread across it, not all one number",
    Math.min(...bars) < 0.47 && Math.max(...bars) > 0.58, true);
  check("…and the same hero always gets the same bar", drinkBar(77) === drinkBar(77), true);
  const at = (pct, item = "phea") => pressed([belt(hero({ hp: pct * 10 }), item), enemy({ x: 200 })], PLUS_NORMAL, AWAY);
  check("a hero in a fight at 44 % drinks", itemOf(at(44)), 0);
  check("…at 61 % it does not", at(61), null);
  check("a Potion of GREATER Healing is drunk the same way", itemOf(at(44, "pghe")), 0);
}
{
  const h = belt(hero({ hp: 400 }), "phea"); // 40% — under the drinking band, over PANIC_HP
  const cmd = pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY);
  check("a hurt hero in a fight drinks its healing potion", itemOf(cmd), 0);
  check("…on itself, with no target", cmd && cmd.targetId, 0);
}
{
  // "If you use potions it will interrupt the Starfall" (Liquipedia): the same hurt hero, but
  // holding a channel, keeps it — a Salve is not worth an ultimate.
  const h = belt(hero({ hp: 400 }), "phea");
  check("…but not while it holds a channel (a potion would break it)", pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY, { channelling: [h.id] }), null);
}
{
  const h = belt(hero({ hp: 400 }), "phea");
  check("…but not while nothing is attacking it", pressed([h], PLUS_INSANE, AWAY), null);
}
{
  const h = belt(hero({ hp: 950 }), "phea");
  check("…nor at a scratch", pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}

// --- the panic button outranks the potion -----------------------------------------------------
{
  const h = belt(hero({ hp: 200 }), "phea", "pnvl"); // 20% — under PANIC_HP
  check("about to die, it reaches for invulnerability rather than the potion",
    itemOf(pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY)), 1);
}

// --- invulnerability, then the Town Portal, then everything else ------------------------------
{
  // The developer's: the invulnerability potion's bar is ABOVE the scroll's, so a hero holding
  // both drinks it first (`PANIC_HP` over `ESCAPE_HP`, "panic" over "escape" on the ladder).
  const both = belt(hero({ hp: 200, x: 4000, y: 4000 }), "phea", "pnvl", "stwp");
  check("a lost fight: invulnerability before the scroll",
    itemOf(pressed([both, enemy({ x: 4200, y: 4000 })], PLUS_INSANE, { ...AWAY, losing: true })), 1);
  check("…and at 42 % — over the scroll's bar, under the potion's — the potion alone",
    itemOf(pressed([belt(hero({ hp: 420, x: 4000, y: 4000 }), "pnvl", "stwp"), enemy({ x: 4200, y: 4000 })], PLUS_INSANE, AWAY)), 0);
  check("…never a second potion over the first one's shield",
    itemOf(pressed([belt(hero({ hp: 200, x: 4000, y: 4000, invulnerable: true }), "pnvl", "stwp"), enemy({ x: 4200, y: 4000 })], PLUS_INSANE, { ...AWAY, losing: true })), 1);
  const h = belt(hero({ hp: 200, x: 4000, y: 4000 }), "phea", "stwp");
  const cmd = pressed([h, enemy({ x: 4200, y: 4000 })], PLUS_INSANE, { ...AWAY, losing: true });
  check("with no potion, a lost fight: it scrolls out before it drinks anything", itemOf(cmd), 1);
  // THE DOUBLE-CLICK. `itemTownPortal` resolves nearestHall(owner, x, y), so aiming at the hero
  // itself IS "the user's nearest hall" — which is what double-clicking the scroll does in the
  // real game, and the only aim that cannot go out of date while the hero runs.
  check("…aimed at the hero itself, which is the double-click", cmd && cmd.x === 4000 && cmd.y === 4000, true);
  check("…and with no target unit", cmd && cmd.targetId, 0);
}
{
  // …BUT NOT TO LEAVE A CREEP CAMP. `portalWorthIt` is the army manager's answer to "what are
  // we running from" (plus/index.ts `retreatFrom`): creeps do not chase, do not follow you
  // home, and will still be standing there in two minutes, so a scroll spent to leave one buys
  // a few seconds of walking and is then not in the belt for the fight that decides the game.
  // A HEALTHY hero on a lost creep run walks.
  const h = belt(hero({ hp: 900, x: 4000, y: 4000 }), "phea", "pnvl", "stwp");
  const vsCreeps = { ...AWAY, losing: true, portalWorthIt: false, creeping: true };
  check("a lost CREEP fight: the healthy hero walks home rather than scrolling",
    pressed([h, enemy({ x: 4200, y: 4000 })], PLUS_INSANE, vsCreeps), null);
  // …AND NEITHER DOES A HURT ONE. The hero's own bar against creeps is `LAST_RESORT_HP` and
  // nothing above it: at 20 % it steps out of the camp instead (`pullBar`, plus/index.ts, which
  // walks a hero out of a creep fight at the bar the scroll used to fire at), and a camp that
  // is actually winning is walked away from.
  const hurt = belt(hero({ hp: 200, x: 4000, y: 4000 }), "phea", "pnvl", "stwp");
  check("…nor does a hurt one — it walks out of the camp rather than spending the scroll",
    itemOf(pressed([hurt, enemy({ x: 4200, y: 4000 })], PLUS_INSANE, vsCreeps)), 1); // the potion
  // …and the LAST RESORT, which is the one thing that still spends it there: below 8 % the walk
  // out is not going to finish, and 320 gold is cheaper than a level-6 hero.
  const dying = belt(hero({ hp: 70, x: 4000, y: 4000 }), "phea", "stwp");
  check("…but at 7 % it scrolls out of the camp all the same",
    itemOf(pressed([dying, enemy({ x: 4200, y: 4000 })], PLUS_INSANE, vsCreeps)), 1);
  check("…with the invulnerability potion drunk first when it has one",
    itemOf(pressed([belt(hero({ hp: 70, x: 4000, y: 4000 }), "phea", "pnvl", "stwp"), enemy({ x: 4200, y: 4000 })], PLUS_INSANE, vsCreeps)), 1);
}
{
  // The same two bars with NO retreat ordered: `creeping` is a question about the fight the
  // hero is standing in, not about a walk home somebody has already decided on.
  const inCamp = { ...AWAY, creeping: true, portalWorthIt: false };
  const h = belt(hero({ hp: 390, x: 4000, y: 4000 }), "stwp");
  check("mid-camp at 39 %, the scroll stays in the belt", pressed([h, enemy({ x: 4200, y: 4000 })], PLUS_INSANE, inCamp), null);
  const dying = belt(hero({ hp: 70, x: 4000, y: 4000 }), "stwp");
  check("…and comes out at 7 %", itemOf(pressed([dying, enemy({ x: 4200, y: 4000 })], PLUS_INSANE, inCamp)), 0);
}
{
  // THE HERO'S OWN SKIN, not just the army's. A hero about to die in a fight the army has not
  // given up on still leaves — this is the same conclusion reached about a smaller group.
  const h = belt(hero({ hp: 200 }), "stwp");
  check("a hero about to die scrolls out even when the army is not retreating",
    itemOf(pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY)), 0);
}
{
  // THE THRESHOLD, which is the reported bug: a hero that waits for PANIC_HP (0.3) to reach for
  // a FIVE-SECOND scroll dies holding it. 0.39 is above the panic line and below ESCAPE_HP.
  const h = belt(hero({ hp: 390 }), "stwp", "phea");
  check("it leaves at 39% — above the panic line, where the old rule kept fighting",
    itemOf(pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY)), 0);
}
{
  // …and not at half health, which is a fight, not a rout.
  const h = belt(hero({ hp: 500 }), "stwp");
  check("…and not at 50%", pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}
{
  // …but a healthy hero in a fight the army is winning stays and fights.
  const h = belt(hero({ hp: 950 }), "stwp");
  check("…and a healthy one does not", pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}
{
  const h = belt(hero({ hp: 1000, x: 0, y: 0 }), "stwp");
  check("…but never from the doorstep of its own base",
    pressed([h, enemy({ x: 200 })], PLUS_INSANE, { ...CTX, losing: true }), null);
}
{
  const h = belt(hero(), "stwp");
  check("…nor when it is winning", pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}

// --- the Scroll of Healing as an EMERGENCY ------------------------------------------------------
{
  // "use its Scroll of Healing even for healing the hero that is carrying it if it's an
  // emergency and that hero is less than 20% health" — in the fight, which the army reading
  // never allows, and with no army around it at all.
  const dying = belt(hero({ hp: 150 }), "shea");
  check("a hero at 15 % in a fight reads its own Scroll of Healing",
    itemOf(pressed([dying, enemy({ x: 200 })], PLUS_INSANE, AWAY)), 0);
  check("…and a Scroll of Restoration the same way",
    itemOf(pressed([belt(hero({ hp: 150 }), "sres"), enemy({ x: 200 })], PLUS_INSANE, AWAY)), 0);
  check("…but not at 25 %, where it is still the army's charge",
    pressed([belt(hero({ hp: 250 }), "shea"), enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
  // A POUR is cancelled by the next blow, so the Scroll of Regeneration is never an emergency.
  check("…and a Scroll of Regeneration is not an emergency heal",
    pressed([belt(hero({ hp: 150 }), "sreg"), enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
  // A potion is the hero's own answer, and it comes first on the ladder.
  check("…a Potion of Healing beside it is drunk first",
    itemOf(pressed([belt(hero({ hp: 150 }), "shea", "phea"), enemy({ x: 200 })], PLUS_INSANE, AWAY)), 1);
}

// --- Healing Wards: in a fight for sustain, out of one for the whole army -------------------------
{
  const hurt = () => [1, 2, 3].map((i) => unit({ x: 100 * i, hp: 400 }));
  check("a fight with three of ours hurt round the hero: the ward goes down",
    itemOf(pressed([belt(hero(), "whwd"), ...hurt(), enemy({ x: 200 })], PLUS_INSANE, AWAY)), 0);
  check("…but not for one scratched soldier",
    pressed([belt(hero(), "whwd"), unit({ x: 100, hp: 400 }), enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
  check("…nor over a ward of ours already standing there",
    pressed([belt(hero(), "whwd"), ...hurt(), unit({ x: 50, typeId: "ohwd" }), enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
  check("out of a fight, a hurt army gathered round the hero is healed with one",
    itemOf(pressed([belt(hero(), "whwd"), ...hurt()], PLUS_INSANE, AWAY)), 0);
  check("…and a whole one is not",
    pressed([belt(hero(), "whwd"), ...[1, 2, 3].map((i) => unit({ x: 100 * i }))], PLUS_INSANE, AWAY), null);
}

// --- the Wand of the Wind: an enemy HERO first ---------------------------------------------------
{
  const blademaster = () => enemy({ x: 300, isHero: true, level: 5, typeId: "Obla" });
  const tauren = () => enemy({ x: 200, maxHp: 1300, hp: 1300, typeId: "otau" });
  const grunts = () => [1, 2, 3].map((i) => enemy({ x: 150 + 20 * i, maxHp: 700, hp: 700, typeId: "ogru" }));
  const units = [belt(hero(), "wcyc"), tauren(), ...grunts(), blademaster()];
  const cmd = pressed(units, PLUS_INSANE, AWAY);
  check("the wand is thrown in a fight", itemOf(cmd), 0);
  check("…at the enemy HERO, over the bigger Tauren beside it", cmd && cmd.targetId, units[5].id);
  const two = [belt(hero(), "wcyc"), enemy({ x: 300, isHero: true, level: 3 }), enemy({ x: 350, isHero: true, level: 6 })];
  check("…the HIGHER level of two heroes", pressed(two, PLUS_INSANE, AWAY)?.targetId, two[2].id);
  // Cyclone is also an invulnerability: thrown at a hero the army is finishing, it RESCUES it.
  const finishing = [belt(hero(), "wcyc"), enemy({ x: 300, isHero: true, level: 5, hp: 300 })];
  check("never at a hero under the kill line — that would save it", pressed(finishing, PLUS_INSANE, AWAY), null);
  check("…nor at one out of its 600 range", pressed([belt(hero(), "wcyc"), enemy({ x: 900, isHero: true, level: 5 })], PLUS_INSANE, AWAY), null);
  check("…nor at one already spinning", pressed([belt(hero(), "wcyc"), enemy({ x: 300, isHero: true, level: 5, stunned: true, invulnerable: true })], PLUS_INSANE, AWAY), null);
  check("…nor at a flyer (targs1 is ground)", pressed([belt(hero(), "wcyc"), enemy({ x: 300, isHero: true, level: 5, flying: true })], PLUS_INSANE, AWAY), null);
  // No hero: the biggest body, in a real fight — the creeping trick.
  const noHero = [belt(hero(), "wcyc"), tauren(), ...grunts()];
  check("no hero in reach: the Tauren, in a real fight", pressed(noHero, PLUS_INSANE, AWAY)?.targetId, noHero[1].id);
  check("…but never a Grunt-sized body", pressed([belt(hero(), "wcyc"), ...grunts()], PLUS_INSANE, AWAY), null);
  check("…and nothing at all out of a fight", pressed([belt(hero(), "wcyc")], PLUS_INSANE, AWAY), null);
}

// --- healing the ARMY, not just the hero --------------------------------------------------------
{
  // Three hurt soldiers around a healthy hero, and the camp already dead: this is what the
  // scroll is for, and WHEN it is for it.
  const h = belt(hero(), "shea", "phea");
  const hurt = [1, 2, 3].map((i) => unit({ hp: 300, maxHp: 1000, x: 100 * i }));
  check("three hurt soldiers: it reads the area heal", itemOf(pressed([h, ...hurt], PLUS_INSANE, AWAY)), 0);
}
{
  // …AND NOT WHILE THE BLOWS ARE STILL LANDING. `AIrg` is a 45-second HOT and the sim cancels it
  // the moment its bearer is hit (ITEM_REGEN_GROUP), so a scroll poured into a live fight — a
  // creep camp included, which is the reported case — is 100 gold spent on the next blow.
  const h = belt(hero(), "shea", "phea");
  const hurt = [1, 2, 3].map((i) => unit({ hp: 300, maxHp: 1000, x: 100 * i }));
  check("…and never with something still swinging at the party",
    pressed([h, ...hurt, enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}

{
  // One hurt soldier is a potion's job, not a scroll's — and the hero itself is fine.
  const h = belt(hero(), "shea");
  check("…one hurt soldier is not worth a charge",
    pressed([h, unit({ hp: 300, maxHp: 1000, x: 100 }), enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}
{
  // MORE THAN HALF THE ARMY HAS TO BE IN THE CIRCLE. The developer's own rule for the human's
  // Scroll of Regeneration: "it must make sure that their hero uses it while close to its army
  // so that more than half the army is in range". Three hurt soldiers beside the hero and five
  // more of the army a screen away is a 100-gold scroll poured over three units.
  const h = belt(hero(), "sreg");
  const hurt = [1, 2, 3].map((i) => unit({ hp: 300, maxHp: 1000, x: 100 * i }));
  const rest = [1, 2, 3, 4, 5].map((i) => unit({ hp: 300, maxHp: 1000, x: 3000 + 100 * i }));
  check("half the army out of the circle: the scroll is held",
    pressed([h, ...hurt, ...rest], PLUS_INSANE, AWAY), null);
  // …and once the army is around the hero, the same party is worth it.
  const near = [1, 2, 3, 4, 5].map((i) => unit({ hp: 300, maxHp: 1000, x: 100 * i }));
  check("…and poured the moment they are all standing in it",
    itemOf(pressed([belt(hero(), "sreg"), ...hurt, ...near], PLUS_INSANE, AWAY)), 0);
}
{
  // THE CIRCLE IS THE ITEM'S OWN. `[AIsl] Area1` is 600; a rule written against the 900 the
  // rest of this file calls "the fight" would promise to heal units it cannot reach.
  const h = belt(hero(), "sreg");
  const hurt = [1, 2, 3].map((i) => unit({ hp: 300, maxHp: 1000, x: 700 + i }));
  check("soldiers outside Area1 but inside LOOK do not count",
    pressed([h, ...hurt], PLUS_INSANE, AWAY), null);
}
{
  // TOTAL ARMY HEALTH, pooled — "it should base its usage around total army health". Three
  // soldiers with a scratch each is not an army that needs a scroll, however many of them there
  // are, which is a different answer from the head-count this used to be.
  const h = belt(hero(), "sreg");
  const scratched = [1, 2, 3].map((i) => unit({ hp: 900, maxHp: 1000, x: 100 * i }));
  check("a party at nine tenths keeps its scroll",
    pressed([h, ...scratched], PLUS_INSANE, AWAY), null);
  // …and three nearly dead among three whole ones is the case a head-count misses: only three
  // of the six are under `HURT_HP`, but POOLED (the hero's own bar included, since the circle
  // heals the hero too) the party is under two thirds and the scroll is worth its charge.
  const mixed = [
    unit({ hp: 150, maxHp: 1000, x: 100 }), unit({ hp: 150, maxHp: 1000, x: 200 }),
    unit({ hp: 150, maxHp: 1000, x: 300 }),
    unit({ hp: 1000, maxHp: 1000, x: 400 }), unit({ hp: 1000, maxHp: 1000, x: 500 }),
    unit({ hp: 1000, maxHp: 1000, x: 100, y: 100 }),
  ];
  check("…three nearly dead among the whole ones is worth it",
    itemOf(pressed([belt(hero(), "sreg"), ...mixed], PLUS_INSANE, AWAY)), 0);
}
{
  // NOT ON SOMEBODY ALREADY POURING. A regeneration item is a 45-second HOT in one buff group,
  // so a second charge REPLACES the first rather than stacking — and without this guard the
  // whole belt goes into one camp: a Blademaster with two Healing Salves (six charges) emptied
  // both in fifteen seconds, because the unit it kept picking was still the most hurt one there.
  const h = belt(hero(), "hslv");
  const pouring = unit({ hp: 200, maxHp: 1000, x: 150, buffs: [regenBuff()] });
  check("the Salve is held back from a unit already regenerating",
    pressed([h, pouring], PLUS_INSANE, AWAY), null);
  // …and goes to the next worst one that is not.
  const other = unit({ hp: 400, maxHp: 1000, x: 200 });
  const cmd = pressed([belt(hero(), "hslv"), pouring, other], PLUS_INSANE, AWAY);
  check("…and goes to the next one that is not", cmd && cmd.targetId, other.id);
}
{
  // The same for the AREA heal: a party already pouring is not a party the circle still covers,
  // so a second scroll cannot follow the first over the same units a second later.
  const h = belt(hero(), "sreg");
  const hurt = [1, 2, 3].map((i) => unit({ hp: 300, maxHp: 1000, x: 100 * i, buffs: [regenBuff()] }));
  check("no second scroll over a party that is already regenerating",
    pressed([h, ...hurt], PLUS_INSANE, AWAY), null);
}
{
  // The Healing Salve is the one healing item you point at somebody.
  const h = belt(hero(), "hslv");
  const wounded = unit({ hp: 200, maxHp: 1000, x: 150 });
  const cmd = pressed([h, wounded], PLUS_INSANE, AWAY);
  check("the Healing Salve goes on the hurt soldier", itemOf(cmd), 0);
  check("…aimed at that unit", cmd && cmd.targetId, wounded.id);
  // …and is held for as long as anything is swinging, for the same reason the scroll is: the
  // orc's opening buy is the developer's own example ("avoid using healing salve during fights
  // and fighting with creeps"), because a salve poured into damage is a salve cancelled.
  check("…and never during the fight",
    pressed([belt(hero(), "hslv"), wounded, enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}
{
  // THE BODY IS ASKED, NOT ONLY THE PRESSER. A hero can be a screen from the fight its own army
  // is standing in. `near` is hull-to-hull (16 + 16 here), so an enemy 1600 out is 1568 from the
  // hero — well outside its own `LOOK` of 900, so the hero is not "engaged" — and 768 from the
  // soldier at 800, which is inside it.
  const far = unit({ hp: 200, maxHp: 1000, x: 800 });
  check("…nor onto a body that is itself under fire",
    pressed([belt(hero(), "hslv"), far, enemy({ x: 1600 })], PLUS_INSANE, AWAY), null);
  // …and the same soldier, with the fight over, gets it.
  check("…and gets it once nothing is swinging",
    itemOf(pressed([belt(hero(), "hslv"), unit({ hp: 200, maxHp: 1000, x: 800 })], PLUS_INSANE, AWAY)), 0);
}

// --- "friendly" means our SIDE ---------------------------------------------------------------
// Every beneficial row in the game says `friend` in its `targs1`, and the sim answers `friend`
// with `hostile` rather than with `owner` (`targetAllowed`, `itemAreaTargets`) — so an ally's
// units have always been inside the circle a scroll draws and have always been a legal press for
// the salve. The only thing that ever left them out was the AI's own candidate list.
{
  const h = belt(hero(), "hslv");
  const ally = unit({ owner: 2, hp: 200, maxHp: 1000, x: 150 });
  const cmd = pressed([h, ally], PLUS_INSANE, AWAY);
  check("the Healing Salve goes on an ALLY's hurt soldier", itemOf(cmd), 0);
  check("…aimed at that unit", cmd && cmd.targetId, ally.id);
}
{
  // …and the AREA heal counts them too, or a scroll is held over a party it would have healed.
  const h = belt(hero(), "sreg");
  const allies = [1, 2, 3].map((i) => unit({ owner: 2, hp: 300, maxHp: 1000, x: 100 * i }));
  check("the Scroll of Regeneration is worth spending over an ALLY's hurt party",
    itemOf(pressed([h, ...allies], PLUS_INSANE, AWAY)), 0);
}
{
  // …and neither reaches the other side, however hurt it is. (The enemy is far enough out that
  // the hero is not "engaged" — the regeneration rungs are gated on there being no fight — so
  // what this pins is the POOL and not the fight gate.)
  const h = belt(hero(), "hslv");
  check("…and never onto an enemy's",
    pressed([h, enemy({ hp: 200, maxHp: 1000, x: 1500 })], PLUS_INSANE, AWAY), null);
}

// --- mana ------------------------------------------------------------------------------------
{
  // A CLARITY POTION POURS, so it is drunk BETWEEN fights and never in one: `applyItemAbility`
  // hangs its mana as a `manaRegen` buff in `ITEM_REGEN_GROUP:mana` and `breakItemRegen` strips
  // that group on ANY damage. Reported: the computers must be keener on them, and *"they should
  // use them only when not fighting as their effect gets interrupted by damage"*. Nothing
  // hostile in sight here (the far enemy is outside `LOOK`).
  const h = belt(hero({ mana: 10, maxMana: 1000 }), "pclr");
  check("an empty caster drinks its Clarity Potion", itemOf(pressed([h, enemy({ x: 4000 })], PLUS_INSANE, AWAY)), 0);
}
{
  // …and it is EAGER: `MANA_TOPUP` is three quarters, not `MANA_LOW`'s third, because the pour
  // is what a hero takes on the walk to the next camp rather than an emergency top-up.
  const h = belt(hero({ mana: 600, maxMana: 1000 }), "pclr");
  check("…and tops up well short of empty", itemOf(pressed([h, enemy({ x: 4000 })], PLUS_INSANE, AWAY)), 0);
}
{
  // THE FIGHT GATE. The same empty caster, with something swinging at it: the whole charge
  // would be cancelled by the next blow.
  const h = belt(hero({ mana: 10, maxMana: 1000 }), "pclr");
  check("…but never while there is a fight on", pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}
{
  const h = belt(hero({ mana: 90, maxMana: 100 }), "pclr");
  check("…and a full one does not", pressed([h, enemy({ x: 4000 })], PLUS_INSANE, AWAY), null);
}
{
  // NO ROOM FOR THE POUR, which is the other half of "eager but not wasteful" (`manaRoom`): a
  // small bar missing less than the potion is worth throws most of the charge away, so it waits.
  const h = belt(hero({ mana: 60, maxMana: 100 }), "pclr");
  check("…nor one with less room in the bar than the potion is worth",
    pressed([h, enemy({ x: 4000 })], PLUS_INSANE, AWAY), null);
}

// --- the Rod of Necromancy: two more bodies out of something already dead --------------------
// Reported: the Computer+ undead should "use Rod of Necromancy on corpses to get skeletons that
// can help it creep and fight better, especially at the start of the game."
//
// The corpse half is the SIM's — `itemUseError` asks `corpseRefusal`, the same query at the same
// radius the handler will take its body from, so a rod waved over bare ground is refused at the
// door and keeps its charge. What is pinned here is the other half: WHEN a hero reaches for it.
{
  const h = belt(hero(), "rnec");
  const cmd = pressed([h, enemy({ x: 300 })], PLUS_INSANE, AWAY);
  check("a hero in a fight raises the dead of it", itemOf(cmd), 0);
  check("…pressed on itself, like Raise Dead — it finds its own corpse", cmd && cmd.targetId, 0);
}
{
  // The walk BETWEEN camps, which is the press a player makes: the last camp's dead underfoot
  // and the next one already in sight. `LOOK * 2` is the same reading the mana rung uses.
  const h = belt(hero(), "rnec");
  check("…and one with the next camp in sight raises before it arrives",
    itemOf(pressed([h, enemy({ x: 1500 })], PLUS_INSANE, AWAY)), 0);
}
{
  const h = belt(hero(), "rnec");
  check("a hero standing alone raises nothing", pressed([h], PLUS_INSANE, AWAY), null);
}
{
  // A scout walking past is not a fight, at any distance — the same `realFight` reading the
  // wand and the scrolls use.
  const h = belt(hero(), "rnec");
  check("…and neither does an enemy WORKER wandering past",
    pressed([h, enemy({ x: 300, isPeon: true })], PLUS_INSANE, AWAY), null);
}
{
  // THE LADDER. A hero that is about to die drinks first: `healSelf` is four rungs above
  // `raise`, because two skeletons are no use to a dead Crypt Lord.
  const h = belt(hero({ hp: 300 }), "rnec", "phea");
  check("a dying hero drinks before it raises", itemOf(pressed([h, enemy({ x: 300 })], PLUS_INSANE, AWAY)), 1);
}
{
  // …and above the Wand of Illusion, because these bodies actually swing.
  const h = belt(hero(), "will", "rnec");
  const pack = [200, 260, 320].map((x) => enemy({ x }));
  check("…and it raises before it makes pictures", itemOf(pressed([h, ...pack], PLUS_INSANE, AWAY)), 1);
}
{
  // The sim's own door is the last word: no corpse, no press, and the charge stays in the rod.
  const h = belt(hero(), "rnec");
  check("…and the sim's corpse refusal is the last word",
    pressed([h, enemy({ x: 300 })], PLUS_INSANE, AWAY, { badTarget: "Cantfindcorpse" }), null);
}

// --- the alias/code trap: everything it BUYS, it can press ---------------------------------------
// The reported bug in one line: "orc is not able to use healing salves (it buys them though)".
// It was not the salve — `USE_OF` was keyed on ALIASES and `useOf` looks a card up by `code`, so
// most of the shopping list was unreachable. One case per shop row, so a future re-key of the
// table cannot quietly take one of them out again.
{
  const h = belt(hero(), "hslv");
  const wounded = unit({ hp: 200, maxHp: 1000, x: 150 });
  const cmd = pressed([h, wounded], PLUS_INSANE, AWAY);
  check("the Healing Salve (AIrl → AIrg, Rng1) reaches a hurt soldier", itemOf(cmd), 0);
  check("…aimed at that unit", cmd && cmd.targetId, wounded.id);
}
{
  // …and out of a FIGHT, which is where a 45-second pour is actually worth spending — the job
  // the shopping list says it bought them for ("between creep camps").
  const h = belt(hero(), "hslv");
  const wounded = unit({ hp: 200, maxHp: 1000, x: 150 });
  check("…with nothing attacking, which is when a 45s pour is worth it",
    itemOf(pressed([h, wounded], PLUS_INSANE, AWAY)), 0);
}
{
  const h = belt(hero(), "sreg");
  const hurt = [1, 2, 3].map((i) => unit({ hp: 300, maxHp: 1000, x: 100 * i }));
  const cmd = pressed([h, ...hurt], PLUS_INSANE, AWAY);
  check("the Scroll of Regeneration (AIsl → AIrg, Area1 600) reads as an AREA heal", itemOf(cmd), 0);
  check("…fired on the hero, not pointed at anybody", cmd && cmd.targetId, 0);
}
{
  const h = belt(hero({ mana: 10, maxMana: 100 }), "pman");
  check("the Potion of Mana (AIm1 → AIma) is drunk", itemOf(pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY)), 0);
}
{
  // THE NON-COMBAT CONSUMABLE, and the one row of `regenUse` that fills BOTH columns: hit
  // points AND mana over `Dur1`. It used to fall out of that split as `healSelf` — the INSTANT
  // potion's rung, gated on being in a fight — so a POUR was drunk at exactly the moment the
  // next blow cancels it, and at no other moment. It is its own rung now (`replenish`).
  const h = belt(hero({ hp: 400 }), "prep");
  check("a Replenishment Potion (AIp1 → AIrg, both columns) is drunk by a hurt hero out of a fight",
    itemOf(pressed([h], PLUS_INSANE, AWAY)), 0);
}
{
  const h = belt(hero({ hp: 400 }), "prep");
  check("…and never with a fight on, because it pours",
    pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}
{
  // The reported case: "willing to use it even if they have a lot of health … if they have
  // less than 70% mana" (`REPLENISH_MANA`). Either bar on its own is enough.
  const h = belt(hero({ mana: 60, maxMana: 100 }), "prep");
  check("…a hero at FULL health with its bar under 70% drinks it anyway",
    itemOf(pressed([h], PLUS_INSANE, AWAY)), 0);
}
{
  const h = belt(hero({ mana: 90, maxMana: 100 }), "prep");
  check("…and one that is full on both leaves it in the belt",
    pressed([h], PLUS_INSANE, AWAY), null);
}
{
  const h = belt(hero({ hp: 400, buffs: [regenBuff()] }), "prep");
  check("…nor is a second charge poured on top of one already running",
    pressed([h], PLUS_INSANE, AWAY), null);
}
{
  // The other half of `regenUse`: the same code, mana only, must NOT read as a heal — a mana
  // item pressed as a heal is pressed at the wrong moment.
  const h = belt(hero({ hp: 400, mana: 100, maxMana: 100 }), "pclr");
  check("…and a Clarity Potion (same code, mana only) is not drunk by a hurt, full-mana hero",
    pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}

// --- refusals ----------------------------------------------------------------------------------
{
  const h = belt(hero({ hp: 400 }), "phea");
  check("a cooling-down item is never pressed (itemReadyError is the sim's)",
    pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY, { notReady: "cooldown" }), null);
}
{
  const h = belt(hero({ hp: 400 }), "phea");
  check("nor one the sim refuses to aim (itemUseError)",
    pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY, { badTarget: "Targetunit" }), null);
}
{
  const h = belt(hero({ hp: 400, stunned: true }), "phea");
  check("a stunned hero drinks nothing", pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}
{
  const h = belt(hero({ hp: 400 }), "bspd"); // Boots of Speed are carried, not pressed
  check("a passive item is never pressed", pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}
{
  // An illusion of a hero shows a copy of the belt; pressing from it would spend real charges.
  const h = belt(hero({ hp: 400, isIllusion: true }), "phea");
  check("an illusion presses nothing", pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}

// ==========================================================================================
console.log("\n-- the Wand of Illusion ------------------------------------------------------");
// ==========================================================================================

// What a double is FOR: it fights, it is swung at, and it deals no damage at all (`[AIil] DataA`
// = 0). So the whole of its value is soaking blows that would otherwise land on the party — in a
// fight, and, when the army manager asks for it, a few seconds BEFORE an orange or red creep
// camp so the copies walk in first (plus/index.ts `vanguardPass`).
const bigUn = (o = {}) => unit({ typeId: "otau", maxHp: 1300, hp: 1300, ...o });

{
  const h = belt(hero(), "will");
  const cmd = pressed([h, enemy({ x: 200 }), enemy({ x: 250 }), enemy({ x: 300 })], PLUS_INSANE, AWAY);
  check("a hero in a real fight waves its wand", itemOf(cmd), 0);
}
{
  // ONE scout walking past is not a fight, and the wand has three charges for the whole match.
  const h = belt(hero(), "will");
  check("…but not at a single enemy", pressed([h, enemy({ x: 200 })], PLUS_INSANE, AWAY), null);
}
{
  // WHO IT COPIES: the biggest body in reach, because the copy arrives at FULL hit points and
  // its only job is to stand there. A Tauren's double outlasts a hero's, so this is deliberately
  // not "always the caster".
  const h = belt(hero({ maxHp: 900, hp: 900 }), "will");
  const tauren = bigUn({ x: 100 });
  const cmd = pressed([h, tauren, enemy({ x: 200 }), enemy({ x: 250 }), enemy({ x: 300 })], PLUS_INSANE, AWAY);
  check("…copying the biggest body in the party, not the hero", cmd && cmd.targetId, tauren.id);
}
{
  // …and NOT one of its own copies. A copy of a copy is the same body at a further remove, and
  // it stops being the biggest thing in the party the moment anything hits it.
  const h = belt(hero({ maxHp: 900, hp: 900 }), "will");
  const ghost = bigUn({ x: 100, maxHp: 5000, hp: 5000, isIllusion: true });
  const cmd = pressed([h, ghost, enemy({ x: 200 }), enemy({ x: 250 }), enemy({ x: 300 })], PLUS_INSANE, AWAY);
  check("…never a double of a double", cmd && cmd.targetId, h.id);
}
{
  // The wand reaches 500 (`[AIil] Rng1`), so a body across the map is not a body it can copy.
  const h = belt(hero({ maxHp: 900, hp: 900 }), "will");
  const far = bigUn({ x: 4000 });
  const cmd = pressed([h, far, enemy({ x: 200 }), enemy({ x: 250 }), enemy({ x: 300 })], PLUS_INSANE, AWAY);
  check("…and only one inside the wand's own 500 range", cmd && cmd.targetId, h.id);
}
{
  // THE CAP. Three charges, `Cool1` = 0: nothing in the data stops a hero emptying the wand into
  // the first skirmish of the match. `ILLUSION_CAP` is what does, and it is stated in doubles
  // ALIVE — so the third charge is only ever spent once one of them has popped.
  const h = belt(hero(), "will");
  const foes = [enemy({ x: 200 }), enemy({ x: 250 }), enemy({ x: 300 })];
  const two = [unit({ x: 40, isIllusion: true }), unit({ x: 60, isIllusion: true })];
  check("two doubles already standing is enough", pressed([h, ...two, ...foes], PLUS_INSANE, AWAY), null);
  check("…one is not", itemOf(pressed([h, two[0], ...foes], PLUS_INSANE, AWAY)), 0);
}
{
  // THE LADDER. A hero that is about to die leaves; it does not stop to conjure scenery.
  const h = belt(hero({ hp: 200, x: 4000, y: 4000 }), "will", "stwp");
  const foes = [enemy({ x: 4200, y: 4000 }), enemy({ x: 4250, y: 4000 }), enemy({ x: 4300, y: 4000 })];
  check("the Town Portal still outranks the wand", itemOf(pressed([h, ...foes], PLUS_INSANE, AWAY)), 1);
}

// --- the vanguard: the press the ARMY MANAGER makes, before a camp --------------------------
/** A `PlusItems` over these units, plus the orders it produced — `makeIllusions` is called by
 *  plus/index.ts rather than by the belt's own pass, so it needs the object and not just a
 *  press. */
function wand(units, profile = PLUS_INSANE) {
  const orders = [];
  const world = {
    units: new Map(units.map((u) => [u.id, u])),
    items: new Map(),
    itemReadyError: () => null, itemUseError: () => null,
    holdsChannel: () => false,
    shopReaches: () => false, shopStock: () => -1, missingForShop: () => [], isShopUnit: () => false,
    canUseShop: () => false,
    canPawnAt: () => false,
  };
  const items = new PlusItems({
    world, player: 0, def: (id) => ABILS[id], hostile: (u) => u.owner !== 0,
    order: (cmd) => { orders.push(cmd); return true; }, item: (id) => ITEMS[id],
    wares: () => [], gold: () => 0,
  }, profile, "human");
  return { items, orders };
}
{
  // A vanguard has to set off TOGETHER — doubles dribbled out a press per pass arrive a second
  // apart and are killed in ones — and the data allows it: `Cool1` is 0, so the second charge is
  // legal the instant the first is spent. The copies do not exist yet when the next press is
  // decided (spawning is asynchronous), so the loop counts its own presses.
  const h = belt(hero(), "will");
  const { items, orders } = wand([h]);
  check("the manager's press throws the whole vanguard at once", items.makeIllusions(h), 2);
  check("…as two useitem commands", orders.filter((c) => c.c === "useitem").length, 2);
}
{
  // …and it obeys the same cap the ladder does: one double already out, one more thrown.
  const h = belt(hero(), "will");
  const { items } = wand([h, unit({ x: 40, isIllusion: true })]);
  check("…counting what is already standing", items.makeIllusions(h), 1);
}
{
  const h = belt(hero(), "phea"); // no wand
  check("a hero with no wand throws nothing", wand([h]).items.makeIllusions(h), 0);
}
{
  const h = belt(hero({ stunned: true }), "will");
  check("…and neither does a stunned one", wand([h]).items.makeIllusions(h), 0);
}

// ==========================================================================================
console.log("\n-- what is on the ground ----------------------------------------------------");
// ==========================================================================================
// `loot` sends the nearest hero with room at a drop. The rules are all about WHEN it is worth
// leaving whatever the hero was doing, because `getitem` replaces that order outright.
{
  const h = hero();
  check("a quiet drop is collected", looted([h], { ground: [drop({ x: 600 })] })?.itemId != null, true);
}
{
  // Never into a live camp for a Ring of Protection — `LOOT_DANGER`, measured around the ITEM.
  const h = hero();
  check("…but not one with something hostile standing over it",
    looted([h, enemy({ x: 900 })], { ground: [drop({ x: 900 })] }), null);
}
{
  // THE REPORTED CASE: "heroes should prioritize fighting instead of picking up orphaned items
  // from the ground". The drop is quiet and two screens away; the HERO is in the fight that
  // decides the match, and it is the unit the whole squad musters on.
  const h = hero();
  check("…and a hero that is FIGHTING is not sent shopping on the floor",
    looted([h, enemy({ x: 300 })], { ground: [drop({ x: 2000 })] }), null);
}
{
  // …which is a reading of the HERO, not of the map: the same drop, the same fight, one hero
  // standing out of it.
  const a = hero({ x: 2400 });
  const b = hero();
  check("…while a hero out of it still goes",
    looted([a, b, enemy({ x: 300 })], { ground: [drop({ x: 2000 })] })?.unitId, a.id);
}
{
  const h = hero();
  check("…and nothing is walked to that cannot be reached",
    looted([h], { ground: [drop({ x: 600 })], noPath: true }), null);
}
{
  // THE ONE EXCEPTION (`LOOT_GRAB`): a drop at the hero's FEET is taken mid-fight, camp alive
  // or not — the developer's own "within 200 units of one of its heroes" (once 50). Reported: a creep dies
  // in the camp beside the hero that killed it, and the hero fought round its item until the
  // whole camp was down.
  // …after a PAUSE — the developer's "randomized delay between 0.5 and 2 seconds", off the two
  // ids (`lootGrabDelay`) so every client reproduces it. Nobody has the item in hand the frame
  // it lands.
  const delays = [];
  for (let i = 1; i <= 300; i++) delays.push(lootGrabDelay(1000 + i, 7), lootGrabDelay(55, i));
  check("every pause is inside 0.5–2 s", delays.every((d) => d >= 0.5 && d <= 2), true);
  check("…spread across it, not all one number", Math.min(...delays) < 0.6 && Math.max(...delays) > 1.9, true);
  check("…and the same drop and hero always get the same pause", lootGrabDelay(12, 3) === lootGrabDelay(12, 3), true);
  const h = hero();
  const it = drop({ x: 40 });
  check("a drop at a FIGHTING hero's feet is not grabbed the instant it lands",
    looted([h, enemy({ x: 200 })], { ground: [it] }), null);
  const hA = hero();
  const itA = drop({ x: 40 });
  check("…nor before its pause is up",
    looted([hA, enemy({ x: 200 })], { ground: [itA], wait: lootGrabDelay(itA.id, hA.id) - 0.05 }), null);
  const hB = hero();
  const itB = drop({ x: 40 });
  check("…and is picked up once it is",
    looted([hB, enemy({ x: 200 })], { ground: [itB], wait: lootGrabDelay(itB.id, hB.id) })?.itemId, itB.id);
  const hC = hero();
  const itC = drop({ x: 40 });
  check("…unless the fight carried the hero away from it meanwhile",
    looted([hC, enemy({ x: 200 })], { ground: [itC], wait: 2, between: () => { hC.x = 400; } }), null);
  const h2 = hero();
  check("…but one a few steps off still waits for the camp",
    looted([h2, enemy({ x: 200 })], { ground: [drop({ x: 320 })], wait: 2 }), null);
  // …and the belt rule is the walk's: a full belt cannot take an ordinary item, however close.
  const full = belt(hero(), "phea", "phea", "phea", "phea", "phea", "phea");
  check("…a full belt is not sent at one", looted([full, enemy({ x: 200 })], { ground: [drop({ x: 30 })], wait: 2 }), null);
  // …while a POWERUP needs no slot at all.
  const tome = drop({ x: 30, itemId: "tdex" });
  check("…a tome at its feet is taken whatever the belt holds",
    looted([belt(hero(), "phea", "phea", "phea", "phea", "phea", "phea"), enemy({ x: 200 })], { ground: [tome], wait: 2 })?.itemId, tome.id);
  // …and a hero holding a channel is left alone: the order would break it.
  const chan = hero();
  check("…a channelling hero is not interrupted for it",
    looted([chan, enemy({ x: 200 })], { ground: [drop({ x: 30 })], channelling: [chan.id], wait: 2 }), null);
}

// ==========================================================================================
console.log("\n-- shopping ------------------------------------------------------------------");
// ==========================================================================================

const MERCHANT = unit({ owner: 12, typeId: "ngme", building: { constructionLeft: 0, stock: null } });

/** Drive one pass against a shop and report what it did about buying. */
function shopped(units, profile, opts = {}) {
  const orders = [];
  const shelf = opts.shelf ?? ["stwp", "phea", "shea", "pnvl", "spro", "bspd"]; // [ngme] Sellitems
  const world = {
    units: new Map(units.map((u) => [u.id, u])),
    items: new Map((opts.ground ?? []).map((it) => [it.id, it])), // ground drops — see `pressed`
    itemReadyError: () => null,
    itemUseError: () => null,
    holdsChannel: () => false,
    shopReaches: () => opts.inRange ?? true,
    shopBuyer: () => null,
    // -1 is "not stock-limited"; 0 is "sold out" — the sim's own distinction.
    shopStock: (_id, ware) => (opts.soldOut?.includes(ware) ? 0 : -1),
    missingForShop: (_id, ware) => (opts.needsTech?.includes(ware) ? ["TWN2"] : []),
    // Every building in the fixture is a shop; which one gets the sale is the ordering rule.
    isShopUnit: () => true,
    // …and every one of them serves us: whose shop it is has its own fixture (sim-shop-test).
    canUseShop: () => true,
    canPawnAt: () => false, // the pawning trip has its own fixture below
  };
  const items = new PlusItems({
    world, player: 0,
    def: (id) => ABILS[id],
    hostile: (u) => u.owner !== 0 && u.owner !== 12, // a Goblin Merchant is Neutral Passive
    order: (cmd) => { orders.push(cmd); return true; },
    item: (id) => ITEMS[id],
    wares: () => shelf,
    gold: () => opts.gold ?? 5000,
    // WHOSE list this is: `RACE_FIRST` gives the orc two Healing Salves before anything else,
    // and every other race shops off `LIST` alone.
  }, profile, opts.race ?? "human");
  const ctx = { home: { x: 0, y: 0 }, losing: false, mayShop: opts.mayShop ?? true, mayDetour: opts.mayDetour ?? false, portalWorthIt: true,
    defending: opts.defending ?? false, tier: opts.tier ?? 1, carry: opts.carry, healScrolls: opts.healScrolls, vsUndead: opts.vsUndead };
  items.pass(opts.now ?? 500, ctx);
  // A SECOND pass on the SAME belt, for the rules that are about what this player has already
  // had rather than about what it is holding — `PlusItems.hadPortal` is the only one today.
  // `then` is handed the fixture's units between the two so a case can spend an item, and only
  // the second pass's orders are reported.
  if (opts.then) {
    opts.then(units);
    orders.length = 0;
    items.pass((opts.now ?? 500) + 100, ctx);
  }
  return {
    buy: orders.find((c) => c.c === "buyitem") ?? null,
    move: orders.find((c) => c.c === "order") ?? null,
    pick: orders.find((c) => c.c === "shopbuyer") ?? null,
    errand: items.errand,
  };
}

/** Take an item out of a belt — the fixture's "it was drunk / it was read". */
const spend = (h, id) => { const i = h.inventory.findIndex((s) => s?.itemId === id); if (i >= 0) h.inventory[i] = null; };

{
  const h = hero();
  const r = shopped([h, MERCHANT], PLUS_INSANE);
  // Insane keeps a Town Portal, so it is first on its list — before the potions, because the
  // potions are no use if the army the scroll would have saved is dead.
  check("Insane buys the Town Portal first", r.buy && r.buy.itemId, "stwp");
}
{
  const h = hero();
  // Normal keeps one too, so the scroll leads for it as well.
  check("Normal buys the Town Portal first", shopped([h, MERCHANT], PLUS_NORMAL).buy?.itemId, "stwp");
}
{
  const h = hero();
  check("Easy buys nothing at all", shopped([h, MERCHANT], PLUS_EASY).buy, null);
}
{
  // It does not buy what it already carries enough of. `stwp` wants 1.
  const h = belt(hero(), "stwp");
  // (What comes next is the first FIGHT item — the Scroll of Healing — see items.ts `FIGHT`.)
  check("…and never a second Town Portal", shopped([h, MERCHANT], PLUS_INSANE).buy?.itemId, "shea");
}
{
  // Counted across ALL heroes — two heroes with a scroll each is one wasted slot.
  const a = belt(hero(), "stwp");
  const b = hero();
  check("a second hero does not buy the scroll the first is carrying",
    shopped([a, b, MERCHANT], PLUS_INSANE).buy?.itemId, "shea");
}
{
  const h = hero();
  check("a sold-out shelf is skipped", shopped([h, MERCHANT], PLUS_INSANE, { soldOut: ["stwp"] }).buy?.itemId, "shea");
}
{
  // A RACE shop's tech gate: an Arcane Vault's Town Portal wants a Keep. A neutral shelf has none.
  const h = hero();
  check("a race shop's unmet requirement is skipped",
    shopped([h, MERCHANT], PLUS_INSANE, { needsTech: ["stwp"] }).buy?.itemId, "shea");
}
{
  // The purse is gold ABOVE the reserve the build order keeps — see PlusProfile.itemReserve.
  const h = hero();
  // (The Potion of Healing is bought out of the purse now — see below — so it is off the shelf
  // here, to leave an ordinary row as the next thing on the list.)
  check("it will not dip into the build order's gold",
    shopped([h, MERCHANT], PLUS_INSANE, { gold: PLUS_INSANE.itemReserve + 10, soldOut: ["phea", "shea", "pnvl"] }).buy, null);
}
{
  // THE HEALING POTION IS BOUGHT OUT OF THE PURSE, like the race's opening buys. Measured on Echo
  // Isles: a Normal orc's gold was almost never 300 + 150 when the shopping pass looked, and it
  // played twelve minutes without ever carrying one.
  const h = belt(hero(), "stwp");
  check("a Potion of Healing does not wait for the reserve",
    shopped([h, MERCHANT], PLUS_NORMAL, { gold: 160, soldOut: ["shea", "pnvl"] }).buy?.itemId, "phea");
  // …and the habit ceiling does not stop it either: Normal's four slots, full of creep drops.
  const full = belt(hero(), "stwp", "prvt", "rde1", "cnob");
  check("…nor for a belt already at the habit's ceiling",
    shopped([full, MERCHANT], PLUS_NORMAL, { gold: 160, soldOut: ["shea", "pnvl"] }).buy?.itemId, "phea");
  // …and an ordinary row ABOVE it that the ceiling refuses does not end the pass. An orc's
  // opening salve leads its list; at the ceiling the salve is refused, and the potion two rows
  // down was never reached (measured: 1258 gold banked at 15:00, no potion bought).
  const LOUNGE = ["shas", "hslv", "plcl", "phea", "pman", "stwp", "tgrh", "oli2"]; // [ovln]
  check("a refused salve above it does not hide the potion",
    shopped([belt(hero(), "stwp", "prvt", "rde1", "cnob"), MERCHANT], PLUS_NORMAL, { race: "orc", shelf: LOUNGE, gold: 600 }).buy?.itemId, "phea");
  check("…but two is still the habit",
    shopped([belt(hero(), "stwp", "phea", "phea"), MERCHANT], PLUS_NORMAL, { gold: 160, soldOut: ["shea", "pnvl"] }).buy, null);
}
{
  // THE FIGHT ITEMS (items.ts `FIGHT`). Reported: a Normal computer never bought a Scroll of
  // Healing or a Potion of Lesser Invulnerability, and an observed 17-minute match agreed. They
  // sat under the habit ceiling and were paid for out of the surplus; now they are neither.
  const full = belt(hero(), "stwp", "prvt", "rde1", "cnob"); // Normal's four slots, creep drops
  check("a Normal belt at its habit ceiling still takes a Scroll of Healing",
    shopped([full, MERCHANT], PLUS_NORMAL, { gold: 260 }).buy?.itemId, "shea");
  check("…out of the purse, not the surplus above the reserve (260 < 300 + 250)",
    shopped([belt(hero(), "stwp"), MERCHANT], PLUS_NORMAL, { gold: 260 }).buy?.itemId, "shea");
  check("…and then a Potion of Lesser Invulnerability",
    shopped([belt(hero(), "stwp", "prvt", "rde1", "cnob", "shea"), MERCHANT], PLUS_NORMAL, { gold: 160 }).buy?.itemId, "pnvl");
  check("…ahead of the race's mana", shopped([belt(hero(), "stwp", "shea"), MERCHANT], PLUS_NORMAL, { race: "orc", gold: 5000, soldOut: ["hslv"] }).buy?.itemId, "pnvl");
  check("…and not while the shelf has none (before 7:20, or sold out)",
    shopped([belt(hero(), "stwp"), MERCHANT], PLUS_NORMAL, { gold: 260, soldOut: ["shea", "pnvl"] }).buy?.itemId, "phea");
  check("Easy still buys nothing", shopped([hero(), MERCHANT], PLUS_EASY).buy, null);
}
{
  const h = hero();
  const r = shopped([h, MERCHANT], PLUS_INSANE, { inRange: false });
  check("out of range it walks to the shop instead", !!r.move && !r.buy, true);
}
{
  // …but never out of a fight: the errand only ever starts from the muster point.
  const h = hero();
  const r = shopped([h, MERCHANT], PLUS_INSANE, { inRange: false, mayShop: false });
  check("…and not while there is a wave in the field", !r.move && !r.buy, true);
}
// A POTION OF HEALING FOR THE DEFENCE (`PlusItems.defenceChance`). The developer: "when a
// Computer+ AI's base is under attack, and that player has a shop built AND is at least tier 2,
// he should buy a potion of healing to hold in case his hero's health drops low".
{
  const VAULT = () => unit({ owner: 0, typeId: "hvlt", x: 600, y: 0, building: { constructionLeft: 0, stock: null } });
  const VAULT_WARES = ["sreg", "mcri", "plcl", "phea", "pman", "stwp", "tsct", "ofir", "ssan"]; // [hvlt]
  const def = { defending: true, tier: 2, mayShop: false, shelf: VAULT_WARES, gold: 300 };
  check("under attack at tier 2 with our own shop: a Potion of Healing, ahead of the scroll",
    shopped([hero(), VAULT()], PLUS_NORMAL, def).buy?.itemId, "phea");
  check("…not at tier 1", shopped([hero(), VAULT()], PLUS_NORMAL, { ...def, tier: 1 }).buy?.itemId === "phea", false);
  check("…not with no shop of our own (only a Merchant)",
    shopped([hero(), MERCHANT], PLUS_NORMAL, { ...def, shelf: undefined }).buy?.itemId === "phea", false);
  const building = unit({ owner: 0, typeId: "hvlt", x: 600, y: 0, building: { constructionLeft: 20, stock: null } });
  check("…nor with it still going up", shopped([hero(), building], PLUS_NORMAL, def).buy?.itemId === "phea", false);
  check("…not when nothing is attacking the base",
    shopped([hero(), VAULT()], PLUS_NORMAL, { ...def, defending: false }).buy?.itemId === "phea", false);
  check("…and ONE is enough", shopped([belt(hero(), "phea"), VAULT()], PLUS_NORMAL, def).buy?.itemId === "phea", false);
  check("…nor on Easy, which shops for nothing", shopped([hero(), VAULT()], PLUS_EASY, def).buy, null);
  // Out of the shop's reach: the hero runs over for it, in combat or not — it is our own shop, in
  // the town it is defending — and the army leaves the errand alone (`items.errand`).
  const fighting = hero({ inCombat: true });
  const r = shopped([fighting, VAULT()], PLUS_NORMAL, { ...def, inRange: false });
  check("…out of reach, a hero in the fight walks to the shop for it",
    !!r.move && r.move.order.x === 600 && r.errand === fighting.id, true);
  const far = unit({ owner: 0, typeId: "hvlt", x: 3000, y: 0, building: { constructionLeft: 0, stock: null } });
  check("…but not from across the map", shopped([hero(), far], PLUS_NORMAL, { ...def, inRange: false }).move, null);
  // The shelf's own clock still rules: `[phea] stockStart` is 440, so before 7:20 there is none.
  check("…and not while the shelf has none",
    shopped([hero(), VAULT()], PLUS_NORMAL, { ...def, soldOut: ["phea"] }).buy?.itemId === "phea", false);
}
// A MISSING TOWN PORTAL IS BOUGHT WHEREVER THE CHANCE COMES (`PlusItems.portalChance`).
// Reported: the AI "seems to not want to re-buy Scroll of Town Portal if it doesn't have one".
{
  // A hero standing at a Goblin Merchant far from home, with a wave out: it buys the scroll there.
  const far = { ...MERCHANT, id: nextId++, x: 9000, y: 9000 };
  const h = hero({ x: 9000, y: 9100 });
  const r = shopped([h, far], PLUS_NORMAL, { mayShop: false, race: "nightelf" }); // no opening buys ahead of the first scroll
  check("a hero already AT a far-off shop buys the missing scroll, wave out or not", r.buy?.itemId, "stwp");
  check("…delivered to that hero (the Select Hero pick)", r.pick?.unitId, h.id);
}
{
  // Mustering in the field with a shop a screen away: the hero steps off for it.
  const near = { ...MERCHANT, id: nextId++, x: 1500, y: 0 };
  const h = hero({ x: 0, y: 0 });
  const r = shopped([h, near], PLUS_INSANE, { inRange: false, mayShop: false, mayDetour: true, race: "nightelf" });
  check("mustering in the field, it detours to a shop within reach for a missing scroll",
    !!r.move && r.move.order.x === 1500 && r.errand === h.id, true);
  const away = { ...MERCHANT, id: nextId++, x: 6000, y: 0 };
  const r2 = shopped([hero({ x: 0, y: 0 }), away], PLUS_INSANE, { inRange: false, mayShop: false, mayDetour: true, race: "nightelf" });
  check("…but not across the map", !r2.move && !r2.buy, true);
}
// THE FIGHT ITEMS ARE FETCHED LIKE A MISSING SCROLL (`fightChance`) AND SAVED FOR LIKE ONE
// (`fightSaving`). On Echo Isles the Goblin Merchant is ~8000 from either start — past
// SHOP_REACH, so the trip from home never went there — and the Normal bank sat under 300.
{
  const far = { ...MERCHANT, id: nextId++, x: 9000, y: 0 };
  const h = belt(hero({ x: 8950, y: 0 }), "stwp");
  const r = shopped([h, far], PLUS_NORMAL, { mayShop: false, gold: 260 });
  check("a hero standing at a far Merchant buys the missing Scroll of Healing, wave out or not", r.buy?.itemId, "shea");
  const r2 = shopped([belt(hero({ x: 8950, y: 0 }), "stwp", "shea"), far], PLUS_NORMAL, { mayShop: false, gold: 160 });
  check("…then the Potion of Lesser Invulnerability", r2.buy?.itemId, "pnvl");
  const near = { ...MERCHANT, id: nextId++, x: 1500, y: 0 };
  const r3 = shopped([belt(hero(), "stwp"), near], PLUS_NORMAL, { inRange: false, mayShop: false, mayDetour: true, gold: 260 });
  check("…and a mustering hero detours for one a screen away", !!r3.move && r3.move.order.x === 1500, true);
  const r4 = shopped([hero({ x: 8950, y: 0 }), far], PLUS_NORMAL, { mayShop: false, gold: 5000, race: "nightelf" });
  check("…but never ahead of a missing Town Portal", r4.buy?.itemId, "stwp");
  const fs = (units, gold = 100) => {
    const world = {
      units: new Map(units.map((u) => [u.id, u])), items: new Map(),
      itemReadyError: () => null, itemUseError: () => null, holdsChannel: () => false,
      shopReaches: () => false, shopBuyer: () => null, shopStock: () => -1, missingForShop: () => [],
      isShopUnit: () => true, canUseShop: () => true, canPawnAt: () => false,
    };
    const items = new PlusItems({
      world, player: 0, def: (id) => ABILS[id], hostile: (u) => u.owner !== 0 && u.owner !== 12,
      order: () => true, item: (id) => ITEMS[id], wares: () => ["stwp", "phea", "shea", "pnvl"], gold: () => gold,
    }, PLUS_NORMAL, "human");
    return items.fightSaving({ home: { x: 0, y: 0 }, losing: false, mayShop: true, portalWorthIt: true });
  };
  const shop = { ...MERCHANT, id: nextId++, x: 1000, y: 0 };
  check("the ladder holds a missing Scroll of Healing's price", fs([belt(hero(), "stwp"), shop]), 250);
  check("…then the Potion's", fs([belt(hero(), "stwp", "shea"), shop]), 150);
  check("…nothing once both are carried", fs([belt(hero(), "stwp", "shea", "pnvl"), shop]), 0);
  check("…nor while the Town Portal is the thing missing (portalSaving holds that)", fs([hero(), shop]), 0);
  check("…nor for a Merchant nobody will get to", fs([belt(hero(), "stwp"), { ...MERCHANT, id: nextId++, x: 9000, y: 0 }]), 0);
}
// THE RACE'S MANA IS FETCHED LIKE A MISSING SCROLL TOO (`manaChance`), and a ROAMING army comes
// home for it (`manaSaving`, read by plus/index.ts `roaming`). Reported: the computers "don't
// seem to buy and use clarity potions", the orc above all — an Insane army roams from the creep
// clock on, and the ordinary trip only starts from a muster at home (`mayShop`).
{
  // [ovln], less the Orb of Lightning: the Far Seer's own orb comes first (`heroChance`).
  const LOUNGE = ["shas", "hslv", "plcl", "phea", "pman", "stwp", "tgrh"];
  const lounge = { ...MERCHANT, id: nextId++, x: 600, y: 0 };
  const seer = (o = {}) => hero({ typeId: "Ofar", ...o });
  const r = shopped([belt(seer({ x: 600, y: 0 }), "stwp", "hslv", "hslv"), lounge], PLUS_INSANE,
    { race: "orc", shelf: LOUNGE, mayShop: false, soldOut: ["phea"] });
  check("a roaming Insane Far Seer standing at its Lounge buys a Lesser Clarity Potion", r.buy?.itemId, "plcl");
  const r2 = shopped([belt(seer(), "stwp", "hslv", "hslv"), { ...lounge, id: nextId++, x: 1500 }], PLUS_INSANE,
    { race: "orc", shelf: LOUNGE, inRange: false, mayShop: false, mayDetour: true, soldOut: ["phea"] });
  check("…and a mustering one detours to it a screen away", !!r2.move && r2.move.order.x === 1500, true);
  const r3 = shopped([seer({ x: 600, y: 0 }), lounge], PLUS_INSANE, { race: "orc", shelf: LOUNGE, mayShop: false, soldOut: ["hslv"] });
  check("…but never ahead of a missing Town Portal", r3.buy?.itemId, "stwp");
  const r4 = shopped([belt(seer(), "stwp", "hslv", "hslv"), { ...lounge, id: nextId++, x: 1500 }], PLUS_NORMAL,
    { race: "orc", shelf: LOUNGE, inRange: false, mayShop: false, mayDetour: true, soldOut: ["phea"] });
  check("…and Normal, which musters at home, is not walked to one", !r4.move && !r4.buy, true);

  const saving = (units, profile = PLUS_INSANE) => {
    const world = {
      units: new Map(units.map((u) => [u.id, u])), items: new Map(),
      itemReadyError: () => null, itemUseError: () => null, holdsChannel: () => false,
      shopReaches: () => false, shopBuyer: () => null, shopStock: () => -1, missingForShop: () => [],
      isShopUnit: () => true, canUseShop: () => true, canPawnAt: () => false,
    };
    const items = new PlusItems({
      world, player: 0, def: (id) => ABILS[id], hostile: (u) => u.owner !== 0 && u.owner !== 12,
      order: () => true, item: (id) => ITEMS[id], wares: () => LOUNGE, gold: () => 1000,
    }, profile, "orc");
    return items.manaSaving({ home: { x: 0, y: 0 }, losing: false, mayShop: false, portalWorthIt: true });
  };
  check("a belt with no mana in it calls the roam home for a Lesser Clarity Potion",
    saving([belt(seer(), "stwp"), lounge]), 70);
  check("…one is still short of two", saving([belt(seer(), "stwp", "plcl"), lounge]), 70);
  check("…two is enough", saving([belt(seer(), "stwp", "plcl", "plcl"), lounge]), 0);
  check("…not while the scroll is missing (that is portalSaving's)", saving([seer(), lounge]), 0);
  check("…nor for a shop nobody will walk to", saving([belt(seer(), "stwp"), { ...lounge, id: nextId++, x: 20000 }]), 0);
  check("…nor on Normal", saving([belt(seer(), "stwp"), lounge], PLUS_NORMAL), 0);
}
// Once it has carried one, a missing scroll it cannot yet afford is SAVED for rather than
// spent past on a cheaper row.
{
  const h = belt(hero(), "stwp");
  let g = 5000;
  const orders = [];
  const shelf = ["stwp", "phea", "shea", "pnvl", "spro", "bspd"];
  const world = {
    units: new Map([[h.id, h], [MERCHANT.id, MERCHANT]]), items: new Map(),
    itemReadyError: () => null, itemUseError: () => null, holdsChannel: () => false,
    shopReaches: () => true, shopBuyer: () => null, shopStock: () => -1, missingForShop: () => [],
    isShopUnit: () => true, canUseShop: () => true, canPawnAt: () => false,
  };
  const items = new PlusItems({
    world, player: 0, def: (id) => ABILS[id], hostile: (u) => u.owner !== 0 && u.owner !== 12,
    order: (cmd) => { orders.push(cmd); return true; }, item: (id) => ITEMS[id], wares: () => shelf, gold: () => g,
  }, PLUS_INSANE, "human");
  const ctx = { home: { x: 0, y: 0 }, losing: false, mayShop: true, portalWorthIt: true };
  items.pass(500, ctx); // it carries one: the latch is set
  spend(h, "stwp"); // …and reads it
  g = 300; // …with less in hand than a new one costs
  orders.length = 0;
  items.pass(600, ctx);
  check("a missing scroll it cannot yet afford is saved for, not spent past on a potion", orders.find((c) => c.c === "buyitem") ?? null, null);
  g = 400;
  orders.length = 0;
  items.pass(700, ctx);
  check("…and bought once the purse reaches it", orders.find((c) => c.c === "buyitem")?.itemId, "stwp");
}
// …AND THE BUILD LADDER SAVES FOR IT TOO (`PlusItems.portalSaving`, spent by plus/plan.ts
// `portalSaving` as a `reserveGold` row). Reported: the shop half saved and the ladder spent
// the bank down every pass, so "the purse reaches it" was a moment that almost never came.
{
  const saving = (units, profile = PLUS_INSANE, opts = {}) => {
    const world = {
      units: new Map(units.map((u) => [u.id, u])), items: new Map(),
      itemReadyError: () => null, itemUseError: () => null, holdsChannel: () => false,
      shopReaches: () => false, shopBuyer: () => null,
      shopStock: (_id, ware) => (opts.soldOut?.includes(ware) ? 0 : -1),
      missingForShop: (_id, ware) => (opts.needsTech?.includes(ware) ? ["TWN2"] : []),
      isShopUnit: () => true, canUseShop: () => true, canPawnAt: () => false,
    };
    const items = new PlusItems({
      world, player: 0, def: (id) => ABILS[id], hostile: (u) => u.owner !== 0 && u.owner !== 12,
      order: () => true, item: (id) => ITEMS[id], wares: () => ["stwp", "phea"], gold: () => opts.gold ?? 100,
    }, profile, opts.race ?? "nightelf");
    return items.portalSaving({ home: { x: 0, y: 0 }, losing: false, mayShop: true, portalWorthIt: true });
  };
  const shop = { ...MERCHANT, id: nextId++, x: 1000, y: 0 };
  check("no scroll, a hero to carry one and a shop that sells one: the ladder holds its price",
    saving([hero(), shop]), 350);
  check("…and goes on holding it once the bank covers it, until it is BOUGHT",
    saving([hero(), shop], PLUS_INSANE, { gold: 900 }), 350);
  check("…nothing once a hero carries one", saving([belt(hero(), "stwp"), shop]), 0);
  check("…nothing with no hero to carry it", saving([shop]), 0);
  check("…nor with every belt full",
    saving([belt(hero(), "phea", "phea", "phea", "phea", "phea", "phea"), shop]), 0);
  check("…nor with no shop that will sell one (sold out)", saving([hero(), shop], PLUS_INSANE, { soldOut: ["stwp"] }), 0);
  check("…nor one whose tech is not met (an Arcane Vault before the Keep)",
    saving([hero(), shop], PLUS_INSANE, { needsTech: ["stwp"] }), 0);
  const far = { ...MERCHANT, id: nextId++, x: 20000, y: 0 };
  check("…nor one nobody will ever walk to", saving([hero(), far]), 0);
  check("…but a far shop a HERO is standing near counts",
    saving([hero({ x: 19000, y: 0 }), far]), 350);
  check("…and Easy, which does not plan around a scroll, saves nothing", saving([hero(), shop], PLUS_EASY), 0);
}
{
  // A full belt has nothing to put anything in.
  const h = belt(hero(), "stwp", "phea", "phea", "shea", "pnvl", "spro");
  check("a full belt stops shopping", shopped([h, MERCHANT], PLUS_INSANE).buy, null);
}
{
  // …and so does the difficulty's own ceiling, well before the belt is full — while the gold
  // is ordinary. `shopping` is a HABIT ("how much of a belt will this player bother to fill"),
  // so it is measured against everything the hero is holding, drops included.
  // …and the belt holds a scroll already, so what is being measured is the ceiling rather than
  // the Town Portal's exemption from it (see `shopper`'s `essential`, pinned further down).
  const h = belt(hero(), "stwp", "phea", "phea", "shea", "pnvl");
  const purse = PLUS_NORMAL.itemReserve + 200; // spare, but not SURPLUS spare
  check("Normal stops at its own four slots", shopped([h, MERCHANT], PLUS_NORMAL, { gold: purse }).buy, null);
}
{
  // …but not when the build order has visibly failed to spend the gold. A player sitting on a
  // banked purse fills the belt whatever is already in it — see items.ts `RICH` / `SURPLUS`.
  const h = belt(hero(), "phea", "phea", "shea");
  check("…but a rich Normal fills the belt anyway", !!shopped([h, MERCHANT], PLUS_NORMAL, { gold: 5000 }).buy, true);
}
{
  // The Goblin Merchant's own shelf, and the one PERMANENT thing on the list. With the
  // consumables above it satisfied, Boots of Speed is what the ladder reaches next.
  const h = belt(hero(), "stwp", "phea", "phea", "shea", "pnvl");
  check("boots of speed are bought off the Merchant", shopped([h, MERCHANT], PLUS_INSANE).buy?.itemId, "bspd");
}
{
  // THE UNDEAD'S MANA. The Tomb of Relics' shelf, with the core list already satisfied off it —
  // so what is left to buy is only what the SURPLUS rows want. `RACE_SURPLUS` leads them, so a
  // banked undead computer keeps buying Potions of Mana. Reported: "undead is a very
  // mana-hungry race".
  //
  // …but ONE PER HERO (items.ts `ONE_PER_HERO`). Reported: heroes were carrying two and three
  // Potions of Healing and of Mana — *"they should carry a maximum of 1 potion of healing and
  // potion of mana"*. So the surplus goes to the hero that has none, and a lone hero that has
  // one is done.
  const shelf = ["stwp", "phea", "pman"]; // [utom] Makeitems, less what this fixture has no row for
  const h = belt(hero(), "stwp", "phea", "pman");
  check("a rich undead does not buy a hero a second Potion of Mana",
    shopped([h, MERCHANT], PLUS_INSANE, { race: "undead", shelf, gold: 5000 }).buy?.itemId, undefined);
  const second = belt(hero({ level: 1 }), "phea");
  const rich = shopped([h, second, MERCHANT], PLUS_INSANE, { race: "undead", shelf, gold: 5000 });
  check("…it buys one for the hero that has none", rich.buy?.itemId, "pman");
  const walk = shopped([h, second, MERCHANT], PLUS_INSANE, { race: "undead", shelf, gold: 5000, inRange: false });
  check("…and it is that hero who walks to the shop", walk.move?.unitId, second.id);
  // The same rule for healing, on any race: a rich hero holding one Potion of Healing is not
  // sent for a second.
  const healed = belt(hero(), "stwp", "phea", "shea", "pnvl", "spro");
  check("a rich hero holding a Potion of Healing is not sold a second",
    shopped([healed, MERCHANT], PLUS_INSANE, { shelf: ["stwp", "phea", "shea", "pnvl", "spro"], gold: 5000 }).buy?.itemId === "phea", false);
  // …and only when it IS rich: an ordinary purse stops at the core list, which wanted one.
  const lean = PLUS_INSANE.itemReserve + 300;
  check("…and stops at one on an ordinary purse",
    shopped([h, MERCHANT], PLUS_INSANE, { race: "undead", shelf, gold: lean }).buy, null);
}
{
  check("no hero, no shopping", shopped([unit(), MERCHANT], PLUS_INSANE).buy, null);
}

// THE ARMY'S HEALING. A creeping computer's problem is hit points, not mana, so the cheap area
// heals sit above the mana potions — 100 gold for three Salve charges is the best hit points
// per gold in the game, and it is what puts a party back together between camps. Reported:
// "it crept its hero nicely up to level 3 … however it didn't buy healing salves".
{
  // Asked of the undead, whose `RACE_FIRST` row (a Rod of Necromancy) is not on this shelf — so
  // what leads is its `RACE_MANA` row, and behind that the general `LIST`.
  const h = belt(hero(), "stwp", "phea", "phea", "shea", "sreg");
  const shelf = ["stwp", "phea", "shea", "sreg", "hslv", "pman", "pclr"];
  check("the undead's own mana row leads the general list",
    shopped([h, MERCHANT], PLUS_INSANE, { race: "undead", shelf }).buy?.itemId, "pman");
  // …and once it is carried, the general list resumes with the cheap AREA heal above the rest
  // of the mana: 100 gold for three Salve charges is the best hit points per gold in the game.
  const withMana = belt(hero(), "stwp", "phea", "phea", "shea", "pman");
  check("with the portal, the potions and the mana bought, the Salve is next",
    shopped([withMana, MERCHANT], PLUS_INSANE, { race: "undead", shelf }).buy?.itemId, "hslv");
}

// THE ORC BUYS ITS SALVES FIRST (`RACE_FIRST`). Reported: an orc Computer+ "must buy two
// healing salves on its hero from its shop as soon as possible". The Voodoo Lounge `[ovln]` is
// the one race shop that stocks `hslv`, and the reason the AI never had one is arithmetic
// rather than preference: the general list opens with a Town Portal and two Potions of Healing,
// and Normal's belt is only three slots deep — so the Salve two rows further down was never
// once reached. It is a `healOther` (Rng1 500, no Area1), which is why it is the ORC's first
// buy and not merely a cheap potion: it is the item that heals the ARMY between creep camps.
{
  const LOUNGE = ["shas", "hslv", "plcl", "phea", "pman", "stwp", "tgrh", "oli2"]; // [ovln] Makeitems
  const h = hero();
  check("an orc's first buy is a Healing Salve, ahead of the Town Portal",
    shopped([h, MERCHANT], PLUS_NORMAL, { race: "orc", shelf: LOUNGE }).buy?.itemId, "hslv");
  // TWO of them — one is spent on the first camp.
  const one = belt(hero(), "hslv");
  check("…and a second one after that",
    shopped([one, MERCHANT], PLUS_NORMAL, { race: "orc", shelf: LOUNGE }).buy?.itemId, "hslv");
  // …and then the habit the general list describes resumes, scroll first.
  const two = belt(hero(), "hslv", "hslv");
  check("…and only then the Town Portal",
    shopped([two, MERCHANT], PLUS_NORMAL, { race: "orc", shelf: LOUNGE }).buy?.itemId, "stwp");
}
{
  // THE HUMAN OPENS WITH ITS SCROLL OF REGENERATION, for the same reason and off the same kind
  // of row: `[hvlt] Makeitems` opens with `sreg`, it is 100 gold, and `[AIsl] Area1` 600 makes
  // it the ARMY's heal rather than the hero's.
  const VAULT = ["sreg", "mcri", "plcl", "phea", "pman", "stwp", "tsct", "ofir", "ssan"]; // [hvlt]
  const h = hero();
  check("a human's first buy is a Scroll of Regeneration, ahead of the Town Portal",
    shopped([h, MERCHANT], PLUS_NORMAL, { race: "human", shelf: VAULT }).buy?.itemId, "sreg");
  const two = belt(hero(), "sreg", "sreg");
  check("…and only then the Town Portal",
    shopped([two, MERCHANT], PLUS_NORMAL, { race: "human", shelf: VAULT }).buy?.itemId, "stwp");
}
{
  // THE OPENING BUY IS NOT DISCRETIONARY SPENDING. Everything on the general list waits for
  // gold above `itemReserve`; the race's own first buys do not, because a Normal computer's
  // gold is almost never 300 above anything (measured: an orc's purse sat between 2 and 162 for
  // a whole match) and a 100-gold salve it can never reach is a Voodoo Lounge built for nothing.
  const LOUNGE = ["shas", "hslv", "plcl", "phea", "pman", "stwp", "tgrh", "oli2"]; // [ovln]
  check("120 gold buys the opening salve, reserve or no reserve",
    shopped([hero(), MERCHANT], PLUS_NORMAL, { race: "orc", shelf: LOUNGE, gold: 120 }).buy?.itemId, "hslv");
  // …and the rest of the list still waits for the surplus, which is what the reserve is for.
  // The scroll is already carried (it is bought out of the purse too, see above) and the habit
  // ceiling is lifted, so the only thing left that can refuse the next row is the reserve.
  const stocked = belt(hero(), "hslv", "hslv", "stwp");
  const roomy = { ...PLUS_NORMAL, shopping: 6 };
  // (The Lesser Clarity Potion is the race's MANA row, bought out of the purse like the salve —
  // `RACE_MANA` — so it is off the shelf here: this case is about the general list.)
  check("…but the general list still waits above the reserve",
    shopped([stocked, MERCHANT], roomy, { race: "orc", shelf: LOUNGE, gold: PLUS_NORMAL.itemReserve + 10, soldOut: ["phea", "plcl"] }).buy, null);
}
{
  // Nobody else gets the habit: a night elf off the same shelf still opens with the scroll.
  const h = hero();
  const shelf = ["stwp", "phea", "hslv", "sreg"];
  check("a night elf's list is unchanged — the Town Portal still leads",
    shopped([h, MERCHANT], PLUS_NORMAL, { race: "nightelf", shelf }).buy?.itemId, "stwp");
}
{
  // THE UNDEAD OPENS WITH A ROD OF NECROMANCY, the third race with a first buy off its own
  // shop's first shelf row (`[utom] Makeitems` = rnec,dust,skul,phea,pman,stwp,ocor,shea).
  // Reported: the Computer+ undead should "buy and also use Rod of Necromancy on corpses to get
  // skeletons that can help it creep and fight better, especially at the start of the game" —
  // and at 150 gold for four charges of two Skeleton Warriors each, it is the same shape of buy
  // the orc's salves and the human's scroll are: cheap, early, and spent on the creeping.
  const TOMB = ["rnec", "dust", "skul", "phea", "pman", "stwp", "ocor", "shea"]; // [utom] Makeitems
  check("an undead's first buy is a Rod of Necromancy, ahead of the Town Portal",
    shopped([hero(), MERCHANT], PLUS_NORMAL, { race: "undead", shelf: TOMB }).buy?.itemId, "rnec");
  // ONE — `[rnec] stockMax` is 1, and four charges is two camps' worth.
  const one = belt(hero(), "rnec");
  check("…one of them, and then the general list resumes",
    shopped([one, MERCHANT], PLUS_NORMAL, { race: "undead", shelf: TOMB }).buy?.itemId, "stwp");
  // …and it is an OPENING row, so it is bought out of the purse rather than out of the surplus
  // above `itemReserve` — the same rule the orc's salve is bought under, for the same reason.
  check("160 gold buys it, reserve or no reserve",
    shopped([hero(), MERCHANT], PLUS_NORMAL, { race: "undead", shelf: TOMB, gold: 160 }).buy?.itemId, "rnec");
  // The Tomb's shelf starts EMPTY (`stockStart` 0 against a `stockRegen` of 60), and the AI
  // simply waits for it exactly as a player does rather than trying and being refused.
  check("…and a sold-out shelf is waited on, not walked to",
    shopped([hero(), MERCHANT], PLUS_NORMAL, { race: "undead", shelf: TOMB, soldOut: ["rnec"] }).buy?.itemId, "stwp");
}

// OUR OWN SHOP FIRST, the Goblin Merchant as the last resort. A race shop is in the base (so
// the errand is seconds, not a trek) and its shelf cannot be emptied by the other player.
{
  const h = hero();
  // An Arcane Vault of ours, further from home than the Merchant, and it still wins.
  const vault = unit({ owner: 0, typeId: "hvlt", x: 900, y: 0, building: { constructionLeft: 0, stock: null } });
  const near = unit({ owner: 12, typeId: "ngme", x: 100, y: 0, building: { constructionLeft: 0, stock: null } });
  const r = shopped([h, vault, near], PLUS_INSANE);
  check("it replaces the Town Portal at its OWN shop", r.buy && r.buy.shopId, vault.id);
}
{
  // …and falls back to the Merchant when we have no shop of our own.
  const h = hero();
  const r = shopped([h, MERCHANT], PLUS_INSANE);
  check("…and at the Goblin Merchant when there is no shop of ours", r.buy && r.buy.shopId, MERCHANT.id);
}
{
  // REPLACEMENT. Both top difficulties keep a scroll, so the moment one is spent the next trip
  // buys another before it buys anything else.
  for (const [name, p] of [["Normal", PLUS_NORMAL], ["Insane", PLUS_INSANE]]) {
    check(`${name} keeps a Town Portal and replaces it first`, p.keepPortal, true);
    const spent = hero(); // the scroll is gone; the belt has room
    check(`…${name} buys the replacement before anything else`,
      shopped([spent, MERCHANT], p).buy?.itemId, "stwp");
  }
}

// A SPENT SCROLL IS REPLACED BEFORE ANYTHING ELSE — including the race's own opening buys.
//
// Reported: "heroes don't seem to ever re-buy a scroll of town portal. this should be their
// number one priority after they use their scroll of town portal!" Two separate things were
// stopping it, and both are here:
//
//   · `RACE_FIRST` leads the list, and its rows RE-SATISFY THEMSELVES — a salve is 100 gold
//     against the scroll's 350, and it is drunk every fight. So behind them the portal row was
//     only ever reached in the gaps. The latch (`hadPortal`) splits the two halves of the
//     match: the OPENING is the race's, a REPLACEMENT is the first thing on the list.
//   · `PlusProfile.shopping` is a HABIT — how much of a belt this player bothers to fill — and
//     it is counted against drops as well as buys. Three slots on Normal is two potions and one
//     thing picked up off a creep, at which point `shopper` returned nobody at all.
{
  const LOUNGE = ["shas", "hslv", "plcl", "phea", "pman", "stwp", "tgrh", "oli2"]; // [ovln]
  // An orc that has HAD a scroll and spent it. Its two salves are still the opening habit and
  // are still wanted (`hslv` want 2, and it is carrying none) — and the scroll goes first.
  const h = belt(hero(), "stwp");
  check("a spent scroll is re-bought ahead of the orc's own opening buys",
    shopped([h, MERCHANT], PLUS_NORMAL, { race: "orc", shelf: LOUNGE, then: (u) => spend(u[0], "stwp") }).buy?.itemId,
    "stwp");
}
{
  // …and the habit ceiling does not stop it. Normal fills three slots; this belt already has
  // three things in it and no scroll, and the purse is deliberately under `SURPLUS` above the
  // reserve so the `rich` exemption is NOT what is being measured (350 ≤ 700 − 300 < 800).
  const h = belt(hero(), "stwp", "phea", "phea", "bspd");
  check("…and a belt already at the habit's ceiling does not stop the replacement",
    shopped([h, MERCHANT], PLUS_NORMAL, { gold: 700, then: (u) => spend(u[0], "stwp") }).buy?.itemId, "stwp");
  // The control, and it is the same purse and the same three slots: a hero that is STILL
  // carrying its scroll. The portal row is satisfied, so the next thing on the list is an
  // ordinary potion — and the habit ceiling stands, which is what it is for. Only the scroll is
  // exempt.
  const kept = belt(hero(), "stwp", "phea", "bspd", "spro");
  check("…while an ordinary row is still held to it",
    shopped([kept, MERCHANT], PLUS_NORMAL, { gold: 700, soldOut: ["phea", "shea", "pnvl"] }).buy, null);
}

// The errand latch — what stops the army manager dragging a shopping hero back to the muster
// point between trips (the trip is only re-issued every SHOP_PERIOD, so it would arrive at
// neither the shop nor the rally).
{
  const h = hero();
  const orders = [];
  const world = {
    units: new Map([[h.id, h], [MERCHANT.id, MERCHANT]]),
    items: new Map(), // no drops on the grass — see `pressed`
    itemReadyError: () => null, itemUseError: () => null,
    holdsChannel: () => false,
    shopReaches: () => false, shopStock: () => -1, missingForShop: () => [], shopBuyer: () => null,
    isShopUnit: (id) => id === MERCHANT.id,
    canUseShop: (id) => id === MERCHANT.id,
    canPawnAt: () => false,
  };
  const mk = () => new PlusItems({
    world, player: 0, def: (id) => ABILS[id], hostile: (u) => u.owner !== 0 && u.owner !== 12,
    order: (cmd) => { orders.push(cmd); return true; }, item: (id) => ITEMS[id],
    wares: () => ["stwp", "phea"], gold: () => 5000,
  }, PLUS_INSANE, "human");

  const walking = mk();
  walking.pass(500, { home: { x: 0, y: 0 }, losing: false, mayShop: true, portalWorthIt: true });
  check("a hero sent to a shop is flagged as on an errand", walking.errand, h.id);

  // …and the flag is dropped the instant the army has somewhere to be, so a wave never leaves
  // a hero permanently exempt from its own rally.
  walking.pass(600, { home: { x: 0, y: 0 }, losing: false, mayShop: false, portalWorthIt: true });
  check("…and released the moment a wave goes out", walking.errand, 0);

  // Arriving releases it too: the purchase is made and the hero belongs to the army again.
  const arriving = mk();
  world.shopReaches = () => true;
  arriving.pass(500, { home: { x: 0, y: 0 }, losing: false, mayShop: true, portalWorthIt: true });
  check("…and on arrival, when it buys", arriving.errand, 0);
}

// ==========================================================================================
console.log("\n-- somewhere to shop ---------------------------------------------------------");
// ==========================================================================================

// The reason the whole item side was theoretical in a real game: the build order never put up a
// shop, so the only shelf was a map's Goblin Merchant — shared, usually across the map, and on
// plenty of maps not there at all. Measured on Echo Isles: a Normal orc at ten minutes with a
// level-3 hero, no Town Portal and no Healing Salve.
const { PLUS_RACES } = require(join(REPO, ".sim-build", "src", "ai", "plus", "races.js"));
// The four race shops, off `Makeitems` in the install's own UnitFunc files.
const SHOPS = { human: "hvlt", orc: "ovln", undead: "utom", nightelf: "eden" };
for (const [race, id] of Object.entries(SHOPS)) {
  const table = PLUS_RACES[race];
  check(`${race} names its shop (${id})`, table && table.shop, id);
}

// ==========================================================================================
console.log("\n-- selling the duplicate -----------------------------------------------------");
// ==========================================================================================

// "Heroes that carry multiple Cloak of Shadows must try to sell them at shops … and keep only 1."
// WHICH duplicates is not a list of items: it is the question *does the game add the second one
// to the first*, which the sim answers in exactly one place (`SimWorld.itemBonuses`' switch,
// mirrored as `STACKS` in plus/items.ts).
const PAWNSHOP = unit({ owner: 12, typeId: "ngme", x: 500, building: { constructionLeft: 0, stock: null } });

/** Drive one pass against a shop that DEALS IN ITEMS, and report the sale it asked for. */
function pawned(units, opts = {}) {
  const orders = [];
  const world = {
    units: new Map([...units, PAWNSHOP].map((u) => [u.id, u])),
    items: new Map(),
    itemReadyError: () => null, itemUseError: () => null,
    holdsChannel: () => false,
    shopReaches: () => true, shopStock: () => 0, missingForShop: () => [], shopBuyer: () => null,
    isShopUnit: (id) => id === PAWNSHOP.id,
    canUseShop: (id) => id === PAWNSHOP.id,
    // The `Apit` question, which is what makes a Marketplace or a Goblin Merchant a place you
    // may sell to and a Tavern not one.
    canPawnAt: () => opts.dealsInItems ?? true,
    // SetItemPawnable's per-item override over the type's column (issue #230) — none here.
    itemPawnable: (itemId) => ITEMS[itemId]?.pawnable ?? false,
  };
  const items = new PlusItems({
    world, player: 0, def: (id) => ABILS[id], hostile: (u) => u.owner !== 0 && u.owner !== 12,
    order: (cmd) => { orders.push(cmd); return true; }, item: (id) => ITEMS[id],
    wares: () => [], gold: () => 0,
  }, PLUS_INSANE, "human");
  items.pass(500, { home: { x: 0, y: 0 }, losing: false, mayShop: opts.mayShop ?? true, portalWorthIt: true });
  return orders.find((c) => c.c === "sellitem") ?? null;
}

{
  const h = belt(hero(), "clsd", "clsd", "phea");
  const sale = pawned([h]);
  check("a second Cloak of Shadows is sold", sale && sale.c, "sellitem");
  check("…the LATER slot, so the granted ability never blinks off", sale && sale.slot, 1);
  check("…at the shop that deals in items", sale && sale.shopId, PAWNSHOP.id);
}
{
  check("one cloak is kept", pawned([belt(hero(), "clsd", "phea")]), null);
}
{
  // Claws of Attack ARE in the switch: two of them are +6 damage, and the second is worth its
  // slot. Being wrong the other way THROWS AN ITEM AWAY, so anything unlisted is never sold.
  check("two Claws of Attack both stay", pawned([belt(hero(), "rat3", "rat3")]), null);
}
{
  // Two Potions of Healing are two heals whatever their ability does — `usable`/`charges` is
  // refused before the duplicate test is even asked.
  check("two potions are two heals", pawned([belt(hero(), "phea", "phea")]), null);
}
{
  check("…and nothing the shops will not take back", pawned([belt(hero(), "qbot", "qbot")]), null);
}
{
  check("a Tavern is not somewhere to sell", pawned([belt(hero(), "clsd", "clsd")], { dealsInItems: false }), null);
}
{
  // It is a WALK, so it waits like the shopping trip does: never while there is a wave out.
  check("…and never while the army is in the field",
    pawned([belt(hero(), "clsd", "clsd")], { mayShop: false }), null);
}

{
  // The two SCOUTING drops: nothing on the ladder presses either, so each is junk even alone.
  const sale = pawned([belt(hero(), "phea", "crys")]);
  check("a Crystal Ball is sold", sale && sale.slot, 1);
  const wards = pawned([belt(hero(), "wswd", "phea")]);
  check("…and so are Sentry Wards", wards && wards.slot, 0);
}

// ==========================================================================================
console.log("\n-- handing a spare potion over ----------------------------------------------");
// ==========================================================================================

// "If a hero has more than one healing/mana potion, it must try and give one to a friendly hero
// that doesn't have one and has an empty inventory slot." The pure half first: who gives to whom.
{
  const { potionHandover, potionKind } = require(join(REPO, ".sim-build", "src", "ai", "plus", "items.js"));
  const b = (heal, mana, free) => ({ heal, mana, free });
  check("two heals and a hero with none: one goes over",
    JSON.stringify(potionHandover([b(2, 0, 3), b(0, 0, 4)])), JSON.stringify({ from: 0, to: 1, kind: "heal" }));
  check("one heal is not a spare", potionHandover([b(1, 0, 3), b(0, 0, 4)]), null);
  check("…nor is it handed to a hero that already has one", potionHandover([b(3, 0, 3), b(1, 0, 4)]), null);
  check("…nor to one with a full belt", potionHandover([b(2, 0, 3), b(0, 0, 0)]), null);
  check("mana is shared the same way",
    JSON.stringify(potionHandover([b(0, 0, 4), b(1, 2, 2)])), JSON.stringify({ from: 1, to: 0, kind: "mana" }));
  const m = (mana, free, caster) => ({ heal: 0, mana, free, caster });
  check("a melee hero's ONE mana potion goes to a caster holding none",
    JSON.stringify(potionHandover([m(1, 3, false), m(0, 2, true)])), JSON.stringify({ from: 0, to: 1, kind: "mana" }));
  check("…never to another melee hero", potionHandover([m(1, 3, false), m(0, 2, false)]), null);
  check("…nor does a caster's one potion move", potionHandover([m(1, 3, true), m(0, 2, true)]), null);
  check("…and a caster's spare never goes to a melee hero", potionHandover([m(2, 3, true), m(0, 2, false)]), null);
  check("a Scroll of Healing is not a potion", potionKind("healArea"), null);
  check("a Healing Salve is", potionKind("healOther"), "heal");
  check("a Clarity Potion is a mana potion", potionKind("manaRegen"), "mana");
}
// …and the pass, end to end: the order is the sim's own `giveitem`, from the LAST potion slot.
{
  const giver = belt(hero({ x: 4000, y: 4000 }), "phea", "phea", "stwp");
  const taker = belt(hero({ x: 4300, y: 4000 }), "stwp");
  pressed([giver, taker], PLUS_INSANE, AWAY);
  const give = lastOrders.find((c) => c.c === "giveitem") ?? null;
  check("a hero with two Potions of Healing hands one over", give && give.unitId, giver.id);
  check("…to the hero with none", give && give.targetId, taker.id);
  check("…the later of the two", give && give.slot, 1);
}
{
  const giver = belt(hero({ x: 4000, y: 4000 }), "phea", "phea");
  const taker = belt(hero({ x: 4300, y: 4000 }), "stwp");
  pressed([giver, taker, enemy({ x: 4100, y: 4000 })], PLUS_INSANE, AWAY);
  check("…but never in the middle of a fight", lastOrders.some((c) => c.c === "giveitem"), false);
}
{
  const giver = belt(hero({ x: 4000, y: 4000 }), "phea", "phea");
  const taker = belt(hero({ x: 9000, y: 4000 }), "stwp");
  pressed([giver, taker], PLUS_INSANE, AWAY);
  check("…nor across the map", lastOrders.some((c) => c.c === "giveitem"), false);
}

// --- a hero that has already GOT AWAY does not read the scroll ------------------------------------
// Reported: a night elf walked home from a lost fight, bought a scroll on the way past its shop and
// read it at once, alone. `losing` is still the retreat's; nothing hostile is near the hero.
{
  const h = belt(hero({ hp: 900, x: 4000, y: 4000 }), "stwp");
  check("out of the fight, a retreating hero keeps its scroll",
    pressed([h, enemy({ x: 7000, y: 7000 })], PLUS_INSANE, { ...AWAY, losing: true }), null);
  const chased = belt(hero({ hp: 900, x: 4000, y: 4000 }), "stwp");
  check("…while one with the enemy still on it reads it",
    itemOf(pressed([chased, enemy({ x: 4200, y: 4000 })], PLUS_INSANE, { ...AWAY, losing: true })), 0);
}

// --- MELEE heroes carry healing, not clarity; a Demon Hunter carries his Orb of Venom ------------
{
  // The Lesser Clarity Potion is in the fixture for these cases alone: the older ones were
  // written against a table without it.
  ITEMS.plcl = { id: "plcl", gold: 70, usable: true, abilities: ["AIpr"] };
  const shelf = ["plcl", "pman", "phea", "stwp", "oven"];
  const dh = belt(hero({ typeId: "Edem", x: 0, y: 0 }), "stwp", "phea", "pnvl", "shea");
  const r = shopped([dh, MERCHANT], PLUS_INSANE, { shelf, race: "nightelf" });
  check("a Demon Hunter is never sent for a Clarity Potion", r.buy && r.buy.itemId === "plcl", false);
  check("…but buys his Orb of Venom", r.buy && r.buy.itemId, "oven");
  const keeper = belt(hero({ typeId: "Ekee", x: 0, y: 0 }), "stwp", "phea", "pnvl", "shea");
  const k = shopped([keeper, MERCHANT], PLUS_INSANE, { shelf: ["plcl", "phea", "stwp"], race: "nightelf" });
  check("a Keeper of the Grove does buy one", k.buy && k.buy.itemId, "plcl");
  const keeperOrb = belt(hero({ typeId: "Ekee", x: 0, y: 0 }), "stwp", "phea", "pnvl", "shea", "plcl");
  check("…and his own Orb of Venom", shopped([keeperOrb, MERCHANT], PLUS_INSANE, { shelf, race: "nightelf" }).buy?.itemId, "oven");
  delete ITEMS.plcl;
  const bm = belt(hero({ typeId: "Obla", x: 0, y: 0 }), "stwp");
  const m = shopped([bm, MERCHANT], PLUS_INSANE, { race: "orc" });
  check("a Blademaster's belt starts with the invulnerability potion", m.buy && m.buy.itemId, "pnvl");
}

// --- the STAFF that sends a unit home: Insane night elf and human, on the opener -----------------
// The developer's: "make the night elf (only on Insane) Computer+ AI also buy a staff of
// preservation when it can (let's put it high on its priorities). it should buy it on its first
// hero (dh) ideally", and the human the Staff of Sanctuary.
{
  const wonders = ["moon", "plcl", "phea", "pman", "stwp", "spre", "oven", "pams"];
  const dh = () => belt(hero({ typeId: "Edem", level: 5, x: 0, y: 0 }), "stwp");
  check("an Insane night elf buys the Staff of Preservation first",
    shopped([dh(), MERCHANT], PLUS_INSANE, { shelf: wonders, race: "nightelf" }).buy?.itemId, "spre");
  check("…a Normal one does not",
    shopped([dh(), MERCHANT], PLUS_NORMAL, { shelf: wonders, race: "nightelf" }).buy?.itemId === "spre", false);
  const vault = ["sreg", "mcri", "plcl", "phea", "pman", "stwp", "tsct", "ofir", "ssan"];
  check("an Insane human buys the Staff of Sanctuary",
    shopped([belt(hero({ typeId: "Hamg", x: 0, y: 0 }), "stwp"), MERCHANT], PLUS_INSANE, { shelf: vault, race: "human" }).buy?.itemId, "ssan");
  const pair = [dh(), belt(hero({ typeId: "Npbm", level: 2, x: 0, y: 0 }), "stwp")];
  const walk = shopped([...pair, MERCHANT], PLUS_INSANE, { shelf: ["spre"], race: "nightelf", carry: "Npbm", inRange: false });
  check("…on the opener, not the carry", walk.move?.unitId, pair[0].id);
}

// --- the TAUREN CHIEFTAIN's kit: invulnerability potion first, then the Scroll of Healing ---------
// The developer's: "the tauren chieftain always carries potion of invulnerability and scroll of
// healing if possible, but potion of invulnerability should be a high priority purchase".
{
  const merchant = ["stwp", "bspd", "pnvl", "shea", "phea", "cnob"];
  const tc = () => belt(hero({ typeId: "Otch", x: 0, y: 0 }));
  check("a Tauren Chieftain's first buy is the invulnerability potion",
    shopped([tc(), MERCHANT], PLUS_INSANE, { shelf: merchant, race: "orc" }).buy?.itemId, "pnvl");
  check("…even with a Normal belt",
    shopped([tc(), MERCHANT], PLUS_NORMAL, { shelf: merchant, race: "orc" }).buy?.itemId, "pnvl");
  const holding = tc(); holding.inventory[0] = { id: 900, itemId: "pnvl", charges: 1, cooldownLeft: 0 };
  check("…then the Scroll of Healing, ahead of the rest of the belt",
    shopped([holding, MERCHANT], PLUS_INSANE, { shelf: merchant.filter((x) => x !== "stwp"), race: "orc" }).buy?.itemId, "shea");
  // Another hero's potion does not satisfy his: the kit goes to HIM (`firstFor`).
  const bm = belt(hero({ typeId: "Obla", level: 6, x: 0, y: 0 }), "pnvl");
  const chief = belt(hero({ typeId: "Otch", level: 2, x: 0, y: 0 }));
  const walked = shopped([bm, chief, MERCHANT], PLUS_INSANE, { shelf: ["pnvl"], race: "orc", inRange: false });
  check("…and a Blademaster's own potion does not count as his", walked.move?.unitId, chief.id);
  // …and the same kit for ANY melee carry ("part of the generic melee belt (the carry behavior)"):
  // the human's Mountain King, first in line ahead of the Archmage who opened.
  const am = belt(hero({ typeId: "Hamg", level: 6, x: 0, y: 0 }), "stwp");
  const mk = belt(hero({ typeId: "Hmkg", level: 2, x: 0, y: 0 }), "stwp");
  const carryKit = shopped([am, mk, MERCHANT], PLUS_INSANE, { shelf: ["pnvl", "shea"], race: "human", carry: "Hmkg", inRange: false });
  check("a melee carry (the Mountain King) is sent for the kit first", carryKit.move?.unitId, mk.id);
}

// --- the SCROLL OF HEALING: one per hero, read in the fight, a spare handed across ---------------
// The developer's: "orc [must] make it a priority to be buying scrolls of healing from the goblin
// merchant (perhaps even carry one on each hero) … this is true for every race when facing
// undead", "uses it when a lot of its surrounding friendly units in a fight are below 68% health",
// and "if a hero is carrying more than one scroll of healing, it must give one of them to the
// other hero".
{
  const two = [belt(hero({ typeId: "Obla", x: 0, y: 0 }), "stwp", "pnvl"), belt(hero({ typeId: "Ofar", x: 0, y: 0 }), "stwp", "pnvl")];
  check("with healScrolls, the Scroll of Healing comes right after the invulnerability potion",
    shopped([...two, MERCHANT], PLUS_INSANE, { shelf: ["shea", "phea", "pnvl"], race: "orc", healScrolls: true }).buy?.itemId, "shea");
  const one = [belt(hero({ typeId: "Obla", x: 0, y: 0 }), "stwp", "shea"), belt(hero({ typeId: "Ofar", x: 0, y: 0 }), "stwp")];
  check("…until every hero carries one",
    shopped([...one, MERCHANT], PLUS_INSANE, { shelf: ["shea"], race: "orc", healScrolls: true }).buy?.itemId, "shea");
  // In the fight: four friendly bodies under 68 % in the circle, an enemy in contact.
  const reader = belt(hero({ id: nextId++, hp: 900, maxHp: 900, x: 0, y: 0 }), "shea");
  const hurt = [0, 1, 2, 3].map((i) => unit({ hp: 300, maxHp: 600, x: 100 + i * 40, y: 0 }));
  const foe = enemy({ x: 80, y: 0 });
  const used = pressed([reader, ...hurt, foe], PLUS_INSANE, AWAY);
  check("Insane reads the scroll IN a fight once four in the circle are under 68%", used !== null && reader.inventory[used.slot]?.itemId, "shea");
  const three = belt(hero({ id: nextId++, hp: 900, maxHp: 900, x: 0, y: 0 }), "shea");
  check("…not for three", pressed([three, ...hurt.slice(0, 3), foe], PLUS_INSANE, AWAY), null);
  const normal = belt(hero({ id: nextId++, hp: 900, maxHp: 900, x: 0, y: 0 }), "shea");
  check("…and Normal still waits for the fight to end", pressed([normal, ...hurt, foe], PLUS_NORMAL, AWAY), null);
  // A spare goes to the hero holding none.
  const rich = belt(hero({ id: nextId++, x: 0, y: 0 }), "shea", "shea");
  const poor = belt(hero({ id: nextId++, x: 300, y: 0 }), "stwp");
  pressed([rich, poor], PLUS_INSANE, AWAY);
  const give = lastOrders.find((c) => c.c === "giveitem");
  check("a hero with two scrolls hands one to the hero with none", give && `${give.unitId}->${give.targetId}`, `${rich.id}->${poor.id}`);
}

// --- against UNDEAD, every ranged hero's first buy is a Potion of Healing --------------------------
// The developer's: "ranged heroes should prioritize buying and carrying a potion of healing when
// playing against undead just as a safety net against the undead's nuke capabilities".
{
  const am = () => belt(hero({ typeId: "Hamg", x: 0, y: 0 }), "stwp");
  const vault = ["sreg", "plcl", "phea", "pman", "stwp"];
  check("against undead, an Archmage's first buy is a Potion of Healing",
    shopped([am(), MERCHANT], PLUS_INSANE, { shelf: vault, race: "human", vsUndead: true }).buy?.itemId, "phea");
  check("…and otherwise it is the race's own opening buy",
    shopped([am(), MERCHANT], PLUS_INSANE, { shelf: vault, race: "human" }).buy?.itemId, "sreg");
}

// --- the ORC's Orb of Lightning, and the Blademaster's own gear --------------------------------
// The developer's: the Orb of Lightning "on blademaster (or tauren chieftain if they opened with
// far seer)" and "on the Far Seer"; the Blademaster "must also like to buy Gloves of Haste and
// Claws of Attack and circlet of nobility and boots of speed".
{
  const lounge = ["hslv", "plcl", "phea", "pman", "stwp", "oli2"];
  const full = (typeId) => belt(hero({ typeId, x: 0, y: 0 }), "stwp", "phea", "pnvl", "shea");
  check("a Blademaster buys his Orb of Lightning",
    shopped([full("Obla"), MERCHANT], PLUS_INSANE, { shelf: lounge, race: "orc" }).buy?.itemId, "oli2");
  check("…and so does a Far Seer",
    shopped([belt(hero({ typeId: "Ofar", x: 0, y: 0 }), "stwp", "phea", "pnvl", "shea", "hslv"), MERCHANT], PLUS_INSANE,
      { shelf: lounge, race: "orc" }).buy?.itemId, "oli2");
  const shd = belt(hero({ typeId: "Oshd", x: 0, y: 0 }), "stwp", "phea", "pnvl", "shea", "hslv");
  check("…but a Shadow Hunter does not",
    shopped([shd, MERCHANT], PLUS_INSANE, { shelf: lounge, race: "orc" }).buy?.itemId === "oli2", false);
  check("a Tauren Chieftain buys one only as the build's carry",
    [undefined, "Otch"].map((carry) => shopped([full("Otch"), MERCHANT], PLUS_INSANE, { shelf: lounge, race: "orc", carry }).buy?.itemId === "oli2").join(),
    "false,true");
  const market = ["gcel", "rat6", "cnob"];
  const bmGear = shopped([full("Obla"), MERCHANT], PLUS_INSANE, { shelf: market, race: "orc" });
  check("a Blademaster is sent for his Gloves of Haste", bmGear.buy?.itemId, "gcel");
  const sh = belt(hero({ typeId: "Oshd", x: 0, y: 0 }), "stwp", "phea", "pnvl", "shea");
  check("…which no other hero is", shopped([sh, MERCHANT], PLUS_INSANE, { shelf: market, race: "orc" }).buy, null);
  const twoHeroes = [belt(hero({ typeId: "Ofar", level: 5, x: 0, y: 0 }), "stwp", "plcl", "pnvl", "shea"),
    belt(hero({ typeId: "Otch", level: 2, x: 0, y: 0 }), "stwp", "phea", "pnvl", "shea")];
  const toCarry = shopped([...twoHeroes, MERCHANT], PLUS_INSANE, { shelf: ["bspd"], race: "orc", carry: "Otch", inRange: false });
  const shopper = toCarry.move?.unitId; // out of range, so the pass WALKS the hero it chose
  check("the carry is the one sent shopping, ahead of a higher-level opener", shopper, twoHeroes[1].id);
}

// --- INSANE: every hero carries an invulnerability potion, the melee ones served first ----------
// The developer's: "let's make ranged heroes prefer to buy potion of invulnerability as well (but
// melee heroes must prioritize buying one before ranged heroes)" (`PlusProfile.invulnEach`).
{
  const shelf = ["pnvl"];
  const mk = () => belt(hero({ typeId: "Hmkg", level: 2, x: 0, y: 0 }), "stwp", "phea", "phea", "shea");
  const am = () => belt(hero({ typeId: "Hamg", level: 5, x: 0, y: 0 }), "stwp", "phea");
  const a = [mk(), am(), MERCHANT];
  const first = shopped(a, PLUS_INSANE, { shelf });
  check("Insane: with neither holding one, the potion is bought", first.buy && first.buy.itemId, "pnvl");
  check("…for the MELEE hero first, though the ranged one is higher", first.pick && first.pick.unitId, a[0].id);
  const b = [belt(hero({ typeId: "Hmkg", level: 2, x: 0, y: 0 }), "stwp", "phea", "phea", "shea", "pnvl"), am(), MERCHANT];
  const second = shopped(b, PLUS_INSANE, { shelf });
  check("…and then for the RANGED hero too", second.pick && second.pick.unitId, b[1].id);
  const normal = shopped([belt(hero({ typeId: "Hmkg", level: 2, x: 0, y: 0 }), "stwp", "phea", "phea", "shea", "pnvl"), am(), MERCHANT], PLUS_NORMAL, { shelf, gold: 160 });
  check("Normal keeps one for the melee hero and none for the ranged one", normal.buy, null);
}

// --- …and a second invulnerability potion is HANDED to a hero with room ------------------------
// "If a hero has more than one in their inventory, they must pass it to one of their other heroes
// (if the target hero has inventory space of course)" — any kind, Lesser or full.
{
  const { potionHandover } = require(join(REPO, ".sim-build", "src", "ai", "plus", "items.js"));
  const b = (invuln, free) => ({ heal: 0, mana: 0, invuln, free });
  check("two invulnerability potions and a hero with none: one goes over",
    JSON.stringify(potionHandover([b(2, 3), b(0, 4)])), JSON.stringify({ from: 0, to: 1, kind: "invuln" }));
  check("…to the hero holding the FEWEST", JSON.stringify(potionHandover([b(3, 1), b(1, 2), b(0, 2)])), JSON.stringify({ from: 0, to: 2, kind: "invuln" }));
  check("…three against one still evens out", JSON.stringify(potionHandover([b(3, 1), b(1, 2)])), JSON.stringify({ from: 0, to: 1, kind: "invuln" }));
  check("two against one is not moved back and forth", potionHandover([b(2, 1), b(1, 2)]), null);
  check("…nor handed to a full belt", potionHandover([b(2, 1), b(0, 0)]), null);
  // `[pnvu] abilList=AIvu`, the full-strength row the Lesser one's `AIvl` is a copy of.
  ITEMS.pnvu = { id: "pnvu", gold: 0, usable: true, abilities: ["AIvu"] };
  ABILS.AIvu = { code: "AIvu", target: "", levelData: [lvl({ duration: 15 })] };
  const giver = belt(hero({ x: 4000, y: 4000 }), "pnvl", "stwp", "pnvu");
  const taker = belt(hero({ x: 4300, y: 4000 }), "stwp");
  pressed([giver, taker], PLUS_NORMAL, AWAY);
  const give = lastOrders.find((c) => c.c === "giveitem") ?? null;
  check("a Lesser and a full Potion of Invulnerability: one is handed over", give && give.unitId, giver.id);
  check("…to the other hero", give && give.targetId, taker.id);
  delete ITEMS.pnvu;
  delete ABILS.AIvu;
}

// --- the ORC keeps two Healing Salves after tier 1, on the Shadow Hunter -----------------------
// Reported: "the Orc AI (Computer+ Insane) is NOT buying healing salves after tier 1 at all! … it
// should buy them across all games (ideally shadow hunter if it has one otherwise any hero) and it
// should try to carry 2 of them at most". The home trip never runs once an Insane army roams, so
// the salves have to be bought at the FIELD door (`RACE_FIELD`), as the orb is.
{
  const lounge = ["hslv", "plcl", "phea", "pman", "stwp"];
  const bm = belt(hero({ typeId: "Obla", level: 5, x: 0, y: 0 }), "stwp", "phea", "pnvl", "shea");
  const sh = belt(hero({ typeId: "Oshd", level: 3, x: 0, y: 0 }), "phea", "pnvl", "shea");
  const out = shopped([bm, sh, MERCHANT], PLUS_INSANE, { shelf: lounge, race: "orc", mayShop: false, tier: 2 });
  check("an Insane orc with the army out buys a salve at the shop it stands at", out.buy?.itemId, "hslv");
  check("…for the Shadow Hunter, ahead of a higher-level hero", out.pick?.unitId, sh.id);
  const two = belt(hero({ typeId: "Oshd", x: 0, y: 0 }), "phea", "pnvl", "shea", "hslv", "hslv");
  check("…and never a third",
    shopped([two, MERCHANT], PLUS_INSANE, { shelf: lounge, race: "orc", mayShop: false, tier: 2 }).buy?.itemId === "hslv", false);
  const alone = belt(hero({ typeId: "Obla", x: 0, y: 0 }), "stwp", "phea", "pnvl", "shea");
  check("with no Shadow Hunter, any hero carries them",
    shopped([alone, MERCHANT], PLUS_INSANE, { shelf: lounge, race: "orc", mayShop: false, tier: 2 }).buy?.itemId, "hslv");
  check("…Normal keeps its habit (the field door is Insane's)",
    shopped([belt(hero({ typeId: "Obla", x: 0, y: 0 }), "stwp", "phea", "pnvl", "shea"), MERCHANT], PLUS_NORMAL,
      { shelf: lounge, race: "orc", mayShop: false, tier: 2, gold: 700 }).buy?.itemId === "hslv", false);
  // …and the Shadow Hunter's two salves are his, not a "spare heal" handed to the Blademaster.
  const shGiver = belt(hero({ typeId: "Oshd", x: 4000, y: 4000 }), "hslv", "hslv");
  const bmTaker = belt(hero({ typeId: "Obla", x: 4300, y: 4000 }), "stwp");
  pressed([shGiver, bmTaker], PLUS_INSANE, AWAY);
  check("the Shadow Hunter keeps his salves", lastOrders.some((c) => c.c === "giveitem"), false);
}

// --- the WAND OF MANA STEALING is pressed, at a bar ---------------------------------------------
// Reported: "Computer+ (Insane) is not utilizing the item 'wand of mana stealing' at all! … it must
// be able to use it against heroes or other units with mana."
{
  const wand = () => belt(hero({ typeId: "Oshd", x: 4000, y: 4000, mana: 50, maxMana: 400 }), "woms");
  const lich = enemy({ x: 4400, y: 4000, isHero: true, mana: 300, maxMana: 400 });
  const priest = enemy({ x: 4300, y: 4000, mana: 200, maxMana: 200 });
  const grunt = enemy({ x: 4200, y: 4000, mana: 0, maxMana: 0 });
  const cmd = pressed([wand(), lich, priest, grunt], PLUS_INSANE, AWAY);
  check("an enemy hero's mana is stolen first", cmd && cmd.targetId, lich.id);
  check("…a caster's when no hero is in reach", pressed([wand(), priest, grunt], PLUS_INSANE, AWAY)?.targetId, priest.id);
  check("…never a body with no bar", pressed([wand(), grunt], PLUS_INSANE, AWAY), null);
  check("…nor a dry one", pressed([wand(), enemy({ x: 4300, y: 4000, mana: 10, maxMana: 200 })], PLUS_INSANE, AWAY), null);
  check("…nor one out of the wand's 650",
    pressed([wand(), enemy({ x: 4800, y: 4000, isHero: true, mana: 300, maxMana: 400 })], PLUS_INSANE, AWAY), null);
  const full = belt(hero({ typeId: "Oshd", x: 4000, y: 4000, mana: 400, maxMana: 400 }), "woms");
  check("a full bar still robs a HERO", pressed([full, lich], PLUS_INSANE, AWAY)?.targetId, lich.id);
  const full2 = belt(hero({ typeId: "Oshd", x: 4000, y: 4000, mana: 400, maxMana: 400 }), "woms");
  check("…but not a Priest it has no room for", pressed([full2, priest], PLUS_INSANE, AWAY), null);
}
// …and a MELEE hero hands it to a caster ("pass it to a unit that makes sense (e.g shadow hunter)").
{
  const bm = belt(hero({ typeId: "Obla", x: 4000, y: 4000 }), "woms");
  const sh = hero({ typeId: "Oshd", x: 4300, y: 4000, maxMana: 400 });
  pressed([bm, sh], PLUS_INSANE, AWAY);
  const give = lastOrders.find((c) => c.c === "giveitem") ?? null;
  check("a Blademaster hands the Wand of Mana Stealing to the Shadow Hunter", give && `${give.unitId}->${give.targetId}`, `${bm.id}->${sh.id}`);
  const dh = hero({ typeId: "Edem", x: 4300, y: 4000 });
  const mk = belt(hero({ typeId: "Hmkg", x: 4000, y: 4000 }), "woms");
  pressed([mk, dh], PLUS_INSANE, AWAY);
  check("…never to another melee hero", lastOrders.some((c) => c.c === "giveitem"), false);
  const am = belt(hero({ typeId: "Hamg", x: 4000, y: 4000 }), "woms");
  pressed([am, hero({ typeId: "Hblm", x: 4300, y: 4000 })], PLUS_INSANE, AWAY);
  check("…and a caster keeps his", lastOrders.some((c) => c.c === "giveitem"), false);
}

// --- the MANA RELAY: a full hero's potion goes to an empty one ------------------------------------
// "pass a mana potion from a hero that has enough mana (more than 80%) to another of its heroes
// that has mana lower than 40%" — Insane.
{
  const { potionHandover } = require(join(REPO, ".sim-build", "src", "ai", "plus", "items.js"));
  const b = (mana, manaFrac, free = 3, caster = true) => ({ heal: 0, mana, free, caster, manaFrac });
  check("a hero above 80 % hands its one mana potion to a hero under 40 %",
    JSON.stringify(potionHandover([b(1, 0.9), b(0, 0.3)], true)), JSON.stringify({ from: 0, to: 1, kind: "mana" }));
  check("…not below Insane", potionHandover([b(1, 0.9), b(0, 0.3)], false), null);
  check("…not from a hero at 80 % or less", potionHandover([b(1, 0.8), b(0, 0.3)], true), null);
  check("…not to a hero at 40 % or more", potionHandover([b(1, 0.9), b(0, 0.4)], true), null);
  check("…nor to one that already holds a mana potion", potionHandover([b(1, 0.9), b(1, 0.1)], true), null);
  check("…a melee hero may take it",
    JSON.stringify(potionHandover([b(1, 0.9), b(0, 0.2, 3, false)], true)), JSON.stringify({ from: 0, to: 1, kind: "mana" }));
  check("…and a dry melee hero does not hand it straight back", potionHandover([b(1, 0.2, 3, false), b(0, 0.85)], true), null);
  // End to end.
  const fullH = belt(hero({ typeId: "Ofar", x: 4000, y: 4000, mana: 380, maxMana: 400 }), "pman");
  const dryH = hero({ typeId: "Oshd", x: 4300, y: 4000, mana: 40, maxMana: 400 });
  pressed([fullH, dryH], PLUS_INSANE, AWAY);
  const give = lastOrders.find((c) => c.c === "giveitem") ?? null;
  check("the Far Seer at 95 % hands his Potion of Mana to the Shadow Hunter at 10 %",
    give && `${give.unitId}->${give.targetId}`, `${fullH.id}->${dryH.id}`);
}

// --- the UNSCRIPTED items: summons and the rest, against a PLAYER's army only -------------------
// The developer's: "generic logic for Computer+ AI that allows it to use items that we have not
// explicitly scripted their behavior … like inferno stone and other summoning items … use it
// during a fight with an opponent player (NOT versus creep camps)".
{
  const { fallbackUse } = require(join(REPO, ".sim-build", "src", "ai", "plus", "items.js"));
  check("a figurine is a summon (its units are in DATA C/D)", fallbackUse(ABILS.AIfd), "summon");
  check("the Inferno Stone is a summon", fallbackUse(ABILS.AIin), "summon");
  check("an enemy-aimed item is the generic rung", fallbackUse(ABILS.AIcl), "generic");
  check("a Tome of Retraining is never pressed", fallbackUse(ABILS.Aret), null);
  const army = () => [enemy({ x: 4300, y: 4000 }), enemy({ x: 4350, y: 4050 }), enemy({ x: 4320, y: 3950 })];
  const egg = () => belt(hero({ x: 4000, y: 4000 }), "fgrd");
  check("a Red Drake Egg is hatched in a fight with a player's army", itemOf(pressed([egg(), ...army()], PLUS_INSANE, AWAY)), 0);
  const camp = [0, 1, 2].map((i) => enemy({ owner: 12, x: 4300 + i * 30, y: 4000 }));
  check("…never at a creep camp (Neutral Hostile)", pressed([egg(), ...camp], PLUS_INSANE, AWAY), null);
  check("…nor while creeping, whoever is there", pressed([egg(), ...army()], PLUS_INSANE, { ...AWAY, creeping: true }), null);
  check("…nor for one soldier walking past", pressed([egg(), enemy({ x: 4300, y: 4000 })], PLUS_INSANE, AWAY), null);
  check("…but an enemy HERO is a fight", itemOf(pressed([egg(), enemy({ x: 4300, y: 4000, isHero: true })], PLUS_INSANE, AWAY)), 0);
  const stone = belt(hero({ x: 4000, y: 4000 }), "infs");
  const foes = army();
  const cmd = pressed([stone, ...foes, enemy({ x: 4100, y: 3000 })], PLUS_INSANE, AWAY);
  check("the Inferno Stone lands on the enemy army, not at the hero's feet",
    !!cmd && Math.hypot(cmd.x - 4320, cmd.y - 4000) < 120, true);
  const dia = belt(hero({ x: 4000, y: 4000 }), "thdm");
  const lich = enemy({ x: 4400, y: 4000, isHero: true, level: 5 });
  check("an enemy-aimed item goes on the enemy hero", pressed([dia, ...army(), lich], PLUS_INSANE, AWAY)?.targetId, lich.id);
  check("a scripted item still outranks a guess (the Potion of Healing at 20 %)",
    itemOf(pressed([belt(hero({ x: 4000, y: 4000, hp: 200 }), "fgrd", "phea"), ...army()], PLUS_INSANE, AWAY)), 1);
}

// ==========================================================================================
console.log("\n-- a Healing Salve is never poured into a summon -----------------------------");
// ==========================================================================================
// Reported: the orc salved the Far Seer's Spirit Wolves, which leave on their own clock anyway.
{
  const wolf = unit({ typeId: "osw1", hp: 100, maxHp: 400, x: 300, isSummon: true, summonLeft: 40 });
  check("a hurt Spirit Wolf alone is not salved", pressed([belt(hero({ typeId: "Ofar" }), "hslv"), wolf], PLUS_INSANE, AWAY), null);
  const grunt = unit({ typeId: "ogru", hp: 400, maxHp: 700, x: 350 });
  const cmd = pressed([belt(hero({ typeId: "Ofar" }), "hslv"), wolf, grunt], PLUS_INSANE, AWAY);
  check("…the hurt Grunt beside it is", cmd && cmd.targetId, grunt.id);
  const copy = unit({ hp: 100, maxHp: 700, x: 300, isIllusion: true });
  check("…and neither is an illusion", pressed([belt(hero({ typeId: "Ofar" }), "hslv"), copy], PLUS_INSANE, AWAY), null);
}

// ==========================================================================================
console.log("\n-- every item to the hero it is for -----------------------------------------");
// ==========================================================================================
{
  const giveOf = (units, opts = {}) => { pressed(units, PLUS_INSANE, { ...AWAY, carry: opts.carry }, opts); return lastOrders.find((c) => c.c === "giveitem") ?? null; };
  // An attribute item goes to a hero of that attribute.
  const sh = belt(hero({ typeId: "Oshd", primaryAttr: "INT", x: 4000, y: 4000 }), "bgst");
  const tc = hero({ typeId: "Otch", primaryAttr: "STR", x: 4300, y: 4000 });
  const g = giveOf([sh, tc], { race: "orc" });
  check("the Shadow Hunter hands his Belt of Giant Strength over", g && g.unitId, sh.id);
  check("…to the Tauren Chieftain", g && g.targetId, tc.id);
  const tc2 = belt(hero({ typeId: "Otch", primaryAttr: "STR", x: 4000, y: 4000 }), "bgst");
  check("…who keeps it", giveOf([tc2, hero({ typeId: "Oshd", primaryAttr: "INT", x: 4300, y: 4000 })], { race: "orc" }), null);
  check("…and with nobody of that attribute it stays put",
    giveOf([belt(hero({ typeId: "Oshd", primaryAttr: "INT", x: 4000, y: 4000 }), "bgst"), hero({ typeId: "Ofar", primaryAttr: "INT", x: 4300, y: 4000 })], { race: "orc" }), null);
  // The invulnerability potion goes to the carry.
  const am = belt(hero({ typeId: "Hamg", primaryAttr: "INT", x: 4000, y: 4000 }), "pnvl");
  const mk = hero({ typeId: "Hmkg", primaryAttr: "STR", x: 4300, y: 4000 });
  const inv = giveOf([am, mk], { carry: "Hmkg" });
  check("the Archmage hands his Potion of Invulnerability to the carry", inv && inv.targetId, mk.id);
  const mk2 = belt(hero({ typeId: "Hmkg", primaryAttr: "STR", x: 4300, y: 4000 }), "pnvl");
  check("…not when the carry has one already", giveOf([belt(hero({ typeId: "Hamg", primaryAttr: "INT", x: 4000, y: 4000 }), "pnvl"), mk2], { carry: "Hmkg" }), null);
  // The orc's claws go to the Blademaster.
  const fs = belt(hero({ typeId: "Ofar", primaryAttr: "INT", x: 4000, y: 4000 }), "ratc");
  const bm = hero({ typeId: "Obla", primaryAttr: "AGI", x: 4300, y: 4000 });
  const cl = giveOf([fs, bm], { race: "orc" });
  check("an orc hero hands his Claws of Attack to the Blademaster", cl && cl.targetId, bm.id);
  check("…a human does not", giveOf([belt(hero({ typeId: "Hamg", primaryAttr: "INT", x: 4000, y: 4000 }), "ratc"), hero({ typeId: "Obla", primaryAttr: "AGI", x: 4300, y: 4000 })], { race: "human" }), null);
  const full = hero({ typeId: "Obla", primaryAttr: "AGI", x: 4300, y: 4000 });
  belt(full, "phea", "stwp", "shea", "plcl", "pman", "spro");
  const fs2 = belt(hero({ typeId: "Ofar", primaryAttr: "INT", x: 4000, y: 4000 }), "ratc");
  pressed([fs2, full], PLUS_INSANE, AWAY, { race: "orc" });
  check("…nor to a Blademaster with no room", lastOrders.some((c) => c.c === "giveitem" && c.unitId === fs2.id), false);
}
{
  // A tome goes to the hero of its attribute, even past a nearer one.
  const bm = hero({ typeId: "Obla", primaryAttr: "AGI", x: 0, y: 0 });
  const am = hero({ typeId: "Hamg", primaryAttr: "INT", x: 900, y: 0 });
  const tome = drop({ itemId: "tint", x: 200, y: 0 });
  const got = looted([bm, am], { ground: [tome] });
  check("a Tome of Intelligence is walked to by the Archmage, not the nearer Blademaster", got && got.unitId, am.id);
  const alone = looted([hero({ typeId: "Obla", primaryAttr: "AGI", x: 0, y: 0 })], { ground: [drop({ itemId: "tint", x: 1000, y: 0 })] });
  check("…and with no intelligence hero about, anybody takes it", !!alone, true);
}

// ==========================================================================================
console.log("\n-- the orc's second hero buys two salves and a clarity potion ------------------");
// ==========================================================================================
{
  ITEMS.plcl = { id: "plcl", gold: 70, usable: true, abilities: ["AIpl"] }; // (a case above deletes it)
  const LOUNGE = ["hslv", "plcl", "phea", "pman", "stwp"];
  const first = belt(hero({ typeId: "Obla" }), "stwp", "hslv", "hslv");
  const second = hero({ typeId: "Oshd" });
  const r = shopped([first, second, MERCHANT], PLUS_INSANE, { race: "orc", shelf: LOUNGE });
  check("the second hero is the buyer", r.pick && r.pick.unitId, second.id);
  check("…of a Healing Salve first", r.buy && r.buy.itemId, "hslv");
  const half = belt(hero({ typeId: "Oshd" }), "hslv", "hslv");
  const r2 = shopped([belt(hero({ typeId: "Obla" }), "stwp", "hslv", "hslv"), half, MERCHANT], PLUS_INSANE, { race: "orc", shelf: LOUNGE });
  check("…then the Clarity Potion", r2.buy && r2.buy.itemId, "plcl");
  check("…into his own belt", r2.pick && r2.pick.unitId, half.id);
  const poor = shopped([belt(hero({ typeId: "Obla" }), "stwp", "hslv", "hslv"), hero({ typeId: "Oshd" }), MERCHANT], PLUS_INSANE, { race: "orc", shelf: LOUNGE, gold: 60 });
  check("…and with no money for it nothing is bought", poor.buy, null);
  const normal = shopped([belt(hero({ typeId: "Obla" }), "stwp", "hslv", "hslv"), hero({ typeId: "Oshd" }), MERCHANT], PLUS_NORMAL, { race: "orc", shelf: LOUNGE });
  check("…Insane only: a Normal orc buys its second hero no salve", normal.buy && normal.buy.itemId === "hslv", false);
  // "the second orc hero coming out must buy 1 healing salve if it cannot afford two"
  const one = hero({ typeId: "Oshd" });
  const r4 = shopped([belt(hero({ typeId: "Obla" }), "stwp", "hslv", "hslv"), one, MERCHANT], PLUS_INSANE, { race: "orc", shelf: LOUNGE, gold: 150 });
  check("…on 150 gold it still buys ONE salve", r4.buy && r4.buy.itemId, "hslv");
  const half2 = belt(hero({ typeId: "Oshd" }), "hslv");
  const r5 = shopped([belt(hero({ typeId: "Obla" }), "stwp", "hslv", "hslv"), half2, MERCHANT], PLUS_INSANE, { race: "orc", shelf: LOUNGE, gold: 80 });
  check("…and on 80 the clarity does not go ahead of the second salve", !!(r5.buy && r5.buy.itemId === "plcl"), false);
  const tc = belt(hero({ typeId: "Otch" }), "hslv", "hslv");
  const r3 = shopped([belt(hero({ typeId: "Ofar" }), "stwp", "hslv", "hslv"), tc, MERCHANT], PLUS_INSANE, { race: "orc", shelf: LOUNGE });
  check("…and a MELEE second hero (the Chieftain) is not sent for the clarity", r3.buy && r3.buy.itemId === "plcl", false);
  delete ITEMS.plcl;
}

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
