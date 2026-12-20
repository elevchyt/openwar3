// Record a `.w3ga`: the real game's Observer API, sampled while it plays a replay (docs/w3ga.md).
//
//   node tools/replay-converter/record.cjs prepare <replay.w3g> --docs "<…/Documents/Warcraft III>"
//       … copies the replay into the game's own list, as Replay → w3ga → current …
//   node tools/replay-converter/record.cjs watch   <replay.w3g> --docs "<…>" [--out file.w3ga]
//       … waits for that replay to START in the game, samples it to its END, writes the .w3ga …
//   node tools/replay-converter/record.cjs restore <replay.w3g> --docs "<…>"
//       … takes the copy away again (watch does that itself when it is done) …
//
// Nothing of the map or of the replay is changed: the game plays exactly the match the players
// played, and the API reports it (an observer SCRIPT in the map did not — docs/w3ga.md). The
// game itself is never started from here: the player opens it, signed in as themself, and plays
// the replay (docs/w3ga-recording-workflow.md has the clicks). Play it at 4X: the API refreshes
// every 200 WALL milliseconds, so a sample lands every 0.8 game seconds; 8X halves that detail.
const { readFileSync, writeFileSync, existsSync, readdirSync, rmSync, mkdirSync } = require("node:fs");
const { join, dirname } = require("node:path");
const zlib = require("node:zlib");
const { findSection, Section } = require("./observe.cjs");

const BUILD = join(__dirname, "..", "..", ".w3g-build");
if (!existsSync(join(BUILD, "src", "w3g", "w3ga.js"))) {
  console.error("Build first:  npx tsc -p tools/tsconfig.w3g.json");
  process.exit(2);
}
writeFileSync(join(BUILD, "package.json"), '{"type":"commonjs"}');
const { parseW3g } = require(join(BUILD, "src", "w3g", "index.js"));
const { W3gaWriter, parseW3ga, summarize } = require(join(BUILD, "src", "w3g", "w3ga.js"));

const inflate = (bytes) => zlib.inflateSync(bytes, { finishFlush: zlib.constants.Z_SYNC_FLUSH });

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args.splice(i, 2)[1];
};
const docs = flag("--docs") ?? process.env.OPENWAR3_WC3_DOCS;
const outFlag = flag("--out");
const REFRESH = 200; // the fastest the client takes; it raises anything lower to this
const [verb, replayPath] = args;
if (!["prepare", "watch", "restore"].includes(verb) || !replayPath || !docs) {
  console.error('usage: node tools/replay-converter/record.cjs prepare|watch|restore <replay.w3g> --docs "<Documents/Warcraft III>" [--out file.w3ga]');
  process.exit(2);
}
const bytes = readFileSync(replayPath);
const replay = parseW3g(new Uint8Array(bytes), inflate);
const lengthMs = replay.header.lengthMs;
// The map's file name, as the API's `map_name` will end in it (a full C:\ path in the API).
const mapFile = replay.setup.settings.mapPath.split(/[\\/]/).pop().toLowerCase();
// Reforged lists a player's replays under `BattleNet\<account>\Replays`; a classic client under `Replay`.
const replayRoots = [];
if (existsSync(join(docs, "BattleNet"))) for (const id of readdirSync(join(docs, "BattleNet"))) if (existsSync(join(docs, "BattleNet", id, "Replays"))) replayRoots.push(join(docs, "BattleNet", id, "Replays"));
if (!replayRoots.length) replayRoots.push(join(docs, "Replay"));
// Always under ONE name, so whoever opens it always looks for the same row: Replay → w3ga → current.
const copies = replayRoots.map((root) => join(root, "w3ga", "current.w3g"));

if (verb === "prepare") {
  for (const copied of copies) {
    mkdirSync(dirname(copied), { recursive: true });
    writeFileSync(copied, bytes);
    console.log(`replay   ${copied}`);
  }
  console.log(`build    ${replay.header.version}.${replay.header.build}, ${Math.round(lengthMs / 1000)} game seconds, map ${mapFile}`);
  console.log(`\nNow run "watch", open the replay in Warcraft III (Replay → w3ga → current) and play it at 4X.`);
} else if (verb === "restore") {
  for (const copied of copies) rmSync(copied, { force: true });
  console.log("the copied replay is gone");
} else {
  watch();
}

function watch() {
  const path = findSection();
  if (!path) {
    console.error("no Observer API section: is Warcraft III (Reforged) running under Wine/Proton?");
    process.exit(1);
  }
  const api = new Section(path);
  api.setRefresh(REFRESH);
  const refresh = api.refresh();
  console.log(`observer API at ${path}, refresh ${refresh} ms; waiting for ${mapFile} to start…`);

  const writer = new W3gaWriter(refresh);
  let started = false;
  let lastClock = -1;
  let lastChange = Date.now();
  let told = 0;
  let samples = 0;
  const done = (complete, why) => {
    writer.end(lastClock, complete);
    const out = outFlag ?? replayPath.replace(/\.w3g$/i, "") + ".w3ga";
    const text = writer.text({ replay: replayPath.split(/[\\/]/).pop(), length: lengthMs, map: mapFile, samples, recorded: new Date().toISOString() });
    writeFileSync(out, text);
    console.log(`${why}\n${out}: ${text.length} bytes, ${samples} samples`);
    console.log(summarize(parseW3ga(text)));
    for (const copied of copies) rmSync(copied, { force: true });
    api.setRefresh(0);
    api.close();
  };
  const tick = () => {
    // The game writes its own rate over ours when a replay loads (2000 ms, seen 2026-12-20) and
    // takes ours back mid-replay, so it is asserted on every tick, not once.
    if (api.refresh() !== REFRESH) api.setRefresh(REFRESH);
    const game = api.game();
    const now = Date.now();
    if (!started) {
      // A FRESH start of this replay: the right map, and a clock near zero (not the end of the last one).
      if (game.inGame && game.map.toLowerCase().endsWith(mapFile) && game.clockMs > 0 && game.clockMs < 60000) {
        started = true;
        lastChange = now;
        console.log(`the replay has started (${game.players} seats)`);
      } else return setTimeout(tick, 100);
    }
    if (game.clockMs < lastClock) return done(false, "the clock went BACK: the replay was restarted or left");
    if (game.clockMs > lastClock) {
      // A read is taken only if the clock did not move under it: the game writes while we read.
      const snap = api.read();
      if (snap.game.clockMs === game.clockMs && api.clock() === game.clockMs) {
        writer.add(snap);
        samples++;
        lastClock = game.clockMs;
        lastChange = now;
      }
    }
    if (now - told > 15000) {
      told = now;
      console.log(`recording: ${Math.round(lastClock / 1000)} of ${Math.round(lengthMs / 1000)} game seconds, ${samples} samples`);
    }
    const quiet = now - lastChange;
    if (lastClock >= lengthMs - 3000 && quiet > 3000) return done(true, "the replay has ended");
    if (quiet > 60000) return done(false, "the clock has not moved for a minute: taking what there is (INCOMPLETE)");
    setTimeout(tick, 20);
  };
  tick();
}
