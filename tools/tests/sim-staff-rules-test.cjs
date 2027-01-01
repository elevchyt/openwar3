// What a Staff of Teleportation ends, allows and refuses; Stone Form with nowhere to land; the
// Phoenix Egg — FunnyWarcraft3's "Everything about" Staff of Teleportation and Underwater
// Placement. Real stock tables: needs the install.
const { openStockWorld } = require("../stock-world.cjs");
const S = openStockWorld();
if (!S) { console.log("no extracted install — skipped"); process.exit(0); }
const { finish, spawn, run, give, abilities, load } = S;
const { SimWorld } = load("sim", "world.js");
const { PathingGrid } = load("sim", "pathing.js");
const check = (label, ok, seen) => S.check(ok ? label : `${label} — saw ${JSON.stringify(seen)}`, !!ok, true);
const IDLE = { weapons: [], weapon: null };
const near = (a, b, e = 1) => Math.abs(a - b) <= e;
const hero = (w, id, x, y, owner = 0, over) => spawn(w, id, x, y, owner, { isHero: true, rank: 1, ...IDLE, mana: 1000, maxMana: 1000, ...over });
const learned = (u, rank = 1) => { for (const a of u.abilities) a.level = Math.max(a.level, rank); u.maxMana = u.baseMaxMana = 1000; u.mana = 1000; return u; };
/** `u` uses a staff on `t`. */
const staff = (w, u, t) => { give(u, "stel"); return w.useItem(u.id, u.inventory.findIndex((h) => h?.itemId === "stel"), t.id, t.x, t.y); };
const by = (u, t, r = 300) => Math.hypot(u.x - t.x, u.y - t.y) <= r;

// ── the caster's own protections end, and may be put on again ───────────────────────────────────
{
  const w = S.world();
  const foot = spawn(w, "hfoo", 5000, 5000, 0, IDLE);
  const pal = learned(hero(w, "Hpal", 1000, 1000));
  run(w, 0.1);
  w.issueCast(pal.id, "AHds");
  run(w, 0.2);
  const was = pal.invulnerable;
  check("the staff is taken", staff(w, pal, foot) && pal.portalLeft > 2);
  run(w, 0.1);
  check("a Divine Shield ends as the staff is used, its cooldown running on", was && !pal.invulnerable && pal.abilities.find((a) => a.id === "AHds").cooldownLeft > 0, [was, pal.invulnerable]);
  const bm = learned(hero(w, "Obla", 1000, 2000));
  run(w, 0.1);
  w.issueCast(bm.id, "AOwk");
  run(w, 1);
  const hid = bm.buffs.some((b) => b.kind === "invisible");
  staff(w, bm, foot);
  run(w, 0.1);
  check("…and so does a Wind Walk", hid && !bm.buffs.some((b) => b.kind === "invisible"), bm.buffs);
  bm.abilities.find((a) => a.id === "AOwk").cooldownLeft = 0;
  check("Wind Walk may be pressed during the wait", w.castUseError(bm.id, "AOwk") === null && w.issueCast(bm.id, "AOwk"), w.castUseError(bm.id, "AOwk"));
  run(w, 3.2);
  check("…and he arrives with it on", by(bm, foot) && bm.buffs.some((b) => b.kind === "invisible"), [bm.x, bm.y]);
  check("one who arrives at a unit stands at its lower left", bm.x < foot.x && bm.y < foot.y, [bm.x - foot.x, bm.y - foot.y]);
}
// ── the target's channel and its Bladestorm ─────────────────────────────────────────────────────
{
  const w = S.world();
  const moon = learned(hero(w, "Emoo", 5000, 5000));
  const mk = hero(w, "Hmkg", 1000, 1000);
  run(w, 0.1);
  w.issueCast(moon.id, "AEsf");
  run(w, 1);
  const channelling = moon.order === "cast";
  staff(w, mk, moon);
  run(w, 0.1);
  check("the target drops the spell it was channelling", channelling && moon.order !== "cast" && !moon.pendingCast, [channelling, moon.order]);
  const bm = learned(hero(w, "Obla", 5000, 1000));
  const mk2 = hero(w, "Hmkg", 1000, 3000);
  run(w, 0.1);
  w.issueCast(bm.id, "AOww");
  run(w, 0.5);
  const storm = () => bm.buffs.some((b) => b.group === "bladestorm") || w.spellFields.some((f) => f.casterId === bm.id);
  const spun = storm();
  staff(w, mk2, bm);
  run(w, 0.1);
  check("…and its Bladestorm", spun && !storm(), [spun, bm.buffs]);
}
// ── a change of body ends the teleport ──────────────────────────────────────────────────────────
for (const [type, id] of [["Hmkg", "AHav"], ["Edem", "AEme"], ["Nalc", "ANcr"], ["Ntin", "ANrg"]]) {
  const w = S.world();
  const foot = spawn(w, "hfoo", 5000, 5000, 0, IDLE);
  const h = learned(hero(w, type, 1000, 1000));
  run(w, 0.1);
  staff(w, h, foot);
  run(w, 1);
  check(`${id} may be pressed on the staff`, w.castUseError(h.id, id) === null && w.issueCast(h.id, id), w.castUseError(h.id, id));
  run(w, 4);
  check("…and ends the teleport, the staff spent", !h.portalLeft && by(h, { x: 1000, y: 1000 }) && (h.altModel || h.buffs.length > 0) && !w.isTeleportTarget(foot.id), [h.portalLeft, h.x, h.y, h.typeId]);
}
{
  const w = S.world();
  const foot = spawn(w, "hfoo", 5000, 5000, 0, IDLE);
  const mk = learned(hero(w, "Hmkg", 1000, 1000));
  run(w, 0.1);
  staff(w, mk, foot);
  run(w, 0.5);
  mk.abilities.find((a) => a.id === "AHav").cooldownLeft = 50;
  check("an Avatar on cooldown ends nothing", !w.issueCast(mk.id, "AHav") && mk.portalLeft > 0);
}
// ── a ship; a scroll that leaves the staff's target behind ──────────────────────────────────────
{
  const w = S.world();
  const mk = hero(w, "Hmkg", 1000, 1000);
  const ship = spawn(w, "hbot", 5000, 5000, 0, { ...IDLE, waterborne: true });
  run(w, 0.1);
  give(mk, "stel");
  check("a ship: \"Unable to target naval units.\"", w.itemUseError(mk.id, 0, ship.id, ship.x, ship.y) === "Nonaval", w.itemUseError(mk.id, 0, ship.id, ship.x, ship.y));
}
{
  const w = S.world();
  spawn(w, "htow", 1000, 5400, 0, IDLE);
  const am = hero(w, "Hamg", 5000, 1000);
  const pal = hero(w, "Hpal", 5100, 1000);
  const foot = spawn(w, "hfoo", 5000, 1100, 0, IDLE);
  const mk = hero(w, "Hmkg", 1000, 1000);
  run(w, 0.1);
  give(am, "stwp");
  w.useItem(am.id, 0, am.id, am.x, am.y);
  run(w, 2.6);
  staff(w, mk, pal);
  run(w, 2.7);
  check("a Town Portal leaves the unit a staff is aimed at behind", by(pal, { x: 5100, y: 1000 }, 60) && !by(foot, { x: 5000, y: 1100 }, 600) && !by(am, { x: 5000, y: 1000 }, 600), [[pal.x, pal.y], [foot.x, foot.y]]);
  run(w, 1);
  check("…and the staff's caster arrives beside it", by(mk, pal), [mk.x, mk.y]);
}
// ── a spell begun on one who is then carried off ────────────────────────────────────────────────
{
  const w = S.world();
  const foot = spawn(w, "hfoo", 5000, 5000, 0, IDLE);
  const mk = hero(w, "Hmkg", 1000, 1000);
  const sh = learned(hero(w, "Oshd", 1400, 1000));
  run(w, 0.1);
  staff(w, mk, foot);
  mk.hp = 200; foot.hp = 100;
  let sent = false;
  for (let t = 0; t < 3.6; t += S.DT) {
    if (!sent && mk.portalLeft < 0.3) sent = w.issueCast(sh.id, "AOhw", mk.id);
    w.tick(S.DT);
  }
  run(w, 1);
  check("a Healing Wave begun just before finds him at the other end, and goes on from him", sent && by(mk, foot) && mk.hp > 300 && foot.hp > 150, [sent, mk.hp, foot.hp]);
}
// ── no missile goes after him ───────────────────────────────────────────────────────────────────
for (const [far, what] of [[5000, "far"], [1500, "near"]]) for (const when of [0.9, 0.2]) {
  const w = S.world();
  const foot = spawn(w, "hfoo", far, 1000, 0, IDLE);
  const mk = hero(w, "Hmkg", 1000, 1000);
  const foe = learned(hero(w, "Hmkg", 1500, 1300, 1));
  run(w, 0.1);
  staff(w, mk, foot);
  const hp = mk.hp;
  let sent = false, flew = false;
  for (let t = 0; t < 5; t += S.DT) {
    if (!sent && mk.portalLeft < when) sent = w.issueCast(foe.id, "AHtb", mk.id);
    if (mk.portalLeft > 0) flew ||= w.projectiles.size > 0;
    w.tick(S.DT);
  }
  // 0.9 s before he goes the hammer (0.4 s of Cast Point) is in the air; 0.2 s before, it is in the hand.
  if (when < 0.4) check(`a Storm Bolt still in the hand as he leaves for somewhere ${what} does not hit him`, sent && !flew && by(mk, foot) && mk.hp >= hp, [sent, flew, mk.hp, hp]);
  else check(`a Storm Bolt in the air as he leaves for somewhere ${what} does not follow him`, sent && flew && by(mk, foot) && mk.hp >= hp && !mk.stunned, [sent, flew, mk.hp, hp]);
}
for (const id of ["earc", "ucry"]) {
  const w = S.world();
  const foot = spawn(w, "hfoo", 5000, 1000, 0, IDLE);
  const mk = hero(w, "Hmkg", 1000, 1000);
  const shooter = spawn(w, id, 1500, 1000, 1);
  run(w, 0.1);
  staff(w, mk, foot);
  w.issueAttack(shooter.id, mk.id);
  while (mk.portalLeft > 0) w.tick(S.DT);
  const landed = mk.hp;
  shooter.weapons = []; shooter.weapon = null; // whatever is in the air already, and no more
  run(w, 8);
  check(`nothing ${id} had in the air follows him (${w.projectiles.size} left)`, by(mk, foot) && mk.hp >= landed, [landed, mk.hp]);
}
// ── a Blink shakes off whoever was attacking ────────────────────────────────────────────────────
{
  const blinked = (order, to, extra) => {
    const w = S.world();
    w.visibleToTeam = () => true; // all of it in plain sight
    const wd = learned(hero(w, "Ewar", 2000, 2000));
    const foe = spawn(w, "earc", 1650, 2000, 1);
    const foot = spawn(w, "hfoo", 1900, 2000, 1);
    if (extra) spawn(w, "hfoo", 2000, 2150, 0, IDLE);
    run(w, 0.1);
    for (const u of [foe, foot]) order(w, u, wd);
    for (let i = 0; i < 300 && !w.projectiles.size; i++) w.tick(S.DT); // a shot in the air as she goes
    const on = foe.targetId === wd.id && foot.targetId === wd.id;
    w.issueCast(wd.id, "AEbl", 0, to, 2000);
    const x0 = wd.x;
    for (let i = 0; i < 90 && wd.x === x0; i++) w.tick(S.DT);
    const hp = wd.hp;
    w.tick(S.DT);
    return { w, wd, foe, foot, on, hp, gone: wd.x !== x0 };
  };
  const attack = (w, u, t) => w.issueOrder(u.id, { kind: "attack", targetId: t.id, force: false });
  const far = blinked(attack, 3000);
  check("a Warden who blinks out of reach is let go by the units ordered onto her", far.on && far.gone && far.foe.targetId === null && far.foot.targetId === null, [far.on, far.gone, far.foe.targetId, far.foot.targetId]);
  run(far.w, 3);
  check("…they do not walk after her, and nothing hits her", far.foot.x < 2100 && far.wd.hp >= far.hp, [far.foot.x, far.wd.hp, far.hp]);
  const near200 = blinked(attack, 2000 + 210);
  run(near200.w, 1);
  check("…one who lands beside them is picked up again, but not as an order", near200.gone && near200.foot.targetId === near200.wd.id && !near200.foot.attackOrdered, [near200.gone, near200.foot.targetId, near200.foot.attackOrdered]);
  const other = blinked(attack, 3000, true);
  check("…and one with another enemy at hand turns to that", other.foot.targetId !== null && other.foot.targetId !== other.wd.id, other.foot.targetId);
  const am = blinked((w, u) => w.issueOrder(u.id, { kind: "attackmove", x: 1500, y: 2000 }), 3000);
  check("…an attack-move goes on down its road", am.gone && am.foot.order === "attackmove" && am.foot.targetId !== am.wd.id, [am.gone, am.foot.order, am.foot.targetId]);
}
// ── an item pressed under the staff ends it ─────────────────────────────────────────────────────
{
  const w = S.world();
  const foot = spawn(w, "hfoo", 5000, 5000, 0, IDLE);
  const pal = learned(hero(w, "Hpal", 1000, 1000));
  give(pal, "pnvu");
  run(w, 0.1);
  staff(w, pal, foot);
  run(w, 1);
  const slot = pal.inventory.findIndex((h) => h?.itemId === "pnvu");
  check("a Potion of Invulnerability may be drunk while the staff runs", w.itemReadyError(pal.id, slot) === null && w.useItem(pal.id, slot, 0, pal.x, pal.y), w.itemReadyError(pal.id, slot));
  run(w, 4);
  check("…it works, and the teleport is lost with the staff's cooldown", pal.invulnerable && !pal.portalLeft && by(pal, { x: 1000, y: 1000 }) && !w.isTeleportTarget(foot.id) && pal.inventory.some((h) => h?.itemId === "stel" && h.cooldownLeft > 0), [pal.invulnerable, pal.portalLeft, pal.x]);
  const pal2 = learned(hero(w, "Hpal", 1000, 3000));
  run(w, 0.1);
  staff(w, pal2, foot);
  run(w, 1);
  const shield = w.issueCast(pal2.id, "AHds");
  run(w, 2.5);
  check("a Divine Shield leaves it running, and he arrives with it on", shield && by(pal2, foot) && pal2.invulnerable, [shield, pal2.x, pal2.invulnerable]);
  spawn(w, "htow", 1000, 5400, 0, IDLE);
  const am = hero(w, "Hamg", 3000, 1000);
  give(am, "stwp"); give(am, "pnvu");
  w.useItem(am.id, am.inventory.findIndex((h) => h?.itemId === "stwp"), am.id, am.x, am.y);
  run(w, 1);
  check("under a Town Portal nothing may be pressed", !w.useItem(am.id, am.inventory.findIndex((h) => h?.itemId === "pnvu"), 0, am.x, am.y) && am.portalLeft > 0);
}
// ── Stone Form ──────────────────────────────────────────────────────────────────────────────────
{
  const N = 200;
  const wet = (half) => {
    const flags = new Uint8Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (Math.abs(x - 100) < half && Math.abs(y - 100) < half) flags[y * N + x] = 0x02;
    return new SimWorld(new PathingGrid({ width: N, height: N, flags }, [0, 0]), 1, abilities, S.items, S.units);
  };
  const at = (half) => {
    const w = wet(half);
    const g = spawn(w, "ugar", 3216, 3216, 0, { ...IDLE });
    run(w, 0.1);
    const error = w.castUseError(g.id, "Astn");
    const cast = w.issueCast(g.id, "Astn");
    run(w, 2);
    return { error, cast, type: g.typeId };
  };
  const deep = at(40);
  check("Stone Form far out over the water: \"Unable to land there.\"", deep.error === "Cantland" && !deep.cast && deep.type === "ugar", deep);
  const dry = at(0);
  check("…and over open ground it is stone", dry.error === null && dry.cast && dry.type === "ugrm", dry);
  const shore = at(3);
  check("…as it is close to the shore", shore.cast && shore.type === "ugrm", shore);
}
// ── the Phoenix Egg ─────────────────────────────────────────────────────────────────────────────
{
  const w = S.world();
  const ph = spawn(w, "hphx", 1000, 1000, 0, { ...IDLE, isSummon: true });
  run(w, 0.1);
  ph.hp = 0; w.kill(ph, 0);
  run(w, 1);
  check("a Phoenix that dies is an egg on the ground, whole", w.units.get(ph.id) && ph.typeId === "hpxe" && !ph.flying && ph.hp === ph.maxHp && near(ph.maxHp, 200), [ph.typeId, ph.hp, ph.maxHp, ph.flying]);
  run(w, 10);
  check("…that hatches after ten seconds", ph.typeId === "hphx" && ph.hp > ph.maxHp * 0.9 && ph.flying | !!ph.altitudeShift, [ph.typeId, ph.hp, ph.maxHp]);
  ph.hp = 0; w.kill(ph, 0);
  run(w, 1);
  ph.hp = 0; w.kill(ph, 0);
  run(w, 0.1);
  check("…and a broken egg is the end of it", !w.units.get(ph.id) || ph.hp <= 0, [ph.typeId, ph.hp]);
  const burn = spawn(w, "hphx", 3000, 1000, 0, { ...IDLE });
  burn.hp = 20;
  run(w, 2);
  check("one that burns down lays its egg too", burn.typeId === "hpxe" && burn.hp > 0, [burn.typeId, burn.hp]);
}
finish();
