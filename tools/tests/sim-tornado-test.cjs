// THE TORNADO (`ntor`, the Naga Sea Witch's `ANto`) — a unit whose three passives are all it
// does (SimWorld.tickTornado, AURA_BUFFS `Aasl`).
//
// Numbers are the live rows (1.30.4 under src/patches/data/1.32.6.json):
//   Atdg  targs structure,enemy   Area1 650   DataA 14 dps · DataB 125 / DataC 100 dps · DataD 0 / DataE 0
//   Atsp  targs ground,enemy      Area1 275   Dur1 12 · HeroDur1 6 · DataA 22 (per-unit cooldown) · DataB 3 (interval)
//   Aasl  targs air,ground,enemy,vuln,invu    Area1 600  DataA -0.6 (move) · DataB 0 (attack)
// Liquipedia's Tornado notes say the same in words: 100/s to buildings under it and 14/s near
// it, a toss every 3 seconds lasting 12, the same unit once every 22 seconds.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failures = 0;
const check = (label, cond, detail = "") => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
};

const DEFS = {
  Atdg: { code: "Atdg", targetFlags: ["structure", "enemy"], levelData: [{ area: 650, duration: 0, heroDuration: 0, data: [14, 125, 100, 0, 0], buffs: ["Btdg"] }] },
  Atsp: { code: "Atsp", targetFlags: ["ground", "enemy"], levelData: [{ area: 275, duration: 12, heroDuration: 6, data: [22, 3], buffs: ["Btsp", "Btsa"] }] },
  Aasl: { code: "Aasl", targetFlags: ["air", "ground", "enemy", "vuln", "invu"], levelData: [{ area: 600, duration: 0, heroDuration: 0, data: [-0.6, 0], buffs: ["Basl"] }] },
  // `[ANto]` Dur1 40 — a CHANNEL of 40 s (Animnames = spell,channel)…
  ANto: { code: "ANto", targetFlags: [], levelData: [{ area: 0, duration: 40, heroDuration: 40, castTime: 0, data: [], buffs: ["BNto"], summon: "ntor" }] },
  // …and a map's copy with Dur1 0, which is no channel at all (channelDuration answers 0).
  A0to: { code: "ANto", targetFlags: [], levelData: [{ area: 0, duration: 0, heroDuration: 0, castTime: 0, data: [], buffs: ["BNto"], summon: "ntor" }] },
};
const CARRIER = { path: "Abilities\\Spells\\Other\\Tornado\\TornadoElementalSmall.mdx", attach: [], carry: ["sprite", "first"] };

const W = 96, H = 96;
const grid = () => new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
function world() {
  const w = new SimWorld(grid(), 7);
  w.abilities = {
    get: (id) => DEFS[id],
    all: () => Object.values(DEFS),
    buffFx: () => [],
    buffCarrier: (id) => (id === "Btsp" ? CARRIER : null),
    buff: () => undefined,
  };
  return w;
}
function addUnit(w, id, team, x, y, over = {}) {
  return w.add({
    id, owner: team, team, typeId: "t" + id, x, y, facing: 0,
    hp: 1000, maxHp: 1000, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 6, radius: 16, scale: 1,
    armor: 0, armorType: "medium", defUp: 0,
    sightDay: 1400, sightNight: 800,
    flying: false, mechanical: false, invulnerable: false, race: "human",
    isBuilding: false, foodCost: 0, goldCost: 0, lumberCost: 0,
    upgrades: [], moveType: "foot", collisionSize: 16,
    canFlee: false, targetedAs: "ground", deathTime: 2, name: "T" + id,
    worker: null, depotGold: false, depotLumber: false, castPoint: 0, castBackswing: 0,
    weapons: [], oldWeapons: [], ...over,
  });
}
const tornadoOf = (w, x, y) => {
  const t = addUnit(w, 1, 0, x, y);
  t.abilities = [
    { id: "Atdg", code: "Atdg", level: 1 },
    { id: "Atsp", code: "Atsp", level: 1 },
    { id: "Aasl", code: "Aasl", level: 1 },
  ];
  return t;
};
const tick = (w, u, secs) => {
  for (let s = 0; s < Math.round(secs * 60); s++) w.tickTornado(u, 1 / 60);
};
const spun = (u) => u.buffs.filter((b) => b.group === "tornadoSpin");

console.log("\nBuilding Damage Aura: 100/s within the medium radius, 14/s out to 650, nothing past it");
{
  const w = world();
  const tor = tornadoOf(w, 1000, 1000);
  const under = addUnit(w, 2, 1, 1060, 1000, { radius: 64 });
  const near = addUnit(w, 3, 1, 1400, 1000, { radius: 64 });
  const far = addUnit(w, 4, 1, 1800, 1000, { radius: 64 });
  const ours = addUnit(w, 5, 0, 1060, 1060, { radius: 64 });
  for (const b of [under, near, far, ours]) b.building = { constructionLeft: 0, buildTimeTotal: 1, queue: [] };
  tick(w, tor, 1.001);
  check("a building under it loses DataC (100) a second", under.hp === 900, `hp ${under.hp}`);
  check("one in its vicinity loses DataA (14)", near.hp === 986, `hp ${near.hp}`);
  check("one past Area1 (650) loses nothing", far.hp === 1000, `hp ${far.hp}`);
  check("its OWNER's building loses nothing", ours.hp === 1000, `hp ${ours.hp}`);
}

console.log("\nTornado Spin: one enemy ground unit every 3 s, never the same one within 22 s");
{
  const w = world();
  const tor = tornadoOf(w, 1000, 1000);
  const a = addUnit(w, 2, 1, 1100, 1000);
  const b = addUnit(w, 3, 1, 1000, 1120);
  const hero = addUnit(w, 4, 1, 900, 1000, { isHero: true });
  const flyer = addUnit(w, 5, 1, 1050, 1050, { flying: true, targetedAs: "air" });
  const ally = addUnit(w, 6, 0, 1080, 980);
  const outside = addUnit(w, 7, 1, 1500, 1000);
  const ground = [a, b, hero];
  tick(w, tor, 2.9);
  check("nobody is tossed before the interval has run", ground.every((u) => !spun(u).length));
  tick(w, tor, 0.2);
  const first = ground.filter((u) => spun(u).length);
  check("at 3 s exactly one is tossed", first.length === 1, `${first.length}`);
  const v = first[0];
  check("…as a Cyclone: stunned and untouchable", spun(v).map((x) => x.kind).sort().join() === "invuln,stun", JSON.stringify(spun(v).map((x) => x.kind)));
  check("…for Dur1 (12), or HeroDur1 (6) on a hero", Math.abs(spun(v)[0].timeLeft - (v.isHero ? 6 : 12)) < 0.2, `${spun(v)[0].timeLeft}`);
  check("…wearing the buff row's carrier", spun(v).some((x) => x.fx?.[0]?.path === CARRIER.path && x.fx[0].carry));
  check("…and the Btsp row, for its Status icon", spun(v).every((x) => x.buffId === "Btsp"));
  check("…and may not be caught again for DataA (22) seconds", Math.abs(v.spinCooldown - 22) < 0.2, `${v.spinCooldown}`);
  tick(w, tor, 3);
  const second = ground.filter((u) => u !== v && spun(u).length);
  check("three seconds later a DIFFERENT unit is tossed", second.length === 1, `${second.length}`);
  tick(w, tor, 3.05);
  check("…and the third is the last one left", ground.every((u) => spun(u).length));
  check("a flyer is never caught (targs ground)", !spun(flyer).length);
  check("nor one of the Tornado's own side", !spun(ally).length);
  check("nor anybody outside Area1 (275)", !spun(outside).length);
}

console.log("\nan empty tornado catches the first unit to walk in AT ONCE, not on the next beat");
{
  const w = world();
  const tor = tornadoOf(w, 1000, 1000);
  tick(w, tor, 7);
  const late = addUnit(w, 2, 1, 1100, 1000);
  tick(w, tor, 1 / 60);
  check("caught the tick it arrived", spun(late).length === 2);
}

console.log("\nSlow Aura: the row writes the reduction negative, it lands as a 60% slow on enemies");
{
  const w = world();
  const tor = tornadoOf(w, 1000, 1000);
  const foe = addUnit(w, 2, 1, 1400, 1000);
  const bat = addUnit(w, 3, 1, 1300, 1000, { flying: true, targetedAs: "air" });
  const ally = addUnit(w, 4, 0, 1100, 1000);
  w.applyAuras();
  const slow = (u) => u.buffs.find((b) => b.kind === "slow");
  check("an enemy inside 600 is slowed by 0.6", slow(foe)?.value === 0.6, JSON.stringify(slow(foe)));
  check("…a flyer too (targs air)", slow(bat)?.value === 0.6);
  check("…never the Tornado's own side", !slow(ally));
  void tor;
}

console.log("\nthe Tornado stands only while its caster CHANNELS it (\"the spell must be maintained\")");
{
  // A Sea Witch mid-channel, as tickCast leaves her: ordered to cast, the effect fired, 30 s left.
  const setup = (abilityId = "ANto") => {
    const w = world();
    const naga = addUnit(w, 10, 0, 600, 600, { isHero: true });
    naga.abilities = [{ id: abilityId, code: "ANto", level: 1 }];
    naga.order = "cast";
    naga.pendingCast = { code: "ANto", abilityId, rank: 1, x: 1000, y: 1000, targetId: 0, started: true, committed: true, fired: true, ended: false, channelLeft: 30, backLeft: 0, castLeft: 0, range: 700, auto: false };
    const tor = tornadoOf(w, 1000, 1000);
    tor.isSummon = true;
    tor.summonedBy = naga.id;
    tor.summonLeft = 40;
    return { w, naga, tor };
  };
  const gone = (w, t) => !w.units.has(t.id) || t.hp <= 0;
  {
    const { w, tor } = setup();
    tick(w, tor, 5);
    check("while she channels, it stands", !gone(w, tor));
  }
  {
    const { w, naga, tor } = setup();
    naga.order = "move"; // a new order walks her out of the channel without passing clearCast
    tick(w, tor, 1 / 60);
    check("she walks away → it goes at once", gone(w, tor));
    check("…by DYING (its Death clip), not by a silent removal", w.deaths.includes(tor.id), JSON.stringify(w.deaths));
  }
  {
    const { w, naga, tor } = setup();
    naga.stunned = true;
    tick(w, tor, 1 / 60);
    check("she is stunned → it goes", gone(w, tor));
  }
  {
    const { w, naga, tor } = setup();
    naga.silenced = true; // Silence, or a Hex (u.silenced = silence || hexed)
    tick(w, tor, 1 / 60);
    check("she is silenced or hexed → it goes", gone(w, tor));
    check("…and her channel is broken with it", naga.pendingCast === null && naga.order === "idle", `${naga.order}`);
  }
  {
    const { w, naga, tor } = setup();
    naga.hp = 0;
    tick(w, tor, 1 / 60);
    check("she dies → it goes", gone(w, tor));
  }
  {
    const { w, naga, tor } = setup("A0to");
    naga.order = "move";
    naga.pendingCast.ended = true;
    naga.pendingCast.channelLeft = 0;
    tick(w, tor, 1);
    check("a map's Tornado that is NO channel (Dur1 0) keeps its own clock", !gone(w, tor));
  }
  {
    const { w, naga, tor } = setup();
    naga.abilities = [];
    naga.order = "move";
    naga.pendingCast = null;
    tick(w, tor, 1);
    check("a tornado its summoner made some other way (no Tornado row) is left alone", !gone(w, tor));
  }
}

console.log("\nthe ability makes what it summons INVULNERABLE, whatever the unit's own row says (SimUnit.tornado)");
{
  const w = world();
  const { SPELL_HANDLERS } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));
  const naga = addUnit(w, 10, 0, 600, 600, { isHero: true });
  SPELL_HANDLERS.ANto(w.spellApi, naga, DEFS.ANto, 1, { x: 1000, y: 1000 });
  const [req] = w.drainSummonRequests();
  check("the cast asks for its funnel as a Tornado's", req && req.unitId === "ntor" && req.tornado === true);
  const tor = tornadoOf(w, 1000, 1000);
  check("the type alone is not", !tor.invulnerable);
  w.makeTornado(tor);
  check("…and the one it summoned is", tor.invulnerable);
  w.landDamage(tor, 400, 10, false);
  check("a blow takes nothing off it", tor.hp === 1000, `hp ${tor.hp}`);
  w.setInvulnerable(tor.id, false);
  w.recomputeStats(tor);
  check("a script's Make Vulnerable does not take it off (hiveworkshop 340401)", tor.invulnerable);
}

console.log("\nits funnel walks THROUGH units, and they through it (SimUnit.tornado, ghosting)");
{
  // A wall across the map at rows 40..43 with one three-cell gap in it, plugged by a footman of
  // another player's: collision 32 is a three-cell body, so whoever has one cannot pass.
  const CELL = 32, GAP = 46;
  const walled = () => {
    const flags = new Uint8Array(W * H);
    for (let cy = 40; cy < 44; cy++) for (let cx = 0; cx < W; cx++) if (cx < GAP || cx >= GAP + 3) flags[cy * W + cx] = 0x02 | 0x08;
    return new SimWorld(new PathingGrid({ width: W, height: H, flags }, [0, 0]), 7);
  };
  const gx = (GAP + 1.5) * CELL, gy = 42 * CELL;
  const run = (w, secs) => {
    for (let i = 0; i < secs * 20; i++) w.tick(0.05);
  };
  const cross = (asTornado) => {
    const w = walled();
    const plug = addUnit(w, 20, 1, gx, gy, { radius: 32 });
    const mover = addUnit(w, 21, 0, gx, gy - 400, { radius: 32 });
    if (asTornado) w.makeTornado(mover);
    run(w, 0.2);
    w.issueMove(mover.id, gx, gy + 400, false);
    run(w, 8);
    return { w, plug, mover };
  };
  check("a body its size does not get past the plug", cross(false).mover.y < gy);
  const { plug, mover } = cross(true);
  check("the tornado walks straight through it", Math.abs(mover.y - (gy + 400)) < 64, `y ${mover.y.toFixed(0)}`);
  check("…without pushing it aside", Math.hypot(plug.x - gx, plug.y - gy) < 40);
  check("…and holds no ground where it stops", !mover.hasReservation && !mover.hasClaim);

  const w = walled();
  const tor = addUnit(w, 22, 0, gx, gy, { radius: 32 });
  w.makeTornado(tor);
  const foot = addUnit(w, 23, 1, gx, gy - 400, { radius: 32 });
  w.issueMove(foot.id, gx, gy + 400, false);
  run(w, 8);
  check("a footman walks through a tornado standing in the gap", Math.abs(foot.y - (gy + 400)) < 64, `y ${foot.y.toFixed(0)}`);

  // Terrain still turns it: the same wall with no gap at all.
  const solid = new Uint8Array(W * H);
  for (let cy = 40; cy < 44; cy++) for (let cx = 0; cx < W; cx++) solid[cy * W + cx] = 0x02 | 0x08;
  const ws = new SimWorld(new PathingGrid({ width: W, height: H, flags: solid }, [0, 0]), 7);
  const t2 = addUnit(ws, 24, 0, gx, gy - 400, { radius: 32 });
  ws.makeTornado(t2);
  ws.issueMove(t2.id, gx, gy + 400, false);
  run(ws, 8);
  check("a wall still stops it", t2.y < 40 * CELL, `y ${t2.y.toFixed(0)}`);

  // Cast onto a crowd, it stands where it was aimed.
  const wc = new SimWorld(grid(), 7);
  addUnit(wc, 25, 1, 1000, 1000, { radius: 32 });
  const t3 = addUnit(wc, 26, 0, 1000, 1000, { radius: 32 });
  wc.makeTornado(t3, 1000, 1000);
  run(wc, 1);
  check("cast onto a unit, it stands on the spot it was aimed at", Math.hypot(t3.x - 1000, t3.y - 1000) < 1);
}

console.log(`\n${failures ? `${failures} FAILED` : "all passed"}`);
process.exit(failures ? 1 : 0);
