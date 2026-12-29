// REPLAY KEYFRAMES (issue #454, src/game/replayKeyframes.ts): a seek BACK loads the nearest save
// point the replay took of itself and races only the rest.
//
// A match is recorded headlessly (the round-trip test's fixture: two squads under a seeded stream
// of orders), then played back while keyframes are taken the way the scene takes them — the
// whole world through the save codec and real JSON, at the end of a step, never with a path
// search in flight. Each keyframe is then loaded into an EMPTY world (a load's own construction),
// the player is moved to the step after it (`ReplayPlayer.seek`), and the match is played on to
// its end: every state check after the load must pass and the world must end where the recording
// did. The comparison has to be able to bite, so a load whose player is seeked wrong must part.
// A seek back is loaded IN PLACE in the game (MapViewerScene.loadKeyframeInPlace), over the
// match as it stands LATER — more units, others dead, its own clocks and streams — so every
// keyframe is loaded over the match's last step as well, and must play on exactly the same.
//
// The store's own rules are pinned too: one keyframe per slot, the nearest one at or before a
// step, and a budget that widens the spacing rather than losing the early keyframes.
//
// Run: pnpm sim:test

const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { SimWorld } = B("sim", "world.js");
const { PathingGrid } = B("sim", "pathing.js");
const { Authority } = B("game", "authority.js");
const { ReplayRecorder, ReplayPlayer, decodeReplay, REPLAY_FORMAT } = B("game", "replay.js");
const { ReplayKeyframes } = B("game", "replayKeyframes.js");
const { stateHash, stateDump, diffDumps } = B("game", "replayHash.js");
const { encodeGraph, decodeGraph } = B("game", "save", "graph.js");
const { registerSaveClasses } = B("game", "save", "classes.js");

registerSaveClasses();

let failures = 0;
const check = (label, cond, detail) => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}`);
  if (!cond) {
    failures++;
    if (detail !== undefined) console.log(`        ${detail}`);
  }
};

const SIM_DT = 1 / 20; // game/simRate.ts MATCH_HZ
const PRE = 1; // game/replay.ts Phase.Pre — a const enum, so its value is restated here
const STEPS = 3600;
const CHECK_EVERY = 30;
const KEY_EVERY = 600;

const WEAPON = () => ({
  enabled: true, targets: ["ground", "air", "structure"], ranged: false,
  damage: 12, baseDamage: 12, dice: 1, baseDice: 1, sides: 6,
  cooldown: 1.2, baseCooldown: 1.2, range: 90, baseRange: 90, rangeBuffer: 250,
  damagePoint: 0.4, baseDamagePoint: 0.4, backswing: 0.3, baseBackswing: 0.3,
  spillDist: 0, spillRadius: 0, baseSpillDist: 0, baseSpillRadius: 0, damageLoss: 0,
  acquire: 500, attackType: "normal", missileArt: "", missileSpeed: 0,
  launchX: 0, launchY: 0, launchZ: 0, impactZ: 0,
});

function grid() {
  const W = 64, H = 64;
  return new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [-(W * 32) / 2, -(H * 32) / 2]);
}

function addUnit(w, id, owner, x, y) {
  const weapons = [WEAPON()];
  w.add({
    id, owner, team: owner, typeId: "hfoo", x, y, facing: 0,
    hp: 420, maxHp: 420, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0.25,
    speed: 270, turnRate: 6, radius: 16, scale: 1,
    armor: 2, armorType: "medium", defUp: 0,
    sightDay: 3000, sightNight: 3000,
    flying: false, mechanical: false, invulnerable: false, race: "human",
    isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0,
    upgrades: [], moveType: "foot", collisionSize: 16,
    canFlee: true, targetedAs: "ground", deathTime: 2, name: "Footman",
    worker: null, depotGold: false, depotLumber: false,
    castPoint: 0, castBackswing: 0,
    weapons, oldWeapons: weapons,
  });
}

/** A world as the match builds it; `empty` is the one a load writes into. */
function world(seed, empty = false) {
  const w = new SimWorld(grid(), seed);
  if (!empty) {
    for (let i = 0; i < 6; i++) {
      addUnit(w, 1 + i, 0, -600, -250 + i * 100);
      addUnit(w, 11 + i, 1, 600, -250 + i * 100);
    }
    w.initStash(0, 500, 150);
    w.initStash(1, 500, 150);
  }
  const stub = { get: () => undefined };
  return { w, auth: new Authority(w, stub, stub, stub, stub) };
}

function stream(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The players' orders for one step, off a stream of their own. */
function orders(rnd, w) {
  const out = [];
  if (rnd() > 0.08) return out;
  const ids = [...w.units.keys()].sort((a, b) => a - b);
  for (let i = 0; i < 2 && ids.length; i++) {
    const unitId = ids[Math.floor(rnd() * ids.length)];
    const owner = w.units.get(unitId).owner;
    const foes = ids.filter((id) => w.units.get(id).owner !== owner);
    const x = Math.round((rnd() - 0.5) * 1400), y = Math.round((rnd() - 0.5) * 1000);
    const roll = rnd();
    const order = roll < 0.5 && foes.length ? { kind: "attack", targetId: foes[Math.floor(rnd() * foes.length)] }
      : roll < 0.7 ? { kind: "attackmove", x, y } : roll < 0.9 ? { kind: "move", x, y } : { kind: "hold" };
    out.push([owner, { c: "order", unitId, order, queued: false }]);
  }
  return out;
}

const HEADER = {
  format: REPLAY_FORMAT, version: "test", recordedAt: "2026-01-01T00:00:00.000Z",
  map: { path: "test.w3x", name: "Test", hash: "0", size: 0 },
  config: { seed: 7 }, seats: [], localPlayer: 0, observer: false, edition: "tft", patch: "test",
};

(async () => {
  // ---- the store's rules ---------------------------------------------------------------------
  {
    const k = new ReplayKeyframes({}, 1000, 100);
    check("nothing is due in the first slot (the map's own start)", !k.due(0) && !k.due(99) && k.due(100));
    k.add(130, "x".repeat(100));
    check("…one keyframe per slot", !k.due(150) && !k.due(199) && k.due(200));
    for (const t of [200, 300, 400, 500, 600, 700, 800, 900, 1000]) k.add(t, "x".repeat(100));
    check("nearest is the latest at or before the step", k.nearest(650)?.t === 600 && k.nearest(130)?.t === 130 && k.nearest(129) === null);
    k.add(1100, "x".repeat(100)); // 1100 characters: over the budget
    const st = k.stats;
    check(`over the budget the spacing doubles (${st.every}) and the bytes fit (${st.bytes})`, st.every === 200 && st.bytes <= 1000, JSON.stringify(st));
    check("…keeping keyframes all the way back", st.steps[0] === 130 && k.nearest(450)?.t === 400, JSON.stringify(st.steps));
  }

  // ---- record --------------------------------------------------------------------------------
  const a = world(7);
  let t = 0;
  const rec = new ReplayRecorder(structuredClone(HEADER), () => ({ t, ph: PRE }));
  a.auth.onCommand = (player, cmd) => {
    const e = rec.push({ k: "cmd", p: player, cmd });
    return (took) => { if (!took) e.no = 1; };
  };
  const rnd = stream(4321);
  for (t = 1; t <= STEPS; t++) {
    for (const [player, cmd] of orders(rnd, a.w)) a.auth.execute(player, cmd);
    a.w.tick(SIM_DT);
    if (t % CHECK_EVERY === 0) rec.check(t, stateHash(a.w), stateDump(a.w));
  }
  rec.end({ ticks: STEPS, results: [] });
  const finalA = stateDump(a.w);
  const replay = await decodeReplay(await rec.finish());
  const hurt = [...a.w.units.values()].filter((u) => u.hp < 420).length + (12 - a.w.units.size);
  check(`the recorded match was played (${replay.events.length} inputs, ${hurt} of 12 hurt or dead)`, replay.events.length > 50 && hurt >= 2);

  // ---- play it back, taking keyframes ---------------------------------------------------------
  const keys = new ReplayKeyframes(replay, Infinity, KEY_EVERY);
  {
    const b = world(7);
    const player = new ReplayPlayer(replay);
    for (let s = 1; s <= STEPS; s++) {
      for (const e of player.take(s, PRE)) if (e.k === "cmd") b.auth.execute(e.p, e.cmd);
      b.w.tick(SIM_DT);
      if (s % CHECK_EVERY === 0) player.verify(s, () => stateHash(b.w));
      // The end of step s, as MapViewerScene.replayKeyframe takes it.
      if (keys.due(s) && !b.w.pathSearchInFlight) keys.add(s, JSON.stringify({ state: encodeGraph({ sim: b.w, auth: b.auth }) }));
    }
    check(`played back clean while taking ${keys.stats.count} keyframes`, player.divergedAt === null && keys.stats.count === STEPS / KEY_EVERY,
      `diverged at ${player.divergedAt}, ${JSON.stringify(keys.stats.steps)}`);
  }

  // ---- seek back: load the nearest keyframe, play on ------------------------------------------
  /** The match as it stands at its last step: what an in-place load is written over. */
  const atEnd = () => {
    const m = world(7);
    const player = new ReplayPlayer(replay);
    for (let s = 1; s <= STEPS; s++) {
      for (const e of player.take(s, PRE)) if (e.k === "cmd") m.auth.execute(e.p, e.cmd);
      m.w.tick(SIM_DT);
    }
    return m;
  };
  /** Load keyframe `k` into an empty world (or over `over`), seek the player to `from`, play to the end. */
  const playFrom = (k, from, over) => {
    const m = over ?? world(7, true);
    const report = { lost: [], missingExternals: [] };
    decodeGraph(JSON.parse(k.json).state, { sim: m.w, auth: m.auth }, {}, report);
    const player = new ReplayPlayer(replay);
    player.seek(from);
    let passed = 0;
    for (let s = k.t + 1; s <= STEPS; s++) {
      for (const e of player.take(s, PRE)) if (e.k === "cmd") m.auth.execute(e.p, e.cmd);
      m.w.tick(SIM_DT);
      if (s % CHECK_EVERY === 0 && player.verify(s, () => stateHash(m.w))) passed++;
    }
    return { m, player, passed, report };
  };
  for (const target of [700, 1900, 3000, 3599]) {
    const k = keys.nearest(target);
    const r = playFrom(k, k.t + 1);
    const due = Math.floor(STEPS / CHECK_EVERY) - Math.floor(k.t / CHECK_EVERY);
    check(`seek to ${target}: loaded the keyframe at ${k.t}, all ${due} checks after it pass, ends where the recording did`,
      r.player.divergedAt === null && r.passed === due && diffDumps(finalA, stateDump(r.m.w)).length === 0 && r.player.done && !r.report.lost.length,
      `parted at ${r.player.divergedAt}, ${r.passed}/${due} passed, ${diffDumps(finalA, stateDump(r.m.w)).slice(0, 2).join(" | ")}`);
    // …and IN PLACE: over the match at its end, where some of the keyframe's units are dead and
    // every stream and clock has run on.
    const over = atEnd();
    const unitsBefore = over.w.units.size;
    const p = playFrom(k, k.t + 1, over);
    check(`…and loaded in place over the match's end (${unitsBefore} units standing there), the same match to the end`,
      p.player.divergedAt === null && p.passed === due && diffDumps(finalA, stateDump(p.m.w)).length === 0 && p.player.done && !p.report.lost.length,
      `parted at ${p.player.divergedAt}, ${p.passed}/${due} passed, ${diffDumps(finalA, stateDump(p.m.w)).slice(0, 2).join(" | ")}`);
  }
  // …and it can bite: the inputs from one step off the keyframe part the match. A keyframe is
  // chosen whose next input is on the very step after it, so skipping it or doubling the one
  // before it changes the world.
  {
    const k = keys.nearest(1900);
    const nextInput = replay.events.find((e) => e.t > k.t).t;
    const late = playFrom(k, nextInput + 1);
    check("with the player seeked PAST an input, the checks fail", late.player.divergedAt !== null);
    // (Seeking back by ONE input proves nothing: an order given again is often the order the
    // unit already holds. Handing back every input before the keyframe again cannot be.)
    // (From the first keyframe, with everybody still on the march: a unit already in its fight
    // takes an attack-move again without changing anything, SimWorld.issueAttackMove.)
    const early = playFrom(keys.nearest(700), 0);
    check("with the player not seeked at all, the checks fail", early.player.divergedAt !== null);
  }

  console.log(failures ? `\n${failures} failure(s)` : "\nreplay keyframes: all checks pass");
  process.exit(failures ? 1 : 0);
})();
