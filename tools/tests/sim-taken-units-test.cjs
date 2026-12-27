// Units that change hands, and what is taken off them — FunnyWarcraft3's "Everything about" Charm,
// Control Magic, Transmute, Pillage, Ensnare and Locust Swarm. Real stock tables: needs the install.
const { openStockWorld } = require("../stock-world.cjs");
const S = openStockWorld();
const { finish, spawn, run, abilities } = S;
const check = (label, ok, seen) => S.check(ok ? label : `${label} — saw ${JSON.stringify(seen)}`, !!ok, true);
const IDLE = { weapons: [], weapon: null };
const def = (id) => abilities.get(id);
const cast = (w, code, c, t, rank = 1) => w.applySpellEffect(def(code).code, rank, c, { targetId: t.id, x: t.x, y: t.y }, def(code));
const teach = (u, ...ids) => { for (const id of ids) if (!u.abilities.some((a) => a.id === id)) u.abilities.push({ id, code: def(id).code, level: 1, cooldownLeft: 0 }); return u; };
const refusal = (w, c, t, id) => w.targetError(c, t, def(id).targetFlags, def(id).code);
const near = (a, b, e = 1) => Math.abs(a - b) <= e;

// ── Pillage: half of what the building cost, upkeep off the gold ────────────────────────────────
{
  const raze = (type, food) => {
    const w = S.world(64, { tech: true });
    w.foodUsedOf = () => food;
    w.tech.setResearchLevel(0, "Ropg", 1);
    const grunt = teach(spawn(w, "ogru", 0, 0, 0, IDLE), "Asal");
    const b = spawn(w, type, 600, 0, 1, IDLE);
    const bank = w.stashOf(0); const g = bank.gold; const l = bank.lumber;
    for (let i = 0; i < 10; i++) w.applyPillage(grunt, b, b.maxHp / 10);
    return [Math.floor(bank.gold - g + 1e-6), Math.floor(bank.lumber - l + 1e-6)];
  };
  for (const [type, food, gold, lumber] of [["ogre", 3, 192, 92], ["ogre", 53, 134, 92], ["ogre", 83, 77, 92], ["htow", 3, 192, 102], ["uzig", 3, 75, 25], ["uzg1", 3, 147, 45], ["egol", 3, 0, 0], ["nmh0", 3, 0, 0]]) {
    const got = raze(type, food);
    check(`${type} at ${food} food pays ${gold}/${lumber}`, near(got[0], gold) && got[1] === lumber, got);
  }
}

// ── Charm and the units it may take, and what they bring ────────────────────────────────────────
{
  const w = S.world(96, { tech: true });
  const ranger = spawn(w, "Nbrn", 0, 0, 0, { isHero: true, ...IDLE });
  const wyrm = spawn(w, "ufro", 400, 0, 1, IDLE);
  cast(w, "ANch", ranger, wyrm);
  check("a player's level 6 Frost Wyrm is charmed", wyrm.owner === 0);
  for (const [id, n] of [["Roen", 1], ["Ropg", 1], ["Rome", 2], ["Rwdm", 1], ["Redc", 2], ["Reeb", 1]]) w.tech.setResearchLevel(1, id, n);
  const raider = spawn(w, "orai", 0, 400, 1, IDLE);
  cast(w, "ANch", ranger, raider);
  const has = (id) => w.tech.researchLevel(0, id);
  check("a Raider brings Ensnare and Pillage, and neither a smith's level nor the Drums", has("Roen") === 1 && has("Ropg") === 1 && has("Rome") === 0 && has("Rwdm") === 0, ["Roen", "Ropg", "Rome", "Rwdm"].map(has));
  cast(w, "ANch", ranger, spawn(w, "edcm", 400, 400, 1, IDLE));
  check("a Bear brings the training alone", has("Redc") === 2 && has("Reeb") === 0, [has("Redc"), has("Reeb")]);
  cast(w, "ANch", ranger, spawn(w, "edoc", 800, 400, 1, IDLE));
  check("…a Druid in elf form Mark of the Claw too", has("Reeb") === 1);
  const kodo = spawn(w, "okod", -400, 0, 1, IDLE); const meal = spawn(w, "hfoo", -500, 0, 0, IDLE);
  w.devourInternal(kodo, meal);
  cast(w, "ANch", ranger, kodo);
  check("a charmed Kodo lets its meal out alive", kodo.owner === 0 && kodo.devouring === 0 && meal.devouredBy === 0 && meal.hp > 0);
  const doomed = spawn(w, "hfoo", -800, 0, 1, IDLE);
  cast(w, "ANdo", ranger, doomed); cast(w, "ANch", ranger, doomed); run(w, 0.05);
  check("Charm takes Doom off", !doomed.doomed && !doomed.silenced);
}

// ── Control Magic ───────────────────────────────────────────────────────────────────────────────
{
  const w = S.world(64, { tech: true });
  const breaker = teach(spawn(w, "hspt", 0, 0, 0, { ...IDLE }), "Acmg");
  breaker.maxMana = 250; w.tech.setResearchLevel(0, "Rhss", 1);
  const price = def("Acmg").levelData[0];
  const summon = (type, hp, left, max) => { const t = spawn(w, type, 200, 0, 1, { ...IDLE, isSummon: true, summonLeft: left, summonMax: max }); t.hp = hp; return t; };
  const lava = summon("nlv1", 425, 5, 70);
  breaker.mana = 100;
  check("a full Lava Spawn is too dear for 100 mana", w.castError(breaker.id, "Acmg", lava.id) === "Nomana" && !w.issueCast(breaker.id, "Acmg", lava.id), w.castError(breaker.id, "Acmg", lava.id));
  cast(w, "ANdo", spawn(w, "Npld", 900, 900, 0, { isHero: true, ...IDLE }), lava);
  breaker.mana = 250; breaker.manaRegen = 0;
  check("…and is had for more", w.castError(breaker.id, "Acmg", lava.id) === null && w.issueCast(breaker.id, "Acmg", lava.id));
  let hp = lava.hp; let mana = 250;
  for (let i = 0; i < 90 && lava.owner !== 0; i++) { hp = lava.hp; w.tick(S.DT); mana = breaker.mana; }
  check("it costs Cost1 and DataB of its hit points", lava.owner === 0 && near(250 - mana, price.cost + price.data[1] * hp, 2), [lava.owner, 250 - mana, hp]);
  check("its clock starts again, and every buff is gone", lava.summonLeft > 68 && !lava.doomed && !lava.buffs.some((b) => b.group === "doom"), [lava.summonLeft, lava.buffs.map((b) => b.group)]);
  const beetle = spawn(w, "ucs1", 200, 200, 1, { ...IDLE, isSummon: true });
  check("a summon with no clock can be taken", refusal(w, breaker, beetle, "Acmg") === null, refusal(w, breaker, beetle, "Acmg"));
  cast(w, "Acmg", breaker, beetle);
  check("…and is given one", beetle.owner === 0 && beetle.summonLeft === price.duration && beetle.timedLifeBuff === "Bcmg", [beetle.summonLeft, beetle.timedLifeBuff]);
  check("a Footman is nobody's summon", refusal(w, breaker, spawn(w, "hfoo", 400, 200, 1, IDLE), "Acmg") === "Needsummoned");
  const wolf = spawn(w, "osw1", 300, 300, 1, { ...IDLE, isSummon: true, summonLeft: 50, summonMax: 60, summonedBy: breaker.id });
  cast(w, "Acmg", breaker, wolf);
  w.spellApi.dismissSummons(breaker, ["osw1"]);
  check("a wolf that changed hands is not dismissed by a recast", w.units.has(wolf.id));
}

// ── Transmute ───────────────────────────────────────────────────────────────────────────────────
{
  const w = S.world(64);
  const alch = spawn(w, "Nalc", 0, 0, 0, { isHero: true, ...IDLE });
  const factor = def("ANtm").levelData[0].data[0];
  const pay = (food, over = {}) => {
    w.foodUsedOf = () => food;
    const t = spawn(w, "hkni", 300, 0, 1, { ...IDLE, ...over }); const before = w.stashOf(0).gold;
    cast(w, "ANtm", alch, t);
    return [w.units.has(t.id), w.stashOf(0).gold - before];
  };
  const full = Math.round(S.units.get("hkni").goldCost * factor);
  check("upkeep taxes it", [50, 51, 81].every((food, i) => near(pay(food)[1], full * [1, 0.7, 0.4][i], 0.01)));
  const copy = spawn(w, "hfoo", 400, 0, 1, { ...IDLE, isSummon: true, isIllusion: true });
  check("an illusion is no refusal, and pays nothing", refusal(w, alch, copy, "ANtm") === null, refusal(w, alch, copy, "ANtm"));
  const gone = pay(3, { isSummon: true, isIllusion: true });
  check("…and dies of it", !gone[0] && gone[1] === 0, gone);
}

// ── Ensnare in the air ──────────────────────────────────────────────────────────────────────────
{
  const net = (type, during) => {
    const w = S.world(96, { tech: true });
    const raider = teach(spawn(w, "orai", 0, 0, 0, { ...IDLE }), "Aens"); w.tech.setResearchLevel(0, "Roen", 1);
    const t = spawn(w, type, 480, 0, 1, { ...IDLE });
    if (!w.issueCast(raider.id, "Aens", t.id)) return "refused";
    let thrown = false; let held = false;
    for (let i = 0; i < 120; i++) {
      w.tick(S.DT);
      if (!thrown && w.projectiles.size) { thrown = true; during?.(w, t); }
      held ||= t.buffs.some((b) => b.group === "ensnare");
    }
    return thrown ? held : "never thrown";
  };
  check("a net lands on a Footman", net("hfoo") === true, net("hfoo"));
  check("…not on a Fiend that burrowed under it", net("ucry", (w, t) => w.morphUnit(t, "ucrm")) === false);
  check("…nor on a Druid become a Bear", net("edoc", (w, t) => w.morphUnit(t, "edcm")) === false);
  check("…it does on a Head Hunter made a Berserker", net("ohun", (w, t) => { w.morphUnit(t, "otbk"); w.keepAim(t); }) === true);
  check("…and on one made invulnerable under it", net("hfoo", (w, t) => { w.spellApi.applyBuff(t, { kind: "invuln", group: "potion", timeLeft: 15, sourceId: t.id }); w.recomputeStats(t); }) === true);
  const w = S.world(64, { tech: true });
  const raider = teach(spawn(w, "orai", 0, 0, 0, IDLE), "Aens"); w.tech.setResearchLevel(0, "Roen", 1);
  check("a burrowed Fiend is not to be netted", refusal(w, raider, spawn(w, "ucrm", 300, 0, 1, IDLE), "Aens") === "Targetmoveable");
  const foot = spawn(w, "hfoo", 300, 200, 1, IDLE);
  raider.ethereal = true;
  check("a banished Raider throws none", !w.issueCast(raider.id, "Aens", foot.id));
}

// ── Locusts and the ethereal ────────────────────────────────────────────────────────────────────
{
  const w = S.world(64);
  const bite = (over) => {
    const locust = spawn(w, "uloc", 0, 0, 0, {}); locust.swarm = { casterId: 0 };
    const t = spawn(w, "ogru", 100, 0, 1, { ...IDLE }); Object.assign(t, over);
    const hp = t.hp; w.applyDamage(t, 20, locust.id, "spells", "", true, false, 0, false);
    return hp - t.hp;
  };
  check("a locust bites a Grunt and takes nothing off an ethereal one", bite({}) > 5 && bite({ ethereal: true }) === 0, [bite({}), bite({ ethereal: true })]);
}
finish("sim-taken-units");
