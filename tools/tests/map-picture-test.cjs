// What a JOINED player sees of the things a map's script puts INTO THE WORLD after `main()`
// (docs/multiplayer.md "The map's screen", src/game/mapPicture.ts): effects, lightning, floating
// text, quests, a unit's tint.
//
// Every machine runs `main()`, and only the host anything after it, so all of that was on the host's
// screen and on no other. A whole match here: a host and a machine for each other player, each with a
// world of its own to draw in. What is compared is what STANDS on each screen, never the calls.
//
// Run: node tools/run-tests.mjs sim map-picture
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
const BUILD = join(REPO, ".sim-build", "src");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { buildInterpreter } = require(join(BUILD, "jass", "headless.js"));
const { MapScreens } = require(join(BUILD, "game", "mapScreen.js"));
const { PictureFeed } = require(join(BUILD, "game", "mapPicture.js"));
const { ScreenPlayer, ScreenRecorder, PICTURE_HOOKS, PICTURE_KINDS, SEAT_HOOKS, setTable } = require(join(BUILD, "rules", "screenRelay.js"));

let failed = 0;
function check(what, got, want = true) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) failed++;
  console.log(`${a === b ? "ok  " : "FAIL"}  ${what}`);
  if (a !== b) console.log(`        want ${b}\n        got  ${a}`);
}

const SRC = `
globals
    effect old = null
    effect fx = null
    effect mine = null
    lightning bolt = null
    texttag tag = null
    quest q = null
    unit hero = null
    integer whose = 0
endglobals
function main takes nothing returns nothing
    set old = AddSpecialEffect("main.mdl", 1, 1)
    set hero = CreateUnit(Player(0), 'Hpal', 0, 0, 0)
    call SetUnitScale(hero, 2, 2, 2)
    set tag = CreateTextTag()
    call SetTextTagText(tag, "main", 0.02)
endfunction
function Show takes nothing returns nothing
    set fx = AddSpecialEffect("a.mdl", 10, 20)
    call BlzSetSpecialEffectScale(fx, 3)
    set bolt = AddLightning("CLPB", false, 0, 0, 5, 5)
    call SetUnitVertexColor(hero, 255, 0, 0, 255)
endfunction
function Hide takes nothing returns nothing
    call DestroyEffect(fx)
    call DestroyEffect(old)
    call DestroyLightning(bolt)
endfunction
function MoveIt takes integer n returns nothing
    loop
        exitwhen n == 0
        call BlzSetSpecialEffectX(fx, n)
        call BlzSetSpecialEffectY(fx, n * 2)
        set n = n - 1
    endloop
endfunction
// The way a map shows an effect to one player: a path that is empty on every other machine.
function PathFor takes integer seat returns nothing
    local string path = ""
    if GetLocalPlayer() == Player(seat) then
        set path = "secret.mdl"
    endif
    set fx = AddSpecialEffect(path, 1, 2)
    call BlzSetSpecialEffectScale(fx, 5)
    call DestroyEffect(AddSpecialEffect(path, 3, 4))
endfunction
// …in a thread of its own, with the seat in the map's own variable and a wait on the way.
function Later takes nothing returns nothing
    local string path = ""
    call TriggerSleepAction(0.1)
    if GetLocalPlayer() == Player(whose) then
        set path = "late.mdl"
    endif
    set fx = AddSpecialEffect(path, 5, 6)
    call TriggerSleepAction(0.1)
    call BlzSetSpecialEffectScale(fx, 4)
endfunction
function LaterFor takes integer seat returns nothing
    local trigger t = CreateTrigger()
    set whose = seat
    call TriggerAddAction(t, function Later)
    call TriggerExecute(t)
endfunction
function Drop takes nothing returns nothing
    call DestroyEffect(fx)
endfunction
function BlockFor takes integer seat returns nothing
    if GetLocalPlayer() == Player(seat) then
        set mine = AddSpecialEffect("block.mdl", 7, 7)
        call SetUnitVertexColor(hero, 0, 0, 0, 40)
    endif
endfunction
function GhostFor takes integer seat returns nothing
    local integer alpha = 255
    if GetLocalPlayer() == Player(seat) then
        set alpha = 90
    endif
    call SetUnitVertexColor(hero, 1, 1, 1, alpha)
endfunction
function Say takes nothing returns nothing
    call SetTextTagText(tag, "+250", 0.03)
    call SetTextTagVelocity(tag, 0, 0.1)
    call SetTextTagPermanent(tag, false)
    call SetTextTagLifespan(tag, 2)
endfunction
function SayTo takes integer seat returns nothing
    set tag = CreateTextTag()
    call SetTextTagText(tag, "psst", 0.02)
    call SetTextTagVisibility(tag, GetLocalPlayer() == Player(seat))
endfunction
function Quest takes nothing returns nothing
    set q = CreateQuest()
    call QuestSetTitle(q, "Hold")
    call FlashQuestDialogButton()
endfunction
function Done takes nothing returns nothing
    call QuestSetCompleted(q, true)
endfunction
`;

const seat = (index) => ({ index, raceIndex: 1, controller: 0, team: index, startLocation: -1 });

function match() {
  const machine = (me, joining) => {
    const world = { fx: new Map(), bolts: new Map(), tint: {}, scale: {}, units: new Map(), calls: [] };
    let id = 1, unit = 40;
    const hooks = {
      addSpecialEffect: (path, x, y) => (path ? (world.fx.set(id, { path, x, y }), id++) : -1),
      destroyEffect: (n) => void world.fx.delete(n), removeEffect: (n) => void world.fx.delete(n),
      setSpecialEffectScale: (n, scale) => void Object.assign(world.fx.get(n) ?? {}, { scale }),
      setSpecialEffectPosition: (n, x, y) => { const f = world.fx.get(n); if (f) { f.x = x ?? f.x; f.y = y ?? f.y; } },
      addLightning: (code) => (world.bolts.set(id, code), id++), destroyLightning: (n) => world.bolts.delete(n),
      setUnitVertexColor: (u, ...c) => { if (world.units.has(u)) world.units.get(u).tint = c.map((v) => Math.round(v * 255)); },
      setUnitScale: (u, s) => { if (world.units.has(u)) world.units.get(u).scale = s; },
      createUnit: () => { world.units.set(++unit, {}); return unit; },
      killUnit: () => world.calls.push("killUnit"),
    };
    const looks = joining ? new ScreenRecorder(() => [0, 0]) : null;
    const interp = buildInterpreter([SRC], { hooks: looks?.wrap(hooks) ?? hooks, localViewHooks: SEAT_HOOKS.keys(), pictureHooks: PICTURE_KINDS });
    interp.rt.applyLobby([0, 5, 9].map(seat), me);
    return { me, interp, rt: interp.rt, world, hooks, looks };
  };
  const host = machine(0, false);
  for (const p of [5, 9]) host.rt.screens.remote.add(p);
  const join1 = (p) => {
    const m = machine(p, true);
    m.interp.callFunction("main", []);
    m.player = new ScreenPlayer({ hooks: () => m.rt.hooks, units: () => m.world.units, linked: (_, body) => body(), table: (n, t) => setTable(m.rt, n, t) });
    m.player.take(0, [["$worn", [m.looks.worn()]]]);
    m.rt.hooks = m.hooks;
    return m;
  };
  host.interp.callFunction("main", []);
  const away = new Map([5, 9].map((p) => [p, join1(p)]));
  const feed = new PictureFeed(host.rt, { linkOf: () => [0, 0], units: () => host.world.units, ledgers: () => [] });
  host.rt.screens.onPicture = (...a) => feed.call(...a);
  const wire = [];
  const cut = new Set();
  const screens = new MapScreens(host.rt, (p, msg) => {
    if (cut.has(p)) return false;
    const got = JSON.parse(JSON.stringify(msg));
    wire.push([p, got]);
    if (got.w) away.get(p).player.take(0, got.w);
    return true;
  }, feed);
  host.rt.screens.onView = (p, hook, args) => screens.view(p, hook, args);
  const all = () => [host, ...away.values()];
  const m = {
    host, away, feed, screens, wire, cut, all,
    run(secs = 0.3) {
      for (let t = 0; t < secs - 1e-9; t += 0.05) {
        host.interp.advanceTime(0.05); // (its floating texts' clock with it)
        screens.tick(0.05);
        for (const a of away.values()) { a.player.play(0.05); a.rt.advanceTextTags(0.05); }
      }
      return m;
    },
    call: (name, ...n) => { host.interp.callFunction(name, n.map((v) => ({ k: "int", n: v }))); return m; },
    again: (p) => { const was = away.get(p); away.set(p, join1(p)); return was; },
    fx: () => all().map((x) => [...x.world.fx.values()].map((f) => `${f.path}@${f.x},${f.y}x${f.scale ?? 1}`)),
    tags: () => all().map((x) => x.rt.textTags.filter((t) => t.visible).map((t) => t.text)),
    looks: () => all().map((x) => x.world.units.get(41)),
    calls: () => wire.flatMap(([, w]) => w.w ?? []),
  };
  m.run();
  return m;
}
const three = (v) => [v, v, v];

console.log("what the script draws after main() is on every machine");
{
  const m = match();
  check("main()'s own is there once, and nothing of it is sent", [m.fx(), m.calls().filter(([n]) => !n.startsWith("$"))], [three(["main.mdl@1,1x1"]), []]);
  m.call("Show").run();
  check("an effect, and its size", m.fx(), three(["main.mdl@1,1x1", "a.mdl@10,20x3"]));
  check("lightning", m.all().map((x) => [...x.world.bolts.values()]), three(["CLPB"]));
  check("a unit's colour", m.looks(), three({ scale: 2, tint: [255, 0, 0, 255] }));
  m.call("Hide").run();
  check("and all of it goes, main()'s too", [m.fx(), m.all().map((x) => x.world.bolts.size)], [three([]), three(0)]);
}
{
  const m = match();
  m.call("Show").run();
  m.away.get(5).world.units.delete(41);
  m.run();
  m.away.get(5).world.units.set(41, {});
  m.run();
  check("a unit that comes back into sight has its looks, main()'s as well", m.looks()[1], { scale: 2, tint: [255, 0, 0, 255] });
}

console.log("\na thing that never stands still");
{
  const m = match();
  m.call("Show").run();
  m.wire.length = 0;
  m.call("MoveIt", 200).run(0.05);
  check("its newest place alone goes", m.wire.map(([, w]) => w.w), [[["setSpecialEffectPosition", [2, 1, 2, null]]], [["setSpecialEffectPosition", [2, 1, 2, null]]]]);
  check("…and it is there", m.fx(), three(["main.mdl@1,1x1", "a.mdl@1,2x3"]));
  m.wire.length = 0;
  m.call("MoveIt", 1).run();
  check("one put where it is costs nothing", m.wire, []);
}

console.log("\none player's is on that player's screen and no other");
for (const [p, at] of [[0, 0], [5, 1], [9, 2]]) {
  const only = (v, w) => [0, 1, 2].map((i) => (i === at ? v : w));
  const m = match();
  m.call("PathFor", p).run();
  check(`a path that is empty elsewhere (${p})`, m.fx(), only(["main.mdl@1,1x1", "secret.mdl@1,2x5"], ["main.mdl@1,1x1"]));
  m.call("Drop").run();
  check("…and the one handle to it ends it", m.fx(), three(["main.mdl@1,1x1"]));
  m.call("LaterFor", p).run();
  check("…the same in a thread that waits", m.fx(), only(["main.mdl@1,1x1", "late.mdl@5,6x4"], ["main.mdl@1,1x1"]));
  m.call("Drop").run();
  m.call("BlockFor", p).run();
  check("made inside a block", m.fx(), only(["main.mdl@1,1x1", "block.mdl@7,7x1"], ["main.mdl@1,1x1"]));
  check("a colour given inside one", m.looks().map((l) => l.tint ?? null), only([0, 0, 0, 40], null));
  m.call("GhostFor", p).run();
  check("a colour worked out in one", m.looks().map((l) => l.tint), only([1, 1, 1, 90], [1, 1, 1, 255]));
  m.call("SayTo", p).run();
  check("a floating text", m.tags(), only(["main", "psst"], ["main"]));
}

console.log("\nfloating text");
{
  const m = match();
  m.call("Say").run();
  check("main()'s, as it reads now", m.tags(), three(["+250"]));
  const [a, b] = m.all().map((x) => x.rt.textTags[0]);
  check("…as far up as the host's", Math.abs(a.offsetY - b.offsetY) < 0.011);
  m.wire.length = 0;
  m.run(0.5);
  check("its rise is the client's own to count", m.calls(), []);
  m.run(1.2);
  check("…and so is its end", m.tags(), three([]));
}

console.log("\nthe quest log");
{
  const m = match();
  const log = () => m.all().map((x) => [x.rt.quests.map((q) => [q.title, q.completed]), x.rt.questFlashes]);
  m.call("Quest").run();
  check("a quest, and the button that flashes", log(), three([[["Hold", false]], 1]));
  const was = m.away.get(5).rt.questsRevision;
  m.call("Done").run();
  check("…completed", log(), three([[["Hold", true]], 1]));
  check("…and an open log knows it has to be drawn again", m.away.get(5).rt.questsRevision > was);
}

console.log("\nwho comes back has all of it, once");
for (const reload of [false, true]) {
  const m = match();
  m.call("Show").call("PathFor", 9).call("Quest").run();
  m.cut.add(5);
  m.call("SayTo", 5).run();
  m.cut.delete(5);
  m.call("Hide").call("Show").run(0.05); // …what was said the moment before the link was whole again
  if (reload) m.again(5);
  m.screens.owe(5);
  m.run();
  const how = reload ? "a page loaded again" : "a page that stayed";
  check(`${how}: the effects that stand`, m.fx()[1], ["a.mdl@10,20x3", "a.mdl@10,20x3"]); // (the first was let go of, never ended)
  check(`${how}: …which are the host's`, m.fx()[1], m.fx()[0]);
  check(`${how}: another player's is still nobody else's`, JSON.stringify(m.wire.filter(([p]) => p === 5)).includes("secret"), false);
  check(`${how}: the texts and the quests`, [m.tags()[1], m.away.get(5).rt.quests.map((q) => q.title)], [["main", "psst"], ["Hold"]]);
  check(`${how}: and the looks`, m.looks()[1], { scale: 2, tint: [255, 0, 0, 255] });
}

console.log("\nnothing but a picture");
check("no hook of the camera's, the menu's or the world's is among them", ["applyCamera", "endGame", "saveGame", "killUnit", "setPlayerState", "setGameDifficulty"].filter((n) => PICTURE_HOOKS.has(n)), []);

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
