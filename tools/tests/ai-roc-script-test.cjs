// Reign of Chaos's OWN melee AI (src/ai/roc/, docs/melee-ai.md "Reign of Chaos").
//
// Before this the RoC edition seated the EXPANSION's four scripts with the missing units
// filtered out — which played the expansion's strategy on RoC's tech tree, not the one RoC's
// own `Melee_V0\Scripts\*.ai` play. What is pinned here is that the edition picks the right
// file, and the handful of rules those files have that the expansion's do not:
//
//   · `FoodPool` — the army is a FOOD budget spent on two types, the strong one once allowed;
//   · human.ai's `startup` latch — the opening holds at Footmen until five stand, and never
//     again once it has let go;
//   · `AwaitMeleeHeroes` and the waits in each `setup_force` (heroes, then a front line);
//   · undead.ai's ghoul waves — four, then five, then everything past the ones kept chopping;
//   · `major_ok` in place of `force_level`'s creep window.
//
// The world is a stub: units on a map, a bank. No install data needed.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { AiPlayer } = require(join(REPO, ".sim-build", "src", "ai", "aiPlayer.js"));
const { MeleeAi } = require(join(REPO, ".sim-build", "src", "ai", "index.js"));
const { ROC_SCRIPTS } = require(join(REPO, ".sim-build", "src", "ai", "roc", "index.js"));
const { HUMAN_AI } = require(join(REPO, ".sim-build", "src", "ai", "human.js"));
const { setEdition } = require(join(REPO, ".sim-build", "src", "data", "edition.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

/** A seat for player 0 over a stub world. `units` is a list of [typeId, count, opts?]. */
function seat(race, units, { gold = 500, wood = 500, difficulty = 1 } = {}) {
  const world = {
    units: new Map(),
    mines: new Map(),
    nearestMine: () => null,
    stashOf: () => ({ gold, lumber: wood }),
    pendingTrained: () => [],
    fallenHeroesOf: () => [],
    normalFormOf: (u) => u.typeId,
  };
  const host = {
    world,
    registry: { get: () => undefined },
    tech: { get: () => undefined },
    execute: () => true,
  };
  const ai = new AiPlayer(0, race, difficulty, host, 0, 0, 1);
  ai.heroId = units.hero ?? "";
  ai.heroId2 = units.hero2 ?? "";
  const put = (list) => {
    world.units.clear();
    let id = 1;
    for (const [typeId, n, opts] of list) {
      for (let i = 0; i < n; i++) {
        world.units.set(id, { id, owner: 0, typeId, hp: 100, maxHp: 100, x: 0, y: 0, orderQueue: [], ...(opts ?? {}) });
        id++;
      }
    }
    ai.refresh();
  };
  put(units.list ?? []);
  return { ai, put, setStash: (g, w) => { gold = g; wood = w; } };
}
const rows = (ai) => ai.buildList.map((r) => `${r.qty}${r.item}`);

// ======================================================================================
//  The edition picks the file
// ======================================================================================
{
  const host = {
    world: { units: new Map(), mines: new Map(), nearestMine: () => null },
    abilities: { get: () => undefined },
  };
  setEdition("roc");
  const roc = new MeleeAi(host);
  roc.add(0, "human", 1, 0, 0, 1);
  roc.add(1, "undead", 1, 0, 0, 1);
  check("RoC: a human seat runs Melee_V0\\Scripts\\human.ai", roc.brains[0].script === ROC_SCRIPTS.human, true);
  check("RoC: an undead seat runs Melee_V0\\Scripts\\undead.ai", roc.brains[1].script === ROC_SCRIPTS.undead, true);
  check("RoC: the hero pool is three (no Blood Mage)", [roc.brains[0].ai.heroId, roc.brains[0].ai.heroId2, roc.brains[0].ai.heroId3].includes("Hblm"), false);
  setEdition("tft");
  const tft = new MeleeAi(host);
  tft.add(0, "human", 1, 0, 0, 1);
  check("TFT: a human seat still runs Scripts\\human.ai", tft.brains[0].script === HUMAN_AI, true);
}

// ======================================================================================
//  FoodPool (common.ai 1193)
// ======================================================================================
{
  const { ai, put } = seat("orc", { list: [] });
  ai.initBuildArray();
  ai.foodPool(12, true, "ogru", 3, false, "orai", 3);
  check("FoodPool weak: 12 food of Grunts is four", rows(ai), ["4ogru"]);
  put([["orai", 2]]);
  ai.initBuildArray();
  ai.foodPool(12, true, "ogru", 3, false, "orai", 3);
  check("…less the Raiders' share already standing", rows(ai), ["2ogru"]);
  put([["ogru", 2]]);
  ai.initBuildArray();
  ai.foodPool(12, true, "ogru", 3, true, "orai", 3);
  check("FoodPool strong: the Raiders take what the Grunts leave", rows(ai), ["2orai"]);
  put([["ogru", 5]]);
  ai.initBuildArray();
  ai.foodPool(12, true, "ogru", 3, true, "orai", 3);
  check("…and a pool already spent asks for nothing", rows(ai), []);
}

// ======================================================================================
//  human.ai's `startup` latch (Melee_V0\Scripts\human.ai 436–441)
// ======================================================================================
{
  const human = ROC_SCRIPTS.human;
  const { ai, put } = seat("human", { hero: "Hpal", list: [["htow", 1], ["hfoo", 2]] });
  human.buildSequence(ai);
  const opening = rows(ai);
  check("the opening stops at ten food of Footmen", opening[opening.length - 1], "5hfoo");
  check("…with no Blacksmith yet", opening.includes("1hbla"), false);
  put([["htow", 1], ["hfoo", 5]]);
  human.buildSequence(ai);
  check("five Footmen let the build go on to the Blacksmith", rows(ai).includes("1hbla"), true);
  put([["htow", 1], ["hfoo", 1]]);
  human.buildSequence(ai);
  check("…and losing them does not close it again", rows(ai).includes("1hbla"), true);
}

// ======================================================================================
//  The wave gates
// ======================================================================================
{
  const human = ROC_SCRIPTS.human;
  const { ai, put } = seat("human", { hero: "Hpal", hero2: "Hamg", list: [["hfoo", 4]] });
  check("human: no hero, no wave", human.waveGate(ai), false);
  put([["Hpal", 1], ["hfoo", 4]]);
  check("human: four Footmen are not enough", human.waveGate(ai), false);
  put([["Hpal", 1], ["hfoo", 2], ["hkni", 2]]);
  check("human: two Footmen and two Knights are six food of them", human.waveGate(ai), true);
  put([["Hpal", 1], ["Hamg", 1], ["hfoo", 5]]);
  check("human: five Footmen and both heroes", human.waveGate(ai), true);
  put([["Hpal", 1], ["hfoo", 5]]);
  check("AwaitMeleeHeroes: once the second hero has stood, the wave waits for it", human.waveGate(ai), false);
  ai.takeExp = true;
  check("…unless an expansion is wanted", human.waveGate(ai), true);

  const orc = ROC_SCRIPTS.orc;
  const o = seat("orc", { hero: "Obla", list: [["Obla", 1], ["ogru", 3]] });
  check("orc: three Grunts are not a front line", orc.waveGate(o.ai), false);
  o.put([["Obla", 1], ["ogru", 2], ["orai", 1], ["otau", 1]]);
  check("orc: Grunts, Raiders and Taurens together make four", orc.waveGate(o.ai), true);
}

{
  const undead = ROC_SCRIPTS.undead;
  const { ai, put, setStash } = seat("undead", { hero: "Udea", list: [["Udea", 1], ["ugho", 2]] });
  check("undead wave 1: four ghouls, whatever stands", [undead.waveGate(ai), ai.vars["roc.undead.AG"]], [true, 4]);
  check("undead wave 2: five", [undead.waveGate(ai), ai.vars["roc.undead.AG"]], [true, 5]);
  setStash(500, 100);
  put([["Udea", 1], ["ugho", 7]]);
  check("undead wave 3, under 200 lumber: five keep chopping, two are not enough", [undead.waveGate(ai), ai.vars["roc.undead.AG"]], [false, 2]);
  put([["Udea", 1], ["ugho", 7], ["uabo", 1]]);
  check("…an Abomination counts two", [undead.waveGate(ai), ai.vars["roc.undead.AG"]], [true, 2]);
  setStash(500, 300);
  put([["Udea", 1], ["ugho", 7]]);
  check("…and over 200 lumber only three stay in the forest", [undead.waveGate(ai), ai.vars["roc.undead.AG"]], [true, 4]);
  ai.clearHarvestAI();
  undead.peonAssignment(ai);
  check("the forest gets the ghouls the wave did not take", ai.harvestPlan.filter((s) => s.res === "lumber").map((s) => s.count), [3]);
}

// ======================================================================================
//  attack_sequence's flags — `major_ok`, and no force_level
// ======================================================================================
{
  for (const race of ["human", "orc", "undead", "nightelf"]) {
    check(`${race}: no force_level (min_creeps stays -1)`, ROC_SCRIPTS[race].forceLevel, undefined);
    check(`${race}: no newbie Sleep(240)/Sleep(60)`, ROC_SCRIPTS[race].newbieSleeps, false);
  }
  const { ai, put } = seat("human", { hero: "Hpal", list: [["hrif", 1]] });
  check("human: one Rifleman is not major_ok", ROC_SCRIPTS.human.attackFlags(ai).majorOk, false);
  put([["hrif", 2]]);
  check("human: two Riflemen are", ROC_SCRIPTS.human.attackFlags(ai).majorOk, true);
  const o = seat("orc", { hero: "Obla", list: [["owyv", 1]] });
  const f = ROC_SCRIPTS.orc.attackFlags(o.ai);
  check("orc: a Wind Rider is air, major_ok and allows air creeps", [f.airUnits, f.majorOk, f.allowAirCreeps], [true, true, true]);
}

if (failed) {
  console.log(`\n${failed} check(s) FAILED`);
  process.exit(1);
}
console.log("\nall RoC melee AI checks passed");
