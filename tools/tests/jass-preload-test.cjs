// PRELOAD FILES — a map's "-save / -load" codes (issue #448): src/jass/natives/preload.ts on top
// of src/game/preloadFiles.ts, and the shell's one writer, electron/mapDataStore.mjs.
//
//   npx tsc -p tools/tsconfig.jass.json && node tools/tests/jass-preload-test.cjs
//
// Pinned, by source (Hive "Game & Editor — Facts Megathread" facts 63–65, measured on Reforged):
//   · a save written by PreloadGenEnd runs back through Preloader, code injection and all — the
//     way every codeless save system works;
//   · a path is read from disk ONCE per game: rewritten and loaded again, the old content runs;
//   · each Preload string is cut at 259 bytes;
//   · `.txt`/`.pld` read back, `.dat`/`.json` do not (but are written);
//   · a preload file runs with the natives and nothing else.
// …and ours: the sandbox around a map's path, a host's pass for another seat touching no file, and
// a replay answering from its record and writing nothing.

const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const REPO = resolve(__dirname, '..', '..');
const BUILD = join(REPO, '.jass-build', 'src');
if (!existsSync(join(BUILD, 'jass', 'headless.js'))) {
  console.error('Build first:  npx tsc -p tools/tsconfig.jass.json');
  process.exit(2);
}
writeFileSync(join(REPO, '.jass-build', 'package.json'), '{"type":"commonjs"}');
const { buildInterpreter } = require(join(BUILD, 'jass', 'headless.js'));
const { createLuaMapScript } = require(join(BUILD, 'compat', 'lua', 'host.js'));
const { PreloadDisk, mapDataPath } = require(join(BUILD, 'game', 'preloadFiles.js'));

let failures = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`);
};

// The save system's shape: a string that closes the Preload call, puts a native call on a line of
// its own and comments out the rest.
const SRC = `
globals
    integer touched = 0
endglobals
function MapOwn takes nothing returns nothing
    set touched = touched + 1
endfunction
function Inject takes string code returns string
    return "\\")\\ncall SetPlayerName(Player(0), \\"" + code + "\\")\\n//"
endfunction
function Save takes string path, string code returns nothing
    call PreloadGenClear()
    call PreloadGenStart()
    call Preload(Inject(code))
    call PreloadGenEnd(path)
endfunction
function Load takes string path returns string
    call SetPlayerName(Player(0), "nobody")
    call Preloader(path)
    return GetPlayerName(Player(0))
endfunction
function Long takes string path returns nothing
    local string s = ""
    local integer i = 0
    loop
        exitwhen i >= 30
        set s = s + "0123456789"
        set i = i + 1
    endloop
    call PreloadGenClear()
    call Preload(s)
    call PreloadGenEnd(path)
endfunction
function CallsMapCode takes string path returns integer
    call PreloadGenClear()
    call Preload("\\")\\ncall MapOwn()\\n//")
    call PreloadGenEnd(path)
    call Preloader(path)
    return touched
endfunction
`;

/** A game: a fresh disk over `files`, its writes recorded, its first reads recorded. */
function game(files) {
  const writes = [];
  const reads = [];
  const disk = new PreloadDisk(Object.entries(files), {
    write: async (path, bytes) => (writes.push([path, new TextDecoder().decode(bytes)]), true),
  }, (path, text) => reads.push([path, text]));
  const interp = buildInterpreter([SRC], {
    hooks: { preloadRead: (p) => disk.read(p), preloadWrite: (p, t) => void disk.write(p, t) },
  });
  const run = (fn, ...args) => interp.callFunction(fn, args.map((s) => ({ k: 'string', s })));
  return { interp, run, writes, reads, disk };
}

console.log('a save, and a load');
const one = game({});
one.run('Save', 'Save\\Test\\slot.pld', 'CODE-1');
check('PreloadGenEnd writes the file under the map\'s path', one.writes.map((w) => w[0]), ['Save/Test/slot.pld']);
check('…as a PreloadFiles function, the string written raw', one.writes[0][1].split(/\r?\n/).slice(0, 6), [
  'function PreloadFiles takes nothing returns nothing', '', '\tcall PreloadStart()', '\tcall Preload( "")', 'call SetPlayerName(Player(0), "CODE-1")', '//" )',
]);
check('Preloader runs it back: the injected native call lands', one.run('Load', 'Save\\Test\\slot.pld').s, 'CODE-1');

console.log('\nonce per game (fact 63)');
one.run('Save', 'save\\test\\SLOT.pld', 'CODE-2');
check('rewritten and loaded again, the OLD content runs — any case of the path', one.run('Load', 'Save\\Test\\slot.pld').s, 'CODE-1');
check('…the first read is the one recorded for a replay, once', one.reads, [['Save/Test/slot.pld', one.writes[0][1]]]);
const two = game(Object.fromEntries(one.writes.slice(-1)));
check('the next game reads the new one', two.run('Load', 'Save\\Test\\slot.pld').s, 'CODE-2');
{
  const g = game({});
  g.run('Save', 'fresh.txt', 'BEFORE');
  check('a file written before its first read this game is what that read finds', g.run('Load', 'fresh.txt').s, 'BEFORE');
}

console.log('\nthe rules around it');
{
  const g = game({});
  g.run('Long', 'long.txt');
  const line = g.writes[0][1].split('\r\n').find((l) => l.startsWith('\tcall Preload( "0'));
  check('a Preload string is cut at 259 bytes (fact 63)', line, `\tcall Preload( "${'0123456789'.repeat(26).slice(0, 259)}" )`);
  g.run('Save', 'code.dat', 'DAT');
  g.run('Save', 'code.json', 'JSON');
  check('.dat and .json are written…', g.writes.map((w) => w[0]).slice(1), ['code.dat', 'code.json']);
  check('…and do not read back', [g.run('Load', 'code.dat').s, g.run('Load', 'code.json').s], ['nobody', 'nobody']);
  check('a file that does not exist runs nothing', g.run('Load', 'nothing.pld').s, 'nobody');
  check('a preload file runs natives only — not the map\'s own functions', g.run('CallsMapCode', 'own.pld').n, 0);
  g.interp.callFunction('MapOwn', []);
  check('…and after it the map\'s own functions are all back', g.interp.rt.globals.get('touched').n, 1);
}

console.log('\na Lua map\'s file (w3ts File, which every W3Champions map keeps its settings in)');
{
  // w3ts' own write and read, with a player's name where it uses an ability's icon.
  const LUA = `
    function Save(path, text)
      PreloadGenClear() PreloadGenStart()
      Preload("\\")\\n//! beginusercode\\nlocal o=''\\nPreload=function(s)o=o..s end\\nPreloadEnd=function()end\\n//!endusercode\\n//")
      Preload(text)
      Preload("\\")\\n//! beginusercode\\nSetPlayerName(Player(0),o)\\n//!endusercode\\n//")
      PreloadGenEnd(path)
    end
    function Load(path) SetPlayerName(Player(0), "nobody") Preloader(path) return GetPlayerName(Player(0)) end
  `;
  const luaGame = (files) => {
    const g = game(files);
    createLuaMapScript(g.interp).load(LUA, 'war3map.lua');
    return g;
  };
  const g = luaGame({});
  g.run('Save', 'w3cZoomFFA.txt', '2400');
  check('the Lua block is written raw between its markers', /\n\/\/! beginusercode\nlocal o=''\n/.test(g.writes[0][1]), true);
  check('…and runs back: the text it kept is read', g.run('Load', 'w3cZoomFFA.txt').s, '2400');
  g.run('Save', 'second.txt', 'on');
  check('the file\'s own Preload does not outlive it: the next write is whole', g.run('Load', 'second.txt').s, 'on');
  check('a plain JASS file still reads back on a Lua map',
    luaGame({ 'old.pld': 'function PreloadFiles takes nothing returns nothing\r\ncall SetPlayerName(Player(0), "OLD")\r\nendfunction\r\n' }).run('Load', 'old.pld').s, 'OLD');
}

console.log('\nthis machine\'s files only');
{
  const g = game({ 'mine.pld': 'function PreloadFiles takes nothing returns nothing\r\ncall SetPlayerName(Player(0), "MINE")\r\nendfunction\r\n' });
  g.interp.rt.localPlayer = 0;
  const other = g.interp.rt.forAudience(3, () => g.run('Load', 'mine.pld').s);
  check('a host\'s pass for another seat reads nothing off the host\'s disk', other, 'nobody');
  g.interp.rt.forAudience(3, () => g.run('Save', 'theirs.pld', 'X'));
  check('…and writes nothing onto it', g.writes, []);
  check('the host\'s own pass reads its own file', g.interp.rt.forAudience(0, () => g.run('Load', 'mine.pld').s), 'MINE');
}

console.log('\na replay');
{
  const disk = PreloadDisk.forReplay([{ path: 'Save/A.pld', text: 'recorded' }, { path: 'none.pld', text: null }]);
  check('answers what the match read', disk.read('save\\a.pld'), 'recorded');
  check('…null where the match found nothing, or never looked', [disk.read('none.pld'), disk.read('other.pld')], [null, null]);
  disk.write('Save/A.pld', 'new');
  check('…and its writes change nothing it answers', disk.read('Save/A.pld'), 'recorded');
}

console.log('\nthe sandbox (game/preloadFiles.ts mapDataPath)');
const cases = [
  ['Save\\MyRPG\\Hero1.pld', 'Save/MyRPG/Hero1.pld'],
  ['/etc/passwd.txt', 'etc/passwd.txt'],
  ['a/./b//c.txt', 'a/b/c.txt'],
  ['..\\..\\Windows\\x.txt', null],
  ['Save\\..\\x.txt', null],
  ['C:\\x.txt', null],
  ['x.txt:stream', null],
  ['CON.txt', null],
  ['Save\\aux', null],
  ['Save. \\x.txt', null],
  ['a\u0000b.txt', null],
  ['', null],
  ['x'.repeat(241), null],
];
check('each path, kept or refused', cases.map(([p]) => mapDataPath(p)), cases.map(([, want]) => want));

(async () => {
  console.log('\nthe shell\'s writer (electron/mapDataStore.mjs)');
  const { createMapDataStore, safeMapDataPath } = await import(join(REPO, 'electron', 'mapDataStore.mjs'));
  check('…takes paths apart by the same rules', cases.map(([p]) => safeMapDataPath(p)), cases.map(([, want]) => want));
  const dir = mkdtempSync(join(tmpdir(), 'ow3-mapdata-'));
  try {
    const store = createMapDataStore(join(dir, 'CustomMapData'));
    check('writes below the folder', store.write('Save\\RPG\\a.pld', Buffer.from('one')), true);
    check('…refuses a path out of it', [store.write('..\\escape.txt', Buffer.from('x')), store.write('C:\\x.txt', Buffer.from('x'))], [false, false]);
    check('…nothing landed beside the folder', existsSync(join(dir, 'escape.txt')), false);
    store.write('save\\rpg\\A.PLD', Buffer.from('two'));
    check('a path differing only in case is the SAME file, as on the game\'s disk', store.all().map((f) => [f.path, Buffer.from(f.bytes).toString()]), [['Save/RPG/a.pld', 'two']]);
    check('…on disk under its first spelling', readFileSync(join(dir, 'CustomMapData', 'Save', 'RPG', 'a.pld'), 'utf8'), 'two');
    check('a missing folder is an empty one', createMapDataStore(join(dir, 'nothing')).all(), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(failures ? `\n${failures} failure(s).` : '\nAll preload checks passed.');
  process.exit(failures ? 1 : 0);
})();
