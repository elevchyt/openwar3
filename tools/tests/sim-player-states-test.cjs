// Every `playerstate` in common.j, read and written THROUGH THE SCRIPT.
//
// common.j names seventeen player states. The resources, food and bounty ones went to the sim
// long ago; nine did not, and fell through `SetPlayerState` (dropped) and `GetPlayerState` (0):
//
//   GAME_RESULT 0, PLACED 9, OBSERVER_ON_DEATH 10, OBSERVER 11, UNFOLLOWABLE 12
//     — facts about the SEAT, kept on the script's own player record (JassPlayer).
//   GOLD/LUMBER_UPKEEP_RATE 13/14, GOLD/LUMBER_GATHERED 15/16
//     — facts about the ECONOMY, kept by the sim (SimWorld.upkeepRate / gatheredOf) and reached
//       through `authorityHooks`, exactly as a match reaches them.
//
// The gathered pair is the one the stock script itself USES: Blizzard.j's `AdjustPlayerStateBJ`
// adds every positive gold or lumber grant to them by reading and writing them, so with the
// read answering 0 the "Total gold gathered" a map reads back was only ever its last grant.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const { readFileSync } = require("node:fs");
const { requireInstallScripts } = require("../jass-install-scripts.cjs");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { SimWorld } = B("sim", "world.js");
const { PathingGrid } = B("sim", "pathing.js");
const { buildInterpreter } = B("jass", "headless.js");
const { authorityHooks } = B("game", "jassHooks.js");

const SCRIPTS = requireInstallScripts("common.j", "Blizzard.j");
const COMMON_J = readFileSync(join(SCRIPTS, "common.j"), "latin1");
const BLIZZARD_J = readFileSync(join(SCRIPTS, "Blizzard.j"), "latin1");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

const grid = new PathingGrid({ width: 64, height: 64, flags: new Uint8Array(64 * 64) }, [0, 0]);
const sim = new SimWorld(grid, 1);
let foodUsed = 0;
const observerCalls = [];
sim.foodUsedOf = () => foodUsed;
// The authority, as far as these states reach it: the sim's own methods, everything else inert.
const authority = new Proxy(
  {
    stashFor: (p) => sim.stashOf(p),
    setPlayerResource: (p, res, v) => (sim.stashOf(p)[res] = v),
    upkeepRate: (p, res) => sim.upkeepRate(p, res),
    setUpkeepRate: (p, res, v) => sim.setUpkeepRate(p, res, v),
    gatheredOf: (p) => sim.gatheredOf(p),
    setGathered: (p, res, v) => sim.setGathered(p, res, v),
    setPlayerObserver: (p, on) => observerCalls.push([p, on]),
  },
  { get: (t, k) => (k in t ? t[k] : () => 0) },
);

const SRC = `
globals
    integer r = 0
endglobals
function St takes integer p, playerstate s returns integer
    return GetPlayerState(Player(p), s)
endfunction
function Put takes integer p, playerstate s, integer v returns nothing
    call SetPlayerState(Player(p), s, v)
endfunction
function Obs takes integer p returns boolean
    return IsPlayerObserver(Player(p))
endfunction
function Grant takes integer p, integer gold returns nothing
    call AdjustPlayerStateBJ(gold, Player(p), PLAYER_STATE_RESOURCE_GOLD)
endfunction
function Lose takes integer p returns nothing
    call RemovePlayer(Player(p), PLAYER_GAME_RESULT_DEFEAT)
endfunction
`;
const interp = buildInterpreter([COMMON_J, BLIZZARD_J, SRC], { hooks: authorityHooks(authority) });
interp.callFunction("InitBlizzard", []);
const G = (name) => interp.rt.globals.get(name);
const st = (p, s) => interp.callFunction("St", [{ k: "int", n: p }, G(s)]).n;
const put = (p, s, v) => interp.callFunction("Put", [{ k: "int", n: p }, G(s), { k: "int", n: v }]);

console.log("GOLD/LUMBER_GATHERED (15/16): the sim's running totals");
check("a fresh player has gathered nothing", [st(0, "PLAYER_STATE_GOLD_GATHERED"), st(0, "PLAYER_STATE_LUMBER_GATHERED")], [0, 0]);
sim.noteGathered(0, 70, 25); // what a deposit does (private in TS, the call the harvest paths make)
check("a banked harvest counts", [st(0, "PLAYER_STATE_GOLD_GATHERED"), st(0, "PLAYER_STATE_LUMBER_GATHERED")], [70, 25]);
interp.callFunction("Grant", [{ k: "int", n: 0 }, { k: "int", n: 500 }]);
check("AdjustPlayerStateBJ's grant is added to it (Blizzard.j's read-modify-write)", st(0, "PLAYER_STATE_GOLD_GATHERED"), 570);
check("…and to the bank", sim.stashOf(0).gold, 500);
put(0, "PLAYER_STATE_LUMBER_GATHERED", 9);
check("a write lands", sim.gatheredOf(0).lumber, 9);
check("…per player", st(1, "PLAYER_STATE_GOLD_GATHERED"), 0);

console.log("\nGOLD/LUMBER_UPKEEP_RATE (13/14): the percent the band keeps back");
foodUsed = 30;
check("No Upkeep: 0 %", st(0, "PLAYER_STATE_GOLD_UPKEEP_RATE"), 0);
foodUsed = 60;
check("Low Upkeep: 30 %", st(0, "PLAYER_STATE_GOLD_UPKEEP_RATE"), 30);
foodUsed = 90;
check("High Upkeep: 60 %", st(0, "PLAYER_STATE_GOLD_UPKEEP_RATE"), 60);
check("lumber pays none in the stock bands", st(0, "PLAYER_STATE_LUMBER_UPKEEP_RATE"), 0);
put(2, "PLAYER_STATE_GOLD_UPKEEP_RATE", 0);
check("a script's 0 holds whatever the food", st(2, "PLAYER_STATE_GOLD_UPKEEP_RATE"), 0);
check("…and is that player's alone", st(0, "PLAYER_STATE_GOLD_UPKEEP_RATE"), 60);
put(2, "PLAYER_STATE_LUMBER_UPKEEP_RATE", 50);
check("a lumber rate can be written", st(2, "PLAYER_STATE_LUMBER_UPKEEP_RATE"), 50);
check("…and is what the deposit is taxed by", sim.upkeepShare(2, "lumber"), 0.5);
check("…while the gold share follows its own write", sim.upkeepShare(2, "gold"), 1);

console.log("\nthe SEAT states (0, 9-12): kept on the script's player record");
check("GAME_RESULT of a player still playing is NEUTRAL (3)", st(3, "PLAYER_STATE_GAME_RESULT"), 3);
interp.callFunction("Lose", [{ k: "int", n: 3 }]);
check("RemovePlayer(DEFEAT) is read back as DEFEAT (1)", st(3, "PLAYER_STATE_GAME_RESULT"), 1);
put(4, "PLAYER_STATE_GAME_RESULT", 0);
check("…and the state itself can be written", st(4, "PLAYER_STATE_GAME_RESULT"), 0);
put(4, "PLAYER_STATE_PLACED", 2);
check("PLACED reads back", st(4, "PLAYER_STATE_PLACED"), 2);
check("OBSERVER_ON_DEATH follows the lobby's map flag (off here)", st(4, "PLAYER_STATE_OBSERVER_ON_DEATH"), 0);
interp.rt.mapFlags |= 32; // MAP_OBSERVERS_ON_DEATH
check("…on, when the lobby set it", st(4, "PLAYER_STATE_OBSERVER_ON_DEATH"), 1);
put(4, "PLAYER_STATE_OBSERVER_ON_DEATH", 0);
check("…and a player's own write wins", st(4, "PLAYER_STATE_OBSERVER_ON_DEATH"), 0);
interp.rt.watchers.add(5);
check("OBSERVER: a watcher of the lobby's reads 1", st(5, "PLAYER_STATE_OBSERVER"), 1);
check("…a seated player 0", st(4, "PLAYER_STATE_OBSERVER"), 0);
put(4, "PLAYER_STATE_OBSERVER", 1);
check("a script-made observer reads 1", st(4, "PLAYER_STATE_OBSERVER"), 1);
check("…and IsPlayerObserver agrees", interp.callFunction("Obs", [{ k: "int", n: 4 }]).b, true);
check("…and the ENGINE is told, to give the player the whole map", JSON.stringify(observerCalls), JSON.stringify([[4, true]]));
put(4, "PLAYER_STATE_OBSERVER", 0);
check("un-making it tells the engine too", JSON.stringify(observerCalls.at(-1)), JSON.stringify([4, false]));
check("…and the script reads 0", st(4, "PLAYER_STATE_OBSERVER"), 0);
interp.callFunction("SetPlayerFlagBJ", [G("PLAYER_STATE_UNFOLLOWABLE"), { k: "bool", b: true }, interp.rt.playerHandle(4)]);
check("UNFOLLOWABLE through the editor's SetPlayerFlagBJ", interp.callFunction("IsPlayerFlagSetBJ", [G("PLAYER_STATE_UNFOLLOWABLE"), interp.rt.playerHandle(4)]).b, true);

console.log(failed ? `\n${failed} FAILED` : "\nall player-state checks passed");
process.exit(failed ? 1 : 0);
