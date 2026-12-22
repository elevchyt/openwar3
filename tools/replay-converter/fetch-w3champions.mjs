// Fetch a corpus of W3Champions ladder replays for the .w3g translation layer (issue #459,
// src/w3g/README.md). Nothing it downloads goes in the repository.
//
//   node tools/replay-converter/fetch-w3champions.mjs <out folder> [--per-bucket 60] [--modes 1,2,4]
//   node tools/replay-converter/fetch-w3champions.mjs <out folder> --players "Grubby#1278,LawLiet#3990" [--count 8]
//
// The second form takes ONE PLAYER's most recent finished 1v1 matches instead of a bracket
// sample (`pros/<name>/`): the ladder's top players, whose games are the top difficulty's.
//
// For each game mode it reads W3Champions' public match list, puts every finished match in an
// MMR BUCKET by the mean of its players' MMR before the match, and downloads up to
// `--per-bucket` replays from each bucket — so the corpus spans the ladder rather than being
// whatever was played in the last hour (which is mostly the middle of it).
//
// Each replay lands as `<mode>/<match id>.w3g` with `<match id>.json` beside it: the match as
// W3Champions lists it (players, BattleTags, races, MMR before and after, heroes, winner,
// map, duration). The replay itself holds no MMR, and the AI work wants it per difficulty.
//
// Polite by construction: one request at a time, `DELAY_MS` apart. The replay door allows
// about twenty downloads and then answers 429 for a while, so a 429 backs off — one minute,
// doubling to ten — and the replay is retried rather than skipped. Re-running skips every
// replay already on disk and reuses the match list it saved (`matches-<mode>.json`), so it
// resumes where it stopped.
//
// Endpoints read off w3champions.com's own client (its DownloadReplayIcon component):
//   GET https://website-backend.w3champions.com/api/matches?offset=&pageSize=&gameMode=&gateway=
//   GET https://website-backend.w3champions.com/api/replays/<match id>   (the match's `id`, not its Flo id)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const API = "https://website-backend.w3champions.com/api";
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const DELAY_MS = 2500;
const PAGE = 100;
/** Gateways W3Champions lists: 10 Americas, 20 Europe. */
const GATEWAYS = [20, 10];
/** MMR bucket edges, ours: low ladder, the middle, and the top. */
const EDGES = [1200, 1400, 1600, 1800, 2000, 2200];
const MODE_NAMES = { 1: "1v1", 2: "2v2", 4: "4v4", 5: "ffa", 6: "2v2at" };

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i < 0 ? dflt : args.splice(i, 2)[1];
};
const perBucket = Number(opt("--per-bucket", 60));
const modes = String(opt("--modes", "1")).split(",").map(Number);
const pagesPerGateway = Number(opt("--pages", 15));
const players = opt("--players", "");
const count = Number(opt("--count", 8));
const out = args[0];
if (!out) {
  console.error("usage: node tools/replay-converter/fetch-w3champions.mjs <out folder> [--per-bucket 60] [--modes 1,2,4] [--pages 15]");
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, binary) {
  let wait = 60_000;
  for (let attempt = 0; attempt < 20; attempt++) {
    await sleep(DELAY_MS);
    let res;
    try {
      res = await fetch(url, { headers: { "user-agent": UA } });
    } catch (e) {
      console.log(`  ${e.message} — retrying`);
      await sleep(10_000);
      continue;
    }
    if (res.status === 429) {
      process.stdout.write(`  429 — waiting ${wait / 60_000} min\n`);
      await sleep(wait);
      wait = Math.min(wait * 2, 600_000);
      continue;
    }
    if (!res.ok) return { status: res.status };
    if (!binary) return { status: res.status, json: await res.json() };
    const type = res.headers.get("content-type") ?? "";
    if (type.includes("json")) return { status: 422 };
    return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) };
  }
  return { status: 429 };
}

function bucketOf(match) {
  const mmrs = match.teams.flatMap((t) => t.players.map((p) => p.oldMmr)).filter((m) => typeof m === "number");
  if (!mmrs.length) return -1;
  const mean = mmrs.reduce((a, b) => a + b, 0) / mmrs.length;
  let b = 0;
  while (b < EDGES.length && mean >= EDGES[b]) b++;
  return b;
}
const bucketName = (b) => (b === 0 ? `<${EDGES[0]}` : b === EDGES.length ? `${EDGES.at(-1)}+` : `${EDGES[b - 1]}-${EDGES[b]}`);

/** Download one match's replay and its record into `dir`; false when the door had none. */
async function save(dir, m) {
  const file = join(dir, `${m.id}.w3g`);
  if (existsSync(file)) return true;
  const r = await get(`${API}/replays/${m.id}`, true);
  if (!r.bytes) return false;
  writeFileSync(file, r.bytes);
  writeFileSync(join(dir, `${m.id}.json`), JSON.stringify(m, null, 1));
  return true;
}

for (const tag of players ? players.split(",") : []) {
  const dir = join(out, "pros", tag.split("#")[0]);
  mkdirSync(dir, { recursive: true });
  let got = 0;
  // The newest season first: its matches are on the map pool the launcher has now.
  for (const season of [25, 24]) {
    for (const gateway of GATEWAYS) {
      if (got >= count) break;
      const r = await get(`${API}/matches/search?playerId=${encodeURIComponent(tag)}&gateway=${gateway}&offset=0&pageSize=50&season=${season}&gameMode=1`);
      for (const m of r.json?.matches ?? []) {
        if (got >= count) break;
        if (!m.endTime || m.durationInSeconds < 300) continue; // a real game, not an early leave
        if (await save(dir, m)) got++;
        process.stdout.write(`\r${tag}: ${got}/${count}`);
      }
    }
  }
  process.stdout.write(`\r${tag}: ${got}/${count}\n`);
}

for (const mode of players ? [] : modes) {
  const dir = join(out, MODE_NAMES[mode] ?? `mode${mode}`);
  mkdirSync(dir, { recursive: true });
  const buckets = new Map();
  const listFile = join(out, `matches-${MODE_NAMES[mode] ?? mode}.json`);
  const listed = existsSync(listFile) ? JSON.parse(readFileSync(listFile, "utf8")) : [];
  const add = (m) => {
    if (!m.endTime || m.durationInSeconds < 120) return; // unfinished, or a leave in the first minutes
    const b = bucketOf(m);
    if (b < 0) return;
    if (!buckets.has(b)) buckets.set(b, []);
    buckets.get(b).push(m);
  };
  for (const m of listed) add(m);
  if (listed.length) console.log(`${MODE_NAMES[mode]}: ${listed.length} matches from ${listFile}`);
  for (const gateway of listed.length ? [] : GATEWAYS) {
    for (let page = 0; page < pagesPerGateway; page++) {
      const r = await get(`${API}/matches?offset=${page * PAGE}&pageSize=${PAGE}&gameMode=${mode}&gateway=${gateway}`);
      const list = r.json?.matches ?? [];
      for (const m of list) {
        listed.push(m);
        add(m);
      }
      process.stdout.write(`\r${MODE_NAMES[mode]} gateway ${gateway}: page ${page + 1}/${pagesPerGateway}, ${[...buckets.values()].reduce((n, l) => n + l.length, 0)} matches listed`);
      if (list.length < PAGE) break;
    }
    process.stdout.write("\n");
  }
  writeFileSync(listFile, JSON.stringify(listed));
  for (const b of [...buckets.keys()].sort((x, y) => x - y)) {
    const list = buckets.get(b);
    // Spread the pick over the whole list rather than taking its newest end.
    const step = Math.max(1, list.length / perBucket);
    const pick = [];
    for (let i = 0; i < list.length && pick.length < perBucket; i += step) pick.push(list[Math.floor(i)]);
    let got = 0;
    let skipped = 0;
    for (const m of pick) {
      const file = join(dir, `${m.id}.w3g`);
      if (existsSync(file)) {
        got++;
        continue;
      }
      const r = await get(`${API}/replays/${m.id}`, true);
      if (!r.bytes) {
        skipped++;
        continue;
      }
      writeFileSync(file, r.bytes);
      writeFileSync(join(dir, `${m.id}.json`), JSON.stringify(m, null, 1));
      got++;
      process.stdout.write(`\r${MODE_NAMES[mode]} MMR ${bucketName(b)}: ${got}/${pick.length} (${skipped} unavailable)`);
    }
    process.stdout.write(`\r${MODE_NAMES[mode]} MMR ${bucketName(b)}: ${got}/${pick.length} (${skipped} unavailable) of ${list.length} listed\n`);
  }
}
