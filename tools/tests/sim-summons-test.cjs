// Which summoned units are SUMMONS, how long they stand and what they turn into — FunnyWarcraft3's
// "Everything about" Dispelling Summons, Summoning Items, Engineering Upgrade, and the Lava Spawn
// in "Wand of Illusion". Real stock tables: needs the install.
const { openStockWorld } = require("../stock-world.cjs");
const S = openStockWorld();
if (!S) { console.log("no extracted install — skipped"); process.exit(0); }
const { finish, spawn, land, run, abilities } = S;
const check = (label, ok, seen) => S.check(ok ? label : `${label} — saw ${JSON.stringify(seen)}`, !!ok, true);
const IDLE = { weapons: [], weapon: null };
const def = (id) => abilities.get(id);
const cast = (w, code, c, t, rank = 1) => w.applySpellEffect(def(code).code, rank, c, { targetId: t?.id ?? 0, x: t?.x ?? c.x, y: t?.y ?? c.y }, def(code));
const refusal = (w, c, t, id) => w.targetError(c, t, def(id).targetFlags, def(id).code);
const near = (a, b, e = 1) => Math.abs(a - b) <= e;

// ── a dispel, and what it takes nothing from ────────────────────────────────────────────────────
{
  const w = S.world(96);
  const sham = spawn(w, "oshm", 0, 0, 1, IDLE);
  const brew = spawn(w, "Npbm", 300, 0, 0, { isHero: true, ...IDLE });
  cast(w, "ANef", brew, null);
  const three = land(w, IDLE);
  check("Storm, Earth and Fire stand on a clock and are no summons", three.length === 3 && three.every((u) => !u.isSummon && u.summonLeft > 0), three.map((u) => [u.typeId, u.isSummon, u.summonLeft]));
  const fire = three.find((u) => u.typeId.startsWith("nwf") || !u.magicImmune);
  const hp = fire.hp;
  cast(w, "Aprg", sham, fire);
  check("…so a Purge takes nothing off one", near(fire.hp, hp, 3), [hp, fire.hp]);
  const spirit = spawn(w, "even", 300, 300, 0, IDLE);
  spirit.invulnerable = true; spirit.baseInvulnerable = true;
  const was = spirit.hp;
  check("a Purge may be aimed at the invulnerable Spirit of Vengeance", refusal(w, sham, spirit, "Aprg") === null, refusal(w, sham, spirit, "Aprg"));
  cast(w, "Aprg", sham, spirit);
  check("…and slows it for nothing off its life", spirit.hp === was && spirit.buffs.some((b) => b.kind === "slow" || b.moveFactor !== undefined || b.group === "purge"), [spirit.hp, spirit.buffs]);
  const owl = spawn(w, "nowl", 300, 600, 0, IDLE);
  owl.invulnerable = owl.magicImmune = true;
  check("a unit both immune and invulnerable is \"immune to magic\"", refusal(w, sham, owl, "Aprg") === "Immunetomagic", refusal(w, sham, owl, "Aprg"));
}
// ── the Doom Guard out of a Doom ────────────────────────────────────────────────────────────────
{
  const w = S.world(96);
  const pl = spawn(w, "Nplh", 0, 0, 0, { isHero: true, ...IDLE });
  const grunt = spawn(w, "ogru", 300, 0, 1, IDLE);
  cast(w, "ANdo", pl, grunt);
  grunt.hp = 1;
  run(w, 3);
  const [guard] = land(w, IDLE);
  check("the Doom Guard out of a Doom is no summon, on a clock called Doom", guard && !guard.isSummon && guard.summonLeft > 0 && guard.timedLifeBuff === "BNdi", guard && [guard.typeId, guard.isSummon, guard.timedLifeBuff]);
  if (guard) {
    for (const [name, id] of [["Dark Ritual", "AUdr"], ["Death Pact", "AUdp"]]) check(`${name} tells its owner it must be an Undead`, refusal(w, pl, guard, id) === "Targetundead", refusal(w, pl, guard, id));
  }
}
// ── the words over the bar ──────────────────────────────────────────────────────────────────────
{
  const w = S.world(96);
  const am = spawn(w, "Hamg", 0, 0, 0, { isHero: true, ...IDLE });
  am.abilities.find((a) => a.id === "AHwe").level = 1;
  w.issueCast(am.id, "AHwe");
  run(w, 1.5);
  const [we] = land(w, IDLE);
  check("a Water Elemental's clock is [BHwe]", we && we.timedLifeBuff === "BHwe" && we.isSummon, we && [we.timedLifeBuff, we.isSummon]);
}
// ── Engineering Upgrade ─────────────────────────────────────────────────────────────────────────
{
  const at = (rank) => {
    const w = S.world(160);
    const t = spawn(w, "Ntin", 0, 0, 0, { isHero: true });
    for (const a of t.abilities) a.level = a.id === "ANeg" ? rank : 1;
    run(w, 0.1);
    const rows = Object.fromEntries(t.abilities.filter((a) => a.as).map((a) => [a.id, a.as]));
    cast(w, "ANsy", t, { id: 0, x: 400, y: 0 });
    run(w, 3);
    const fac = land(w, IDLE)[0];
    return { damage: Math.round((t.weapon?.damage ?? 0) * 100) / 100, speed: t.speed, rows, fac: !!fac };
  };
  const plain = at(0);
  for (const [rank, dmg, speed] of [[1, 2, 1.1], [2, 4, 1.2], [3, 6, 1.3]]) {
    const got = at(rank);
    check(`rank ${rank}: +${dmg} damage, ${speed}× speed`, near(got.damage - plain.damage, dmg, 0.01) && near(got.speed, plain.speed * speed, 0.5), [plain, got]);
    check("…and its other four abilities are played by their new rows", ["ANsy:ANs", "ANcs:ANc", "ANrg:ANg"].every((p) => got.rows[p.slice(0, 4)] === p.slice(5) + rank), got.rows);
  }
  check("rank 0 changes nothing", Object.keys(plain.rows).length === 0, plain.rows);
  check("ANs2 builds faster than ANsy and ANc2 covers more than ANcs", def("ANs2").levelData[0].data[0] < def("ANsy").levelData[0].data[0] && def("ANc2").levelData[0].area > def("ANcs").levelData[0].area);
}
{
  // DEMOLISH, the Robo-Goblin's: twice normal damage to a building, and to nothing else.
  const dealt = (type, demolish) => {
    const w = S.world(96);
    const t = spawn(w, "Nrob", 0, 0, 0, { isHero: true });
    if (!demolish) t.abilities = t.abilities.filter((a) => a.code !== "ANde");
    const b = spawn(w, type, 500, 0, 1, IDLE);
    run(w, 0.1);
    b.hp = b.maxHp;
    w.applyDamage(b, 40, t.id, t.weapon.attackType ?? "normal", "", false);
    return b.maxHp - b.hp;
  };
  check("a Robo-Goblin does twice normal damage to a building", near(dealt("hbar", true), 2 * dealt("hbar", false), 0.5) && dealt("hbar", false) > 0, [dealt("hbar", true), dealt("hbar", false)]);
  check("…and the same as ever to a unit", near(dealt("hfoo", true), dealt("hfoo", false), 0.5), [dealt("hfoo", true), dealt("hfoo", false)]);
}
// ── a Lava Spawn comes apart ────────────────────────────────────────────────────────────────────
{
  const w = S.world(160);
  const lord = spawn(w, "Nfir", 0, 0, 0, { isHero: true, ...IDLE });
  cast(w, "ANlm", lord, null);
  const [first] = land(w);
  check("the Firelord summons one, on a clock called Lava Spawn", first && first.typeId === "nlv1" && first.timedLifeBuff === "BNlm" && first.split?.generation === 1, first && [first.typeId, first.timedLifeBuff, first.split]);
  const row = def("ANlm").levelData[0];
  const [, delay, count, hpf, bonus] = row.data;
  const wall = spawn(w, "hcas", 400, 0, 1, IDLE);
  wall.maxHp = wall.hp = 1e6;
  w.issueAttack(first.id, wall.id);
  first.hp = first.maxHp * 0.6;
  const all = [first];
  let t = 0;
  let splitAt = 0;
  let clock = 0;
  let thirteenth = 0;
  while (t < 60 && !splitAt) {
    clock = first.summonLeft;
    run(w, S.DT); t += S.DT;
    if (!thirteenth && first.split.left > 0) thirteenth = t;
    if (first.split.generation === 2) splitAt = t;
  }
  check(`after ${count} blows and ${delay} s it splits`, thirteenth > 0 && near(splitAt - thirteenth, delay, 0.1), [thirteenth, splitAt]);
  check(`…with ${bonus} s more on its clock and the bar full`, near(first.summonLeft, clock + bonus, 0.2) && near(first.summonMax, first.summonLeft, 0.1), [clock, first.summonLeft, first.summonMax]);
  const asked = [];
  for (let i = 0; i < 40 && !asked.length; i++) { run(w, S.DT); asked.push(...land(w)); }
  const [second] = asked;
  check("…and the other half stands up where it lands, its equal", second && second.typeId === "nlv1" && second.split.generation === 2 && near(second.hp, first.hp, 8) && second.isSummon && second.owner === 0, second && [second.hp, first.hp, second.split]);
  all.push(...asked);
  // Left to it, one cast ends as four and no more.
  for (const u of all) { u.summonLeft = u.summonMax = 500; w.issueAttack(u.id, wall.id); }
  for (let i = 0; i < 90 / S.DT; i++) { w.tick(S.DT); for (const u of land(w)) { u.summonLeft = 500; w.issueAttack(u.id, wall.id); all.push(u); } }
  check("one cast ends as four at most", all.length === 4, all.map((u) => u.split));
  w.drainSummonRequests();
  cast(w, "AIil", first, first);
  const [copy] = land(w);
  check("a copy of one never splits", copy && copy.isIllusion && !copy.split, copy?.split);
  void hpf;
}
finish();
