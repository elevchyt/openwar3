// Headless check that a Computer+ BUILD LADDER never gets stuck — the other half of
// tools/tests/ai-plus-plan-test.cjs, which pins what there is to TRAIN. This one pins what happens to
// the list once `OneBuildLoop` starts spending down it.
//
// Reported from real matches: "Computer+ Orc AI is a lot of times stuck not building an initial
// army of grunts and/or headhunters and is also not teching up", and the same of the night elf's
// Archers and Huntresses. The two halves of that sentence turned out to be one fault with four
// causes, and each of them is a way for the ladder to stop being READ:
//
//   1. `AiPlayer.rowCost` priced a TIER-UP off the idle-only `upgradeCandidates` scan, so a hall
//      busy training a worker — which is a hall for most of the first three minutes, because the
//      worker rows sit above the tier row in every build order there is — priced a Stronghold at
//      its whole 700/375 rather than the 315/190 an upgrade is charged. A row the loop cannot
//      afford HALTS it, so four passes in five over the first two minutes stopped at a price the
//      player would never have been asked for, with the tech, the upgrades and the army rows all
//      underneath it.
//   2. …and even priced right the upgrade could not START, because `upgradeExisting` needs that
//      hall idle and the worker rows above it re-filled its queue every pass.
//   3. `techBuildings` gated a second production building on `armyFood >= 40`, which is ABOVE
//      two of the three difficulties' own army ceilings (12 on Easy, 30 on Normal) — so neither
//      could ever build one, and one Barracks makes one Grunt every thirty seconds however rich
//      the player is.
//   4. `CORE_ARMY_FOOD` was a flat 16, and it is the ONLY army row above the tier-up. Saving 315
//      for a Stronghold behind a 16-food army is a player's opening; saving a THOUSAND for a
//      Fortress behind one is a computer that stops growing at the sixth minute.
//
// None of these numbers are Warcraft III's — nothing in the install describes an improved AI —
// so what is pinned here is OUR tuning. What IS the game's is everything the economy half reads:
// the costs, build times, food and supply out of `Units\UnitBalance.slk`.
//
// Run: pnpm sim:test
//
// …and `OW3_EDITION=roc node tools/tests/ai-plus-ladder-test.cjs` runs part two on REIGN OF CHAOS's
// data instead: `Melee_V0\Units\UnitBalance.csv` for the prices, and every race table put through
// `tableForEdition` off the `Melee_V0\Units\*Func.txt` profiles, exactly as `ComputerPlusAi.add`
// does when the client is on RoC. Part one is our own plan logic and is the same in both.
const { join } = require("node:path");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");

const REPO = join(__dirname, "..", "..");
writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { buildPlan, buildableMix, harvestPlan } = require(join(REPO, ".sim-build", "src", "ai", "plus", "plan.js"));
const { PLUS_RACES, tableForEdition, tableForDifficulty } = require(join(REPO, ".sim-build", "src", "ai", "plus", "races.js"));
const EDITION = process.env.OW3_EDITION === "roc" ? "roc" : "tft";
const { PLUS_EASY, PLUS_NORMAL, PLUS_INSANE } = require(join(REPO, ".sim-build", "src", "ai", "plus", "profile.js"));
const { TOWN_COUNT_EQUIVALENTS } = require(join(REPO, ".sim-build", "src", "ai", "ids.js"));

let failed = 0;
function check(what, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

// ======================================================================================
//  Part one: the rows the plan emits. No install data needed — this is our own tuning.
// ======================================================================================

/**
 * A `PlusCtx` whose `ai` RECORDS the build array instead of spending it, with a named set of our
 * buildings standing. Everything `buildPlan` reads is real; nothing is placed.
 */
function recorder(table, strategy, profile, opts = {}) {
  const have = new Map(Object.entries(opts.standing ?? {}));
  const build = [];
  const harvest = [];
  const count = (id) => have.get(id) ?? 0;
  const folded = (id, self) => self + (TOWN_COUNT_EQUIVALENTS[id] ?? []).reduce((n, o) => n + count(o), 0);
  const ai = {
    heroId: (strategy.heroes ?? table.heroes)[0],
    heroId2: (strategy.heroes ?? table.heroes)[1],
    heroId3: (strategy.heroes ?? table.heroes)[2],
    initBuildArray: () => { build.length = 0 },
    setBuildUnit: (qty, item) => { if (qty > 0) build.push({ kind: "unit", qty, item }) },
    setBuildNext: (qty, item) => { if (count(item) < qty) build.push({ kind: "unit", qty: count(item) + 1, item }) },
    setBuildUpgr: (level, item) => build.push({ kind: "upgrade", qty: level, item }),
    setBuildUpgrSaved: (level, item) => build.push({ kind: "upgrade", qty: level, item, save: true }),
    setBuildExpa: (qty, item) => build.push({ kind: "expand", qty, item }),
    reserveGold: (gold, wood = 0) => { if (gold > 0 || wood > 0) build.push({ kind: "reserve", qty: gold, wood, item: "" }) },
    secondaryTown: (town, qty, item) => { if (qty > 0) build.push({ kind: "unit", qty, item, town }) },
    basicExpansion: (go, hall) => { if (go) ai.setBuildExpa(ai.townCount(hall) + 1, hall) },
    // Faithful to `AiPlayer.meleeTownHall`, because WHERE this row lands is now under test: a
    // hall on a town of ours that has a mine and no hall is the razed expansion of the raid
    // fixture below, and it is a row that halts the ladder at a hall's price.
    meleeTownHall: (town, hall) => {
      if (ai.townHasMine(town) && !ai.townHasHall(town)) ai.secondaryTown(town, 1, hall);
    },
    // Faithful to `AiPlayer.guardSecondary` — a tower row lands only on a town that is a base —
    // because the human's tower UPGRADES are under test below.
    guardSecondary: (town, qty, item) => {
      if (ai.townHasMine(town) && ai.townHasHall(town)) ai.secondaryTown(town, qty, item);
    },
    // Whether a tech id's own `Requires` is met — the sim's question, stubbed as "yes" unless a
    // fixture withholds something (a Lumber Mill, for the Guard Tower).
    techMeets: (id) => (opts.meets ? opts.meets(id) : true),
    buildFactory: (item) => ai.setBuildUnit(1, item),
    count, countDone: count, upgradeLevel: () => 0, researchBegun: (id) => (opts.researching ?? []).includes(id), townCountTotal: () => opts.towns ?? 1,
    // `TownCount` FOLDS a type's upgraded forms into it and the raw counts do not — a Keep is a
    // Town Hall, a Spirit Tower is a Ziggurat (`TOWN_COUNT_EQUIVALENTS`, `AiPlayer.townCountEx`).
    // The distinction is not decoration: `startUnit` compares a row's quantity against the
    // FOLDED count, so a relative row that counted the raw one asks for less than the loop
    // thinks it already has and is satisfied for ever. See the supply fixture below.
    townCount: (id) => folded(id, count(id)),
    townCountDone: (id) => folded(id, count(id)),
    // Per TOWN, because that is the only shape in which "this mine is haunted and that one is
    // not" can be said — see the undead's `mineBuildings` rows below.
    townCountTown: (id, town) => folded(id, opts.perTown?.[town]?.[id] ?? count(id)),
    // …and the same question asked of what is FINISHED, which is what `harvestPlan` puts a
    // crew on: a haunt still going up is a mine nobody can kneel at (plan.ts `mineWorkable`).
    countAt: (id, town) => opts.perTown?.[town]?.[id] ?? count(id),
    minesOwned: () => opts.mines ?? 1, goldOwned: () => 20000,
    foodUsed: () => opts.foodUsed ?? 0, foodCap: () => opts.foodCap ?? 100, foodCeiling: () => opts.foodCeiling ?? 100,
    foodMade: (id) => opts.foodMade?.[id] ?? 6,
    gold: () => opts.gold ?? 500, wood: () => opts.wood ?? 500,
    clearHarvestAI: () => { harvest.length = 0 },
    harvestGold: (town, n) => harvest.push({ res: "gold", town, n }),
    harvestWood: (town, n) => harvest.push({ res: "lumber", town, n }),
    townHasMine: () => true,
    townHasHall: (t) => !(opts.hallless ?? []).includes(t),
    // Is the site still held by the camp that guards it? `mineBuildings` asks it before it
    // sends an Acolyte to haunt an expansion — see `AiPlayer.townGuarded`. Nothing is guarded
    // here unless a fixture says so.
    townGuarded: (t) => ((opts.guarded ?? []).includes(t) ? { id: 9001 } : null),
    townThreatened: () => false,
    // A hero lying dead at an altar's call (`AiPlayer.heroFallen`) — none unless a fixture says so.
    heroFallen: (id) => (opts.fallen ?? []).includes(id),
  };
  const ctx = {
    ai, profile, table, strategy,
    // Nothing scouted unless the fixture says so — see the anti-air section.
    enemy: opts.enemy ?? { seen: 0, air: 0, armor: {} },
    clock: opts.clock ?? 0,
    armyFood: opts.armyFood ?? 0,
    tier: opts.tier ?? 1,
    threatened: false,
    workerChops: opts.workerChops ?? true,
    portalReserve: opts.portalReserve,
    wonAt: opts.wonAt,
    foodOf: (id) => opts.foodOf?.(id) ?? 2,
    defOf: () => undefined,
  };
  return { ctx, build, harvest, ai };
}

// --- a DEAD HERO is the first row of the ladder ------------------------------------------
//
// The developer's: "when a hero of the Computer+ AI dies, it must make it its number 1 (top)
// priority to revive them via their Altar" (plan.ts `reviveFirst`).
console.log("--- a fallen hero is revived before anything else ---");
{
  const orc = PLUS_RACES.orc;
  const strategy = orc.strategies[0];
  const standing = { [orc.halls[0]]: 1, [orc.barracks]: 1, [orc.altar]: 1, [orc.farm]: 4, opeo: 5 };
  const dead = (strategy.heroes ?? orc.heroes)[0];
  const r = recorder(orc, strategy, PLUS_INSANE, { standing, armyFood: 20, gold: 100, wood: 100, fallen: [dead] });
  buildPlan(r.ctx);
  check("the first row of the ladder is the fallen hero", r.build[0] && r.build[0].item, dead);
  const none = recorder(orc, strategy, PLUS_INSANE, { standing, armyFood: 20, gold: 100, wood: 100 });
  buildPlan(none.ctx);
  check("…and with nobody dead it is not", none.build[0] && none.build[0].item === dead, false);
  const noAltar = recorder(orc, strategy, PLUS_INSANE, { standing: { ...standing, [orc.altar]: 0 }, armyFood: 20, fallen: [dead] });
  buildPlan(noAltar.ctx);
  check("…nor with no altar to revive at", noAltar.build[0] && noAltar.build[0].item === dead, false);
}

// --- Defend is researched against RANGED units, and the ability unlocks go first ---------
//
// The developer's: "Defend should be researched if the enemy has a few ranged units, don't
// research it always by default" (`UpgradeRow.when`, plan.ts `ENEMY_RANGED`); and "make sure each
// race uses their upgrades like Web" — a research row is bought out of what is LEFT, in list
// order, so the unlocks must be at the front of the list (plus/races.ts).
console.log("--- Defend waits for enemy ranged units; the ability unlocks come first ---");
{
  const human = PLUS_RACES.human;
  // A Footman on the field: Defend is the Footman's, and an upgrade waits for one of its unit
  // (`UpgradeRow.forUnit`, the developer's "first produce at least one of a unit").
  const standing = { [human.halls[0]]: 1, [human.barracks]: 1, [human.altar]: 1, [human.farm]: 6, hfoo: 1 };
  const asked = (enemy) => recorder(human, human.strategies[0], PLUS_INSANE, { standing, armyFood: 20, gold: 5000, wood: 5000, enemy });
  const has = (r) => { buildPlan(r.ctx); return r.build.some((x) => x.kind === "upgrade" && x.item === "Rhde"); };
  check("no Defend against an army with no ranged units", has(asked({ seen: 8, air: 0, armor: {}, pierce: 0 })), false);
  check("…nor against two archers", has(asked({ seen: 8, air: 0, armor: {}, pierce: 2 })), false);
  check("…but Defend once three are seen", has(asked({ seen: 8, air: 0, armor: {}, pierce: 3 })), true);
  const noFootman = recorder(human, human.strategies[0], PLUS_INSANE, { standing: { ...standing, hfoo: 0 }, armyFood: 20, gold: 5000, wood: 5000, enemy: { seen: 8, air: 0, armor: {}, pierce: 3 } });
  check("…and not before there is a Footman to defend with", has(noFootman), false);
  check("Web is the undead's first research row", PLUS_RACES.undead.upgrades[0].id, "Ruwb");
  check("…Berserker Upgrade the orc's", PLUS_RACES.orc.upgrades[0].id, "Robk");
}

// --- the night elf's BEARS: Adept Training at tier 2, druids high in the ladder at tier 3 ---
//
// Reported: "the bears/druids of the claw are coming in VERY late, even after transitioning to
// tier 3". The druid is the late grove's `lead` row, above the expansion and the tier rows; and on
// Insane it is a tier-2 unit, asked for at tier 2 (the bear builds' own `lead` of four), with
// Adept Training after the first one ("first produce at least one of a unit").
console.log("--- night elf: the bears come as soon as tier 3 does ---");
{
  const elf = PLUS_RACES.nightelf;
  const bears = elf.strategies.find((s) => s.id === "bears");
  // Both Lores begun: the bear builds' druids wait for the second (`waitFor`).
  const standing = { [elf.halls[1]]: 1, [elf.barracks]: 1, [elf.altar]: 1, [elf.farm]: 6, eaoe: 2, edob: 1, eden: 1 };
  const insaneElf = tableForDifficulty(elf, true);
  const t2 = recorder(insaneElf, bears, PLUS_INSANE, { standing, armyFood: 20, gold: 5000, wood: 5000, tier: 2 });
  buildPlan(t2.ctx);
  check("an Insane night elf asks for Druids of the Claw at tier 2", t2.build.some((x) => x.kind === "unit" && x.item === "edoc"), true);
  check("…but not their training before the first druid", t2.build.some((x) => x.kind === "upgrade" && x.item === "Redc"), false);
  const t2d = recorder(insaneElf, bears, PLUS_INSANE, { standing: { ...standing, edoc: 1 }, armyFood: 20, gold: 5000, wood: 5000, tier: 2 });
  buildPlan(t2d.ctx);
  check("…and the training once one is out", t2d.build.some((x) => x.kind === "upgrade" && x.item === "Redc"), true);
  const lore = recorder(insaneElf, bears, PLUS_INSANE, { standing: { ...standing, eaoe: 0 }, armyFood: 20, gold: 5000, wood: 5000, tier: 2 });
  buildPlan(lore.ctx);
  check("the Ancient of Lore is a tier-2 support row", lore.build.some((x) => x.item === "eaoe"), true);
  const t3 = recorder(elf, bears, PLUS_INSANE, { standing: { ...standing, [elf.halls[2]]: 1 }, armyFood: 20, gold: 5000, wood: 5000, tier: 3 });
  buildPlan(t3.ctx);
  const at = (pred) => t3.build.findIndex(pred);
  const druid = at((x) => x.kind === "unit" && x.item === "edoc");
  const expand = at((x) => x.kind === "expand");
  check("at tier 3 the druid row is asked for", druid >= 0, true);
  check("…above the expansion", expand < 0 || druid < expand, true);
}

// --- the orc's tier-2 and tier-3 army --------------------------------------------------------
//
// Reported of an Insane orc: "it goes pretty much straight to berserkers", "make sure that the orc
// is getting the Berserker Strength upgrade on tier 2 if it has more than 2 grunts", and "after
// reaching a number of 7 headhunters/berserkers, its fine to mix some other units in as well".
console.log("--- the orc's Berserker Strength, mass cap and tier-3 Beastiary ---");
{
  const orc = PLUS_RACES.orc;
  const plan2 = orc.strategies.find((s) => s.id === "orcstandard2");
  const base = { [orc.halls[0]]: 1, [orc.halls[1]]: 1, [orc.barracks]: 1, [orc.altar]: 1, ofor: 1, obea: 1, osld: 1 };
  const asks = (standing) => {
    const r = recorder(orc, plan2, PLUS_INSANE, { standing: { ...base, ...standing }, tier: 2, armyFood: 30, gold: 5000, wood: 5000 });
    buildPlan(r.ctx);
    return r.build.some((x) => x.kind === "upgrade" && x.item === "Robs");
  };
  check("no Berserker Strength for two Grunts", asks({ ogru: 2 }), false);
  check("…Berserker Strength for three", asks({ ogru: 3 }), true);

  // THE MASS CAP (`PlusRaceTable.mass`): untouched below seven Head Hunters, 45 % of the mix from
  // the seventh on — and a Berserker is a Head Hunter for the count.
  const share = (standing, strategy = plan2, tier = 2) => {
    const r = recorder(orc, strategy, PLUS_INSANE, { standing: { ...base, ...standing }, tier, armyFood: 30 });
    const rows = buildableMix(r.ctx);
    const total = rows.reduce((n, x) => n + x.weight, 0);
    return (rows.find((x) => x.unit === "ohun")?.weight ?? 0) / total;
  };
  check("six Head Hunters: the build's own share", share({ ohun: 6 }) > 0.5, true);
  check("…seven: held to 45 %", Math.abs(share({ ohun: 7 }) - 0.45) < 1e-9, true);
  check("…and seven Berserkers count the same", Math.abs(share({ otbk: 7 }) - 0.45) < 1e-9, true);

  // THE TIER-3 ARMY trains out of the Beastiary too, before the Taurens' Berserker Upgrade.
  const taurens = orc.strategies.find((s) => s.id === "taurens");
  const r3 = recorder(orc, taurens, PLUS_INSANE, { standing: { ...base, [orc.halls[2]]: 1 }, tier: 3, armyFood: 30 });
  const mix3 = buildableMix(r3.ctx).map((x) => x.unit);
  check("the orc's tier-3 mix trains Raiders and Wind Riders beside the Berserkers",
    ["ohun", "orai", "owyv", "oshm"].every((u) => mix3.includes(u)), true);
}

// --- the THIRD hero is a tier-3 row, not a luxury at the bottom ------------------------------
//
// "the orc ai doesn't seem to keen towards getting its 3rd hero. same for human" — for every race
// but the orc its only row sat under the tech, the upgrades and the expansion, and at tier 2 it
// was an ILLEGAL row (a third hero is `Requires2` = the tier-3 hall) directly above the tier-up.
// plan.ts `tier3Hero` / `tier3Banked`.
console.log("--- the third hero comes with the tier-3 hall ---");
for (const [race, table] of Object.entries(PLUS_RACES)) {
  const s = table.strategies[0];
  const r0 = recorder(table, s, PLUS_INSANE, {});
  const [h1, h2, h3] = [r0.ai.heroId, r0.ai.heroId2, r0.ai.heroId3];
  const base = { [table.halls[0]]: 1, [table.halls[1]]: 1, [table.barracks]: 1, [table.altar]: 1, [h1]: 1, [h2]: 1 };
  const t2 = recorder(table, s, PLUS_INSANE, { standing: base, tier: 2, armyFood: 40, gold: 5000, wood: 5000 });
  buildPlan(t2.ctx);
  check(`${race}: no third-hero row at tier 2`, t2.build.some((x) => x.item === h3), false);
  const up = recorder(table, s, PLUS_INSANE, { standing: { ...base, [table.halls[2]]: 1 }, tier: 2, armyFood: 40, gold: 5000, wood: 5000 });
  up.ctx.defOf = () => ({ goldCost: 425, lumberCost: 100, foodUsed: 5 });
  buildPlan(up.ctx);
  check(`${race}: …its price saved while the tier-3 hall goes up`, up.build.some((x) => x.kind === "reserve" && x.qty === 425), true);
  const t3 = recorder(table, s, PLUS_INSANE, { standing: { ...base, [table.halls[2]]: 1 }, tier: 3, armyFood: 40, gold: 5000, wood: 5000 });
  buildPlan(t3.ctx);
  const at = t3.build.findIndex((x) => x.item === h3);
  check(`${race}: the third hero is asked for at tier 3`, at >= 0, true);
  const soldierAt = t3.build.findIndex((x) => x.kind === "unit" && table.units[x.item]);
  check(`${race}: …above the army once one is out`, soldierAt < 0 || at < soldierAt, true);
}

// --- the extra production building -----------------------------------------------------
//
// The gate was `armyFood >= 40 && gold > 800`, and the first half is above the army CEILING of
// two of the three difficulties, so a Normal computer could never reach it at all. One Barracks
// trains one thing at a time (`AiPlayer.trainUnits`), so that gate said "buy a second Barracks
// once you no longer need one".
console.log("--- a deep bank buys another production building ---");
for (const [race, table] of Object.entries(PLUS_RACES)) {
  const strategy = table.strategies[0];
  const standing = { [table.halls[0]]: 1, [table.barracks]: 1, [table.altar]: 1 };
  const rich = recorder(table, strategy, PLUS_NORMAL, { standing, gold: 2000, armyFood: 10 });
  buildPlan(rich.ctx);
  const asked = Math.max(0, ...rich.build.filter((r) => r.item === table.barracks).map((r) => r.qty));
  check(`${race} asks for a second ${table.barracks} on 2000 gold`, asked >= 2, true);

  const poor = recorder(table, strategy, PLUS_NORMAL, { standing, gold: 200, armyFood: 10 });
  buildPlan(poor.ctx);
  const asked2 = Math.max(0, ...poor.build.filter((r) => r.item === table.barracks).map((r) => r.qty));
  check(`${race} asks for only one on 200 gold`, asked2 <= 1, true);
}

// …and it is what the ARMY is made of that gets a second copy, never something the build order
// merely happens to own — and never past the difficulty's own army ceiling.
{
  const orc = PLUS_RACES.orc;
  const standing = { [orc.halls[0]]: 1, [orc.barracks]: 1, [orc.altar]: 1 };
  const massed = recorder(orc, orc.strategies[0], PLUS_NORMAL, { standing, gold: 4000, armyFood: PLUS_NORMAL.armyFood });
  buildPlan(massed.ctx);
  const asked = Math.max(0, ...massed.build.filter((r) => r.item === orc.barracks).map((r) => r.qty));
  check("orc at its army ceiling stops adding production", asked <= 1, true);
}

// --- the answer to AIR ---------------------------------------------------------------------
//
// "If they see the enemy getting a lot of air units, the Computer+ AI must transition into 1
// workshop and train Flying Machines to counter enemy air — this can be done on top of whatever
// is the current strategy (no full commitment to anti-air)."
//
// Three things are pinned, and the third is the one that keeps it honest: it happens only off
// what has been SEEN. `plan.ts` `antiAir` shares counter.ts's own `AIR_HEAVY` bar and the
// difficulty's own sample size, so an unscouted opponent is never answered — Computer+ does not
// bypass the fog and this row must not become the exception.
console.log("\n--- an air enemy is answered on top of the build ---");
{
  const AIR = { seen: 12, air: 0.5, armor: {} };
  for (const [race, table] of Object.entries(PLUS_RACES)) {
    const s = table.strategies[0];
    const aa = table.antiAir;
    const unit = table.units[aa.unit];
    const base = {
      [table.halls[0]]: 1, [table.halls[1]]: 1, [table.barracks]: 1, [table.altar]: 1,
      ...Object.fromEntries((unit.needs ?? []).map((n) => [n, 1])),
    };
    const opts = { standing: base, tier: 2, armyFood: 20, enemy: AIR };
    // With the producer missing, the row that goes up is the PRODUCER — a Workshop for a build
    // that never asked for one.
    if (unit.from !== table.barracks) {
      const r = recorder(table, s, PLUS_NORMAL, opts);
      buildPlan(r.ctx);
      check(`${race} puts up a ${unit.from} against air`, r.build.some((x) => x.item === unit.from), true);
      check(`${race} does not ask for ${aa.unit} before it stands`, r.build.some((x) => x.item === aa.unit), false);
    }
    // …and with it standing, the unit itself.
    const up = recorder(table, s, PLUS_NORMAL, { ...opts, standing: { ...base, [unit.from]: 1 } });
    buildPlan(up.ctx);
    check(`${race} trains ${aa.unit} against air`, up.build.some((x) => x.item === aa.unit), true);
    // …and NOTHING of either while nothing has been scouted.
    const blind = recorder(table, s, PLUS_NORMAL, { ...opts, standing: { ...base, [unit.from]: 1 }, enemy: undefined });
    buildPlan(blind.ctx);
    const named = Object.keys(s.mix).includes(aa.unit);
    check(`${race} does not answer an enemy it has not seen`, blind.build.some((x) => x.item === aa.unit), named);
  }
  // …and an EASY computer, which does not counter at all (`PlusProfile.counterWeight` is 0),
  // never transitions either: the whole row is gated on the same switch the re-weighting is.
  const human = PLUS_RACES.human;
  const easy = recorder(human, human.strategies[0], PLUS_EASY, {
    standing: { [human.halls[0]]: 1, [human.barracks]: 1, "hbla": 1, "harm": 1 },
    tier: 1, armyFood: 20, enemy: { seen: 12, air: 0.5, armor: {} },
  });
  buildPlan(easy.ctx);
  check("an easy computer does not transition to anti-air", easy.build.some((x) => x.item === "hgyr"), false);
}

// --- INSANE MATCHES the air (profile.ts `antiAirMatch`) -----------------------------------
//
// The developer's: "make sure that the Insane Computer+ AI is also countering enemy air units
// etc. properly". Three things, each of which the Normal rung above does not do: four flyers seen
// are an air army however much ground walks beside them; the answer grows with the flyers; and the
// row sits ABOVE the tier rows, where a rushed tier 3 (`tier3Due`) cannot starve it.
console.log("\n--- Insane matches the enemy's air ---");
{
  // Five Frost Wyrms in a 25-body army: a fifth of it, under `AIR_HEAVY`, and under Insane's own
  // `counterShare` too, so the share reads 0 — only the COUNT says air.
  const WYRMS = { seen: 25, air: 0, airBodies: 5, armor: {} };
  for (const [race, table] of Object.entries(PLUS_RACES)) {
    const s = table.strategies[0];
    const aa = table.antiAir;
    const unit = table.units[aa.unit];
    const standing = {
      [table.halls[0]]: 1, [table.halls[1]]: 1, [table.barracks]: 1, [table.altar]: 1, [table.worker]: 10,
      ...Object.fromEntries((unit.needs ?? []).map((n) => [n, 1])), [unit.from]: 1,
    };
    const opts = { standing, tier: 2, armyFood: 24, enemy: WYRMS, clock: 600 };
    const insane = recorder(table, s, PLUS_INSANE, opts);
    buildPlan(insane.ctx);
    const aaAt = insane.build.findIndex((x) => x.item === aa.unit);
    check(`${race} (Insane) answers five flyers in a big ground army with ${aa.unit}`, aaAt >= 0, true);
    const hallAt = insane.build.findIndex((x) => x.item === table.halls[2]);
    check(`${race} (Insane) asks for it ABOVE the rushed tier-3 hall`, aaAt >= 0 && hallAt >= 0 && aaAt < hallAt, true);
    const normal = recorder(table, s, PLUS_NORMAL, opts);
    buildPlan(normal.ctx);
    const named = Object.keys(s.mix).includes(aa.unit);
    check(`${race} (Normal) does not — a fifth of the army is not its bar`, normal.build.some((x) => x.item === aa.unit), named);
    // …and the answer GROWS: four of the race's anti-air already standing against ten flyers.
    const ten = { ...opts, standing: { ...standing, [aa.unit]: aa.count }, enemy: { ...WYRMS, airBodies: 10 } };
    const more = recorder(table, s, PLUS_INSANE, ten);
    buildPlan(more.ctx);
    check(`${race} (Insane) builds past ${aa.count} ${aa.unit} against ten flyers`, more.build.some((x) => x.item === aa.unit), true);
    const enough = recorder(table, s, PLUS_INSANE, { ...ten, enemy: { ...WYRMS, airBodies: 4 } });
    buildPlan(enough.ctx);
    check(`${race} (Insane) stops at ${aa.count} against four`, enough.build.some((x) => x.item === aa.unit), named);
  }
  // FLAK CANNONS, the human's answer to an air ARMY, saved for once a Flying Machine is out.
  const human = PLUS_RACES.human;
  const flak = recorder(human, human.strategies[0], PLUS_INSANE, {
    standing: { [human.halls[0]]: 1, [human.halls[1]]: 1, [human.barracks]: 1, [human.altar]: 1, hbla: 1, harm: 1, hgyr: 4 },
    tier: 2, armyFood: 24, enemy: WYRMS,
  });
  buildPlan(flak.ctx);
  check("the human researches Flak Cannons once its Flying Machines are out", flak.build.some((x) => x.item === "Rhfc" && x.save), true);
}

// --- SIEGE later in the game --------------------------------------------------------------
//
// "We must make Computer+ AI (Normal and Insane only) build more siege units to grow its army.
// Two demolishers or mortar teams or meat wagons or glaive throwers later into the game would
// make a lot of sense." — `plan.ts` `siegeLine`, on top of whatever build was rolled.
console.log("\n--- siege joins the army at tier 2 ---");
{
  for (const [race, table] of Object.entries(PLUS_RACES)) {
    // A build that names no siege, so the row under test is the only thing that could ask.
    const s = table.strategies.find((st) => !Object.keys(st.mix).includes(table.siegeUnit));
    const unit = table.units[table.siegeUnit];
    const base = {
      [table.halls[0]]: 1, [table.halls[1]]: 1, [table.barracks]: 1, [table.altar]: 1,
      ...Object.fromEntries((unit.needs ?? []).map((n) => [n, 1])),
    };
    const opts = { standing: base, tier: 2, armyFood: 20 };
    if (unit.from !== table.barracks && !base[unit.from]) {
      const r = recorder(table, s, PLUS_NORMAL, opts);
      buildPlan(r.ctx);
      check(`${race} puts up a ${unit.from} for its siege`, r.build.some((x) => x.item === unit.from), true);
    }
    const withIt = { ...opts, standing: { ...base, [unit.from]: 1 } };
    for (const [name, profile] of [["normal", PLUS_NORMAL], ["insane", PLUS_INSANE]]) {
      const r = recorder(table, s, profile, withIt);
      buildPlan(r.ctx);
      const row = r.build.find((x) => x.item === table.siegeUnit);
      check(`${race} (${name}) keeps ${profile.siegeUnits} ${table.siegeUnit} at tier 2`, row?.qty, profile.siegeUnits);
    }
    const early = recorder(table, s, PLUS_INSANE, { ...withIt, tier: 1 });
    buildPlan(early.ctx);
    check(`${race}: no siege row at tier 1`, early.build.some((x) => x.item === table.siegeUnit), false);
    const thin = recorder(table, s, PLUS_INSANE, { ...withIt, armyFood: 6 });
    buildPlan(thin.ctx);
    check(`${race}: no siege row before there is an army to add it to`, thin.build.some((x) => x.item === table.siegeUnit), false);
  }
  const human = PLUS_RACES.human;
  const easy = recorder(human, human.strategies[0], PLUS_EASY, {
    standing: { [human.halls[0]]: 1, [human.halls[1]]: 1, [human.barracks]: 1, hbla: 1, harm: 1 }, tier: 2, armyFood: 20,
  });
  buildPlan(easy.ctx);
  check("an easy computer builds no siege", easy.build.some((x) => x.item === human.siegeUnit), false);
}

// --- a build that names its SECOND producer ------------------------------------------------
//
// "On tier 2 get two Ancient of Lores", "it must build TWO Arcane Sanctums", "usually requires
// two Crypts" — `PlusStrategy.factories`, which is the one thing in plus/races.ts that names a
// building. It may only say HOW MANY of something the mix already implies (rule 2), and the
// second copy is bought once the first is STANDING.
console.log("\n--- a build order's second producer ---");
{
  const elf = PLUS_RACES.nightelf;
  const bears = elf.strategies.find((x) => x.id === "bears");
  const standing = { [elf.halls[0]]: 1, [elf.halls[1]]: 1, [elf.barracks]: 1, [elf.altar]: 1, [elf.support[0].build]: 1 };
  const one = recorder(elf, bears, PLUS_NORMAL, { standing, tier: 2, armyFood: 20 });
  buildPlan(one.ctx);
  check("the first Ancient of Lore is asked for", one.build.some((x) => x.item === "eaoe"), true);
  // The night elf's second Lore is its support row's, and waits for Abolish Magic to BEGIN
  // (`SupportRow.moreWhen` — the developer's "the second lore must begin being built after abolish
  // magic has begun being researched").
  const lore2 = (researching) => {
    const r = recorder(elf, bears, PLUS_NORMAL, { standing: { ...standing, eaoe: 1 }, tier: 2, armyFood: 20, researching });
    buildPlan(r.ctx);
    return Math.max(0, ...r.build.filter((x) => x.item === "eaoe").map((x) => x.qty));
  };
  check("…not a second before Abolish Magic has begun", lore2([]), 1);
  check("…and a second once it has", lore2(["Resi"]), 2);
  // A build that names no second producer never gets one from this row.
  const talons = elf.strategies.find((x) => x.id === "talons");
  const plain = recorder(elf, talons, PLUS_NORMAL, { standing: { ...standing, eaow: 1 }, tier: 2, armyFood: 20 });
  buildPlan(plain.ctx);
  check("a build with no `factories` asks for one Ancient of Wind", Math.max(0, ...plain.build.filter((x) => x.item === "eaow").map((x) => x.qty)), 1);
}

// --- the undead's expansion is the MINE ---------------------------------------------------
//
// Reported: "when undead is expanding, it doesn't use its acolyte to turn the gold mine into a
// haunted gold mine, rendering the expansion useless." The Necropolis is not the expansion —
// the Haunted Gold Mine is (docs/undead.md). Until it stands there is no ring for an Acolyte to
// kneel in and `SimWorld.issueGoldWork` refuses the order outright, while `townHasHall` counts
// the Necropolis as a depot and every gate above reads the dead town as a working one.
console.log("\n--- the undead's expansion is the MINE ---");
{
  const u = PLUS_RACES.undead;
  const standing = { [u.halls[0]]: 1 };
  // Two towns: the main, whose mine a melee game STARTS haunted (`MeleeStartingUnitsUndead`
  // calls `BlightGoldMineForPlayerBJ`), and the expansion just founded beside a bare rock — no
  // haunt on it and no Necropolis over it yet, so both halves of an undead expansion are asked
  // for in the same pass and their ORDER is the thing under test.
  const r = recorder(u, u.strategies[0], PLUS_NORMAL, {
    standing, towns: 2, hallless: [1], perTown: { 0: { [u.mineBuilding]: 1 } },
  });
  buildPlan(r.ctx);
  const rows = r.build.filter((x) => x.item === u.mineBuilding);
  check("the undead haunts the expansion's mine", rows.length, 1);
  check("…the town that needs it, not the one already haunted", rows[0]?.town, 1);
  // …ABOVE THE HALL ROWS, which is the whole point of where it sits (undead.ai 299–302). The
  // only rows allowed over it are the two CREWS, which are the cheapest in the ladder and the
  // ones everything else is bought with — see the raid fixture below and plan.ts `buildPlan`.
  const mineAt = r.build.findIndex((x) => x.item === u.mineBuilding);
  check("…above everything but the crews", r.build.slice(0, mineAt).every((x) => x.item === u.worker), true);
  check("…and above the hall rows", mineAt < r.build.findIndex((x) => x.item === u.halls[0]), true);

  const done = recorder(u, u.strategies[0], PLUS_NORMAL, {
    standing, towns: 2, perTown: { 0: { [u.mineBuilding]: 1 }, 1: { [u.mineBuilding]: 1 } },
  });
  buildPlan(done.ctx);
  check("…and asks for nothing once both are haunted", done.build.some((x) => x.item === u.mineBuilding), false);

  // …AND NOT WHILE THE CAMP THAT GUARDS IT IS STILL STANDING. Reported: the AI *"seems to be
  // sending a worker to their nearest expansion gold mine constantly in order to expand, but
  // the camp guarding it has not been cleared"*. `startExpansion` holds the HALL back through
  // `expansionFoe`, but it claims the town on the same pass (`nextExpansion` registers it before
  // the foe is asked about) — so this row, which exists precisely to catch a town that has only
  // been claimed, walked an Acolyte into the camp every build pass. `townGuarded` is the same
  // question, asked here too. The main's own mine is never guarded (town 0 is excepted).
  const guarded = recorder(u, u.strategies[0], PLUS_NORMAL, {
    standing, towns: 2, hallless: [1], perTown: { 0: { [u.mineBuilding]: 1 } }, guarded: [1],
  });
  buildPlan(guarded.ctx);
  check("…and never onto a mine the creeps are still standing on",
    guarded.build.some((x) => x.item === u.mineBuilding), false);
}
// --- a claimed expansion's HALL waits for its camp too -------------------------------------
//
// The same lesson for the other three races, and it was watched rather than reported: on Echo
// Isles an Insane night elf claimed its troll-guarded expansion at 5:39 (`expand` registers the
// town before `expansionFoe` is asked), and from that pass on `meleeTownHall(1, …)` — a row near
// the TOP of the ladder — reserved a Tree of Life's 340/185 off every pass for the seven minutes
// the trolls lived, with the second hero underneath it halted on 750 gold. The human beside it
// walked a builder into its own camp and lost the Town Hall site.
console.log("\n--- a claimed expansion's hall waits for its camp ---");
for (const [race, table] of Object.entries(PLUS_RACES)) {
  const standing = { [table.halls[0]]: 1, ...(table.mineBuilding ? { [table.mineBuilding]: 1 } : {}) };
  const open = recorder(table, table.strategies[0], PLUS_NORMAL, { standing, towns: 2, hallless: [1] });
  buildPlan(open.ctx);
  check(`${race}: an unguarded claimed town gets its hall row`,
    open.build.some((x) => x.item === table.halls[0] && x.town === 1), true);
  const held = recorder(table, table.strategies[0], PLUS_NORMAL, { standing, towns: 2, hallless: [1], guarded: [1] });
  buildPlan(held.ctx);
  check(`${race}: …a guarded one does not`,
    held.build.some((x) => x.item === table.halls[0] && x.town === 1), false);
}

// --- a WON FIGHT is when the next mine is taken -------------------------------------------
//
// Reported: the night elf "rarely expands", and the chance it most visibly missed was straight
// after beating the other army. `ComputerPlusAi.victoryPass` notices (`PlusCtx.wonAt`); the plan
// then lifts the build's expansion clock and moves the expansion row up under the core army for
// `WON_EXPAND_WINDOW` — where the tech, the tier-up and the support rows can no longer starve it.
console.log("\n--- a won fight is when the next mine is taken ---");
for (const [race, table] of Object.entries(PLUS_RACES)) {
  const strategy = table.strategies[0];
  const standing = { [table.halls[0]]: 1, [table.altar]: 1, [table.barracks]: 1,
    ...(table.mineBuilding ? { [table.mineBuilding]: 1 } : {}) };
  const hall = table.mineBuilding ?? table.halls[0];
  // Before the build's own clock, with no fight won: no expansion row at all.
  const early = strategy.expandAt - 30;
  const quiet = recorder(table, strategy, PLUS_INSANE, { standing, clock: early, armyFood: 20 });
  buildPlan(quiet.ctx);
  check(`${race}: no expansion before its clock`, quiet.build.some((x) => x.kind === "expand"), false);
  // …the same moment, ten seconds after a won fight: the row is there, and HIGH.
  const won = recorder(table, strategy, PLUS_INSANE, { standing, clock: early, armyFood: 20, wonAt: early - 10 });
  buildPlan(won.ctx);
  const at = won.build.findIndex((x) => x.kind === "expand");
  check(`${race}: a won fight opens the expansion early`, at >= 0 && won.build[at].item === hall, true);
  check(`${race}: …as ONE row`, won.build.filter((x) => x.kind === "expand").length, 1);
  const tierAt = won.build.findIndex((x) => x.item === table.halls[1]);
  check(`${race}: …above the tier-up and the tech`, tierAt < 0 || at < tierAt, true);
  // …and not for ever: past the window the build's clock is back in charge.
  const stale = recorder(table, strategy, PLUS_INSANE, { standing, clock: early, armyFood: 20, wonAt: early - 200 });
  buildPlan(stale.ctx);
  check(`${race}: …and the window closes`, stale.build.some((x) => x.kind === "expand"), false);
  // …nor for a difficulty that never expands at all.
  const easy = recorder(table, strategy, PLUS_EASY, { standing, clock: early, armyFood: 20, wonAt: early - 10 });
  buildPlan(easy.ctx);
  check(`${race}: …and Easy still never expands`, easy.build.some((x) => x.kind === "expand"), false);
}

// --- at least one tower, on Normal and Insane ------------------------------------------------
//
// The developer: "for Normal and Insane difficulty, make the Computer+ AI get at least one tower".
// `towers` sits at the very bottom of the ladder and waits for `TOWER_CLOCK`, under every row that
// halts it; `firstTower` asks for the main's first one just under the tier-2 row once the second
// tier stands — and for the human, the Scout Tower's Arcane Tower.
console.log("\n--- at least one tower on Normal and Insane ---");
for (const [race, table] of Object.entries(PLUS_RACES)) {
  const strategy = table.strategies[0];
  const standing = { [table.halls[0]]: 1, [table.halls[1]]: 1, [table.altar]: 1, [table.barracks]: 1 };
  for (const [name, profile] of [["Normal", PLUS_NORMAL], ["Insane", PLUS_INSANE]]) {
    // Tier 2 standing, well before `TOWER_CLOCK`, nothing in the base.
    const r = recorder(table, strategy, profile, { standing, clock: 300, tier: 2, armyFood: 20 });
    buildPlan(r.ctx);
    const at = r.build.findIndex((x) => x.item === table.tower && x.town === 0);
    check(`${race} (${name}) asks for a ${table.tower} at tier 2`, at >= 0 && r.build[at].qty >= 1, true);
    const armyAt = r.build.findLastIndex((x) => x.kind === "unit" && x.item !== table.tower);
    check(`${race} (${name}): …above the bottom of the ladder`, at >= 0 && at < armyAt, true);
    // …not while the opening's gold is still the hero's, the army's and the Keep's.
    const t1 = recorder(table, strategy, profile, { standing: { ...standing, [table.halls[1]]: 0 }, clock: 300, tier: 1, armyFood: 20 });
    buildPlan(t1.ctx);
    check(`${race} (${name}): …and none at tier 1`, t1.build.some((x) => x.item === table.tower), false);
    // …nor while its own `Requires` is unmet — the row would halt the ladder for nothing.
    const barred = recorder(table, strategy, profile, { standing, clock: 300, tier: 2, armyFood: 20, meets: (id) => id !== table.tower });
    buildPlan(barred.ctx);
    check(`${race} (${name}): …nor before its Requires`, barred.build.some((x) => x.item === table.tower), false);
    if (table.towerUpgrades) {
      const up = table.towerUpgrades[0].id;
      const raised = recorder(table, strategy, profile, { standing: { ...standing, [table.tower]: 1 }, clock: 300, tier: 2, armyFood: 20 });
      buildPlan(raised.ctx);
      check(`${race} (${name}): the standing tower becomes a ${up}`, raised.build.some((x) => x.item === up && x.town === 0), true);
    }
  }
  const easy = recorder(table, strategy, PLUS_EASY, { standing, clock: 300, tier: 2, armyFood: 20 });
  buildPlan(easy.ctx);
  check(`${race} (Easy): no tower at all`, easy.build.some((x) => x.item === table.tower), false);
}

// --- a missing Town Portal is saved for below the opening ---------------------------------
//
// `PlusItems.portalSaving` hands the plan the scroll's price; the plan spends it as a RESERVE row
// (`AiPlayer.reserveGold`) — a row that builds nothing and never halts — directly under the
// Barracks, so the crews, the hall, the altar, the hero and the Barracks are never what waits, and
// ABOVE the core army and the rest of the workers: under them, an observed Insane match spent 2–5
// minutes with no scroll and the bank under 350, because their one-more-every-pass rows spent it
// first ("not making a big effort to always try to buy a scroll of town portal").
console.log("\n--- a missing Town Portal is saved for ---");
for (const [race, table] of Object.entries(PLUS_RACES)) {
  const standing = { [table.halls[0]]: 1, [table.altar]: 1, [table.barracks]: 1 };
  const r = recorder(table, table.strategies[0], PLUS_NORMAL, { standing, clock: 300, armyFood: 6, portalReserve: 350 });
  buildPlan(r.ctx);
  const at = r.build.findIndex((x) => x.kind === "reserve");
  check(`${race}: the scroll's price is held back`, at >= 0 && r.build[at].qty === 350, true);
  const crewAt = r.build.findIndex((x) => x.item === table.worker);
  check(`${race}: …below the crews and the barracks`,
    crewAt < at && r.build.findIndex((x) => x.item === table.barracks) < at, true);
  const soldierAt = r.build.findIndex((x) => x.kind === "unit" && x.item !== table.worker && table.units[x.item]);
  check(`${race}: …and above the core army`, soldierAt < 0 || soldierAt > at, true);
  const none = recorder(table, table.strategies[0], PLUS_NORMAL, { standing, clock: 300, armyFood: 6 });
  buildPlan(none.ctx);
  check(`${race}: …and nothing held with nothing to save for`, none.build.some((x) => x.kind === "reserve"), false);
}

// Nobody else has one, and the night elf's absence is the load-bearing half: an Entangled Gold
// Mine is what the `Aent` CAST creates, issued from the library layer both AIs share
// (`AiPlayer.entangleMines`, docs/night-elf.md), never something a build order asks for.
for (const [race, table] of Object.entries(PLUS_RACES)) {
  if (race === "undead") continue;
  check(`${race} builds nothing onto a mine`, table.mineBuilding, undefined);
}

// --- the supply row counts what the LOOP counts -------------------------------------------
//
// A relative row ("one more than I have") is only relative to the same number `startUnit` will
// compare it against, and `startUnit` compares against `TownCount` — the id with its UPGRADED
// forms folded in. One race's supply building upgrades, and it is the one whose supply building
// is also its TOWER: a Ziggurat becomes a **Spirit Tower** (`PlusRaceTable.tower` = `uzg1`) and
// goes on making its ten food. Asked of the plain Ziggurat alone, the row said "I have none,
// give me one"; `startUnit` folded the Spirit Towers back in, answered "you have three", and the
// undead never built another supply building for the rest of the match. A RAID is what brings it
// on, because `towers` fires the moment a town is threatened.
console.log("\n--- the supply row counts what the loop counts ---");
for (const [race, table] of Object.entries(PLUS_RACES)) {
  // Every supply building this race owns has been upgraded into its tower form (which is a
  // no-op for the three races whose tower is a separate building — they still hold at three).
  const upgraded = TOWN_COUNT_EQUIVALENTS[table.farm]?.[0] ?? table.farm;
  const r = recorder(table, table.strategies[0], PLUS_NORMAL, {
    standing: { [table.halls[0]]: 1, [upgraded]: 3 },
    foodUsed: 40, foodCap: 40, foodMade: { [table.farm]: 10 },
  });
  buildPlan(r.ctx);
  const row = r.build.find((x) => x.item === table.farm);
  check(`${race} asks for supply when it is food-blocked`, !!row, true);
  // The row has to out-ask what the loop already sees, or `startUnit` answers it for free.
  check(`${race} asks for MORE than TownCount already sees`,
    (row?.qty ?? 0) > r.ai.townCount(table.farm), true);
  // …and at the CEILING (100 in melee) another supply building makes nothing, so the row that
  // asked for one every pass would buy Farms for the rest of the match.
  const capped = recorder(table, table.strategies[0], PLUS_NORMAL, {
    standing: { [table.halls[0]]: 1, [upgraded]: 10 },
    foodUsed: 100, foodCap: 100, foodMade: { [table.farm]: 10 },
  });
  buildPlan(capped.ctx);
  check(`${race} asks for no supply at the food ceiling`, capped.build.some((x) => x.item === table.farm), false);
}

// --- the crews are the top of the ladder ------------------------------------------------
//
// Reported: "when its town gets raided/attacked and workers die, it doesn't replace them by
// producing new ones". The rows always ASKED — the crew target is absolute, so a dead miner
// makes it short on the very next pass — but they sat under two rows priced at a BUILDING, and
// `OneBuildLoop` returns at the first row it cannot afford. Both of those rows come due in
// exactly the situation this is about: a raid that razed the expansion's hall leaves a town of
// ours with a mine and no hall (`meleeTownHall`, 385 gold and up), and an undead one leaves an
// unhaunted rock (`mineBuildings`, 225 gold and 210 lumber). With the crews underneath them the
// halt is permanent by construction: the shortfall would be cleared with gold out of a mine
// that nobody is standing in.
//
// So: nothing whatever above the gold crew, and nothing but the gold crew above the forest — at
// EVERY difficulty, because a computer that plays with an empty mine is not an easier opponent,
// it is a broken one.
console.log("\n--- a raid is repaired from the mine up ---");
for (const [race, table] of Object.entries(PLUS_RACES)) {
  const chops = race !== "undead";
  for (const [name, profile] of [["easy", PLUS_EASY], ["normal", PLUS_NORMAL], ["insane", PLUS_INSANE]]) {
    const r = recorder(table, table.strategies[0], profile, {
      // A raided two-base player: the main standing, the expansion's hall razed, two workers
      // left of a crew of six, and the bank a raid leaves behind.
      standing: {
        [table.halls[0]]: 1, [table.barracks]: 1, [table.altar]: 1, [table.worker]: 2,
        ...(table.mineBuilding ? { [table.mineBuilding]: 1 } : {}),
      },
      towns: 2, hallless: [1], workerChops: chops, gold: 200, wood: 120, armyFood: 6, clock: 300,
    });
    buildPlan(r.ctx);
    check(`${race}/${name} asks for a worker before anything else`, r.build[0]?.item, table.worker);
    const worker = r.build.findIndex((x) => x.item === table.worker);
    const hall = r.build.findIndex((x) => x.item === table.halls[0]);
    check(`${race}/${name} replaces the miner before it rebuilds the razed hall`, hall > worker, true);
    // …and the forest is under nothing but the gold. For three races that is the same worker
    // row asked for again; for the undead it is the Ghoul, out of the Crypt (`table.barracks`).
    const lumber = chops
      ? worker
      : r.build.findIndex((x) => x.item === table.lumberUnit || x.item === table.barracks);
    check(`${race}/${name} crews the forest before the hall too`, lumber >= 0 && lumber < hall, true);
  }
}

// --- the forest floor -------------------------------------------------------------------
//
// `harvestGold` is cumulative and comes first, so five per mine before anybody chops left a
// player reduced to five workers with NO lumber income at all — and a lumber shortfall with no
// lumber income never shrinks, so the row it halts on halts the ladder for the rest of the match.
console.log("\n--- the forest is never left empty ---");
for (const [race, table] of Object.entries(PLUS_RACES)) {
  const chops = race !== "undead";
  // The undead's own main mine is HAUNTED from the first frame (`MeleeStartingUnitsUndead`
  // calls `BlightGoldMineForPlayerBJ`), and without it standing there is nothing for a crew to
  // kneel at — see plan.ts `mineWorkable`.
  const standing = table.mineBuilding ? { [table.mineBuilding]: 1 } : {};
  const dry = recorder(table, table.strategies[0], PLUS_NORMAL, { wood: 20, workerChops: chops, standing });
  harvestPlan(dry.ctx);
  check(`${race} crews the trees first when the bank is dry`, dry.harvest[0]?.res, chops ? "lumber" : "gold");

  const flush = recorder(table, table.strategies[0], PLUS_NORMAL, { wood: 800, workerChops: chops, standing });
  harvestPlan(flush.ctx);
  check(`${race} opens on the mine when it is not`, flush.harvest[0]?.res, "gold");
}

// --- …and an EXPANDED base does not swallow it -------------------------------------------
//
// The dry-bank floor above is a plaster; the interleave is the fix, and it is the game's own.
// All three chopping races write the same four lines (human.ai 623-626, orc.ai 628-631,
// elf.ai 688-691): `HarvestGold(T,4)`, `HarvestWood(0,1)`, `HarvestGold(T,1)`, `HarvestWood(0,1)`
// — the slices are cumulative, so that says *the fifth miner is worth less than the first
// lumberjack, and the second town's whole crew is worth less than the second lumberjack*.
//
// Written the other way round — five per mine, then everybody else in the trees, which is what
// this was — an expanded Computer+ chopped NOTHING: three towns is fifteen gold seats against an
// Insane profile's fourteen workers, so the trailing lumber slice swept up nobody at all.
//
// The UNDEAD is the exception and undead.ai says so too (647-652: every mine, and only then
// `HarvestWood(0,WG)`). There is nothing to interleave, because an Acolyte cannot chop — its
// gold is Acolytes at the Haunted Gold Mine and its lumber is Ghouls, so the two are not
// competing for the same bodies at all.
console.log("\n--- three towns still leave somebody in the forest ---");
for (const [race, table] of Object.entries(PLUS_RACES)) {
  const chops = race !== "undead";
  const standing = table.mineBuilding ? { [table.mineBuilding]: 1 } : {};
  const r = recorder(table, table.strategies[0], PLUS_NORMAL, { wood: 800, workerChops: chops, standing, towns: 3 });
  harvestPlan(r.ctx);
  const firstWood = r.harvest.findIndex((s) => s.res === "lumber");
  const secondTown = r.harvest.findIndex((s) => s.res === "gold" && s.town > 0);
  check(`${race} ${chops ? "chops before it crews the second mine" : "crews every mine before it chops"}`,
    chops ? firstWood >= 0 && firstWood < secondTown : firstWood > secondTown, true);
  // …and the main mine's crew is still five, split 4 + 1 the way the scripts split it.
  const main = r.harvest.filter((s) => s.res === "gold" && s.town === 0).reduce((n, s) => n + s.n, 0);
  check(`${race} still crews its main mine with five`, main, 5);
  // The trailing sweep is the LAST word either way: whatever is left over chops.
  check(`${race} sweeps the rest into the trees`, r.harvest[r.harvest.length - 1]?.res, "lumber");
}

// --- the army always asks for something --------------------------------------------------
//
// A budget spread thinly enough rounds every share to nothing, and a pass that can plainly build
// something then asks for nothing at all — the same empty field `buildableMix`'s own fallback
// exists to prevent, arrived at from the other side, and it starves the same food gates.
console.log("\n--- the human's Scout Towers become something ---");
{
  // Reported: "Computer+ AI for Human is not upgrading their scout towers to Arcane Towers and
  // Guard Towers". It asked for a Guard Tower alone, whose `Requires=hlum` a tier-1 base does
  // not meet, and never for the Arcane Tower that needs nothing (`PlusRaceTable.towerUpgrades`).
  const human = PLUS_RACES.human;
  const strategy = human.strategies[0];
  const rows = (r, id) => r.build.filter((x) => x.item === id);
  const towered = (profile, opts = {}) => {
    const r = recorder(human, strategy, profile, { standing: { htow: 1, hwtw: 2, hlum: 1, ...(opts.standing ?? {}) }, clock: 600, ...opts });
    buildPlan(r.ctx);
    return r;
  };
  // Two towers' worth of profile, so there is a "rest" for the Guard Tower to be: Normal's own
  // one tower is the Arcane Tower alone (checked below).
  const both = towered({ ...PLUS_NORMAL, towers: 2 });
  // `check` compares by identity, so the rows are read as `qty@town` strings.
  const at = (r, id) => rows(r, id).map((x) => `${x.qty}@${x.town}`).join(",");
  check("a Normal human with a Lumber Mill asks for an Arcane Tower at its base", at(both, "hatw"), "1@0");
  check("…and a Guard Tower", at(both, "hgtw"), "1@0");
  check("…after the Scout Towers themselves", both.build.findIndex((x) => x.item === "hwtw") < both.build.findIndex((x) => x.item === "hatw"), true);
  const one = towered(PLUS_NORMAL);
  check("a Normal human's one tower is the Arcane Tower", `${at(one, "hatw")}|${at(one, "hgtw")}`, "1@0|");
  const noMill = towered({ ...PLUS_NORMAL, towers: 2 }, { meets: (id) => id !== "hgtw" });
  check("without a Lumber Mill it still asks for the Arcane Tower", rows(noMill, "hatw").length, 1);
  check("…and not for the Guard Tower it cannot buy", rows(noMill, "hgtw").length, 0);
  const bare = towered(PLUS_NORMAL, { standing: { hwtw: 0 } });
  check("with no Scout Tower standing there is nothing to upgrade", rows(bare, "hatw").length + rows(bare, "hgtw").length, 0);
  const insane = towered(PLUS_INSANE);
  // Insane's ceiling is TWO towers in all (the developer's: "it should build at most 2"), so
  // the rest after the Arcane Tower is one Guard Tower.
  check("an Insane human makes the rest of its towers Guard Towers", at(insane, "hgtw"), "1@0");
  check("…and asks for no more than two towers at its base", at(insane, "hwtw"), "2@0");
  check("…and still one Arcane Tower", at(insane, "hatw"), "1@0");
  const easy = towered(PLUS_EASY);
  // …and two is the WHOLE MATCH's count, never a quota per town: with three towns the main
  // takes one, the first expansion the other, and the third none.
  const spread = towered(PLUS_INSANE, { towns: 3, mines: 3 });
  check("an Insane computer with three towns still asks for two towers in all",
    rows(spread, "hwtw").reduce((n, x) => n + x.qty, 0), 2);
  check("an easy human builds no towers at all", easy.build.some((x) => ["hwtw", "hatw", "hgtw"].includes(x.item)), false);
  const orc = recorder(PLUS_RACES.orc, PLUS_RACES.orc.strategies[0], PLUS_NORMAL, { standing: { ogre: 1, owtw: 2 }, clock: 600 });
  buildPlan(orc.ctx);
  check("an orc's Watch Tower is nothing's base", orc.build.filter((x) => x.item !== "owtw" && /tw$/.test(x.item)).length, 0);
}

console.log("\n--- a thin budget still asks for a body ---");
{
  const elf = PLUS_RACES.nightelf;
  const wide = { ...elf.strategies[0], id: "wide", mix: { earc: 1, esen: 1, edry: 1, ebal: 1 } };
  const standing = { [elf.halls[0]]: 1, [elf.barracks]: 1, edob: 1, eaoe: 1 };
  // Every unit fifty food apiece: every share rounds to zero however the weights fall.
  const r = recorder(elf, wide, PLUS_EASY, { standing, tier: 2, foodOf: () => 50 });
  buildPlan(r.ctx);
  const soldiers = r.build.filter((row) => elf.units[row.item]);
  check("a mix nobody can afford a whole body of still asks for one", soldiers.length > 0, true);
}

// --- a rifle opening does not fill its Blacksmith's build time with Footmen -----------------
//
// The developer: "when the Human Computer+ AI goes Paladin first, it should get mass riflemen,
// not footmen!" The Footman is the fallback while the Rifleman's Blacksmith is not standing, and
// the core army row asks for sixteen food of them every pass — so a rifle build used to bank
// eight Footmen while the Blacksmith went up. With the Blacksmith STARTED, the stopgap is two
// (plan.ts `FALLBACK_WHILE_TECHING`); with none begun it is the whole core army, because that
// is the deadlock the fallback breaks.
console.log("--- a rifle opening buys two Footmen while its Blacksmith goes up, not eight ---");
{
  const human = PLUS_RACES.human;
  const rifles = human.strategies.find((s) => s.id === "rifles");
  const standing = { [human.halls[0]]: 1, [human.barracks]: 1, [human.altar]: 1, [human.farm]: 3, hpea: 15, Hpal: 1, hbla: 1 };
  const footmen = (started) => {
    const r = recorder(human, rifles, PLUS_INSANE, { standing: started ? standing : { ...standing, hbla: 0 }, armyFood: 5, gold: 5000, wood: 5000 });
    const count = r.ai.count;
    r.ai.countDone = (id) => (id === "hbla" ? 0 : count(id)); // going up, not standing
    // The TARGET each army row is handed, before the recorder turns it into "one more".
    let asked = 0;
    const next = r.ai.setBuildNext;
    r.ai.setBuildNext = (qty, item) => { if (item === "hfoo") asked = Math.max(asked, qty); next(qty, item); };
    buildPlan(r.ctx);
    return asked;
  };
  check("Blacksmith under construction: at most two Footmen asked for", footmen(true) <= 2, true);
  check("…and with no Blacksmith begun the opening soldier is still there", footmen(false) > 2, true);
}

// ======================================================================================
//  Part two: ten minutes of economy. Needs the unpacked install (`pnpm data:extract`).
// ======================================================================================

const MERGED = join(REPO, "Warcraft III", "ExtractedData", "merged");
/** Where this edition's object tables live — the live paths, or RoC's `Melee_V0\` twins. */
const UNITS_DIR = EDITION === "roc" ? join(MERGED, "Melee_V0", "Units") : join(MERGED, "Units");
const BALANCE = join(UNITS_DIR, "UnitBalance.csv");
if (!existsSync(BALANCE)) {
  console.log("\n(skipping the economy run: no Warcraft III/ExtractedData — run `pnpm data:extract`)");
} else {
  runEconomy();
}

function runEconomy() {
  // --- the game's own numbers ------------------------------------------------------------
  const DATA = {};
  {
    const lines = readFileSync(BALANCE, "utf8").split(/\r?\n/);
    const split = (l) => {
      const out = []; let cell = "", quoted = false;
      for (const ch of l) {
        if (ch === '"') { quoted = !quoted; continue; }
        if (ch === "," && !quoted) { out.push(cell); cell = ""; continue; }
        cell += ch;
      }
      out.push(cell); return out;
    };
    const head = split(lines[0]); const at = {};
    head.forEach((n, i) => { at[n] = i; });
    const num = (s) => { const n = parseFloat(String(s).trim()); return Number.isFinite(n) ? n : 0 };
    for (const line of lines.slice(1)) {
      const c = split(line);
      if (!c[0]) continue;
      DATA[c[0].trim()] = {
        gold: num(c[at.goldcost]), lumber: num(c[at.lumbercost]),
        foodMade: num(c[at.fmade]), foodUsed: num(c[at.fused]),
        buildTime: num(c[at.bldtm]) || 20,
        isBuilding: String(c[at.isbldg]).trim() === "1",
        // `UnitBalance.type` — the same column docs/night-elf.md reads: an ANCIENT eats the wisp
        // that raises it, and no other night elf building does.
        ancient: /ancient/i.test(String(c[at.type] ?? "")),
      };
    }
  }
  const def = (id) => DATA[id];

  // --- the edition's tech tree, and the tables it can play ---------------------------------
  //
  // The `*Func.txt` profiles, read the way src/data/techtree.ts reads them: every section is a
  // tech node, and a list key that repeats inside a section means the union (`mergeRepeatedLists`).
  //
  // "Does this edition have `id`" is `PRODUCED` — is it named by some section's Trains, Builds,
  // Researches, Upgrade or Sellunits — which is what `TechRegistry.produces` answers and what
  // both AIs ask. It is NOT "is there a section for it": every unit in the game has a section
  // somewhere (art, tooltips, button position), so that test answers yes for the Blood Mage on
  // Reign of Chaos, and this test passed while the live game had no Orc Burrows and no Moon
  // Wells — their sections carry art and nothing else, so the engine's own node for them does
  // not exist and the AI dropped its supply row.
  const TECH = new Map();
  const PRODUCED = new Set();
  const MAKES = ["trains", "builds", "researches", "upgrade", "sellunits"];
  for (const file of require("node:fs").readdirSync(UNITS_DIR)) {
    if (!/Func\.txt$/i.test(file)) continue;
    let cur = null;
    for (const line of readFileSync(join(UNITS_DIR, file), "latin1").split(/\r?\n/)) {
      const head = /^\[([^\]]+)\]/.exec(line);
      if (head) {
        cur = TECH.get(head[1]) ?? { requires: [], builds: [] };
        TECH.set(head[1], cur);
        continue;
      }
      const kv = /^(Requires|Builds|Trains|Researches|Upgrade|Sellunits)=(.*)$/i.exec(line);
      if (!cur || !kv) continue;
      const key = kv[1].toLowerCase();
      const list = kv[2].split(",").map((x) => x.trim().replace(/^"|"$/g, "")).filter((x) => x && x !== "_" && x !== "-");
      if (key === "requires" || key === "builds") cur[key].push(...list);
      if (MAKES.includes(key)) for (const made of list) PRODUCED.add(made);
    }
  }
  const editionTech = {
    has: (id) => PRODUCED.has(id),
    requires: (id) => TECH.get(id)?.requires ?? [],
    builds: (id) => TECH.get(id)?.builds ?? [],
  };
  // The pieces a race cannot play WITHOUT, checked against the same question the AI asks. The
  // supply building is the one this exists for: dropped, the seat is food-blocked for the whole
  // match with its gold piling up, and every other check here still passes.
  for (const [race, table] of Object.entries(PLUS_RACES)) {
    const core = { worker: table.worker, supply: table.farm, altar: table.altar, hall: table.halls[0] };
    const gone = Object.entries(core).filter(([, id]) => id && !editionTech.has(id)).map(([what, id]) => `${what} ${id}`);
    check(`${race}: this edition makes its worker, supply, altar and hall`, gone.join(","), "");
  }
  const TABLES = Object.fromEntries(Object.entries(PLUS_RACES).map(([race, table]) =>
    [race, EDITION === "roc" ? tableForEdition(table, editionTech) : table]));
  console.log(`\n--- the ${EDITION === "roc" ? "Reign of Chaos" : "Frozen Throne"} tables ---`);
  for (const [race, table] of Object.entries(TABLES)) {
    // Every id a table can put in the build array has a row in this edition's data — the thing
    // `tableForEdition` is for. (The expansion's own tables pass this untouched.)
    const named = new Set([
      table.worker, ...table.halls, table.farm, table.altar, table.barracks, table.tower,
      ...(table.shop ? [table.shop] : []), ...(table.mineBuilding ? [table.mineBuilding] : []),
      ...table.heroes, ...Object.keys(table.units), ...Object.values(table.units).flatMap((r) => [r.from, ...(r.needs ?? [])]),
      ...table.support.map((r) => r.build), ...table.upgrades.flatMap((r) => [r.id, r.from]),
      ...(table.towerUpgrades ?? []).map((r) => r.id), ...(table.antiAir ? [table.antiAir.unit] : []),
      ...table.strategies.flatMap((st) => [...Object.keys(st.mix), ...(st.heroes ?? []), ...Object.keys(st.factories ?? {})]),
    ]);
    const missing = [...named].filter((id) => id && !editionTech.has(id));
    check(`${race}: every id the table names exists in this edition`, missing.join(","), "");
    check(`${race}: three or more heroes to draw from`, table.heroes.length >= 3, true);
    check(`${race}: every strategy still has an army`, table.strategies.every((st) => Object.keys(st.mix).length > 0), true);
    if (EDITION === "tft") {
      // …and on the expansion's data the projection is not a filter at all: nothing is dropped.
      const same = tableForEdition(PLUS_RACES[race], editionTech);
      check(`${race}: the Frozen Throne keeps every unit, hero and build`,
        [Object.keys(same.units).length, same.heroes.length, same.strategies.length, same.shop].join("/"),
        [Object.keys(table.units).length, table.heroes.length, table.strategies.length, table.shop].join("/"));
    }
    console.log(`      ${race.padEnd(9)} heroes=${table.heroes.join(",")} shop=${table.shop || "-"}`
      + ` antiAir=${table.antiAir?.unit ?? "-"} builds=${table.strategies.map((st) => st.id).join(",")}`);
  }
  if (EDITION === "roc") {
    // The RoC `Requires` that move a unit a tier later (races.ts `tableForEdition`).
    check("roc: the Wind Rider waits for the Fortress", TABLES.orc.units.owyv.tier, 3);
    check("roc: the Gargoyle waits for the Black Citadel", TABLES.undead.units.ugar.tier, 3);
    check("roc: the Glaive Thrower waits for the Tree of Ages", TABLES.nightelf.units.ebal.tier, 2);
    check("roc: the Chimaera Roost wants an Ancient of Wind", (TABLES.nightelf.units.echm.needs ?? []).includes("eaow"), true);
    check("roc: no race shop", Object.values(TABLES).every((t) => t.shop === ""), true);
  }

  // `TOWN_COUNT_EQUIVALENTS` for the halls, which is all this run needs of it: a Keep going up
  // over your Town Hall still means you have a hall.
  const EQUIV = {
    ogre: ["ostr", "ofrt"], ostr: ["ofrt"], ohun: ["otbk"],
    etol: ["etoa", "etoe"], etoa: ["etoe"],
    htow: ["hkee", "hcas"], hkee: ["hcas"], hpea: ["hmil"],
    unpl: ["unp1", "unp2"],
  };
  /** A tier is an UPGRADE of the hall you own — never a building a worker founds. */
  const UPGRADE_FROM = {
    ostr: "ogre", ofrt: "ostr", etoa: "etol", etoe: "etoa",
    hkee: "htow", hcas: "hkee", unp1: "unpl", unp2: "unp1",
  };

  // A gatherer's rates, off the harvest abilities (`Ahar`/`Ahrl`: ten to twenty a load, a swing
  // every 1.1–1.35 s, plus the walk). Close enough for a ten-minute economy; nothing here is
  // measuring the harvest itself.
  const GOLD_RATE = 2.0;
  const WOOD_RATE = 0.8;
  /** WC3 mines take five workers at a time. */
  const MINE_CREW = 5;
  /** `MELEE_STARTING_GOLD_V1` / `MELEE_STARTING_LUMBER_V1`. */
  const START_GOLD = 500;
  const START_LUMBER = 150;
  /** Seconds a razed building has to be back under way in. Not a tuning number — the fixture's
   *  own worst case is about half of it — but a bound that fails if a row stops being read. */
  const REBUILD_BY = 300;
  /** The computer creeps and skirmishes, so the army is not a monotonic thing. */
  const ATTRITION_EVERY = 90;
  const ATTRITION_SHARE = 0.25;

  function run(race, strategyId, profile, seconds, opts = {}) {
    // …as the seat plays it: an Insane seat's table has its `insaneTier` units moved
    // (`tableForDifficulty`, exactly as `ComputerPlusAi.add` applies it).
    const table = tableForDifficulty(TABLES[race], profile === PLUS_INSANE);
    const strategy = table.strategies.find((s) => s.id === strategyId);
    // The build's own POWER SPIKE building: the producer of the heaviest tier-2 unit in its mix
    // — the human's Arcane Sanctum, the orc's Spirit Lodge, the undead's Temple of the Damned.
    // Derived from the mix like everything else here; a build with no tier-2 unit has none.
    const spike = (() => {
      let best = null, w = 0;
      for (const [unit, weight] of Object.entries(strategy.mix)) {
        const row = table.units[unit];
        if (!row || row.tier !== 2 || weight <= w) continue;
        w = weight; best = row.from;
      }
      return best;
    })();
    const S = {
      t: 0, gold: START_GOLD, lumber: START_LUMBER,
      units: { [table.worker]: 5 },
      bldgs: [
        { type: table.halls[0], ready: true, finishAt: 0, job: null },
        // …and, for the undead, the Haunted Gold Mine a melee game STARTS with — Blizzard.j's
        // `MeleeStartingUnitsUndead` calls `BlightGoldMineForPlayerBJ`, so the first mine is
        // already haunted before anybody has built anything (docs/undead.md).
        ...(table.mineBuilding ? [{ type: table.mineBuilding, ready: true, finishAt: 0, job: null }] : []),
      ],
      mines: 1, freeMines: 1, research: {}, hold: new Set(),
      stallItem: "", stallBest: Infinity, stallPasses: 0, short: 0,
      halted: null, tierHaltsEarly: 0, passesEarly: 0,
      // WHEN the second hall finished, and when the build's own tier-2 producer did. "Reaches
      // tier 2 in ten minutes" is a deadlock test; these two are the TIMING one — the developer's
      // report is not that the human never tiers but that it tiers late, and late is only
      // visible on a clock.
      tier2At: Infinity, spikeAt: Infinity,
      // …and when the THIRD hall stood — the night elf's plan (races.ts `tier3Clock`).
      tier3At: Infinity,
      // …and when the FIRST expansion was founded (the row reached and paid for) — printed so a
      // race that "rarely expands" shows up as a column rather than as a feeling.
      expandAt: Infinity,
      // …and when the first TOWER stood (plan.ts `firstTower`): the race's tower or what it
      // becomes.
      towerAt: Infinity,
      // …and when the SECOND HERO was asked for (queued counts — an altar's queue is the
      // decision, plan.ts `tierTwoHero`).
      hero2At: Infinity,
      // …and the THIRD (plan.ts `tier3Hero`), which is legal only from the tier-3 hall.
      hero3At: Infinity,
    };
    const towerIds = [table.tower, ...(table.towerUpgrades ?? []).map((u) => u.id)];
    const alive = (id) => S.units[id] ?? 0;
    const of = (id) => S.bldgs.filter((b) => b.type === id);
    const jobs = () => S.bldgs.map((b) => b.job).filter(Boolean);
    const countRaw = (id) => alive(id) + of(id).length + jobs().filter((j) => j.id === id).length;
    const doneRaw = (id) => alive(id) + of(id).filter((b) => b.ready).length;
    const townCount = (id) => countRaw(id) + (EQUIV[id] ?? []).reduce((n, o) => n + countRaw(o), 0);
    const townCountDone = (id) => doneRaw(id) + (EQUIV[id] ?? []).reduce((n, o) => n + countRaw(o), 0);
    const producers = (id) => {
      if (id === table.worker) return table.halls;
      if (table.heroes.includes(id)) return [table.altar];
      return table.units[id] ? [table.units[id].from] : [];
    };

    let list = [];
    // A row naming an id this edition's BALANCE table has no price for — a Reign of Chaos table
    // that still asked for an Arcane Vault. Recorded and kept out of the list (it would read as a
    // free building), and checked empty below.
    const foreign = new Set();
    const known = (item) => {
      if (def(item)) return true;
      foreign.add(item);
      return false;
    };
    const ai = {
      heroId: (strategy.heroes ?? table.heroes)[0],
      heroId2: (strategy.heroes ?? table.heroes)[1],
      heroId3: (strategy.heroes ?? table.heroes)[2],
      initBuildArray: () => { list = [] },
      setBuildUnit: (q, item) => { if (q > 0 && known(item)) list.push({ type: "u", qty: q, item }) },
      setBuildNext: (q, item) => { if (countRaw(item) < q && known(item)) list.push({ type: "u", qty: doneRaw(item) + 1, item }) },
      setBuildUpgr: (lvl, item) => list.push({ type: "r", qty: lvl, item }),
      setBuildUpgrSaved: (lvl, item) => list.push({ type: "r", qty: lvl, item }),
      setBuildExpa: (q, item) => { if (known(item)) list.push({ type: "e", qty: q, item }) },
      reserveGold: (gold, wood = 0) => { if (gold > 0 || wood > 0) list.push({ type: "g", qty: gold, wood, item: "" }) },
      secondaryTown: (t, q, item) => { if (q > 0 && known(item)) list.push({ type: "u", qty: q, item }) },
      basicExpansion: (go, hall) => { if (go && townCount(hall) === townCountDone(hall)) ai.setBuildExpa(townCount(hall) + 1, hall) },
      meleeTownHall: () => {},
      // The MAIN's towers only: the run has one base, and `secondaryTown` here is priced against
      // the global count — an expansion's tower row would read the main's as its own. The main's
      // are what `firstTower` asks for, and paying for them is what keeps its timing honest.
      guardSecondary: (t, q, item) => { if (t === 0) ai.secondaryTown(t, q, item) },
      buildFactory: (item) => ai.setBuildUnit(1, item),
      count: countRaw, countDone: doneRaw, townCount, townCountDone, townCountTotal: () => S.mines,
      upgradeLevel: (id) => S.research[id] ?? 0,
      researchBegun: (id) => (S.research[id] ?? 0) > 0 || S.bldgs.some((b) => b.job?.kind === "research" && b.job.id === id),
      // One town's worth is the whole model here — the run has one base — so a per-town count
      // is the global one. What it is FOR is the undead's Haunted Gold Mine (plan.ts
      // `mineBuildings`), which must not be asked for twice.
      townCountTown: (id) => townCount(id),
      countAt: (id) => doneRaw(id),
      minesOwned: () => S.mines, goldOwned: () => 20000,
      foodUsed: () => Object.entries(S.units).reduce((n, [id, q]) => n + (def(id)?.foodUsed ?? 0) * q, 0)
        + jobs().filter((j) => j.kind === "unit").reduce((n, j) => n + (def(j.id)?.foodUsed ?? 0), 0),
      foodCap: () => Math.min(100, S.bldgs.filter((b) => b.ready).reduce((n, b) => n + (def(b.type)?.foodMade ?? 0), 0)),
      foodCeiling: () => 100,
      foodMade: (id) => def(id)?.foodMade ?? 0,
      gold: () => S.gold, wood: () => S.lumber,
      clearHarvestAI: () => {}, harvestGold: () => {}, harvestWood: () => {},
      townHasMine: () => true, townHasHall: () => true, townThreatened: () => false,
      townGuarded: () => null,
      // The id's own `Requires`, off this edition's Func.txt — a Keep met by a Castle.
      techMeets: (id) => editionTech.requires(id).every((r) => townCountDone(r) > 0),
      // The hero TIER (`Requires1=TWN2…` on every melee hero): the next hero waits on the hall
      // whose tier is one more than the heroes already bought — `AiPlayer.heroLegal`.
      heroLegal: () => {
        const owned = [ai.heroId, ai.heroId2, ai.heroId3].filter((h) => h && countRaw(h) > 0).length;
        return owned < 1 || ctx.tier > owned;
      },
    };
    const ctx = {
      ai, profile, table, strategy,
      enemy: { seen: 0, share: () => 0 },
      get clock() { return S.t },
      get armyFood() {
        let f = 0;
        for (const [id, q] of Object.entries(S.units)) { const d = def(id); if (d && !d.isBuilding && d.foodUsed > 1) f += d.foodUsed * q }
        for (const j of jobs()) if (j.kind === "unit") { const d = def(j.id); if (d && d.foodUsed > 1) f += d.foodUsed }
        return f;
      },
      get tier() { const [a, b, c] = table.halls; return doneRaw(c) ? 3 : doneRaw(b) ? 2 : doneRaw(a) ? 1 : 0 },
      threatened: false, workerChops: race !== "undead",
      // A fight WON at a fixed moment, when the fixture scripts one (`victoryPass` is the live
      // reading; here it is simply stated).
      wonAt: opts.wonAt,
      foodOf: (id) => def(id)?.foodUsed ?? 0,
      defOf: (id) => { const d = def(id); return d ? { goldCost: d.gold, lumberCost: d.lumber, foodUsed: d.foodUsed } : undefined },
    };

    /** `AiPlayer.rowCost` — a structure upgrade is charged the DIFFERENCE, off a STANDING
     *  source rather than an idle one. */
    function rowCost(id) {
      const d = def(id);
      const from = UPGRADE_FROM[id];
      if (d.isBuilding && from && of(from).some((b) => b.ready)) {
        const f = def(from);
        return { gold: Math.max(0, d.gold - f.gold), lumber: Math.max(0, d.lumber - f.lumber) };
      }
      return { gold: d.gold, lumber: d.lumber };
    }
    function pay(id) { const c = rowCost(id); S.gold -= c.gold; S.lumber -= c.lumber; }

    /** `AiPlayer.holdForUpgrades` — a building this pass means to upgrade takes no worker. */
    function holdForUpgrades() {
      const held = new Set();
      let saved = 0, savedWood = 0;
      for (const row of list) {
        if (row.type === "g") { saved += row.qty; savedWood += row.wood; continue }
        if (row.type !== "u") continue;
        const d = def(row.item);
        if (!d?.isBuilding || townCount(row.item) >= row.qty) continue;
        const from = UPGRADE_FROM[row.item];
        if (!from) continue;
        const src = of(from).filter((b) => b.ready);
        if (!src.length) continue;
        const c = rowCost(row.item);
        if (S.gold - saved < c.gold || S.lumber - savedWood < c.lumber) continue;
        for (const b of src) held.add(b);
      }
      return held;
    }

    function setProduce(qty, id) {
      const d = def(id);
      if (!d) return false;
      if (!d.isBuilding) {
        let made = 0;
        const from = producers(id);
        for (const b of S.bldgs) {
          if (made >= qty) break;
          if (!b.ready || b.job || !from.includes(b.type) || S.hold.has(b)) continue;
          b.job = { kind: "unit", id, finishAt: S.t + d.buildTime };
          pay(id); made++;
        }
        return made > 0;
      }
      const from = UPGRADE_FROM[id];
      if (from) {
        const b = of(from).find((x) => x.ready && !x.job);
        if (!b) return false; // a tier is an upgrade only: no worker founds one
        b.job = { kind: "tier", id, finishAt: S.t + d.buildTime };
        pay(id); return true;
      }
      if (alive(table.worker) < 1) return false;
      if (d.ancient) S.units[table.worker] = alive(table.worker) - 1;
      S.bldgs.push({ type: id, ready: false, finishAt: S.t + d.buildTime, job: null });
      pay(id); return true;
    }

    /** `AiPlayer.releaseStall`. */
    function releaseStall(item) {
      if (item !== S.stallItem) { S.stallItem = item; S.stallBest = S.short; S.stallPasses = 0; return false }
      if (S.short < S.stallBest) { S.stallBest = S.short; S.stallPasses = 0; return false }
      if (++S.stallPasses < 20) return false;
      S.stallPasses = 0; S.stallBest = Infinity; return true;
    }

    /** `AiPlayer.runBuildLoop`. */
    function loop() {
      let tg = S.gold, tw = S.lumber;
      S.hold = holdForUpgrades();
      let released = false;
      S.halted = null;
      for (const row of list) {
        // `AiPlayer.reserveGold`: a price held back from every row below, never a halt.
        if (row.type === "g") { tg -= row.qty; tw -= row.wood; continue }
        if (row.type === "r") {
          const have = S.research[row.item] ?? 0;
          if (have >= row.qty) continue;
          // …and not before the research's own `Requires` (Web waits for Halls of the Dead,
          // `[Ruwb] Requires=ugrv,unp1`): the sim refuses it, so the model must not spend on it.
          if (!ai.techMeets(row.item)) continue;
          const cost = { gold: 100 + 50 * have, lumber: 100 + 50 * have }; // flat: not what this measures
          if (tg < cost.gold || tw < cost.lumber) continue;
          const src = (table.upgrades.find((u) => u.id === row.item) ?? {}).from;
          const b = S.bldgs.find((x) => x.ready && !x.job && x.type === src);
          if (!b) continue;
          b.job = { kind: "research", id: row.item, level: have + 1, finishAt: S.t + 60 };
          tg -= cost.gold; tw -= cost.lumber; S.gold -= cost.gold; S.lumber -= cost.lumber;
          continue;
        }
        const have = townCount(row.item);
        if (have >= row.qty) continue;
        const need = row.qty - have;
        const c = rowCost(row.item);
        let afford = c.gold === 0 ? need : Math.floor(tg / c.gold);
        if (afford > need) afford = need;
        const wood = c.lumber === 0 ? need : Math.floor(tw / c.lumber);
        if (wood < afford) afford = wood;
        if (afford < 1) {
          S.short = Math.max(0, c.gold * need - tg) + Math.max(0, c.lumber * need - tw);
          S.halted = row.item;
          if (released || !releaseStall(row.item)) return;
          released = true;
          continue;
        }
        tg = Math.max(0, tg - c.gold * need);
        tw = Math.max(0, tw - c.lumber * need);
        if (row.type === "e") {
          if (S.freeMines > 0 && setProduce(1, row.item)) {
            S.freeMines--; S.mines++;
            if (S.expandAt === Infinity) S.expandAt = S.t;
          }
          continue;
        }
        setProduce(afford, row.item);
      }
      S.stallItem = ""; S.stallBest = Infinity; S.stallPasses = 0;
    }

    const DT = 0.25;
    let nextPass = 0;
    let nextKill = ATTRITION_EVERY;
    // THE RAID: at `raze.at`, every building of these types is gone. `back` then records how
    // long each took to be ORDERED again (a building under construction counts — the decision
    // is what is under test, not the build time).
    let razeDue = opts.raze ? opts.raze.at : Infinity;
    let razedAt = 0;
    const back = {};
    while (S.t < seconds) {
      const workers = alive(table.worker);
      const miners = Math.min(MINE_CREW * S.mines, workers);
      S.gold += miners * GOLD_RATE * DT;
      // …and the undead's lumber, which is a GHOUL and not a worker (`lumberCrew`'s third).
      const ghouls = table.lumberUnit ? alive(table.lumberUnit) : 0;
      // Two thirds of them while a rushed tier 3 is unpaid (index.ts `LUMBER_SHARE_RUSH`).
      const rushing = profile.tier3Rush && !doneRaw(table.halls[2]) && doneRaw(table.halls[1]) > 0 && countRaw(table.halls[2]) < 1;
      const axes = Math.max(0, workers - miners) + (ghouls ? Math.max(2, Math.floor(ghouls * (rushing ? 2 : 1) / 3)) : 0);
      S.lumber += axes * WOOD_RATE * DT;
      for (const b of S.bldgs) {
        if (!b.ready && S.t >= b.finishAt) b.ready = true;
        if (b.job && S.t >= b.job.finishAt) {
          if (b.job.kind === "unit") S.units[b.job.id] = alive(b.job.id) + 1;
          else if (b.job.kind === "research") S.research[b.job.id] = b.job.level;
          else b.type = b.job.id;
          b.job = null;
        }
      }
      if (S.t >= razeDue) {
        razeDue = Infinity;
        razedAt = S.t;
        for (const type of opts.raze.types) {
          S.bldgs = S.bldgs.filter((b) => b.type !== type);
          back[type] = Infinity;
        }
      }
      for (const type of Object.keys(back)) {
        if (back[type] === Infinity && countRaw(type) > 0) back[type] = Math.round(S.t - razedAt);
      }
      if (S.t >= nextKill) {
        nextKill = S.t + ATTRITION_EVERY;
        for (const [id, q] of Object.entries(S.units)) {
          const d = def(id);
          if (!d || d.foodUsed <= 1 || d.foodUsed >= 5) continue; // heroes come back; workers are not the army
          S.units[id] = Math.max(0, q - Math.floor(q * ATTRITION_SHARE));
        }
      }
      if (S.t >= nextPass) {
        nextPass = S.t + profile.buildPeriod;
        harvestPlan(ctx);
        buildPlan(ctx);
        loop();
        // …and how often the OPENING stopped at the tier row, which is the mispriced-upgrade
        // fault's own signature: a hall the AI could always have afforded to upgrade, read as
        // a hall it had to found from nothing.
        if (S.t < 150) { S.passesEarly++; if (S.halted === table.halls[1]) S.tierHaltsEarly++ }
        // `OW3_TRACE=race/build` prints the Insane run's bank, army and build list every ten
        // seconds — what the ladder was saving for, and which row it halted on.
        if (process.env.OW3_TRACE === `${race}/${strategyId}` && profile === PLUS_INSANE && !opts.wonAt && Math.round(S.t) % 10 === 0) {
          console.log(`  t=${Math.round(S.t)} gold=${Math.round(S.gold)} wood=${Math.round(S.lumber)} army=${ctx.armyFood} tier=${ctx.tier} halted=${S.halted} list=${list.map((r) => r.item + ":" + r.qty).join(" ")}`);
        }
      }
      if (S.tier2At === Infinity && doneRaw(table.halls[1]) > 0) S.tier2At = S.t;
      if (S.tier3At === Infinity && doneRaw(table.halls[2]) > 0) S.tier3At = S.t;
      if (S.spikeAt === Infinity && spike && doneRaw(spike) > 0) S.spikeAt = S.t;
      if (S.towerAt === Infinity && towerIds.some((id) => doneRaw(id) > 0)) S.towerAt = S.t;
      if (S.hero2At === Infinity && ai.heroId2 && countRaw(ai.heroId2) > 0) S.hero2At = S.t;
      if (S.hero3At === Infinity && ai.heroId3 && countRaw(ai.heroId3) > 0) S.hero3At = S.t;
      S.t += DT;
    }
    return {
      tier: ctx.tier, armyFood: ctx.armyFood, gold: Math.round(S.gold),
      lumber: Math.round(S.lumber), workers: alive(table.worker),
      producers: of(table.barracks).length,
      // THE SECOND HERO, which at tier 2 is a row of its own above the expansion
      // (plus/plan.ts `tierTwoHero`). Counted as "asked for" rather than "standing" for the
      // same reason the raze half counts an ordered building: the DECISION is what is under
      // test, and an altar's queue is 55 seconds long.
      heroes: [ctx.ai.heroId, ctx.ai.heroId2].filter((id) => id && ai.count(id) > 0).length,
      // The race's artillery, asked for or standing (plus/plan.ts `siegeLine`).
      siege: table.siegeUnit ? ai.count(table.siegeUnit) : 0,
      tierHaltShare: S.tierHaltsEarly / Math.max(1, S.passesEarly),
      tier2At: Math.round(S.tier2At), tier3At: Math.round(S.tier3At), hero2At: Math.round(S.hero2At), hero3At: Math.round(S.hero3At), spike, spikeAt: Math.round(S.spikeAt),
      expandAt: Math.round(S.expandAt),
      towerAt: Math.round(S.towerAt),
      back,
      foodCap: ai.foodCap(), foodUsed: ai.foodUsed(),
      foreign: [...foreign],
    };
  }

  // --- and the same run with the base RAZED halfway through -----------------------------
  //
  // "Check that the AI actually rebuilds its farms/supply, army buildings and shop when they
  // get destroyed." Every one of those rows is an ABSOLUTE ask — `setBuildUnit(1, barracks)`,
  // `setBuildUnit(1, shop)`, one support building of each kind — so a razed building makes its
  // row short again on the next pass and nothing else is needed to notice. What this pins is
  // that the rows are still READ once the base is a ruin: they sit at different depths in the
  // ladder, and a rebuild is exactly when several expensive rows come due at once.
  //
  // The supply row is the one that is not absolute (it is "one more than I have", because how
  // much supply a player wants depends on the army), and it is therefore the one that can go
  // wrong quietly — see the Spirit Tower fixture in part one.
  console.log("\n--- a razed base is rebuilt ---");
  for (const [race, table] of Object.entries(TABLES)) {
    const types = [table.farm, table.barracks, table.shop, table.altar, table.support[0].build].filter(Boolean);
    const r = run(race, table.strategies[0].id, PLUS_NORMAL, 900, { raze: { at: 300, types } });
    const worst = Math.max(...types.map((t) => r.back[t]));
    check(`${race} rebuilds every razed building`, types.every((t) => r.back[t] < REBUILD_BY), true);
    // …and is not left food-blocked by the farms it lost.
    check(`${race} is not left food-blocked`, r.foodUsed < r.foodCap, true);
    console.log(`      ${race.padEnd(9)} slowest ${String(worst).padStart(3)}s `
      + types.map((t) => `${t}=${r.back[t]}s`).join(" "));
  }

  // --- …and a WON FIGHT at four minutes brings the first expansion forward ----------------
  //
  // The live reading (`victoryPass`) is stated here as a moment: a fight won at 4:00. Printed per
  // race and build against the same run with no fight, which is the before/after of plan.ts
  // `wonExpansion` — and pinned only as "never LATER than without it".
  console.log("\n--- a fight won at 4:00 brings the first expansion forward ---");
  for (const [race, table] of Object.entries(TABLES)) {
    for (const s of table.strategies) {
      const [name, profile] = ["NORM", PLUS_NORMAL];
      if (s.tier > profile.techTier || s.replaces) continue; // an Insane-only build — see below
      const base = run(race, s.id, profile, 900);
      const won = run(race, s.id, profile, 900, { wonAt: 240 });
      console.log(`      ${name} ${(race + "/" + s.id).padEnd(22)} expand@${String(base.expandAt).padStart(4)}s`
        + ` → won@240: expand@${String(won.expandAt).padStart(4)}s  tier2@${base.tier2At}→${won.tier2At}s`);
      check(`${race}/${s.id}: a won fight never makes the expansion LATER`, won.expandAt <= base.expandAt, true);
    }
  }

  // --- the night elf's TIER 3 on its clock (races.ts `tier3Clock`, plan.ts `tier3Due`) ------
  //
  // Reported: an Insane night elf reached tier 3 at 16–17 minutes, having bought most of the
  // Hunter's Hall's upgrades first, "while this should be its PRIMARY goal … at 10-12 minutes".
  // Before the clock the Tree of Eternity row sat under the tech, the upgrades, the siege, the
  // expansion and the third hero, and on this fixture's (fight-free) economy it stood at
  // 13:07–19:24 across the five Insane builds. Normal runs the same plan `tier3Delay` later.
  console.log("\n--- the night elf's tier 3 comes on its clock ---");
  for (const s of TABLES.nightelf.strategies) {
    if (s.weight <= 0 || s.replaces) continue; // grown into, never opened on
    const insane = run("nightelf", s.id, PLUS_INSANE, 900);
    const normal = run("nightelf", s.id, PLUS_NORMAL, 1100);
    console.log(`      nightelf/${s.id.padEnd(11)} INSA tier3@${String(insane.tier3At).padStart(4)}s`
      + `  NORM tier3@${String(normal.tier3At).padStart(4)}s`);
    // Twelve minutes for the builds that open at tier 1 or 2; the Chimaera build opens on its
    // tier-3 army, so its tier 2 is spent on a Roost's worth of support and it gets 13.
    check(`nightelf/${s.id} (Insane) has its Tree of Eternity by ${s.tier >= 3 ? 13 : 12} minutes`,
      insane.tier3At <= (s.tier >= 3 ? 780 : 720), true);
    // Normal is PRINTED and not pinned: its clock is three minutes later, but a 17-food army
    // leaves gold over at the bottom of the ladder, where the ordinary tier-3 row can buy the
    // hall sooner than the clock does (the Chimaera build did, at 672 s, before the clock).
  }

  // --- EVERY race's tier 3, on Insane (profile.ts `tier3Rush`, plan.ts `tier3Due`) ----------
  //
  // The developer's: "the Computer+ AI (Insane) must ALWAYS try to reach tier 3 as fast as
  // possible" — Knights, Gryphon Riders and Inner Fire for the human, Berserkers, Bloodlust and
  // Taurens for the orc, Abominations for the undead, the bears for the night elf. Before the
  // rush the tier-3 hall was asked for out of what the bottom of the ladder had left, and on this
  // fixture's fight-free economy it stood at 11:25 for the night elf (its own clock) and, for
  // the other three races, 12½–13 minutes for three builds and not inside fifteen for the other
  // thirteen. With the rush: human 9:29–9:31, orc 9:12–10:04, night elf 9:23–9:30, undead
  // 10:46–12:09 (its Black Citadel is 230 lumber, and its lumber is Ghouls — see
  // index.ts `LUMBER_SHARE_RUSH`).
  //
  // What is PINNED is the rush itself — the third hall standing within five and a half minutes
  // of the second (a save and a 140 s upgrade) — rather than a clock: when tier 2 lands is the
  // tier-2 clock's business, and a build that holds it back on purpose (the Head Hunter rush,
  // the fast expand) gets the same rush from its later Keep.
  console.log("\n--- Insane races rush their tier 3 ---");
  for (const [race, table] of Object.entries(TABLES)) {
    for (const s of table.strategies) {
      if (s.weight <= 0 && !s.replaces) continue; // grown into, never opened on
      const insane = run(race, s.id, PLUS_INSANE, 900);
      console.log(`      ${(race + "/" + s.id).padEnd(24)} INSA tier2@${String(insane.tier2At).padStart(4)}s tier3@${String(insane.tier3At).padStart(4)}s army=${insane.armyFood}`);
      // A build that names its OWN tier-3 clock (the orc's two-Beastiary builds) is measured from
      // that clock instead: the rush is held to it on purpose (plus/plan.ts `tier3Held`).
      if (s.tier3Clock !== undefined) {
        check(`${race}/${s.id} (Insane) does not buy its tier-3 hall before its own clock`, insane.tier3At >= s.tier3Clock, true);
        // Five minutes, not four: the orc's tier-2 ARMY (four Raiders, a Kodo, Head Hunters — the
        // `lead` rows of its tier-2 builds) is bought before the Fortress now, as it should be.
        // Measured here: 13:01–14:15 for the two two-Beastiary builds.
        check(`${race}/${s.id} (Insane) stands its tier-3 hall within 5 minutes of that clock`,
          insane.tier3At - Math.max(s.tier3Clock, insane.tier2At) <= 300, true);
        continue;
      }
      // …and one that names a CONDITION (`tier3After`) from the latest it may wait for it
      // (plan.ts `TIER3_AFTER_LATEST`, 600 s). Measured: 13:08–14:57 for the orc's standard
      // plans, which before this skipped their tier-2 army altogether for a 9:00 Fortress.
      if (s.tier3After !== undefined) {
        check(`${race}/${s.id} (Insane) stands its tier-3 hall within 5.5 minutes of its tier-3 cutoff`,
          insane.tier3At - Math.max(600, insane.tier2At) <= 330, true);
        continue;
      }
      check(`${race}/${s.id} (Insane) stands its tier-3 hall within 5.5 minutes of its tier 2`,
        insane.tier3At - insane.tier2At <= 330, true);
    }
  }
  // …and Normal does NOT rush: it still buys the hall out of what the ladder leaves.
  check("human/rifles (Normal) does not rush its tier 3",
    run("human", "rifles", PLUS_NORMAL, 900).tier3At > run("human", "rifles", PLUS_INSANE, 900).tier3At, true);

  // --- …and twenty minutes of INSANE, for the third hero -----------------------------------
  //
  // The third hero is legal only from the tier-3 hall, so its timing is a tier-3 fact and needs a
  // longer run than the ten minutes below. Pinned as "asked for within a minute of the hall"
  // (plan.ts `tier3Hero` saves for it while the hall goes up, and `tier3Banked` puts it above the
  // army; the orc's Berserker Upgrade and Master Training come first by design, `tier3First`).
  console.log("\n--- twenty minutes of Insane: the third hero ---");
  for (const [race, table] of Object.entries(TABLES)) {
    for (const s of table.strategies) {
      if (s.weight === 0 && !s.replaces) continue; // a grown-into build is measured through its parent
      const r = run(race, s.id, PLUS_INSANE, 1200);
      console.log(`      INSA ${(race + "/" + s.id).padEnd(22)} tier=${r.tier} tier3@${String(r.tier3At).padStart(4)}s hero3@${String(r.hero3At).padStart(4)}s`);
      if (r.tier < 3) continue;
      check(`${race}/${s.id} (Insane) asks for its third hero within 60s of tier 3`, r.hero3At - r.tier3At <= 60, true);
      check(`${race}/${s.id} (Insane) …and not before the hall that makes it legal`, r.hero3At >= r.tier3At, true);
    }
  }

  console.log("\n--- ten minutes of build ladder ---");
  for (const [race, table] of Object.entries(TABLES)) {
    for (const s of table.strategies) {
      for (const [name, profile] of [["EASY", PLUS_EASY], ["NORM", PLUS_NORMAL], ["INSA", PLUS_INSANE]]) {
        if (s.tier > profile.techTier) continue;
        // An INSANE-ONLY build (`PlusStrategy.replaces` — the orc's Head Hunter rush, the undead's
        // fast expand) is never rolled at the other two rungs, so it is only measured at its own.
        if (s.replaces && profile !== PLUS_INSANE) continue;
        const r = run(race, s.id, profile, 600);
        console.log(`      ${name} ${(race + "/" + s.id).padEnd(22)} tier=${r.tier} army=${String(r.armyFood).padStart(3)}`
          + ` ${table.barracks}x${r.producers} workers=${String(r.workers).padStart(2)}`
          + ` gold=${String(r.gold).padStart(4)} lumber=${String(r.lumber).padStart(4)}`
          + ` tier2@${String(r.tier2At).padStart(3)}s`
          + ` hero2@${String(r.hero2At).padStart(3)}s`
          + (r.spike ? ` ${r.spike}@${String(r.spikeAt).padStart(3)}s` : "")
          + ` siege=${r.siege}`
          + ` expand@${String(r.expandAt).padStart(3)}s`
          + ` tower@${String(r.towerAt).padStart(3)}s`
          + ` openingStuckOnTier=${Math.round(r.tierHaltShare * 100)}%`);
        check(`${EDITION} ${name} ${race}/${s.id} asks for nothing this edition lacks`, r.foreign.join(","), "");
        // THE SECOND HERO WITH THE KEEP (plan.ts `tierTwoHero`): "Computer+ AI (Insane) being
        // training their second hero VERY late after getting tier 2". Saved for while the hall goes
        // up, so it is asked for the pass the Keep lands. Measured 0–16s after the fix; it was
        // 60–150s, and three Insane builds never asked for it inside the ten minutes.
        if (profile === PLUS_INSANE && r.tier >= 2) check(`${race}/${s.id} (Insane) asks for its second hero within 30s of tier 2`,
          r.hero2At - r.tier2At <= 30, true);
        if (s.replaces) {
          // …and pinned on ITS terms: the tier-up is held to the build's own clock and no sooner
          // (plan.ts `tier2`), it still arrives inside the ten minutes, and the gold the hall was
          // not given went into an army.
          check(`${race}/${s.id} (Insane) holds its tier-up to its own clock`, r.tier2At >= s.tier2Clock, true);
          check(`${race}/${s.id} (Insane) reaches tier 2 in ten minutes`, r.tier >= 2, true);
          check(`${race}/${s.id} (Insane) fields an army`, r.armyFood >= 20, true);
          continue;
        }
        if (name !== "NORM") continue;
        // A NORMAL computer that is not stuck reaches its second tier and fields a real army.
        // The bar is deliberately well under what the fixed plan actually manages (24–37 food):
        // what is pinned is "the ladder kept being read", not a tuning number.
        check(`${race}/${s.id} reaches tier 2 in ten minutes`, r.tier >= 2, true);
        // …and reaches it on a CLOCK, which is the other half of the report and the half a
        // deadlock test cannot see: "the Computer+ Human seems to be delaying its tier 2 quite a
        // lot". The bar is deliberately loose against what the fixed plan manages (336-430s
        // across the four races) — what is pinned is that the tier row is being SAVED for rather
        // than out-bid every pass by the core-army row above it (plan.ts `coreArmy`).
        check(`${race}/${s.id} reaches tier 2 inside eight minutes`, r.tier2At <= 480, true);
        check(`${race}/${s.id} fields an army`, r.armyFood >= 20, true);
        // …and is not sitting on money it never found anything to do with.
        check(`${race}/${s.id} spends what it earns`, r.gold < 2000, true);
        // The tier row halting most of the opening was the mispriced-upgrade fault's signature
        // — the ladder saving 700/375 for something it would have been charged 315/190 for,
        // with the Barracks, the tech and the army rows all underneath it.
        check(`${race}/${s.id} does not spend its opening stuck on the tier row`, r.tierHaltShare < 0.3, true);
        // …AND IT BUYS ITS SECOND HERO ONCE THE KEEP IS UP. `PLUS_NORMAL.heroes` is 2 and every
        // one of these runs reaches tier 2, so by ten minutes both should have been asked for —
        // see `tierTwoHero`, which is the row that made this true: below the expansion, the
        // second hero was reached only in the moments the AI happened to be rich.
        check(`${race}/${s.id} has both its heroes by ten minutes`, r.heroes, 2);
        // AT LEAST ONE TOWER (plan.ts `firstTower`). Twelve minutes rather than ten for the two
        // undead tier-3 builds, whose lumber goes on the Slaughterhouse and the Boneyard first
        // and whose Spirit Tower lands at about eleven.
        check(`${race}/${s.id} has a tower by twelve minutes`,
          r.towerAt < 600 || run(race, s.id, profile, 720).towerAt < 720, true);
        // …AND, FOR THE HUMAN, THE BUILD'S OWN TIER-2 PRODUCER IS STANDING. A Keep with no
        // Arcane Sanctum behind it has bought the human nothing: the Priests and Sorceresses are
        // the whole reason the race tiers at all (races.ts `tier2Clock`), and reaching the hall
        // sooner is only worth measuring if the spike follows it.
        //
        // Asked of the human alone because it is the human this pins. The column is PRINTED for
        // all four, and it shows a separate fault that is not this one's to fix: three undead
        // builds never stand up their Temple of the Damned or Slaughterhouse at all, on 830 gold
        // and 73 lumber — an undead LUMBER problem (six Acolytes, and Ghouls that are the army
        // as well as the axes), not a tier-2 one.
        if (race === "human") check(`${race}/${s.id} has its Arcane Sanctum by ten minutes`,
          r.spikeAt <= 600, true);
      }
    }
  }
}

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
