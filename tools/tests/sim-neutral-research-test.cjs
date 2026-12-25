// Which abilities want their research from a NEUTRAL unit: the rows whose `checkDep` is 1
// (AbilityDef.checkDep, SimWorld.unitMeets), as the Creep Lab measured it on the original client
// (tools/creep-lab/README.md). Run with the REAL tech tree in the world: the other creep tests have
// none, and a world without one lets everybody cast everything.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const { openStockWorld } = require("../stock-world.cjs");
const S = openStockWorld();
if (!S) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
const { spawn, check, finish, abilities, units, load, edition: E } = S;
const HOSTILE = 12; // PLAYER_NEUTRAL_AGGRESSIVE
const PASSIVE = 15;
const IDLE = { weapons: [], weapon: null };
const creepOf = (w, id, x, y, over = {}) => spawn(w, id, x, y, -1, { team: -1, isCreep: true, guardX: x, guardY: y, aggroRange: 500, canSleep: false, ...over });
const codeOf = (id) => abilities.get(id).code;
const live = (w, u, id) => w.unitMeets(u, id);
const refused = (w, u, id) => w.castUseError(u.id, codeOf(id)) !== null;

console.log("the creep copies ask for nothing, though the row names the racial research");
{
  const w = S.world(96, { tech: true });
  for (const [unit, id, tech] of [["nftt", "ACen", "Roen"], ["nmrr", "ACen", "Roen"], ["nkog", "ACdm", "Resi"], ["nfsp", "ACdm", "Resi"], ["nepl", "Aap3", "Rupc"]]) {
    const u = creepOf(w, unit, 0, 0, IDLE);
    check(`${unit} has ${id}`, units.get(unit).abilities.includes(id), true);
    check(`…whose row names ${tech}`, w.tech.missing(HOSTILE, id), [tech]);
    check("…and it is live", live(w, u, id), true);
  }
}

console.log("\na racial row is asked in a neutral's hands too, and answered by the neutral's own research");
{
  const w = S.world(96, { tech: true });
  const raider = creepOf(w, "orai", 0, 0, IDLE);
  const sorc = creepOf(w, "hsor", 200, 0, { ...IDLE, mana: 500, maxMana: 500 });
  const siren = creepOf(w, "nnsw", 400, 0, { ...IDLE, mana: 500, maxMana: 500 });
  check("a neutral Raider has no Ensnare", [live(w, raider, "Aens"), refused(w, raider, "Aens")], [false, true]);
  check("a neutral Sorceress has no Polymorph", [live(w, sorc, "Aply"), refused(w, sorc, "Aply")], [false, true]);
  check("…but her Slow wants nothing", [live(w, sorc, "Aslo"), refused(w, sorc, "Aslo")], [true, false]);
  check("a neutral Naga Siren has no Frost Armor", live(w, siren, "ACfu"), false);
  w.tech.setResearchLevel(HOSTILE, "Roen", 1);
  w.tech.setResearchLevel(HOSTILE, "Rhst", 1);
  check("Ensnare researched for Neutral Hostile: the Raider throws it", [live(w, raider, "Aens"), refused(w, raider, "Aens")], [true, false]);
  check("one level of Sorceress Training is not the two Polymorph asks", live(w, sorc, "Aply"), false);
  w.tech.setResearchLevel(HOSTILE, "Rhst", 2);
  check("…two are", [live(w, sorc, "Aply"), refused(w, sorc, "Aply")], [true, false]);
  const guest = spawn(w, "orai", 0, 300, -1, { team: -2, neutralPassive: true, ...IDLE });
  check("Neutral Passive did not research it", live(w, guest, "Aens"), false);
  w.tech.setResearchLevel(PASSIVE, "Roen", 1);
  check("…until it does", live(w, guest, "Aens"), true);
  const mine = spawn(w, "orai", 0, 600, 0, IDLE);
  check("a player's Raider still answers for its player", live(w, mine, "Aens"), false);
}

console.log("\na map's own edit of the column (`achd`, \"Check Dependencies\") is read");
{
  const { MappedData } = require(join(S.REPO, "node_modules", "mdx-m3-viewer", "dist", "cjs", "utils", "mappeddata.js"));
  const { writeAbilityField, readAbilityField } = load("data", "objectData.js");
  const meta = new MappedData(Buffer.from(S.vfs.rawBytes("Units\\AbilityMetaData.slk")).toString("latin1"));
  const def = { ...abilities.get("Aens") };
  check("Ensnare asks", readAbilityField(def, "achd", 0, meta), true);
  writeAbilityField(def, "achd", 0, 0, meta);
  check("…and unticked it does not", [def.checkDep, readAbilityField(def, "achd", 0, meta)], [false, false]);
}

console.log("\nin a fight: the camp's Trapper throws its net, a neutral Raider never does");
{
  const { CreepCaster } = load("ai", "creeps.js");
  const netted = (type, research) => {
    const w = S.world(200, { tech: true });
    if (research) w.tech.setResearchLevel(HOSTILE, "Roen", 1);
    const caster = new CreepCaster(w, abilities);
    caster.eager = true; // at the first chance: whether it may, not how long it waits
    const camp = creepOf(w, type, S.C, S.C);
    const step = (secs) => { for (let t = 0; t < secs; t += S.DT) { caster.tick(S.DT); w.tick(S.DT); } };
    spawn(w, "hfoo", S.C + 250, S.C, 0, { baseMaxHp: 5000, maxHp: 5000, hp: 5000 });
    step(4); // the fight is on; the net is for who walks into it (docs/creeps.md)
    const late = spawn(w, "hfoo", S.C + 1500, S.C, 0);
    w.issueAttack(late.id, camp.id);
    let hit = false;
    for (let t = 0; t < 15 && !hit; t += S.DT) {
      step(S.DT);
      hit = late.buffs.some((b) => b.group === "ensnare" || b.kind === "root");
    }
    return hit;
  };
  check("a Forest Troll Trapper nets a Footman", netted("nftt", false), true);
  check("a Raider nobody researched for does not", netted("orai", false), false);
  check("…and does once Neutral Hostile has Ensnare", netted("orai", true), true);
}

console.log("\nhired and charmed");
{
  const w = S.world(96, { tech: true });
  const ranger = spawn(w, "Nbrn", 0, 0, 0, { isHero: true, ...IDLE });
  const charm = (t) => { w.applySpellEffect("ANch", 1, ranger, { targetId: t.id, x: t.x, y: t.y }, abilities.get("ANch")); return t; };
  const trapper = charm(creepOf(w, "nftt", 300, 0, IDLE));
  check("a charmed Trapper keeps its Ensnare", [trapper.owner, live(w, trapper, "ACen")], [0, true]);
  const priest = spawn(w, "nfsp", 300, 200, 0, IDLE);
  check("a Shadow Priest of ours has Abolish Magic, researched by nobody", live(w, priest, "ACdm"), true);
  const raider = charm(creepOf(w, "orai", 300, 400, IDLE));
  check("a charmed neutral Raider brings no Ensnare it never had", [raider.owner, live(w, raider, "Aens")], [0, false]);
  w.tech.setResearchLevel(0, "Roen", 1);
  check("…and has it when its new owner researches it", live(w, raider, "Aens"), true);
}

console.log("\nevery neutral unit of every data set: what the research takes from it is these rows and no other");
{
  const { loadAbilityRegistry, KNOWN_ABILITIES } = load("data", "abilities.js");
  const { loadUnitRegistry } = load("data", "units.js");
  const { loadTechRegistry } = load("data", "techtree.js");
  const NAGA = ["nmyr:ANen", "nmyr:Asb1", "nmys:Asb1", "nnsu:ACfu", "nnsu:Acny", "nnsw:ACfu", "nnsw:Acny", "nsbs:Asb3", "nsnp:Asb3", "nwgs:Andm"];
  // Not creeps: the campaigns' orcs, priest and catapult.
  const OTHERS = ["ncat:Abof", "nchg:Asal", "nchr:Aens", "nchr:Asal", "ncpn:Asal", "nemi:Adis", "nemi:Ainf"];
  // The naga's Frost Armor on two of Reign of Chaos's CREEPS is not among them: a `version` 1 row,
  // which that game does not have at all (sim-edition-data-test).
  const ROC = ["nchg:Asal", "nchr:Aens", "nchr:Asal", "ncpn:Asal", "nemi:Adis", "nemi:Ainf"];
  for (const [edition, set, want] of [["tft", "melee", [...NAGA, ...OTHERS]], ["tft", "custom", [...NAGA, ...OTHERS]], ["roc", "melee", ROC], ["roc", "custom", ROC]]) {
    E.setEdition(edition);
    E.setMapDataSet(set);
    const abil = loadAbilityRegistry(S.vfs), reg = loadUnitRegistry(S.vfs), tech = loadTechRegistry(S.vfs);
    const got = [];
    for (const def of reg.all()) {
      if (!/^n/.test(def.id)) continue;
      for (const id of def.abilities) {
        const a = abil.get(id);
        if (a && KNOWN_ABILITIES[a.code] && a.checkDep !== false && tech.requirements(id).length) got.push(`${def.id}:${id}`);
      }
    }
    check(`${edition} ${set}`, got.sort(), [...want].sort());
  }
  E.setEdition("tft");
  E.setMapDataSet("melee");
}

finish();
