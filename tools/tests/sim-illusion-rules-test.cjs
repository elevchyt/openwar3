// What an ILLUSION is worth, and what ends it — FunnyWarcraft3's "Everything about Wand of
// Illusion". Real stock tables: needs the install.
const { openStockWorld } = require("../stock-world.cjs");
const S = openStockWorld();
if (!S) { console.log("no extracted install — skipped"); process.exit(0); }
const { finish, spawn, land, run, give, abilities, units } = S;
const check = (label, ok, seen) => S.check(ok ? label : `${label} — saw ${JSON.stringify(seen)}`, !!ok, true);
const IDLE = { weapons: [], weapon: null };
const def = (id) => abilities.get(id);
const cast = (w, code, c, t, rank = 1) => w.applySpellEffect(def(code).code, rank, c, { targetId: t?.id ?? 0, x: t?.x ?? c.x, y: t?.y ?? c.y }, def(code));
const refusal = (w, c, t, id) => w.targetError(c, t, def(id).targetFlags, def(id).code);
const near = (a, b, e = 1) => Math.abs(a - b) <= e;
/** A wand's copy of `of`, made by one of its own side. */
const copyOf = (w, of, over = IDLE) => { w.drainSummonRequests(); cast(w, "AIil", of, of); const [im] = land(w, over); w.recomputeStats(im); return im; };
const hero = (w, id, x, y, owner, over) => spawn(w, id, x, y, owner, { isHero: true, ...IDLE, ...over });

// ── the copy as it stands up ────────────────────────────────────────────────────────────────────
{
  const w = S.world(96);
  const dk = hero(w, "Udea", 0, 0, 0);
  run(w, 0.1);
  dk.hp = 35; dk.mana = 20;
  const im = copyOf(w, dk);
  check("a copy has the original's CURRENT hit points and mana", near(im.hp, 35) && near(im.mana, 20), [im.hp, im.maxHp, im.mana]);
  check("its clock runs under [BIil]", im.timedLifeBuff === "BIil", im.timedLifeBuff);
}
// ── experience ──────────────────────────────────────────────────────────────────────────────────
{
  const w = S.world(96);
  const bm = hero(w, "Obla", 0, 0, 0);
  bm.level = 1; bm.xp = 0;
  const image = spawn(w, "Obla", 200, 0, 0, { isHero: true, ...IDLE });
  w.spawnIllusion(bm, 0, 0, bm.id, 300, 0, { duration: 60, dealt: 0, taken: 2, abilityId: "AOmi", mana: 0 }, true);
  const [req] = w.drainSummonRequests();
  w.initIllusion(image, bm.id, req.illusion);
  const hp0 = image.maxHp, agi0 = image.agi;
  w.gainXp(bm, 200);
  check("a hero who gains a level takes his Mirror Image up with him, stats and all", bm.level === 2 && image.level === 2 && image.xp === bm.xp && image.maxHp === bm.maxHp && image.maxHp > hp0 && image.agi === bm.agi && image.agi > agi0, [bm.level, image.level, bm.maxHp, image.maxHp, bm.agi, image.agi]);
  bm.level = image.level = 1; bm.xp = image.xp = 0;
  w.gainXp(bm, 800);
  check("+800: the hero is level 3 and his Mirror Image level 2", bm.level === 3 && image.level === 2, [bm.level, image.level]);
  w.gainXp(bm, 800);
  check("…then 5 and 3", image.level === 3, [bm.level, image.level]);
  w.setHeroLevel(bm.id, 8);
  check("a script's level still lifts both", bm.level === 8 && image.level === 8, [bm.level, image.level]);

  const mk = hero(w, "Hmkg", 0, 600, 1);
  mk.level = 1; mk.xp = 0;
  const copy = copyOf(w, mk);
  w.gainXp(mk, 800);
  check("a WAND's copy earns nothing", mk.level === 3 && copy.level === 1 && copy.xp === 0, [mk.level, copy.level, copy.xp]);
}
// ── what destroys one at a touch ────────────────────────────────────────────────────────────────
{
  const at = (id, caster) => {
    const w = S.world(96);
    const c = hero(w, caster, 0, 0, 0, { mana: 1000, maxMana: 1000 });
    const foot = spawn(w, "hfoo", 200, 0, 1, IDLE);
    const im = copyOf(w, foot);
    const error = refusal(w, c, im, id);
    cast(w, id, c, im);
    return { error, gone: !w.units.get(im.id), hers: [...w.units.values()].filter((u) => u.owner === 0 && u !== c).length, caster: w.units.has(c.id), gold: w.stashOf(0).gold };
  };
  for (const [name, id, caster] of [["Hex", "AOhx", "Oshd"], ["Polymorph", "Aply", "hsor"], ["Charm", "ANch", "Nbrn"], ["Transmute", "ANtm", "Nalc"], ["Possession", "Aps2", "uban"]]) {
    const got = at(id, caster);
    check(`${name} may be cast at a copy, and there is nothing left of it`, got.error === null && got.gone && got.hers === 0 && got.caster && got.gold === 0, got);
  }
  const w = S.world(96);
  const c = hero(w, "Oshd", 0, 0, 0);
  const wolf = spawn(w, "osw1", 200, 0, 1, { ...IDLE, isSummon: true, summonLeft: 40 });
  check("…while a real summon still refuses a Hex", refusal(w, c, wolf, "AOhx") !== null, refusal(w, c, wolf, "AOhx"));
}
// ── the drains, a second into the beam ──────────────────────────────────────────────────────────
for (const [name, id, type] of [["Life Drain", "ANdr", "Nbrn"], ["Siphon Mana", "AHdr", "Hblm"]]) {
  const w = S.world(96);
  const c = hero(w, type, 0, 0, 0, { mana: 1000, maxMana: 1000 });
  c.abilities.find((a) => a.id === id).level = 1;
  const mage = spawn(w, "Hamg", 200, 0, 1, { isHero: true, ...IDLE });
  const im = copyOf(w, mage);
  im.mana = 100;
  w.issueCast(c.id, def(id).code, im.id);
  let t = 0;
  let gone = 0;
  let began = 0;
  while (t < 6 && !gone) { run(w, S.DT); t += S.DT; if (!began && w.drains.length) began = t; if (!w.units.get(im.id)) gone = t; }
  check(`${name} destroys a copy about a second into its beam`, began > 0 && gone > 0 && near(gone - began, 1, 0.3), [began, gone]);
}
// ── what refuses one ────────────────────────────────────────────────────────────────────────────
{
  const w = S.world(96);
  const c = spawn(w, "hspt", 0, 0, 0, IDLE);
  const im = copyOf(w, spawn(w, "hfoo", 200, 0, 1, IDLE));
  const mine = copyOf(w, spawn(w, "hfoo", 200, 200, 0, IDLE));
  const we = spawn(w, "hwat", 0, 200, 1, { ...IDLE, isSummon: true, summonLeft: 40 });
  check("Control Magic wants a summoned unit, and a copy is none", refusal(w, c, im, "Acmg") === "Needsummoned" && refusal(w, c, we, "Acmg") === null, [refusal(w, c, im, "Acmg"), refusal(w, c, we, "Acmg")]);
  for (const id of ["ANpr", "ANsa"]) check(`${id} has a line of its own for one`, refusal(w, c, mine, id) === "Notillusion", refusal(w, c, mine, id));
}
// ── the blow, the Amulet, the bracers, the fire ─────────────────────────────────────────────────
{
  const w = S.world(96);
  const im = copyOf(w, spawn(w, "hfoo", 0, 0, 0, IDLE));
  const h = hero(w, "Otch", 90, 0, 1);
  run(w, 0.1);
  h.hp = 100;
  const salve = give(h, "hslv");
  w.useItem(h.id, h.inventory.indexOf(salve), h.id, h.x, h.y);
  run(w, 0.5);
  const poured = h.buffs.some((b) => (b.group ?? "").startsWith("item:regen"));
  const hp = h.hp;
  w.applyDamage(h, 12, im.id, "normal", "", false);
  check("a copy's harmless hit ends a Healing Salve", poured && h.hp >= hp && !h.buffs.some((b) => (b.group ?? "").startsWith("item:regen")), [poured, h.buffs.map((b) => b.group)]);
}
{
  const left = (item) => {
    const w = S.world(96);
    const mk = hero(w, "Hmkg", 0, 0, 0);
    const tc = hero(w, "Otch", 300, 0, 1);
    if (item) give(tc, item);
    run(w, 0.1);
    const im = copyOf(w, tc);
    run(w, 0.5);
    const before = im.hp;
    cast(w, "AHtb", mk, im, 3);
    run(w, 2);
    return Math.round(before - (w.units.get(im.id)?.hp ?? 0));
  };
  const plain = left(null);
  check("an Amulet of Spell Shield blocks nothing on a copy", plain > 300 && near(left("spsh"), plain, 3), [plain, left("spsh")]);
  check("…and Runed Bracers cut nothing", near(left("brac"), plain, 3), [plain, left("brac")]);
}
{
  const burn = (copy) => {
    const w = S.world(96, { tech: true });
    w.tech.setResearchLevel(0, "Robf", 1);
    let gun = spawn(w, "ocat", 0, 0, 0, IDLE);
    if (copy) gun = copyOf(w, gun);
    run(w, 0.1);
    const foot = spawn(w, "hfoo", 600, 0, 1, IDLE);
    w.applyShellPassives(gun, 600, 0);
    const fields = w.spellFields.length;
    run(w, 3);
    return [fields > 0, foot.hp < foot.maxHp];
  };
  check("a Demolisher's Burning Oil burns", JSON.stringify(burn(false)) === "[true,true]", burn(false));
  check("…and its copy's burns nobody", JSON.stringify(burn(true)) === "[true,false]", burn(true));
}
// ── the card ────────────────────────────────────────────────────────────────────────────────────
{
  const w = S.world(96);
  const bm = hero(w, "Obla", 0, 0, 0);
  for (const a of bm.abilities) a.level = 2;
  const im = copyOf(w, bm);
  check("a copy keeps the ranks its card shows", im.cardRanks.AOcr === 2 && im.abilities.find((a) => a.id === "AOcr").level === 0, [im.cardRanks, im.abilities]);
}
finish();
