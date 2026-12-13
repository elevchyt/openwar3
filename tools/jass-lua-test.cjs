// Lua map scripts (src/compat/lua/, docs/map-compatibility.md step 6).
//
//   npx tsc -p tools/tsconfig.jass.json && node tools/jass-lua-test.cjs
//
// A Lua map is the SAME API in a different language, so what has to be proved is the bridge:
// that the script reaches the engine's natives, the install's own blizzard.j, and common.j's
// constants; that a handle is still a handle when it comes back; that Lua's integers and
// floats survive as JASS's; that a wait suspends the way a JASS one does; and that a Lua
// function handed to TriggerAddAction is a trigger action like any other.
//
// Reads only the developer's own local install (gitignored; zero shipped assets).

const { readFileSync, existsSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const REPO = resolve(__dirname, '..');
const BUILD = join(REPO, '.jass-build', 'src');
if (!existsSync(join(BUILD, 'compat', 'lua', 'host.js'))) {
  console.error('Build first:  npx tsc -p tools/tsconfig.jass.json');
  process.exit(2);
}
writeFileSync(join(REPO, '.jass-build', 'package.json'), '{"type":"commonjs"}');
const { buildInterpreter } = require(join(BUILD, 'jass', 'headless.js'));
const { createLuaMapScript, LUA_INSTRUCTION_BUDGET } = require(join(BUILD, 'compat', 'lua', 'host.js'));
const { COMPAT_PRELUDE } = require(join(BUILD, 'compat', 'prelude.js'));

const SCRIPTS = join(REPO, 'Warcraft III', 'ExtractedData', 'merged', 'Scripts');
if (!existsSync(join(SCRIPTS, 'common.j'))) {
  console.error('Run `pnpm data:extract` first — this test reads the install\'s own common.j.');
  process.exit(2);
}
const decode = (b) => new TextDecoder('windows-1252').decode(b);
const common = decode(readFileSync(join(SCRIPTS, 'common.j')));
const blizzard = decode(readFileSync(join(SCRIPTS, 'Blizzard.j')));

let failures = 0;
const check = (name, got, want) => {
  const ok = String(got) === String(want);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}: ${got}${ok ? '' : ` (want ${want})`}`);
};

const notes = [];
const realInfo = console.info, realWarn = console.warn;
console.info = (...a) => notes.push(a.join(' '));
console.warn = console.info;
const interp = buildInterpreter([common, COMPAT_PRELUDE, blizzard], {});
// The runaway-loop checks below run on the OLD 50-million net, so they take seconds rather than
// the minutes the real one (a billion) would; the real one is checked on a state of its own.
const lua = createLuaMapScript(interp, { instructionBudget: 50_000_000 });

const CHUNK = [
  'arr = __jarray(0)',
  'arr[3] = 7',
  '',
  'function config()',
  '  SetMapName("A Lua map")',
  '  SetPlayers(2)',
  '  SetTeams(2)',
  '  DefineStartLocation(0, 100.0, 200.0)',
  '  DefineStartLocation(1, -100.0, -200.0)',
  '  SetPlayerStartLocation(Player(0), 0)',
  '  SetPlayerStartLocation(Player(1), 1)',
  'end',
  '',
  'function arrays() return arr[3] * 100 + arr[4] end',
  '',
  'function handles()',
  '  local p0, p0b, p1 = Player(0), Player(0), Player(1)',
  '  local seen = {}',
  '  seen[p0] = "zero"',
  '  return (p0 == p0b) and (p0 ~= p1) and (seen[p0b] == "zero") and (type(p0) == "userdata")',
  'end',
  '',
  'function bjcall() return StringLength("abcd") + StringLength("xy") end',
  'function nums() return I2S(7 // 2) .. "/" .. R2S(7 / 2) end',
  'function readsGlobal() return bj_MAX_PLAYERS end',
  'function writesGlobal() bj_isSinglePlayer = true return bj_isSinglePlayer end',
  // Reforged's own sandbox (fact 2): io, debug, package, require, dofile, loadfile and
  // collectgarbage are gone; load and four functions of os stay.
  'function sandbox() return (io == nil) and (debug == nil) and (package == nil) and (require == nil) and (dofile == nil) and (loadfile == nil) and (collectgarbage == nil) end',
  'function osKept() return (os.exit == nil) and (os.getenv == nil) and (os.remove == nil) and (os.execute == nil) and type(os.clock) == "function" and type(os.date) == "function" and type(os.difftime) == "function" and type(os.time) == "function" end',
  'function loadText() return load("return 1 + 2")() end',
  'function loadBinary() local f, err = load(string.dump(function() return 1 end)) return (f == nil) and (err:find("binary") ~= nil) end',
  'function loadBinaryAsked() local f = load(string.dump(function() return 1 end), "x", "b") return f == nil end',
  'secret = 5',
  'function loadEnv() return (load("return secret")() == 5) and (load("return io")() == nil) and (load("return y", "c", "t", { y = 7 })() == 7) end',
  'function osClock() return os.clock() end',
  'function osTime() return os.time() end',
  'function osDates() return os.date("!%Y-%m-%d %H:%M:%S", 0) .. "|" .. os.date("%c", 0) .. "|" .. os.date("%j %a %B %p %y", 1580169600) end',
  'function osTimeOf() local t = { year = 2020, month = 1, day = 28, hour = 0 } return os.time(t) .. "|" .. os.date("*t", 1580169600).wday .. "|" .. os.time({ year = 2020, month = 1, day = 32 }) end',
  'function osDiff() return os.difftime(10, 4) end',
  'function osBad() return (pcall(os.date, "%Q")) end',
  // math.random IS the game's stream (fact 7): the same rolls as GetRandomInt after one seed.
  'function rolls(r1, r2, r3) return r1 .. "," .. r2 .. "," .. string.format("%.4f", r3) end',
  'function rollLua() SetRandomSeed(42) return rolls(math.random(1, 100), math.random(7), math.random()) end',
  'function rollJass() SetRandomSeed(42) return rolls(GetRandomInt(1, 100), GetRandomInt(1, 7), GetRandomReal(0, 1)) end',
  'function reseedLua() math.randomseed(42) return GetRandomInt(1, 1000000) end',
  'function emptyInterval() return (pcall(math.random, 5, 1)) end',
  'function rollIsInteger() return math.type(math.random(3, 3)) end',
  // No NaN or inf reaches the engine (fact 4).
  // RMaxBJ/RMinBJ are blizzard.j: the value makes the round trip through the engine.
  'function nanToEngine() return tostring(RMaxBJ(0/0, -5.0)) .. "|" .. tostring(RMaxBJ(1/0, 0.0) == 2^127) .. "|" .. tostring(RMinBJ(-1/0, 0.0) == -2^127) .. "|" .. R2S(math.sqrt(-1)) .. "|" .. R2S(math.sqrt(16)) end',
  // A NaN the patched division cannot catch (inf − inf) still reaches the engine as 1.0.
  'function nanReturned() return math.huge - math.huge end',
  // Inside the script, a division by zero gives Reforged's answers (fengari patch, llimits.js).
  'function divInScript() local z = 0 return tostring(0/z) .. "|" .. tostring(1/z == 2^127) .. "|" .. tostring(-1/z == -2^127) .. "|" .. tostring(100/z) .. "|" .. tostring(math.huge/1 == math.huge) .. "|" .. tostring(7/2) .. "|" .. tostring(0/-z) end',
  // Floats are SINGLE and + and * round toward zero (facts 1 and 3, issue #438; fengari patch,
  // llimits.js luai_numtrunc). Each value is the probe's own, printed at its nine digits.
  'function f9(x) return string.format("%.9g", x) end',
  'function singles() return f9(0.1 + 0.2) .. "|" .. f9(10 * 0.7) .. "|" .. math.floor(10 * 0.7) end',
  'function tenthSteps() local t, n, ten = 0, 0, 0 while t < 1 do t = t + 0.1 n = n + 1 if n == 10 then ten = t end end return n .. "|" .. f9(ten) end',
  'function hourClocks() local s, q = 0, 0 for i = 1, 120000 do s = s + 0.03 end for i = 1, 3600 * 32 do q = q + 1 / 32 end return math.floor(s) .. "|" .. tostring(q) end',
  'function floatText() return tostring(0.1) .. "|" .. tostring(0.1 + 0.2) .. "|" .. tostring(1 / 3) .. "|" .. tostring(2.5) end',
  'function intsStayInts() return math.type(7 // 2) .. "|" .. tostring(2147483647 + 1) end',
  'function realToEngine() return R2S(0.1 + 0.2) .. "|" .. tostring(RAbsBJ(10 * 0.7) < 7) end',
  'function eventIdOutside() local e = GetTriggerEventId() return (e ~= nil) and (type(e) == "userdata") and (GetHandleId(e) == 0) end',
  '',
  'slept = 0',
  'function sleeper()',
  '  slept = slept + 1',
  '  TriggerSleepAction(2.0)',
  '  slept = slept + 10',
  '  PolledWait(1.0)',
  '  slept = slept + 100',
  'end',
  'function sleptSoFar() return slept end',
  '',
  'fired = 0',
  'function onEvent() fired = fired + 1 end',
  'function makeTrigger()',
  '  local t = CreateTrigger()',
  '  TriggerAddAction(t, onEvent)',
  '  return t',
  'end',
  'function fireIt(t) TriggerExecute(t) end',
  'function firedCount() return fired end',
  'function sameFunctionTwice() return onEvent == onEvent end',
  '',
  // A wait in a TIMER CALLBACK or a CONDITION never ends (fact 58): nothing after it runs.
  'timerSteps = 0',
  'function onTimer() timerSteps = timerSteps + 1 TriggerSleepAction(0.5) timerSteps = timerSteps + 10 end',
  'function startTimer() TimerStart(CreateTimer(), 0.25, false, onTimer) end',
  'function timerStepsSoFar() return timerSteps end',
  'condSteps = 0',
  'function waitingCondition() condSteps = condSteps + 1 TriggerSleepAction(0.5) condSteps = condSteps + 10 return true end',
  'function condTrigger() local t = CreateTrigger() TriggerAddCondition(t, Condition(waitingCondition)) return t end',
  'function evalIt(t) return TriggerEvaluate(t) end',
  'function condStepsSoFar() return condSteps end',
  '',
  // A map is untrusted: a loop that never waits must be STOPPED, not hang the tab — even one
  // that tries to swallow the stop with pcall.
  'after = 0',
  'function spin() while true do end end',
  'function spinCaught() while true do pcall(spin) end end',
  'function afterSpin() after = after + 1 return after end',
  // A JASS ARRAY global is a table to Lua — read, written, and seen by JASS (W3Champions'
  // Legion TD walks bj_FORCE_PLAYER[i] from its first line).
  'function jassArrayRoundTrip() bj_meleeDefeated[3] = true return tostring(bj_meleeDefeated[3]) .. "|" .. tostring(bj_meleeDefeated[4]) end',
  // Player() past the client's 28 slots is nil, not a handle — Legion TD loops Player(i)
  // until it gets one.
  'function playerPastTable() return Player(28) == nil and Player(27) ~= nil end',
].join('\n');

lua.load(CHUNK, 'test.lua');
console.info = realInfo;
console.warn = realWarn;

const call = (fn, args = []) => interp.callFunction(fn, args);

console.log('--- the bridge ---');
check('the map\'s own functions are published', lua.hasFunction('config'), true);
check('…and the library\'s are not', lua.hasFunction('pairs'), false);
check('__jarray reads its default at an unwritten index', call('arrays').n, 700);
check('a handle is one value, comparable and keyable', call('handles').b, true);
check('a blizzard.j BJ runs from Lua', call('bjcall').n, 6);
// `7 // 2` is Lua's floor division and stays an INTEGER; `7 / 2` is a float, and R2S
// prints WC3's three decimals. Both sides of the bridge keep the distinction.
check('Lua integers and floats arrive as JASS\'s', call('nums').s, '3/3.500');
check('a common.j constant reads through', call('readsGlobal').n, 12); // bj_MAX_PLAYERS
check('a JASS global written from Lua…', call('writesGlobal').b, true);
check('…is the same variable JASS sees', interp.rt.globals.get('bj_isSinglePlayer').b, true);
check('the sandbox has no doors out', call('sandbox').b, true);
check('…and keeps os.clock/date/difftime/time and nothing else of os', call('osKept').b, true);
check('load compiles a text chunk', call('loadText').n, 3);
check('…refuses a binary one', call('loadBinary').b, true);
check('…even when the map asks for binary mode', call('loadBinaryAsked').b, true);
check('…and its environment is the sandboxed globals, or the one it is handed', call('loadEnv').b, true);
check('os.date reads UTC in the C locale', call('osDates').s, '1970-01-01 00:00:00|Thu Jan  1 00:00:00 1970|028 Tue January AM 20');
check('os.time of a date table, normalised', call('osTimeOf').s, '1580169600|3|1580558400');
check('os.difftime subtracts', call('osDiff').n, 6);
check('a JASS array global reads and writes from Lua', call('jassArrayRoundTrip').s, 'true|false');
check('…and JASS sees the write', interp.rt.globalArrays.get('bj_meleeDefeated').get(3).b, true);
check('Player(28) is nil', call('playerPastTable').b, true);
check('an invalid conversion is Lua\'s error', call('osBad').b, false);
check('math.random rolls what GetRandomInt rolls after SetRandomSeed', call('rollLua').s, call('rollJass').s);
{
  const fromLua = call('reseedLua').n;
  call('SetRandomSeed', [{ k: 'int', n: 42 }]);
  check('math.randomseed re-seeds the game\'s stream', fromLua, call('GetRandomInt', [{ k: 'int', n: 1 }, { k: 'int', n: 1000000 }]).n);
}
check('an empty interval is still Lua\'s error', call('emptyInterval').b, false);
check('math.random(m, n) is an integer', call('rollIsInteger').s, 'integer');
check('NaN arrives as 1.0, inf as ±2^127, sqrt(-1) as 0', call('nanToEngine').s, '1.0|true|true|0.000|4.000');
check('…and a Lua function that RETURNS a NaN hands back 1.0', call('nanReturned').n, 1);
check('inside the script 0/0 is 1.0, ±1/0 is ±2^127, 100/0 is 0, math.huge stays inf, 7/2 is 3.5', call('divInScript').s, '1.0|true|true|0.0|true|3.5|1.0');
check('0.1 + 0.2 is 0.299999982, 10 * 0.7 is 6.99999952 and floors to 6', call('singles').s, '0.299999982|6.99999952|6');
check('a t < 1 loop stepping by 0.1 runs eleven times (0.1 ten times is 0.999999821)', call('tenthSteps').s, '11|0.999999821');
check('0.03 added 120 000 times is 3585; 1/32 for an hour is exactly 3600', call('hourClocks').s, '3585|3600.0');
check('a float prints as a single does (%.7g)', call('floatText').s, '0.1|0.3|0.3333333|2.5');
check('…while integers stay 32-bit integers', call('intsStayInts').s, 'integer|-2147483648');
check('a Lua float reaches the engine as the same single', call('realToEngine').s, '0.300|true');
// Fact 14: outside an event the id is a HANDLE with id 0 in Reforged's Lua, not nil.
check('GetTriggerEventId outside an event is a handle with id 0', call('eventIdOutside').b, true);

console.log('\n--- config() ---');
interp.run('config', []);
check('the map name reached the setup', interp.rt.setup.mapName, 'A Lua map');
check('the player count did too', interp.rt.setup.numPlayers, 2);
check('and start location 0', JSON.stringify(interp.rt.setup.startLocations.get(0)), JSON.stringify({ x: 100, y: 200 }));

console.log('\n--- waits are coroutine yields ---');
interp.run('sleeper', []);
check('the thread ran up to its first wait', call('sleptSoFar').n, 1);
interp.advanceTime(1.0);
check('still asleep after 1 s', call('sleptSoFar').n, 1);
interp.advanceTime(1.5);
check('awake after 2 s, and asleep again', call('sleptSoFar').n, 11);
interp.advanceTime(1.5);
check('finished after the second wait', call('sleptSoFar').n, 111);

console.log('\n--- os runs on the game clock (fact 2) ---');
check('os.clock is the game time', call('osClock').n, interp.rt.gameTime);
check('os.time starts on 28 Jan 2020 with no match seed, and runs on game time', call('osTime').n, 1580169600 + Math.floor(interp.rt.gameTime));
{
  const { matchEpoch } = require(join(BUILD, 'compat', 'lua', 'osLib.js'));
  check('a match seed moves the start within a year', matchEpoch(86400), 1580169600 + 86400);
  check('…and the same seed is the same start on every machine', matchEpoch(-5) === matchEpoch(-5) && matchEpoch(-5) < 1580169600 + 365 * 86400, true);
}

console.log('\n--- a Lua function is a `code` value ---');
check('the same function is the same value', call('sameFunctionTwice').b, true);
const trig = call('makeTrigger');
call('fireIt', [trig]);
check('a Lua trigger action fired', call('firedCount').n, 1);
call('fireIt', [trig]);
check('…and fires again', call('firedCount').n, 2);

console.log('\n--- a wait in a timer callback or a condition never ends (fact 58) ---');
{
  const quiet = console.info;
  console.info = console.warn = () => {};
  call('startTimer');
  interp.advanceTime(0.3);
  const fired = call('timerStepsSoFar').n;
  interp.advanceTime(2.0);
  const later = call('timerStepsSoFar').n;
  const ct = call('condTrigger');
  const passed = call('evalIt', [ct]);
  interp.advanceTime(2.0);
  const condLater = call('condStepsSoFar').n;
  console.info = quiet;
  console.warn = realWarn;
  check('the timer callback ran up to its wait', fired, 1);
  check('…and nothing after it, however long we wait', later, 1);
  check('a condition that waits does not pass', passed.k === 'bool' && passed.b, false);
  check('…and nothing after its wait runs either', condLater, 1);
}

console.log('\n--- a script that never waits is stopped ---');
{
  const quiet = console.info;
  console.info = console.warn = () => {};
  const t0 = Date.now();
  call('spin');
  call('spinCaught');
  const secs = (Date.now() - t0) / 1000;
  console.info = quiet;
  console.warn = realWarn;
  check('both endless loops came back (in under a minute)', secs < 60, true);
  // …and the budget is per go: the next call into Lua runs normally.
  check('the next call runs on a fresh budget', call('afterSpin').n, 1);
}

console.log('\n--- a long call finishes (fact 10) ---');
{
  // Reforged has no op limit: a long call runs to the end with the game frozen. The net is kept
  // only for a script that never returns, so it is a billion — and a call well past the old
  // fifty million now finishes instead of being cut off part-way.
  check('the net is a billion instructions', LUA_INSTRUCTION_BUDGET, 1_000_000_000);
  const quiet = console.info;
  console.info = console.warn = () => {};
  const interp2 = buildInterpreter([common, COMPAT_PRELUDE, blizzard], {});
  const lua2 = createLuaMapScript(interp2);
  lua2.load('function long() local i = 0 while i < 30000000 do i = i + 1 end return i end', 'long.lua');
  const n = interp2.callFunction('long', []).n;
  console.info = quiet;
  console.warn = realWarn;
  check('a 30-million-turn loop (~120 M instructions) runs to the end', n, 30000000);
}

console.log('\n--- a config() that dies still starts everybody apart ---');
{
  // Last Refuge 1.5's shape: the W3Champions library wraps config() and asks `os.clock()` first.
  // Before the engine had `os` that stopped config(), no start location was ever defined, and
  // blizzard.j built both bases at 0,0. The wrapped call must work — and when some other line
  // stops one, the map file's own starts are used (LobbySlot.start).
  const quiet = console.info;
  const opens = (first) => {
    console.info = console.warn = () => {};
    const halls = [];
    const it = buildInterpreter([common, COMPAT_PRELUDE, blizzard], {
      gameType: 1,
      hooks: { createUnit: (p, id, x, y) => { if (id === 'htow' || id === 'ogre') halls.push(`${p}:${x},${y}`); return halls.length + 1; } },
    });
    createLuaMapScript(it).load([
      'local function map()',
      '  DefineStartLocation(0, -3904.0, -3968.0) DefineStartLocation(1, 3840.0, 3328.0)',
      '  SetPlayerStartLocation(Player(0), 0) SetPlayerStartLocation(Player(1), 1)',
      'end',
      `function config() ${first} map() end`,
      'function main() InitBlizzard() MeleeStartingUnits() end',
    ].join('\n'), 'war3map.lua');
    it.run('config', []);
    // The file's copies are a hair off the script's here, so the check can tell which was used.
    it.rt.applyLobby([
      { index: 0, raceIndex: 1, controller: 0, team: 0, startLocation: -1, start: { x: -3900, y: -3960 } },
      { index: 1, raceIndex: 2, controller: 1, team: 1, startLocation: -1, start: { x: 3800, y: 3300 } },
    ], 0);
    it.run('main', []);
    console.info = quiet;
    console.warn = realWarn;
    return halls.join(' ');
  };
  check('os.clock() in config: the script\'s starts', opens('t = os.clock()'), '0:-3904,-3968 1:3840,3328');
  check('a config() that stops: the map file\'s starts', opens('t = nothing.clock()'), '0:-3900,-3960 1:3800,3300');
}

{
  // `print` is a line on every player's screen: W3Champions counts its -draw vote out with it.
  const shown = [];
  const it = buildInterpreter([common, COMPAT_PRELUDE, blizzard], { hooks: { displayText: (p, msg) => void shown.push(`${p}:${msg}`) } });
  createLuaMapScript(it).load("function say() print('2 player(s)', 'remaining.') end", 'war3map.lua');
  const quiet = console.info;
  console.info = () => {};
  it.rt.beforeMain = true;
  it.callFunction('say', []);
  const early = shown.length;
  it.rt.beforeMain = false;
  it.rt.localPlayer = 0;
  it.callFunction('say', []);
  console.info = quiet;
  check('print before main() reaches nobody', early, 0);
  check('print reaches the player', shown.join('|'), '0:2 player(s)\tremaining.');
}

{
  // Bribe's Total Initialization — the start-up library of Lua maps, Risk Europe's too — finds
  // MarkGameStarted by rawget and puts a function of its own over it. In the game both natives
  // and blizzard.j are raw entries of _G, and blizzard.j's own timer calls whatever is there now.
  const it = buildInterpreter([common, COMPAT_PRELUDE, blizzard], {});
  createLuaMapScript(it).load([
    "native = type(rawget(_G, 'CreateTimer'))",
    "missing = type(rawget(_G, 'NoSuchThing'))",
    "other = type(rawget({ MarkGameStarted = nil }, 'MarkGameStarted'))",
    "started = 0",
    "local was = rawget(_G, 'MarkGameStarted')",
    "kind = type(was)",
    "if was then rawset(_G, 'MarkGameStarted', function() started = started + 1 was() end) end",
    "function report() return native .. ' ' .. kind .. ' ' .. missing .. ' ' .. other end",
    "function count() return started end",
  ].join('\n'), 'war3map.lua');
  check('rawget(_G, …) sees the natives and blizzard.j, and nothing else', it.callFunction('report', [])?.s, 'function function nil nil');
  it.callFunction('InitBlizzardGlobals', []);
  it.callFunction('MarkGameStarted', []);
  check('a map\'s wrapper is what the engine calls, once', it.callFunction('count', [])?.n, 1);
  check('…and reaches the original', it.rt.globals.get('bj_gameStarted')?.b ?? it.rt.globals.get('bj_gameStarted')?.n, true);
}

// What a Lua map writes in the middle of the screen, for the players at other machines (host side
// jass/seatScreens.ts, client side compat/frames.ts putFrameText). Its `GetLocalPlayer` blocks run
// as the host alone, so whatever came after such a question must never be passed on.
console.log('\na Lua map\'s message frames, on the other players\' screens');
{
  const { frameModel, putFrameText } = require(join(BUILD, 'compat', 'frames.js'));
  const FDF = 'Frame "TEXT" "Centre" { SetPoint TOP, "ConsoleUI", TOP, 0, -0.1, }\nFrame "TEXT" "Private" { }\n';
  const files = { 'a.toc': 'a.fdf\r\n', 'a.fdf': FDF };
  const boot = () => {
    const it = buildInterpreter([common, COMPAT_PRELUDE, blizzard], {});
    it.rt.hooks = { ...(it.rt.hooks ?? {}), readMapFile: (p) => (files[p] ? new TextEncoder().encode(files[p]) : null) };
    createLuaMapScript(it, { instructionBudget: 50_000_000 }).load(`
      function main() BlzLoadTOCFile("a.toc") end
      -- As real maps do: the frames are made on a timer, after main().
      function later()
        BlzCreateFrame("Centre", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), 0, 0)
        local f = BlzCreateFrame("Private", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), 0, 0)
        BlzFrameSetVisible(f, false)
        if GetLocalPlayer() == Player(0) then BlzFrameSetVisible(f, true) end
      end
      function centre() BlzFrameSetText(BlzGetFrameByName("Centre", 0), "starts in 8") end
      function forHost() BlzFrameSetText(BlzGetFrameByName("Private", 0), "for the host") end
      local function deeper() local me = GetLocalPlayer() end
      local function unrelated() deeper() end
      function helper() unrelated() BlzFrameSetText(BlzGetFrameByName("Centre", 0), "starts in 6") end
      local function tell(p, s) end
      function greets() tell(GetLocalPlayer(), "hi") for i = 1, 2 do if i == 2 then tell(1) end end BlzFrameSetText(BlzGetFrameByName("Centre", 0), "greeted") end
      function otherwise() if GetLocalPlayer() ~= Player(0) then tell(1) else BlzFrameSetText(BlzGetFrameByName("Centre", 0), "else") end end
      function sentHome() if GetLocalPlayer() ~= Player(0) then return end BlzFrameSetText(BlzGetFrameByName("Centre", 0), "still here") end
      local function isLocal(p) return GetLocalPlayer() == p end
      function wrapped() if isLocal(Player(0)) then BlzFrameSetText(BlzGetFrameByName("Centre", 0), "wrapped") end end
      function hide() BlzFrameSetVisible(BlzGetFrameByName("Centre", 0), false) end
      function asked()
        if GetLocalPlayer() == Player(0) then BlzFrameSetText(BlzGetFrameByName("Centre", 0), "you are the host") end
      end
    `, 'war3map.lua');
    it.callFunction('main', []);
    return it;
  };
  const host = boot(), client = boot();
  host.rt.screens.remote.add(1);
  for (const fn of ['later', 'centre', 'forHost']) host.callFunction(fn, []);
  const sent = host.rt.screens.takeTexts(1, false);
  check('the one meant for everybody, with what to make it from', JSON.stringify(sent), '[["Centre",0,"starts in 8","Centre"]]');
  const shown = () => [...frameModel(client.rt).frames.values()].filter((f) => !f.origin).map((f) => `${f.name}=${f.text}`).join();
  for (const t of sent) putFrameText(client.rt, (n, a) => client.callFunction(n, a), t);
  check('a client that never made the frame makes it', shown(), 'Centre=starts in 8');
  putFrameText(client.rt, (n, a) => client.callFunction(n, a), ['Centre', 0, 'starts in 7', 'Centre']);
  check('…once', shown(), 'Centre=starts in 7');
  host.callFunction('helper', []);
  check('an asker that has returned holds nothing back', JSON.stringify(host.rt.screens.takeTexts(1, false)), '[["Centre",0,"starts in 6","Centre"]]');
  host.callFunction('greets', []);
  check('nor one that asked only to name somebody', JSON.stringify(host.rt.screens.takeTexts(1, false)), '[["Centre",0,"greeted","Centre"]]');
  for (const fn of ['otherwise', 'sentHome', 'wrapped']) {
    host.callFunction(fn, []);
    check(`a decision does (${fn})`, JSON.stringify(host.rt.screens.takeTexts(1, false)), '[]');
  }
  host.callFunction('hide', []);
  check('a message taken down is taken down there too', JSON.stringify(host.rt.screens.takeTexts(1, false)), '[["Centre",0,"",""]]');
  host.callFunction('asked', []);
  check('what the host alone was shown is not sent', JSON.stringify(host.rt.screens.takeTexts(1, false)), '[]');
}

if (notes.length) {
  console.log('\nnotes while loading:');
  for (const n of [...new Set(notes)].slice(0, 10)) console.log('   ' + n);
}
console.log(failures ? `\n${failures} failure(s).` : '\nAll Lua checks passed.');
process.exit(failures ? 1 : 0);
