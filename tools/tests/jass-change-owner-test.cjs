// EVENT_(PLAYER_)UNIT_CHANGE_OWNER and what every map hangs on it: a creep's LOOT.
//
//   npx tsc -p tools/tsconfig.jass.json && node tools/tests/jass-change-owner-test.cjs
//
// The World Editor writes each creep's dropped-item table into the map's script as a
// `Unit000NN_DropItems` trigger on TWO unit events, death and change of owner, which destroys itself
// when it runs. So a creep taken by Charm or Possession drops its item there and then, and not again
// when it dies. The function under test is a real map's own (The Culling, Human06), run on the
// install's common.j and Blizzard.j.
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
const DATA = join(REPO, 'Warcraft III', 'ExtractedData', 'merged');
const MAP = join(DATA, 'Maps', 'Campaign', 'Human06.w3m', 'war3map.j');
if (!existsSync(MAP)) {
  console.error("Run `pnpm data:extract` first — this test reads the install's own scripts.");
  process.exit(2);
}
const text = (p) => new TextDecoder('windows-1252').decode(readFileSync(p));
const drop = /function Unit000142_DropItems takes[\s\S]*?endfunction/.exec(text(MAP))[0];

let failures = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`);
};

const SRC = `
globals
    unit creep = null
    integer lost = 0
    integer lostBy1 = 0
    integer prevOwner = -1
    integer owner = -1
    integer triggerPlayer = -1
    boolean same = false
endglobals
${drop}
function OnLost takes nothing returns nothing
    set lost = lost + 1
    set prevOwner = GetPlayerId(GetChangingUnitPrevOwner())
    set owner = GetPlayerId(GetOwningPlayer(GetChangingUnit()))
    set triggerPlayer = GetPlayerId(GetTriggerPlayer())
    set same = GetChangingUnit() == creep and GetTriggerUnit() == creep
endfunction
function OnLost1 takes nothing returns nothing
    set lostBy1 = lostBy1 + 1
endfunction
function Make takes integer p returns nothing
    local trigger t = CreateTrigger()
    set creep = CreateUnit(Player(p), 'nenf', 0.0, 0.0, 0.0)
    call TriggerRegisterUnitEvent( t, creep, EVENT_UNIT_DEATH )
    call TriggerRegisterUnitEvent( t, creep, EVENT_UNIT_CHANGE_OWNER )
    call TriggerAddAction( t, function Unit000142_DropItems )
    set t = CreateTrigger()
    call TriggerRegisterPlayerUnitEvent(t, Player(p), EVENT_PLAYER_UNIT_CHANGE_OWNER, null)
    call TriggerAddAction(t, function OnLost)
    set t = CreateTrigger()
    call TriggerRegisterPlayerUnitEvent(t, Player(1), EVENT_PLAYER_UNIT_CHANGE_OWNER, null)
    call TriggerAddAction(t, function OnLost1)
endfunction
function Give takes nothing returns nothing
    call SetUnitOwner(creep, Player(0), true)
endfunction
`;

function scene(owner) {
  const made = [];
  const live = { owner };
  const hooks = {
    createUnit: () => 7,
    getUnitOwner: () => live.owner,
    setUnitOwner: (_id, p) => { live.owner = p; },
    getUnitX: () => 100, getUnitY: () => 200,
    createItem: (id) => { made.push(id); return 50 + made.length; },
  };
  const quiet = [console.info, console.warn];
  console.info = () => {}; console.warn = () => {};
  const interp = buildInterpreter([text(join(DATA, 'Scripts', 'common.j')), text(join(DATA, 'Scripts', 'Blizzard.j')), SRC], { hooks });
  interp.callFunction('Make', [{ k: 'int', n: owner }]);
  [console.info, console.warn] = quiet;
  const snap = (o) => ({ id: 7, typeId: 'nenf', owner: o, x: 100, y: 200, facing: 0 });
  const g = (n) => { const v = interp.rt.globals.get(n); return v.k === 'bool' ? v.b : v.n; };
  return {
    interp, made, g,
    // What SimWorld.takeUnit queues: the unit as it was, once it is already the new owner's.
    take: (to) => { const from = live.owner; live.owner = to; interp.pumpUnitNews([{ kind: 'changedOwner', unit: snap(from), other: null, player: from }]); },
    die: () => interp.pumpUnitDeaths([{ victim: snap(live.owner), killer: null }]),
  };
}

{
  const s = scene(12);
  s.take(0);
  check('a creep taken by an ability drops its item', s.made.length, 1);
  check('GetChangingUnitPrevOwner, GetTriggerPlayer: who lost it; GetOwningPlayer: who has it', [s.g('prevOwner'), s.g('triggerPlayer'), s.g('owner')], [12, 12, 0]);
  check('GetChangingUnit and GetTriggerUnit are the unit', s.g('same'), true);
  check('filed under the loser alone', [s.g('lost'), s.g('lostBy1')], [1, 0]);
  s.die();
  check('…and no second item when it dies', s.made.length, 1);
}
{
  const s = scene(12);
  s.interp.callFunction('Give', []);
  check("a script's SetUnitOwner drops it too", [s.made.length, s.g('lost')], [1, 1]);
  s.die();
  check('…once', s.made.length, 1);
}
{
  const s = scene(12);
  s.die();
  check('a creep nobody took drops it when it dies', s.made.length, 1);
}
{
  const s = scene(3);
  s.take(0);
  check("another player's unit taken drops nothing (the script's own test)", [s.made.length, s.g('lost')], [0, 1]);
}
if (failures) { console.log(`\n${failures} FAILED`); process.exit(1); }
console.log('\nall change-owner checks passed');
