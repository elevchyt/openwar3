// Headless check of Computer+ on Legion TD (src/ai/plus/legion-td/, docs/legion-td-ai.md): is this
// the map, reading what its script PRINTS, reading a teammate's call, the three difficulties as a
// ladder, and the lane strength that prices a tower. Plus the shared question behind the "Computer+
// Compatible" sash (src/ai/plus/customMaps.ts), which this map answers by its NAME.
// Run: pnpm sim:test
//
// The lines are the map's own, as 11.5-beta5 printed them in an observed match; the weights,
// paces and the fight's shape are OURS.
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const B = (...f) => require(join(REPO, ".sim-build", "src", ...f));
const M = B("ai", "plus", "legion-td", "map.js");
const { readCall, ecoLine, plural, sentLines, leakLines } = B("ai", "plus", "legion-td", "chat.js");
const P = B("ai", "plus", "legion-td", "profile.js");
const L = B("ai", "plus", "legion-td", "lane.js");
const { customMapForPlus } = B("ai", "plus", "customMaps.js");
const { AttackType, ArmorType } = B("data", "enums.js");

let failed = 0;
function check(what, ok, detail) {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok && detail !== undefined) console.log(`        ${JSON.stringify(detail)}`);
}

// --- is it the map ----------------------------------------------------------------------------
const NAME = "Legion TD |cffFFcc0011.5-beta5 Team OZE|r";
check("the w3i name, colour codes and all → Legion TD", M.isLegionTdName(NAME));
check("…and older spellings", M.isLegionTdName("Legion TD Mega 3.5") && M.isLegionTdName("LegionTD x20"));
check("not another TD", !M.isLegionTdName("Element TD 5.4") && !M.isLegionTdName("Legionnaire Defense"));
check("eight builder seats, four a side; 8–15 are the map's", M.LEGION_TD_SEATS.size === 8 && !M.LEGION_TD_SEATS.has(8) && M.LEGION_TD_SEATS.has(7));
const map = (isMelee) => ({ isMelee, script: { source: "", meleeFuncs: [] } });
check("the sash: a custom map by that name", customMapForPlus(map(false), NAME));
check("…never a melee map, whatever it is called", !customMapForPlus(map(true), NAME));
check("…and no name, no sash (the obfuscated script has none of its own)", !customMapForPlus(map(false)));
check("…and the answer without a name was not cached for the named ask", customMapForPlus(map(false), NAME));

// --- what the script prints -------------------------------------------------------------------
const L1 = "|cffffcc00LEVEL 1:|r 100 Crabs (100 hp, 7.0-9.0 Piercing attack [0.90 as], 3 Unarmored armor ,5g per kill - 500g total ,20g level end)";
const l1 = M.readLevelLine(L1);
check("a level line", l1 && l1.level === 1 && l1.count === 100 && l1.name === "Crabs" && l1.hp === 100, l1);
check("…its blow and armour by the damage table's names", l1 && l1.attack === AttackType.Pierce && l1.armor === ArmorType.None && l1.armorValue === 3, l1);
check("…and its damage a second (8 every 0.9 s)", l1 && Math.abs(l1.dps - 8 / 0.9) < 1e-9, l1);
const PREP2 = " You have 42 seconds to prepare for LEVEL 2: 100 Murlocs (170 hp, 10.0-14.0 Normal attack [0.90 as], 3 Unarmored armor ,5g per kill - 500g total ,40g level end)";
const l2 = M.readLevelLine(PREP2);
check("the prep line carries the NEXT level", l2 && l2.level === 2 && l2.name === "Murlocs" && l2.attack === AttackType.Normal, l2);
check("…and how long there is", JSON.stringify(M.readPrepLine(PREP2)) === JSON.stringify({ level: 2, seconds: 42 }));
check("the first prep says it differently", JSON.stringify(M.readPrepLine("You have 80 seconds until level 1 begins.")) === JSON.stringify({ level: 1, seconds: 80 }));
check("a line with no 'as' still reads (a second a blow)", M.readLevelLine("LEVEL 9: 40 Golems (900 hp, 30-40 Siege attack, 5 Heavy armor")?.dps === 35);
check("the armour words: World Editor and the map's own", M.armorOfWord("Light") === ArmorType.Small && M.armorOfWord("Heavy") === ArmorType.Large
  && M.armorOfWord("Fortified") === ArmorType.Fort && M.armorOfWord("Enchanted") === ArmorType.Divine && M.armorOfWord("King") === ArmorType.Hero);
check("a word it does not know is null, not a guess", M.attackOfWord("Arcane") === null && M.armorOfWord("Ethereal") === null);
check("the level is on", M.isLevelStart("Units have been distributed") && !M.isLevelStart("LEVEL 2: 100 Murlocs"));
check("a send's income, out of its tooltip", M.incomeOf("Sends a Wolf to the enemy. |cff00ff00+4 income|r") === 4 && M.incomeOf("Upgrade King") === 0);
check("the King's wares are told by name", M.isKingWare("Upgrade King Hit Points") && M.isKingWare("Royal Presence") && !M.isKingWare("Wolf"));
check("…and which one, and how many", JSON.stringify(M.kingWareKind("Upgrade King Hit Points x5")) === JSON.stringify({ kind: "hp", times: 5 })
  && M.kingWareKind("Upgrade King Attack").kind === "attack");

// --- a teammate's call -----------------------------------------------------------------------
const call = (t) => JSON.stringify(readCall(t));
check("send for 5", call("send for 5") === JSON.stringify({ kind: "send", level: 5 }));
check("…typed in a hurry", call("s5") === call("send for 5") && call("snd 5") === call("send for 5") && call("send4 5") === call("send for 5"));
check("send now", call("send now") === JSON.stringify({ kind: "send", level: null }));
check("a decline is read BEFORE the send in it", call("dont send") === JSON.stringify({ kind: "save", level: null }));
check("save for 5", call("save for 5") === JSON.stringify({ kind: "save", level: 5 }));
check("a REPORT of a send is not a call", readCall("i sent wolves") === null && readCall("sent 3 wolves") === null);
check("the King", call("up king") === JSON.stringify({ kind: "king" }) && call("king hp pls") === call("up king"));
check("eco? and +?", call("eco?") === JSON.stringify({ kind: "eco" }) && call("+?") === JSON.stringify({ kind: "lane" }));
check("chatter is nothing", readCall("gl hf") === null && readCall("") === null);
check("what it answers parses as no call of its own", [...sentLines(3, "Wolf"), ...leakLines(4), ecoLine(10, 3), "+"].every((l) => readCall(l) === null));
check("plurals", plural("Frost Wolf") === "frost wolves" && plural("Harpy") === "harpies" && plural("Lizard") === "lizards");

// --- the ladder -------------------------------------------------------------------------------
const [E, N, I] = [P.LEGION_TD_EASY, P.LEGION_TD_NORMAL, P.LEGION_TD_INSANE];
check("thinks faster up the ladder", E.think > N.think && N.think > I.think);
check("builds closer to the guide's value", E.valueScale < N.valueScale && N.valueScale <= I.valueScale);
check("picks better", E.pickSkill < N.pickSkill && N.pickSkill <= I.pickSkill);
check("only Easy reads no wave and keeps no rhythm", !E.counters && N.counters && I.counters && !E.rhythm && N.rhythm && I.rhythm);
check("every difficulty answers a person", E.obeys && N.obeys && I.obeys);
check("a lobby difficulty finds its profile", P.legionTdProfile(E.difficulty) === E && P.legionTdProfile(I.difficulty) === I && P.legionTdProfile(-1) === N);
check("the guide's value, then its last step", P.laneValueFor(1) === 700 && P.laneValueFor(6) === 2700 && P.laneValueFor(8) === 3600);
check("send on 3, 5, 7 — never 1 or 2", !P.isSendLevel(1) && !P.isSendLevel(2) && P.isSendLevel(3) && !P.isSendLevel(4) && P.isSendLevel(5));
check("a pace holds its last entry", P.paceAt([2, 3, 5], 1) === 2 && P.paceAt([2, 3, 5], 9) === 5 && P.paceAt([], 4) === 0);

// --- the lane's strength ---------------------------------------------------------------------
// The fighters of 11.5 as the object data has them (hit points, armour, attack, blow, cooldown,
// melee/ranged), in lineups whose level-1 outcome was observed: Lanchester's (Σ kills a second) ×
// (Σ effective life) must rank what held above what leaked.
const F = (hp, armorType, attackType, damage, cooldown, ranged) => ({ hp, armor: 3, armorType, attackType, damage, cooldown, ranged });
const KNIGHT = F(1080, "large", "normal", 138, 0.94, false);
const WANDIGOO = F(1100, "large", "normal", 125, 1.2, false);
const PROTON = F(100, "small", "chaos", 15, 0.75, true);
const STEAMROLLER = F(1350, "normal", "siege", 140, 0.6, false);
const NOVICE = F(450, "small", "normal", 19, 1, false);
const SEA_GIANT = F(1780, "large", "normal", 125, 0.82, false);
const CRABS = { count: 100, hp: 100, dps: 8 / 0.9, attack: "pierce", armor: "none", armorValue: 3 };
const lane = (spec) => spec.flatMap(([f, n]) => new Array(n).fill(f));
const S = (spec) => L.laneStrength(L.laneSums(lane(spec), CRABS));
const held = [S([[KNIGHT, 4], [PROTON, 3]]), S([[WANDIGOO, 4], [PROTON, 3]])]; // 0 leaked, both
const leaked = [S([[STEAMROLLER, 2]]), S([[NOVICE, 9], [SEA_GIANT, 1]])]; // 61 and 33 leaked
check("the lanes that held outrank the ones that leaked, for the same gold", Math.min(...held) > Math.max(...leaked), { held, leaked });
check("…and the same gold in two big bodies is the weakest", leaked[0] < leaked[1], leaked);
check("an empty lane is worth nothing", L.laneStrength(L.laneSums([], CRABS)) === 0);
check("overkill is wasted: a 140 blow kills one 100-hp creep a swing, as a 120 one does",
  L.killEvery(F(1, "none", "normal", 140, 1, false), { ...CRABS, armorValue: 0 }) === L.killEvery(F(1, "none", "normal", 120, 1, false), { ...CRABS, armorValue: 0 }));
check("…and a blow that cannot hurt never kills", L.killEvery(F(1, "none", "normal", 0, 1, false), CRABS) === Infinity && L.fighterSums(F(1, "none", "normal", 0, 1, false), CRABS).kills === 0);
check("life is read through the wave's blow: heavy armour shrugs off pierce", L.effectiveLife(KNIGHT, CRABS) > L.effectiveLife(F(1080, "small", "normal", 1, 1, false), CRABS));
const base = L.laneSums(lane([[KNIGHT, 2]]), CRABS);
const add = L.fighterSums(KNIGHT, CRABS);
check("superadditive: the third Knight adds more than the first was worth", L.strengthGain(base, add) > L.laneStrength(add));
check("an upgrade is the swap: in and out again is nothing", Math.abs(L.strengthGain(base, add, add)) < 1e-9);
check("the default wave is level 1 as printed, harder after", L.defaultWave(1).hp === 100 && L.defaultWave(3).hp > L.defaultWave(2).hp);

if (failed) {
  console.log(`\n${failed} check(s) FAILED`);
  process.exit(1);
}
console.log("\nall Legion TD checks passed");
