// A structure's TIER UPGRADE events through the real interpreter: EVENT_(PLAYER_)UNIT_UPGRADE_
// START / CANCEL / FINISH (common.j 29–31 player, 66–68 unit) — a Town Hall becoming a Keep.
//
//   npx tsc -p tools/tsconfig.jass.json && node tools/tests/jass-upgrade-event-test.cjs
//
// common.j declares no response of its own under these three events, so what is pinned is who
// the event is ABOUT: the upgrading building is GetTriggerUnit, a unit-scoped registration on
// it fires and one on another building does not, and the player event is filed under its owner.
// The sim half (which phase is raised when) is in tools/tests/sim-production-test.cjs.
//
// Reads only the developer's own local install (gitignored; zero shipped assets).

const { readFileSync, existsSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const REPO = resolve(__dirname, '..', '..');
const BUILD = join(REPO, '.jass-build', 'src');
if (!existsSync(join(BUILD, 'jass', 'headless.js'))) {
  console.error('Build first:  npx tsc -p tools/tsconfig.jass.json');
  process.exit(2);
}
writeFileSync(join(REPO, '.jass-build', 'package.json'), '{"type":"commonjs"}');
const { buildInterpreter } = require(join(BUILD, 'jass', 'headless.js'));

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
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}: ${got}${ok ? '' : ` (want ${want})`}`);
};

// Sim ids: 1 = a Town Hall (player 2), 2 = another of the same player's.
let nextSim = 1;
const hooks = { createUnit: () => nextSim++ };
const snap = (id, owner, typeId) => ({ id, typeId, owner, x: 0, y: 0, facing: 0 });

const SRC = `
globals
    unit hall = null
    unit other = null
    integer starts = 0
    integer cancels = 0
    integer finishes = 0
    integer byOtherPlayer = 0
    integer onHall = 0
    integer onOther = 0
    integer unitStarts = 0
    boolean triggerIsHall = false
endglobals
function OnStart takes nothing returns nothing
    set starts = starts + 1
endfunction
function OnCancel takes nothing returns nothing
    set cancels = cancels + 1
endfunction
function OnFinish takes nothing returns nothing
    set finishes = finishes + 1
    set triggerIsHall = GetTriggerUnit() == hall
endfunction
function OnOtherPlayer takes nothing returns nothing
    set byOtherPlayer = byOtherPlayer + 1
endfunction
function OnHall takes nothing returns nothing
    set onHall = onHall + 1
endfunction
function OnOther takes nothing returns nothing
    set onOther = onOther + 1
endfunction
function OnUnitStart takes nothing returns nothing
    set unitStarts = unitStarts + 1
endfunction
function Make takes nothing returns nothing
    local trigger t
    set hall = CreateUnit(Player(2), 'htow', 0.0, 0.0, 0.0)
    set other = CreateUnit(Player(2), 'htow', 0.0, 0.0, 0.0)
    set t = CreateTrigger()
    call TriggerRegisterPlayerUnitEvent(t, Player(2), EVENT_PLAYER_UNIT_UPGRADE_START, null)
    call TriggerAddAction(t, function OnStart)
    set t = CreateTrigger()
    call TriggerRegisterPlayerUnitEvent(t, Player(2), EVENT_PLAYER_UNIT_UPGRADE_CANCEL, null)
    call TriggerAddAction(t, function OnCancel)
    set t = CreateTrigger()
    call TriggerRegisterPlayerUnitEvent(t, Player(2), EVENT_PLAYER_UNIT_UPGRADE_FINISH, null)
    call TriggerAddAction(t, function OnFinish)
    set t = CreateTrigger()
    call TriggerRegisterPlayerUnitEvent(t, Player(5), EVENT_PLAYER_UNIT_UPGRADE_FINISH, null)
    call TriggerAddAction(t, function OnOtherPlayer)
    set t = CreateTrigger()
    call TriggerRegisterUnitEvent(t, hall, EVENT_UNIT_UPGRADE_FINISH)
    call TriggerAddAction(t, function OnHall)
    set t = CreateTrigger()
    call TriggerRegisterUnitEvent(t, other, EVENT_UNIT_UPGRADE_FINISH)
    call TriggerAddAction(t, function OnOther)
    set t = CreateTrigger()
    call TriggerRegisterUnitEvent(t, hall, EVENT_UNIT_UPGRADE_START)
    call TriggerAddAction(t, function OnUnitStart)
endfunction
`;

const quiet = [console.info, console.warn];
console.info = () => {};
console.warn = () => {};
const interp = buildInterpreter([common, SRC], { hooks });
interp.callFunction('Make', []);
[console.info, console.warn] = quiet;
const g = (n) => interp.rt.globals.get(n);

console.log('--- each phase reaches its own event ---');
interp.pumpUpgradeEvents([{ building: snap(1, 2, 'htow'), toTypeId: 'hkee', phase: 'start' }]);
check('START fires the START registration', g('starts').n, 1);
check('…and the unit-scoped START on that hall', g('unitStarts').n, 1);
check('…and not FINISH', g('finishes').n, 0);
interp.pumpUpgradeEvents([{ building: snap(1, 2, 'htow'), toTypeId: 'hkee', phase: 'cancel' }]);
check('CANCEL fires the CANCEL registration', g('cancels').n, 1);
interp.pumpUpgradeEvents([{ building: snap(1, 2, 'hkee'), toTypeId: 'hkee', phase: 'finish' }]);
check('FINISH fires the FINISH registration', g('finishes').n, 1);

console.log('\n--- who the event is about ---');
check('GetTriggerUnit is the upgrading building', g('triggerIsHall').b, true);
check("another player's FINISH does not fire", g('byOtherPlayer').n, 0);
check('a unit event on the building fires', g('onHall').n, 1);
check('a unit event on ANOTHER building does not', g('onOther').n, 0);

console.log(failures ? `\n${failures} failure(s).` : '\nAll upgrade-event checks passed.');
process.exit(failures ? 1 : 0);
