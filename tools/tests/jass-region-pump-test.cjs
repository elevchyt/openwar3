// The enter/leave-region pump re-tests only the units that MOVED (issue #387) — and the bar
// that has to clear is that it fires exactly what re-testing every unit fires, in the same order.
//
//   npx tsc -p tools/tsconfig.jass.json && node tools/tests/jass-region-pump-test.cjs
//
// Sixty walkers wander a field of regions for a thousand pumps: a plain rect watched both ways,
// a two-rect region with a cell cleared out of it (RegionClearCell), and a region the script
// MOVES every so often (RegionClearRect, MoveRectTo, RegionAddRect: a region copies a rect's cells
// when it is added, so moving the rect alone moves nothing — #424) — the case where a unit
// standing still crosses an edge. Walkers
// leave the world and new ones arrive. The run is made twice, with `RegionDiff` on and off, and
// the two logs of crossings must be the same string.
//
// Reads only the developer's own local install (gitignored; zero shipped assets).

const { readFileSync, existsSync } = require('node:fs');
const { join, resolve } = require('node:path');

const REPO = resolve(__dirname, '..', '..');
const BUILD = join(REPO, '.jass-build', 'src');
if (!existsSync(join(BUILD, 'jass', 'headless.js'))) {
  console.error('Build first:  npx tsc -p tools/tsconfig.jass.json');
  process.exit(2);
}
require("../commonjs-build.cjs").commonjsBuild(join(REPO, '.jass-build'));
const { buildInterpreter } = require(join(BUILD, 'jass', 'headless.js'));
const { RegionDiff } = require(join(BUILD, 'jass', 'interpreter.js'));

const SCRIPTS = join(REPO, 'Warcraft III', 'ExtractedData', 'merged', 'Scripts');
if (!existsSync(join(SCRIPTS, 'common.j'))) {
  console.error("Run `pnpm data:extract` first — this test reads the install's own common.j.");
  process.exit(2);
}
const common = new TextDecoder('windows-1252').decode(readFileSync(join(SCRIPTS, 'common.j')));

let failures = 0;
const check = (name, got, want) => {
  const ok = String(got) === String(want);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}: ${ok ? got : `${got} (want ${want})`}`);
};

const SRC = `
globals
    string log = ""
    rect moving = null
    region mreg = null
endglobals
function Mark takes string what, unit u returns nothing
    set log = log + what + I2S(GetUnitTypeId(u)) + ";"
endfunction
function EnterA takes nothing returns nothing
    call Mark("A+", GetEnteringUnit())
endfunction
function LeaveA takes nothing returns nothing
    call Mark("A-", GetLeavingUnit())
endfunction
function EnterR takes nothing returns nothing
    call Mark("R+", GetEnteringUnit())
endfunction
function LeaveR takes nothing returns nothing
    call Mark("R-", GetLeavingUnit())
endfunction
function EnterM takes nothing returns nothing
    call Mark("M+", GetEnteringUnit())
endfunction
function LeaveM takes nothing returns nothing
    call Mark("M-", GetLeavingUnit())
endfunction
function Watch takes region r, code enter, code leave returns nothing
    local trigger te = CreateTrigger()
    local trigger tl = CreateTrigger()
    call TriggerAddAction(te, enter)
    call TriggerAddAction(tl, leave)
    call TriggerRegisterEnterRegion(te, r, null)
    call TriggerRegisterLeaveRegion(tl, r, null)
endfunction
function InitT takes nothing returns nothing
    local region a = CreateRegion()
    local region r = CreateRegion()
    local region m = CreateRegion()
    call RegionAddRect(a, Rect(-600.0, -600.0, -100.0, -100.0))
    call RegionAddRect(r, Rect(100.0, 100.0, 700.0, 400.0))
    call RegionAddRect(r, Rect(300.0, 300.0, 600.0, 800.0))
    call RegionClearCell(r, 450.0, 350.0)
    set moving = Rect(-300.0, 200.0, 0.0, 500.0)
    set mreg = m
    call RegionAddRect(m, moving)
    call Watch(a, function EnterA, function LeaveA)
    call Watch(r, function EnterR, function LeaveR)
    call Watch(m, function EnterM, function LeaveM)
endfunction
function Index takes nothing returns boolean
    call Mark("index", GetFilterUnit())
    return false
endfunction
function InitIndexer takes nothing returns nothing
    local region g = CreateRegion()
    call RegionAddRect(g, Rect(-400.0, -400.0, -300.0, -300.0))
    call TriggerRegisterEnterRegion(CreateTrigger(), g, Filter(function Index))
endfunction
function Grow takes nothing returns nothing
    set log = log + "mark" + I2S(GetUnitUserData(GetEnteringUnit())) + ";"
endfunction
function InitGrow takes nothing returns nothing
    local trigger t = CreateTrigger()
    call TriggerRegisterEnterRectSimple(t, Rect(-400.0, -400.0, -300.0, -300.0))
    call TriggerAddAction(t, function Grow)
endfunction
function MakeMarked takes nothing returns nothing
    local unit u = CreateUnit(Player(0), 'h009', -350.0, -350.0, 0.0)
    set log = log + "made;"
    call SetUnitUserData(u, 64)
endfunction
function MakeAt takes real x, real y returns nothing
    local unit u = CreateUnit(Player(0), 'h009', x, y, 0.0)
    set log = log + "made;"
endfunction
function Shift takes real x, real y returns nothing
    call RegionClearRect(mreg, moving)
    call MoveRectTo(moving, x, y)
    call RegionAddRect(mreg, moving)
endfunction
`;

const H001 = Buffer.from('h001').readInt32BE(0);
const H002 = Buffer.from('h002').readInt32BE(0);

/** Deterministic pseudo-random, so both arms see exactly the same walk. */
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function run(incremental) {
  RegionDiff.enabled = incremental;
  const r = rng(0x387);
  const world = [];
  let nextId = 1;
  const born = () => {
    const id = nextId++;
    // A type id per walker (h000…), so the log can say WHICH unit crossed.
    world.push({ id, typeId: 'h' + String(id).padStart(3, '0'), owner: 0, x: (r() - 0.5) * 1800, y: (r() - 0.5) * 1800, facing: 0 });
  };
  for (let i = 0; i < 60; i++) born();
  const interp = buildInterpreter([common, SRC], {
    hooks: {
      getUnitX: (id) => world.find((u) => u.id === id)?.x,
      getUnitY: (id) => world.find((u) => u.id === id)?.y,
    },
  });
  interp.run('InitT', []);
  for (let pump = 0; pump < 1000; pump++) {
    // Half the walkers stand still on any pump, which is what the incremental path skips.
    for (const u of world) {
      if (r() < 0.5) continue;
      u.x = Math.max(-900, Math.min(900, u.x + (r() - 0.5) * 120));
      u.y = Math.max(-900, Math.min(900, u.y + (r() - 0.5) * 120));
    }
    // Now and then one is hidden or shown again (ShowUnit, a transport): it crosses nothing.
    if (pump % 7 === 0) { const u = world[Math.floor(r() * world.length)]; if (u) u.hidden = !u.hidden; }
    if (pump % 37 === 0) world.splice(Math.floor(r() * world.length), 1); // one leaves the world…
    if (pump % 41 === 0) born(); // …and one arrives
    if (pump % 53 === 0) interp.run('Shift', [{ k: 'real', n: (r() - 0.5) * 1200 }, { k: 'real', n: (r() - 0.5) * 1200 }]);
    interp.pumpRegions(world.map((u) => ({ ...u })));
  }
  return interp.rt.globals.get('log').s;
}

console.log('the region pump, incremental and whole');
const whole = run(false);
const quick = run(true);
check('crossings were fired', whole.split(';').length > 500, true);
check('the moving rect caught somebody', /M\+/.test(whole), true);
check('the incremental pump fires the same crossings in the same order', quick === whole, true);
if (quick !== whole) {
  let i = 0;
  while (i < quick.length && quick[i] === whole[i]) i++;
  console.log(`        first difference at ${i}:\n        whole ${whole.slice(Math.max(0, i - 40), i + 40)}\n        quick ${quick.slice(Math.max(0, i - 40), i + 40)}`);
}
RegionDiff.enabled = true;

// --- #420: a hidden unit crosses nothing -------------------------------------------------------
// Hive "Game & Editor — Facts Megathread" fact 22, measured on Reforged 3.0.x: no enter/leave
// for a unit that dies, is hidden or shown with ShowUnit, or loads into a transport (whose
// passengers Reforged hides — MiscGame ShowHideUnitsInTransport=1).
console.log('\na hidden unit crosses nothing (#420)');
for (const incremental of [true, false]) {
  RegionDiff.enabled = incremental;
  const arm = incremental ? 'incremental' : 'whole';
  const world = [
    { id: 1, typeId: 'h001', owner: 0, x: -350, y: -350, facing: 0 }, // inside A
    { id: 2, typeId: 'h002', owner: 0, x: 0, y: 0, facing: 0 }, // outside A
  ];
  const interp = buildInterpreter([common, SRC], { hooks: {} });
  interp.run('InitT', []);
  const log = () => interp.rt.globals.get('log').s;
  const pump = () => interp.pumpRegions(world.map((u) => ({ ...u })));
  pump(); // the baseline
  pump(); // …and one ordinary pump, so the incremental arm has a previous one
  // Unit 1 is hidden where it stands (loaded into a transport), carried out of A and shown.
  world[0].hidden = true; pump();
  world[0].x = 0; world[0].y = 0; pump();
  world[0].hidden = false; pump();
  // Unit 2 is hidden, carried INTO A, and shown there.
  world[1].hidden = true; pump();
  world[1].x = -350; world[1].y = -350; pump();
  world[1].hidden = false; pump();
  check(`${arm}: no enter or leave from hiding, carrying or showing`, log(), '');
  // Shown, they are ordinary walkers again: unit 2 walks out of A, unit 1 walks into it.
  world[1].x = 0; world[1].y = 0; pump();
  world[0].x = -350; world[0].y = -350; pump();
  check(`${arm}: …and crossings after that fire as ever`, log(), `A-${H002};A+${H001};`);
  // A unit that DIES leaves the snapshot: no leave event.
  world.splice(0, 1); pump();
  check(`${arm}: a unit that dies inside fires no leave`, log(), `A-${H002};A+${H001};`);
}
RegionDiff.enabled = true;

// --- A created unit enters at its birth -----------------------------------------------------------
// The crossing belongs to the birth: W3Champions' Castle Fight hides its builder on the line after
// creating it and hands out the builder's buildings from that event, so a pump that only looked
// next tick found a hidden unit and fired nothing. The registration's FILTER runs inside
// `CreateUnit` (that map's unit indexer is one); the trigger's ACTIONS run once the creating thread
// has let go, because Test of Balance marks and heals its monsters on that order.
console.log('\na created unit enters at its birth');
const H009 = Buffer.from('h009').readInt32BE(0);
for (const incremental of [true, false]) {
  RegionDiff.enabled = incremental;
  const arm = incremental ? 'incremental' : 'whole';
  const world = [{ id: 1, typeId: 'h001', owner: 0, x: 0, y: 0, facing: 0 }];
  const interp = buildInterpreter([common, SRC], {
    hooks: {
      createUnit: (player, typeId, x, y, facing) => { const id = 100 + world.length; world.push({ id, typeId, owner: player, x, y, facing }); return id; },
      getUnitX: (id) => world.find((u) => u.id === id)?.x,
      getUnitY: (id) => world.find((u) => u.id === id)?.y,
    },
  });
  interp.run('InitT', []);
  const log = () => interp.rt.globals.get('log').s;
  const pump = () => interp.pumpRegions(world.map((u) => ({ ...u })));
  pump(); pump(); // the baseline, and one ordinary pump
  interp.run('MakeAt', [{ k: 'real', n: -350 }, { k: 'real', n: -350 }]);
  check(`${arm}: the trigger waits for the creating thread`, log(), 'made;');
  world[world.length - 1].hidden = true; // …and the script hides it on the next line
  pump(); pump();
  check(`${arm}: it fires once, though the unit is hidden by then`, log(), `made;A+${H009};`);
  world[world.length - 1].hidden = false; pump(); // shown where it stands: re-measured, still in A
  world[world.length - 1].x = 0; world[world.length - 1].y = 0; pump();
  check(`${arm}: shown and walked out, it leaves A once`, log(), `made;A+${H009};A-${H009};`);
  interp.run('MakeAt', [{ k: 'real', n: 0 }, { k: 'real', n: 0 }]);
  pump();
  check(`${arm}: made outside every region, it enters none`, log(), `made;A+${H009};A-${H009};made;`);
  interp.rt.globals.get('log').s = '';
  interp.run('InitIndexer', []); interp.run('InitGrow', []);
  pump(); // the new registrations' baseline
  interp.run('MakeMarked', []);
  check(`${arm}: an indexer's filter runs inside CreateUnit`, log(), `index${H009};made;`);
  pump();
  check(`${arm}: …and an action sees what the script set after the create`, log(), `index${H009};made;A+${H009};mark64;`);
}
RegionDiff.enabled = true;

// --- …and so does one made before the world has stepped ------------------------------------------
// A map's own initialization registers its triggers and then creates units, all before the first
// pump. Founders of the North (a57) sorts its merchants and tavern regulars into groups that way.
// What stood there before the script ran (unit 1) is the baseline and enters nothing.
console.log('\na unit made during map initialization enters too');
{
  const world = [{ id: 1, typeId: 'h001', owner: 0, x: -350, y: -350, facing: 0 }];
  const interp = buildInterpreter([common, SRC], {
    hooks: {
      createUnit: (player, typeId, x, y, facing) => { const id = 100 + world.length; world.push({ id, typeId, owner: player, x, y, facing }); return id; },
      getUnitX: (id) => world.find((u) => u.id === id)?.x,
      getUnitY: (id) => world.find((u) => u.id === id)?.y,
    },
  });
  interp.run('InitT', []);
  const log = () => interp.rt.globals.get('log').s;
  interp.run('MakeAt', [{ k: 'real', n: -350 }, { k: 'real', n: -350 }]);
  interp.enterNewUnits(world); // the first tick, as the scene runs it
  interp.pumpRegions(world.map((u) => ({ ...u })));
  interp.pumpRegions(world.map((u) => ({ ...u })));
  check('the created unit enters once, the placed one never', log(), `made;A+${H009};`);
  world[1].x = 0; world[1].y = 0;
  interp.pumpRegions(world.map((u) => ({ ...u })));
  check('…and walks out as any member does', log(), `made;A+${H009};A-${H009};`);
}

if (failures) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nregion pump: all checks passed');
