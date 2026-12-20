// The real game's own Observer API, read from Linux (docs/w3ga.md).
//
// Reforged (1.32+) publishes what an observer overlay shows — every seat's bank, its heroes with
// their abilities and belt, its units counted by kind, its buildings, research, queues and items,
// the shops' stock — into a named shared section, `War3StatsObserverSharedMemory`, and refreshes
// it while a match or a REPLAY runs. Nothing in the map is touched to get it, which is the whole
// point: an observer SCRIPT in the map made the replay play a different game (the script's
// triggers and timers take object ids, so every unit made afterwards is a different object than
// the replay's orders name — docs/w3ga.md "Why not a map script").
//
// Under Proton the section is a memfd the WINESERVER holds open, so a Linux process of the same
// user reads it as `/proc/<wineserver>/fd/<n>` — no Windows program, no compiler. It is found by
// its SIZE (the layout below, rounded up to a page) and its name `wine-mapping`.
//
// The layout is the community's reading of it (the `warcraft3-stats-observer` crate, MIT; the
// `war3structs` Python package), checked here against a live 3.0.1 client: every struct PACKED,
// strings fixed-width and NUL-padded. Offset 4 is the refresh rate in WALL milliseconds: 0 is
// off (the game's own value until a reader asks), and the client raises anything below 200 to 200.
const { openSync, readSync, writeSync, closeSync, readdirSync, readlinkSync, statSync } = require("node:fs");

const SIZE = 181219642;
const PAGE_SIZE = Math.ceil(SIZE / 4096) * 4096;

const GAME = 8; // ObserverGame: in_game u8, clock_ms u32, active_player_count u8, game_name[256], map_name[256]
const PLAYERS = 526;
const PLAYER = 6416738;
const MAX_PLAYERS = 28;
const SHOP_COUNT = PLAYERS + MAX_PLAYERS * PLAYER;
const SHOPS = SHOP_COUNT + 4;
const SHOP = 1552;

// Inside a PlayerInfo: each list is a u32 count and then 999 fixed records.
const P = {
  name: 0, race: 37, id: 38, team: 39, color: 40, type: 41, handicap: 42, result: 46, slotState: 47,
  apm: 49, gold: 57, goldMined: 61, goldUpkeep: 65, goldTax: 69, lumber: 73, lumberMined: 77,
  lumberUpkeep: 81, lumberTax: 85, foodCap: 89, foodUsed: 93,
  heroes: 97, structures: 5414681, upgrades: 5626473, units: 5842261, queue: 6072035, items: 6280830,
};
const HERO = 5420, STRUCTURE = 212, UPGRADE = 216, UNIT = 230, QUEUE = 209, ITEM = 136;
const ABILITY = 161, HERO_ITEM = 212, GOOD = 120;

/** The wineserver's fd for the section, or null: `/proc/<pid>/fd/<n>`. */
function findSection() {
  for (const pid of readdirSync("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    let fds;
    try {
      fds = readdirSync(`/proc/${pid}/fd`);
    } catch {
      continue;
    }
    for (const fd of fds) {
      const path = `/proc/${pid}/fd/${fd}`;
      try {
        if (!readlinkSync(path).includes("wine-mapping")) continue;
        if (statSync(path).size === PAGE_SIZE) return path;
      } catch {
        // gone, or not ours
      }
    }
  }
  return null;
}

class Section {
  constructor(path) {
    this.path = path;
    this.fd = openSync(path, "r+");
  }
  bytes(at, n) {
    const b = Buffer.alloc(n);
    readSync(this.fd, b, 0, n, at);
    return b;
  }
  u32(at) {
    return this.bytes(at, 4).readUInt32LE(0);
  }
  /** Ask the game to refresh every `ms` wall milliseconds (0 stops it); answers what it took. */
  setRefresh(ms) {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(ms, 0);
    writeSync(this.fd, b, 0, 4, 4);
  }
  refresh() {
    return this.u32(4);
  }
  /** The match: is one running, its clock, and how many seats the list holds. */
  game() {
    const b = this.bytes(GAME, 518);
    return { inGame: b[0] !== 0, clockMs: b.readUInt32LE(1), players: b[5], name: str(b, 6, 256), map: str(b, 262, 256) };
  }
  clock() {
    return this.bytes(GAME + 1, 4).readUInt32LE(0);
  }
  close() {
    closeSync(this.fd);
  }
  /** Everything the API holds about the match now, as plain data. */
  read() {
    const game = this.game();
    const players = [];
    for (let i = 0; i < Math.min(game.players, MAX_PLAYERS); i++) players.push(this.player(PLAYERS + i * PLAYER));
    const shopCount = Math.min(this.u32(SHOP_COUNT), 999);
    const shops = [];
    if (shopCount) {
      const b = this.bytes(SHOPS, shopCount * SHOP);
      for (let i = 0; i < shopCount; i++) shops.push(shop(b, i * SHOP));
    }
    return { game, players, shops };
  }
  player(at) {
    const h = this.bytes(at, 101);
    const p = {
      name: str(h, P.name, 36), race: h[P.race], id: h[P.id], team: h[P.team], color: h[P.color], type: h[P.type],
      handicap: h.readUInt32LE(P.handicap), result: h[P.result], slotState: h[P.slotState], apm: h.readUInt32LE(P.apm),
      gold: h.readUInt32LE(P.gold), goldMined: h.readUInt32LE(P.goldMined), goldUpkeep: h.readUInt32LE(P.goldUpkeep),
      goldTax: h.readUInt32LE(P.goldTax), lumber: h.readUInt32LE(P.lumber), lumberMined: h.readUInt32LE(P.lumberMined),
      lumberUpkeep: h.readUInt32LE(P.lumberUpkeep), lumberTax: h.readUInt32LE(P.lumberTax),
      foodCap: h.readUInt32LE(P.foodCap), foodUsed: h.readUInt32LE(P.foodUsed),
    };
    p.heroes = this.list(at + P.heroes, HERO, hero);
    p.structures = this.list(at + P.structures, STRUCTURE, (b, o) => ({ type: b.readUInt32LE(o), built: b.readUInt32LE(o + 104), upgrade: b.readUInt32LE(o + 108) }));
    p.upgrades = this.list(at + P.upgrades, UPGRADE, (b, o) => ({ type: b.readUInt32LE(o), level: b.readUInt32LE(o + 104), max: b.readUInt32LE(o + 108), progress: b.readUInt32LE(o + 112) }));
    p.units = this.list(at + P.units, UNIT, (b, o) => ({
      type: b.readUInt32LE(o), owner: b.readUInt32LE(o + 104), alive: b.readUInt32LE(o + 108), total: b.readUInt32LE(o + 112),
      dealt: b.readUInt32LE(o + 218), taken: b.readUInt32LE(o + 222), healed: b.readUInt32LE(o + 226),
    }));
    p.queue = this.list(at + P.queue, QUEUE, (b, o) => ({ type: b.readUInt32LE(o), progress: b.readUInt32LE(o + 104), kind: b[o + 108] }));
    p.items = this.list(at + P.items, ITEM, (b, o) => ({
      type: b.readUInt32LE(o), level: b.readUInt32LE(o + 104), collected: b.readUInt32LE(o + 108), purchased: b.readUInt32LE(o + 112),
      sold: b.readUInt32LE(o + 116), used: b.readUInt32LE(o + 120), destroyed: b.readUInt32LE(o + 124),
      dealt: b.readUInt32LE(o + 128), healed: b.readUInt32LE(o + 132),
    }));
    return p;
  }
  list(at, size, decode) {
    const n = Math.min(this.u32(at), 999);
    if (!n) return [];
    const b = this.bytes(at + 4, n * size);
    const out = [];
    for (let i = 0; i < n; i++) out.push(decode(b, i * size));
    return out;
  }
}

function str(b, at, n) {
  const end = b.indexOf(0, at);
  return b.toString("utf8", at, end < 0 || end > at + n ? at + n : end);
}

function hero(b, o) {
  const u = (k) => b.readUInt32LE(o + k);
  const abilities = [];
  for (let i = 0; i < Math.min(u(276), 24); i++) {
    const a = o + 280 + i * ABILITY;
    abilities.push({
      type: b.readUInt32LE(a), cooldown: b.readFloatLE(a + 40), remaining: b.readFloatLE(a + 44), level: b.readUInt32LE(a + 48),
      hero: b[a + 152] !== 0, dealt: b.readUInt32LE(a + 153), healed: b.readUInt32LE(a + 157),
    });
  }
  const items = [];
  for (let i = 0; i < Math.min(u(4144), 6); i++) {
    const it = o + 4148 + i * HERO_ITEM;
    items.push({ type: b.readUInt32LE(it), slot: b.readUInt32LE(it + 104), charges: b.readUInt32LE(it + 108) });
  }
  return {
    type: u(0), level: u(204), xp: u(208), hp: u(216), maxHp: u(220), mana: u(224), maxMana: u(228),
    dealt: u(232), taken: u(236), selfDamage: u(240), pick: u(244), healed: u(248), deaths: u(252),
    kills: u(256), selfKills: u(260), heroKills: u(264), buildingKills: u(268), aliveMs: u(272), abilities, items,
  };
}

function shop(b, o) {
  const goods = [];
  for (let i = 0; i < Math.min(b.readUInt32LE(o + 108), 12); i++) {
    const g = o + 112 + i * GOOD;
    goods.push({ type: b.readUInt32LE(g), stock: b.readUInt32LE(g + 104), max: b.readUInt32LE(g + 108), cooldown: b.readFloatLE(g + 112), remaining: b.readFloatLE(g + 116) });
  }
  return { type: b.readUInt32LE(o), owner: b.readUInt32LE(o + 104), goods };
}

module.exports = { findSection, Section, SIZE, PAGE_SIZE };

if (require.main === module) {
  // `node tools/replay-converter/observe.cjs` — what the API holds right now, for reading by eye.
  const path = findSection();
  if (!path) {
    console.error("no Observer API section: is Warcraft III (Reforged) running under Wine/Proton?");
    process.exit(1);
  }
  const s = new Section(path);
  if (process.argv.includes("--on")) s.setRefresh(200);
  console.log(JSON.stringify({ section: path, refresh: s.refresh(), ...s.read() }, null, 1).slice(0, 20000));
}
