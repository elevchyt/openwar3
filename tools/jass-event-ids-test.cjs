// An older install's common.j numbers its events differently, and the engine raises 1.30.4's
// numbers (src/jass/eventIds.ts). On 1.29 every SELL_ITEM / SPELL_* trigger a map registered was
// listening on a number nothing ever raised — Founders of the North's Location Obelisk.
//
// The free half normalises 1.29.2's declarations (the rows that moved, as that build writes them)
// and registers a SELL_ITEM trigger through the real interpreter. The data half, when the install
// is unpacked, checks the table against 1.30.4's own common.j.
//
// Run: node tools/run-tests.mjs sim jass-event-ids
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..");
const BUILD = join(REPO, ".sim-build", "src");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { EVENT_IDS_1304, normalizeCommonJ } = require(join(BUILD, "jass", "eventIds.js"));
const { buildInterpreter } = require(join(BUILD, "jass", "headless.js"));

let failed = 0;
function check(what, got, want) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) failed++;
  console.log(`${a === b ? "ok  " : "FAIL"}  ${what}`);
  if (a !== b) console.log(`        want ${b}\n        got  ${a}`);
}

// 1.29.2's numbers for the constants that moved (read off its Scripts\common.j).
const OLD = {
  EVENT_PLAYER_MOUSE_DOWN: ["playerevent", "ConvertPlayerEvent", 269],
  EVENT_PLAYER_UNIT_SELL: ["playerunitevent", "ConvertPlayerUnitEvent", 272],
  EVENT_PLAYER_UNIT_SELL_ITEM: ["playerunitevent", "ConvertPlayerUnitEvent", 274],
  EVENT_PLAYER_UNIT_SPELL_EFFECT: ["playerunitevent", "ConvertPlayerUnitEvent", 277],
  EVENT_UNIT_SELL_ITEM: ["unitevent", "ConvertUnitEvent", 291],
  EVENT_PLAYER_UNIT_DEATH: ["playerunitevent", "ConvertPlayerUnitEvent", 20], // never moved
};
const decl = Object.entries(OLD)
  .map(([n, [t, f, v]]) => `    constant ${t} ${n} = ${f}( ${v} )`).join("\n");
const old = `globals\n${decl}\nendglobals\n`;
const norm = normalizeCommonJ(old);
const num = (src, name) => +new RegExp(`${name}\\s*=\\s*\\w+\\(\\s*(\\d+)`).exec(src)[1];
for (const name of Object.keys(OLD)) check(`${name} → 1.30.4's ${EVENT_IDS_1304[name]}`, num(norm, name), EVENT_IDS_1304[name]);
check("a 1.30.4 declaration comes back unchanged", normalizeCommonJ(norm), norm);
check("a name the table does not know is left alone",
  normalizeCommonJ("constant playerunitevent EVENT_MADE_UP = ConvertPlayerUnitEvent(999)"),
  "constant playerunitevent EVENT_MADE_UP = ConvertPlayerUnitEvent(999)");

// …and a map's SELL_ITEM registration lands on the number the engine raises (271).
const NATIVES = `
type event extends handle
type player extends handle
type trigger extends event
type playerevent extends event
type playerunitevent extends event
type unitevent extends event
type boolexpr extends handle
native ConvertPlayerEvent takes integer i returns playerevent
native ConvertPlayerUnitEvent takes integer i returns playerunitevent
native ConvertUnitEvent takes integer i returns unitevent
native CreateTrigger takes nothing returns trigger
native Player takes integer number returns player
native TriggerRegisterPlayerUnitEvent takes trigger t, player p, playerunitevent e, boolexpr f returns event
`;
const MAP = `
function main takes nothing returns nothing
    call TriggerRegisterPlayerUnitEvent(CreateTrigger(), Player(0), EVENT_PLAYER_UNIT_SELL_ITEM, null)
endfunction
`;
const interp = buildInterpreter([NATIVES + normalizeCommonJ(old), MAP]);
interp.callFunction("main", []);
check("a SELL_ITEM trigger on a 1.29 common.j is filed under 271",
  [interp.rt.regsFor("playerUnitEvent#271").length, interp.rt.regsFor("playerUnitEvent#274").length], [1, 0]);

// The data half: the table IS 1.30.4's common.j.
const COMMON = join(REPO, "Warcraft III", "ExtractedData", "merged", "Scripts", "common.j");
if (fs.existsSync(COMMON)) {
  const text = fs.readFileSync(COMMON, "latin1");
  const file = {};
  for (const m of text.matchAll(/constant\s+\w+\s+(EVENT_\w+)\s*=\s*Convert\w*Event\(\s*(\d+)\s*\)/g)) file[m[1]] = +m[2];
  check("the table is 1.30.4's common.j, row for row", EVENT_IDS_1304, file);
  check("1.30.4's common.j is left exactly as it is", normalizeCommonJ(text) === text, true);
} else console.log("skip  1.30.4 common.j (run `pnpm data:extract`)");

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
