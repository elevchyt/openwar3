// What a JOINED player sees of the map's own screen (docs/multiplayer.md "The map's screen").
//
// Only the host runs the map's script, so every scoreboard, countdown window and line of text a
// client shows is one the host worked out for that player and sent. Two things can go wrong, and
// each is silent: a player is shown somebody ELSE's board (or none), or the wire carries the same
// board again every time the script rewrites it.
//
// Run: node tools/run-tests.mjs sim map-screen
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
const BUILD = join(REPO, ".sim-build", "src");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { buildInterpreter } = require(join(BUILD, "jass", "headless.js"));
const { MapScreens, MapScreenView, SeatView } = require(join(BUILD, "game", "mapScreen.js"));
const { frameModel } = require(join(BUILD, "compat", "frames.js"));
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
    framehandle shared = null
    framehandle button = null
    player me = null
    integer presses = 0
    integer pressedBy = -1
endglobals

function ShowIt takes framehandle f, boolean on returns nothing
    call BlzFrameSetVisible(f, on)
endfunction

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

// The map's own panels (compat/frames.ts).
// A ping bare (every minimap) and one behind blizzard.j's PingMinimapLocForForce gate — the
// shape of Founders of the North's Location Obelisk, which pings for the player who bought.
function PingAll takes nothing returns nothing
    call PingMinimap(100.0, 200.0, 3.0)
endfunction
function PingFor takes integer seat returns nothing
    if GetLocalPlayer() == Player(seat) then
        call PingMinimapEx(300.0 + seat, 400.0, 4.0, 0, 255, 0, false)
    endif
endfunction

function Panel takes nothing returns nothing
    set shared = BlzCreateFrameByType("TEXT", "shared", null, "", 0)
    call BlzFrameSetText(shared, "v1")
    call BlzFrameSetSize(shared, 0.2, 0.05)
endfunction
function SetShared takes integer n returns nothing
    call BlzFrameSetText(shared, "v" + I2S(n))
endfunction
// One each, shown to its own player: in a block, inside the call, and through a variable.
function Bar takes integer i returns framehandle
    local framehandle f = BlzCreateFrameByType("TEXT", "bar", null, "", i)
    call BlzFrameSetText(f, "bar " + I2S(i))
    call BlzFrameSetVisible(f, false)
    return f
endfunction
function Bars takes integer how returns nothing
    local integer i = 0
    local framehandle f
    local boolean mine
    set me = GetLocalPlayer()
    loop
        exitwhen i > 9
        set f = Bar(i)
        if how == 0 then
            if GetLocalPlayer() == Player(i) then
                call BlzFrameSetVisible(f, true)
            endif
        elseif how == 1 then
            call BlzFrameSetVisible(f, GetLocalPlayer() == Player(i))
        elseif how == 2 then
            if me == Player(i) then
                call BlzFrameSetVisible(f, true)
            endif
        elseif how == 3 then
            set mine = false
            if GetLocalPlayer() == Player(i) then
                set mine = true
            endif
            call BlzFrameSetVisible(f, mine)
        elseif how == 4 then
            set mine = GetLocalPlayer() == Player(i)
            call ShowIt(f, mine)
        elseif how == 5 then
            call BlzFrameSetVisible(f, true)
            if me != Player(i) then
                call BlzFrameSetVisible(f, false)
            endif
        endif
        set i = i + 1
    endloop
endfunction
function ForOne takes integer seat returns nothing
    local framehandle f
    if GetLocalPlayer() == Player(seat) then
        set f = BlzCreateFrameByType("TEXT", "mine", null, "", 0)
    endif
endfunction
function Pressed takes nothing returns nothing
    set pressedBy = GetPlayerId(GetTriggerPlayer())
    set presses = presses + 1
endfunction
function Button takes nothing returns nothing
    local trigger t = CreateTrigger()
    set button = BlzCreateFrameByType("BUTTON", "button", null, "", 0)
    call BlzTriggerRegisterFrameEvent(t, button, ConvertFrameEventType(1))
    call TriggerAddAction(t, function Pressed)
endfunction
function ButtonOff takes integer seat returns nothing
    if GetLocalPlayer() == Player(seat) then
        call BlzFrameSetEnable(button, false)
    endif
endfunction
function ButtonGone takes nothing returns nothing
    call BlzDestroyFrame(button)
endfunction
function Many takes nothing returns nothing
    local integer i = 0
    loop
        exitwhen i == 1500
        call BlzCreateFrameByType("FRAME", "many", null, "", i)
        set i = i + 1
    endloop
endfunction
// A button whose handler answers on the presser's own machine, and tells the others so.
function Synced takes nothing returns nothing
    set pressedBy = GetPlayerId(GetTriggerPlayer())
    set presses = presses + S2I(BlzGetTriggerSyncData())
endfunction
function Told takes nothing returns nothing
    if GetLocalPlayer() == GetTriggerPlayer() then
        call BlzSendSyncData("roll", "7")
    endif
endfunction
function Syncer takes nothing returns nothing
    local trigger t = CreateTrigger()
    local integer i = 0
    set button = BlzCreateFrameByType("BUTTON", "button", null, "", 0)
    call BlzTriggerRegisterFrameEvent(t, button, ConvertFrameEventType(1))
    call TriggerAddAction(t, function Told)
    set t = CreateTrigger()
    loop
        exitwhen i > 9
        call BlzTriggerRegisterPlayerSyncEvent(t, Player(i), "roll", false)
        set i = i + 1
    endloop
    call TriggerAddAction(t, function Synced)
endfunction
// What a player's own variables hold is only ever asked about: the world goes on with ours.
function Ours takes nothing returns integer
    local integer n = 0
    if GetLocalPlayer() == Player(5) then
        set n = 5
    endif
    return n
endfunction
`;

const seat = (index) => ({ index, controller: 0, team: 0, raceIndex: 1, startLocation: index, name: `P${index}` });

/** A host at seat 0 with two players elsewhere, 5 and 9, each with the view their machine draws. */
function match() {
  const interp = buildInterpreter([SRC]);
  const { rt } = interp;
  rt.applyLobby([seat(0), seat(5), seat(9)], 0);
  const here = [];
  const herePings = [];
  let screens = null;
  rt.hooks = {
    displayText: (p, msg, secs) => (p === 0 ? here.push(msg) : screens?.say(p, msg, secs)),
    clearText: (p) => (p === 0 ? (here.length = 0) : screens?.clear(p)),
    pingMinimap: (p, ping) => (p === 0 ? herePings.push(ping.x) : screens?.ping(p, ping)),
  };
  for (const p of [5, 9]) rt.screens.remote.add(p);
  const views = new Map([[5, new MapScreenView()], [9, new MapScreenView()]]);
  const wire = [];
  const lines = new Map([[5, []], [9, []]]);
  const pings = new Map([[5, []], [9, []]]);
  screens = new MapScreens(rt, (p, msg) => {
    const text = JSON.stringify(msg); // as it crosses: nothing shared, nothing JSON cannot say
    wire.push({ p, bytes: text.length, msg });
    const got = JSON.parse(text);
    views.get(p).take(got);
    for (const l of got.m ?? []) l ? lines.get(p).push(l[0]) : (lines.get(p).length = 0);
    for (const ping of got.p ?? []) pings.get(p).push(ping.x);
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
  return { interp, rt, views, wire, lines, pings, here, herePings, screens, call, run };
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

console.log("\nminimap pings go to whoever they were for, once");
{
  const m = match();
  m.call("PingAll");
  m.call("PingFor", 5);
  m.call("PingFor", 0);
  m.run(0.5);
  check("here: the bare one and our own", m.herePings, [100, 300]);
  check("player 5: the bare one and theirs", m.pings.get(5), [100, 305]);
  check("player 9: the bare one alone", m.pings.get(9), [100]);
  const ping = m.wire.find((w) => w.p === 5 && w.msg.p?.length === 2)?.msg.p[1];
  check("…with its colour and length", ping && [ping.g, ping.duration, ping.extraEffects], [255, 4, false]);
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

/** The frames a player at another machine has up, as "name=text". */
const up = (view) => [...(view.frames?.model.frames.values() ?? [])].filter((f) => f.visible && !f.origin).map((f) => (f.text ? `${f.name}=${f.text}` : f.name));
const here = (m) => [...frameModel(m.rt).frames.values()].filter((f) => f.visible && !f.origin).map((f) => f.text);

console.log("\nthe map's own panels");
{
  const m = match();
  m.call("Panel");
  m.run(0.5);
  check("one for everybody is on every screen", [up(m.views.get(5)), up(m.views.get(9))], [["shared=v1"], ["shared=v1"]]);
  const at = [...m.views.get(5).frames.model.frames.values()][0];
  check("…as the script made it", [at.type, at.width, at.height, at.sized], ["TEXT", 0.2, 0.05, true]);
  m.wire.length = 0;
  m.call("SetShared", 1);
  m.run(1);
  check("written again with nothing new in it, it costs nothing", m.wire.length, 0);
  m.call("SetShared", 2);
  m.run(0.5);
  check("new words are all that is sent", m.wire.map((w) => w.msg.f.d.map((d) => d[1])), [[{ t: "v2" }], [{ t: "v2" }]]);
  check("…and are there", up(m.views.get(9)), ["shared=v2"]);
  m.views.set(5, new MapScreenView());
  m.screens.owe(5);
  m.run(0.5);
  check("a player who comes back has it", up(m.views.get(5)), ["shared=v2"]);
}
const WAYS = ["in a block", "inside the call", "through a variable kept since the start", "by a local set in a block", "by a value handed on to another function", "by hiding everybody else's"];
WAYS.forEach((way, how) => {
  const m = match();
  m.call("Bars", how);
  m.run(0.5);
  check(`one each, told apart ${way}`, [here(m), up(m.views.get(5)), up(m.views.get(9))], [["bar 0"], ["bar=bar 5"], ["bar=bar 9"]]);
});
{
  const m = match();
  m.call("ForOne", 5);
  m.run(0.5);
  check("one made inside a player's block is theirs alone", [here(m), up(m.views.get(5)), up(m.views.get(9))], [[], ["mine"], []]);
  check("the world never takes another player's variable", m.call("Ours").n, 0);
}
{
  const m = match();
  m.call("Many");
  m.run(0.3);
  check("a great many are not drawn by halves", up(m.views.get(5)).length, 0);
  m.run(1);
  check("…and all arrive, a batch at a time", [up(m.views.get(5)).length, m.wire.filter((w) => w.p === 5).map((w) => w.msg.f.d.length)], [1500, [600, 600, 300]]);
}

console.log("\na press on one, from another player's machine");
{
  const m = match();
  m.call("Panel");
  m.call("Button");
  m.run(0.5);
  const theirs = [...m.views.get(5).frames.model.frames.values()].find((f) => f.name === "button");
  check("their button is the host's own", [theirs.handleId, [...m.views.get(5).frames.model.events.get(theirs.handleId)]], [m.rt.globals.get("button").h, [1]]);
  const press = (seat, frame, ev) => { if (m.screens.pressed(seat, frame, ev)) m.interp.fireFrameEvent(frame, ev, seat); m.run(0.1); };
  const heard = () => [m.rt.globals.get("presses").n, m.rt.globals.get("pressedBy").n];
  press(5, theirs.handleId, 1);
  check("the script hears it, and who it was", heard(), [1, 5]);
  press(5, theirs.handleId, 2);
  press(5, m.rt.globals.get("shared").h, 1);
  press(5, 999999, 1);
  press(7, theirs.handleId, 1);
  check("not an event it never asked for, nor a frame that is no button, nor one that is none, nor a stranger", heard(), [1, 5]);
  m.call("ButtonOff", 5);
  press(5, theirs.handleId, 1);
  press(9, theirs.handleId, 1);
  check("a button that is off for one player is on for the other", heard(), [2, 9]);
  m.call("ButtonGone");
  m.run(0.5);
  check("one taken away is gone from their screen", [up(m.views.get(9)), m.screens.pressed(9, theirs.handleId, 1)], [["shared=v1"], false]);
}
{
  const m = match();
  m.call("Syncer");
  m.run(0.5);
  const h = m.rt.globals.get("button").h;
  if (m.screens.pressed(5, h, 1)) m.interp.fireFrameEvent(h, 1, 5);
  m.run(0.5);
  check("what their machine then syncs is sent as them, once", [m.rt.globals.get("presses").n, m.rt.globals.get("pressedBy").n], [7, 5]);
}
{
  const m = match();
  m.call("Bars", 0);
  m.run(0.5);
  const bar = [...frameModel(m.rt).frames.values()].find((f) => f.text === "bar 9");
  frameModel(m.rt).events.set(bar.handleId, new Set([1]));
  check("nobody presses what is on somebody else's screen", [m.screens.pressed(5, bar.handleId, 1), m.screens.pressed(9, bar.handleId, 1)], [false, true]);
  let taken = 0;
  for (let i = 0; i < 500; i++) if (m.screens.pressed(9, bar.handleId, 1)) taken++;
  check("a flood of them is cut off", taken < 100, true);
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
  const pressed = [];
  host.onMapFrame = (...a) => pressed.push(a);
  client.sendMapFrame(31, 1);
  check("a press goes to the host", c.sent.at(-1), [1, { k: "scrfr", f: 31, e: 1 }]);
  h.onPeerData(2, { k: "scrfr", f: 31, e: 1, p: 9 });
  h.onPeerData(8, { k: "scrfr", f: 31, e: 1 });
  h.onPeerData(3, { k: "scrfr", f: "31", e: 1 });
  check("from whoever the relay says, and nobody without a seat", pressed, [[5, 31, 1]]);
  const keys = [];
  host.onMapArrow = (...a) => keys.push(a);
  client.sendMapArrow(267, 1, true);
  check("an arrow key goes to the host too", c.sent.at(-1), [1, { k: "scrkey", e: 267, m: 1, d: true }]);
  h.onPeerData(2, { k: "scrkey", e: 267, m: 1, d: true, p: 9 });
  h.onPeerData(8, { k: "scrkey", e: 267, m: 0, d: true });
  for (const e of [17, 268, "267", undefined]) h.onPeerData(3, { k: "scrkey", e, m: 0, d: true }); // 17 is the cinematic's Esc
  check("…from whoever the relay says, and no other event comes in by that door", keys, [[5, 267, 1, true]]);
}

// --- the camera, the letterbox, the fade, the sound ------------------------------------------------
// A map that opens on a cinematic puts the letterbox up inside `main()`, which every machine runs,
// and takes it down after a wait, which only the host's script does. Test of Balance does, and a
// joined player sat behind the black bars for the whole match.
const CINE = `
globals
    force everyone = null
    unit hero = null
endglobals
// blizzard.j's own shape (CinematicModeExBJ): the gate is a force.
function Cinematic takes boolean on, force f returns nothing
    if IsPlayerInForce(GetLocalPlayer(), f) then
        if on then
            call ShowInterface(false, 0.5)
            call EnableUserControl(false)
            call FogEnable(false)
        else
            call ShowInterface(true, 0.5)
            call EnableUserControl(true)
            call FogEnable(true)
        endif
    endif
endfunction
function Intro takes nothing returns nothing
    call Cinematic(true, everyone)
    call TriggerSleepAction(1.00)
    call DisplayCineFilter(true)
    call Cinematic(false, everyone)
endfunction
function main takes nothing returns nothing
    local trigger t = CreateTrigger()
    set everyone = CreateForce()
    call ForceAddPlayer(everyone, Player(0))
    call ForceAddPlayer(everyone, Player(5))
    call ForceAddPlayer(everyone, Player(9))
    call TriggerAddAction(t, function Intro)
    call TriggerExecute(t)
endfunction
function LookFor takes integer seat returns nothing
    if GetLocalPlayer() == Player(seat) then
        call SetCameraPosition(100.0 + seat, 0.0)
        call StopMusic(false)
    endif
endfunction
function LookAll takes nothing returns nothing
    call SetCameraPosition(1.0, 2.0)
endfunction
function Volumes takes nothing returns nothing
    call VolumeGroupSetVolume(ConvertVolumeGroup(1), 0.5)
    call VolumeGroupSetVolume(ConvertVolumeGroup(2), 0.5)
    call VolumeGroupReset()
    call VolumeGroupSetVolume(ConvertVolumeGroup(2), 0.25)
endfunction
function Draft takes integer seat returns nothing
    set hero = CreateUnit(Player(seat), 'Hpal', 0, 0, 0)
    if GetLocalPlayer() == Player(seat) then
        call ClearSelection()
        call SelectUnit(hero, true)
    endif
endfunction
`;
const SEAT_CALLS = ["showInterface", "enableUserControl", "fogEnable", "displayCineFilter", "setCameraPosition", "stopMusic", "setVolumeGroup", "resetVolumeGroups", "clearSelection", "selectUnit"];

/** A whole match of `CINE`: the host, and a machine for each of the others (a watcher on the bench
 *  too), every one of which has run `main()` for itself, and only the host anything after it. */
function cinema({ bench = [], seats = [0, 5, 9] } = {}) {
  const machine = (me) => {
    const log = [], units = new Set();
    let id = 40;
    const hooks = Object.fromEntries(SEAT_CALLS.map((n) => [n, (...a) => void log.push([n, ...a.filter((x) => typeof x !== "object")])]));
    hooks.createUnit = () => { units.add(++id); return id; };
    const interp = buildInterpreter([CINE], { hooks, localViewHooks: SEAT_CALLS });
    interp.rt.applyLobby(seats.map(seat), me, bench);
    return { interp, log, units };
  };
  const host = machine(0);
  const away = [...seats.filter((p) => p !== 0), ...bench];
  for (const p of away) host.interp.rt.screens.remote.add(p);
  const machines = new Map(away.map((p) => [p, machine(p)]));
  const all = [host, ...machines.values()];
  for (const m of all) m.interp.callFunction("main", []);
  const views = new Map([...machines].map(([p, m]) => [p, new SeatView(() => m.interp.rt.hooks, (u) => m.units.has(u))]));
  const wire = [];
  const screens = new MapScreens(host.interp.rt, (p, msg) => {
    const got = JSON.parse(JSON.stringify(msg));
    wire.push([p, got]);
    if (got.v) views.get(p).take(got.v);
    return true;
  });
  host.interp.rt.screens.onView = (p, hook, args) => screens.view(p, hook, args);
  const run = (secs) => {
    for (let t = 0; t < secs - 1e-9; t += 0.05) {
      host.interp.advanceTime(0.05);
      screens.tick(0.05);
      for (const v of views.values()) v.advance(0.05);
    }
  };
  const call = (name, ...n) => host.interp.callFunction(name, n.map((v) => ({ k: "int", n: v })));
  const clear = () => { for (const m of all) m.log.length = 0; wire.length = 0; };
  return { machines, wire, screens, run, call, clear, logs: () => all.map((m) => [...m.log]) };
}

console.log("\na cinematic begun in main() ends on every machine");
{
  const m = cinema();
  const up = [["showInterface", false, 0.5], ["enableUserControl", false], ["fogEnable", false]];
  const down = [["displayCineFilter"], ["showInterface", true, 0.5], ["enableUserControl", true], ["fogEnable", true]];
  check("every machine puts the letterbox up itself", m.logs(), [up, up, up]);
  m.clear();
  m.run(0.5);
  check("…and nothing of that is sent again", m.wire.filter(([, w]) => w.v).length, 0);
  m.run(1);
  check("after the wait it comes down on all three, once each and in order", m.logs(), [down, down, down]);
}
{
  const m = cinema({ bench: [16] });
  m.clear();
  m.run(1.5);
  check("…and for somebody on the Observers bench", m.machines.get(16).log.filter(([n]) => n === "showInterface"), [["showInterface", true, 0.5]]);
  const alone = cinema({ bench: [16], seats: [0] });
  alone.clear();
  alone.run(1.5);
  check("…who may be the only other person there", alone.machines.get(16).log.length, 4);
}

console.log("\none player's camera and music are theirs");
{
  const m = cinema();
  m.run(1.5);
  m.clear();
  m.call("LookFor", 5);
  m.run(0.1);
  check("player 5's move no screen but their own", m.logs(), [[], [["setCameraPosition", 105, 0], ["stopMusic", false]], []]);
  m.clear();
  m.call("LookFor", 0);
  m.run(0.1);
  check("the host's are not sent", m.logs(), [[["setCameraPosition", 100, 0], ["stopMusic", false]], [], []]);
  m.clear();
  m.call("LookAll");
  m.run(0.1);
  const all = [["setCameraPosition", 1, 2]];
  check("one for everybody is everybody's", m.logs(), [all, all, all]);
}

console.log("\na hero made and selected in one breath");
{
  const m = cinema();
  m.run(1.5);
  m.clear();
  m.call("Draft", 5);
  m.run(0.3);
  check("is not selected before that machine has been shown it", m.logs(), [[], [["clearSelection"]], []]);
  m.machines.get(5).units.add(41);
  m.run(0.1);
  check("…and is as soon as it has", m.machines.get(5).log, [["clearSelection"], ["selectUnit", 41, true]]);
  m.clear();
  m.call("Draft", 9);
  m.run(3);
  m.machines.get(9).units.add(42);
  m.run(0.1);
  check("one that never comes is given up", m.machines.get(9).log, [["clearSelection"]]);
}

console.log("\nwho comes back is told how the switches stand");
{
  const m = cinema();
  m.run(1.5);
  m.call("LookFor", 5);
  m.call("Volumes");
  m.run(0.1);
  m.clear();
  m.screens.owe(5);
  m.run(0.1);
  check("the last of each, in order, and no camera move over again", m.machines.get(5).log, [
    ["displayCineFilter"], ["showInterface", true, 0.5], ["enableUserControl", true], ["fogEnable", true],
    ["stopMusic", false], ["resetVolumeGroups"], ["setVolumeGroup", 2, 0.25],
  ]);
  check("nobody else is", m.machines.get(9).log, []);
}

console.log("\na client makes no call that is not a player's own view");
{
  const made = [];
  const v = new SeatView(() => ({ killUnit: () => made.push("killUnit"), stopCamera: () => made.push("stopCamera") }), () => true);
  v.take([["killUnit", [1]], ["constructor", []], ["stopCamera", []]]);
  check("only the camera's is made", made, ["stopCamera"]);
}

console.log("\na joined player's camera");
{
  const made = [];
  let cart = false;
  const v = new SeatView(() => new Proxy({}, { get: (_, k) => (...a) => made.push([k, ...a]) }), () => cart);
  const zoom = { fields: [{ field: 0, value: 950, duration: 0 }] };
  v.take([["setCameraTargetUnit", [7, 0, 0, true]], ["applyCamera", [zoom]]]);
  cart = true;
  v.advance(0.1);
  check("its distance, and then the ride it was told of first", made, [["applyCamera", zoom], ["setCameraTargetUnit", 7, 0, 0, true]]);
  made.length = 0;
  cart = false;
  v.take([["setCameraTargetUnit", [7, 0, 0, true]], ["applyCamera", [{ fields: [], dest: { x: 1, y: 2, duration: 0 } }]]]);
  cart = true;
  v.advance(0.1);
  check("a pan takes it off again", made.map(([k]) => k), ["applyCamera"]);

  const rt = buildInterpreter([`
globals
    constant camerafield CAMERA_FIELD_TARGET_DISTANCE = ConvertCameraField(0)
endglobals
function Keep takes integer seat returns nothing
    if GetLocalPlayer() == Player(seat) then
        if GetCameraField(CAMERA_FIELD_TARGET_DISTANCE) != 950 then
            call SetCameraField(CAMERA_FIELD_TARGET_DISTANCE, 950, 0)
        endif
    endif
endfunction
function Close takes integer seat returns nothing
    if GetLocalPlayer() == Player(seat) then
        call SetCameraField(CAMERA_FIELD_TARGET_DISTANCE, 800, 0)
    endif
endfunction`], { hooks: { cameraField: () => 950, applyCamera: () => {} }, localViewHooks: ["applyCamera"] });
  const told = [];
  rt.rt.applyLobby([0, 5].map(seat), 0);
  rt.rt.screens.remote.add(5);
  rt.rt.screens.onView = (p, hook, [move]) => told.push([p, move.fields[0].value]);
  for (const f of ["Close", "Keep", "Keep"]) rt.callFunction(f, [{ k: "int", n: 5 }]);
  check("is the one the script asks about, and not the host's", told, [[5, 800], [5, 950]]);
}

console.log("\na joined player's arrow keys, as the map hears them");
{
  const rt = buildInterpreter([`function main takes nothing returns nothing\nendfunction`], {}).rt;
  rt.screens.remote.add(5);
  const s = new MapScreens(rt, () => true);
  check("down and up, each once", [s.arrow(5, 267, true), s.arrow(5, 267, true), s.arrow(5, 267, false), s.arrow(5, 267, false)], [true, false, true, false]);
  check("nobody else's", s.arrow(3, 267, true), false);
  let down = 0;
  for (let i = 0; i < 500; i++) { if (s.arrow(5, 263, true)) down++; if (i < 499) s.arrow(5, 263, false); }
  check("no more than so many a second", down < 100, true);
  s.tick(1.1);
  s.arrow(5, 261, true);
  check("what was held when the connection went is let go of", [s.letGo(5), s.letGo(5), s.arrow(5, 261, false)], [[261], [], false]);
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
