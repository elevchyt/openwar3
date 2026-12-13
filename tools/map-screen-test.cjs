// What a JOINED player sees of the map's own screen (docs/multiplayer.md "The map's screen").
//
// Only the host runs the map's script, so every scoreboard, countdown window and line of text a
// client shows is one the host worked out for that player and sent. Two things can go wrong, and
// each is silent: a player is shown somebody ELSE's board (or none), or the wire carries the same
// board again every time the script rewrites it.
//
// Run: node tools/run-tests.mjs sim map-screen
const { join } = require("node:path");
const REPO = join(__dirname, "..");
const BUILD = join(REPO, ".sim-build", "src");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { buildInterpreter } = require(join(BUILD, "jass", "headless.js"));
const { MapScreens, MapScreenView } = require(join(BUILD, "game", "mapScreen.js"));
const { MatchLink } = require(join(BUILD, "game", "matchLink.js"));

let failed = 0;
function check(what, got, want) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) failed++;
  console.log(`${a === b ? "ok  " : "FAIL"}  ${what}`);
  if (a !== b) console.log(`        want ${b}\n        got  ${a}`);
}

const SRC = `
globals
    multiboard mb = null
    multiboard array own
    leaderboard lb = null
    timer clock = null
    timerdialog td = null
endglobals

function Cell takes multiboard b, integer row, integer col, string s returns nothing
    local multiboarditem it = MultiboardGetItem(b, row, col)
    call MultiboardSetItemValue(it, s)
    call MultiboardReleaseItem(it)
endfunction

// One board for everybody, as most maps have it.
function Shared takes nothing returns nothing
    set mb = CreateMultiboard()
    call MultiboardSetColumnCount(mb, 2)
    call MultiboardSetRowCount(mb, 3)
    call MultiboardSetTitleText(mb, "Score")
    call Cell(mb, 0, 0, "Red")
    call Cell(mb, 0, 1, "0")
    call MultiboardDisplay(mb, true)
endfunction
function Kill takes nothing returns nothing
    call Cell(mb, 0, 1, "1")
endfunction
// The whole board written again, with nothing new in it.
function Rewrite takes nothing returns nothing
    call MultiboardSetTitleText(mb, "Score")
    call Cell(mb, 0, 0, "Red")
    call Cell(mb, 0, 1, "1")
endfunction
// "You" in one player's own row, then something for everybody.
function MarkFor takes integer seat returns nothing
    if GetLocalPlayer() == Player(seat) then
        call Cell(mb, 1, 0, "You " + I2S(seat))
    endif
endfunction
function EveryoneAgain takes nothing returns nothing
    call Cell(mb, 2, 0, "all")
endfunction

// Survival Chaos: a board each.
function OwnBoards takes nothing returns nothing
    local integer i = 0
    loop
        exitwhen i > 9
        set own[i] = CreateMultiboard()
        call MultiboardSetColumnCount(own[i], 1)
        call MultiboardSetRowCount(own[i], 1)
        call MultiboardSetTitleText(own[i], "Board " + I2S(i))
        if GetLocalPlayer() == Player(i) then
            call MultiboardDisplay(own[i], true)
        endif
        set i = i + 1
    endloop
endfunction
// …and the same thing said inside the call.
function OwnByArgument takes integer seat returns nothing
    call MultiboardDisplay(mb, GetLocalPlayer() == Player(seat))
endfunction
function Suppress takes integer seat returns nothing
    if GetLocalPlayer() == Player(seat) then
        call MultiboardSuppressDisplay(true)
    endif
endfunction

function Leaders takes nothing returns nothing
    set lb = CreateLeaderboard()
    call LeaderboardSetLabel(lb, "Kills")
    call LeaderboardAddItem(lb, "Blue", 7, Player(5))
    call PlayerSetLeaderboard(Player(5), lb)
    call LeaderboardDisplay(lb, true)
endfunction

function Countdown takes nothing returns nothing
    set clock = CreateTimer()
    call TimerStart(clock, 60, false, null)
    set td = CreateTimerDialog(clock)
    call TimerDialogSetTitle(td, "Next wave")
    call TimerDialogDisplay(td, true)
endfunction
function Hurry takes nothing returns nothing
    call TimerStart(clock, 10, false, null)
endfunction

function Say takes nothing returns nothing
    call DisplayTimedTextToPlayer(GetLocalPlayer(), 0, 0, 10, "for everybody")
    call DisplayTimedTextToPlayer(Player(5), 0, 0, 5, "for five")
    if GetLocalPlayer() == Player(9) then
        call DisplayTimedTextToPlayer(Player(9), 0, 0, 5, "for nine")
        call DisplayTimedTextToPlayer(Player(5), 0, 0, 5, "never read")
    endif
endfunction
`;

const seat = (index) => ({ index, controller: 0, team: 0, raceIndex: 1, startLocation: index, name: `P${index}` });

/** A host at seat 0 with two players elsewhere, 5 and 9, each with the view their machine draws. */
function match() {
  const interp = buildInterpreter([SRC]);
  const { rt } = interp;
  rt.applyLobby([seat(0), seat(5), seat(9)], 0);
  const here = [];
  let screens = null;
  rt.hooks = {
    displayText: (p, msg, secs) => (p === 0 ? here.push(msg) : screens?.say(p, msg, secs)),
    clearText: (p) => (p === 0 ? (here.length = 0) : screens?.clear(p)),
  };
  for (const p of [5, 9]) rt.screens.remote.add(p);
  const views = new Map([[5, new MapScreenView()], [9, new MapScreenView()]]);
  const wire = [];
  const lines = new Map([[5, []], [9, []]]);
  screens = new MapScreens(rt, (p, msg) => {
    const text = JSON.stringify(msg); // as it crosses: nothing shared, nothing JSON cannot say
    wire.push({ p, bytes: text.length, msg });
    const got = JSON.parse(text);
    views.get(p).take(got);
    for (const l of got.m ?? []) l ? lines.get(p).push(l[0]) : (lines.get(p).length = 0);
    return true;
  });
  const call = (name, ...n) => interp.callFunction(name, n.map((v) => ({ k: "int", n: v })));
  const run = (secs) => {
    for (let t = 0; t < secs - 1e-9; t += 0.05) {
      interp.advanceTime(0.05);
      screens.tick(0.05);
      for (const v of views.values()) v.advance(0.05);
    }
  };
  run(0.5);
  wire.length = 0;
  return { interp, rt, views, wire, lines, here, screens, call, run };
}
const board = (v) => (v.multiboards[0] ? { title: v.multiboards[0].title, cells: v.multiboards[0].items.map((i) => i.value) } : null);

console.log("a board for everybody reaches the players who are not here");
{
  const m = match();
  m.call("Shared");
  m.run(0.5);
  const want = { title: "Score", cells: ["Red", "0", "", "", "", ""] };
  check("player 5", board(m.views.get(5)), want);
  check("player 9", board(m.views.get(9)), want);
  m.wire.length = 0;
  m.call("Kill");
  m.run(0.5);
  check("a late change arrives", board(m.views.get(5)).cells[1], "1");
  check("…as the one cell that changed", m.wire.map((w) => w.msg.b), [{ c: [[1, "1", "", 0, 3, 4294967295]] }, { c: [[1, "1", "", 0, 3, 4294967295]] }]);
  m.wire.length = 0;
  for (let i = 0; i < 100; i++) { m.call("Rewrite"); m.run(0.05); }
  check("a board rewritten twenty times a second with the same words sends nothing", m.wire.length, 0);
  check("nobody else's copy was ever made", m.rt.screens.seen(5, m.rt.multiboards[0]) === m.rt.multiboards[0], true);
}

console.log("\na cell for one player");
{
  const m = match();
  m.call("Shared");
  for (const p of [0, 5]) m.call("MarkFor", p);
  m.call("EveryoneAgain");
  m.run(0.5);
  check("here", m.rt.multiboards[0].items.map((i) => i.value)[2], "You 0");
  check("player 5 has their own", board(m.views.get(5)).cells[2], "You 5");
  check("player 9 has neither", board(m.views.get(9)).cells[2], "");
  check("and what came after is on every copy", [0, 5, 9].map((p) => m.rt.screens.seen(p, m.rt.multiboards[0]).items[4].value), ["all", "all", "all"]);
}

console.log("\na board each");
{
  const m = match();
  m.call("OwnBoards");
  m.run(0.5);
  check("here, our own alone", m.rt.multiboards.filter((b) => b.displayed).map((b) => b.title), ["Board 0"]);
  check("player 5's", board(m.views.get(5))?.title, "Board 5");
  check("player 9's", board(m.views.get(9))?.title, "Board 9");
  const n = match();
  n.call("Shared");
  n.call("OwnByArgument", 9);
  n.run(0.5);
  check("shown by an argument: not here, not to 5, to 9", [n.rt.multiboards[0].displayed, !!board(n.views.get(5)), !!board(n.views.get(9))], [false, false, true]);
  n.call("Suppress", 9);
  n.run(0.5);
  check("suppressed for one", [n.rt.multiboardSuppressed, n.views.get(5).suppressed, n.views.get(9).suppressed, !!board(n.views.get(9))], [false, false, true, false]);
}

console.log("\nfolding a board is the player's own");
{
  const m = match();
  m.call("Shared");
  m.run(0.5);
  m.rt.screens.foldHere(m.rt.multiboards[0]);
  m.call("Kill");
  m.run(0.5);
  check("ours is folded and theirs is not", [m.rt.multiboards[0].minimized, m.views.get(5).multiboards[0].minimized], [true, false]);
  const theirs = m.views.get(5).multiboards[0];
  theirs.minimized = true;
  m.call("Rewrite");
  m.interp.callFunction("EveryoneAgain", []);
  m.run(0.5);
  check("their click outlives the next change", [m.views.get(5).multiboards[0].minimized, m.views.get(5).multiboards[0].items[4].value], [true, "all"]);
}

console.log("\nleaderboards and countdowns");
{
  const m = match();
  m.call("Leaders");
  m.call("Countdown");
  m.run(0.5);
  check("the leaderboard is its player's", [m.views.get(5).leaderboard?.items[0].value, m.views.get(9).leaderboard], [7, null]);
  m.wire.length = 0;
  m.run(20);
  // How far that player's window is from the timer itself, to the second.
  const off = (p) => Math.round(m.views.get(p).secondsOf(m.views.get(p).timerDialogs[0]) - m.rt.timerDialogSeconds(m.rt.timerDialogs[0]));
  check("a countdown runs there by itself", [m.wire.length, off(5)], [0, 0]);
  m.call("Hurry");
  m.run(1);
  check("…and is put right when the script moves it", [m.wire.length, off(9)], [2, 0]);
}

console.log("\nlines of text go to whoever they were for, once");
{
  const m = match();
  m.call("Say");
  m.run(0.5);
  check("here", m.here, ["for everybody"]);
  check("player 5", m.lines.get(5), ["for everybody", "for five"]);
  check("player 9", m.lines.get(9), ["for everybody", "for nine"]);
}

console.log("\na player who comes back is sent the whole screen");
{
  const m = match();
  m.call("Shared");
  m.call("Countdown");
  m.run(0.5);
  m.views.set(5, new MapScreenView());
  m.wire.length = 0;
  m.screens.owe(5);
  m.run(0.5);
  check("board and countdown both", [board(m.views.get(5))?.cells[0], m.views.get(5).timerDialogs[0]?.title], ["Red", "Next wave"]);
  check("to them alone", [...new Set(m.wire.map((w) => w.p))], [5]);
  m.rt.screens.leave(5);
  m.wire.length = 0;
  m.call("Kill");
  m.run(0.5);
  check("and nothing once they have left", [...new Set(m.wire.map((w) => w.p))], [9]);
}

console.log("\nover the link");
{
  const channel = () => ({ sent: [], send(data, to) { this.sent.push([to, data]); }, onPeerData: () => {}, onPeerRejoin: () => {}, onPeerLeave: () => {}, onRoomClosed: () => {} });
  const SEATS = [{ id: 0, peer: 1 }, { id: 5, peer: 2 }, { id: 9, peer: 3 }];
  const c = channel();
  const client = new MatchLink(c, 5, SEATS, 1);
  const got = [];
  client.onMapScreen = (msg) => got.push(msg);
  c.onPeerData(3, { k: "scr", m: [["forged", 1]] });
  c.onPeerData(1, { k: "scr", m: [["real", 1]] });
  check("only the host's word is taken", got.map((g) => g.m[0][0]), ["real"]);
  const h = channel();
  const host = new MatchLink(h, 0, SEATS, 1);
  const back = [];
  host.onPlayerBack = (p) => back.push(p);
  check("addressed, never broadcast", [host.sendMapScreen(9, { k: "scr" }), host.sendMapScreen(0, { k: "scr" }), h.sent.map((s) => s[0])], [true, false, [3]]);
  h.onPeerRejoin(2);
  h.onPeerData(3, { k: "scrreq" });
  check("a rejoin and a request both owe that player", back, [5, 9]);
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
