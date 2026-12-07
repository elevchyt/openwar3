// RE-ENACT A FOLDER OF .w3g REPLAYS and keep, beside each recording, how far it can be trusted
// (src/w3g/quality.ts, src/w3g/README.md "Quality").
//
//   node tools/w3g-batch.mjs <w3g folder> <out folder> [--only <text>] [--boost 100]
//                            [--frame-ms 2000] [--max-wall <minutes per replay, 40>] [--jobs 1] [--check] [--redo]
//   node tools/w3g-batch.mjs --report <out folder> [--threshold 0.15] [--window 60]
//                            [--min-orders 10] [--hero 3] [--hero-window 30]
//
// The first form starts its own dev server (port 5180+, its own Vite cache, no file watching)
// serving the folder as `?dev&w3g=`, and plays every replay in it one after another in a fresh
// headless Chrome, at the Sim Speed `--boost` (100 = 10 000 %, the cheat's top), each frame
// stepping up to `--frame-ms` before it is drawn (`?dev&boostframe`). For each it writes, under the out folder at the
// replay's own relative path:
//
//   <name>.o3r            the recording — the match's inputs, the driver's corrections included
//   <name>.quality.json   the driver's outcome log (`QualityLog`), its report under the default
//                         thresholds, the driver's stats and its trail (the last failures, with
//                         why), and with --check the replay check
//
// `--jobs N` plays N at once, each in its own Chrome (a game of thirty minutes runs at about 6×
// on one core, so the cores are the rest of the speed). A replay that already has its
// .quality.json is skipped (re-run with --redo), so a batch that was stopped picks up where it was. `--check` plays each recording back afterwards and records
// whether every state check matched (docs/replays.md "The state check").
//
// The second form plays nothing: it re-reads every .quality.json and recomputes the cut under
// the thresholds given, so a threshold is chosen from the corpus rather than guessed.
//
// Replays are somebody's matches: the out folder belongs OUTSIDE the repository, and nothing
// here is ever committed. Run it at low priority (it is) — a whole corpus is hours of CPU.

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return dflt;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const bool = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};

/** The quality module (tools/tsconfig.w3g.json), built fresh every time: a build left over from an
 *  older quality.ts would grade the logs by the old rules without a word. The build is CommonJS
 *  under a package that says "module", so it gets a package.json of its own, as .sim-build does. */
function qualityModule() {
  const out = join(REPO, ".w3g-build");
  execFileSync(process.execPath, [join(REPO, "node_modules", "typescript", "bin", "tsc"), "-p", join(REPO, "tools", "tsconfig.w3g.json")], { stdio: "inherit" });
  writeFileSync(join(out, "package.json"), '{"type":"commonjs"}');
  return createRequire(import.meta.url)(join(out, "src", "w3g", "quality.js"));
}

const walk = (dir, suffix) => (existsSync(dir) ? readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p, suffix) : n.endsWith(suffix) ? [p] : [];
}) : []);

// --- the report: recompute every cut from the stored logs ------------------------------------

/** "<n>× <gold>g/<lumber>l" granted before the cut (README "Grants"). */
function grantCell(r) {
  const k = r.grantedKept;
  return k.count ? `${k.count}× ${Math.round(k.gold)}g/${Math.round(k.lumber)}l` : "0";
}

if (bool("report")) {
  const out = resolve(args[0] ?? "");
  const { qualityReport } = qualityModule();
  const opts = {};
  const num = (k, name, scale = 1) => { const v = flag(name); if (v !== undefined) opts[k] = Number(v) * scale; };
  num("threshold", "threshold");
  num("windowMs", "window", 1000);
  num("minOrders", "min-orders");
  num("heroGone", "hero");
  num("heroWindowMs", "hero-window", 1000);
  const rows = [];
  for (const f of walk(out, ".quality.json").sort()) {
    const j = JSON.parse(readFileSync(f, "utf8"));
    if (!j.log) continue;
    const r = qualityReport(j.log, opts);
    rows.push({ name: f.slice(out.length + 1).replace(/\.quality\.json$/, ""), r, endMs: j.log.endMs, check: j.check?.passed });
  }
  const mm = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
  const pct = (x) => `${(100 * x).toFixed(1)}%`;
  console.log(["replay", "length", "orders", "errors", "cut", "by", "kept", "kept errors", "forced", "granted (kept)", "check"].join("\t"));
  for (const { name, r, endMs, check } of rows) {
    console.log([name, mm(endMs), r.orders, pct(r.errorRate), r.cutMs === null ? "—" : mm(r.cutMs), r.cutBy ?? "", pct(r.keptFraction), pct(r.keptErrorRate), r.forcedDeaths, grantCell(r), check === undefined ? "" : check ? "pass" : "FAIL"].join("\t"));
  }
  const g = rows.reduce((a, { r }) => ({ gold: a.gold + r.grantedKept.gold, lumber: a.lumber + r.grantedKept.lumber, count: a.count + r.grantedKept.count }), { gold: 0, lumber: 0, count: 0 });
  const total = rows.reduce((n, { endMs }) => n + endMs, 0);
  const kept = rows.reduce((n, { r }) => n + r.keptMs, 0);
  const whole = rows.filter(({ r }) => r.cutMs === null).length;
  console.log(`\n${rows.length} replays, ${mm(total)} of play; kept ${mm(kept)} (${pct(total ? kept / total : 0)}); ${whole} kept whole, ${rows.length - whole} cut`);
  console.log(`granted before the cuts: ${g.count} purchases, ${Math.round(g.gold)} gold, ${Math.round(g.lumber)} lumber`);
  console.log(`thresholds: ${JSON.stringify(rows[0]?.r.options ?? opts)}`);
  process.exit(0);
}

// --- the batch: re-enact every replay ---------------------------------------------------------

const w3gDir = resolve(args[0] ?? "");
const outDir = resolve(args[1] ?? "");
if (!args[0] || !args[1] || !existsSync(w3gDir)) {
  console.error("usage: node tools/w3g-batch.mjs <w3g folder> <out folder> [--only <text>] [--boost 100] [--frame-ms 2000] [--max-wall 40] [--jobs 1] [--check] [--redo]");
  process.exit(2);
}
if (resolve(outDir).startsWith(resolve(REPO) + "/")) {
  console.error("the out folder holds other people's matches: keep it outside the repository");
  process.exit(2);
}
const only = flag("only", "");
const boost = Number(flag("boost", "100"));
// How long one frame may step before it is drawn (`?dev&boostframe`): headless, a frame is drawn
// in software, and at the game's own 100 ms most of a batch went on pictures nobody looks at.
const frameMs = Number(flag("frame-ms", "2000"));
const maxWallMs = Number(flag("max-wall", "40")) * 60_000;
const doCheck = bool("check");
const redo = bool("redo");
const jobs = Number(flag("jobs", "1"));

const port = 5180 + (process.pid % 20);
const base = `http://localhost:${port}`;
const tmp = join(tmpdir(), `ow3-w3g-batch-${process.pid}`);
mkdirSync(tmp, { recursive: true });
const children = [];
const killAll = () => {
  for (const c of children) try { process.kill(-c.pid, "SIGKILL"); } catch {}
};
process.on("exit", killAll);
process.on("SIGINT", () => process.exit(130));
process.on("SIGTERM", () => process.exit(143));

// A dev server of our own: the repo's config, the replays folder, no watching (an edit made
// while a batch runs must not reload the match under it), and a Vite cache apart from the one
// the developer's own `pnpm dev` uses.
const config = join(tmp, "vite.config.mjs");
writeFileSync(config, `import base from ${JSON.stringify(join(REPO, "vite.config.ts"))};
const c = typeof base === "function" ? await base({ command: "serve", mode: "development" }) : base;
export default { ...c, root: ${JSON.stringify(REPO)}, cacheDir: ${JSON.stringify(join(tmp, "vite"))}, server: { ...(c.server ?? {}), port: ${port}, strictPort: true, hmr: false, watch: { ignored: ["**/*"] } } };
`);
const server = spawn("nice", ["-n", "19", process.execPath, join(REPO, "node_modules", "vite", "bin", "vite.js"), "--config", config], {
  cwd: REPO, env: { ...process.env, OPENWAR3_W3G: w3gDir }, detached: true, stdio: "ignore",
});
children.push(server);

async function serverUp() {
  for (let i = 0; i < 240; i++) {
    try {
      const r = await fetch(`${base}/w3g/list`);
      if (r.ok) return r.json();
    } catch {}
    await sleep(500);
  }
  throw new Error("the dev server never came up");
}

/** A fresh headless Chrome per replay: a long match leaves a lot behind, and one crash must
 *  not take the rest of the batch with it. */
let nextPort = 9400 + (process.pid % 40) * 10;
async function openChrome() {
  const cport = nextPort++;
  const profile = join(tmp, `chrome-${cport}-${Date.now()}`);
  const proc = spawn("nice", ["-n", "19", CHROME, "--headless=new", `--remote-debugging-port=${cport}`, `--user-data-dir=${profile}`,
    "--mute-audio", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=960,540", "--no-first-run", "--no-default-browser-check", "about:blank"],
  { detached: true, stdio: "ignore" });
  children.push(proc);
  let target;
  for (let i = 0; i < 80 && !target; i++) {
    await sleep(250);
    try { target = (await (await fetch(`http://127.0.0.1:${cport}/json`)).json()).find((t) => t.type === "page"); } catch {}
  }
  if (!target) throw new Error(`no Chrome on port ${cport} — set CHROME to a Chrome/Chromium binary`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
  let id = 0;
  const pending = new Map();
  const logs = [];
  const listeners = [];
  ws.on("message", (m) => {
    const msg = JSON.parse(m);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result ?? {});
    } else if (msg.method) {
      for (const f of listeners) f(msg);
    }
    if (msg.method === "Runtime.consoleAPICalled") {
      logs.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
      if (logs.length > 200) logs.shift();
    }
  });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id;
    pending.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const evalJs = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  };
  await send("Runtime.enable");
  await send("Page.enable");
  const close = () => {
    try { ws.close(); } catch {}
    try { process.kill(-proc.pid, "SIGKILL"); } catch {}
  };
  return { send, evalJs, logs, close, on: (f) => listeners.push(f) };
}

const failedBoot = (logs) => logs.find((l) => /\[dev-boot\] failed/.test(l));

/** Lift the loading screen the way a player does — a click. Never `holdAtStart(false)`: called
 *  while the map is still being laid out it lets the world step through setup, and the match
 *  parts from its own recording within a second (src/w3g/README.md). */
async function liftLoading(c) {
  for (let k = 0; k < 120; k++) {
    const st = await c.evalJs(`(() => { const s = openwar3.mapScene?.(); window.dispatchEvent(new MouseEvent("mousedown")); return { screen: document.body.classList.contains("loading-screen"), t: s?.rts?.matchSeconds?.() ?? 0 }; })()`);
    if (!st.screen && st.t > 0) return;
    await sleep(1000);
  }
  throw new Error("the loading screen never came down");
}

/**
 * The recording comes back under a name of its own. The game writes the match that ended as
 * LastReplay.o3r (`POST /replays/last`), which two matches at once would write over each other;
 * the request is caught on its way out and sent to `POST /replays/add?name=<ours>` instead, the
 * same bytes, so every job keeps its own.
 */
async function captureRecording(c, file) {
  await c.send("Fetch.enable", { patterns: [{ urlPattern: "*/replays/last*", requestStage: "Request" }] });
  c.on((msg) => {
    if (msg.method !== "Fetch.requestPaused") return;
    void c.send("Fetch.continueRequest", { requestId: msg.params.requestId, url: `${base}/replays/add?name=${encodeURIComponent(file)}` }).catch(() => {});
  });
}

async function recorded(file) {
  try {
    const list = await (await fetch(`${base}/replays/list`)).json();
    return list.some((e) => e.name === file);
  } catch {
    return false;
  }
}

async function reenact(name, file) {
  const c = await openChrome();
  const started = Date.now();
  try {
    await captureRecording(c, file);
    await c.send("Page.navigate", { url: `${base}/` });
    await sleep(1500);
    await c.evalJs(`localStorage.setItem("openwar3.edition", "tft"); true`);
    await c.send("Page.navigate", { url: `${base}/?dev&w3g=${encodeURIComponent(name)}&edition=tft&boostframe=${frameMs}` });
    let ready = false;
    while (!ready && Date.now() - started < 10 * 60_000) {
      await sleep(2000);
      const bad = failedBoot(c.logs);
      if (bad) throw new Error(bad);
      ready = await c.evalJs(`!!(window.openwar3 && window.openwar3.w3gDriver)`).catch(() => false);
    }
    if (!ready) throw new Error("the driver never attached");
    await liftLoading(c);
    await c.evalJs(`openwar3.mapScene().setSpeedBoost(${boost}); true`);
    const t0 = Date.now();
    let done = false;
    let t = 0;
    while (!done && Date.now() - t0 < maxWallMs) {
      await sleep(5000);
      // Done when the file is — or when OUR match was decided first (the fight went further
      // here, and a base fell that stood in the original).
      ({ done, t } = await c.evalJs(`(() => { const s = openwar3.mapScene(); return { done: openwar3.w3gDriver.done || !!s.matchDecided || !!s.matchEnded, t: s.rts.matchSeconds() }; })()`));
    }
    const result = await c.evalJs(`(() => { const d = openwar3.w3gDriver; return JSON.parse(JSON.stringify({ log: d.quality(), report: d.qualityReport(), stats: d.stats, trail: d.trail })); })()`);
    result.played = { gameSeconds: t, wallSeconds: (Date.now() - started) / 1000, finished: done, boost };
    // Stopping the match is what writes the recording.
    await c.evalJs(`openwar3.mapScene().stop(); true`).catch(() => {});
    let bytes = null;
    for (let i = 0; i < 60 && !bytes; i++) {
      await sleep(1000);
      if (await recorded(file)) bytes = new Uint8Array(await (await fetch(`${base}/replays/file?name=${encodeURIComponent(file)}`)).arrayBuffer());
    }
    if (!bytes) throw new Error("the match wrote no recording");
    return { result, bytes, c };
  } catch (e) {
    c.close();
    throw e;
  }
}

/** Play the recording back (it is still on the server, under its own name) and read the state check. */
async function checkReplay(c, file, gameSeconds) {
  await c.send("Page.navigate", { url: `${base}/?dev&replay=${encodeURIComponent(file)}&edition=tft&boostframe=${frameMs}` });
  const t0 = Date.now();
  for (;;) {
    await sleep(3000);
    if (failedBoot(c.logs)) return { passed: false, error: failedBoot(c.logs) };
    const ok = await c.evalJs(`!!(window.openwar3?.mapScene?.()?.replayPlayback)`).catch(() => false);
    if (ok) break;
    if (Date.now() - t0 > 10 * 60_000) return { passed: false, error: "playback never started" };
  }
  await c.evalJs(`openwar3.mapScene().setSpeedBoost(${boost}); true`);
  for (;;) {
    await sleep(5000);
    const st = await c.evalJs(`(() => { const s = openwar3.mapScene(); return { t: s.rts.matchSeconds(), paused: !!s.replayPaused, diverged: s.replayDiverged }; })()`);
    if (st.diverged !== null) {
      const why = c.logs.filter((l) => /\[replay\]|^\s+(unit|P\d|rng)/.test(l)).slice(-6).join("\n");
      return { passed: false, divergedAtStep: st.diverged, detail: why };
    }
    if (st.paused) return { passed: true, seconds: st.t };
    if (Date.now() - t0 > maxWallMs) return { passed: false, error: `playback ran out of time at ${st.t.toFixed(0)} of ${gameSeconds.toFixed(0)} s` };
  }
}

const list = (await serverUp()).filter((n) => n.includes(only));
console.log(`${list.length} replay(s) under ${w3gDir}; dev server on ${base}; out → ${outDir}`);
let n = 0;
async function one(name) {
  const at = ++n;
  const stem = join(outDir, name.replace(/\.w3g$/i, ""));
  const sidecar = `${stem}.quality.json`;
  if (!redo && existsSync(sidecar) && !JSON.parse(readFileSync(sidecar, "utf8")).error) {
    console.log(`[${at}/${list.length}] ${name}: done before, skipped`);
    return;
  }
  mkdirSync(dirname(stem), { recursive: true });
  const file = `w3g-batch-${process.pid}-${at}.o3r`;
  try {
    const { result, bytes, c } = await reenact(name, file);
    writeFileSync(`${stem}.o3r`, bytes);
    if (doCheck) result.check = await checkReplay(c, file, result.played.gameSeconds).catch((e) => ({ passed: false, error: String(e.message ?? e) }));
    c.close();
    writeFileSync(sidecar, JSON.stringify({ replay: name, ...result }, null, 1));
    const r = result.report;
    const cut = r.cutMs === null ? "kept whole" : `cut at ${(r.cutMs / 1000).toFixed(0)} s by ${r.cutBy} (${(100 * r.keptFraction).toFixed(0)}% kept)`;
    console.log(`[${at}/${list.length}] ${name}: ${result.played.gameSeconds.toFixed(0)} s in ${result.played.wallSeconds.toFixed(0)} s wall; errors ${(100 * r.errorRate).toFixed(1)}%; ${cut}; forced ${r.forcedDeaths}; granted ${grantCell(r)}${result.check ? `; check ${result.check.passed ? "passed" : "FAILED"}` : ""}`);
  } catch (e) {
    writeFileSync(sidecar, JSON.stringify({ replay: name, error: String(e.message ?? e) }, null, 1));
    console.log(`[${at}/${list.length}] ${name}: FAILED — ${String(e.message ?? e).slice(0, 200)}`);
  } finally {
    await fetch(`${base}/replays/delete?name=${encodeURIComponent(file)}`, { method: "POST" }).catch(() => {});
  }
}
// `--jobs` matches at once, each in its own Chrome; the longest games first, so the last job
// standing is not a thirty-minute one started at the end.
const queue = [...list].sort((a, b) => statSync(join(w3gDir, b)).size - statSync(join(w3gDir, a)).size);
await Promise.all(Array.from({ length: Math.max(1, jobs) }, async () => {
  for (let name; (name = queue.shift()); ) await one(name);
}));
killAll();
process.exit(0);
