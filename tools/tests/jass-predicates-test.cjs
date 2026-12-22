// The `Is…` predicates a custom map gates on (src/jass/natives/predicates.ts —
// docs/map-compatibility.md pass 4).
//
//   npx tsc -p tools/tsconfig.jass.json && node tools/tests/jass-predicates-test.cjs
//
// These are worth a test out of proportion to their size because they are all CONDITIONS. An
// unimplemented native returns a typed default and the typed default of a boolean is FALSE, so
// an unanswered predicate does not degrade a map's behaviour — it inverts it. The same is true
// of one wired to the wrong hook: five different vision questions answered by one would be
// silently plausible everywhere and wrong in exactly the places a map cares about.
//
// So the stubs here answer each hook DIFFERENTLY, and the test asserts which one was reached.
// The polarity of `IsTerrainPathable` gets the same treatment, because its name says the
// opposite of what it returns and the install is the authority for that (see below).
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
const { COMPAT_PRELUDE } = require(join(BUILD, 'compat', 'prelude.js'));

const SCRIPTS = join(REPO, 'Warcraft III', 'ExtractedData', 'merged', 'Scripts');
if (!existsSync(join(SCRIPTS, 'common.j'))) {
  console.error("Run `pnpm data:extract` first — this test reads the install's own common.j.");
  process.exit(2);
}
const decode = (b) => new TextDecoder('windows-1252').decode(b);
const common = decode(readFileSync(join(SCRIPTS, 'common.j')));

let failures = 0;
const check = (name, got, want) => {
  const ok = String(got) === String(want);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}: ${got}${ok ? '' : ` (want ${want})`}`);
};

// --- the engine stand-in --------------------------------------------------------------------
// Unit 1 is ours (player 0), a human, an illusion, and every vision question about it answers a
// DIFFERENT way — so a native wired to the wrong hook cannot pass by accident.
const rangeCalls = [];
const terrainCalls = [];
const pointCalls = [];
const hooks = {
  createUnit: (player, typeId) => ({ hfoo: 1, ogru: 2, ngol: 3, nmrl: 4 })[typeId] ?? 2,
  getUnitX: (id) => (id === 1 ? 100 : 5000),
  getUnitY: (id) => (id === 1 ? 200 : 5000),
  isUnitIllusion: (id) => id === 1,
  // Unit 1 rides in unit 2; nothing else is in a hold.
  unitTransport: (id) => (id === 1 ? 2 : 0),
  // 3 is an `other` (UnitData.slk's spelling for RACE_OTHER), 4 a creep — a race common.j
  // names no constant for.
  unitRace: (id) => ({ 1: 'human', 2: 'orc', 3: 'other', 4: 'creeps' })[id] ?? '',
  isUnitIdType: (typeId, type) => typeId === 'Hamg' && type === 0,
  selectedUnits: (player) => (player === 0 ? [1] : []),
  isUnitInRange: (id, other, d) => { rangeCalls.push(['unit', id, other, d]); return d >= 300; },
  isUnitInRangeXY: (id, x, y, d) => { rangeCalls.push(['xy', id, x, y, d]); return d >= 300; },
  isTerrainPathable: (x, y, t) => { terrainCalls.push([x, y, t]); return t === 3; },
  worldBounds: () => ({ minx: -4096, miny: -3072, maxx: 4096, maxy: 3072 }),
  // The five vision questions, each answering for a different unit id.
  isUnitVisibleTo: (id) => id === 1,
  isUnitFoggedTo: (id) => id === 2,
  isUnitMaskedTo: () => false,
  isUnitInvisibleTo: (id) => id === 2,
  isUnitDetectedTo: (id) => id === 1,
  isPointVisibleTo: (p, x, y) => { pointCalls.push(['visible', p, x, y]); return x === 100; },
  isPointFoggedTo: (p, x, y) => { pointCalls.push(['fogged', p, x, y]); return x === 900; },
  isPointMaskedTo: (p, x, y) => { pointCalls.push(['masked', p, x, y]); return x === 4000; },
};

const SRC = `
globals
    unit a = null
    unit b = null
    unit o = null
    unit k = null
    force f = null
    region r = null
    location p = null
endglobals
function Make takes nothing returns nothing
    set a = CreateUnit(Player(0), 'hfoo', 0.0, 0.0, 0.0)
    set b = CreateUnit(Player(1), 'ogru', 0.0, 0.0, 0.0)
    set o = CreateUnit(Player(12), 'ngol', 0.0, 0.0, 0.0)
    set k = CreateUnit(Player(12), 'nmrl', 0.0, 0.0, 0.0)
    set f = CreateForce()
    call ForceAddPlayer(f, Player(0))
    set r = CreateRegion()
    call RegionAddRect(r, Rect(0.0, 0.0, 250.0, 250.0))
    call RegionAddRect(r, Rect(500.0, 500.0, 600.0, 600.0))
    set p = Location(100.0, 200.0)
endfunction
function SameUnit takes nothing returns boolean
    return IsUnit(a, a)
endfunction
function DifferentUnit takes nothing returns boolean
    return IsUnit(a, b)
endfunction
function OwnedByUs takes nothing returns boolean
    return IsUnitOwnedByPlayer(a, Player(0))
endfunction
function OwnedByThem takes nothing returns boolean
    return IsUnitOwnedByPlayer(a, Player(1))
endfunction
function InOurForce takes nothing returns boolean
    return IsUnitInForce(a, f)
endfunction
function TheirsInOurForce takes nothing returns boolean
    return IsUnitInForce(b, f)
endfunction
function IsHuman takes nothing returns boolean
    return IsUnitRace(a, RACE_HUMAN)
endfunction
function IsOrc takes nothing returns boolean
    return IsUnitRace(a, RACE_ORC)
endfunction
function OtherIsOther takes nothing returns boolean
    return IsUnitRace(o, RACE_OTHER)
endfunction
function HumanIsNotOther takes nothing returns boolean
    return IsUnitRace(a, RACE_OTHER)
endfunction
function CreepIsNotOther takes nothing returns boolean
    return IsUnitRace(k, RACE_OTHER)
endfunction
function GetRaceHuman takes nothing returns boolean
    return GetUnitRace(a) == RACE_HUMAN
endfunction
function GetRaceOrc takes nothing returns boolean
    return GetUnitRace(b) == RACE_ORC
endfunction
function GetRaceOther takes nothing returns boolean
    return GetUnitRace(o) == RACE_OTHER
endfunction
function GetRaceHumanNotOrc takes nothing returns boolean
    return GetUnitRace(a) == RACE_ORC
endfunction
function GetRaceCreepIsNone takes nothing returns boolean
    return GetUnitRace(k) == RACE_OTHER or GetUnitRace(k) == RACE_HUMAN
endfunction
function GetRaceId takes nothing returns integer
    return GetHandleId(GetUnitRace(o))
endfunction
function HeroId takes nothing returns boolean
    return IsHeroUnitId('Hamg')
endfunction
function FootmanId takes nothing returns boolean
    return IsHeroUnitId('hfoo')
endfunction
// The id's first letter decides it, for an id that names no type too (Hive "Facts Megathread"
// fact 69, Reforged 3.0.x).
function UpperIds takes nothing returns boolean
    return IsHeroUnitId('Azzz') and IsHeroUnitId('Mzzz') and IsHeroUnitId('Zzzz')
endfunction
function LowerId takes nothing returns boolean
    return IsHeroUnitId('hzzz') or IsHeroUnitId('0zzz')
endfunction
function Loaded takes nothing returns boolean
    return IsUnitLoaded(a)
endfunction
function CarrierNotLoaded takes nothing returns boolean
    return IsUnitLoaded(b)
endfunction
function InItsTransport takes nothing returns boolean
    return IsUnitInTransport(a, b)
endfunction
function InAnotherTransport takes nothing returns boolean
    return IsUnitInTransport(a, o)
endfunction
function Illusion takes nothing returns boolean
    return IsUnitIllusion(a)
endfunction
function NotIllusion takes nothing returns boolean
    return IsUnitIllusion(b)
endfunction
function Selected takes nothing returns boolean
    return IsUnitSelected(a, Player(0))
endfunction
function NotSelected takes nothing returns boolean
    return IsUnitSelected(a, Player(1))
endfunction
function InRangeNear takes nothing returns boolean
    return IsUnitInRange(a, b, 500.0)
endfunction
function InRangeFar takes nothing returns boolean
    return IsUnitInRange(a, b, 10.0)
endfunction
function InRangeXY takes nothing returns boolean
    return IsUnitInRangeXY(a, 700.0, 800.0, 500.0)
endfunction
function InRangeLoc takes nothing returns boolean
    return IsUnitInRangeLoc(a, p, 500.0)
endfunction
function Visible takes nothing returns boolean
    return IsUnitVisible(a, Player(0))
endfunction
function VisibleB takes nothing returns boolean
    return IsUnitVisible(b, Player(0))
endfunction
function Fogged takes nothing returns boolean
    return IsUnitFogged(b, Player(0))
endfunction
function Masked takes nothing returns boolean
    return IsUnitMasked(a, Player(0))
endfunction
function Invisible takes nothing returns boolean
    return IsUnitInvisible(b, Player(0))
endfunction
function Detected takes nothing returns boolean
    return IsUnitDetected(a, Player(0))
endfunction
function LocVisible takes nothing returns boolean
    return IsLocationVisibleToPlayer(p, Player(0))
endfunction
function LocFogged takes nothing returns boolean
    return IsLocationFoggedToPlayer(p, Player(0))
endfunction
// The bare-coordinate forms (common.j: "takes real x, real y, player whichPlayer"). Each point
// is the one ITS hook answers true for, then asked of the wrong hook — and the player is
// Player(3) so an argument read out of the wrong slot cannot pass as Player(0).
function XYVisible takes nothing returns boolean
    return IsVisibleToPlayer(100.0, 250.0, Player(3))
endfunction
function XYFogged takes nothing returns boolean
    return IsFoggedToPlayer(900.0, 250.0, Player(3))
endfunction
function XYMasked takes nothing returns boolean
    return IsMaskedToPlayer(4000.0, 250.0, Player(3))
endfunction
function XYVisibleAtFogged takes nothing returns boolean
    return IsVisibleToPlayer(900.0, 250.0, Player(3))
endfunction
function XYMaskedAtVisible takes nothing returns boolean
    return IsMaskedToPlayer(100.0, 250.0, Player(3))
endfunction
function PointInFirstRect takes nothing returns boolean
    return IsPointInRegion(r, 50.0, 50.0)
endfunction
function PointInSecondRect takes nothing returns boolean
    return IsPointInRegion(r, 550.0, 550.0)
endfunction
function PointBetweenRects takes nothing returns boolean
    return IsPointInRegion(r, 400.0, 400.0)
endfunction
function UnitInRegion takes nothing returns boolean
    return IsUnitInRegion(r, a)
endfunction
function OtherUnitInRegion takes nothing returns boolean
    return IsUnitInRegion(r, b)
endfunction
// The polarity case. The stub says BUILDABILITY is blocked and walkability is not.
function BuildBlocked takes nothing returns boolean
    return IsTerrainPathable(64.0, 64.0, PATHING_TYPE_BUILDABILITY)
endfunction
function WalkBlocked takes nothing returns boolean
    return IsTerrainPathable(64.0, 64.0, PATHING_TYPE_WALKABILITY)
endfunction
// A pathing type our grid carries no bit for is reported pathable, not blocked.
function BlightBlocked takes nothing returns boolean
    return IsTerrainPathable(64.0, 64.0, PATHING_TYPE_BLIGHTPATHING)
endfunction
function WorldMinX takes nothing returns real
    return GetRectMinX(GetWorldBounds())
endfunction
function WorldMaxY takes nothing returns real
    return GetRectMaxY(GetWorldBounds())
endfunction
`;

const notes = [];
const realInfo = console.info;
const realWarn = console.warn;
console.info = (...x) => notes.push(x.join(' '));
console.warn = (...x) => notes.push(x.join(' '));
const interp = buildInterpreter([common, COMPAT_PRELUDE, SRC], { hooks });
interp.callFunction('Make', []);
console.info = realInfo;
console.warn = realWarn;
const call = (fn) => interp.callFunction(fn, []);
const B = (fn) => call(fn).b;

console.log('--- identity, ownership, membership ---');
check('a unit is itself', B('SameUnit'), true);
check('…and is not the other one', B('DifferentUnit'), false);
check('ours is owned by us', B('OwnedByUs'), true);
check('…and not by them', B('OwnedByThem'), false);
check('a force member is in the force', B('InOurForce'), true);
check('…and a non-member is not', B('TheirsInOurForce'), false);

console.log('\n--- classification ---');
check('RACE_HUMAN matches a human', B('IsHuman'), true);
check('…and RACE_ORC does not', B('IsOrc'), false);
check('RACE_OTHER (ConvertRace(7)) matches an "other" unit', B('OtherIsOther'), true);
check('…and not a human', B('HumanIsNotOther'), false);
check('…and not a creep (unverified fold, so: nothing)', B('CreepIsNotOther'), false);
check('GetUnitRace of a human is RACE_HUMAN', B('GetRaceHuman'), true);
check('GetUnitRace of an orc is RACE_ORC', B('GetRaceOrc'), true);
check('GetUnitRace of an "other" is RACE_OTHER', B('GetRaceOther'), true);
check('…and its handle id is the constant\'s index', call('GetRaceId').n, 7);
check('GetUnitRace of a human is not RACE_ORC', B('GetRaceHumanNotOrc'), false);
check('GetUnitRace of a creep matches no constant', B('GetRaceCreepIsNone'), false);
check('a hero type id is a hero', B('HeroId'), true);
check('…and a Footman is not', B('FootmanId'), false);
check('any id with an uppercase first letter is a hero id, unknown ones too (issue #427)', B('UpperIds'), true);
check('…and any other is not', B('LowerId'), false);
check('IsUnitLoaded: a unit riding in a hold is loaded (issue #298)', B('Loaded'), true);
check('…and the transport carrying it is not', B('CarrierNotLoaded'), false);
check('IsUnitInTransport: in the transport that holds it', B('InItsTransport'), true);
check('…and not in some other unit', B('InAnotherTransport'), false);
check('an illusion is one', B('Illusion'), true);
check('…and the original is not', B('NotIllusion'), false);
check('a selected unit is selected', B('Selected'), true);
check('…for that player only', B('NotSelected'), false);

console.log('\n--- range: the distance reaches the engine unchanged ---');
rangeCalls.length = 0;
check('a generous range is in range', B('InRangeNear'), true);
check('…and a tight one is not', B('InRangeFar'), false);
check('the unit form asks the unit hook', rangeCalls[0][0], 'unit');
check('…with the distance as written', rangeCalls[0][3], 500);
check('…and the far one likewise', rangeCalls[1][3], 10);
rangeCalls.length = 0;
B('InRangeXY');
check('the XY form asks the point hook', rangeCalls[0][0], 'xy');
check('…with the point as written', `${rangeCalls[0][2]},${rangeCalls[0][3]}`, '700,800');
rangeCalls.length = 0;
B('InRangeLoc');
check('a location is unpacked into the same hook', `${rangeCalls[0][2]},${rangeCalls[0][3]}`, '100,200');

console.log('\n--- the five vision questions are five, not one ---');
check('IsUnitVisible', B('Visible'), true);
check('…and is false for the other unit', B('VisibleB'), false);
check('IsUnitFogged is its own question', B('Fogged'), true);
check('IsUnitMasked is its own question', B('Masked'), false);
{
  // Dead a moment ago, a unit is out of the sim and still lies where it fell (W3Champions' deny mark).
  const live = hooks.getUnitX;
  hooks.getUnitX = () => undefined;
  hooks.isPointVisibleTo = () => true;
  check('a unit that has just died is seen where it fell', [B('Visible'), B('VisibleB')].join(), 'true,true');
  hooks.unitLeftGame = () => true;
  check('…until its body is gone', B('VisibleB'), false);
  delete hooks.unitLeftGame;
  hooks.getUnitX = live;
  hooks.isPointVisibleTo = (p, x, y) => { pointCalls.push(['visible', p, x, y]); return x === 100; };
}
check('IsUnitInvisible is its own question', B('Invisible'), true);
check('IsUnitDetected is its own question', B('Detected'), true);
check('a location can be visible', B('LocVisible'), true);
check('…and fogged is asked separately', B('LocFogged'), false);
pointCalls.length = 0;
check('IsVisibleToPlayer asks the visible hook', B('XYVisible'), true);
check('…with x, y and the player from their own slots', pointCalls[0].join(','), 'visible,3,100,250');
check('IsFoggedToPlayer asks the fogged hook', B('XYFogged'), true);
check('…and only that one', pointCalls[1][0], 'fogged');
check('IsMaskedToPlayer asks the masked hook', B('XYMasked'), true);
check('…and only that one', pointCalls[2][0], 'masked');
check('a fogged point is not visible', B('XYVisibleAtFogged'), false);
check('a visible point is not masked', B('XYMaskedAtVisible'), false);
check('one hook call per question', pointCalls.length, 5);

console.log('\n--- a region is a UNION of its rects ---');
check('inside the first rect', B('PointInFirstRect'), true);
check('inside the second rect', B('PointInSecondRect'), true);
check('between them is outside', B('PointBetweenRects'), false);
check('a unit standing in one is in the region', B('UnitInRegion'), true);
check('…and one far away is not', B('OtherUnitInRegion'), false);

console.log('\n--- IsTerrainPathable returns TRUE when pathing is OFF ---');
// `UI\TriggerStrings.txt` is the authority, in the install's own words:
//   IsTerrainPathableBJ="Terrain Pathing Is Off"
//   IsTerrainPathableBJHint="Terrain pathing is off if it is not pathable to the given
//   pathing type.  For example, 'Buildability' is off if the pathing cell is unbuildable."
terrainCalls.length = 0;
check('unbuildable ground answers TRUE', B('BuildBlocked'), true);
check('walkable ground answers FALSE', B('WalkBlocked'), false);
check('the pathing type reaches the engine', terrainCalls[0][2], 3);
check('…and so does the point', `${terrainCalls[0][0]},${terrainCalls[0][1]}`, '64,64');
check('a type we have no bit for is reported pathable', B('BlightBlocked'), false);
check('…and it never reached the engine', terrainCalls.length, 2);

console.log('\n--- GetWorldBounds is a real rect ---');
check('its min x', call('WorldMinX').n, -4096);
check('its max y', call('WorldMaxY').n, 3072);

console.log(failures ? `\n${failures} failure(s).` : '\nAll predicate checks passed.');
process.exit(failures ? 1 : 0);
