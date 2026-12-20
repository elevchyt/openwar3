// Convert a Warcraft III replay into an OpenWar3 replay (README.md here, docs/w3ga.md).
//
//   node tools/replay-converter/convert.mjs <replay.w3g> [--out replay.o3r] [--speed 40] [--port 5199]
//
// The re-enactment runs in the game itself (src/w3g/): a dev server of its own serves the
// replay's folder, a headless Chrome opens `?dev&w3g=<name>`, the driver hands the match every
// order of the original players, and — when `<replay>.w3ga` lies beside the `.w3g` — the steerer
// holds the match to the original's state (src/w3g/steer.ts). The match's own recorder is what
// writes the `.o3r`, so the file is an ordinary OpenWar3 replay: it plays back without the
// `.w3g`, the `.w3ga` or this tool.
//
// Needs: the game install at `Warcraft III/` (or wherever the dev server mounts it from), the
// replay's MAP under its `Maps\` by the replay's file name (a W3Champions map in
// `Maps\W3Champions\`), and `google-chrome`. Both the browser and the server are this tool's
// own and are torn down when it ends, whatever happens.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i < 0 ? fallback : args.splice(i, 2)[1];
};
const out = flag("--out", undefined);
// Ours: the Sim Speed the match is raced at (the cheat's factor; 100 is its ceiling). A frame
// still steps at most `BOOST_FRAME_MS` of sim, so past what the machine can do it changes nothing.
const speed = Number(flag("--speed", "40"));
const port = Number(flag("--port", "5199"));
const timeoutMin = Number(flag("--timeout", "90"));
// Play the written `.o3r` back and compare its state checks (on by default; `--no-verify`).
const verify = !args.includes("--no-verify");
if (!verify) args.splice(args.indexOf("--no-verify"), 1);
// For testing the converter: `--no-steer` ignores a `.w3ga` beside the replay, `--until <s>`
// ends the conversion at that game second instead of where the original ended.
const noSteer = args.includes("--no-steer");
if (noSteer) args.splice(args.indexOf("--no-steer"), 1);
const until = Number(flag("--until", "0"));
const [input] = args;
if (!input || !input.toLowerCase().endsWith(".w3g")) {
  console.error("usage: node tools/replay-converter/convert.mjs <replay.w3g> [--out replay.o3r] [--speed 40] [--port 5199] [--timeout 90]");
  process.exit(2);
}
const replay = resolve(input);
const w3ga = replay.replace(/\.w3g$/i, ".w3ga");
const target = resolve(out ?? replay.replace(/\.w3g$/i, ".o3r"));

// The replay (and its state track) in a folder of their own, which is all the server serves.
const work = mkdtempSync(join(tmpdir(), "ow3-convert-"));
const name = basename(replay);
copyFileSync(replay, join(work, name));
const steered = !noSteer && existsSync(w3ga);
if (steered) copyFileSync(w3ga, join(work, name.replace(/\.w3g$/i, ".w3ga")));
console.log(`${name}${steered ? " + its .w3ga (steered)" : " (no .w3ga beside it: re-enacted, not steered)"}`);

const kids = [];
const dirs = [work];
const cleanup = () => {
  for (const k of kids) {
    try {
      process.kill(-k.pid, "SIGKILL"); // the whole group: Chrome leaves a zygote and a GPU process
    } catch {}
  }
  // After the kill: a live Chrome is still writing its profile.
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
};
process.on("exit", cleanup);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(130));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(what, test, ms, every = 500) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await test().catch(() => null);
    if (v) return v;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(every);
  }
}

// 1. The dev server, on the replay's folder — the repo's own config with no hot reload and no
// watcher, so an edit to the source while a conversion runs cannot reload the match under it.
const config = join(work, "vite.convert.config.mjs");
writeFileSync(config, `import base from ${JSON.stringify(join(ROOT, "vite.config.ts"))};
export default { ...base, server: { ...base.server, hmr: false, watch: { ignored: ["**/*"] } } };
`);
const server = spawn("nice", ["-n", "19", "node", join(ROOT, "node_modules/vite/bin/vite.js"), "--config", config, "--port", String(port), "--strictPort"], {
  cwd: ROOT,
  env: { ...process.env, OPENWAR3_W3G: work },
  detached: true,
  stdio: "ignore",
});
kids.push(server);
const base = `http://localhost:${port}`;
await waitFor("the dev server", async () => (await fetch(base)).ok, 60000);

// 2. A browser of our own.
const profile = mkdtempSync(join(tmpdir(), "ow3-convert-chrome-"));
dirs.push(profile);
const chrome = spawn("google-chrome", [
  "--headless=new", "--mute-audio", `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--window-size=1024,640",
  "--use-gl=angle", "--use-angle=gl-egl", "--ignore-gpu-blocklist", "--no-first-run", "--no-default-browser-check", "about:blank",
], { detached: true, stdio: ["ignore", "ignore", "pipe"] });
kids.push(chrome);
const wsUrl = await new Promise((res, rej) => {
  let buf = "";
  chrome.stderr.on("data", (d) => {
    buf += d;
    const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
    if (m) res(m[1]);
  });
  setTimeout(() => rej(new Error("Chrome did not start")), 30000);
});
const targets = await (await fetch(wsUrl.replace("ws://", "http://").replace(/\/devtools\/browser.*/, "/json"))).json();
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => ws.once("open", r));
let seq = 0;
const pending = new Map();
ws.on("message", (raw) => {
  const m = JSON.parse(raw);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  } else if (m.method === "Runtime.exceptionThrown") {
    console.warn("[page]", m.params.exceptionDetails?.exception?.description?.split("\n")[0] ?? m.params.exceptionDetails?.text);
  } else if (m.method === "Runtime.consoleAPICalled" && /w3g|replay|steer/i.test(JSON.stringify(m.params.args?.[0]?.value ?? ""))) {
    console.log("[page]", m.params.args.map((a) => a.value).join(" "));
  }
});
const send = (method, params = {}) => new Promise((r) => {
  const id = ++seq;
  pending.set(id, r);
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "page error");
  return r.result?.result?.value;
};
await send("Runtime.enable");
await send("Page.enable");

// The Frozen Throne: a ladder replay is a TFT melee game, whatever the profile last held.
await send("Page.navigate", { url: base });
await sleep(1500);
await evaluate(`localStorage.setItem("openwar3.edition", "tft")`);
await send("Page.navigate", { url: `${base}/?dev&w3g=${encodeURIComponent(name)}` });
console.log("loading the match…");

// 3. Past the loading screen, then race it.
await waitFor("the match", async () => {
  await send("Page.bringToFront");
  return evaluate(`(() => {
    const s = window.openwar3?.mapScene?.();
    if (!s || !window.openwar3.w3gDriver) return false;
    // NOT holdAtStart(false): that steps the world before the match begins (and before the
    // recorder does), so the .o3r would start from a different world. The screen's own key does it.
    window.dispatchEvent(new MouseEvent("mousedown"));
    return !document.body.classList.contains("loading-screen");
  })()`);
}, 10 * 60000, 1000);
await evaluate(`window.openwar3.mapScene().setSpeedBoost(${speed})`);
console.log(`racing at Sim Speed ${speed * 100} %`);

const started = Date.now();
let last = 0;
const status = () => evaluate(`(() => {
  const d = window.openwar3.w3gDriver, s = window.openwar3.mapScene();
  return { done: d.done, t: s.rts.matchSeconds(), stats: d.stats, steer: d.steerer ? d.steerer.stats : null };
})()`);
let st;
for (;;) {
  st = await status();
  if (st.done || (until && st.t >= until)) break;
  if (Date.now() - started > timeoutMin * 60000) throw new Error(`not finished after ${timeoutMin} minutes (at ${Math.round(st.t)} game s)`);
  if (Date.now() - last > 20000) {
    last = Date.now();
    const fixes = st.steer ? Object.values(st.steer).reduce((a, b) => a + b, 0) : 0;
    console.log(`  ${Math.round(st.t)} game s — ${st.stats.issued}/${st.stats.intents} orders issued${st.steer ? `, ${fixes} corrections` : ""}`);
  }
  await sleep(2000);
}
// The leaver's event lands on the step after the driver ends; give it a moment.
await sleep(2000);

// 4. The recording, as the match's own recorder writes it.
const b64 = await evaluate(`(async () => {
  const bytes = await window.openwar3.mapScene().devReplayBytes();
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
})()`);
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, Buffer.from(b64, "base64"));
writeFileSync(target.replace(/\.o3r$/i, "") + ".convert.json", JSON.stringify({ replay: name, steered, gameSeconds: st.t, driver: st.stats, corrections: st.steer }, null, 2));
console.log(`\n${target}: ${Math.round(st.t)} game s, ${(b64.length * 0.75 / 1024).toFixed(0)} KB`);
console.log(`orders: ${st.stats.issued} issued, ${st.stats.refused} refused, ${st.stats.noUnits} with no units, of ${st.stats.intents}`);
if (st.steer) console.log(`corrections: ${Object.entries(st.steer).map(([k, v]) => `${k} ${v}`).join(", ")}`);

// 5. Does it play back? The file goes into the dev server's replay folder under a name of its
// own, is WATCHED from the start, and every state check it carries (one per ten game seconds)
// is compared with the match the playback makes. A converted replay must pass them all, like any.
let playback = null;
if (verify) {
  const key = `convert-${process.pid}.o3r`;
  const added = await (await fetch(`${base}/replays/add?name=${encodeURIComponent(key)}`, { method: "POST", body: Buffer.from(b64, "base64") })).json();
  const stored = added.name ?? key;
  try {
    console.log("\nplaying it back…");
    await send("Page.navigate", { url: `${base}/?dev&replay=${encodeURIComponent(stored)}` });
    await waitFor("the playback", async () => {
      await send("Page.bringToFront");
      return evaluate(`(() => {
        const s = window.openwar3?.mapScene?.();
        if (!s || !s.replayPlayback) return false;
        // NOT holdAtStart(false): that steps the world before the match begins (and before the
        // recorder does), so the .o3r would start from a different world. The screen's own key does it.
        window.dispatchEvent(new MouseEvent("mousedown"));
        return !document.body.classList.contains("loading-screen");
      })()`);
    }, 10 * 60000, 1000);
    await evaluate(`window.openwar3.mapScene().setSpeedBoost(${speed})`);
    const until = Date.now() + timeoutMin * 60000;
    for (;;) {
      playback = await evaluate(`(() => {
        const s = window.openwar3.mapScene(), p = s.replayPlayback;
        return { t: s.simTick - s.replayTick0, last: p.lastTick, checks: p.replay.checks.length, passed: p.nextCheck, parted: p.divergedAt, hz: s.simHz };
      })()`);
      // Every check compared, or it parted. The last check can sit a few steps past the last
      // input, so the end of the inputs is not the end of the checking.
      if (playback.parted !== null || playback.passed >= playback.checks) break;
      if (playback.t >= playback.last + 30 * playback.hz) break; // past the end, and no more come
      if (Date.now() > until) throw new Error("the playback did not finish");
      await sleep(2000);
    }
    const sec = (t) => (t / playback.hz).toFixed(1);
    if (playback.parted !== null) console.log(`PLAYBACK PARTED from the recording at ${sec(playback.parted)} s`);
    else console.log(`playback: ${playback.passed} of ${playback.checks} state checks passed, to ${sec(playback.t)} s`);
  } finally {
    await fetch(`${base}/replays/delete?name=${encodeURIComponent(stored)}`, { method: "POST" }).catch(() => {});
  }
}
writeFileSync(target.replace(/\.o3r$/i, "") + ".convert.json", JSON.stringify({ replay: name, steered, gameSeconds: st.t, driver: st.stats, corrections: st.steer, playback }, null, 2));
ws.close();
process.exit(playback?.parted != null ? 1 : 0);
