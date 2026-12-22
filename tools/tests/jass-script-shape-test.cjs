// Every accepted build's common.j / Blizzard.j, put into 1.30.4's shape as they are read
// (src/jass/scriptShape.ts). The engine raises 1.30.4's event numbers and answers 1.30.4's
// natives; an older build moved some numbers (1.29: every SELL_ITEM / SPELL_* trigger was deaf —
// Founders of the North's Location Obelisk), wrote the player table as literals (≤ 1.28), and
// lacks what was added since (hashtables, 1.24; the mouse events, 1.29).
//
// The free half runs on build-shaped fixtures through the real interpreter. The data half checks
// the table against the unpacked 1.30.4 install and that 1.30.4's files come through unchanged.
// The history half (JASS_HISTORY=<Luashine/jass-history>/war3extract) loads EVERY accepted build's
// real scripts and checks that each comes out stating every 1.30.4 constant with 1.30.4's value.
//
// Run: node tools/run-tests.mjs sim jass-script-shape
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
const BUILD = join(REPO, ".sim-build", "src");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { normalizeCommonJ, normalizeBlizzardJ, legacyBlizzardChunk } = require(join(BUILD, "jass", "scriptShape.js"));
const { CONSTANTS_1304, BJ_GLOBALS_1304, NATIVES_1304, TYPES_1304 } = require(join(BUILD, "jass", "scriptShapeData.js"));
const { legacyBjMissing } = require(join(BUILD, "compat", "legacyBj.js"));
const { COMPAT_PRELUDE } = require(join(BUILD, "compat", "prelude.js"));
const { buildInterpreter } = require(join(BUILD, "jass", "headless.js"));

let failed = 0;
function check(what, got, want) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) failed++;
  console.log(`${a === b ? "ok  " : "FAIL"}  ${what}`);
  if (a !== b) console.log(`        want ${b.slice(0, 400)}\n        got  ${a.slice(0, 400)}`);
}
const num = (src, name) => +new RegExp(`${name}\\s*=\\s*\\w+\\(\\s*(\\d+)`).exec(src)[1];
const value = (interp, name) => { const v = interp.rt.globals.get(name); return v === undefined ? undefined : v.n ?? v.s ?? v.b ?? v; };

// --- 1.29.2's event numbers (the rows that moved, as that build writes them) ---
const OLD = {
  EVENT_PLAYER_MOUSE_DOWN: ["playerevent", "ConvertPlayerEvent", 269, 305],
  EVENT_PLAYER_UNIT_SELL: ["playerunitevent", "ConvertPlayerUnitEvent", 272, 269],
  EVENT_PLAYER_UNIT_SELL_ITEM: ["playerunitevent", "ConvertPlayerUnitEvent", 274, 271],
  EVENT_PLAYER_UNIT_SPELL_EFFECT: ["playerunitevent", "ConvertPlayerUnitEvent", 277, 274],
  EVENT_UNIT_SELL_ITEM: ["unitevent", "ConvertUnitEvent", 291, 288],
  EVENT_PLAYER_UNIT_DEATH: ["playerunitevent", "ConvertPlayerUnitEvent", 20, 20], // never moved
};
const TYPES = `
type agent extends handle
type event extends agent
type player extends agent
type trigger extends agent
type playerevent extends event
type playerunitevent extends event
type unitevent extends event
type boolexpr extends agent
native ConvertPlayerEvent takes integer i returns playerevent
native ConvertPlayerUnitEvent takes integer i returns playerunitevent
native ConvertUnitEvent takes integer i returns unitevent
native CreateTrigger takes nothing returns trigger
native Player takes integer number returns player
native TriggerRegisterPlayerUnitEvent takes trigger t, player p, playerunitevent e, boolexpr f returns event
`;
const old129 = TYPES + "globals\n" + Object.entries(OLD).map(([n, [t, f, v]]) => `    constant ${t} ${n} = ${f}( ${v} )`).join("\n") + "\nendglobals\n";
const norm = normalizeCommonJ(old129);
for (const [name, [, , was, want]] of Object.entries(OLD)) check(`${name}: 1.29's ${was} → 1.30.4's ${want}`, num(norm, name), want);
check("a normalised file comes back unchanged", normalizeCommonJ(norm), norm);
check("a name the table does not know is left alone",
  normalizeCommonJ("constant playerunitevent EVENT_MADE_UP = ConvertPlayerUnitEvent(999)").includes("EVENT_MADE_UP = ConvertPlayerUnitEvent(999)"), true);
const MAP = `
function main takes nothing returns nothing
    call TriggerRegisterPlayerUnitEvent(CreateTrigger(), Player(0), EVENT_PLAYER_UNIT_SELL_ITEM, null)
endfunction
`;
{
  const interp = buildInterpreter([norm, MAP]);
  interp.callFunction("main", []);
  check("a SELL_ITEM trigger on a 1.29 common.j is filed under 271",
    [interp.rt.regsFor("playerUnitEvent#271").length, interp.rt.regsFor("playerUnitEvent#274").length], [1, 0]);
}

// A 1.24+ map's GUI hashtable, as the World Editor compiles it.
const USE = `
globals
    integer got = 0
    string str = "x"
    boolean had = false
endglobals
function main takes nothing returns nothing
    call InitHashtableBJ()
    call SaveIntegerBJ(42, 7, 3, GetLastCreatedHashtableBJ())
    set got = LoadIntegerBJ(7, 3, bj_lastCreatedHashtable)
    set str = LoadStringBJ(1, 1, bj_lastCreatedHashtable)
    set had = HaveSavedValue(7, bj_HASHTABLE_INTEGER, 3, bj_lastCreatedHashtable)
endfunction
`;

// --- ≤ 1.28: the player table as literals, and a 1.24+ map's GUI hashtables ---
const old128common = `type agent extends handle\ntype player extends agent\nglobals
    constant integer JASS_MAX_ARRAY_SIZE = 8192
    constant integer PLAYER_NEUTRAL_PASSIVE = 15
    constant integer PLAYER_NEUTRAL_AGGRESSIVE = 12
endglobals
native Player takes integer number returns player
`;
const old128bj = `globals
    constant integer bj_MAX_PLAYERS = 12
    constant integer bj_MAX_PLAYER_SLOTS = 16
    constant integer bj_PLAYER_NEUTRAL_VICTIM = 13
    constant integer bj_PLAYER_NEUTRAL_EXTRA = 14
    constant integer bj_CAMPAIGN_OFFSET_XO = 4
endglobals
function PercentTo255 takes real percentage returns integer
    return R2I(percentage * 2.55)
endfunction
`;
{
  const common = normalizeCommonJ(old128common), bj = normalizeBlizzardJ(old128bj), legacy = legacyBlizzardChunk(old128bj);
  check("the literals become the natives they turned into",
    ["JASS_MAX_ARRAY_SIZE = 32768", "PLAYER_NEUTRAL_AGGRESSIVE = GetPlayerNeutralAggressive()", "PLAYER_NEUTRAL_PASSIVE = GetPlayerNeutralPassive()"].map((s) => common.includes(s))
      .concat(["bj_MAX_PLAYERS = GetBJMaxPlayers()", "bj_MAX_PLAYER_SLOTS = GetBJMaxPlayerSlots()", "bj_PLAYER_NEUTRAL_VICTIM = GetBJPlayerNeutralVictim()"].map((s) => bj.includes(s))),
    [true, true, true, true, true, true]);
  const interp = buildInterpreter([common, COMPAT_PRELUDE, bj, legacy, USE]);
  interp.callFunction("main", []);
  check("a GUI hashtable round-trips on a 1.23-shaped install", [value(interp, "got"), value(interp, "str"), value(interp, "had")], [42, "", true]);
  check("PLAYER_NEUTRAL_AGGRESSIVE / bj_MAX_PLAYERS answer the engine's table",
    [value(interp, "PLAYER_NEUTRAL_AGGRESSIVE"), value(interp, "bj_MAX_PLAYERS"), value(interp, "bj_MOUSEEVENTTYPE_MOVE"), value(interp, "bj_MISSION_INDEX_XO02")],
    [12, 12, 2, 4002]);
}
check("every Blizzard.j function the table names has a body", legacyBjMissing(), []);

// --- the data half: the table IS 1.30.4's, and 1.30.4's files are left as they are ---
const SCRIPTS = join(REPO, "Warcraft III", "ExtractedData", "merged", "Scripts");
const squash = (s) => s.replace(/\s+/g, " ").trim();
function constsOf(text) {
  const out = {};
  for (const m of text.replace(/\r/g, "").matchAll(/^[ \t]*constant[ \t]+(\w+)[ \t]+(\w+)[ \t]*=[ \t]*([^\n]*?)[ \t]*(?:\/\/[^\n]*)?$/gm)) out[m[2]] = [m[1], squash(m[3])];
  return out;
}
if (fs.existsSync(join(SCRIPTS, "common.j"))) {
  const common = fs.readFileSync(join(SCRIPTS, "common.j"), "latin1"), bj = fs.readFileSync(join(SCRIPTS, "Blizzard.j"), "latin1");
  const c = constsOf(common), b = constsOf(bj);
  check("every constant row is 1.30.4's common.j", Object.entries(CONSTANTS_1304).filter(([n, row]) => JSON.stringify(c[n]) !== JSON.stringify(row)).map(([n]) => n), []);
  check("every constant Blizzard.j row is 1.30.4's", Object.entries(BJ_GLOBALS_1304).filter(([n, row]) => row[0] && JSON.stringify(b[n]) !== JSON.stringify([row[1], row[2]])).map(([n]) => n), []);
  check("1.30.4's common.j is left exactly as it is", normalizeCommonJ(common) === common, true);
  check("1.30.4's Blizzard.j is left exactly as it is", normalizeBlizzardJ(bj) === bj, true);
  check("1.30.4's Blizzard.j lacks nothing", legacyBlizzardChunk(bj), "");
} else console.log("skip  1.30.4 scripts (run `pnpm data:extract`)");

// --- the history half: every accepted build ---
const HISTORY = process.env.JASS_HISTORY;
if (HISTORY && fs.existsSync(join(SCRIPTS, "common.j"))) {
  const want = constsOf(fs.readFileSync(join(SCRIPTS, "common.j"), "latin1"));
  const wantBj = constsOf(fs.readFileSync(join(SCRIPTS, "Blizzard.j"), "latin1"));
  const readIn = (dir, file) => { const s = fs.readdirSync(dir).find((x) => /^scripts$/i.test(x)); const f = fs.readdirSync(join(dir, s)).find((x) => x.toLowerCase() === file.toLowerCase()); return fs.readFileSync(join(dir, s, f), "latin1"); };
  for (const v of fs.readdirSync(HISTORY).filter((x) => /^TFT-v1\.(1[7-9]|2\d|3[01])[.a-z]/.test(x)).sort()) {
    const common = normalizeCommonJ(readIn(join(HISTORY, v), "common.j"));
    const rawBj = readIn(join(HISTORY, v), "Blizzard.j"), bj = normalizeBlizzardJ(rawBj), legacy = legacyBlizzardChunk(rawBj);
    const got = { ...constsOf(common), ...constsOf(bj), ...constsOf(legacy) };
    const off = Object.entries({ ...want, ...wantBj }).filter(([n, row]) => JSON.stringify(got[n]) !== JSON.stringify(row)).map(([n]) => n);
    let loaded = "loads";
    try {
      const interp = buildInterpreter([common, COMPAT_PRELUDE, bj, legacy, USE]);
      interp.callFunction("main", []);
      const vals = ["PLAYER_NEUTRAL_AGGRESSIVE", "bj_MAX_PLAYERS", "got", "had"].map((n) => value(interp, n));
      if (JSON.stringify(vals) !== "[12,12,42,true]") loaded = `values: ${JSON.stringify(vals)}`;
    } catch (e) { loaded = String(e).slice(0, 200); }
    check(`${v}: every 1.30.4 constant at its value; loads; GUI hashtable works`, [off, loaded], [[], "loads"]);
  }
} else console.log("skip  every build (set JASS_HISTORY=<Luashine/jass-history>/war3extract)");

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
