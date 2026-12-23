// A headless SimWorld on the tables a MELEE match really reads — the install's rows under the
// patch chain and the edition overlay, `EditionDataSource(PatchDataSource(install))` exactly as
// vfs/loader.ts builds it — with units spawned off their own rows. For tests that hold the sim
// against measured footage of the live game (docs/everything-about.md).
//
// Not a test itself: tools/tests/*.cjs require it. `openStockWorld()` answers null without the
// extracted install, and the caller skips.
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..");
const BUILD = join(REPO, ".sim-build");
const DT = 1 / 32;
const C = 3200; // the middle of the 200×200-cell world (32-unit cells)

function openStockWorld({ edition = "tft", dataSet = "melee" } = {}) {
  const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
  if (!fs.existsSync(join(EXTRACT, "Units", "AbilityData.slk"))) return null;
  // Only where it is missing: several of these run at once, and one rewriting it emptied it under
  // another's require.
  const pkg = join(BUILD, "package.json");
  if (!fs.existsSync(pkg)) {
    fs.writeFileSync(`${pkg}.${process.pid}`, '{"type":"commonjs"}');
    fs.renameSync(`${pkg}.${process.pid}`, pkg);
  }
  const load = (...p) => require(join(BUILD, "src", ...p));
  const { PatchDataSource } = load("vfs", "patch.js");
  const { EditionDataSource } = load("vfs", "edition.js");
  const E = load("data", "edition.js");
  const { loadAbilityRegistry, KNOWN_ABILITIES } = load("data", "abilities.js");
  const { loadItemRegistry } = load("data", "items.js");
  const { loadUnitRegistry, autoArmed } = load("data", "units.js");
  const { SimWorld, weaponsFromDef } = load("sim", "world.js");
  const { PathingGrid } = load("sim", "pathing.js");

  const dirs = new Map();
  const names = (dir) => {
    if (!dirs.has(dir)) dirs.set(dir, new Map(fs.readdirSync(dir).map((n) => [n.toLowerCase(), n])));
    return dirs.get(dir);
  };
  const onDisk = (p) => {
    let at = EXTRACT;
    for (const part of p.replace(/\//g, "\\").split("\\")) {
      if (!part) continue;
      const hit = fs.statSync(at).isDirectory() ? names(at).get(part.toLowerCase()) : undefined;
      if (!hit) return null;
      at = join(at, hit);
    }
    return fs.statSync(at).isFile() ? at : null;
  };
  const base = {
    label: "ExtractedData",
    exists: (p) => onDisk(p) !== null,
    rawBytes: (p) => { const f = onDisk(p); return f ? new Uint8Array(fs.readFileSync(f)) : null; },
    read: async (p) => base.rawBytes(p),
    list: () => [],
  };
  const vfs = new EditionDataSource(new PatchDataSource(base));
  E.setEdition(edition);
  E.setMapDataSet(dataSet);
  const abilities = loadAbilityRegistry(vfs);
  const items = loadItemRegistry(vfs);
  const units = loadUnitRegistry(vfs);

  /** An empty open field. With `tech` the tech tree is in it too, and gates what it gates. */
  const world = (size = 200, { tech = false } = {}) => new SimWorld(
    new PathingGrid({ width: size, height: size, flags: new Uint8Array(size * size) }, [0, 0]), 1, abilities, items, units,
    ...(tech ? [load("data", "techtree.js").loadTechRegistry(vfs), load("data", "upgrades.js").loadUpgradeRegistry(vfs)] : []),
  );

  let nextId = 1;
  /** A unit from its own row, as RtsController.buildInitialAbilities lists it — `rank` puts every
   *  hero skill at that rank, and `level` the hero at that level. `over` is laid on the unit. */
  const spawn = (w, typeId, x, y, owner = 0, { rank = 0, level, ...over } = {}) => {
    const def = units.get(typeId);
    if (!def) throw new Error(`no unit ${typeId}`);
    const list = [];
    for (const id of def.abilities) {
      const a = abilities.get(id);
      if (a && KNOWN_ABILITIES[a.code]) list.push({ id, code: a.code, level: 1, cooldownLeft: 0, autocastOn: false });
    }
    for (const id of def.heroAbilities) {
      const a = abilities.get(id);
      if (a && KNOWN_ABILITIES[a.code]) list.push({ id, code: a.code, level: rank, cooldownLeft: 0, autocastOn: false });
    }
    const flying = def.moveType === "fly";
    const building = def.isBuilding
      ? { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: def.goldCost, lumberCost: def.lumberCost, queue: [], rallyX: x, rallyY: y - 200, rallyKind: "none", rallyTargetId: 0, producesUnits: false }
      : null;
    const hero = def.isHero
      ? { properName: "", level: level ?? Math.max(1, def.level), str: def.strength, agi: def.agility, int: def.intelligence, strPerLevel: def.strPerLevel, agiPerLevel: def.agiPerLevel, intPerLevel: def.intPerLevel, primaryAttr: def.primaryAttr }
      : undefined;
    const is = (c) => def.classification.includes(c);
    const u = w.add(
      {
        id: nextId++, owner, team: owner, race: def.race, typeId: def.id, x, y, facing: 0,
        speed: def.speed, turnRate: def.turnRate, radius: def.collision || 16, flying, flyHeight: flying ? def.moveHeight : 0,
        sightDay: def.sightDay || 1400, sightNight: def.sightNight || 800,
        hp: def.hitPoints, maxHp: def.hitPoints, mana: def.mana, maxMana: def.mana,
        armor: def.armor, armorType: def.armorType, weapons: weaponsFromDef(def),
        castPoint: def.castPoint, castBackswing: def.castBackswing,
        worker: null, depotGold: false, depotLumber: false,
      },
      building,
      { hero, abilities: list, level: level ?? def.level, mechanical: is("mechanical"), isPeon: is("peon"), ward: is("ward"), ancient: is("ancient"), baseInvulnerable: def.abilities.includes("Avul") },
    );
    Object.assign(u, over);
    return u;
  };

  let failed = 0;
  const check = (what, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
    if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
  };
  /** An item in the first free slot, as if it had always been there. */
  const give = (u, itemId) => {
    if (!u.inventory.length) u.inventory = [null, null, null, null, null, null];
    const held = { id: nextId++, itemId, charges: items.get(itemId)?.charges ?? 0, cooldownLeft: 0 };
    u.inventory[u.inventory.indexOf(null)] = held;
    return held;
  };
  /** What a cast asked to be summoned, brought in as MapViewerScene.drainSummonRequests does it —
   *  the parts the sim reads. Answers the new units, in order. */
  const land = (w, over = {}) => w.drainSummonRequests().map((s) => {
    const u = spawn(w, s.unitId, s.x, s.y, s.owner, over);
    u.unsummonArt = s.unsummonArt;
    if (s.factory) u.factory = { ...s.factory };
    if (s.split) u.split = { ...s.split };
    if (s.clockBuff) u.timedLifeBuff = s.clockBuff;
    if (s.summonLeft > 0) { u.summonLeft = u.summonMax = s.summonLeft; u.isSummon = !s.notSummon; }
    if (s.summoned) u.isSummon = true;
    if (s.sourceId) u.summonedBy = s.sourceId;
    if (s.illusion) w.initIllusion(u, s.sourceId, s.illusion);
    if (s.hpFrac !== undefined) u.hp = Math.max(1, u.maxHp * s.hpFrac);
    return u;
  });
  const run = (w, secs) => { for (let t = 0; t < secs; t += DT) w.tick(DT); };
  const finish = () => {
    console.log(failed ? `\n${failed} FAILED` : "\nall ok");
    process.exit(failed ? 1 : 0);
  };
  return { vfs, abilities, items, units, world, spawn, land, give, run, check, finish, load, edition: E, DT, C, REPO };
}

module.exports = { openStockWorld };
