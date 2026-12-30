// The game cache between players (src/jass/natives/gamecache.ts `sync`): what one machine stores in a
// GetLocalPlayer block is its own until SyncStored… sends it to the rest. A whole-game mod learns each
// player's race this way (src/mods/races.ts); the loop is the shape of Empire of the Tides' own.
//
// Run: pnpm jass:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
const BUILD = join(REPO, ".jass-build", "src", "jass");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".jass-build"));
const { buildInterpreter } = require(join(BUILD, "headless.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

const SRC = `
native GetRaceIndex takes nothing returns integer
globals
    gamecache gc = null
    integer done = 0
endglobals
function Send takes integer seat returns nothing
    local player p = Player(seat)
    local string k = "P" + I2S(seat)
    local integer x
    call StoreInteger(gc, k, "flag", -1)
    if GetLocalPlayer() == p then
        call SyncStoredInteger(gc, k, "flag")
        set x = GetStoredInteger(gc, k, "race")
        call StoreInteger(gc, k, "race", GetRaceIndex())
        call SyncStoredInteger(gc, k, "race")
        call StoreInteger(gc, k, "race", x)
        call StoreInteger(gc, k, "flag", 0)
        call SyncStoredInteger(gc, k, "flag")
        call StoreInteger(gc, k, "flag", -1)
    endif
    if GetStoredInteger(gc, k, "flag") == 0 then
        set done = done + 1
    endif
endfunction
function Init takes nothing returns nothing
    set gc = InitGameCache("races.w3v")
    call Send(0)
    call Send(1)
endfunction
function Race takes integer seat returns integer
    return GetStoredInteger(gc, "P" + I2S(seat), "race")
endfunction
function Alone takes integer seat returns integer
    call StoreInteger(gc, "a", "b", 1)
    if GetLocalPlayer() == Player(seat) then
        call StoreInteger(gc, "a", "b", 7)
    endif
    return GetStoredInteger(gc, "a", "b")
endfunction
function Percent takes integer seat returns integer
    return R2I(GetPlayerHandicap(Player(seat)) * 100. + 0.5)
endfunction
function Whole takes integer seat returns nothing
    call SetPlayerHandicap(Player(seat), 1.00)
endfunction
`;
const USER = 0, COMPUTER = 1; // common.j MAP_CONTROL
const seat = (index, controller, modRace) => ({ index, raceIndex: 1, modRace, controller, team: index, startLocation: index });
for (const [who, local] of [["on a player's machine", 0], ["where nobody sits (the rules' own thread)", 28]]) {
  const interp = buildInterpreter([SRC]);
  interp.rt.applyLobby([seat(0, USER, 5), seat(1, USER, 9), seat(2, COMPUTER, 12), seat(3, USER)], local);
  const call = (fn, ...a) => { const v = interp.callFunction(fn, a.map((n) => ({ k: "int", n }))); return v?.n ?? null; };
  call("Init");
  check(`${who}: every player's race is heard`, [call("Race", 0), call("Race", 1)], [5, 9]);
  check("…and each had answered", interp.rt.globals.get("done").n, 2);
  check("what another player stores and does not send stays theirs", call("Alone", 1), 1);
  check("a computer's race is in its handicap", [call("Percent", 2), call("Percent", 0)], [12, 100]);
  call("Whole", 2);
  check("…until the script sets the real one", call("Percent", 2), 100);
}

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all ok");
