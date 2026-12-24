// Headless check of Computer+ on Mini Dota (src/ai/plus/mini-dota/, docs/mini-dota-ai.md): is this the
// map, what suits which hero, what is a drink, and that the three difficulties are a ladder. Plus the
// shared question behind the "Computer+ Compatible" sash (src/ai/plus/customMaps.ts).
// Run: pnpm sim:test
//
// An item is read by what it DOES and never by its id or its words (the copies sell different
// catalogues in three languages), so what is pinned is the brief: an item fits its hero. The weights
// are OURS.
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const B = (...f) => require(join(REPO, ".sim-build", "src", ...f));
const { soloSeats, isMiniDotaScript, MINI_DOTA_FUNCTIONS, MINI_DOTA_SEATS, sideOf, enemySide, WEST, EAST } = B("ai", "plus", "mini-dota", "map.js");
const { worth, suits, drinkOf, isSalve, isClarity, isLumber, pressOf, teaches } = B("ai", "plus", "mini-dota", "items.js");
const { MINI_DOTA_EASY: E, MINI_DOTA_NORMAL: N, MINI_DOTA_INSANE: I } = B("ai", "plus", "mini-dota", "profile.js");
const { strikeDamage, campCost, placeOf, readCampCall, burstOnHero, STRIKE_WINDOW } = B("ai", "plus", "mini-dota", "team.js");
const CHAT = B("ai", "plus", "mini-dota", "chat.js");
const { readCandyCall, namedHero } = B("ai", "plus", "extreme-candy-war", "chat.js");
const { customMapForPlus, soloComputerSeats } = B("ai", "plus", "customMaps.js");
const { CANDY_SCRIPT_MARKERS } = B("ai", "plus", "extreme-candy-war", "map.js");
const { MELEE_INIT_FUNCS } = B("world", "triggers.js");
const { PrimaryAttribute: A } = B("data", "enums.js");

let failed = 0;
function check(what, ok, detail) {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok && detail !== undefined) console.log(`        ${JSON.stringify(detail)}`);
}

// --- is it the map ----------------------------------------------------------------------------
const has = (names) => ({ has: (n) => names.includes(n) });
check("all the map's triggers → Mini Dota", isMiniDotaScript(has([...MINI_DOTA_FUNCTIONS, "main"])));
check("one missing → not", MINI_DOTA_FUNCTIONS.every((f) => !isMiniDotaScript(has(MINI_DOTA_FUNCTIONS.filter((g) => g !== f)))));
check("ten hero seats; 5 and 11 are the map's armies", MINI_DOTA_SEATS.size === 10 && !MINI_DOTA_SEATS.has(5) && !MINI_DOTA_SEATS.has(11));
check("a seat knows its side", sideOf(3) === WEST && sideOf(8) === EAST && sideOf(5) === null);
check("…and the other one, a loaded save's copy included", enemySide(WEST) === EAST && enemySide({ ...EAST }) === WEST);

// --- may it be played: the sash ---------------------------------------------------------------
const map = (source, isMelee = false, meleeFuncs = []) => ({ isMelee, script: { source, meleeFuncs } });
check("a melee map wears no sash, whatever its script says", !customMapForPlus(map("", true)) && !customMapForPlus(map("", true, [...MELEE_INIT_FUNCS])));
check("…nor does one that is melee by its script alone (a W3Champions ladder map)", !customMapForPlus(map("", false, [...MELEE_INIT_FUNCS])));
check("Mini Dota is", customMapForPlus(map(MINI_DOTA_FUNCTIONS.map((f) => `function ${f} takes nothing returns nothing`).join("\n"))));
check("Extreme Candy War is", customMapForPlus(map(CANDY_SCRIPT_MARKERS.map((g) => `trigger ${g} = null`).join("\n"))));
check("a name inside a longer one is not it", !customMapForPlus(map(CANDY_SCRIPT_MARKERS.map((g) => `trigger ${g}_2 = null`).join("\n"))));
check("any other custom map is not", !customMapForPlus(map("function main takes nothing returns nothing")));

// --- the Custom Game screen opens it three a side ----------------------------------------------
const fills = (...taken) => [...soloSeats(new Set(taken))].join();
check("you on the first seat, the armies on 5 and 11 → 1, 2 and 6, 7, 8", fills(0, 5, 11) === "1,2,6,7,8", fills(0, 5, 11));
check("an observer's game is three computers a side", fills(5, 11) === "0,1,2,6,7,8", fills(5, 11));
check("a side that has its three gets nobody", fills(0, 1, 2, 3, 6, 7, 8) === "", fills(0, 1, 2, 3, 6, 7, 8));
const dota = map(MINI_DOTA_FUNCTIONS.map((f) => `function ${f} takes nothing returns nothing`).join("\n"));
check("Mini Dota is filled", soloComputerSeats(dota, new Set([0]))?.size === 5);
check("no other map is, a Computer+ one included", soloComputerSeats(map(CANDY_SCRIPT_MARKERS.map((g) => `trigger ${g} = null`).join("\n")), new Set([0])) === null
  && soloComputerSeats(map("", true), new Set([0])) === null);

// --- what suits whom --------------------------------------------------------------------------
const ABIL = {
  str6: { code: "AIab", levelData: [{ data: [0, 0, 6] }] }, agi6: { code: "AIab", levelData: [{ data: [6, 0, 0] }] },
  int6: { code: "AIab", levelData: [{ data: [0, 6, 0] }] }, all5: { code: "AIab", levelData: [{ data: [5, 5, 5] }] },
  haste: { code: "AIas", levelData: [{ data: [0.2] }] }, mana: { code: "AIrm", levelData: [{ data: [0.65] }] },
  salve: { code: "AIrg", levelData: [{ data: [400, 0], duration: 45 }] }, clarity: { code: "AIrg", levelData: [{ data: [0, 100], duration: 30 }] },
  heal: { code: "AIhe", levelData: [{ data: [250] }] }, boots: { code: "AIms", levelData: [{ data: [60] }] },
  level: { code: "AIlm", levelData: [{ data: [1] }] }, xp: { code: "AIem", levelData: [{ data: [100] }] }, token: { code: "AIfs", levelData: [{ data: [1] }] },
  lumber: { code: "AIlu", levelData: [{ data: [1] }] }, blink: { code: "AIbk", levelData: [{ data: [] }] }, cleave: { code: "AIcf", levelData: [{ data: [10] }] },
};
const code = (id) => ABIL[id];
const item = (abilities, over = {}) => ({ id: abilities.join("+"), abilities, charges: 0, powerup: false, ...over });
const NONE = new Set();
const hero = (primary, ranged = false) => ({ primary, ranged });
const [STR, AGI, INT] = [hero(A.Strength), hero(A.Agility), hero(A.Intelligence, true)];
const own = new Map([[STR, "str6"], [AGI, "agi6"], [INT, "int6"]]);
for (const [h, mine] of own) {
  const others = ["str6", "agi6", "int6"].filter((x) => x !== mine);
  check(`${h.primary}: its own attribute suits it, the other two are refused`, suits(item([mine]), h, code) && others.every((x) => !suits(item([x]), h, code)));
  check(`${h.primary}: …and is worth the most`, others.every((x) => worth(item([mine]), h, code, NONE) > 2 * worth(item([x]), h, code, NONE)));
  check(`${h.primary}: all three at once suit anybody`, suits(item(["all5"]), h, code));
}
check("attack speed is an agility hero's, mana regeneration an intelligence hero's",
  worth(item(["haste"]), AGI, code, NONE) > worth(item(["haste"]), INT, code, NONE) && worth(item(["mana"]), INT, code, NONE) > worth(item(["mana"]), AGI, code, NONE));
check("a second pair of boots is worth nothing", worth(item(["boots"]), AGI, code, NONE) > 0 && worth(item(["boots"]), AGI, code, new Set(["AIms"])) === 0);

// --- drinks and buttons -----------------------------------------------------------------------
const salve = item(["salve"], { charges: 3 });
const clarity = item(["clarity"], { charges: 1 });
check("a salve is a salve and a clarity a clarity", isSalve(salve, code) && !isClarity(salve, code) && isClarity(clarity, code) && !isSalve(clarity, code));
check("both pour, and a hit ends them; a healing potion is paid at the press", drinkOf(salve, code).slow && drinkOf(clarity, code).slow && !drinkOf(item(["heal"], { charges: 1 }), code).slow);
check("no charges, no drink (1.4.3's boots carry AIrg as a dummy)", drinkOf(item(["salve"]), code) === null);
check("lumber off a shelf is lumber", isLumber(item(["lumber"], { powerup: true }), code) && !isLumber(salve, code));
check("a dagger is for blinking", pressOf(item(["blink"]), code).use === "blink" && pressOf(item(["boots"]), code) === null);

check("a tome of power teaches, and is worth several of experience", teaches(item(["level"], { powerup: true }), code) && !teaches(item(["all5"], { powerup: true }), code)
  && worth(item(["level"], { powerup: true }), STR, code, NONE) > 3 * worth(item(["xp"], { powerup: true }), STR, code, NONE) && worth(item(["xp"], { powerup: true }), STR, code, NONE) >= 5);
check("a summoning token is pressed, never bought as gear", pressOf(item(["token"], { charges: 1 }), code).use === "summon" && worth(item(["token"]), STR, code, NONE) === 0);

// --- a side together (team.ts) ----------------------------------------------------------------
const near2 = [{ nukes: 300, dps: 40, walk: 0 }, { nukes: 200, dps: 50, walk: 0 }];
check("a strike is the spells of all of them and the swings after", strikeDamage(near2, STRIKE_WINDOW) === 500 * 0.75 + 90 * STRIKE_WINDOW);
check("…and one who has to walk there brings fewer swings, never less than none", strikeDamage([{ nukes: 0, dps: 50, walk: 1 }], 3) === 100 && strikeDamage([{ nukes: 0, dps: 50, walk: 9 }], 3) === 0);
const rank = (...data) => ({ data });
check("a Storm Bolt and an Impale count for their damage, a Transmute for nothing on a hero", burstOnHero("AHtb", rank(100)) === 100 && burstOnHero("AUim", rank(600, 0, 75, 1)) === 75 && burstOnHero("ANtm", rank()) === 0);
const camp = [{ hp: 1500, dps: 40 }, { hp: 1000, dps: 40 }, { hp: 800, dps: 20 }];
const one = campCost([{ hp: 800, dps: 50 }], camp);
const three = campCost([{ hp: 800, dps: 50 }, { hp: 800, dps: 50 }, { hp: 800, dps: 50 }], camp);
check("three take a camp in a third of the time and for a ninth of the share of their life", Math.abs(one.seconds / three.seconds - 3) < 1e-9 && Math.abs(one.toll / three.toll - 9) < 1e-9, [one, three]);
check("…which one alone cannot", one.toll > 1 && three.toll < 0.6, [one, three]);
check("nobody takes nothing", campCost([], camp).toll === Infinity);
const lane = { y: -832, mid: 0 };
const places = [[-1890, 2070, "top left"], [1890, 2050, "top right"], [1590, -3280, "bottom right"], [16, -2860, "bottom middle"], [-1660, -3330, "bottom left"]];
check("1.4.3's five camps have five names", places.every(([x, y, name]) => placeOf({ x, y }, lane) === name));
for (const [, , name] of places) for (const l of CHAT.campLines(name)) {
  const c = readCampCall(l);
  check(`"${l}" is a call to that camp`, !!c && c.go && c.where.length === 2 && c.where.every((w) => name.includes(w)), c);
}
check("a person's words for it", ["go jungle", "lets do the golems", "camp bot right pls", "take top camp"].every((l) => readCampCall(l)?.go));
check("…to leave it", ["leave the camp", "stop jungling", "no camp now"].every((l) => readCampCall(l)?.go === false));
check("…and talk that asks nothing", ["camp cleared", "help at the camp", "push mid", "nice", "they are in our jungle"].every((l) => !readCampCall(l)));
check("none of its own news sends anybody to a camp", [...CHAT.CAMP_DONE_LINES, ...CHAT.CAMP_OFF_LINES, ...CHAT.CAMP_YES_LINES, ...CHAT.CAMP_NO_LINES, ...CHAT.MARKET_LINES, ...CHAT.HIRE_LINES].every((l) => !readCampCall(l)?.go),
  [...CHAT.CAMP_DONE_LINES, ...CHAT.CAMP_OFF_LINES, ...CHAT.CAMP_YES_LINES, ...CHAT.CAMP_NO_LINES, ...CHAT.MARKET_LINES, ...CHAT.HIRE_LINES].filter((l) => readCampCall(l)?.go));
// A line that readCampCall does not take goes on to the team's other parser: it must not be a call there.
const news = [...CHAT.CAMP_DONE_LINES, ...CHAT.CAMP_OFF_LINES, ...CHAT.CAMP_YES_LINES, ...CHAT.CAMP_NO_LINES, ...CHAT.MARKET_LINES, ...CHAT.HIRE_LINES].filter((l) => !readCampCall(l));
const asks = news.filter((l) => { const c = readCandyCall(l); return !!c && (c.kind === "help" || c.kind === "retreat" || (c.kind === "rally" && c.ask)); });
check("…nor calls for help, a push or a retreat", asks.length === 0, asks);
const foes = [{ id: 7, typeName: "Lich", properName: "Kel" }, { id: 8, typeName: "Mountain King", properName: "Bor" }];
check("a strike names its hero, and nobody else", CHAT.strikeLines("Lich").every((l) => namedHero(l, foes) === 7 && readCandyCall(l)?.kind !== "help" && readCandyCall(l)?.kind !== "retreat"));

// --- the ladder -------------------------------------------------------------------------------
check("each rung looks more often", E.think > N.think && N.think > I.think);
check("…misjudges a creep's life less", E.hitError > N.hitError && N.hitError > I.hitError && I.hitError === 0);
check("…follows a kill further and sees it sooner", E.killHp < N.killHp && N.killHp < I.killHp && E.chase < N.chase && N.chase < I.chase);
check("…shops better", E.shopSkill < N.shopSkill && N.shopSkill < I.shopSkill);
check("Easy neither last hits, denies, focuses nor minds a tower", !E.lastHit && !E.deny && !E.focus && !E.towerSense && !E.safeSip);
check("Normal and Insane do all five", [N, I].every((p) => p.lastHit && p.deny && p.focus && p.towerSense && p.safeSip));
check("Easy plays for itself: no strikes, no camps, no jungle shops", !E.strikes && !E.jungle && !E.market && E.hires === 0);
check("Normal and Insane play as a side, Insane with less to spare", [N, I].every((p) => p.strikes && p.jungle && p.market) && N.strikeMargin > I.strikeMargin && I.strikeMargin > 1 && N.campToll < I.campToll && N.hires < I.hires);

if (failed) { console.log(`\n${failed} check(s) FAILED`); process.exit(1); }
console.log("\nall Mini Dota Computer+ checks passed");
