// The Troll Batrider's two abilities. Unstable Concoction off the boards of FunnyWarcraft3's "Everything
// about Unstable Concoction" (the live client) and Liquipedia's Troll Batrider; Liquid Fire off `[Aliq]`
// and the 1.35.0 notes. Real stock tables, so it needs the install.
const { openStockWorld } = require("../stock-world.cjs");
const S = openStockWorld();
if (!S) { console.log("Run `pnpm data:extract` first"); process.exit(2); }
const { finish, spawn, run, abilities, DT } = S;
const check = (label, ok, seen) => S.check(ok ? label : `${label} — saw ${JSON.stringify(seen)}`, !!ok, true);
const IDLE = { weapons: [], weapon: null };
const near = (a, b, e = 1) => Math.abs(a - b) <= e;
const def = abilities.get("Auco");
const blast = (w, c, t) => w.applySpellEffect("Auco", 1, c, { targetId: t.id, x: t.x, y: t.y }, def);
const bat = (w, x = 0, y = 0, owner = 0) => {
  const u = spawn(w, "otbr", x, y, owner, IDLE);
  if (!u.abilities.some((a) => a.code === "Auco")) u.abilities.push({ id: "Auco", code: "Auco", level: 1, cooldownLeft: 0 });
  return u;
};
const body = (w, type, hp, armor, x, y = 0, owner = 1) => {
  const t = spawn(w, type, x, y, owner, { ...IDLE, hp, maxHp: hp, baseMaxHp: hp });
  t.armor = t.baseArmor = armor;
  return t;
};

// ── the boards: what one or more riders leave, at each armour ───────────────────────────────────
const BOARDS = [
  ["owyv", 570, 1, [[1.5, 20], [2, 35], [3, 62], [4, 87], [5, 109], [6, 129], [7, 148]]],
  ["ubsp", 850, 2, [[7, 5], [9, 71]]],
  ["ufro", 1350, 3, [[6, 27], [7, 83], [8, 134]]],
  ["hdhw", 725, 1, [[1, 160], [8, 320]]],
  ["hgry", 975, 2, [[4, 8], [7, 131]]],
];
for (const [type, hp, riders, rows] of BOARDS) {
  const got = rows.map(([armor]) => {
    const w = S.world(64);
    const t = body(w, type, hp, armor, 50);
    for (let i = 0; i < riders; i++) blast(w, bat(w), t);
    return t.hp;
  });
  check(`${type} of ${hp} after ${riders}: ${rows.map((r) => r[1]).join(", ")}`, rows.every((r, i) => near(got[i], r[1], 1.5)), got);
}
{
  const w = S.world(64);
  const t = body(w, "owyv", 570, 0, 50);
  blast(w, bat(w), t);
  check("…and none at armour 0", t.hp <= 0, t.hp);
}

// ── the splash ──────────────────────────────────────────────────────────────────────────────────
{
  const w = S.world(64);
  const c = bat(w);
  const t = body(w, "owyv", 2000, 0, 50);
  const bare = body(w, "owyv", 570, 0, 150);
  const plated = body(w, "owyv", 570, 5, 50, 150);
  const far = body(w, "owyv", 570, 0, 400);
  const ground = body(w, "hfoo", 420, 0, 60);
  const own = body(w, "owyv", 570, 0, 40, 40, 0);
  blast(w, c, t);
  check("600 to the target", near(t.hp, 1400), t.hp);
  check("140 to an enemy flyer within 200", near(bare.hp, 430), bare.hp);
  check("…cut by its OWN armour", near(plated.hp, 570 - 140 / 1.3), plated.hp);
  check("nothing past 200, on the ground, or of his own", far.hp === 570 && ground.hp === 420 && own.hp === 570, [far.hp, ground.hp, own.hp]);
  check("he died of it, once", w.diedBySpell(c.id) && !w.diedBySpell(c.id));
}
{
  const w = S.world(64);
  const t = body(w, "owyv", 570, 2, 50);
  const caster = spawn(w, "uban", 50, 60, 1, IDLE);
  w.applySpellEffect("Aams", 1, caster, { targetId: t.id, x: t.x, y: t.y }, abilities.get("Aam2") ?? abilities.get("Aams"));
  const worn = t.buffs.length;
  blast(w, bat(w), t);
  check("an Anti-magic Shell drinks what armour leaves", worn > 0 && t.hp > 35 + 200, [worn, t.hp]);
}

// ── the dive ────────────────────────────────────────────────────────────────────────────────────
/** Fly `c` at `t`, answering what each tick looked like; `then` is run on the first diving tick. */
const fly = (w, c, t, then) => {
  const ok = w.issueCast(c.id, "Auco", t.id);
  const seen = { ok, from: 0, speeds: new Set(), before: new Set(), dove: false, starts: 0, close: Infinity, back: false };
  for (let i = 0; i < 40 / DT && w.units.has(c.id) && c.hp > 0; i++) {
    const was = c.diving;
    w.tick(DT);
    seen.starts += w.castStarts?.length ?? 0;
    if (c.hp <= 0 || !w.units.has(c.id)) break;
    seen.close = Math.hypot(t.x - c.x, t.y - c.y);
    if (c.diving) {
      if (!seen.dove) { seen.dove = true; seen.from = seen.close; then?.(); }
      else seen.speeds.add(Math.round(c.speed));
    } else {
      if (was) seen.back = true;
      if (!seen.dove) seen.before.add(Math.round(c.speed));
      else if (seen.dove && c.order === "idle") break;
    }
  }
  return seen;
};
{
  const w = S.world(128);
  const c = bat(w, -800);
  const t = body(w, "owyv", 5000, 0, 800);
  const s = fly(w, c, t);
  check("he flies at 320 to his cast range", s.ok && [...s.before].join() === "320", [...s.before]);
  check("…dives from about 400", s.dove && s.from > 340 && s.from < 460, s.from);
  check("…at 600, past the ordinary ceiling", [...s.speeds].join() === "600", [...s.speeds]);
  check("…onto the middle of it, and goes off with no gesture", s.close < 45 && s.starts === 0 && near(t.hp, 4400), [s.close, s.starts, t.hp]);
}
const spoilt = (label, spoil) => {
  const w = S.world(128);
  const c = bat(w, -800);
  const t = body(w, "owyv", 5000, 0, 800);
  const by = body(w, "owyv", 5000, 0, 800, 100); // somebody a pointless blast would have hurt
  const s = fly(w, c, t, () => spoil(w, c, t));
  run(w, 1);
  check(label, s.dove && c.hp > 0 && !c.diving && by.hp === 5000 && Math.round(c.speed) <= 320, [s.dove, c.hp, c.diving, by.hp, c.speed]);
};
const wear = (w, u, kind, over) => w.applyBuffInternal(u, { kind, group: `test-${kind}`, timeLeft: 5, value: 1, sourceId: 0, ...over });
spoilt("the target dies on the way: he is himself again", (w, c, t) => w.kill(t));
spoilt("…it turns invulnerable", (w, c, t) => { t.baseInvulnerable = true; t.invulnerable = true; });
spoilt("…it is banished", (w, c, t) => { wear(w, t, "ethereal"); t.ethereal = true; w.recomputeStats(t); t.ethereal = true; });
spoilt("he is stunned", (w, c) => wear(w, c, "stun"));
spoilt("…or netted", (w, c) => wear(w, c, "root"));
spoilt("…or told to stop", (w, c) => w.stop(c.id));
spoilt("…or sent somewhere else", (w, c) => w.issueMove(c.id, -900, 0));
{
  const w = S.world(128);
  const c = bat(w, -800);
  const t = body(w, "owyv", 5000, 0, 800);
  fly(w, c, t, () => w.kill(c));
  check("shot down on the way he falls, and nothing blows up", t.hp === 5000 && !w.diedBySpell(c.id), t.hp);
  const d = bat(w, 700);
  d.ethereal = true;
  check("a banished Batrider is refused", !w.issueCast(d.id, "Auco", t.id));
}

// ── Liquid Fire ─────────────────────────────────────────────────────────────────────────────────
const burn = abilities.get("Aliq").levelData[0];
{
  const w = S.world(96);
  const c = bat(w);
  if (!c.abilities.some((a) => a.code === "Aliq")) c.abilities.push({ id: "Aliq", code: "Aliq", level: 1, cooldownLeft: 0 });
  const hall = spawn(w, "htow", 300, 0, 1, IDLE);
  hall.hp = 1000;
  w.applyLiquidFire(c, hall);
  const dot = hall.buffs.find((b) => b.group === "liquidfire");
  check("a burning building wears [Bliq]'s flames, at its own size, and their roar",
    /LiquidFire/i.test(dot?.fx[0]?.path ?? "") && dot.fx[0].loop === "LiquidFireLoop" && (dot.fx[0].anim ?? "") === w.bodySize(hall), dot?.fx);
  check("…its attack rate cut by 60 %", near(hall.buffs.find((b) => b.group === "liquidfire-atk")?.value2, 0.6, 1e-6));
  w.applyLiquidFire(c, hall);
  check("…a second hit burns no harder", hall.buffs.filter((b) => b.group === "liquidfire").length === 1);
  const own = spawn(w, "htow", -600, 0, 0, IDLE);
  w.applyLiquidFire(c, own);
  check("his own building does not catch", !own.buffs.length, own.buffs.length);

  const peasant = spawn(w, "hpea", 300, 260, 1, { ...IDLE, worker: { gold: true, lumber: true, lumberCapacity: 10, baseLumberCapacity: 10, lumberPerChop: 1, chopPeriod: 1, damagesTree: true, carryGold: 0, carryLumber: 0 } });
  w.stashOf?.(1) && Object.assign(w.stashOf(1), { gold: 9999, lumber: 9999 });
  const mended = (keep) => {
    hall.buffs = [];
    if (keep !== undefined) { w.applyLiquidFire(c, hall); const b = hall.buffs.find((x) => x.group === "liquidfire"); b.value = 0; b.timeLeft = 99; if (keep !== null) b.value2 = keep; }
    const from = hall.hp;
    run(w, 4);
    return hall.hp - from;
  };
  const ok = w.issueRepair(peasant.id, hall.id, 10, 0, 0);
  run(w, 3);
  const free = mended(), lit = mended(null), shut = mended(0);
  check("repair runs at a quarter while it burns (1.35.0)", ok && free > 30 && near(lit / free, 0.25, 0.03), [ok, free, lit]);
  check("…and not at all on the rows before it", shut === 0, shut);
  hall.buffs = [];
  w.applyLiquidFire(c, hall);
  const from = hall.hp;
  peasant.order = "idle"; w.stop(peasant.id);
  run(w, burn.duration + 1);
  check("it burns 8 a second for 3 s and goes out", near(from - hall.hp, 24, 1.5) && !hall.buffs.length, [from - hall.hp, hall.buffs.length]);
}

// ── the Goblin Sapper: a right-click on an enemy is Kaboom! (RtsController.strike) ───────────────
{
  const w = S.world(96);
  const sapper = spawn(w, "ngsp", 0, 0);
  const goblin = spawn(w, "ncgb", 0, 300);
  check("a Sapper strikes by blowing up; a Clockwerk Goblin has fists", w.strikesByDetonating(sapper) && !w.strikesByDetonating(goblin), [sapper.weapons, goblin.weapons.length]);
  const foot = spawn(w, "hfoo", 500, 0, 1, IDLE);
  const hall = spawn(w, "htow", 0, -700, 1, IDLE);
  const bird = spawn(w, "owyv", 0, 600, 1, IDLE);
  const err = (t) => w.castError(sapper.id, "Asds", t.id, 0, 0);
  check("…on a soldier and on a building, and not on a flyer", err(foot) === null && err(hall) === null && err(bird) === "Noair", [err(foot), err(hall), err(bird)]);
  w.issueCast(sapper.id, "Asds", foot.id);
  run(w, 6);
  check("he walks over and blows up on it, for his 250 less its armour of 2 (tools/abilities-lab)", !w.units.has(sapper.id) && near(foot.hp, 420 - 250 / 1.12, 3), [w.units.has(sapper.id), foot.hp]);
}
finish();
