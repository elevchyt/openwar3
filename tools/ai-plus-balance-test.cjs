// Headless check of Computer+ on Test of Balance (src/ai/plus/balance/, docs/test-of-balance-ai.md):
// the three things it decides by READING — is this the map, which reward to take, what an item is
// worth. Run: pnpm sim:test
//
// The map is read by its words on purpose (every version rewords, renumbers and re-ids), so what
// is pinned here is the wording of BOTH copies studied — v1.24's and v1.30's dialog buttons, quoted
// from their `war3map.j` / `war3map.wts` — against the developer's brief: the pillar is never paid
// with, the hero is not traded away, a harder wave is a cost, and four seats are four builds.
// None of the weights are Warcraft III's or the map's; this pins OUR ruling.
const { join } = require("node:path");
const REPO = join(__dirname, "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const B = (f) => require(join(REPO, ".sim-build", "src", "ai", "plus", "balance", f));
const { isBalanceScript, BALANCE_SCRIPT_MARKERS, isHeroSeat, plain, hazardOf, insideWall, WALL_WARN } = B("map.js");
const { scoreReward, chooseReward, abilityTaste, BUILDS } = B("rewards.js");
const { itemTaste, itemWorth, consumableOf, isRepair, isReroll, roastGoal, manaGoal, BUY_TASTE } = B("items.js");

const { stanceOf, isMinion, minionScore, letThemLead, fromSeveralSides, holdEngages } = B("front.js");

let failed = 0;
function check(what, ok, detail) {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok && detail !== undefined) console.log(`        ${JSON.stringify(detail)}`);
}

// --- is it the map ----------------------------------------------------------------------------
const has = (names) => ({ has: (n) => names.includes(n) });
check("all five markers → Test of Balance", isBalanceScript(has([...BALANCE_SCRIPT_MARKERS, "gg_trg_start"])));
check("four of five → not", !isBalanceScript(has(BALANCE_SCRIPT_MARKERS.slice(1))));
check("a melee script → not", !isBalanceScript(has(["gg_trg_Melee_Initialization"])));
check("seats 0..3 are heroes', 20 is the monsters'", [0, 1, 2, 3].every(isHeroSeat) && !isHeroSeat(20) && !isHeroSeat(23));
check("markup is stripped", plain("|cffff5e19+32 Base Damage|r|n|cff707370+6 Difficulty Level|r") === "+32 Base Damage +6 Difficulty Level");

// --- the wall and the end boss's traps (map.ts) ----------------------------------------------
// The wall: Trig_Walls bleeds a person's unit at 2500 from the pillar and warns at 2200.
check("the wall's line is the script's warning distance", WALL_WARN === 2200);
const centre = { x: 100, y: -50 };
const pulled = insideWall({ x: 100 + 3000, y: -50 }, centre, 1800);
check("a move past the wall is pulled back on its bearing", Math.abs(pulled.x - 1900) < 1e-6 && Math.abs(pulled.y + 50) < 1e-6, pulled);
check("a move inside the wall is left alone", insideWall({ x: 300, y: 300 }, centre, 1800).x === 300);
// A void trap (h01U): Aloc + Avul + A0PH, a Permanent Immolation (ANpi) of area 100. Read off what it
// IS — untouchable and burning — never off its id.
const ABIL = {
  A0PH: { code: "ANpi", levelData: [{ area: 100 }] },
  A0XX: { code: "ANpi", levelData: [{ area: 160 }] },
  AHtb: { code: "AHtb", levelData: [{ area: 0 }] },
};
const ab = (id) => ABIL[id];
const trap = { locust: true, invulnerable: true, abilities: [{ id: "Aloc", level: 1 }, { id: "Avul", level: 1 }, { id: "A0PH", level: 1 }] };
check("a void trap is a hazard of its burn's area", hazardOf(trap, ab) === 100);
check("a re-id'd, wider trap is still read", hazardOf({ ...trap, abilities: [{ id: "A0XX", level: 1 }] }, ab) === 160);
check("a monster with an immolation that can be hit is fought, not avoided",
  hazardOf({ locust: false, invulnerable: false, abilities: [{ id: "A0PH", level: 1 }] }, ab) === 0);
check("an untouchable unit that does not burn is no hazard", hazardOf({ ...trap, abilities: [{ id: "AHtb", level: 1 }] }, ab) === 0);

// --- when the hero leaves a fight, and who stands in front of it (front.ts) -----------------------
const st = (hp, over = {}) => stanceOf({ hp, was: "fight", aimed: false, chased: false, loose: false, near: true, last: false, ...over });
const ON_ME = { aimed: true, chased: true };
check("at 30% with every monster on somebody else it fights on", st(0.3) === "fight" && st(0.3, { last: true }) === "fight");
check("at 30% with one on it, it backs off", st(0.3, ON_ME) === "back");
check("backed off, it goes back in above a quarter once the aggro is elsewhere", st(0.26, { was: "back" }) === "fight" && st(0.26, { was: "run" }) === "fight");
check("…not below it", st(0.2, { was: "back" }) === "back");
check("…and not while a monster is still after it, until it has healed", st(0.4, { was: "back", chased: true }) === "back" && st(0.61, { was: "back", chased: true }) === "fight");
check("under a tenth it runs, whoever they are hitting", st(0.09) === "run" && st(0.09, ON_ME) === "run");
check("…but not from an empty field", st(0.09, { near: false }) === "fight");
check("the last hero standing backs off sooner", st(0.45, ON_ME) === "fight" && st(0.45, { ...ON_ME, last: true }) === "back");

const body = (over) => ({ owner: 1, isHero: false, isIllusion: false, isPeon: false, locust: false, invulnerable: false, hidden: false, speed: 270, building: null, weapon: {}, ...over });
check("a summon, a guardian and an illusion of the hero are minions", isMinion(body({}), 1) && isMinion(body({ isHero: true, isIllusion: true }), 1));
check("the hero, a ward, the map's dummies and somebody else's are not",
  !isMinion(body({ isHero: true }), 1) && !isMinion(body({ speed: 0 }), 1) && !isMinion(body({ invulnerable: true }), 1) && !isMinion(body({ locust: true }), 1) && !isMinion(body({ owner: 2 }), 1));
const foeAt = (id, x, targetId) => ({ id, x, y: 0, targetId });
const me = { x: 0, y: 0, targetId: null };
check("a minion takes what is on its hero before what is nearer", minionScore(foeAt(5, 800, 1), me, 1, 0, 9) > minionScore(foeAt(6, 100, 9), me, 1, 0, 9));
const lead = (over = {}) => letThemLead({ minions: [{ id: 7, x: 100, y: 0 }], foes: [foeAt(5, 700, 9)], hero: { x: 0, y: 0 }, target: { x: 700, y: 0 }, reach: 100, urgent: false, waited: 0, ...over });
check("the hero lets its minions go first", lead());
check("…until a monster has taken one", !lead({ foes: [foeAt(5, 700, 7)] }));
check("…and not with none, with the pillar under attack, for ever, or already in reach",
  !lead({ minions: [] }) && !lead({ urgent: true }) && !lead({ waited: 5 }) && !lead({ target: { x: 150, y: 0 } }));

// Fighting at the pillar when they come from several sides.
const pil = { id: 9, x: 0, y: 0 };
const ring = (...degs) => degs.map((d) => ({ x: 1500 * Math.cos((d * Math.PI) / 180), y: 1500 * Math.sin((d * Math.PI) / 180) }));
check("two opposite sides, or a ring, are several sides", fromSeveralSides(ring(0, 180), pil) && fromSeveralSides(ring(0, 90, 180, 270), pil));
check("a pack from one side is not — nor one lying across due west", !fromSeveralSides(ring(10, 40, 80), pil) && !fromSeveralSides(ring(160, -160), pil));
check("one monster, or one standing on the pillar, makes no second side", !fromSeveralSides(ring(0), pil) && !fromSeveralSides([...ring(0), { x: -100, y: 0 }], pil));
check("holding: what is in the pillar's heal is fought, what is still out is waited for",
  holdEngages(foeAt(5, 800, 0), pil, 1) && !holdEngages(foeAt(5, 1200, 0), pil, 1));
check("…unless it is already hitting the pillar or the hero", holdEngages(foeAt(5, 1200, 9), pil, 1) && holdEngages(foeAt(5, 1200, 1), pil, 1) && !holdEngages(foeAt(5, 1600, 1), pil, 1));

// --- rewards ----------------------------------------------------------------------------------
const ctx = (build, over = {}) => ({ build, wave: 8, pillarHp: 1, hasMana: true, summons: 0, ...over });
const pick = (build, texts, over) => chooseReward(texts.map((text) => ({ text })), ctx(build, over), () => 0.5).text;

// The three rules, for every build, in both versions' wording.
const PAID_WITH_THE_PILLAR = [
  "|cffbc0000-500 Pillar Health|r for |cff00ff00+24 Agillity|r", // v1.24
  "|cffbc0000-1500 Pillar Max Health|r for |cffff00ff+40 Spell Damage|r", // v1.30
];
const TRADES = [
  "|cff808080-50% Max HP|r for |cffff5e19x1.8 Base Damage|r",
  "|cff6c6c0020% Slowed Attack Cooldown|r for |cff00ff00+900 Max HP|r",
  "|cff808080-10 Armor|r for |cff008000+25 Health Regen|r",
  "|cff006f9e1/2 Max Mana|r for |cff80ff80+30 Summon Damage|r",
  "|cff006f9e-75% Max Mana|r for |cff80ff80+30 Summon Damage|r",
  "Spend All |cffffff00Gold|r for |cff00ff00x1.5 Agility|r",
  "|cf0ff4f06Unlearn Blizzard|r",
];
const PLAIN = "|cffbcffff+25 Movement Speed|r";
for (const build of BUILDS) {
  for (const bad of [...PAID_WITH_THE_PILLAR, ...TRADES]) {
    check(`${build}: "${plain(bad)}" loses to a plain reward`, pick(build, [bad, PLAIN]) === PLAIN);
  }
  check(`${build}: the pillar's price is the worst thing on any dialog`,
    PAID_WITH_THE_PILLAR.every((p) => TRADES.every((t) => scoreReward(p, ctx(build)) < scoreReward(t, ctx(build)))));
  check(`${build}: a spell is learnt before a number is taken`,
    pick(build, ["|cffff0000+16 Strength|r", "|cffffff00Learn Slow", "|cffc0c0c0+4 Armor|r"]) === "|cffffff00Learn Slow");
  check(`${build}: "+6 Difficulty Level" costs more than the damage it comes with`,
    scoreReward("|cffff5e19+32 Base Damage|r|n|cff707370+6 Difficulty Level|r", ctx(build)) < scoreReward("|cffff5e19+16 Base Damage|r", ctx(build)));
  check(`${build}: v1.24's misspelt "Difficuly" is still read as a cost`,
    scoreReward("+10 Armor|n|cff707370+7 Difficuly Level|r", ctx(build)) < scoreReward("|cffc0c0c0+4 Armor|r", ctx(build)));
  check(`${build}: v1.30's vote is answered Balanced`, pick(build, ["|ccfff0000Hard", "|ccf1fdf00Balanced"]) === "|ccf1fdf00Balanced");
  check(`${build}: the ending's question is answered NO`, pick(build, ["|cffff0000YES|r", "|cffff0000NO|r"]) === "|cffff0000NO|r");
  check(`${build}: a hurt pillar is mended before a number is taken`,
    pick(build, ["|cff00ff00+75% Missing Health for Pillar|r", PLAIN, "|cffc0c0c0+4 Armor|r"], { pillarHp: 0.3 }) === "|cff00ff00+75% Missing Health for Pillar|r");
  check(`${build}: …and a whole one is not`,
    pick(build, ["|cff00ff00Heal 75% of missing health for Pillar|r", "|cffc0c0c0+4 Armor|r"], { pillarHp: 1 }) === "|cffc0c0c0+4 Armor|r");
}
// The builds differ — which is the point of having them.
const STATS = ["|cffff0000+16 Strength|r", "|cff00ff00+16 Agillity|r", "|cff3763ff+16 Intelligence|r", "|cffe42828Two 1100 HP 111 DMG summons"];
check("a bruiser takes Strength", pick("bruiser", STATS) === STATS[0]);
check("a striker takes Agility (v1.24 spells it Agillity)", pick("striker", STATS) === STATS[1]);
check("a caster takes Intelligence", pick("caster", STATS) === STATS[2]);
check("a summoner takes the summons (v1.30 calls them guardians)", pick("summoner", STATS) === STATS[3]
  && pick("summoner", [STATS[0], "|cffe42828One 1700 HP 116 DMG guardian"]) === "|cffe42828One 1700 HP 116 DMG guardian");
check("four builds make four different choices", new Set(BUILDS.map((b) => pick(b, STATS))).size === 4);
check("a caster wants spell damage, a striker base damage",
  pick("caster", ["|cffff00ff+40 Spell Damage|r", "|cffff5e19+16 Base Damage|r"]) === "|cffff00ff+40 Spell Damage|r"
  && pick("striker", ["|cffff00ff+40 Spell Damage|r", "|cffff5e19+16 Base Damage|r"]) === "|cffff5e19+16 Base Damage|r");
check("summons damage is worth little to a hero with nothing to summon",
  scoreReward("|cff80ff80+40% Summons Damage|r", ctx("summoner", { summons: 0 })) < scoreReward("|cff80ff80+40% Summons Damage|r", ctx("summoner", { summons: 2 })));
check("Max Mana is nothing to a hero with no mana", scoreReward("|cff0080ff+300 Max Mana|r", ctx("caster", { hasMana: false })) <= 0);
check("each build has a taste in abilities",
  abilityTaste("Summon Water Elemental", "summoner") > abilityTaste("Summon Water Elemental", "bruiser")
  && abilityTaste("Critical Strike", "striker") > abilityTaste("Critical Strike", "caster")
  && abilityTaste("Blizzard", "caster") > abilityTaste("Blizzard", "striker")
  && abilityTaste("Hardened Skin", "bruiser") > abilityTaste("Hardened Skin", "caster"));
check("with nothing but Unlearns on the dialog, a caster gives up its Bash and keeps its Blizzard",
  pick("caster", ["|cf0ff4f06Unlearn Blizzard|r", "|cf0ff4f06Unlearn Bash|r", "|cf0ff4f06Unlearn Brilliance Aura|r"]) === "|cf0ff4f06Unlearn Bash|r");
check("an unreadable button is worth a little, never refused", scoreReward("|cff0045ffCrown of the Manalord|r", ctx("bruiser")) > 0);

// --- items ------------------------------------------------------------------------------------
const item = (over) => ({ id: "I000", name: "", description: "", gold: 500, lumber: 0, abilities: [], stackMax: 0, powerup: false, pawnable: true, ...over });
const gauntlets = item({ name: "Gauntlets of Ogre Strength +5", description: "Increases the Strength of the Hero by |cfffa5e195 x Number of Stacks|r.", gold: 250 });
const mantle = item({ name: "Mantle of Intelligence +5", description: "Increases the Intelligence of the Hero by 5.", gold: 250 });
const claws = item({ name: "Claws of Attack +9", description: "Increases the attack damage of the Hero by 9.", gold: 250 });
check("a bruiser values Strength, a caster Intelligence, a striker damage",
  itemTaste(gauntlets, "bruiser") > itemTaste(mantle, "bruiser") && itemTaste(mantle, "caster") > itemTaste(gauntlets, "caster")
  && itemTaste(claws, "striker") > itemTaste(mantle, "striker"));
check("…and each clears the bar to be bought by its own build only",
  itemTaste(gauntlets, "bruiser") >= BUY_TASTE && itemTaste(gauntlets, "caster") < BUY_TASTE && itemTaste(mantle, "striker") < BUY_TASTE);
check("the dearer of two items a build likes is worth more", itemWorth({ ...gauntlets, gold: 4000 }, "bruiser") > itemWorth(gauntlets, "bruiser"));
const codes = { A0OB: "AIhe", AIm1: "AIma", A0OJ: "AIma", AItn: "AItg" };
const codeOf = (id) => codes[id];
check("the Shimmerglaze Roast is a heal (A0OB → AIhe)", consumableOf(item({ abilities: ["A0OB"] }), codeOf) === "heal");
check("the Vial of Mana and the Acorn are mana (→ AIma)", consumableOf(item({ abilities: ["AIm1"] }), codeOf) === "mana" && consumableOf(item({ abilities: ["A0OJ"] }), codeOf) === "mana");
check("Claws are neither", consumableOf(item({ abilities: ["AItn"] }), codeOf) === null);
check("the pillar's two services are known by name", isRepair(item({ name: "Repair Pillar" })) && isReroll(item({ name: "Reroll Items" })) && !isRepair(gauntlets));
check("the roast stack grows with the days and stops", roastGoal(0) === 2 && roastGoal(9) > roastGoal(0) && roastGoal(500) === 10);
check("only a build that spends mana stacks it", manaGoal(10, "caster") > 0 && manaGoal(10, "bruiser") === 0);

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall Test of Balance checks passed");
process.exit(failed ? 1 : 0);
