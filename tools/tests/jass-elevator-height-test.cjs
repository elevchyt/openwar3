// An elevator's LEVEL is kept in its occluder height. blizzard.j's ChangeElevatorHeight writes
// `bj_CLIFFHEIGHT*(level-1)` with SetDestructableOccluderHeight and GetElevatorHeight reads it
// back as `1 + occH / bj_CLIFFHEIGHT`, so a native that accepts the value and then answers 0
// puts every lift at level 1 for good. UndeadX07c (the expansion's undead chapter seven, part
// three) re-rolls its 6×4 elevator grid every five seconds and opens the walls between lifts on
// EQUAL levels — read off GetElevatorHeight — so with every lift "at 1" its maze never changed
// and Arthas could not cross it. Before any script sets one, the TYPE's `occH` answers
// (DestructableData.slk; 0 on the elevator, 250 on a rock chunk).
//
// Run: pnpm jass:test
const { join } = require("node:path");
const { readFileSync } = require("node:fs");
const { requireInstallScripts } = require("../jass-install-scripts.cjs");
const REPO = join(__dirname, "..", "..");
const BUILD = join(REPO, ".jass-build", "src", "jass");
require("node:fs").writeFileSync(join(REPO, ".jass-build", "package.json"), '{"type":"commonjs"}');
const { buildInterpreter } = require(join(BUILD, "headless.js"));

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

// Two placed records: an elevator (DTrf, occH 0) and a rock chunk (DTrc, occH 250).
const records = new Map([
  [1, { id: 1, typeId: "DTrf", name: "Elevator", x: 256, y: 1024, life: 50, maxLife: 50, occH: 0 }],
  [2, { id: 2, typeId: "DTrc", name: "Rock Chunks", x: 0, y: 0, life: 250, maxLife: 250, occH: 250 }],
]);
const anims = [];
const hooks = {
  findDestructable: (typeId, x, y) => [...records.values()].find((r) => r.typeId === typeId && r.x === x && r.y === y)?.id ?? 0,
  destructableInfo: (id) => records.get(id) ?? null,
  setDestructableAnimation: (id, name) => anims.push([id, name]),
};

const SRC = `
globals
    destructable lift = null
    destructable rock = null
    integer h0 = -1
    integer h3 = -1
    integer h2 = -1
    integer h1 = -1
    real rockOcc = -1
endglobals
function Setup takes nothing returns nothing
    set lift = CreateDestructable( 'DTrf', 256.0, 1024.0, 270.0, 1.0, 0 )
    set rock = CreateDestructable( 'DTrc', 0.0, 0.0, 270.0, 1.0, 0 )
    set h0 = GetElevatorHeight( lift )
    call ChangeElevatorHeight( lift, 3 )
    set h3 = GetElevatorHeight( lift )
    call ChangeElevatorHeight( lift, 2 )
    set h2 = GetElevatorHeight( lift )
    call ChangeElevatorHeight( lift, 1 )
    set h1 = GetElevatorHeight( lift )
    set rockOcc = GetDestructableOccluderHeight( rock )
endfunction
`;

const interp = buildInterpreter([COMMON_J, BLIZZARD_J, SRC], { hooks });
const g = (n) => interp.rt.globals.get(n)?.n;
interp.callFunction("Setup", []);

console.log("an elevator remembers the level ChangeElevatorHeight put it at");
check("a placed elevator starts at level 1 (its type's occH is 0)", g("h0"), 1);
check("…raised to 3, it reads 3", g("h3"), 3);
check("…lowered to 2, it reads 2", g("h2"), 2);
check("…and back to 1, it reads 1", g("h1"), 1);
console.log("\n…so ChangeElevatorHeight plays the MOVE between levels, not a snap");
check("1 → 3 is 'death third', 3 → 2 'birth second', 2 → 1 'birth'",
  anims.filter(([id]) => id === 1).map(([, n]) => n).filter((n) => !/^stand/.test(n)), ["death third", "birth second", "birth"]);
console.log("\nan untouched destructible answers its type's occlusion height");
check("a rock chunk's occluder height is DestructableData's occH (250)", g("rockOcc"), 250);

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall elevator-height checks passed");
process.exit(failed ? 1 : 0);
