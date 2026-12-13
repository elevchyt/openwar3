// Headless check of Computer+ on Mini Dota (src/ai/plus/minidota/, docs/mini-dota-ai.md): is this the
// map, what suits which hero, what is a drink, and that the three difficulties are a ladder. Plus the
// shared question behind the "Computer+ Compatible" sash (src/ai/plus/customMaps.ts).
// Run: pnpm sim:test
//
// An item is read by what it DOES and never by its id or its words (the copies sell different
// catalogues in three languages), so what is pinned is the brief: an item fits its hero. The weights
// are OURS.
const { join } = require("node:path");
const REPO = join(__dirname, "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const B = (...f) => require(join(REPO, ".sim-build", "src", ...f));
const { soloSeats, isMiniDotaScript, MINI_DOTA_FUNCTIONS, MINI_DOTA_SEATS, sideOf, enemySide, WEST, EAST } = B("ai", "plus", "minidota", "map.js");
const { worth, suits, drinkOf, isSalve, isClarity, isLumber, pressOf } = B("ai", "plus", "minidota", "items.js");
const { MINI_DOTA_EASY: E, MINI_DOTA_NORMAL: N, MINI_DOTA_INSANE: I } = B("ai", "plus", "minidota", "profile.js");
const { customMapForPlus, soloComputerSeats } = B("ai", "plus", "customMaps.js");
const { CANDY_SCRIPT_MARKERS } = B("ai", "plus", "candy", "map.js");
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

// --- the ladder -------------------------------------------------------------------------------
check("each rung looks more often", E.think > N.think && N.think > I.think);
check("…misjudges a creep's life less", E.hitError > N.hitError && N.hitError > I.hitError && I.hitError === 0);
check("…follows a kill further and sees it sooner", E.killHp < N.killHp && N.killHp < I.killHp && E.chase < N.chase && N.chase < I.chase);
check("…shops better", E.shopSkill < N.shopSkill && N.shopSkill < I.shopSkill);
check("Easy neither last hits, denies, focuses nor minds a tower", !E.lastHit && !E.deny && !E.focus && !E.towerSense && !E.safeSip);
check("Normal and Insane do all five", [N, I].every((p) => p.lastHit && p.deny && p.focus && p.towerSense && p.safeSip));

if (failed) { console.log(`\n${failed} check(s) FAILED`); process.exit(1); }
console.log("\nall Mini Dota Computer+ checks passed");
