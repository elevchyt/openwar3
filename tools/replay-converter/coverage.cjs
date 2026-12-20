// How much of real Warcraft III replays could OpenWar3 take today? (issue #459, src/w3g/README.md)
//
// Reads every .w3g under the folders (or files) named, and prints what the replays hold by
// kind of action, with the OpenWar3 command each kind maps onto — and, above all, what it
// could NOT read: an action id with no layout, a data stream that stopped early.
//
//   pnpm w3g:coverage <folder or file>... [--top N] [--json out.json] [--dump file.w3g]
//
// `--dump` prints one replay's setup and its first actions instead, for reading a file by eye.
const { join, basename } = require("node:path");
const { readFileSync, readdirSync, statSync, writeFileSync } = require("node:fs");
const zlib = require("node:zlib");
const BUILD = join(__dirname, "..", "..", ".w3g-build");
writeFileSync(join(BUILD, "package.json"), '{"type":"commonjs"}');
const { parseW3g, rawcode, isOrderId } = require(join(BUILD, "src", "w3g", "index.js"));
const { emptyCoverage, addReplay, report, totals } = require(join(BUILD, "src", "w3g", "coverage.js"));

// A block is a zlib stream that may stop on a sync flush (src/w3g/container.ts `Inflate`).
const inflate = (bytes) => zlib.inflateSync(bytes, { finishFlush: zlib.constants.Z_SYNC_FLUSH });

function* walk(path) {
  const st = statSync(path);
  if (st.isDirectory()) for (const name of readdirSync(path).sort()) yield* walk(join(path, name));
  else if (/\.w3g$/i.test(path)) yield path;
}

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args.splice(i, 2)[1];
};
const top = Number(flag("--top") ?? 60);
const jsonOut = flag("--json");
const dump = flag("--dump");

if (dump) {
  const r = parseW3g(new Uint8Array(readFileSync(dump)), inflate);
  console.log(JSON.stringify({ header: r.header, setup: r.setup, chat: r.stream.chat, leaves: r.stream.leaves, lengthMs: r.stream.lengthMs, stoppedAt: r.stream.stoppedAt }, null, 2));
  const item = (n) => (isOrderId(n) ? n : rawcode(n) || "0x" + n.toString(16));
  let shown = 0;
  for (const b of r.stream.commands) {
    for (const a of b.actions) {
      if (shown++ >= top) process.exit(0);
      const view = a.a === "order" ? { ...a, item: item(a.item) } : a.a === "subgroup" || a.a === "dequeue" ? { ...a, item: item(a.item) } : a;
      console.log(`${(b.ms / 1000).toFixed(1).padStart(7)}s p${b.player} ${JSON.stringify(view)}`);
    }
  }
  process.exit(0);
}

if (!args.length) {
  console.error("usage: pnpm w3g:coverage <folder or file>... [--top N] [--json out.json] [--dump file.w3g]");
  process.exit(2);
}
const cov = emptyCoverage();
for (const root of args) {
  for (const file of walk(root)) {
    try {
      addReplay(cov, basename(file), parseW3g(new Uint8Array(readFileSync(file)), inflate));
    } catch (e) {
      cov.failed.push([basename(file), e.message]);
    }
  }
}
console.log(report(cov, top));
if (jsonOut) {
  const plain = (m) => Object.fromEntries(m);
  writeFileSync(jsonOut, JSON.stringify({
    replays: cov.replays, failed: cov.failed, versions: plain(cov.versions), maps: plain(cov.maps), actions: cov.actions, chat: cov.chat,
    gameMs: cov.gameMs, totals: totals(cov), rows: [...cov.rows.values()].sort((a, b) => b.count - a.count),
    unknown: [...cov.unknown].map(([id, u]) => ({ id, count: u.count, after: plain(u.after) })), stopped: cov.stopped, unparsedBytes: cov.unparsedBytes,
  }, null, 2));
}
