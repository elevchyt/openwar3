// Headless check of Computer+ on Test of Balance (src/ai/plus/test-of-balance/, docs/test-of-balance-ai.md):
// the three things it decides by READING — is this the map, which reward to take, what an item is
// worth. Run: pnpm sim:test
//
// The map is read by its words on purpose (every version rewords, renumbers and re-ids), so what
// is pinned here is the wording of BOTH copies studied — v1.24's and v1.30's dialog buttons, quoted
// from their `war3map.j` / `war3map.wts` — against the developer's brief: the pillar is never paid
// with, the hero is not traded away, a harder wave is a cost, and four seats are four builds.
// None of the weights are Warcraft III's or the map's; this pins OUR ruling.
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const B = (f) => require(join(REPO, ".sim-build", "src", "ai", "plus", "test-of-balance", f));
const { isBalanceScript, BALANCE_SCRIPT_MARKERS, isHeroSeat, plain, hazardOf, insideWall, WALL_WARN } = B("map.js");
const { scoreReward, chooseReward, abilityTaste, isAbilityReward, isLearnReward, raisesDifficulty, BUILDS, rewardItem } = B("rewards.js");
const { itemTaste, itemWorth, consumableOf, isRepair, isReroll, roastGoal, manaGoal, BUY_TASTE, isSpellStack, spellStackGoal, stacks, summonSupport } = B("items.js");
const { readLine, statusLine, buildLine } = B("chat.js");

const { stanceOf, isMinion, minionScore, letThemLead, fromSeveralSides, holdEngages, standsBack, mageWalks, MAGE_GAP } = B("front.js");
const { flee, newFlight } = B("steer.js");
const { intoStrike, sidestep, strikes } = B("strikes.js");
const { wastedOn, spellWorth, nearlyDead } = B("spells.js");
const { auraStep, clearLine } = B("aura.js");
const { activeOf, pressNow } = B("items.js");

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

// A MAGE (the developer, 2026-12-24): not in front unless it is the one with the most life.
const big = { id: 2, maxHp: 3000 }, frail = { id: 1, maxHp: 900 };
check("a mage beside a sturdier hero keeps back; the sturdiest of the party does not", standsBack(true, frail, [frail, big]) && !standsBack(true, big, [frail, big]));
check("…alone it keeps back too, and a bruiser never does", standsBack(true, frail, [frail]) && !standsBack(false, frail, [frail, big]));
check("a mage leaves at half its life, where another fights on", st(0.5, { ...ON_ME, mage: true }) === "back" && st(0.5, ON_ME) === "fight");
check("…and is not back before three quarters with a monster after it", st(0.7, { was: "back", chased: true, mage: true }) === "back");
const k = (over) => mageWalks({ gap: 200, ready: false, swinging: false, walked: 0, ...over });
check("a mage walks while its weapon is not ready, and stops to shoot when it is", k() && !k({ ready: true }));
check("…not with the monster in its face, until it has walked long enough to know it is caught", k({ ready: true, gap: 20 }) && !k({ ready: true, gap: 20, walked: 1.2 }));
check("…never out of a swing, nor from what is far off", !k({ swinging: true }) && !k({ gap: MAGE_GAP + 1 }));

// THE FLIGHT (steer.ts): one way out, held to, round what is in the way.
const run = (foes, open, seconds = 6, start = { x: 0, y: 0 }) => {
  const f = newFlight(), at = { ...start };
  let turns = 0, last = null, nulls = 0;
  for (let t = 0; t < seconds; t += 0.25) {
    const p = flee(f, t, at, foes(at, t), open, () => 0);
    if (!p) { nulls++; continue; }
    const a = Math.atan2(p.y - at.y, p.x - at.x);
    if (last !== null && Math.cos(a - last) < -0.3) turns++;
    last = a;
    const d = Math.hypot(p.x - at.x, p.y - at.y) || 1, step = Math.min(d, 75);
    const nx = at.x + ((p.x - at.x) / d) * step, ny = at.y + ((p.y - at.y) / d) * step;
    if (open(nx, ny)) { at.x = nx; at.y = ny; }
  }
  return { at, turns, nulls };
};
const free = () => true;
const two = run((h) => [{ x: 300, y: 0, reach: 100 }, { x: -300, y: 0, reach: 100 }], free);
check("between two monsters it runs out sideways and does not turn back", two.turns === 0 && Math.abs(two.at.y) > 800, two);
const pack = { x: 260, y: 40 };
const chased = run((h) => {
  const d = Math.hypot(h.x - pack.x, h.y - pack.y) || 1;
  pack.x += ((h.x - pack.x) / d) * 60; pack.y += ((h.y - pack.y) / d) * 60;
  return [{ ...pack, reach: 100 }];
}, free, 8);
check("chased, it never doubles back", chased.turns === 0, chased);
const cliff = (x) => x > -200 && x < 5000; // a wall 200 behind it, the monster in front
const pinned = run(() => [{ x: 250, y: 0, reach: 100 }], (x) => cliff(x), 4);
check("with a cliff behind it, it goes along the cliff and not into it", Math.abs(pinned.at.y) > 500, pinned);
const boxed = run(() => [{ x: 60, y: 0, reach: 100 }], (x, y) => Math.abs(x) < 100 && Math.abs(y) < 100, 2);
check("boxed in, it says so — and the hero fights", boxed.nulls > 0, boxed);
// Ground that LOOKS open and is not (a body in the way): the bearing is dropped, then it gives up.
const stuck = newFlight();
let gave = false, bearings = new Set();
for (let t = 0; t < 5; t += 0.25) {
  const p = flee(stuck, t, { x: 0, y: 0 }, [{ x: 300, y: 0, reach: 100 }], free, () => 0);
  if (!p) gave = true;
  else bearings.add(Math.round(Math.atan2(p.y, p.x) * 10));
}
check("making no ground, it tries another way and then stops running", gave && bearings.size >= 2, [...bearings]);

// WHO A SPELL IS FOR (spells.ts).
const mob = (hp, maxHp, mana = 0, maxMana = 0) => ({ hp, maxHp, mana, maxMana });
const ogre = mob(2000, 2000), imp = mob(300, 300), dying = mob(150, 2000), shaman = mob(600, 600, 200, 300), dry = mob(600, 600, 60, 300);
const wave = [ogre, imp, dying, shaman, dry];
check("no spell on one below a tenth, nor on one weak beside the rest", wastedOn(dying, wave) && wastedOn(imp, wave) && !wastedOn(ogre, wave));
check("a spellcaster with mana is worth one however small; under 30% it is only small", !wastedOn(shaman, wave) && wastedOn(dry, wave));
check("a wave of nothing but small ones is still fought", !wastedOn(imp, [imp, imp]));
check("a boss at a tenth is not 'nearly dead'", !nearlyDead(mob(3000, 40000), [mob(3000, 40000), imp]) && nearlyDead(mob(20, 300), [mob(20, 300)]));
check("the strongest first, and of two alike the one with mana", spellWorth(ogre, wave) > spellWorth(imp, wave) && spellWorth(mob(600, 600, 200, 300), wave) > spellWorth(mob(600, 600), wave));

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
const ctx = (build, over = {}) => ({ build, wave: 8, pillarHp: 1, hasMana: true, summons: 0, learned: 0, abilityRun: 0, ...over });
const pick = (build, texts, over) => chooseReward(texts.map((text) => ({ text })), ctx(build, over), () => 0.5).text;

// Mana Shield is never a spell-heavy build's (the developer, 2026-12-16): not learnt, not ranked, and
// the first thing a full hero unlearns — while a bruiser may still take it.
const starter = ["Learn Mana Shield", "Learn Slow", "Learn Thorns Aura", "Learn Bash", "Learn Hex", "Learn Siphon Mana"];
check("a caster never starts on Mana Shield", pick("caster", starter) !== "Learn Mana Shield");
check("…nor a summoner", pick("summoner", starter) !== "Learn Mana Shield");
check("…not even against a bare stat", pick("caster", ["Learn Mana Shield", "+3 Strength"]) === "+3 Strength");
check("…nor ranks it up", pick("summoner", ["x2 Upgrade Mana Shield", "+3 Strength"]) === "+3 Strength");
check("a full caster unlearns Mana Shield first",
  pick("caster", ["Unlearn Blizzard", "Unlearn Mana Shield", "Unlearn Slow", "Unlearn Hex", "Unlearn Brilliance Aura"]) === "Unlearn Mana Shield");
check("a bruiser may still take it", scoreReward("Learn Mana Shield", ctx("bruiser")) > 0);

// DISPEL MAGIC: one is wanted by everybody (the developer, 2026-12-24).
const offer = ["Learn Dispel Magic", "Learn Slow", "Learn Bash", "+3 Strength"];
check("a caster and a summoner take Dispel Magic when it is offered", pick("caster", offer) === "Learn Dispel Magic" && pick("summoner", offer) === "Learn Dispel Magic");
check("…one of them", pick("caster", ["Learn Abolish Magic", "Learn Blizzard"], { hasDispel: true }) === "Learn Blizzard");
check("…and it is not what a full hero unlearns", pick("caster", ["Unlearn Dispel Magic", "Unlearn Slow"]) === "Unlearn Slow");

// WHAT PRESSING AN ITEM DOES (items.ts `activeOf`), in the words of the map's own tooltips.
const row = (code, over = {}) => ({ code, target: "none", targetFlags: [], levelData: [{ cooldown: 30, castRange: 0, area: 0 }], ...over });
const kindOf = (description, ad) => activeOf({ usable: true, abilities: ["A"], description, name: "" }, () => ad)?.kind;
check("Vampiric Potion", kindOf("", row("AIpv")) === "frenzy");
check("Rod of the Sea's strength twin, Hunter's Totem", kindOf("Agility: +20 |nOn Use: Grants a bonus 1x Agility (no stat cap) attack damage for 15 seconds.", row("ANcl")) === "frenzy");
check("Totem of Insight", kindOf("Intelligence: +20 On Use: For 10 seconds, your spell hits deal +1% damage per point of total Intelligence", row("ANcl")) === "power");
check("the staff that fires at an enemy", kindOf("On Use: Fires a projectile at a target enemy, dealing 500", row("ANcl", { target: "unit", targetFlags: ["enemy"] })) === "strike");
check("Runed Gauntlets: a spot of ground", kindOf("Unique Effect: On use: Casts a Firebolt on an area dealing 400", row("ANcl", { target: "point", targetFlags: [] })) === "burst");
check("Sacrificial Skull, Assassin's Blade", kindOf("On use: Sacrifices 25% of your current health to deal damage in an area around your hero", row("ANcl")) === "sacrifice"
  && kindOf("Increases damage dealt by 200%. On Use: Teleports behind a random enemy within 800 range.", row("ANcl")) === "jump");
check("Shield of Honor, Tome of Heresy, Vine, Anti-magic Gem", kindOf("Armor: +14 On Use: Grants yourself and allied non-structures within 1350 range bonus armor equal to 40%", row("ANcl")) === "guard"
  && kindOf("Health: +700 On Use: Gain +200% Max HP for 30 seconds.", row("Absk")) === "bulk"
  && kindOf("Health: +900 Unique Effect: Gain the ability to rejuvenate your Hero, restoring 100% max health over 10 seconds.", row("ANcl")) === "mend"
  && kindOf("On Use: Gives the Hero spell immunity for 15 seconds.", row("Aami")) === "immune");
check("a staff aimed at a friend, a blink and a passive item are left alone", !kindOf("", row("ANcl", { target: "unit", targetFlags: ["friend"] })) && !kindOf("", row("AEbl", { target: "point" }))
  && !activeOf({ usable: false, abilities: ["A"], description: "", name: "" }, () => row("ANcl")));
const mom = (over) => ({ hp: 0.9, mana: 0.8, fighting: true, back: false, swinging: true, onMe: 0, close: 0, near: 2, casters: false, ...over });
check("the potion is drunk as it swings, not on the way there or on the way out", pressNow("frenzy", mom()) && !pressNow("frenzy", mom({ swinging: false })) && !pressNow("frenzy", mom({ fighting: false })));
check("a mage does not teleport into them, nor a hurt hero pay with its life", !pressNow("jump", mom({ swinging: false, back: true })) && !pressNow("sacrifice", mom({ hp: 0.5, close: 3 })));
check("nothing is pressed at an empty field", ["frenzy", "power", "strike", "burst", "summon", "guard"].every((x) => !pressNow(x, mom({ near: 0 }))));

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
// Every wording the two versions raise a seat's difficulty in (v1.30's `PLAYER_STATE_RESOURCE_FOOD_USED`).
const HARDER = [
  "|cffff5e19+500 Base Damage|r|n|cff707370+3 Difficulty Level|r",
  "|cffc0c0c0+90 Armor|r|n|cff707370+6 Difficulty Level|r",
  "|cffff0000+3% Life Steal|r|n|cff707370+3 Difficulty Level|r",
  "|cffbc8000-10% Attack Cooldown|r|n|cff707370+4 Difficulty Level|r",
  "|cff0045ffCrown of Kings +5|r|n|cff707370+8 Level Difficulty|r",
  "+10 Armor|n|cff707370+7 Difficuly Level|r", // v1.24
  "|ccfff0000Hard",
];
const PLAIN = "|cffbcffff+25 Movement Speed|r";
for (const build of BUILDS) {
  for (const bad of [...PAID_WITH_THE_PILLAR, ...TRADES]) {
    check(`${build}: "${plain(bad)}" loses to a plain reward`, pick(build, [bad, PLAIN]) === PLAIN);
  }
  check(`${build}: the pillar's price is the worst thing on any dialog`,
    PAID_WITH_THE_PILLAR.every((p) => TRADES.every((t) => scoreReward(p, ctx(build)) < scoreReward(t, ctx(build)))));
  check(`${build}: the first spell is learnt before a number is taken`,
    pick(build, ["|cffff0000+16 Strength|r", "|cffffff00Learn Slow", "|cffc0c0c0+4 Armor|r"]) === "|cffffff00Learn Slow");
  check(`${build}: a harder wave is never taken, whatever it comes with or beside`,
    HARDER.every((h) => [...PAID_WITH_THE_PILLAR, ...TRADES, PLAIN].every((o) => pick(build, [h, o]) === o)));
  check(`${build}: v1.30's vote is answered Balanced`, pick(build, ["|ccfff0000Hard", "|ccf1fdf00Balanced"]) === "|ccf1fdf00Balanced");
  check(`${build}: the ending's question is answered NO`, pick(build, ["|cffff0000YES|r", "|cffff0000NO|r"]) === "|cffff0000NO|r");
  check(`${build}: a hurt pillar is mended before a number is taken`,
    pick(build, ["|cff00ff00+75% Missing Health for Pillar|r", PLAIN, "|cffc0c0c0+4 Armor|r"], { pillarHp: 0.3 }) === "|cff00ff00+75% Missing Health for Pillar|r");
  check(`${build}: …and a whole one is not`,
    pick(build, ["|cff00ff00Heal 75% of missing health for Pillar|r", "|cffc0c0c0+4 Armor|r"], { pillarHp: 1 }) === "|cffc0c0c0+4 Armor|r");
}
check("every raise is read as one, and a reduction is not", HARDER.every(raisesDifficulty)
  && !raisesDifficulty("|cffff8080-20% Mob Difficulty Level|r") && !raisesDifficulty(PLAIN) && !raisesDifficulty("|ccf1fdf00Balanced"));
check("of two raises and nothing else, the smaller", pick("bruiser", [HARDER[1], HARDER[0]]) === HARDER[0]);

// THE MIX. Twenty-eight days drawn as v1.30's `Trig_Reward_Round` draws them: days 2, 4, 8, 12 … are
// five Learn buttons until the hero is full, and every other day is ONE ability button and four of
// the rest. A computer that only ever took the ability is what this is here to keep from coming back.
{
  const rand = ((a) => () => ((a = (a * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff))(7);
  const any = (l) => l[Math.floor(rand() * l.length)];
  const NAMES = ["Summon Water Elemental", "Blizzard", "Chain Lightning", "Critical Strike", "Bash", "Evasion", "Slow", "Hex", "Holy Light", "Devotion Aura",
    "Brilliance Aura", "Blink", "Storm Bolt", "Thunder Clap", "Mirror Image", "Hardened Skin", "Command Aura", "Cripple", "Healing Wave", "Immolation"];
  const REST = [["+16 Strength", "+16 Agility", "+16 Intelligence", "+300 Max HP", "+25 Health Regen"], ["+30 Base Damage", HARDER[0]], ["+6 Armor", HARDER[1]],
    ["+2% Life Steal", HARDER[2]], ["-7% Attack Cooldown", HARDER[3]], ["Spend All Gold for x1.3 Strength"], TRADES, ["Heal 75% of missing health for Pillar", "+40% Pillar HP progression"],
    ["Crown of Kings +5", HARDER[4]], ["x2 Claws of Attack +9"], ["Two 700 HP 47 DMG guardians"], ["+30 Movement Speed", "+100 Attack Range"], ["-20% Mob Difficulty Level"],
    ["+2 Strength per Level", "+2 Agility per Level", "+2 Intelligence per Level"], ["+20% Spell Damage"], ["+20% Summons Damage"]];
  for (const build of BUILDS) {
    let mixed = 0, ability = 0, harder = 0, learnt = 0, full = 0, early = 0;
    for (let g = 0; g < 200; g++) {
      let learned = 1, abilityRun = 1;
      for (let wave = 1; wave <= 28; wave++) {
        const learnDay = learned < 7 && (wave === 2 || wave % 8 === 0 || (wave < 25 && wave % 4 === 0));
        const others = [...REST].sort(() => rand() - 0.5).slice(0, 4).map(any);
        const first = learned < 7 && wave < 15 ? `Learn ${any(NAMES)}` : rand() < 0.5 ? `x2 Upgrade ${any(NAMES)}` : `-30% Cooldown for ${any(NAMES)}`;
        const texts = learnDay ? Array.from({ length: 5 }, () => `Learn ${any(NAMES)}`) : [first, ...others];
        const t = chooseReward(texts.map((text) => ({ text })), ctx(build, { wave, learned, abilityRun }), rand).text;
        if (raisesDifficulty(t)) harder++;
        if (!learnDay) { mixed++; if (isAbilityReward(t)) ability++; if (wave === 1 || wave === 3) early += isAbilityReward(t) ? 1 : 0; }
        if (isLearnReward(t)) learned++;
        abilityRun = isAbilityReward(t) ? abilityRun + 1 : 0;
      }
      learnt += learned;
      if (learned >= 6) full++;
    }
    const share = ability / mixed;
    if (process.env.SHOW) console.log(build, "ability share", share.toFixed(2), "days 1+3", (early / 400).toFixed(2), "learnt", (learnt / 200).toFixed(1), "full", full);
    check(`${build}: on a day with a choice it takes an ability sometimes, and something else more often (${Math.round(share * 100)} %)`, share > 0.08 && share < 0.5);
    check(`${build}: and still ends with a full hand of abilities`, learnt / 200 >= 6);
    check(`${build}: never once a harder wave`, harder === 0);
  }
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

// A caster prefers the Acorn and the Shadow Orb Fragment, and stacks both (the developer, 2026-12-16).
check("a caster stacks more Acorns than a summoner, and more as the days go",
  manaGoal(0, "caster") >= 2 && manaGoal(10, "caster") > manaGoal(10, "summoner") && manaGoal(500, "caster") === 12);
const orb = item({ name: "Shadow Orb Fragment", description: "|cffffcc00Unique Effect:|r Increases spell damage by |cfffa5e195%|r. |n|n|cffffcc00Stackable.|r", gold: 300 });
check("the Shadow Orb Fragment is the spell-damage stack — by its words", isSpellStack(orb) && stacks(orb) && !isSpellStack(mantle) && !isSpellStack(gauntlets));
check("a caster keeps buying fragments; a bruiser or striker never does",
  spellStackGoal(10, "caster") > spellStackGoal(10, "summoner") && spellStackGoal(10, "bruiser") === 0 && spellStackGoal(10, "striker") === 0);

// An ITEM reward needs room (the developer, 2026-12-16): it stacks, a slot is free, or something worth
// less is sold for it — otherwise it is not taken.
check("an item reward reads as its name and count", JSON.stringify(rewardItem("|cff00a1aax7 Crown of Kings|r")) === JSON.stringify({ name: "Crown of Kings", count: 7 }));
const roomy = (room) => ctx("bruiser", { itemRoom: () => room });
check("with room it scores as any item", scoreReward("x7 Crown of Kings", roomy(true)) === scoreReward("x7 Crown of Kings", ctx("bruiser")));
check("with no room (and nothing worse to sell) it loses to a plain stat",
  pick("bruiser", ["x7 Crown of Kings", "+3 Strength"], { itemRoom: () => false }) === "+3 Strength");
check("…but still beats a trap", scoreReward("x7 Crown of Kings", roomy(false)) > scoreReward("-50% Max HP for x1.8 Base Damage", ctx("bruiser")));
check("an unknown name is left alone", scoreReward("x2 Something Odd", roomy(null)) === scoreReward("x2 Something Odd", ctx("bruiser")));

// An item that works through SUMMONS is a summoner's alone (the developer, 2026-12-16). 1.57's words.
const standard = item({ name: "|cff00dc00Battle Standard|r", description: "|cffffcc00Agility:|r +24|n|cffffcc00Unique Effect:|r Reduces the attack cooldown of summoned units by 15%.|n|nAdditionally, gives summoned units |cfffa5e1915%|r Evasion." });
const dogFood = item({ name: "Dog Food", description: "Summons Damage: +10|n|nStackable." });
const blueFlag = item({ name: "Blue Flag", description: "Damage: +40|nMana Regeneration: +75%|nUnique Effect: Your Summoned units deal 2% of the target's current health as damage." });
const blade = item({ name: "Engulfing Blade", description: "Armor: +7|nUnique Effect: Gain a bonus 15% attack damage for each summoned unit you control." });
const figurine = item({ name: "Demonic Figurine", description: "Summons a Doom Guard to fight for you. |nLasts 180 seconds.|nStackable." });
const orbLight = item({ name: "Orb of Lightning", description: "Damage: +40|nUnique Effect: The Hero's attacks have a 25% chance to dispel magic.|nDeals 500 bonus damage to summoned units." });
check("summon-support items are read as such", [standard, dogFood, blueFlag, blade].every(summonSupport));
check("an item that summons, or hurts summons, is not", !summonSupport(figurine) && !summonSupport(orbLight));
check("the Battle Standard is bought by a summoner only",
  itemTaste(standard, "summoner") >= BUY_TASTE && ["bruiser", "striker", "caster"].every((b) => itemTaste(standard, b) === 0));

// --- a spell coming down (strikes.ts) ---------------------------------------------------------
{
  const free = () => true;
  const fire = { x: 0, y: 0, r: 175 };
  const out = sidestep({ x: 100, y: 0 }, [fire], free);
  check("inside a Flame Strike's circle it steps out, the short way", !!out && !strikes(fire, out) && out.x > 0 && Math.hypot(out.x - 100, out.y) <= 180, JSON.stringify(out));
  check("clear of it, it stays where it is", sidestep({ x: 400, y: 0 }, [fire], free) === null);
  const beast = { x: -300, y: 20, r: 50, dirX: 1, dirY: 0, len: 550 };
  const side = sidestep({ x: 0, y: 0 }, [beast], free);
  check("a stampeding beast's lane is left sideways, away from the beast", !!side && side.y < 0 && !strikes(beast, side) && Math.hypot(side.x, side.y) <= 180, JSON.stringify(side));
  check("one that has run past is nobody's business", sidestep({ x: -500, y: 20 }, [beast], free) === null);
  check("…nor one still far off", sidestep({ x: 600, y: 20 }, [beast], free) === null);
  check("with no way out it does not dance", sidestep({ x: 100, y: 0 }, [fire], () => false) === null);
  check("it does not walk back under it", intoStrike([fire], { x: 260, y: 0 }, { x: 0, y: 0 }) && !intoStrike([fire], { x: 260, y: 0 }, { x: 600, y: 0 }));
  check("…nor wait for one far down its road", !intoStrike([fire], { x: 900, y: 0 }, { x: 0, y: 0 }));
  const two = sidestep({ x: 0, y: 0 }, [beast, { x: 0, y: -160, r: 100 }], free);
  check("it never steps out of one into another", !!two && !strikes(beast, two) && !strikes({ x: 0, y: -160, r: 100 }, two));
}

// --- the Searing Blade's fire aura (aura.ts): 3 s to live, taken inside 100 of it -----------------
{
  const free = () => true;
  const hero = { x: 0, y: 0, radius: 32, speed: 300 };
  const aura = (over) => ({ x: 400, y: 0, left: 2.8, ...over });
  const go = (a, things = [], open = free, h = hero) => auraStep(h, a, 100, things, open);
  const at = (p, x, y) => !!p && p.x === x && p.y === y;
  check("aura: near, with the way clear, it walks onto it", at(go(aura()), 400, 0), go(aura()));
  check("aura: the farthest one the map makes is in reach of a fresh start", at(go(aura({ x: 500 })), 500, 0));
  check("aura: one about to burn out is let go", go(aura({ left: 0.9 })) === null);
  check("aura: …and so is a far one for a slowed hero", go(aura(), [], free, { ...hero, speed: 90 }) === null);
  const ogre = { x: 200, y: 0, r: 48 };
  const round = go(aura(), [ogre]);
  check("aura: a monster in the way is walked round", !!round && Math.abs(round.y) >= 90 && clearLine(hero, round, 32, [ogre], free), round);
  check("aura: …unless there is no time to", go(aura({ left: 1.25 }), [ogre]) === null);
  const ring = Array.from({ length: 12 }, (_, i) => ({ x: Math.cos(i * Math.PI / 6) * 110, y: Math.sin(i * Math.PI / 6) * 110, r: 32 }));
  check("aura: surrounded, it stays and fights", go(aura(), ring) === null);
  check("aura: a cliff between them is no way", go(aura(), [], (x) => x < 150 || x > 250) === null);
  const inHand = { x: -70, y: 0, r: 40 };
  check("aura: the monster it is hitting does not hold it when the aura is behind it", at(go(aura(), [inHand]), 400, 0));
  check("aura: …and does when the aura is behind the monster", !at(go(aura({ x: -400 }), [inHand]), -400, 0));
  check("aura: a body on the far side of it is not in the way", at(go(aura(), [{ x: 480, y: 0, r: 48 }]), 400, 0));
}

// --- chat ---------------------------------------------------------------------------------------
const heardAs = { "hi guys": "hello", "glhf": "hello", "help": "help", "defend the pillar!": "help", "pls come back": "help",
  "back to pillar": "help", "status?": "status", "u ok?": "status", "how much hp": "status", "what build?": "build",
  "what are u going": "build", "ty": "thanks", "thanks man": "thanks", "gg": "praise", "nice one": "praise",
  "hey help me": "help", "gg help the pillar": "help", "lol": null, "where is the shop": null, "this map is hard": null };
for (const [text, want] of Object.entries(heardAs)) check(`chat: "${text}" → ${want}`, readLine(text) === want, readLine(text));
// Its OWN lines may well read as an ask ("low hp, backing off" is a status word): what keeps two
// computers from answering each other is that `heard` skips every line from its own seats.
check("status reads as numbers", statusLine(0.72, 0.4, 6) === "72% hp, 40% mana, day 6" && statusLine(0.5, null, 0) === "50% hp");
check("every build says what it is", BUILDS.every((b) => buildLine(b).length > 0));

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall Test of Balance checks passed");
process.exit(failed ? 1 : 0);
