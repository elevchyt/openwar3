// Who resists what, off FunnyWarcraft3's boards of the live client: "Everything about Resistant
// Skin", "Resistant Skin and Spell Immunity", "Everything about Doom", "… Sleep", "… Unstable
// Concoction" and "… Spells beyond Visibility". Real stock tables, so it needs the install.
const { openStockWorld } = require("../stock-world.cjs");
const S = openStockWorld();
const { finish, spawn, run, abilities } = S;
const check = (label, ok, seen) => S.check(ok ? label : `${label} — saw ${JSON.stringify(seen)}`, !!ok, true);
const IDLE = { weapons: [], weapon: null };
const def = (id) => abilities.get(id);
const cast = (w, code, c, t, rank = 1) => w.applySpellEffect(def(code).code, rank, c, { targetId: t.id, x: t.x, y: t.y }, def(code));
const refusal = (w, c, t, id) => w.targetError(c, t, def(id).targetFlags, def(id).code);
const buff = (u, kind, group) => u.buffs.find((b) => b.kind === kind && (!group || b.group === group));
const near = (a, b, e = 0.05) => Math.abs(a - b) <= e;

// ── on-hit effects take the hero column of a Resistant Skin and of a level 6 creep ──────────────
{
  const w = S.world(64, { tech: true });
  const from = spawn(w, "ohun", 0, 0, 0, IDLE);
  const bodies = {
    footman: spawn(w, "hfoo", 200, 0, 1, IDLE), tauren: spawn(w, "otau", 400, 0, 1, IDLE),
    creep3: spawn(w, "nogr", 600, 0, 1, { ...IDLE, isCreep: true }), creep7: spawn(w, "nogl", 800, 0, 1, { ...IDLE, isCreep: true }),
  };
  run(w, 0.1);
  for (const id of ["Aven", "Aspo", "AIob", "Afrb"]) {
    const d = def(id); const lvl = d.levelData[0];
    const worn = {};
    for (const [k, t] of Object.entries(bodies)) {
      t.buffs = [];
      w.runOrbPart(from, t, w.orbOf(d, 1), 10);
      worn[k] = Math.max(0, ...t.buffs.map((b) => b.timeLeft));
    }
    check(`${id}: a Footman wears it for ${lvl.duration}`, near(worn.footman, lvl.duration) && near(worn.creep3, lvl.duration), JSON.stringify(worn));
    check(`${id}: a Tauren and a level 7 creep for ${lvl.heroDuration}`, near(worn.tauren, lvl.heroDuration) && near(worn.creep7, lvl.heroDuration), JSON.stringify(worn));
  }
  const crash = def("Achd");
  bodies.tauren.buffs = [];
  w.dizzy(bodies.tauren, crash, from.id);
  check("a Tauren out of a crashed Zeppelin is dizzy for 30, not 60", near(buff(bodies.tauren, "slow", "dizzy").timeLeft, 30));
  const minion = def("ANba").levelData[0];
  check("no Dark Minion out of a Tauren or a level 7 creep", w.blackArrowTakes(bodies.footman, minion) && !w.blackArrowTakes(bodies.tauren, minion) && !w.blackArrowTakes(bodies.creep7, minion));
}

// ── who may be aimed at ─────────────────────────────────────────────────────────────────────────
{
  const w = S.world(64, { tech: true });
  const c = spawn(w, "hfoo", 0, 0, 0, IDLE);
  c.abilities = ["Apos", "ANdo", "Aply", "ANch", "ANtm", "Adev"].map((id) => ({ id, code: def(id).code, level: 1, cooldownLeft: 0 }));
  const t = (type, over = {}) => spawn(w, type, 300, 300, 1, { ...IDLE, ...over });
  const ogre = t("nogl", { isCreep: true }); const small = t("nogr", { isCreep: true });
  const bear = t("ngz3"); const wyrm = t("ufro"); const elemental = t("hwt3"); const tauren = t("otau"); const dryad = t("edry"); const hero = t("Hpal", { isHero: true });
  for (const id of ["Apos", "ANdo", "Aply", "ACpy"]) check(`a level 7 creep is too powerful for ${id}`, refusal(w, c, ogre, id) === "Creeptoopowerful", refusal(w, c, ogre, id));
  for (const id of ["Apos", "ANdo", "Aply"]) check(`…a level 3 one is not (${id})`, refusal(w, c, small, id) === null, refusal(w, c, small, id));
  check("…nor is the level 7 one for Ensnare or Hex", refusal(w, c, ogre, "Aens") === null && refusal(w, c, ogre, "AOhx") === null);
  // `nonhero` alone is no level cap, on 1.30.4 and on Reforged 3.0.1 alike (tools/creep-level-lab)…
  for (const id of ["ACen", "Aenr", "Aenw", "ANpa", "ACpa", "ANfd", "ACfd"]) check(`…nor for ${id}, which names no level of its own`, refusal(w, c, ogre, id) === null, refusal(w, c, ogre, id));
  for (const id of ["ACen", "Aenr", "ANpa", "ACfd"]) check(`…but a Tauren's skin refuses ${id}`, refusal(w, c, tauren, id) === "Resistantskin", refusal(w, c, tauren, id));
  // …and the creeps' Charm says 6 where the Dark Ranger's says 5.
  const charmer = (id) => { const u = spawn(w, "hfoo", 0, 300, 0, IDLE); u.abilities = [{ id, code: "ANch", level: 1, cooldownLeft: 0 }]; return u; };
  const six = t("nowe", { isCreep: true }); const wild = charmer("ACch"); const ranger = charmer("ANch");
  check("the creeps' Charm takes a level 6 creep and no level 7 one", refusal(w, wild, six, "ACch") === null && refusal(w, wild, ogre, "ACch") === "Creeptoopowerful", refusal(w, wild, six, "ACch"));
  check("…the Dark Ranger's no level 6 one", refusal(w, ranger, six, "ANch") === "Creeptoopowerful", refusal(w, ranger, six, "ANch"));
  check("spell immunity stops the creeps' Charm, not the Dark Ranger's", refusal(w, wild, dryad, "ACch") === "Immunetomagic" && refusal(w, ranger, dryad, "ANch") === null, refusal(w, wild, dryad, "ACch"));
  check("…nor Finger of Death", refusal(w, c, dryad, "ANfd") === null, refusal(w, c, dryad, "ANfd"));
  const life = dryad.hp;
  cast(w, "ANfd", c, dryad);
  check("…which does her no damage", dryad.hp === life, [life, dryad.hp]);
  check("a player's level 6 BEAR is a creep to Doom and Charm", refusal(w, c, bear, "ANdo") === "Creeptoopowerful" && refusal(w, c, bear, "ANch") === "Creeptoopowerful");
  check("…a Frost Wyrm and a Water Elemental of level 6 are not", refusal(w, c, wyrm, "ANch") === null && refusal(w, c, elemental, "ANdo") === null, [refusal(w, c, wyrm, "ANch"), refusal(w, c, elemental, "ANdo")]);
  check("the line for a Tauren names the skin, and for a hero the hero", refusal(w, c, tauren, "ANch") === "Resistantskin" && refusal(w, c, hero, "ANch") === "Nohero", refusal(w, c, tauren, "ANch"));
  for (const id of ["Aens", "Aweb", "Adev", "ANch", "ANtm", "ANdo"]) if (id !== "Aweb") check(`a Dryad's immunity does not stop ${id}`, refusal(w, c, dryad, id) === null, refusal(w, c, dryad, id));
  check("…it does stop Possession and Hex", refusal(w, c, dryad, "Apos") === "Immunetomagic" && refusal(w, c, dryad, "AOhx") === "Immunetomagic");
  cast(w, "Aens", c, dryad);
  check("…and the net holds her its full 9 seconds", dryad.buffs.some((b) => near(b.timeLeft, 9)), JSON.stringify(dryad.buffs.map((b) => [b.kind, b.timeLeft])));
  cast(w, "AUsl", c, bear, 3); cast(w, "AUsl", c, wyrm, 3);
  check("rank 3 Sleep: the bear 12, the Frost Wyrm 55", near(buff(bear, "sleep").timeLeft, 12) && near(buff(wyrm, "sleep").timeLeft, 55));
}

// ── Avatar and Bladestorm outlast a dispel; the Anti-magic Potion does not ──────────────────────
{
  const w = S.world(64);
  const king = spawn(w, "Hmkg", 0, 0, 0, { isHero: true, ...IDLE }); const master = spawn(w, "Obla", 300, 0, 0, { isHero: true, ...IDLE });
  const drinker = spawn(w, "Hpal", 600, 0, 0, { isHero: true, ...IDLE });
  cast(w, "AHav", king, king); cast(w, "AOww", master, master); cast(w, "AIxs", drinker, drinker);
  run(w, 0.1);
  for (const u of [king, master, drinker]) { w.dispelUnit(u); w.recomputeStats(u); }
  check("Avatar and Bladestorm stand after a dispel", king.magicImmune && master.magicImmune);
  check("…the potion's immunity is gone", !drinker.magicImmune);
}

// ── The older Anti-magic Shell (`Aams`, `ACam`: DataC 0) is spell immunity for its 90 seconds ────
for (const id of ["Aams", "ACam"]) {
  const w = S.world(64, { tech: true });
  const banshee = spawn(w, "uban", 0, 0, 0, { ...IDLE, mana: 500 });
  const ghoul = spawn(w, "ugho", 300, 0, 0, IDLE); const bare = spawn(w, "ugho", 300, 100, 0, IDLE);
  const king = spawn(w, "Hmkg", 500, 0, 1, { isHero: true, ...IDLE });
  check(`${id}: (a Storm Bolt may be aimed at the Ghoul before it)`, refusal(w, king, ghoul, "AHtb") === null);
  cast(w, id, banshee, ghoul);
  run(w, 0.1);
  const worn = buff(ghoul, "magicImmune", "antimagic");
  check(`${id}: the Ghoul is spell immune for 90 s, wearing [Bams]`, ghoul.magicImmune && near(worn.timeLeft, 90, 0.2) && worn.buffId === "Bams", JSON.stringify(worn));
  check("…a Storm Bolt is refused on it", refusal(w, king, ghoul, "AHtb") === "Immunetomagic", refusal(w, king, ghoul, "AHtb"));
  check("…and so is a friend's Unholy Frenzy, and a second shell", refusal(w, banshee, ghoul, "Auhf") === "Immunetomagic" && refusal(w, banshee, ghoul, id) === "Immunetomagic");
  const before = [ghoul.hp, bare.hp];
  cast(w, "AHtc", king, king);
  run(w, 0.2);
  check("…a Thunder Clap hurts the Ghoul beside it and not this one", ghoul.hp >= before[0] && bare.hp < before[1], [before, ghoul.hp, bare.hp]);
  w.dispelUnit(ghoul); w.recomputeStats(ghoul);
  check("…and a dispel ends it", !ghoul.magicImmune);
  cast(w, id, banshee, bare);
  run(w, 0.1);
  buff(bare, "magicImmune", "antimagic").timeLeft = 0.2;
  run(w, 0.5);
  check("…as its clock does", !bare.magicImmune);
}
{
  const w = S.world(64, { tech: true });
  const banshee = spawn(w, "uban", 0, 0, 0, IDLE); const ghoul = spawn(w, "ugho", 300, 0, 0, IDLE);
  cast(w, "Aam2", banshee, ghoul);
  run(w, 0.1);
  check("the Frozen Throne Banshee's own shell is still a 300-point pool, not immunity", !ghoul.magicImmune && buff(ghoul, "spellAbsorb", "antimagic").value === 300);
}

// ── Doom ────────────────────────────────────────────────────────────────────────────────────────
{
  const w = S.world(64, { tech: true });
  const lord = spawn(w, "Npld", 0, 0, 0, { isHero: true, ...IDLE });
  const priest = spawn(w, "hmpr", 400, 0, 1, { ...IDLE, mana: 200 }); const hurt = spawn(w, "hfoo", 500, 0, 1, { ...IDLE });
  hurt.hp = 100;
  cast(w, "ANdo", lord, priest);
  run(w, 0.1);
  check("a doomed Priest is silenced and heals nobody", priest.silenced && !w.issueCast(priest.id, "Ahea", hurt.id));
  check("…but may still walk", w.issueMove(priest.id, 700, 0) !== false && priest.order === "move");
  const slow = def("ANdo").levelData[0].data[4];
  check("…at the pace DataE leaves it, down to the floor every unit has", slow > 0 && near(priest.speed, Math.max(150, priest.baseSpeed * (1 - slow)), 1), `${priest.speed} of ${priest.baseSpeed}`);
  w.dispelUnit(priest); w.recomputeStats(priest);
  check("…and no dispel ends it", priest.silenced && !!buff(priest, "dot", "doom"));
  const kodo = spawn(w, "okod", 900, 0, 0, IDLE);
  check("a doomed unit is not to be devoured", refusal(w, kodo, priest, "Adev") === "Cantdevour");
  const peon = spawn(w, "hpea", -400, 0, 1, IDLE);
  cast(w, "ANdo", lord, peon);
  check("a doomed Peasant works no more", !w.issueReturnResources(peon.id) && !w.issueRepair(peon.id, hurt.id, 1, 0, 0));
  const beast = spawn(w, "nqb1", 0, 600, 1, { ...IDLE, isSummon: true, summonLeft: 1, summonMax: 70 }); beast.unsummonArt = "x.mdl";
  cast(w, "ANdo", lord, beast);
  w.summonRequests.length = 0;
  w.expireSummon(beast);
  check("a summon whose time runs out under Doom leaves its Doom Guard", w.summonRequests.filter((r) => r.unitId === "nba2" && r.owner === 0).length === 1);
}

// ── Sleep: nothing that burns by the second is felt ─────────────────────────────────────────────
{
  const w = S.world(64);
  const foe = spawn(w, "Udre", 0, 0, 0, { isHero: true, ...IDLE });
  const grunt = spawn(w, "ogru", 400, 0, 1, IDLE); const awake = spawn(w, "ogru", 700, 0, 1, IDLE);
  cast(w, "AUsl", foe, grunt, 3);
  for (const g of [grunt, awake]) cast(w, "AEer", foe, g);
  const full = grunt.maxHp;
  run(w, 3.5); // past Sleep's own 2 s of invulnerability
  check("roots take nothing off a sleeper and do not wake him", grunt.hp === full && grunt.magicSleep, grunt.hp);
  check("…and do hurt one who is awake", awake.hp < full - 20, awake.hp);
  const dryad = spawn(w, "edry", 500, 0, 0, IDLE); const mate = spawn(w, "edry", 500, 100, 1, IDLE);
  cast(w, "Aadm", dryad, grunt); run(w, 0.05);
  check("an ENEMY Dryad's Abolish Magic leaves him asleep", grunt.magicSleep);
  cast(w, "Aadm", mate, grunt); run(w, 0.05);
  check("…a friend's wakes him", !grunt.magicSleep);
}

// ── Unstable Concoction: armour, and no immunity ────────────────────────────────────────────────
{
  const w = S.world(64);
  const left = (type, hp, armor) => {
    const rider = spawn(w, "otbr", 0, 0, 0, IDLE); const t = spawn(w, type, 50, 0, 1, { ...IDLE, hp, maxHp: hp });
    t.armor = armor; t.hp = hp;
    cast(w, "Auco", rider, t);
    return [Math.round(t.hp), !w.units.has(rider.id)];
  };
  const two = left("owyv", 570, 2); const seven = left("owyv", 570, 7); const wall = left("ubsp", 850, 7);
  check("a Wind Rider of 570 keeps 34 at armour 2 and 147 at armour 7", near(two[0], 34, 1) && near(seven[0], 147, 1), JSON.stringify([two, seven]));
  check("a spell-immune Destroyer takes it too", near(wall[0], 850 - 600 / 1.42, 1), JSON.stringify(wall));
  check("the Batrider goes with it", two[1]);
}
{
  const w = S.world(96);
  const rider = spawn(w, "otbr", 0, 0, 0, IDLE); const t = spawn(w, "owyv", 900, 0, 1, { ...IDLE, hp: 5000, maxHp: 5000 });
  rider.abilities.push({ id: "Auco", code: "Auco", level: 1, cooldownLeft: 0 });
  const ok = w.issueCast(rider.id, "Auco", t.id);
  let top = 0; let close = Infinity;
  for (let i = 0; i < 600 && w.units.has(rider.id); i++) { w.tick(S.DT); top = Math.max(top, rider.speed); close = Math.hypot(t.x - rider.x, t.y - rider.y); }
  check("he flies into his target first, faster than he flies otherwise", ok && !w.units.has(rider.id) && close < 120 && top > 400, `${ok} ${close.toFixed(0)} ${top}`);
}

// ── what only strikes the seen ──────────────────────────────────────────────────────────────────
{
  const hits = (id, rank = 1, wait = 0) => {
    const w = S.world(64);
    w.visibleToTeam = (team, x) => team !== 0 || x < 220;
    const c = spawn(w, "Ofar", 0, 0, 0, { isHero: true, ...IDLE });
    const seen = spawn(w, "hfoo", 180, 0, 1, IDLE); const fog = [spawn(w, "hfoo", 300, 0, 1, IDLE), spawn(w, "hfoo", 380, 0, 1, IDLE)];
    cast(w, id, c, seen, rank);
    if (wait) run(w, wait);
    return [seen, ...fog].map((u) => u.hp < u.maxHp - 5);
  };
  check("Chain Lightning does not leap into the fog", JSON.stringify(hits("AOcl", 1, 1)) === "[true,false,false]", JSON.stringify(hits("AOcl", 1, 1)));
  check("nor do a Warden's knives", JSON.stringify(hits("AEfk", 1, 1)) === "[true,false,false]", JSON.stringify(hits("AEfk", 1, 1)));
  check("Thunder Clap asks nobody", hits("AHtc", 3)[0] && hits("AHtc", 3)[1]);
  const w = S.world(64);
  w.exploredByTeam = (team, x) => x < 300;
  const warden = spawn(w, "Ewar", 0, 0, 0, { isHero: true, ...IDLE, mana: 500 });
  warden.abilities = [{ id: "AEbl", code: "AEbl", level: 1, cooldownLeft: 0 }];
  check("Blink: \"Must explore there first.\"", w.castError(warden.id, "AEbl", 0, 600, 0) === "Cantsee" && !w.issueCast(warden.id, "AEbl", 0, 600, 0));
  check("…and goes where she has been", w.castError(warden.id, "AEbl", 0, 250, 0) === null);
  check("…but not a step: DataB is the least a Blink goes", w.castError(warden.id, "AEbl", 0, 150, 0) === "UnderRange");
}
finish("sim-resist");
