// JASS language semantics the interpreter has to get exactly right (src/jass/interpreter.ts,
// values.ts, lexer.ts, parser.ts) — each one a case where JavaScript's own arithmetic, string
// or boolean rule differs from the game's VM, and a map that depends on it is quietly wrong
// rather than broken.
//
//   npx tsc -p tools/tsconfig.jass.json && node tools/tests/jass-semantics-test.cjs
//
// Needs no game data: every program is written here.

const { existsSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const REPO = resolve(__dirname, '..', '..');
const BUILD = join(REPO, '.jass-build', 'src', 'jass');
if (!existsSync(join(BUILD, 'headless.js'))) {
  console.error('Build first:  npx tsc -p tools/tsconfig.jass.json');
  process.exit(2);
}
writeFileSync(join(REPO, '.jass-build', 'package.json'), '{"type":"commonjs"}');
const { buildInterpreter } = require(join(BUILD, 'headless.js'));
const { tokenize } = require(join(BUILD, 'lexer.js'));
const { parseWts } = require(join(BUILD, 'wts.js'));

let failures = 0;
const check = (name, got, want) => {
  const ok = String(got) === String(want);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}: ${got}${ok ? '' : ` (want ${want})`}`);
};
/** A JassValue as the plain value a check compares: a number, a string, a boolean, or "null". */
const plain = (v) => (v.k === 'int' || v.k === 'real' ? v.n : v.k === 'string' ? v.s : v.k === 'bool' ? v.b : v.k);
const boot = (src, opts = {}) => {
  const interp = buildInterpreter([src], opts);
  return { interp, call: (fn, args = []) => plain(interp.callFunction(fn, args)), raw: (fn) => interp.callFunction(fn, []) };
};

// --- #372: integer * integer wraps at 32 bits --------------------------------------------------
{
  console.log('--- integer multiplication wraps at 32 bits (#372) ---');
  const { call } = boot(`
function Lcg takes nothing returns integer
    return 1103515245 * 2147483647
endfunction
function Big takes nothing returns integer
    local integer a = 2147483647
    return a * a
endfunction
function Neg takes nothing returns integer
    return -2147483647 * 65537
endfunction
function Small takes nothing returns integer
    return 1234 * -5678
endfunction
function RealStaysReal takes nothing returns real
    return 2147483647 * 2.0
endfunction
`);
  check('1103515245 * 2147483647', call('Lcg'), Math.imul(1103515245, 2147483647));
  check('the exact 32-bit wrap', call('Lcg'), 1043968403);
  check('(2^31-1)^2 wraps to 1', call('Big'), 1);
  check('a negative product wraps', call('Neg'), Math.imul(-2147483647, 65537));
  check('a small product is unchanged', call('Small'), -7006652);
  // …it is a real, and a real is a SINGLE float (#438): 4294967294 has no single, and the
  // nearest is 2^32 — still far past the 32-bit wrap.
  check('a real operand does not wrap', call('RealStaysReal'), 4294967296);
}

// --- a force is filled with the players in the match, never the empty chairs --------------------
{
  console.log('--- ForceEnum* walks the seated players, not the empty slots ---');
  const { interp, call } = boot(`
globals
    integer picked = 0
    force every = null
endglobals
function Forced takes nothing returns nothing
    set picked = picked * 100 + GetPlayerId(GetEnumPlayer())
endfunction
function Walk takes force f returns integer
    set picked = 0
    call ForForce(f, function Forced)
    return picked
endfunction
function All takes nothing returns integer
    set every = CreateForce()
    call ForceEnumPlayers(every, null)
    return Walk(every)
endfunction
function Allies takes nothing returns integer
    local force f = CreateForce()
    call ForceEnumAllies(f, Player(0), null)
    return Walk(f)
endfunction
function Enemies takes nothing returns integer
    local force f = CreateForce()
    call ForceEnumEnemies(f, Player(0), null)
    return Walk(f)
endfunction
function Unseated takes nothing returns integer
    local force f = CreateForce()
    local integer n = 0
    local integer i = 0
    call ForceEnumPlayers(f, null)
    loop
        exitwhen i > 11
        if IsPlayerInForce(Player(i), f) then
            set n = n + 1
        endif
        set i = i + 1
    endloop
    return n
endfunction
`);
  check('with nobody seated at all (a headless script) every slot is walked', call('Unseated'), 12);
  // Seats 0 and 1 against 6 and the army computer on 11; every other chair stands empty.
  const seat = (index, controller, team) => ({ index, controller, team, raceIndex: 1, startLocation: -1 });
  interp.rt.applyLobby([seat(0, 0, 0), seat(1, 0, 0), seat(6, 0, 1), seat(11, 1, 1)], 0);
  check('All players: 0, 1, 6, 11', call('All'), 10611);
  check('allies of 0: 0, 1', call('Allies'), 1);
  check('enemies of 0: 6, 11', call('Enemies'), 611);
  interp.rt.ensurePlayer(1).slotState = 2; // PLAYER_SLOT_STATE_LEFT
  check('a player who left is still one of them', call('All'), 10611);
}

// --- #371: And / Or / Not are real combinators -------------------------------------------------
{
  console.log('--- And / Or / Not combine their boolexprs (#371) ---');
  const { call } = boot(`
globals
    integer asked = 0
endglobals
function T takes nothing returns boolean
    set asked = asked + 1
    return true
endfunction
function F takes nothing returns boolean
    set asked = asked + 10
    return false
endfunction
function Eval takes boolexpr be returns boolean
    local trigger t = CreateTrigger()
    call TriggerAddCondition(t, be)
    return TriggerEvaluate(t)
endfunction
function NotF takes nothing returns boolean
    return Eval(Not(Condition(function F)))
endfunction
function NotT takes nothing returns boolean
    return Eval(Not(Condition(function T)))
endfunction
function AndTF takes nothing returns boolean
    return Eval(And(Condition(function T), Condition(function F)))
endfunction
function AndTT takes nothing returns boolean
    return Eval(And(Condition(function T), Condition(function T)))
endfunction
function OrFT takes nothing returns boolean
    return Eval(Or(Condition(function F), Condition(function T)))
endfunction
function OrFF takes nothing returns boolean
    return Eval(Or(Condition(function F), Condition(function F)))
endfunction
function Nested takes nothing returns boolean
    return Eval(Not(And(Condition(function T), Not(Condition(function F)))))
endfunction
function AndStops takes nothing returns integer
    set asked = 0
    call Eval(And(Condition(function F), Condition(function T)))
    return asked
endfunction
function OrStops takes nothing returns integer
    set asked = 0
    call Eval(Or(Condition(function T), Condition(function F)))
    return asked
endfunction
function ForceFilter takes nothing returns integer
    local force f = CreateForce()
    local integer n = 0
    local integer i = 0
    call ForceEnumPlayers(f, And(Condition(function T), Not(Condition(function T))))
    loop
        exitwhen i > 11
        if IsPlayerInForce(Player(i), f) then
            set n = n + 1
        endif
        set i = i + 1
    endloop
    return n
endfunction
`);
  check('Not(false) is true', call('NotF'), true);
  check('Not(true) is false', call('NotT'), false);
  check('And(true, false) is false', call('AndTF'), false);
  check('And(true, true) is true', call('AndTT'), true);
  check('Or(false, true) is true', call('OrFT'), true);
  check('Or(false, false) is false', call('OrFF'), false);
  check('Not(And(T, Not(F))) is false', call('Nested'), false);
  check('And stops at a false left side', call('AndStops'), 10);
  check('Or stops at a true left side', call('OrStops'), 1);
  check('an enumeration filter asks both halves', call('ForceFilter'), 0);
}

// --- #370: every trigger condition is evaluated -------------------------------------------------
{
  console.log('--- a trigger evaluates EVERY condition (#370) ---');
  const { call } = boot(`
globals
    integer ran = 0
    integer acted = 0
endglobals
function C1 takes nothing returns boolean
    set ran = ran + 1
    return false
endfunction
function C2 takes nothing returns boolean
    set ran = ran + 10
    return false
endfunction
function C3 takes nothing returns boolean
    set ran = ran + 100
    return true
endfunction
function Nothing takes nothing returns nothing
    set ran = ran + 1000
endfunction
function Act takes nothing returns nothing
    set acted = acted + 1
endfunction
function Evaluate takes nothing returns integer
    local trigger t = CreateTrigger()
    set ran = 0
    call TriggerAddCondition(t, Filter(function C1))
    call TriggerAddCondition(t, Filter(function C2))
    call TriggerAddCondition(t, Filter(function C3))
    if TriggerEvaluate(t) then
        return -1
    endif
    return ran
endfunction
function AllTrue takes nothing returns boolean
    local trigger t = CreateTrigger()
    call TriggerAddCondition(t, Condition(function C3))
    call TriggerAddCondition(t, Condition(function C3))
    return TriggerEvaluate(t)
endfunction
function NothingIsFalse takes nothing returns boolean
    local trigger t = CreateTrigger()
    call TriggerAddCondition(t, Condition(function Nothing))
    return TriggerEvaluate(t)
endfunction
`);
  check('TriggerEvaluate runs all three and is false', call('Evaluate'), 111);
  check('two true conditions pass', call('AllTrue'), true);
  check('a returns-nothing condition is false (both sites agree)', call('NothingIsFalse'), false);
  const { interp } = boot(`
globals
    integer ran = 0
    integer acted = 0
endglobals
function C1 takes nothing returns boolean
    set ran = ran + 1
    return false
endfunction
function C3 takes nothing returns boolean
    set ran = ran + 100
    return true
endfunction
function Act takes nothing returns nothing
    set acted = acted + 1
endfunction
function Setup takes nothing returns nothing
    local trigger t = CreateTrigger()
    call TriggerAddCondition(t, Filter(function C1))
    call TriggerAddCondition(t, Filter(function C3))
    call TriggerAddAction(t, function Act)
    call TriggerRegisterTimerEvent(t, 0.01, false)
endfunction
function Result takes nothing returns integer
    return ran * 10 + acted
endfunction
`);
  interp.callFunction('Setup', []);
  for (let i = 0; i < 10; i++) interp.advanceTime(0.05);
  check('a fired trigger runs both conditions and no action', interp.callFunction('Result', []).n, 1010);
}

// --- #374: real == is tolerant, != exact; an unset string is null -----------------------------
{
  console.log('--- real == has a tolerance, != does not; strings default to null (#374) ---');
  const { call } = boot(`
globals
    string gs
    string array sa
    real gr = 1.0
endglobals
function Sum takes nothing returns boolean
    return 0.1 + 0.2 == 0.3
endfunction
function Near takes nothing returns boolean
    return 1.0001 == 1.0
endfunction
function NearNe takes nothing returns boolean
    return 1.0001 != 1.0
endfunction
function Far takes nothing returns boolean
    return 1.01 == 1.0
endfunction
function IntReal takes nothing returns boolean
    return 1 == 1.0005
endfunction
function IntInt takes nothing returns boolean
    return 1 == 2
endfunction
function ExactNe takes nothing returns boolean
    return gr != 1.0
endfunction
function GlobalNull takes nothing returns boolean
    return gs == null
endfunction
function SlotNull takes nothing returns boolean
    return sa[7] == null
endfunction
function LocalNull takes nothing returns boolean
    local string array la
    return la[0] == null
endfunction
function EmptyIsNotNull takes nothing returns boolean
    return "" == null
endfunction
function NullConcat takes nothing returns string
    return gs + "a" + sa[2]
endfunction
function NullLength takes nothing returns integer
    return StringLength(gs)
endfunction
function NullPlusNull takes nothing returns string
    return sa[3] + sa[4]
endfunction
function StoredMiss takes nothing returns boolean
    return GetStoredString(InitGameCache("x.w3v"), "m", "k") == null
endfunction
`);
  check('0.1 + 0.2 == 0.3', call('Sum'), true);
  check('1.0001 == 1.0', call('Near'), true);
  check('1.0001 != 1.0 (exact)', call('NearNe'), true);
  check('1.01 == 1.0 is false', call('Far'), false);
  check('an integer against a near real', call('IntReal'), true);
  check('two integers stay exact', call('IntInt'), false);
  check('equal reals are not !=', call('ExactNe'), false);
  check('an unset string global is null', call('GlobalNull'), true);
  check('an unset string array slot is null', call('SlotNull'), true);
  check('an unset local string array slot is null', call('LocalNull'), true);
  check('"" is still not null', call('EmptyIsNotNull'), false);
  check('a null string concatenates as ""', call('NullConcat'), 'a');
  check('StringLength(null) is 0', call('NullLength'), 0);
  check('null + null is a string', call('NullPlusNull'), '');
  check('GetStoredString on a miss is null', call('StoredMiss'), true);
}

// --- #373: StringHash is the game's (lookup2 over the folded string) --------------------------
{
  console.log('--- StringHash is the game\'s hash, case- and slash-insensitive (#373) ---');
  const { call } = boot(`
function H takes string s returns integer
    return StringHash(s)
endfunction
function Cache takes nothing returns integer
    local gamecache gc = InitGameCache("semantics.w3v")
    call StoreInteger(gc, "Human02", "Arthas", 7)
    call StoreInteger(gc, "a/b", "k", 3)
    return GetStoredInteger(gc, "HUMAN02", "arthas") * 10 + GetStoredInteger(gc, "A\\\\B", "K")
endfunction
function CacheFlush takes nothing returns boolean
    local gamecache gc = InitGameCache("semantics.w3v")
    call StoreString(gc, "M", "Key", "v")
    call FlushStoredString(gc, "m", "KEY")
    return not HaveStoredString(gc, "M", "Key")
endfunction
`);
  const h = (s) => call('H', [{ k: 'string', s }]);
  check('StringHash("A") is the published -1587459251', h('A'), -1587459251);
  check('case does not matter', h('Hello') === h('hello') && h('-AR') === h('-ar'), true);
  check('"/" hashes as "\\"', h('a/b') === h('A\\B'), true);
  check('different strings differ', h('hello') !== h('world'), true);
  // One length past each of lookup2's twelve-byte blocks and through every tail case.
  const lens = new Set(Array.from({ length: 26 }, (_v, n) => h('x'.repeat(n))));
  check('every length 0..25 hashes distinctly', lens.size, 26);
  check('a 30-byte string', h('abcdefghijklmnopqrstuvwxyz0123') === h('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123'), true);
  check('game-cache labels are case- and slash-insensitive', call('Cache'), 73);
  check('a flush finds the label in any case', call('CacheFlush'), true);
}

// --- #369: an integer written into a real IS a real ---------------------------------------------
{
  console.log('--- integer -> real at every typed write (#369) ---');
  const { call, raw } = boot(`
globals
    real gr = 7
    real gs = 0.0
    real array ra
    integer gi = 7
endglobals
function Half takes real x returns real
    return x / 2
endfunction
function HalfOf5 takes nothing returns real
    return Half(5)
endfunction
function GlobalInit takes nothing returns real
    return gr / 2
endfunction
function GlobalSet takes nothing returns real
    set gs = 3
    return gs / 2
endfunction
function ArraySlot takes nothing returns real
    set ra[1] = 3
    return ra[1] / 2
endfunction
function Five takes nothing returns real
    return 5
endfunction
function ReturnIsReal takes nothing returns real
    return Five() / 2
endfunction
function LocalInit takes nothing returns real
    local real r = 9
    return r / 2
endfunction
function LocalSet takes nothing returns real
    local real r
    set r = 11
    return r / 2
endfunction
function NoWrap takes nothing returns real
    local real r = 2147483647
    return r + 1
endfunction
function IntStaysInt takes nothing returns integer
    return gi / 2
endfunction
function IntLocal takes nothing returns integer
    local integer i = 7
    return i / 2
endfunction
`);
  check('Half(5) is 2.5', call('HalfOf5'), 2.5);
  check('real gr = 7, then / 2', call('GlobalInit'), 3.5);
  check('set gs = 3, then / 2', call('GlobalSet'), 1.5);
  check('set ra[1] = 3, then / 2', call('ArraySlot'), 1.5);
  check('a returns-real function returning 5, then / 2', call('ReturnIsReal'), 2.5);
  check('local real r = 9, then / 2', call('LocalInit'), 4.5);
  check('set r = 11 on a real local, then / 2', call('LocalSet'), 5.5);
  check('a real holding 2147483647 does not wrap on + 1', call('NoWrap'), 2147483648);
  check('Five() is a real', raw('Five').k, 'real');
  check('an integer global still truncates', call('IntStaysInt'), 3);
  check('an integer local still truncates', call('IntLocal'), 3);
}

// --- #375: the op limit, `debug`, zero-timeout timers, SubString, octal, .wts endings ---------
{
  console.log('--- small semantic gaps (#375) ---');
  const { interp, call } = boot(`
globals
    integer after = 0
    integer reached = 0
    integer ticks = 0
    string order = ""
    timer pt = null
    real elapsedSeen = -1.0
endglobals
function Forever takes nothing returns nothing
    loop
    endloop
    set after = 1
endfunction
function RunsPastLimit takes nothing returns integer
    set after = 0
    call Forever()
    return 7
endfunction
function Caller takes nothing returns integer
    set reached = 0
    call ExecuteFunc("Forever")
    set reached = 1
    return reached
endfunction
function Unset takes nothing returns integer
    local integer i
    set reached = 1
    set reached = i + 2
    return 99
endfunction
function UnsetLater takes nothing returns integer
    local integer i
    set i = 5
    return i
endfunction
function Spin takes nothing returns nothing
    local integer i = 0
    loop
        exitwhen i == 50000
        set i = i + 1
    endloop
    set reached = reached + 1
endfunction
function LimitResets takes nothing returns integer
    set reached = 0
    call ExecuteFunc("Spin")
    call ExecuteFunc("Spin")
    call ExecuteFunc("Spin")
    call ExecuteFunc("Spin")
    return reached
endfunction
function Debugged takes nothing returns integer
    local integer n = 1
    debug set n = 100
    debug call ExecuteFunc("Forever")
    debug if true then
        set n = n + 1000
    endif
    return n
endfunction
function Sub1 takes nothing returns string
    return SubString("abcdef", 4, 2)
endfunction
function Sub2 takes nothing returns string
    return SubString("abcdef", 2, 4)
endfunction
function Sub3 takes nothing returns string
    return SubString("abc", -5, 99)
endfunction
function Len takes string s returns integer
    return StringLength(s)
endfunction
function SubU takes nothing returns string
    return SubString("héllo", 0, 3)
endfunction
function Octal takes nothing returns integer
    return 010 + 0 + 09
endfunction
function Tick takes nothing returns nothing
    set ticks = ticks + 1
endfunction
function StartZero takes nothing returns nothing
    call TimerStart(CreateTimer(), 0.0, true, function Tick)
endfunction
function A takes nothing returns nothing
    set order = order + "a"
endfunction
function B takes nothing returns nothing
    set order = order + "b"
endfunction
function StartOrdered takes nothing returns nothing
    call TimerStart(CreateTimer(), 0.03, false, function A)
    call TimerStart(CreateTimer(), 0.01, false, function B)
endfunction
function StartPeriodic takes nothing returns nothing
    set pt = CreateTimer()
    call TimerStart(pt, 1.0, true, null)
endfunction
function Elapsed takes nothing returns real
    return TimerGetElapsed(pt)
endfunction
`);
  check('a runaway loop kills its thread (nothing after it runs)', call('RunsPastLimit'), 'null');
  check('...the statement after the loop never ran', interp.rt.globals.get('after').n, 0);
  check('ExecuteFunc is a new thread: its death leaves the caller running', call('Caller'), 1);
  check('reading an uninitialised local kills the thread', call('Unset'), 'null');
  check('...the line before it ran, the line with it did not', interp.rt.globals.get('reached').n, 1);
  check('a local set before it is read is fine', call('UnsetLater'), 5);
  check('each ExecuteFunc thread has its own budget', call('LimitResets'), 4);
  check('debug statements (and blocks) are skipped', call('Debugged'), 1);
  check('SubString("abcdef", 4, 2) runs to the end (jassdoc: an end before the start)', call('Sub1'), 'ef');
  check('SubString("abcdef", 2, 4)', call('Sub2'), 'cd');
  check('out-of-range offsets clamp', call('Sub3'), 'abc');
  const len = (s) => call('Len', [{ k: 'string', s }]);
  check('StringLength counts bytes: "é" is 2', len('é'), 2);
  check('StringLength counts bytes: a CJK character is 3', len('中'), 3);
  check('StringLength of ASCII', len('hello'), 5);
  check('SubString cuts bytes: "h" + "é" is 3 bytes', call('SubU'), 'hé');
  check('010 is octal 8, 09 stays decimal', call('Octal'), 17);
  check('the lexer reads 0777 as 511', tokenize('0777').find((t) => t.kind === 'int').num, 511);

  interp.callFunction('StartZero', []);
  for (let i = 0; i < 5; i++) interp.advanceTime(0.05);
  check('a periodic timer of timeout 0 fires every step', interp.rt.globals.get('ticks').n, 5);
  interp.callFunction('StartOrdered', []);
  interp.advanceTime(0.05);
  check('timers due in one step expire in due-time order', interp.rt.globals.get('order').s, 'ba');
  interp.callFunction('StartPeriodic', []);
  for (let i = 0; i < 25; i++) interp.advanceTime(0.1);
  check('TimerGetElapsed on a periodic timer is into its current period', Math.round(call('Elapsed') * 1000) / 1000, 0.5);

  const wts = (nl) => ['STRING 1', '{', 'first line', 'second', '}', 'STRING 2', '// comment', '{', 'two', '}'].join(nl);
  for (const [name, nl] of [['LF', '\n'], ['CRLF', '\r\n'], ['CR', '\r']]) {
    const t = parseWts(wts(nl));
    check(`.wts with ${name} endings`, `${t.size}|${JSON.stringify(t.get(1))}|${t.get(2)}`, '2|"first line\\nsecond"|two');
  }
}

{
  console.log('--- `or` binds tighter than `and` (#375) ---');
  // Every expectation here is what the REAL 1.30.4 client printed for the same expression: a
  // probe map (Echo Isles with these functions merged into its war3map.j, called at the end of
  // main) wrote each result out through Preload/PreloadGenEnd, run under Wine. `or` is the
  // TIGHTER of the two — neither C's order nor one left-associative level fits
  // `false and true or true` = false. The trace is which operands ran, in order.
  const { interp, call } = boot(`
globals
    string trace = ""
    boolean bT = true
    boolean bF = false
endglobals
function T takes string s returns boolean
    set trace = trace + s
    return true
endfunction
function F takes string s returns boolean
    set trace = trace + s
    return false
endfunction
function L1 takes nothing returns boolean
    return true or false and false
endfunction
function L2 takes nothing returns boolean
    return true or true and false
endfunction
function L3 takes nothing returns boolean
    return false and true or true
endfunction
function L4 takes nothing returns boolean
    return false and false or true
endfunction
function L5 takes nothing returns boolean
    return true or false or false and false
endfunction
function V1 takes nothing returns boolean
    return bT or bF and bF
endfunction
function V2 takes nothing returns boolean
    return bF and bT or bT
endfunction
function S1 takes nothing returns boolean
    return T("a") or F("b") and F("c")
endfunction
function S2 takes nothing returns boolean
    return F("a") and T("b") or T("c")
endfunction
function S3 takes nothing returns boolean
    return T("a") or T("b") and F("c")
endfunction
function S4 takes nothing returns boolean
    return F("a") or T("b") and F("c")
endfunction
function I1 takes nothing returns boolean
    local boolean v = true or false and false
    return v
endfunction
function I2 takes nothing returns boolean
    if true or false and false then
        return true
    endif
    return false
endfunction
function P1 takes nothing returns boolean
    return (true or false) and false
endfunction
function P2 takes nothing returns boolean
    return true or (false and false)
endfunction
function N2 takes nothing returns boolean
    return not true or true
endfunction
function N3 takes nothing returns boolean
    return not false and false
endfunction
`);
  const traced = (fn) => {
    interp.rt.globals.set('trace', { k: 'string', s: '' });
    const v = call(fn);
    return `${v} ${interp.rt.globals.get('trace').s}`;
  };
  check('true or false and false', call('L1'), false);
  check('true or true and false', call('L2'), false);
  check('false and true or true', call('L3'), false);
  check('false and false or true', call('L4'), false);
  check('true or false or false and false', call('L5'), false);
  check('bT or bF and bF', call('V1'), false);
  check('bF and bT or bT', call('V2'), false);
  check('T(a) or F(b) and F(c)', traced('S1'), 'false ac');
  check('F(a) and T(b) or T(c)', traced('S2'), 'false a');
  check('T(a) or T(b) and F(c)', traced('S3'), 'false ac');
  check('F(a) or T(b) and F(c)', traced('S4'), 'false abc');
  check('a local initialised with true or false and false', call('I1'), false);
  check('if true or false and false', call('I2'), false);
  check('(true or false) and false', call('P1'), false);
  check('true or (false and false)', call('P2'), true);
  check('not true or true', call('N2'), true);
  check('not false and false', call('N3'), false);
}

{
  console.log('--- a timer-expire trigger runs before the timer\'s own callback (#430) ---');
  // Hive "Game & Editor — Facts Megathread" fact 12, measured on Reforged 3.0.x.
  const { interp } = boot(`
globals
    string seen = ""
endglobals
function Callback takes nothing returns nothing
    set seen = seen + "c"
endfunction
function OnExpire takes nothing returns boolean
    set seen = seen + "t"
    return false
endfunction
function Arm takes nothing returns nothing
    local timer tm = CreateTimer()
    local trigger tr = CreateTrigger()
    call TriggerRegisterTimerExpireEvent(tr, tm)
    call TriggerAddCondition(tr, Condition(function OnExpire))
    call TimerStart(tm, 0.1, false, function Callback)
endfunction
`);
  interp.callFunction('Arm', []);
  for (let i = 0; i < 4; i++) interp.advanceTime(0.05);
  check('the trigger, then the callback', interp.rt.globals.get('seen').s, 'tc');
}

{
  console.log('--- a 0 s timer started inside a timer callback runs the same frame (#423) ---');
  // Hive "Game & Editor — Facts Megathread" fact 11, measured on Reforged 3.0.x.
  const { interp } = boot(`
globals
    string seen = ""
    timer zt = null
endglobals
function Zero takes nothing returns nothing
    set seen = seen + "z"
endfunction
function First takes nothing returns nothing
    set seen = seen + "f"
    call TimerStart(zt, 0.0, false, function Zero)
endfunction
function Ping takes nothing returns nothing
    set seen = seen + "p"
    call TimerStart(GetExpiredTimer(), 0.0, false, function Ping)
endfunction
function Arm takes nothing returns nothing
    set zt = CreateTimer()
    call TimerStart(CreateTimer(), 0.05, false, function First)
endfunction
function ArmPing takes nothing returns nothing
    call TimerStart(CreateTimer(), 0.0, false, function Ping)
endfunction
`);
  interp.callFunction('Arm', []);
  interp.advanceTime(0.06);
  check('the 0 s timer ran in the same step as the callback that started it', interp.rt.globals.get('seen').s, 'fz');
  interp.rt.globals.set('seen', { k: 'string', s: '' });
  interp.callFunction('ArmPing', []);
  interp.advanceTime(0.02);
  interp.advanceTime(0.02);
  check('a 0 s timer that restarts itself fires once a step, not for ever', interp.rt.globals.get('seen').s, 'pp');
}

{
  console.log('--- CreateUnit of a type the tables lack answers null (#425) ---');
  // Hive "Game & Editor — Facts Megathread" fact 67, measured on Reforged 3.0.x. The bridge
  // answers -1 for a type it has no row for (RtsController.createScriptUnit).
  let next = 10;
  const hooks = { createUnit: (p, typeId) => (typeId === 'hfoo' ? next++ : -1) };
  const { call } = boot(`
function Known takes nothing returns boolean
    return CreateUnit(Player(0), 'hfoo', 0., 0., 0.) != null
endfunction
function Unknown takes nothing returns boolean
    return CreateUnit(Player(0), 'fapo', 0., 0., 0.) == null
endfunction
function UnknownAtLoc takes nothing returns boolean
    return CreateUnitAtLoc(Player(0), 'fapo', Location(0., 0.), 0.) == null
endfunction
`, { hooks });
  check('a known type gives a unit', call('Known'), true);
  check('an unknown type gives null', call('Unknown'), true);
  check('…through CreateUnitAtLoc too', call('UnknownAtLoc'), true);
}

{
  console.log('--- the area enumerations skip hidden and Locust units; by owner keeps them (#421) ---');
  // Hive "Game & Editor — Facts Megathread" fact 28, measured on Reforged 3.0.x.
  const world = [
    { id: 1, typeId: 'hfoo', owner: 0, x: 0, y: 0, facing: 0 },
    { id: 2, typeId: 'hfoo', owner: 0, x: 10, y: 0, facing: 0, hidden: true },
    { id: 3, typeId: 'hfoo', owner: 0, x: 20, y: 0, facing: 0, locust: true },
  ];
  const hooks = { enumUnits: () => world };
  const { call } = boot(`
function InRect takes nothing returns integer
    local group g = CreateGroup()
    local integer n = 0
    call GroupEnumUnitsInRect(g, Rect(-10000., -10000., 10000., 10000.), null)
    loop
        exitwhen FirstOfGroup(g) == null
        call GroupRemoveUnit(g, FirstOfGroup(g))
        set n = n + 1
    endloop
    return n
endfunction
function InRange takes nothing returns integer
    local group g = CreateGroup()
    local integer n = 0
    call GroupEnumUnitsInRange(g, 0., 0., 500., null)
    loop
        exitwhen FirstOfGroup(g) == null
        call GroupRemoveUnit(g, FirstOfGroup(g))
        set n = n + 1
    endloop
    return n
endfunction
function OfPlayer takes nothing returns integer
    local group g = CreateGroup()
    local integer n = 0
    call GroupEnumUnitsOfPlayer(g, Player(0), null)
    loop
        exitwhen FirstOfGroup(g) == null
        call GroupRemoveUnit(g, FirstOfGroup(g))
        set n = n + 1
    endloop
    return n
endfunction
`, { hooks });
  check('a rect over the whole map finds only the visible unit', call('InRect'), 1);
  check('…and so does a range', call('InRange'), 1);
  check('by owner finds all three', call('OfPlayer'), 3);
}

{
  console.log('--- GroupEnumUnitsOfType matches what UnitId2String answers, custom_<id> included ---');
  // A map's own type is `custom_<id>` (the format string `custom_%s` is in 1.30.4's client).
  // Founders of the North finds its heroes, towers and guild buildings this way; matched
  // against display names, it found nobody (or, with the base's name, every copy of the base).
  const world = [
    { id: 1, typeId: 'H008', owner: 0, x: 0, y: 0, facing: 0 },
    { id: 2, typeId: 'H008', owner: 1, x: 0, y: 0, facing: 0 },
    { id: 3, typeId: 'H02D', owner: 0, x: 0, y: 0, facing: 0 },
    { id: 4, typeId: 'hfoo', owner: 0, x: 0, y: 0, facing: 0 },
  ];
  const internal = { H008: 'custom_H008', H02D: 'custom_H02D', hfoo: 'footman' };
  const display = { H008: 'Founder', H02D: 'Founder', hfoo: 'Footman' };
  const hooks = {
    enumUnits: () => world,
    unitTypeName: (id) => internal[id],
    unitTypeByName: (n) => Object.keys(internal).find((k) => internal[k] === n) ?? '',
    objectName: (id) => display[id],
  };
  const { call } = boot(`
function Count takes string name returns integer
    local group g = CreateGroup()
    local integer n = 0
    call GroupEnumUnitsOfType(g, name, null)
    loop
        exitwhen FirstOfGroup(g) == null
        call GroupRemoveUnit(g, FirstOfGroup(g))
        set n = n + 1
    endloop
    return n
endfunction
function ById takes integer id returns integer
    return Count(UnitId2String(id))
endfunction
`, { hooks });
  const str = (s) => [{ k: 'string', s }];
  check("UnitId2String('H008') finds both Founders, not the mounted one", call('ById', [{ k: 'int', n: 0x48303038 }]), 2);
  check('the internal name of a stock type', call('Count', str('footman')), 1);
  check('…and its display name, as before', call('Count', str('Footman')), 1);
}

{
  console.log('--- GetHeroProperName answers the DRAWN name, not the type\'s ---');
  // Founders of the North founds a guild by creating a dummy hero ("Bandit Guild Name") whose
  // Proper Names are the pool, and reading the name it drew; the type's name made every guild
  // "Bandit Guild Name".
  const proper = { 7: 'Black Hand Guild' };
  const typeNames = { H034: 'Bandit Guild Name', hfoo: 'Footman' };
  let next = 7;
  const hooks = {
    createUnit: () => next++,
    heroProperName: (id) => proper[id],
    objectName: (id) => typeNames[id],
  };
  const { call } = boot(`
globals
    unit made = null
endglobals
function Make takes integer id returns nothing
    set made = CreateUnit(Player(0), id, 0., 0., 0.)
endfunction
function Proper takes nothing returns string
    return GetHeroProperName(made)
endfunction
function Plain takes nothing returns string
    return GetUnitName(made)
endfunction
`, { hooks });
  call('Make', [{ k: 'int', n: 0x48303334 }]);
  check('the hero answers the name it drew', call('Proper'), 'Black Hand Guild');
  check('…and GetUnitName still the type\'s', call('Plain'), 'Bandit Guild Name');
  call('Make', [{ k: 'int', n: 0x68666f6f }]);
  check('a unit with no proper name answers its ordinary one', call('Proper'), 'Footman');
}

{
  console.log('--- a point order at a removed or null location is no order ---');
  // Founders of the North re-orders its townsfolk through a location variable that is only set
  // for the ones inside a town; read as (0, 0) the rest walked to the middle of the map.
  const orders = [];
  const hooks = { createUnit: () => 7, issueUnitOrder: (...a) => (orders.push(a), true) };
  const { call } = boot(`
globals
    unit u = null
    group g = null
endglobals
function Setup takes nothing returns nothing
    set u = CreateUnit(Player(0), 'hpea', 0., 0., 0.)
    set g = CreateGroup()
    call GroupAddUnit(g, u)
endfunction
function Live takes nothing returns boolean
    return IssuePointOrderByIdLoc(u, 851986, Location(300., 400.))
endfunction
function Freed takes nothing returns boolean
    local location l = Location(300., 400.)
    call RemoveLocation(l)
    return IssuePointOrderByIdLoc(u, 851986, l) or IssuePointOrderLoc(u, "move", l) or GroupPointOrderLoc(g, "move", l) or GroupPointOrderByIdLoc(g, 851986, l)
endfunction
function Null takes nothing returns boolean
    return IssuePointOrderByIdLoc(u, 851986, null) or IssuePointOrderLoc(u, "move", null)
endfunction
`, { hooks });
  call('Setup');
  check('at a live location it is given', call('Live'), true);
  const given = orders.length;
  check('…once', given, 1);
  check('at a removed one it answers false', call('Freed'), false);
  check('at null too', call('Null'), false);
  check('…and nobody was sent to (0, 0)', orders.length, given);
}

{
  console.log('--- IsTerrainPathable answers FLOATABILITY and AMPHIBIOUS off the ground ---');
  // TRUE means NOT pathable. Founders of the North removes each animal it spawns unless
  // FLOATABILITY is TRUE there (dry land); a blanket `false` read as water everywhere.
  const asked = [];
  const hooks = { isTerrainPathable: (x, y, t) => (asked.push(t), x > 0) };
  const { call } = boot(`
function Float takes real x returns boolean
    return IsTerrainPathable(x, 0., ConvertPathingType(6))
endfunction
function Amph takes real x returns boolean
    return IsTerrainPathable(x, 0., ConvertPathingType(7))
endfunction
`, { hooks });
  const r = (n) => [{ k: 'real', n }];
  check('floatability on land (no water) is TRUE', call('Float', r(100)), true);
  check('…and on water FALSE', call('Float', r(-100)), false);
  check('amphibious reaches the ground too', `${call('Amph', r(100))} ${asked.join(',')}`, 'true 6,6,7');
}

{
  console.log('--- a region is 32×32 cells, copied when the rect is added (#424) ---');
  // Hive "Game & Editor — Facts Megathread" fact 21, measured on Reforged 3.0.x.
  const { call } = boot(`
globals
    region rg = null
    rect r = null
endglobals
function Make takes nothing returns nothing
    set rg = CreateRegion()
    set r = Rect(0., 0., 256., 256.)
    call RegionAddRect(rg, r)
endfunction
function In takes real x, real y returns boolean
    return IsPointInRegion(rg, x, y)
endfunction
function MoveIt takes nothing returns nothing
    call MoveRectTo(r, 2000., 2000.)
endfunction
function ClearIt takes nothing returns nothing
    call RegionClearRect(rg, Rect(0., 0., 100., 100.))
endfunction
function ReAdd takes nothing returns nothing
    call RegionAddCell(rg, 40., 40.)
endfunction
`);
  const In = (x, y) => call('In', [{ k: 'real', n: x }, { k: 'real', n: y }]);
  call('Make');
  check('(0,0)-(256,256) covers 256..288 too: a max side on a cell border takes the next cell', In(280, 280), true);
  check('…and no further', In(288, 100), false);
  check('the min side does not take the cell before it: (−1, 10) out, (0, 0) in', `${In(-1, 10)} ${In(0, 0)}`, 'false true');
  call('MoveIt');
  check('moving the rect afterwards leaves the region where it was', `${In(100, 100)} ${In(2000, 2000)}`, 'true false');
  call('ClearIt');
  check('RegionClearRect takes back WHOLE cells: (0,0)-(100,100) clears 0..128', `${In(50, 50)} ${In(120, 120)} ${In(140, 140)}`, 'false false true');
  call('ReAdd');
  check('RegionAddCell puts back the one 32×32 cell its point is in', `${In(33, 33)} ${In(63, 63)} ${In(70, 40)}`, 'true true false');
}

{
  console.log('--- a removed unit keeps its type id until the frame is over (#418) ---');
  // Hive "Game & Editor — Facts Megathread" fact 20, measured on Reforged 3.0.x.
  let next = 1;
  const removed = [];
  const hooks = { createUnit: () => next++, removeUnit: (id) => removed.push(id) };
  const { interp, call } = boot(`
globals
    unit u = null
    integer later = -1
endglobals
function Later takes nothing returns nothing
    set later = GetUnitTypeId(u)
endfunction
function Remove takes nothing returns integer
    set u = CreateUnit(Player(0), 'hfoo', 0., 0., 0.)
    call RemoveUnit(u)
    call TimerStart(CreateTimer(), 0., false, function Later)
    return GetUnitTypeId(u)
endfunction
function TypeNow takes nothing returns integer
    return GetUnitTypeId(u)
endfunction
`, { hooks });
  const HFOO = Buffer.from('hfoo').readInt32BE(0);
  check('right after RemoveUnit the handle still answers its type', call('Remove'), HFOO);
  check('…and the sim unit was removed', removed.join(), '1');
  interp.advanceTime(1 / 60);
  check('a 0 s timer later it answers 0', interp.rt.globals.get('later').n, 0);
  check('…and so does every read after that', call('TypeNow'), 0);
}

{
  console.log('--- SetUnitOwner stops the unit before the owner changes (#422) ---');
  // Hive "Game & Editor — Facts Megathread" fact 44, measured on Reforged 3.0.x.
  const seen = [];
  const hooks = {
    createUnit: () => 5,
    issueUnitOrder: (id, orderId, order) => (seen.push(`${order}@${id}`), true),
    setUnitOwner: (id, p) => seen.push(`owner${p}@${id}`),
  };
  const { call } = boot(`
globals
    unit u = null
endglobals
function Convert takes nothing returns nothing
    set u = CreateUnit(Player(0), 'hfoo', 0., 0., 0.)
    call SetUnitOwner(u, Player(1), true)
endfunction
function Same takes nothing returns nothing
    call SetUnitOwner(u, Player(1), true)
endfunction
`, { hooks });
  call('Convert');
  check('a stop, then the new owner', seen.join(' '), 'stop@5 owner1@5');
  seen.length = 0;
  call('Same');
  check('re-applying the same owner stops nothing', seen.join(' '), 'owner1@5');
}

{
  console.log('--- an event that was queued before a unit was given away keeps the new owner ---');
  // W3Champions' Risk Europe: SetUnitOwner, then IssuePointOrder("setrally") on the next line. The
  // event names the owner the unit HAD; the handle must go on naming the one it has.
  let owner = 0;
  const hooks = {
    createUnit: () => 5,
    getUnitOwner: () => owner,
    setUnitOwner: (_id, p) => { owner = p; },
    issueUnitOrder: () => true,
  };
  const { interp, call } = boot(`
globals
    unit u = null
endglobals
function Convert takes nothing returns nothing
    set u = CreateUnit(Player(0), 'hfoo', 0., 0., 0.)
    call SetUnitOwner(u, Player(1), true)
endfunction
function Owner takes nothing returns integer
    return GetPlayerId(GetOwningPlayer(u))
endfunction
`, { hooks });
  call('Convert');
  interp.rt.unitForSim({ id: 5, typeId: 'hfoo', owner: 0, x: 0, y: 0, facing: 0 });
  check('GetOwningPlayer still answers the new owner', call('Owner'), 1);
}

{
  console.log('--- a script\'s order raises its order event inside the call (#417) ---');
  // Hive "Game & Editor — Facts Megathread" fact 43, measured on Reforged 3.0.x. A stand-in sim:
  // an order that takes queues its event, as SimWorld.noteOrder does, and a stop cancels it.
  const queue = [];
  const log = [];
  let paused = false;
  const info = { id: 5, typeId: 'hfoo', owner: 0, x: 0, y: 0, facing: 0 };
  const hooks = {
    createUnit: () => 5,
    isUnitPaused: () => paused,
    pauseUnit: (_id, on) => { paused = on; },
    issueUnitOrder: (id, orderId, order, kind, x, y) => {
      log.push(order);
      queue.push({ unit: info, orderId, kind, x, y, target: null, item: null });
      return true;
    },
    drainOrderEvents: () => queue.splice(0),
  };
  const { interp, call } = boot(`
globals
    unit u = null
    boolean ordering = false
    boolean sawFlag = false
    integer heard = 0
    integer mode = 0
    boolean stopAnswer = false
endglobals
function OnOrder takes nothing returns nothing
    set heard = heard + 1
    set sawFlag = ordering
    if GetIssuedOrderId() == OrderId("move") then
        if mode == 1 then
            set stopAnswer = IssueImmediateOrder(u, "stop")
        elseif mode == 2 then
            call PauseUnit(u, true)
            call IssueImmediateOrder(u, "stop")
            call PauseUnit(u, false)
        elseif mode == 3 then
            call IssuePointOrder(u, "move", 0., 0.)
        endif
    endif
endfunction
function Setup takes nothing returns nothing
    local trigger t = CreateTrigger()
    set u = CreateUnit(Player(0), 'hfoo', 0., 0., 0.)
    call TriggerRegisterUnitEvent(t, u, ConvertUnitEvent(76))
    call TriggerRegisterUnitEvent(t, u, ConvertUnitEvent(75))
    call TriggerAddAction(t, function OnOrder)
endfunction
function Flagged takes nothing returns boolean
    set ordering = true
    call IssuePointOrder(u, "move", 10., 20.)
    set ordering = false
    return sawFlag
endfunction
function Mode takes integer m returns nothing
    set mode = m
    call IssuePointOrder(u, "move", 10., 20.)
    set mode = 0
endfunction
`, { hooks });
  call('Setup');
  check('the handler ran inside IssuePointOrder and saw the flag still set', call('Flagged'), true);
  check('…once', interp.rt.globals.get('heard').n, 1);
  check('…and nothing is left for the frame\'s pump', queue.length, 0);
  log.length = 0;
  interp.callFunction('Mode', [{ k: 'int', n: 1 }]);
  check('a plain stop from inside the order\'s own event does not reach the unit', log.join(' '), 'move');
  check('…and answers true', interp.rt.globals.get('stopAnswer').b, true);
  log.length = 0;
  interp.callFunction('Mode', [{ k: 'int', n: 2 }]);
  check('pause + stop + unpause does stop it', log.join(' '), 'move stop');
  check('…and the stop raised its own event', interp.rt.globals.get('heard').n, 4);
  log.length = 0;
  interp.callFunction('Mode', [{ k: 'int', n: 3 }]);
  check('a handler that re-orders every move stops recursing at the nesting cap', log.length, 17);
  check('…leaving the rest for the frame\'s pump', queue.length, 1);
  queue.length = 0;
  log.length = 0;
  interp.aiScript = true;
  interp.callFunction('Mode', [{ k: 'int', n: 0 }]);
  check('an AI script\'s VM leaves the event for the map\'s pump', queue.length, 1);
  interp.aiScript = false;
}

// --- #438: a real is a single float -----------------------------------------------------------
{
  console.log('--- reals are single floats, rounded to the nearest (#438) ---');
  // A JASS real is 32 bits, so every real and every real result is the NEAREST single
  // (values.ts jReal). Reforged's Lua rounds toward zero instead (jass-lua-test), but that was
  // measured in Lua only and JASS keeps the IEEE rounding until it is measured too.
  const { call } = boot(`
function Sum takes nothing returns real
    return 0.1 + 0.2
endfunction
function Product takes nothing returns real
    return 10 * 0.7
endfunction
function Floored takes nothing returns integer
    return R2I(10 * 0.7)
endfunction
function Percent takes nothing returns integer
    return PercentToIntish(100.0, 127)
endfunction
function PercentToIntish takes real percentage, integer max returns integer
    return R2I(percentage * I2R(max) * 0.01)
endfunction
function Steps takes nothing returns integer
    local real t = 0
    local integer n = 0
    loop
        exitwhen t >= 1
        set t = t + 0.1
        set n = n + 1
    endloop
    return n
endfunction
function Clock takes real dt, integer times returns real
    local real s = 0
    local integer i = 0
    loop
        exitwhen i >= times
        set s = s + dt
        set i = i + 1
    endloop
    return s
endfunction
function Drift takes nothing returns real
    return Clock(0.03, 12000)
endfunction
function Exact takes nothing returns real
    return Clock(1.0 / 32, 360 * 32)
endfunction
function PastTwentyFour takes nothing returns real
    local real r = 16777216
    return r + 1
endfunction
function Literal takes nothing returns real
    return 0.1
endfunction
function StillEqual takes nothing returns boolean
    return 0.1 + 0.2 == 0.3
endfunction
`);
  check('0.1 + 0.2 is the single nearest 0.3', call('Sum').toPrecision(9), '0.300000012');
  check('10 * 0.7 rounds back to 7', call('Product'), 7);
  check('…so R2I(10 * 0.7) is 7', call('Floored'), 7);
  check('blizzard.j\'s PercentToInt(100, 127) shape is 127', call('Percent'), 127);
  check('a t < 1 loop stepping by 0.1 runs ten times', call('Steps'), 10);
  check('0.03 added 12 000 times drifts off 360 in a single', call('Drift'), Math.fround(359.98699951171875));
  check('1/32 added for six minutes stays exact', call('Exact'), 360);
  check('a real past 2^24 stops counting in ones', call('PastTwentyFour'), 16777216);
  check('a literal is the nearest single', call('Literal'), Math.fround(0.1));
  check('== stays tolerant of the result', call('StillEqual'), true);
}

console.log(failures ? `\n${failures} failure(s).` : '\nAll JASS semantics checks passed.');
process.exit(failures ? 1 : 0);
