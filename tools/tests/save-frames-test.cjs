// SAVED GAMES (docs/save-games.md) — what a script put on the SCREEN and a load used to lose.
//
//   1. The map's own FRAMES (compat/frames.ts). Their objects are in the handle table, but the
//      model that lists them was kept beside the runtime and never written, so every panel a map
//      had built was gone after a load. Built here, saved through real JSON, loaded into a fresh
//      VM, and then driven on: found by name, clicked, stamped again out of the map's own .fdf.
//   2. The script's CAMERA (render/scriptCamera.ts): a blend, a followed unit and a shake saved
//      half-way go on as they were.
//   3. The script's MIX (audio/sounds.ts): saved, put back, and gone when the match ends.
//
// Run: pnpm sim:test
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { requireInstallScripts } = require("../jass-install-scripts.cjs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { Interpreter } = B("jass", "interpreter.js");
const { Runtime } = B("jass", "runtime.js");
const { parseJass } = B("jass", "parser.js");
const { registerNatives } = B("jass", "natives", "index.js");
const { COMPAT_PRELUDE } = B("compat", "prelude.js");
const { frameModel, savedFrames, restoreFrames } = B("compat", "frames.js");
const { encodeGraph, decodeGraph } = B("game", "save", "graph.js");
const { registerSaveClasses } = B("game", "save", "classes.js");
const { ScriptCamera } = B("render", "scriptCamera.js");
const { SoundBoard } = B("audio", "sounds.js");

registerSaveClasses();
let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `: ${JSON.stringify(got)} (want ${JSON.stringify(want)})`}`);
}

const SCRIPTS = requireInstallScripts("common.j", "Blizzard.j");
const SRC = [readFileSync(join(SCRIPTS, "common.j"), "latin1"), COMPAT_PRELUDE, readFileSync(join(SCRIPTS, "Blizzard.j"), "latin1"), `
globals
    framehandle panel = null
    framehandle button = null
    trigger clickTrig = null
    integer clicks = 0
    boolean same = false
endglobals
function OnClick takes nothing returns nothing
    set clicks = clicks + 1
endfunction
function Build takes nothing returns nothing
    call BlzLoadTOCFile("Panel.toc")
    set panel = BlzCreateFrame("MyPanel", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), 0, 0)
    call BlzFrameSetText(BlzGetFrameByName("MyTitle", 0), "Round 3")
    set button = BlzCreateFrameByType("BUTTON", "MyButton", panel, "", 0)
    set clickTrig = CreateTrigger()
    call BlzTriggerRegisterFrameEvent(clickTrig, button, FRAMEEVENT_CONTROL_CLICK)
    call TriggerAddAction(clickTrig, function OnClick)
    call BlzHideOriginFrames(true)
    call SetCreepCampFilterState(false)
endfunction
function After takes nothing returns nothing
    set same = BlzGetFrameByName("MyButton", 0) == button
    call BlzFrameSetText(BlzGetFrameByName("MyTitle", 0), "Round 4")
    call BlzCreateFrame("MyPanel", panel, 0, 7)
endfunction
function CampFilter takes nothing returns boolean
    return GetCreepCampFilterState()
endfunction
`];
const FILES = {
  "Panel.toc": "Panel.fdf\r\n",
  "Panel.fdf": `Frame "BACKDROP" "MyPanel" {\n Width 0.2,\n Height 0.1,\n Frame "TEXT" "MyTitle" {\n SetPoint TOPLEFT, "MyPanel", TOPLEFT, 0.005, -0.005,\n }\n}\n`,
};
function build() {
  const rt = new Runtime(1);
  rt.hooks = { readMapFile: (p) => (p in FILES ? new TextEncoder().encode(FILES[p]) : null) };
  registerNatives(rt);
  const interp = new Interpreter(rt);
  for (const s of SRC) interp.load(parseJass(s));
  interp.initGlobals();
  return interp;
}
const roots = (vm) => ({ script: vm, frames: savedFrames(vm.rt) });
const g = (vm, n) => vm.rt.globals.get(n);
const title = (vm) => [...frameModel(vm.rt).frames.values()].find((f) => f.name === "MyTitle").text;

const info = console.info;
console.info = () => {};
const a = build();
a.callFunction("Build", []);
const json = JSON.stringify(encodeGraph(roots(a)));
const b = build();
// …a load over a match that has moved on, as a replay's keyframe is: `c` is `a`, later.
restoreFrames(b.rt, decodeGraph(JSON.parse(json), roots(b), {}).frames);
console.info = info;

console.log("--- the map's own frames ---");
const names = (vm) => [...frameModel(vm.rt).frames.values()].map((f) => `${f.handleId}:${f.name}`);
check("every frame is there after a load", names(b), names(a));
check("…and the script really built some", names(a).length >= 4, true);
check("the text it wore is worn again", title(b), "Round 3");
check("a frame and its handle are one object", b.rt.handles.get(g(b, "panel").h) === frameModel(b.rt).frames.get(g(b, "panel").h), true);
check("the hidden origin frames stay hidden", frameModel(b.rt).originHidden, true);
check("the drawing is told to start over", frameModel(b.rt).revision > 0, true);
check("SetCreepCampFilterState is remembered", b.callFunction("CampFilter", []).b, false);
b.fireFrameEvent(g(b, "button").h, 1, 0);
check("a click still fires its trigger", g(b, "clicks").n, 1);
const before = frameModel(b.rt).frames.size;
b.callFunction("After", []);
check("a frame is found by name", g(b, "same").b, true);
check("…and written through it", title(b), "Round 4");
check("the map's own .fdf still stamps", frameModel(b.rt).frames.size, before + 2);
check("the match that was saved is untouched", title(a), "Round 3");

// Over a match that has moved on (a replay's keyframe): what was made since is gone again.
a.callFunction("After", []);
restoreFrames(a.rt, decodeGraph(JSON.parse(json), roots(a), {}).frames);
check("loaded in place, a panel made since is gone", names(a), JSON.parse(JSON.stringify(names(a))).slice(0, before));
check("…and the title reads as it did", title(a), "Round 3");

console.log("\n--- the script's camera ---");
{
  const shape = { zOffset: 0, distance: 1650, rotationDeg: 90, aoaDeg: -56, fovDeg: 70, rollDeg: 0, farZ: 0 };
  const cam = { ...shape, targetX: 0, targetY: 0 };
  const at = () => ({ x: 500, y: 600 });
  const one = new ScriptCamera(() => shape);
  one.apply({ fields: [{ field: 0, value: 3000, duration: 4 }] }, cam);
  one.setTargetUnit(9, 10, 20);
  one.setNoise(false, 5, 50, false);
  one.update(1, cam, at);
  const saved = JSON.parse(JSON.stringify(one.snapshot()));
  const cam2 = { ...cam };
  const two = new ScriptCamera(() => shape);
  check("nothing drives a fresh one", two.active, false);
  two.restore(saved);
  for (let i = 0; i < 10; i++) {
    one.update(0.2, cam, at);
    two.update(0.2, cam2, at);
  }
  check("it goes on exactly as the saved one does", cam2, cam);
  check("…and was half-way, riding the unit", [cam.distance > 1650 && cam.distance < 3000, Math.abs(cam.targetX - 510) <= 5], [true, true]);
}

console.log("\n--- the script's mix ---");
{
  const board = new SoundBoard({ rawBytes: () => null, exists: () => false });
  board.setMusicVolume(0);
  board.setVolumeGroup(2, 0.25);
  const mix = JSON.parse(JSON.stringify(board.scriptMix()));
  board.endMatch();
  check("a map's mix ends with its match", [board.scriptMix().music, board.scriptMix().groups.every((v) => v === 1)], [1, true]);
  board.restoreScriptMix(mix);
  check("…and a save puts it back", board.scriptMix(), mix);
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
