// The Items Lab's scenes (tools/items-lab/README.md): who stands where, who carries what, and who does
// what to whom at which second. lab.j plays them, make-map.mjs turns them into its steps.
//
// A test is a list of steps on a clock of its own. Coordinates are from the middle of its arena, seats
// are BLUE (the side that carries), RED (its enemy), ALLY (an ally of blue), HOSTILE, PASSIVE.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { readTables, REPO } from "../creep-lab/tables.mjs";

const require = createRequire(import.meta.url);
const { MappedData } = require(path.join(REPO, "node_modules/mdx-m3-viewer/dist/cjs/utils/mappeddata.js"));
const UNITS = path.join(REPO, "Warcraft III", "ExtractedData", "merged", "Units");

export const BLUE = 0, RED = 1, ALLY = 2, HOSTILE = 3, PASSIVE = 4;

/** Step kinds, in the order lab.j's DoStep splits them. */
export const OPS = [
  "UNIT",
  "GIVE", "GROUND", "USE", "USET", "USEP", "PICK", "DROP", "HAND", "CHARGES", "GONE",
  "CAST", "CASTT", "CASTP", "ORDER", "ORDERT", "ORDERP",
  "LIFE", "LIFEP", "MANAP", "ABIL", "STRIP", "LEARN", "LEVEL", "TOUGH", "DEEP", "DICE", "KILL", "PAUSE", "PLACE", "HURT", "REVIVE", "COOL", "DEADLINE",
  "CORPSE", "HOUR", "CLOCK", "TELL", "TECH", "ITEMS", "TREE",
];
export const OP_LAST = { ITEM: "GONE", ORDER: "ORDERP", STATE: "DEADLINE" };

/** Worth watching for in every test. */
const COMMON_BUFFS = ["BTLF", "BSTN", "BPSE", "Bfro", "BNss", "BNse", "Binv", "BOwk", "Bvul", "Bdet", "BIil"];

/** Orders no table states for the base code. */
const ORDERS = { Aply: "polymorph", ANfb: "firebolt", ANfd: "fingerofdeath", AHdr: "drain", ANdr: "drain", ANpa: "parasite", AHca: "coldarrows", AUin: "dreadlordinferno", Advm: "devourmagic" };

function readItems() {
  const m = new MappedData();
  m.load(fs.readFileSync(path.join(UNITS, "ItemData.slk"), "utf8"));
  const cell = (id, c) => (m.getRow(id)?.string(c) ?? "").trim();
  return Object.keys(m.map).filter((id) => /^\w{4}$/.test(id) && cell(id, "class")).map((id) => ({
    id, name: cell(id, "comment"), abils: cell(id, "abilList").split(",").map((x) => x.trim()).filter((x) => /^\w{4}$/.test(x)),
    usable: cell(id, "usable") === "1", powerup: cell(id, "powerup") === "1", group: cell(id, "cooldownID"), uses: Number(cell(id, "uses")) || 0,
  }));
}

export function programme() {
  const t = readTables("tft");
  const abil = new MappedData();
  abil.load(fs.readFileSync(path.join(UNITS, "AbilityData.slk"), "utf8"));
  const col = (id, c) => (abil.getRow(id)?.string(c) ?? "").trim();
  const buffsOf = (id) => ["BuffID1", "BuffID2", "BuffID3", "EfctID1", "EfctID2"].flatMap((c) => col(id, c).split(",")).map((x) => x.trim()).filter((x) => /^\w{4}$/.test(x));
  const items = readItems();
  const item = new Map(items.map((i) => [i.id, i]));
  const orderOf = (a) => ORDERS[a] ?? ORDERS[col(a, "code")] ?? t.orderOf(a);

  const tests = [];
  class Test {
    constructor(group, name, len, alone) {
      Object.assign(this, { group, name, len, alone, steps: [], buffs: new Set(COMMON_BUFFS), t: 0, bag: 0, units: {}, items: {} });
      tests.push(this);
    }
    at(s) { this.t = s; return this; }
    step(op, a = 0, b = 0, c = 0, x = 0, y = 0, s = "") {
      if (!OPS.includes(op)) throw new Error(op);
      this.steps.push({ t: this.t, op, a, b, c, x, y, s });
      return this;
    }
    watch(...ids) { for (const id of ids) this.buffs.add(id); return this; }
    /** calm: strikes nobody; hold: stands; dry: no mana until it casts. */
    unit(k, id, seat, x, y, { calm = true, hold = true, dry = false, face = 270, abils = [], tough = 0, life = 1, mana = 1 } = {}) {
      this.units[k] = id;
      this.step("UNIT", k, id, seat + 8 * ((calm ? 1 : 0) + (hold ? 2 : 0) + (dry ? 4 : 0)), x, y, String(face));
      if (id === "hmpr" && !abils.includes("Ahea")) this.step("STRIP", k, "Ahea"); // or he mends the whole field by himself
      for (const a of abils) this.abil(k, a);
      if (tough) this.step("TOUGH", k, tough);
      if (life !== 1) this.step("LIFEP", k, 0, 0, life);
      if (mana !== 1) this.step("MANAP", k, 0, 0, mana);
      return this;
    }
    know(a) { for (const b of buffsOf(a)) this.buffs.add(b); return this; }
    abil(k, a, level = 1) { this.know(a); return this.step("ABIL", k, a, level); }
    give(k, id, as = this.bag) {
      this.bag = Math.max(this.bag, as + 1);
      for (const a of item.get(id)?.abils ?? []) this.know(a);
      this.items[as] = id;
      return this.step("GIVE", k, as, id);
    }
    ground(id, x, y, as = this.bag) {
      this.bag = Math.max(this.bag, as + 1);
      for (const a of item.get(id)?.abils ?? []) this.know(a);
      this.items[as] = id;
      return this.step("GROUND", 0, as, id, x, y);
    }
    use(k, as = 0) { return this.step("USE", k, as); }
    useOn(k, target, as = 0) { return this.step("USET", k, as, target); }
    useAt(k, x, y, as = 0) { return this.step("USEP", k, as, 0, x, y); }
    cast(k, a) { return this.know(a).step("CAST", k, 0, a, 0, 0, need(a)); }
    castOn(k, a, target) { return this.know(a).step("CASTT", k, target, a, 0, 0, need(a)); }
    castAt(k, a, x, y) { return this.know(a).step("CASTP", k, 0, a, x, y, need(a)); }
    order(k, s) { return this.step("ORDER", k, 0, 0, 0, 0, s); }
    orderOn(k, s, target) { return this.step("ORDERT", k, target, 0, 0, 0, s); }
    orderAt(k, s, x, y) { return this.step("ORDERP", k, 0, 0, x, y, s); }
    /** One point of damage type `type` (26 universal, 4 normal, 14 magic), a blow or a spell's. */
    hurt(from, to, amount, { spell = false, type = 4 } = {}) { return this.step("HURT", from, to, spell ? 4 : 0, amount, type); }
  }
  const cast = new Set();
  const need = (a) => { cast.add(a); const o = orderOf(a); if (!o) throw new Error(`no order string for ${a}`); return o; };
  const test = (group, name, len, alone = false) => new Test(group, name, len, alone);
  const nameOf = (id) => item.get(id)?.name ?? id;

  // ---------------------------------------------------------------------------------------------------
  // A. CARRYING: one, two, one, none. What the stats, the bars and the buffs say at each.
  // ---------------------------------------------------------------------------------------------------
  const AURA = new Set(["AOae", "AOac", "AHab", "AUau", "AHad", "AEar", "AUav", "Aoar", "AIcf"]);
  for (const i of items.filter((x) => !x.powerup && x.abils.length)) {
    const wide = i.abils.some((a) => AURA.has(col(a, "code")));
    const s = test("A", `carry ${i.name}`, wide ? 20 : 13).unit(0, "Hpal", BLUE, 0, 0, { life: 0.5, mana: 0.3 });
    if (wide) {
      s.unit(1, "hfoo", BLUE, 300, 0, { life: 0.5 }).unit(2, "hfoo", BLUE, 860, 0, { life: 0.5 }).unit(3, "hfoo", BLUE, 960, 0, { life: 0.5 })
        .unit(4, "hfoo", ALLY, 0, 300, { life: 0.5 }).unit(5, "hfoo", RED, 0, -120, { life: 0.5 }).unit(6, "hmpr", BLUE, -300, 0, { mana: 0.3 })
        .unit(7, "hmtt", BLUE, -300, 200, { life: 0.5 }).unit(8, "hgry", BLUE, -300, -200, { life: 0.5 });
    }
    s.at(1).give(0, i.id);
    if (wide) s.at(8).give(0, i.id).at(12).step("DROP", 0, 0).at(14).step("DROP", 0, 1);
    else s.at(4).give(0, i.id).at(7).step("DROP", 0, 0).at(9.5).step("DROP", 0, 1);
  }

  // ---------------------------------------------------------------------------------------------------
  // B. USING: the same crowd round every item that can be pressed.
  // ---------------------------------------------------------------------------------------------------
  const REVEALS = new Set(["pomn", "fgun"]); // the whole map, or the next arena's half of it: by themselves
  const POINT = new Set(["AUin", "ANsi", "AIta", "Ahwd", "Aeye", "AUds", "AIbk", "AEbl", "AItp", "AIbl", "Ablp", "AIfa", "AImo", "AIrt", "AIpm", "AIso", "Aclf"]);
  const ON = { Acyc: [5, 6], Aste: [6, 2], AIil: [0, 1], Alsh: [1, 5], Ashs: [5], AIco: [5], AIwb: [9], Aprg: [5, 1], AHmt: [7], ANpr: [1], ANsa: [1], Acmg: [], ANfd: [5], AUdp: [1], AOcl: [5], AHhb: [1, 4], AIso: [6], AItp: [], AIdc: [1, 5] };
  const crowd = (s, facing = 0) => s
    .unit(0, "Hpal", BLUE, 0, 0, { life: 0.5, mana: 0.3, face: facing })
    .unit(1, "hfoo", BLUE, 200, 0, { life: 0.5 }).unit(2, "hmpr", BLUE, 200, 150, { life: 0.5, mana: 0.3 }).unit(3, "hmtt", BLUE, 200, -170, { life: 0.5 })
    .unit(4, "hfoo", ALLY, -200, 150, { life: 0.5 }).unit(5, "hfoo", RED, 480, 100, { life: 0.5 }).unit(6, "Obla", RED, 480, -150, { life: 0.5, mana: 0.5 })
    .unit(7, "hhou", BLUE, -450, -320, { life: 0.5 }).unit(8, "hgry", BLUE, -200, -150, { life: 0.5 }).unit(9, "hgry", RED, 350, 350, { life: 0.5 })
    .unit(10, "hfoo", BLUE, 1300, 0, { life: 0.5 }).unit(11, "nogr", HOSTILE, 0, 520, { life: 0.5 });
  const press = (s, i, as, n = 0) => {
    const codes = i.abils.map((a) => col(a, "code")), on = codes.map((c) => ON[c]).find(Boolean);
    if (i.id === "hslv") return s.useOn(0, [1, 0][n] ?? 1, as);
    if (i.id === "wneg" || i.id === "sneg") return s.useAt(0, 350, 0, as);
    if (on?.length) return s.useOn(0, on[n % on.length], as);
    if (codes.some((c) => POINT.has(c))) return s.useAt(0, i.id === "stwp" || i.id === "dtsb" ? -450 : 380, i.id === "stwp" || i.id === "dtsb" ? -320 : 0, as);
    return s.use(0, as);
  };
  const usable = items.filter((x) => x.usable && !x.powerup && x.abils.length);
  for (const i of usable) {
    const s = crowd(test("B", `use ${i.name}`, 50, REVEALS.has(i.id)));
    if (/^(AIan|AIrd|AIrs|AUan|AHre|ACad)$/.test(col(i.abils[0], "code"))) {
      s.at(0.5).step("CORPSE", 0, "hfoo", BLUE, 150, 300).step("CORPSE", 0, "ogru", RED, 250, 300).step("CORPSE", 0, "hkni", BLUE, 50, 300);
      s.unit(12, "hfoo", BLUE, -100, 350).unit(13, "hkni", BLUE, -200, 400).at(0.8).step("KILL", 12).step("KILL", 13);
    }
    press(s.at(4).give(0, i.id).at(5), i, 0);
    press(s.at(7), i, 0, 1); // pressed again, two seconds on
    s.at(8).step("ITEMS");
    press(s.at(40), i, 0, 1);
  }
  // the three aims, on a few whose wording does not say
  for (const id of ["fgsk", "will", "wneg", "hslv", "wneu", "dsum", "amrc", "sand", "tret", "mcri", "stre", "gsou", "gvsm", "axas", "rots", "stpg", "phea", "shtm"]) {
    crowd(test("B", `aim nothing: ${nameOf(id)}`, 9)).at(3).give(0, id).at(4).use(0);
    crowd(test("B", `aim a unit: ${nameOf(id)}`, 9)).at(3).give(0, id).at(4).useOn(0, 1);
    crowd(test("B", `aim a point: ${nameOf(id)}`, 9)).at(3).give(0, id).at(4).useAt(0, 300, 0);
  }

  // ---------------------------------------------------------------------------------------------------
  // C. WITH NOTHING TO DO: every bar full, nobody dead, nobody enchanted.
  // ---------------------------------------------------------------------------------------------------
  for (const id of ["phea", "pghe", "pman", "pgma", "pres", "sres", "shea", "sman", "sreg", "rej1", "rej3", "rej6", "pclr", "plcl", "hlst", "mnst", "arsc", "shrs", "esaz", "envl", "hslv", "schl", "sand", "srrc", "rnec", "stre", "cosl", "dust", "wneg", "wneu", "tret", "vamp", "sror", "spro", "tmsc", "pnvu", "woms"]) {
    const s = test("C", `full bars: ${nameOf(id)}`, 9).unit(0, "Hpal", BLUE, 0, 0).unit(1, "hfoo", BLUE, 200, 0).unit(2, "hmpr", BLUE, 200, 150);
    s.at(1).give(0, id).at(2);
    if (id === "hslv" || id === "schl" || id === "tmsc" || id === "woms") s.useOn(0, id === "woms" ? 2 : 1); else if (id === "wneg") s.useAt(0, 200, 0); else s.use(0);
    s.at(5);
    if (id === "hslv" || id === "schl") s.useOn(0, 0);
  }
  // one bar full, the other not
  for (const id of ["pres", "rej3", "phea", "pman"]) for (const [l, m] of [[1, 0.3], [0.5, 1]]) {
    test("C", `life ${l}, mana ${m}: ${nameOf(id)}`, 9).unit(0, "Hpal", BLUE, 0, 0, { life: l, mana: m }).at(1).give(0, id).at(2).use(0);
  }

  // ---------------------------------------------------------------------------------------------------
  // D. THE POTIONS THAT POUR, and what stops them.
  // ---------------------------------------------------------------------------------------------------
  const pour = (name, id, len, then) => {
    const s = test("D", `${nameOf(id)}: ${name}`, len).unit(0, "Hpal", BLUE, 0, 0, { life: 0.3, mana: 0.1, tough: 2000 }).unit(1, "hfoo", BLUE, 150, 0, { life: 0.3, tough: 2000 })
      .unit(2, "hfoo", RED, 150, 150, { tough: 3000 }).unit(3, "Hblm", RED, 400, 0, { dry: true });
    s.at(0.5).step("LIFEP", 0, 0, 0, 0.3).step("LIFEP", 1, 0, 0, 0.3);
    s.at(1).give(0, id).at(2);
    if (id === "hslv") s.useOn(0, 1); else s.use(0);
    then(s.at(6));
    return s;
  };
  const drinker = (id) => (id === "hslv" ? 1 : 0);
  for (const id of ["hslv", "sreg", "pclr", "plcl", "rej1", "rej6", "envl"]) {
    pour("undisturbed", id, 50, () => {});
    pour("one point from an enemy", id, 15, (s) => s.hurt(2, drinker(id), 1));
    pour("one point of an enemy's spell", id, 15, (s) => s.hurt(2, drinker(id), 1, { spell: true, type: 14 }));
    pour("one point from a friend", id, 15, (s) => s.hurt(1 - drinker(id), drinker(id), 1));
    pour("used twice", id, 20, (s) => { s.give(0, id); if (id === "hslv") s.useOn(0, 1, 1); else s.use(0, 1); });
    pour("the drinker strikes", id, 15, (s) => s.orderOn(drinker(id), "attack", 2));
  }
  pour("slowed by a spell", "pclr", 15, (s) => s.abil(3, "Aslo").at(6.2).castOn(3, "Aslo", 0));
  pour("a hit on one of the crowd", "sreg", 15, (s) => s.hurt(2, 1, 1));
  pour("a poison already in him", "sreg", 20, (s) => s.abil(3, "AEsh").at(6.2).castOn(3, "AEsh", 0));
  pour("dispelled", "sreg", 15, (s) => s.give(0, "wneg").at(6.5).useAt(0, 0, 0, 1));
  pour("invulnerable, then struck", "pclr", 15, (s) => s.give(0, "pnvu").at(6.2).use(0, 1).at(8).hurt(2, 0, 50));
  pour("dropped after drinking", "envl", 15, (s) => s.step("DROP", 0, 0));

  // ---------------------------------------------------------------------------------------------------
  // E. THE AMULET OF SPELL SHIELD
  // ---------------------------------------------------------------------------------------------------
  const shield = (name, len, opts = {}) => {
    const s = test("E", name, len).unit(0, opts.carrier ?? "Hpal", BLUE, 0, 0, { tough: opts.air || opts.plain ? 0 : 4000, mana: opts.mana ?? 1, face: 0 })
      .unit(1, opts.caster ?? "Hblm", opts.seat ?? RED, opts.x ?? 400, 0, { dry: true, face: 180, calm: opts.calm ?? true })
      .unit(2, "hfoo", BLUE, 0, 130, { tough: 4000 });
    s.step("DEEP", 1, 2000).step("MANAP", 1, 0, 0, 0);
    for (const a of opts.abils ?? []) s.abil(1, a, opts.level ?? 1);
    return s.at(0.5).give(0, "spsh");
  };
  const AIMED = ["AHtb", "ANfb", "AUdc", "AUfn", "AOcl", "Acri", "Acrs", "Aslo", "AOhx", "Aens", "Aprg", "Acyc", "AEer", "Afae", "AUsl", "AHbn", "AHdr", "AEmb", "AEsh", "ANso", "ANab", "ANdr", "ANdh", "Auhf", "Alsh", "Asps", "ACcb", "ACtb", "ANht"];
  for (const a of AIMED.filter((x) => abil.getRow(x))) {
    if (a === "ANht") continue;
    const s = shield(`${t.nameOf(a)} \`${a}\` at the carrier`, 34, { abils: [a] });
    if (a === "Aadm" || a === "Asps") s.at(0.6).give(0, "spro").at(0.8).use(0, 1); // something of his to take
    s.at(2).castOn(1, a, 0).at(14).castOn(1, a, 0);
  }
  for (const a of ["AHtb", "AOhx", "Aslo", "AHdr"]) shield(`${t.nameOf(a)}, again and again`, 100, { abils: [a] }).at(2).castOn(1, a, 0).at(14).castOn(1, a, 0).at(38).castOn(1, a, 0).at(46).castOn(1, a, 0).at(84).castOn(1, a, 0);
  const AREA = [["AHfs", "p"], ["AHbz", "p"], ["ANrf", "p"], ["AOsh", "p"], ["AUcs", "p"], ["AUim", "p"], ["ANbf", "p"], ["ANsi", "p"], ["AUin", "p"], ["Adis", "p"], ["ANcs", "p"], ["AOws", "n"], ["AHtc", "n"], ["AEfk", "n"], ["ANht", "n"], ["Atau", "n"], ["ANst", "p"], ["ANmo", "p"], ["Advm", "p"]];
  for (const [a, how] of AREA.filter(([x]) => abil.getRow(x))) {
    const s = shield(`${t.nameOf(a)} \`${a}\` over the carrier`, 26, { abils: [a], x: how === "n" ? 150 : 400 }).at(2);
    if (how === "p") s.castAt(1, a, 0, 0); else s.cast(1, a);
    s.at(12).abil(1, "AHtb").at(12.5).castOn(1, "AHtb", 0); // is the shield still up?
  }
  shield("Chain Lightning jumps to the carrier", 20, { abils: ["AOcl"] }).at(2).castOn(1, "AOcl", 2).at(8).abil(1, "AHtb").at(8.5).castOn(1, "AHtb", 0);
  shield("Chain Lightning starts at the carrier: does it jump on?", 14, { abils: ["AOcl"] }).at(2).castOn(1, "AOcl", 0);
  shield("Frost Nova beside the carrier", 20, { abils: ["AUfn"] }).at(2).castOn(1, "AUfn", 2).at(8).abil(1, "AHtb").at(8.5).castOn(1, "AHtb", 0);
  shield("Acid Bomb beside the carrier", 20, { abils: ["ANab"] }).at(2).castOn(1, "ANab", 2).at(8).abil(1, "AHtb").at(8.5).castOn(1, "AHtb", 0);
  shield("two bolts in the air at once", 16, { abils: ["AHtb"] }).unit(3, "Hblm", RED, 0, -500, { dry: true, abils: ["AHtb"] }).at(2).castOn(1, "AHtb", 0).castOn(3, "AHtb", 0);
  shield("two amulets, three bolts", 60, { abils: ["AHtb"] }).give(0, "spsh").at(2).castOn(1, "AHtb", 0).at(10).castOn(1, "AHtb", 0).at(18).castOn(1, "AHtb", 0).at(46).castOn(1, "AHtb", 0).at(54).castOn(1, "AHtb", 0);
  shield("dropped and taken up again while down", 34, { abils: ["AHtb"] }).at(2).castOn(1, "AHtb", 0).at(8).step("DROP", 0, 0).at(9).step("PICK", 0, 0).at(12).castOn(1, "AHtb", 0).at(20).castOn(1, "AHtb", 0);
  shield("a second amulet taken up while the first is down", 34, { abils: ["AHtb"] }).at(2).castOn(1, "AHtb", 0).at(8).step("DROP", 0, 0).at(9).give(0, "spsh").at(12).castOn(1, "AHtb", 0).at(20).castOn(1, "AHtb", 0);
  shield("handed to a second hero while down", 34, { abils: ["AHtb"] }).unit(3, "Hamg", BLUE, 0, -130, { tough: 4000 }).at(2).castOn(1, "AHtb", 0).at(8).step("HAND", 0, 0, 3).at(11).castOn(1, "AHtb", 3).at(20).castOn(1, "AHtb", 3).at(27).castOn(1, "AHtb", 0);
  shield("moved to another slot while down", 24, { abils: ["AHtb"] }).at(2).castOn(1, "AHtb", 0).at(8).give(0, "phea").at(10).castOn(1, "AHtb", 0);
  shield("dropped before the bolt lands", 14, { abils: ["AHtb"], x: 600 }).at(2).castOn(1, "AHtb", 0).at(2.5).step("DROP", 0, 0);
  shield("up when he dies: is it up when he comes back?", 34, { abils: ["AHtb"] }).at(2).step("KILL", 0).at(8).step("REVIVE", 0, 0, 0, 0, 0).at(10).castOn(1, "AHtb", 0).at(18).castOn(1, "AHtb", 0);
  shield("down when he dies", 60, { abils: ["AHtb"] }).at(2).castOn(1, "AHtb", 0).at(6).step("KILL", 0).at(12).step("REVIVE", 0, 0, 0, 0, 0).at(14).castOn(1, "AHtb", 0).at(46).castOn(1, "AHtb", 0);
  shield("dispelled", 20, { abils: ["AHtb", "Adis"] }).at(2).castAt(1, "Adis", 0, 0).at(8).castOn(1, "AHtb", 0).at(14).castOn(1, "AHtb", 0);
  shield("he is invulnerable, then not", 40, { abils: ["AHtb"] }).give(0, "pnvl").at(1).use(0, 1).at(2).castOn(1, "AHtb", 0).at(12).castOn(1, "AHtb", 0).at(20).castOn(1, "AHtb", 0);
  shield("a friend's Inner Fire, then a bolt", 24, { abils: ["AHtb"] }).unit(3, "hmpr", BLUE, 0, -200, { abils: ["Ainf"] }).at(2).castOn(3, "Ainf", 0).at(8).castOn(1, "AHtb", 0);
  shield("an ally's Slow, then a bolt", 24, { abils: ["AHtb"] }).unit(3, "hsor", ALLY, 0, -200, { abils: ["Aslo"] }).at(2).castOn(3, "Aslo", 0).at(8).castOn(1, "AHtb", 0);
  shield("his own side's Storm Bolt", 24, { abils: ["AHtb"] }).unit(3, "Hblm", BLUE, 0, -300, { abils: ["AHtb"] }).at(2).castOn(3, "AHtb", 0).at(8).castOn(1, "AHtb", 0);
  shield("the carrier casts at an enemy", 24, { abils: ["AHtb"] }).abil(0, "AHtb").at(2).castOn(0, "AHtb", 1).at(8).castOn(1, "AHtb", 0);
  shield("plain blows", 24, { abils: ["AHtb"] }).unit(3, "ogru", RED, 100, 0, { calm: false, hold: false }).at(1).orderOn(3, "attack", 0).at(12).step("KILL", 3).at(14).castOn(1, "AHtb", 0);
  for (const [a, u] of [["AHca", "Nngs"], ["AHfa", "Nngs"], ["ANba", "Nbrn"], ["AEpa", "Emoo"], ["ACpv", "nitt"], ["Aliq", "obea"], ["Afbk", "hspt"], ["ACvs", "nogr"], ["AHbh", "Hmkg"], ["ANca", "nogr"], ["Acor", "nogr"]].filter(([x]) => abil.getRow(x))) {
    const s = shield(`struck with ${t.nameOf(a)} \`${a}\``, 24, { caster: u, x: 350, abils: [a], calm: false }).at(1).step("MANAP", 1, 0, 0, 1);
    if (["AHca", "AHfa", "ANba", "AEpa"].includes(a)) s.at(2).orderOn(1, { AHca: "coldarrowstarg", AHfa: "flamingarrowstarg", ANba: "blackarrow", AEpa: "poisonarrowstarg" }[a], 0).at(6).castOn(1, a, 0); else s.at(2).orderOn(1, "attack", 0);
    s.unit(3, "Hblm", RED, 0, -400, { dry: true, abils: ["AHtb"] }).at(14).castOn(3, "AHtb", 0);
  }
  for (const id of ["woms", "wlsd", "wcyc", "shtm", "thdm", "crdt", "wneu", "wshs", "gsou", "gvsm", "ssil", "infs", "wneg"]) {
    const s = shield(`an enemy hero's ${nameOf(id)}`, 26, { caster: "Obla", abils: ["AHtb"] });
    const go = () => (["ssil", "infs", "wneg"].includes(id) ? s.useAt(1, 0, 0, 1) : id === "wneu" ? s.use(1, 1) : s.useOn(1, 0, 1));
    s.at(1).give(1, id).at(2).step("MANAP", 1, 0, 0, 1); go();
    s.at(13); go();
    s.at(20).castOn(1, "AHtb", 0);
  }
  for (const id of ["gobm", "lure"]) shield(`beside the carrier: ${nameOf(id)}`, 20, { caster: "Obla", abils: ["AHtb"] }).at(1).give(1, id).at(2).useAt(1, 60, 0, 1).at(12).castOn(1, "AHtb", 0);
  // the rune's shield, alone and with the amulet's
  test("E", "Rune of Shielding: two bolts at each of three", 40).unit(0, "Hpal", BLUE, 0, 0, { tough: 4000 }).unit(1, "Hblm", RED, 500, 0, { dry: true, abils: ["AHtb"] }).unit(2, "hfoo", BLUE, 0, 200, { tough: 4000 }).unit(3, "hfoo", ALLY, 0, -200, { tough: 4000 })
    .ground("rsps", 60, 0).at(1).step("PICK", 0, 0).at(4).castOn(1, "AHtb", 0).at(8).castOn(1, "AHtb", 0).at(12).castOn(1, "AHtb", 2).at(16).castOn(1, "AHtb", 2).at(20).castOn(1, "AHtb", 3).at(24).castOn(1, "AHtb", 3);
  test("E", "Rune of Shielding: how long, and a dispel", 80).unit(0, "Hpal", BLUE, 0, 0, { tough: 4000 }).unit(1, "Hblm", RED, 500, 0, { dry: true, abils: ["Adis", "AHtb"] }).ground("rsps", 60, 0).at(1).step("PICK", 0, 0).at(70).castAt(1, "Adis", 0, 0).at(74).castOn(1, "AHtb", 0);
  shield("Rune of Shielding on the amulet's carrier: three bolts", 40, { abils: ["AHtb"] }).ground("rsps", 60, 0).at(1).step("PICK", 0, 1).at(4).castOn(1, "AHtb", 0).at(12).castOn(1, "AHtb", 0).at(20).castOn(1, "AHtb", 0);
  // on somebody who is no hero
  for (const a of ["AHtb", "Aply", "ANch", "Apos", "Acri", "Adev", "ANdo", "ACpa", "Acyc", "Aens"].filter((x) => abil.getRow(x))) {
    test("E", `a footman with \`ANss\`: ${t.nameOf(a)} \`${a}\``, 24).unit(0, "hfoo", BLUE, 0, 0, { abils: ["ANss"] }).unit(1, a === "Adev" ? "okod" : a === "Apos" ? "uban" : "Hblm", RED, 350, 0, { dry: true }).step("DEEP", 1, 2000).abil(1, a).at(2).castOn(1, a, 0).at(12).castOn(1, a, 0);
  }
  test("E", "a footman with a backpack and the amulet", 24).unit(0, "hfoo", BLUE, 0, 0, { tough: 4000, abils: ["AInv"] }).unit(1, "Hblm", RED, 350, 0, { dry: true, abils: ["AHtb"] }).at(1).give(0, "spsh").at(2).castOn(1, "AHtb", 0).at(12).castOn(1, "AHtb", 0);
  test("E", "a flyer with `ANss` in a web", 20).unit(0, "hgry", BLUE, 0, 0, { abils: ["ANss"] }).unit(1, "ucry", RED, 350, 0, { dry: true }).step("DEEP", 1, 500).abil(1, "Aweb").at(2).castOn(1, "Aweb", 0).at(10).castOn(1, "Aweb", 0);
  shield("an illusion of the carrier", 30, { abils: ["AHtb"] }).give(0, "will").at(1).useOn(0, 0, 1).at(4).castOn(1, "AHtb", 12).at(12).castOn(1, "AHtb", 12).at(20).castOn(1, "AHtb", 0);
  shield("he is asleep under the shield's mending", 60, { abils: ["AUsl", "AHtb"] }).at(2).castOn(1, "AUsl", 0).at(10).castOn(1, "AUsl", 0).at(44).castOn(1, "AHtb", 0);

  // ---------------------------------------------------------------------------------------------------
  // F. THE GEM OF TRUE SEEING, and the rest that see the unseen
  // ---------------------------------------------------------------------------------------------------
  const RING = [900, 1000, 1050, 1100, 1150, 1200, 1300];
  const hidden = (s, unit = "ogru", from = 2) => { RING.forEach((r, n) => { const a = (n * 2 * Math.PI) / RING.length; s.unit(from + n, unit, RED, Math.round(r * Math.cos(a)), Math.round(r * Math.sin(a)), { abils: ["Apiv"] }); }); return s; };
  for (const u of ["ogru", "hmtt", "hrif", "hgry"]) hidden(test("F", `the Gem's reach on ${t.nameOf(u)} \`${u}\``, 16).unit(0, "Hpal", BLUE, 0, 0), u).at(6).give(0, "gemt").at(11).step("DROP", 0, 0);
  const seeker = (name, len, opts = {}) => test("F", name, len, !!opts.alone).unit(0, "Hpal", opts.seat ?? BLUE, 0, 0, { calm: opts.calm ?? true, hold: opts.hold ?? true, tough: 4000 }).unit(1, opts.foe ?? "ogru", opts.foeSeat ?? RED, opts.x ?? 600, 0, { tough: opts.foe && !/^[a-z]{4}$/.test(opts.foe) ? 0 : 3000, abils: opts.abils ?? ["Apiv"] });
  seeker("walks in from 1500 to 700", 30, { x: 1500, }).at(1).give(0, "gemt").at(6).orderAt(1, "move", 700, 0).at(14).orderAt(1, "move", 1500, 0);
  seeker("an ally carries it", 16, { seat: ALLY }).at(5).give(0, "gemt").at(11).step("DROP", 0, 0);
  seeker("an ally sees our unseen", 16, { foeSeat: BLUE, seat: RED }).at(5).give(0, "gemt");
  seeker("dead with it", 26).at(5).give(0, "gemt").at(9).step("KILL", 0).at(16).step("REVIVE", 0, 0, 0, 0, 0);
  seeker("stunned with it", 18).unit(2, "Hblm", RED, 300, 0, { dry: true, abils: ["AHtb"] }).at(3).give(0, "gemt").at(6).castOn(2, "AHtb", 0);
  seeker("paused with it", 14).at(3).give(0, "gemt").at(6).step("PAUSE", 0, 1).at(10).step("PAUSE", 0, 0);
  seeker("asleep with it", 18).unit(2, "Hblm", RED, 300, 0, { dry: true, abils: ["AUsl"] }).at(3).give(0, "gemt").at(6).castOn(2, "AUsl", 0);
  seeker("banished with it", 18).unit(2, "Hblm", RED, 300, 0, { dry: true, abils: ["AHbn"] }).at(3).give(0, "gemt").at(6).castOn(2, "AHbn", 0);
  seeker("does he strike what it shows?", 18, { calm: false, hold: false, x: 400 }).at(5).give(0, "gemt").at(12).step("DROP", 0, 0);
  seeker("do his men strike what it shows?", 18, { x: 400 }).unit(2, "hrif", BLUE, 0, 150, { calm: false, hold: false }).at(5).give(0, "gemt").at(12).step("DROP", 0, 0);
  seeker("an attack order on what it shows, then dropped", 20, { calm: false, hold: false, x: 700 }).at(3).give(0, "gemt").at(4).orderOn(0, "attack", 1).at(9).step("DROP", 0, 0);
  seeker("a bolt at what it shows, dropped in flight", 14, { x: 600 }).abil(0, "AHtb").at(3).give(0, "gemt").at(4).castOn(0, "AHtb", 1).at(4.6).step("DROP", 0, 0);
  seeker("the footman has `Adt1`", 16, { x: 600 }).unit(2, "hfoo", BLUE, 0, 200).at(5).abil(2, "Adt1").at(10).step("STRIP", 2, "Adt1");
  seeker("a footman with a backpack and the Gem", 16, { x: 600 }).unit(2, "hfoo", BLUE, 0, 200, { abils: ["AInv"] }).at(5).give(2, "gemt").at(10).step("DROP", 2, 0);
  seeker("an illusion of the bearer sees", 30, { x: 1700 }).give(0, "gemt").give(0, "will").at(2).useOn(0, 0, 1).at(4).orderAt(12, "move", 1000, 0).at(5).step("DROP", 0, 0);
  seeker("two gems, one dropped", 16).at(3).give(0, "gemt").give(0, "gemt").at(8).step("DROP", 0, 0).at(12).step("DROP", 0, 1);
  seeker("trees between", 20, { x: 700 }).at(0.5).step("TREE", 0, 0, 0, 350, 0).step("TREE", 0, 0, 0, 350, 128).step("TREE", 0, 0, 0, 350, -128).step("TREE", 0, 0, 0, 350, 256).step("TREE", 0, 0, 0, 350, -256).step("TREE", 0, 0, 0, 478, 0).step("TREE", 0, 0, 0, 478, 128).step("TREE", 0, 0, 0, 478, -128).at(5).give(0, "gemt").at(12).step("DROP", 0, 0);
  for (const [n, a, u, how] of [["Wind Walk", "AOwk", "Obla", "n"], ["Invisibility", "Aivs", "hsor", "s"], ["Shadowmeld", "Ashm", "earc", "h"]]) {
    const s = seeker(`against ${n}`, 24, { foe: u, x: 500, abils: n === "Shadowmeld" ? [] : [a], alone: n === "Shadowmeld" });
    if (n === "Shadowmeld") s.at(0).step("HOUR", 0, 0, 0, 0).at(2).order(1, "ambush"); else if (how === "s") s.at(2).castOn(1, a, 1); else s.at(2).cast(1, a);
    s.at(9).give(0, "gemt").at(15).step("DROP", 0, 0);
  }
  for (const u of ["oeye", "ohwd", "otot", "nglm", "ushd", "ucrm", "ndfl", "uobs"]) {
    if (!t.units.some((x) => x.id === u) && !["oeye", "otot", "nglm", "ohwd"].includes(u)) continue;
    test("F", `against \`${u}\``, 16).unit(0, "Hpal", BLUE, 0, 0, { tough: 4000 }).unit(1, u, RED, 600, 0, { hold: false }).unit(2, u, RED, 0, 1080, { hold: false }).unit(3, u, RED, 0, -1200, { hold: false }).at(5).give(0, "gemt").at(11).step("DROP", 0, 0);
  }
  const night = (n, id) => { const s = hidden(test("F", n, 18, true).step("HOUR", 0, 0, 0, 0).unit(0, "Hpal", BLUE, 0, 0)); if (id) s.at(5).give(0, id); return s; };
  night("by night, the Gem", "gemt").unit(9, "ogru", RED, 1090, 60).at(12).step("DROP", 0, 0);
  night("by night, nothing").unit(9, "ogru", RED, 700, 700);
  hidden(test("F", "Dust of Appearance: the reach", 36).unit(0, "Hpal", BLUE, 0, 0)).at(3).give(0, "dust").at(5).use(0);
  seeker("Dust: he comes in after it was thrown", 34, { x: 1400 }).at(3).give(0, "dust").at(5).use(0).at(7).orderAt(1, "move", 500, 0);
  seeker("Dust: he runs out of it", 34, { x: 500 }).at(3).give(0, "dust").at(5).use(0).at(7).orderAt(1, "move", 1600, 0);
  seeker("Dust: on Wind Walk begun after it", 34, { foe: "Obla", x: 500, abils: ["AOwk"] }).at(3).give(0, "dust").at(5).use(0).at(9).cast(1, "AOwk");
  seeker("Dust: thrown by an ally", 14, { seat: ALLY }).at(3).give(0, "dust").at(5).use(0);
  seeker("Crystal Ball on the unseen", 26, { x: 1500 }).at(3).give(0, "crys").at(5).useAt(0, 1500, 0);
  seeker("Sentry Ward by the unseen", 26, { x: 1500 }).at(3).give(0, "wswd").at(5).useAt(0, 400, 0);
  seeker("Wand of Shadowsight, then he goes unseen", 26, { foe: "Obla", x: 500, abils: ["AOwk"] }).at(3).give(0, "wshs").at(5).useOn(0, 1).at(9).cast(1, "AOwk");
  seeker("Wand of Shadowsight, then he walks off", 40, { foe: "ogru", x: 500, abils: [] }).at(3).give(0, "wshs").at(5).useOn(0, 1).at(9).orderAt(1, "move", 1650, 1650).at(30).step("PLACE", 0, 0, 0, -1600, -1600);
  seeker("Flare Gun on the unseen", 26, { x: 1500, alone: true }).at(3).give(0, "fgun").at(5).useAt(0, 1500, 0);

  // ---------------------------------------------------------------------------------------------------
  // G. THE BOOK OF THE DEAD, and its family
  // ---------------------------------------------------------------------------------------------------
  const book = (name, len, opts = {}) => test("G", name, len).unit(0, "Hpal", opts.seat ?? BLUE, 0, 0, { face: opts.face ?? 0, calm: opts.calm ?? true, hold: opts.hold ?? true, tough: 4000 });
  for (const face of [0, 90, 200]) book(`Book of the Dead, facing ${face}`, 12, { face }).at(1).give(0, "fgsk").at(2).use(0).at(3).step("COOL", 0, "AIfs").at(4).give(0, "fgsk").use(0, 1);
  book("Book of the Dead to its end", 126).at(1).give(0, "fgsk").at(2).use(0);
  book("Book of the Dead beside the enemy", 40).unit(1, "ogru", RED, 500, 0, { calm: false, hold: false, tough: 3000 }).at(1).give(0, "fgsk").at(2).use(0);
  book("Book of the Dead while he walks", 14, { hold: false }).at(1).give(0, "fgsk").at(2).orderAt(0, "move", 900, 0).at(3).use(0);
  book("Book of the Dead while he strikes", 20, { calm: false, hold: false }).unit(1, "ogru", RED, 200, 0, { tough: 3000 }).at(1).give(0, "fgsk").orderOn(0, "attack", 1).at(5).use(0);
  book("Book of the Dead against a wall", 12).unit(1, "hcas", BLUE, 350, 0).unit(2, "hbar", BLUE, 0, 330).at(1).give(0, "fgsk").at(2).use(0);
  book("Book of the Dead in a crowd", 12).unit(1, "hfoo", BLUE, 100, 0).unit(2, "hfoo", BLUE, -100, 0).unit(3, "hfoo", BLUE, 0, 100).unit(4, "hfoo", BLUE, 0, -100).unit(5, "hfoo", BLUE, 80, 80).unit(6, "hfoo", BLUE, 80, -80).at(1).give(0, "fgsk").at(2).use(0);
  book("Book of the Dead, then a Wand of Negation", 20).at(1).give(0, "fgsk").give(0, "wneg").at(2).use(0).at(6).useAt(0, 150, 0, 1);
  book("Book of the Dead, then he dies", 20).at(1).give(0, "fgsk").at(2).use(0).at(6).step("KILL", 0);
  book("Book of the Dead, then he walks off", 26, { hold: false }).at(1).give(0, "fgsk").at(2).use(0).at(5).orderAt(0, "move", -1400, 0);
  book("Book of the Dead, one of them killed", 34).unit(1, "Hblm", RED, 500, 0).at(1).give(0, "fgsk").at(2).use(0).at(5).step("KILL", 12).step("TELL").at(8).step("TELL");
  book("Book of the Dead, a rod on the bones", 20).at(1).give(0, "fgsk").give(0, "rnec").at(2).use(0).at(5).step("KILL", 12).step("KILL", 13).at(8).use(0, 1);
  book("Book of the Dead, pressed by an ally", 12, { seat: ALLY }).at(1).give(0, "fgsk").at(2).use(0);
  book("Book of the Dead, pressed by an enemy", 12, { seat: RED }).at(1).give(0, "fgsk").at(2).use(0);
  const family = usable.filter((i) => i.abils.some((a) => /^(AIfs|AIsh|ANwm|Amec)$/.test(col(a, "code"))));
  for (const i of family) for (const face of [0, 90]) book(`${i.name}, facing ${face}`, 10, { face }).at(1).give(0, i.id).at(2).use(0);
  for (const other of ["fgrd", "shar", "infs", "rots", "axas"]) {
    const s = book(`Book of the Dead, then ${nameOf(other)}`, 40).at(1).give(0, "fgsk").give(0, other).at(2).use(0).at(4), go = () => (other === "infs" ? s.useAt(0, 400, 0, 1) : s.use(0, 1));
    go(); s.at(26); go();
  }

  // ---------------------------------------------------------------------------------------------------
  // H. ITEMS THAT RIDE THE BLOW
  // ---------------------------------------------------------------------------------------------------
  const RIDERS = ["modt", "ofro", "odef", "ofir", "ocor", "oli2", "olig", "oven", "oslo", "gldo", "sor1", "sor9", "shcw", "srbd", "frgd", "rump", "klmm", "asbl"];
  const duel = (name, len, hero, foe, x, opts = {}) => {
    const s = test("H", name, len).unit(0, hero, BLUE, 0, 0, { calm: false, hold: false, face: 0, tough: 4000, life: 0.5 }).step("DICE", 0)
      .unit(1, foe, RED, x, 0, { tough: 6000, mana: 1 });
    if (opts.near) s.unit(2, "hfoo", RED, x + 90, 90, { tough: 3000 }).unit(3, "hfoo", BLUE, x + 90, -90, { tough: 3000 }).unit(4, "hfoo", RED, x + 220, 0, { tough: 3000 });
    return s;
  };
  for (const id of [null, ...RIDERS, "ratf", "gcel", "ward", "sbch", "afac", "lgdh", "ajen"]) {
    const n = id ? nameOf(id) : "nothing";
    for (const [who, hero, x] of [["a sword", "Hpal", 110], ["a missile", "Hblm", 450]]) {
      for (const [what, foe] of [["a footman", "hfoo"], ["a flyer", "hgry"], ["a hero", "Obla"], ["a barracks", "obar"], ["a machine", "hmtt"]]) {
        if (id && !RIDERS.includes(id) && what !== "a footman") continue;
        const s = duel(`${n}: ${who} against ${what}`, 22, hero, foe, foe === "obar" ? x + 150 : x, { near: what === "a footman" });
        if (id) s.at(0.5).give(0, id);
        s.at(1).orderOn(0, "attack", 1);
      }
    }
  }
  const PAIR = ["modt", "ofro", "odef", "ofir", "ocor", "oli2", "oven", "oslo"];
  for (const a of PAIR) for (const b of PAIR) duel(`${nameOf(a)} and ${nameOf(b)}`, 18, "Hblm", "hfoo", 450).at(0.5).give(0, a).give(0, b).at(1).orderOn(0, "attack", 1);
  for (const [n, list] of [["two Gloves of Haste", ["gcel", "gcel"]], ["Gloves and Serathil", ["gcel", "srtl"]], ["two Drums", ["ward", "ward"]], ["Claws +9 and +6", ["rat9", "rat6"]], ["two Claws +9", ["rat9", "rat9"]], ["Vampiric Potion", ["vamp"]], ["Vampiric Potion and Mask of Death", ["modt", "vamp"]], ["Vampiric Potion and Orb of Fire", ["ofir", "vamp"]], ["Scroll of the Beast", ["sror"]], ["Helm of Battlethirst", ["hbth"]]]) {
    const s = duel(n, 26, "Hpal", "hfoo", 110).at(0.5);
    list.forEach((id) => s.give(0, id));
    if (["vamp", "sror", "hbth"].includes(list.at(-1))) s.at(0.8).use(0, list.length - 1);
    s.at(1).orderOn(0, "attack", 1);
  }
  // the other side of the blow
  for (const list of [[], ["evtl"], ["evtl", "evtl"], ["clfm"], ["clfm", "clfm"], ["arsh"], ["rde2"], ["spro"]]) for (const foe of ["ogru", "ohun"]) {
    const s = test("H", `struck by \`${foe}\` with ${list.map(nameOf).join(" and ") || "nothing"}`, 40).unit(0, "Hpal", BLUE, 0, 0, { tough: 6000 }).unit(1, foe, RED, foe === "ogru" ? 100 : 400, 0, { calm: false, hold: false, tough: 3000 }).step("DICE", 1).at(0.5);
    list.forEach((id) => s.give(0, id));
    if (list[0] === "spro") s.at(10).use(0);
    s.at(1).orderOn(1, "attack", 0);
  }
  // spells against the items that lessen them
  for (const list of [[], ["brac"], ["brac", "brac"], ["nspi"], ["pams"], ["fwss"], ["pnvu"]]) for (const a of ["AHtb", "AHtc", "AHbn", "Aslo"]) {
    const s = test("H", `${t.nameOf(a)} against ${list.map(nameOf).join(" and ") || "nothing"}`, 16).unit(0, "Hpal", BLUE, 0, 0, { tough: 4000 }).unit(1, "Hblm", RED, a === "AHtc" ? 150 : 400, 0, { dry: true, abils: [a] }).at(1);
    list.forEach((id) => s.give(0, id));
    if (["pams", "pnvu"].includes(list[0])) s.at(1.5).use(0);
    s.at(3); if (a === "AHtc") s.cast(1, a); else s.castOn(1, a, 0);
    s.at(9).hurt(1, 0, 100, { spell: true, type: 14 }).at(10).hurt(1, 0, 100);
  }
  test("H", "Necklace of Spell Immunity put on under a spell", 16).unit(0, "Hpal", BLUE, 0, 0, { tough: 4000 }).unit(1, "Hblm", RED, 400, 0, { dry: true, abils: ["Aslo"] }).at(1).castOn(1, "Aslo", 0).at(5).give(0, "nspi").at(9).step("DROP", 0, 0);
  test("H", "Anti-magic Potion under a spell", 24).unit(0, "Hpal", BLUE, 0, 0, { tough: 4000 }).unit(1, "Hblm", RED, 400, 0, { dry: true, abils: ["Aslo"] }).at(1).give(0, "pams").castOn(1, "Aslo", 0).at(5).use(0);

  // ---------------------------------------------------------------------------------------------------
  // I. THE BAG: pressing in a bad moment, cooldowns, the belt itself
  // ---------------------------------------------------------------------------------------------------
  const under = { stunned: "AHtb", hexed: "AOhx", asleep: "AUsl", "in a cyclone": "Acyc", silenced: "ANsi", banished: "AHbn", ensnared: "Aens", rooted: "AEer", "soul-burned": "ANso", doomed: "ANdo", slowed: "Aslo" };
  for (const [n, a] of Object.entries(under)) for (const id of ["phea", "fgsk", "wcyc", "desc", "stwp"]) {
    if (id === "desc" && !["silenced", "ensnared", "rooted", "soul-burned"].includes(n)) continue;
    if (id === "stwp" && !["silenced", "ensnared", "rooted"].includes(n)) continue;
    const s = test("I", `${n}: ${nameOf(id)}`, 14).unit(0, "Hpal", BLUE, 0, 0, { life: 0.4, tough: 3000 }).unit(1, "Hblm", RED, 450, 0, { dry: true, abils: [a] }).unit(2, "ogru", RED, 300, 300, {}).unit(3, "htow", BLUE, -900, 0);
    s.at(0.5).step("LIFEP", 0, 0, 0, 0.4).at(1).give(0, id).at(2);
    if (a === "ANsi") s.castAt(1, a, 0, 0); else s.castOn(1, a, 0);
    s.at(4.2);
    const go = () => (id === "wcyc" ? s.useOn(0, 2) : id === "desc" ? s.useAt(0, -500, 0) : id === "stwp" ? s.useAt(0, -900, 0) : s.use(0));
    go();
  }
  const bag = (name, len, opts = {}) => test("I", name, len).unit(0, "Hpal", BLUE, 0, 0, { life: 0.4, mana: 0.3, calm: opts.calm ?? true, hold: opts.hold ?? true });
  bag("paused: Potion of Healing", 8).at(1).give(0, "phea").at(2).step("PAUSE", 0, 1).at(3).use(0).at(5).step("PAUSE", 0, 0).at(6).use(0);
  bag("dead: Potion of Healing", 8).at(1).give(0, "phea").at(2).step("KILL", 0).at(3).use(0);
  bag("unseen: Potion of Healing", 12).at(1).give(0, "pinv").give(0, "phea").at(2).use(0, 0).at(6).use(0, 1);
  bag("unseen: drops an item", 12).at(1).give(0, "pinv").give(0, "phea").at(2).use(0, 0).at(6).step("DROP", 0, 1);
  bag("unseen: picks one up", 14, { hold: false }).ground("phea", 150, 0).at(1).give(0, "pinv", 1).at(2).use(0, 1).at(6).step("PICK", 0, 0);
  bag("unseen: strikes", 14, { calm: false, hold: false }).unit(1, "ogru", RED, 200, 0, { tough: 3000 }).at(1).give(0, "pinv").at(1.5).use(0).at(6).orderOn(0, "attack", 1);
  bag("unseen: casts", 14).unit(1, "ogru", RED, 400, 0, { tough: 3000 }).abil(0, "AHtb").at(1).give(0, "pinv").at(1.5).use(0).at(6).castOn(0, "AHtb", 1);
  bag("invulnerable: Potion of Healing", 10).at(1).give(0, "pnvu").give(0, "phea").at(2).use(0, 0).at(4).use(0, 1);
  bag("walking: Potion of Healing", 12, { hold: false }).at(1).give(0, "phea").orderAt(0, "move", 900, 0).at(2.5).use(0);
  bag("walking: Wand of the Wind", 12, { hold: false }).unit(1, "ogru", RED, 300, 300).at(1).give(0, "wcyc").orderAt(0, "move", 900, 0).at(2).useOn(0, 1);
  bag("striking: Potion of Healing", 16, { hold: false, calm: false }).unit(1, "ogru", RED, 110, 0, { tough: 3000 }).at(1).give(0, "phea").orderOn(0, "attack", 1).at(5.3).use(0);
  bag("striking: Wand of the Wind elsewhere", 16, { hold: false, calm: false }).unit(1, "ogru", RED, 110, 0, { tough: 3000 }).unit(2, "ogru", RED, 200, 300).at(1).give(0, "wcyc").orderOn(0, "attack", 1).at(5.3).useOn(0, 2);
  bag("channelling: Potion of Healing", 16).abil(0, "AHbz").at(1).give(0, "phea").at(2).castAt(0, "AHbz", 400, 0).at(4.5).use(0);
  bag("channelling: Book of the Dead", 16).abil(0, "AHbz").at(1).give(0, "fgsk").at(2).castAt(0, "AHbz", 400, 0).at(4.5).use(0);
  bag("holding: too far for the wand", 14).unit(1, "ogru", RED, 1100, 0).at(1).give(0, "wcyc").at(2).useOn(0, 1);
  bag("free: too far for the wand", 14, { hold: false }).unit(1, "ogru", RED, 1100, 0).at(1).give(0, "wcyc").at(2).useOn(0, 1);
  const COOL = [["phea", "phea"], ["phea", "pghe"], ["phea", "hlst"], ["phea", "pres"], ["phea", "pman"], ["phea", "shrs"], ["pman", "pgma"], ["pman", "mnst"], ["pres", "phea"], ["pnvu", "pnvl"], ["pnvu", "pdiv"], ["shea", "sreg"], ["shea", "sres"], ["shea", "sman"], ["sreg", "hslv"], ["pclr", "plcl"], ["rej1", "rej3"], ["shas", "pspd"], ["pinv", "pgin"], ["fgsk", "fgsk"], ["fgrd", "fgrg"], ["spro", "arsc"], ["vamp", "vamp"], ["sror", "sror"], ["pams", "pams"], ["moon", "phea"]];
  for (const [a, b] of COOL) {
    const s = bag(`${nameOf(a)}, then ${nameOf(b)}`, 12).at(1).give(0, a).give(0, b).at(2).use(0, 0).at(3).step("LIFEP", 0, 0, 0, 0.3).step("MANAP", 0, 0, 0, 0.1).at(4);
    if (b === "hslv") s.useOn(0, 0, 1); else s.use(0, 1);
    for (const x of item.get(b).abils) s.at(5).step("COOL", 0, x);
  }
  bag("a potion drunk, a new one bought", 12).at(1).give(0, "phea").at(2).use(0).at(4).give(0, "phea").at(5).step("LIFEP", 0, 0, 0, 0.3).use(0, 1);
  bag("cooling potion handed to another hero", 14).unit(1, "Hamg", BLUE, 100, 0, { life: 0.4 }).at(1).give(0, "phea").give(0, "phea").at(2).use(0).at(3).step("HAND", 0, 1, 1).at(6).use(1, 1);
  bag("cooling wand handed to another hero", 20).unit(1, "Hamg", BLUE, 100, 0).unit(2, "hfoo", BLUE, 0, 200, { life: 0.5 }).at(1).give(0, "wlsd").at(2).useOn(0, 2).at(4).step("HAND", 0, 0, 1).at(7).useOn(1, 2).at(8).step("COOL", 1, "AIls").at(9).step("COOL", 0, "AIls");
  bag("cooling staff dropped, taken up again", 14, { hold: false }).at(1).give(0, "desc").at(2).useAt(0, 500, 0).at(4).step("DROP", 0, 0).at(5).step("PICK", 0, 0).at(8).step("COOL", 0, "AIbk").useAt(0, 0, 0);
  bag("a full bag and one more", 12, { hold: false }).at(1).give(0, "rde1").give(0, "rat9").give(0, "bspd").give(0, "phea").give(0, "rag1").at(2).ground("gcel", 150, 0, 5).step("GIVE", 0, 5, "rlif").at(4).ground("gcel", 150, 0, 5).step("PICK", 0, 5).at(8).ground("tst2", 100, 100, 5).step("PICK", 0, 5);
  bag("two of the same with charges", 8).at(1).give(0, "phea").give(0, "phea").at(3).give(0, "wneg").give(0, "wneg");
  bag("Boots of Speed twice", 8).at(1).give(0, "bspd").at(3).give(0, "bspd").at(5).step("DROP", 0, 0);
  bag("Boots, then a Scroll of Speed", 20).at(1).give(0, "bspd").give(0, "shas").at(3).use(0, 1);
  bag("Potion of Speed, then a Scroll of Speed", 30).at(1).give(0, "pspd").give(0, "shas").at(3).use(0, 0).at(6).use(0, 1);
  bag("Periapt taken off a hurt hero", 12).at(1).step("LIFEP", 0, 0, 0, 0.1).at(2).give(0, "prvt").at(4).step("DROP", 0, 0).at(6).step("LIFEP", 0, 0, 0, 1).at(7).give(0, "prvt").at(9).step("DROP", 0, 0);
  bag("Pendant taken off an empty hero", 12).at(1).step("MANAP", 0, 0, 0, 0.05).at(2).give(0, "penr").at(4).step("DROP", 0, 0).at(6).step("MANAP", 0, 0, 0, 1).at(7).give(0, "penr").at(9).step("DROP", 0, 0);
  bag("Belt taken off a full hero", 12).at(1).step("LIFEP", 0, 0, 0, 1).at(2).give(0, "bgst").at(4).step("LIFEP", 0, 0, 0, 1).at(6).step("DROP", 0, 0);
  bag("a carrier who is no hero dies", 12).unit(1, "hfoo", BLUE, 200, 0, { abils: ["AInv"] }).at(1).give(1, "rat9").give(1, "phea").at(3).step("KILL", 1).at(5).step("ITEMS");
  bag("a hero dies with a bag", 16).at(1).give(0, "rat9").give(0, "phea").at(3).step("KILL", 0).at(5).step("ITEMS").at(9).step("REVIVE", 0, 0, 0, 0, 0);
  bag("Ankh of Reincarnation", 24).at(1).give(0, "ankh").give(0, "rat9").at(2).step("MANAP", 0, 0, 0, 0.1).at(3).step("KILL", 0);
  bag("Ankh of Reincarnation, hero with a buff, twice", 40).at(1).give(0, "ankh").give(0, "ankh").give(0, "spro").at(2).use(0, 2).at(3).step("KILL", 0).at(16).step("KILL", 0);
  bag("Ankh of Reincarnation on a footman", 20).unit(1, "hfoo", BLUE, 200, 0, { abils: ["AInv"] }).at(1).give(1, "ankh").at(3).step("KILL", 1);
  bag("Tome of Retraining", 12).step("LEVEL", 0, 4).step("LEARN", 0, "AHhb", 2).step("LEARN", 0, "AHad", 1).at(1).give(0, "tret").at(3).use(0);
  bag("Soul Gem on a hero", 30).unit(1, "Obla", RED, 300, 0).at(1).give(0, "gsou").at(2).useOn(0, 1).at(10).step("ITEMS").at(12).step("DROP", 0, 0).at(18).step("KILL", 0);
  bag("Soul Gem on a grunt", 10).unit(1, "ogru", RED, 300, 0).at(1).give(0, "gsou").at(2).useOn(0, 1);
  bag("Necklace, then a friend's heal", 10).unit(1, "hmpr", BLUE, 200, 0, { abils: ["Ahea"] }).at(1).give(0, "nspi").at(3).castOn(1, "Ahea", 0).at(5).give(0, "phea", 1).at(6).use(0, 1);
  bag("Necklace, then his own scrolls", 14).at(1).give(0, "nspi").give(0, "shea").give(0, "spro").give(0, "shas").at(3).use(0, 1).at(5).use(0, 2).at(7).use(0, 3);

  // ---------------------------------------------------------------------------------------------------
  // J. PICKED UP: runes, tomes, glyphs and coins
  // ---------------------------------------------------------------------------------------------------
  for (const i of items.filter((x) => x.powerup && x.abils.length)) {
    const s = test("J", `pick up ${i.name}`, 24, ["gfor", "guvi", "gomn"].includes(i.id)).unit(0, "Hpal", BLUE, 0, 0, { life: 0.4, mana: 0.2, hold: false }).unit(1, "hfoo", BLUE, 300, 0, { life: 0.4 }).unit(2, "hmpr", BLUE, 0, 700, { life: 0.4, mana: 0.2 })
      .unit(3, "hfoo", BLUE, 0, 900, { life: 0.4 }).unit(4, "hfoo", BLUE, 0, -1300, { life: 0.4 }).unit(5, "hfoo", ALLY, 300, 200, { life: 0.4 }).unit(6, "hfoo", RED, 300, -200, { life: 0.4 }).unit(7, "hmtt", BLUE, -300, 200, { life: 0.4 })
      .unit(8, "hhou", BLUE, -400, -300, { life: 0.4 }).unit(9, "Hamg", BLUE, -200, 0, { life: 0.4, mana: 0.2 }).unit(10, "hfoo", BLUE, 0, 1500, { life: 0.4 });
    if (/^AHre$/.test(col(i.abils[0], "code"))) s.unit(11, "hfoo", BLUE, 200, 400).unit(12, "hkni", BLUE, 300, 400).unit(13, "hfoo", ALLY, 100, 400).at(0.5).step("KILL", 11).step("KILL", 12).step("KILL", 13);
    s.at(1).ground(i.id, 150, 0).step("TELL").at(2).step("PICK", 0, 0).at(5).step("TELL");
  }
  test("J", "a rune with a full bag, and one by a footman", 12).unit(0, "Hpal", BLUE, 0, 0, { life: 0.4, hold: false }).unit(1, "hfoo", BLUE, 300, 300, { hold: false, life: 0.4, abils: ["AInv"] }).at(0.5).step("GIVE", 0, 5, "rde1").step("GIVE", 0, 5, "rde1").step("GIVE", 0, 5, "rde1").step("GIVE", 0, 5, "rde1").step("GIVE", 0, 5, "rde1").step("GIVE", 0, 5, "rde1")
    .at(1).ground("rhe1", 150, 0, 0).at(2).step("PICK", 0, 0).at(6).ground("rhe1", 400, 300, 1).step("PICK", 1, 1);
  test("J", "a tome given to a footman", 10).unit(0, "hfoo", BLUE, 0, 0, { abils: ["AInv"] }).at(1).give(0, "tst2").at(3).give(0, "manh").at(5).give(0, "rhe1");

  // ---------------------------------------------------------------------------------------------------
  // K. THE ODD ONES
  // ---------------------------------------------------------------------------------------------------
  const odd = (name, len, opts = {}) => test("K", name, len, !!opts.alone).unit(0, "Hpal", BLUE, 0, 0, { hold: opts.hold ?? true, calm: opts.calm ?? true, face: 0, life: opts.life ?? 1, mana: opts.mana ?? 1 });
  const home = (s) => s.unit(1, "htow", BLUE, -1100, 0);
  home(odd("Scroll of Town Portal: who goes along", 20)).unit(2, "hfoo", BLUE, 200, 0).unit(3, "hfoo", BLUE, 1050, 0).unit(4, "hfoo", BLUE, 1200, 0).unit(5, "hfoo", ALLY, 0, 200).unit(6, "hgry", BLUE, 0, -300).unit(7, "hpea", BLUE, 300, 300).at(1).give(0, "stwp").at(2).useAt(0, -1100, 0);
  home(odd("Scroll of Town Portal: struck, stunned and ordered off", 20)).unit(2, "Hblm", RED, 400, 0, { dry: true, abils: ["AHtb"] }).at(1).give(0, "stwp").at(2).useAt(0, -1100, 0).at(3).castOn(2, "AHtb", 0);
  home(odd("Scroll of Town Portal: walks off himself", 20, { hold: false })).at(1).give(0, "stwp").at(2).useAt(0, -1100, 0).at(4).orderAt(0, "move", 600, 0);
  home(odd("Scroll of Town Portal: the hall as the target", 14)).at(1).give(0, "stwp").at(2).useOn(0, 1);
  home(odd("Staff of Teleportation: to a hall, to a footman", 40)).unit(2, "hfoo", BLUE, 1100, 0).at(1).give(0, "stel").at(2).useOn(0, 1).at(9).step("COOL", 0, "AImt");
  odd("Staff of Teleportation: to a footman", 16).unit(2, "hfoo", BLUE, 1100, 0).unit(3, "hfoo", BLUE, 100, 0).at(1).give(0, "stel").at(2).useOn(0, 2);
  odd("Staff of Teleportation: the footman dies meanwhile", 16).unit(2, "hfoo", BLUE, 1100, 0).at(1).give(0, "stel").at(2).useOn(0, 2).at(3.5).step("KILL", 2);
  home(odd("Staff of Preservation", 14)).unit(2, "hfoo", BLUE, 300, 0, { life: 0.3 }).at(1).give(0, "spre").at(2).useOn(0, 2).at(5).useOn(0, 0);
  home(odd("Staff of Sanctuary", 60)).unit(2, "hfoo", BLUE, 300, 0, { life: 0.3 }).at(1).give(0, "ssan").at(2).useOn(0, 2);
  home(odd("Staff of Sanctuary on himself and an ally", 14, { life: 0.4 })).unit(2, "hfoo", ALLY, 300, 0, { life: 0.3 }).at(1).give(0, "ssan").at(2).useOn(0, 0).at(8).useOn(0, 2);
  odd("Staff of Preservation with no hall", 8).unit(2, "hfoo", BLUE, 300, 0, { life: 0.3 }).at(1).give(0, "spre").at(2).useOn(0, 2);
  odd("Moonstone", 40, { alone: true }).step("CLOCK", 0, 1).step("TELL").at(1).give(0, "moon").at(3).use(0).at(4).step("TELL").at(12).step("TELL").at(30).step("TELL").at(35).step("TELL");
  odd("Moonstone and Cloak of Shadows", 40, { alone: true }).at(1).give(0, "moon").give(0, "clsd").at(3).use(0).at(6).order(0, "ambush");
  odd("Cloak of Shadows by day", 14).at(1).give(0, "clsd").at(2).order(0, "ambush").at(6).order(0, "holdposition");
  odd("Cloak of Shadows by night", 30, { alone: true }).unit(1, "hfoo", RED, 700, 0).step("HOUR", 0, 0, 0, 0).at(1).give(0, "clsd").at(4).order(0, "ambush").at(10).orderAt(0, "move", 200, 0).at(14).order(0, "ambush").at(20).step("DROP", 0, 0);
  odd("Cloak of Shadows by night, left alone", 20, { alone: true, hold: false }).step("HOUR", 0, 0, 0, 0).at(1).give(0, "clsd");
  odd("Sacrificial Skull", 40).at(1).give(0, "skul").step("TELL", 0, 0, 0, 300, 0).at(2).useAt(0, 300, 0).at(3).step("TELL", 0, 0, 0, 300, 0).at(6).step("TELL", 0, 0, 0, 300, 0).at(12).step("TELL", 0, 0, 0, 600, 0).step("TELL", 0, 0, 0, 650, 0).at(36).step("TELL", 0, 0, 0, 300, 0);
  odd("Mechanical Critter", 40).at(1).give(0, "mcri").at(2).use(0);
  odd("Monster Lure", 40).unit(1, "nogr", HOSTILE, 1500, 0, { calm: false, hold: false }).unit(2, "nogr", HOSTILE, 0, 1300, { calm: false, hold: false }).at(1).give(0, "lure").at(2).useAt(0, -300, 0);
  odd("Goblin Land Mines", 40).at(1).give(0, "gobm").at(2).useAt(0, 100, 0).at(4).useAt(0, 100, 60).unit(1, "ogru", RED, 1200, 0, { tough: 3000 }).unit(2, "hfoo", BLUE, 200, 150, { tough: 3000 }).at(12).orderAt(1, "move", 0, 0);
  odd("Goblin Land Mines under a friend and a flyer", 30).at(1).give(0, "gobm").at(2).useAt(0, 100, 0).unit(1, "hfoo", BLUE, 600, 0, { tough: 3000 }).unit(2, "hgry", RED, 0, 900).at(12).orderAt(1, "move", 100, 0).at(18).orderAt(2, "move", 100, 0);
  odd("Goblin Land Mines set off by a Gem's bearer", 30).at(1).give(0, "gobm").at(2).useAt(0, 100, 0).unit(1, "Obla", RED, 1000, 0).at(5).give(1, "gemt").at(12).orderAt(1, "attack", 100, 0);
  odd("Inferno Stone", 14).unit(1, "ogru", RED, 500, 0, { tough: 3000 }).unit(2, "ogru", RED, 700, 0, { tough: 3000 }).unit(3, "hfoo", BLUE, 500, 100, { tough: 3000 }).unit(4, "obar", RED, 500, -350).at(1).give(0, "infs").at(2).useAt(0, 500, 0);
  odd("Wand of Illusion: a footman, a hero with a bag, an ally, an enemy", 24).unit(1, "hfoo", BLUE, 200, 0, { life: 0.5 }).unit(2, "Hamg", BLUE, 0, 200, { mana: 0.5 }).unit(3, "hfoo", ALLY, 0, -200).unit(4, "ogru", RED, 300, 0).at(1).give(2, "rat9").give(2, "ankh").give(0, "will").at(2).useOn(0, 1, 2).at(5).useOn(0, 2, 2).at(8).step("CHARGES", 0, 2, 3).useOn(0, 3, 2).at(11).useOn(0, 4, 2);
  odd("Wand of Illusion: the double strikes and is struck", 26).unit(1, "hfoo", BLUE, 200, 0, { calm: false, hold: false }).unit(4, "ogru", RED, 420, 0, { calm: false, hold: false, tough: 3000 }).step("DICE", 1).step("DICE", 4).at(1).give(0, "will").useOn(0, 1);
  odd("Wand of Negation over friend and foe", 20).unit(1, "Hblm", RED, 400, 0, { dry: true, abils: ["Aslo"] }).unit(2, "hmpr", BLUE, 0, 200, { abils: ["Ainf"] }).unit(3, "hfoo", BLUE, 100, 0).unit(4, "hfoo", RED, 150, 100).unit(5, "hwat", BLUE, 100, -100).unit(6, "hwat", RED, 200, -100).unit(7, "hsor", RED, 500, 200, { dry: true, abils: ["Ainf"] })
    .at(1).castOn(1, "Aslo", 3).castOn(2, "Ainf", 3).castOn(7, "Ainf", 4).at(5).give(0, "wneg").at(6).useAt(0, 130, 0);
  odd("Wand of Neutralization over friend and foe", 20).unit(1, "Hblm", RED, 600, 0, { dry: true, abils: ["Aslo"] }).unit(2, "hmpr", BLUE, 0, 200, { abils: ["Ainf"] }).unit(3, "hfoo", BLUE, 200, 0).unit(4, "hfoo", RED, 300, 100).unit(5, "hwat", BLUE, 300, -100).unit(6, "hwat", RED, 400, -100).unit(7, "hsor", RED, 600, 200, { dry: true, abils: ["Ainf"] })
    .at(1).castOn(1, "Aslo", 3).castOn(2, "Ainf", 3).castOn(7, "Ainf", 4).at(5).give(0, "wneu").at(6).useOn(0, 3).at(10).use(0);
  odd("Wand of Mana Stealing: friend, foe, the empty, the machine", 60, { mana: 0.1 }).unit(1, "Obla", RED, 300, 0).unit(2, "hmpr", BLUE, 0, 200).unit(3, "hfoo", RED, 200, 200).unit(4, "Hblm", RED, 300, -200, { dry: true }).at(1).give(0, "woms").at(2).useOn(0, 1).at(13).useOn(0, 2).at(14).step("CHARGES", 0, 0, 3).at(24).useOn(0, 3).at(25).useOn(0, 4).at(36).useOn(0, 0);
  odd("Scepter of Mastery: a grunt, an ogre, a high creep, a hero, a building", 30).unit(1, "ogru", RED, 300, 0).unit(2, "nogr", HOSTILE, 300, 200).unit(3, "nogl", HOSTILE, 300, -200).unit(4, "Obla", RED, 300, 350).unit(5, "obar", RED, 500, -500).at(1).give(0, "ccmd").at(2).step("CHARGES", 0, 0, 9).useOn(0, 1).at(5).useOn(0, 2).at(8).useOn(0, 3).at(11).useOn(0, 4).at(14).useOn(0, 5);
  odd("Spider Silk Broach on a gryphon", 34).unit(1, "hgry", RED, 300, 0).unit(2, "hfoo", BLUE, 350, 150, { calm: false, hold: false }).at(1).give(0, "silk").at(2).useOn(0, 1);
  odd("Wand of the Wind on friend, foe, hero, flyer, machine", 40).unit(1, "hfoo", BLUE, 300, 0).unit(2, "ogru", RED, 300, 200).unit(3, "Obla", RED, 300, -200).unit(4, "hgry", RED, 0, 300).unit(5, "hmtt", RED, 0, -300).at(1).give(0, "wcyc").step("CHARGES", 0, 0, 9).at(2).useOn(0, 1).at(4).useOn(0, 2).at(7).useOn(0, 3).at(10).useOn(0, 4).at(13).useOn(0, 5);
  odd("Diamond of Summoning: from afar", 24).unit(1, "hfoo", BLUE, 1200, 0).unit(2, "hfoo", BLUE, 1300, 200).unit(3, "hfoo", ALLY, 1300, -200).unit(4, "hgry", BLUE, 1200, 300).unit(5, "hfoo", BLUE, 300, 0).at(1).give(0, "dsum").at(2).useAt(0, 1200, 0);
  odd("Amulet of Recall: from afar", 24).unit(1, "hfoo", BLUE, 1200, 0).unit(2, "hfoo", BLUE, 1300, 200).unit(3, "hfoo", ALLY, 1300, -200).unit(4, "hgry", BLUE, 1200, 300).unit(5, "hfoo", BLUE, 300, 0).at(1).give(0, "amrc").at(2).useAt(0, 1200, 0);
  odd("Kelen's Dagger: near, far, into a wall", 80, { hold: false }).unit(1, "hcas", BLUE, 900, 900).at(1).give(0, "desc").at(2).useAt(0, 300, 0).at(4).useAt(0, 0, 0).at(34).useAt(0, 1600, 0).at(66).useAt(0, 900, 900);
  odd("Healing Ward: whom", 40, { life: 0.4 }).unit(1, "hfoo", BLUE, 300, 0, { life: 0.4 }).unit(2, "hfoo", ALLY, 300, 200, { life: 0.4 }).unit(3, "hfoo", RED, 300, -200, { life: 0.4 }).unit(4, "hmtt", BLUE, 200, 200, { life: 0.4 }).unit(5, "hfoo", BLUE, 1000, 0, { life: 0.4 }).at(1).give(0, "whwd").at(2).useAt(0, 250, 0);
  odd("Potion of Divinity: what still reaches him", 40).unit(1, "Hblm", RED, 400, 0, { dry: true, abils: ["AHtb"] }).unit(2, "ogru", RED, 110, 0, { calm: false, hold: false }).at(1).give(0, "pdiv").orderOn(2, "attack", 0).at(4).use(0).at(6).castOn(1, "AHtb", 0).at(8).step("COOL", 0, "AIdv");
  odd("Horn of the Clouds: over towers", 40, { hold: true }).unit(1, "hgtw", RED, 600, 0, { calm: false }).unit(2, "ogru", RED, 600, 200, { calm: false }).at(3).give(0, "sfog").at(4).useAt(0, 600, 0);
  odd("Scroll of Resurrection: whom", 14).unit(1, "hfoo", BLUE, 200, 0).unit(2, "hfoo", ALLY, 200, 200).unit(3, "ogru", RED, 200, -200).unit(4, "hgry", BLUE, 0, 300).unit(5, "Hamg", BLUE, 0, -300).unit(6, "hmtt", BLUE, -300, 0).at(1).give(0, "srrc").step("KILL", 1).step("KILL", 2).step("KILL", 3).step("KILL", 4).step("KILL", 5).step("KILL", 6).at(5).use(0);
  odd("Scroll of Animate Dead: whom", 50).unit(1, "hfoo", BLUE, 200, 0).unit(2, "hfoo", ALLY, 200, 200).unit(3, "ogru", RED, 200, -200).unit(4, "hgry", BLUE, 0, 300).unit(5, "Hamg", BLUE, 0, -300).unit(6, "hmtt", BLUE, -300, 0).at(1).give(0, "sand").step("KILL", 1).step("KILL", 2).step("KILL", 3).step("KILL", 4).step("KILL", 5).step("KILL", 6).at(5).use(0);
  odd("Rod of Necromancy: how many a body", 70).unit(1, "hfoo", BLUE, 200, 0).unit(2, "ogru", RED, 200, 200).at(1).give(0, "rnec").step("KILL", 1).step("KILL", 2).at(5).use(0).at(7).use(0).at(30).use(0);
  odd("Tiny Farm on open ground and on a unit", 24).unit(1, "hfoo", BLUE, 300, 0, { hold: false }).at(1).give(0, "tfar").give(0, "tfar").at(2).useAt(0, 300, 0, 0).at(10).useAt(0, 0, 300, 1);
  odd("Tiny Farm beyond his reach", 14, { hold: false }).at(1).give(0, "tfar").at(2).useAt(0, 700, 0).step("TELL").at(12).step("TELL");

  // ---------------------------------------------------------------------------------------------------
  // L. WHAT THE FIRST RUN LEFT OPEN.
  // Slot or age? Two orbs, then the first is dropped and taken back: it lies in its old pocket and is now
  // the newer of the two.
  for (const [a, b] of [["ofro", "ocor"], ["ocor", "ofro"], ["ofro", "ofir"], ["oven", "ocor"]]) {
    Object.assign(duel(`${nameOf(a)} and ${nameOf(b)}, the first one taken anew`, 22, "Hblm", "hfoo", 450), { group: "L" }).at(0.5).give(0, a).give(0, b).at(1).step("DROP", 0, 0).at(1.5).step("PICK", 0, 0).at(4).orderOn(0, "attack", 1);
  }
  // An aura's clock: a row of men put into it and out of it a quarter of a second apart.
  const rank = (name, arm) => {
    const s = test("L", name, 34).unit(0, "Hpal", BLUE, 0, 0);
    for (let k = 1; k <= 10; k++) s.unit(k, "hfoo", BLUE, 1400, (k - 5) * 90);
    arm(s.at(1));
    for (let k = 1; k <= 10; k++) s.at(8 + 0.25 * k).step("PLACE", k, 0, 0, 300, (k - 5) * 90).at(18 + 0.25 * k).step("PLACE", k, 0, 0, 1400, (k - 5) * 90);
  };
  rank("in and out of an item's aura", (s) => s.give(0, "ajen"));
  rank("in and out of a hero's aura", (s) => s.abil(0, "AHad"));
  test("L", "the aura's bearer dies", 16).unit(0, "Hpal", BLUE, 0, 0).unit(1, "hfoo", BLUE, 200, 0).unit(2, "hfoo", BLUE, 300, 0).at(1).give(0, "ajen").at(8).step("KILL", 0);
  // A dispel and the summons of either side.
  const bones = (name) => test("L", name, 16).unit(0, "Hpal", BLUE, 0, 0, { face: 0 }).at(1).give(0, "fgsk").at(2).use(0).at(0);
  bones("our own Priest's Dispel Magic on our own bones").unit(1, "hmpr", BLUE, 0, 300, { abils: ["Adis"] }).at(6).castAt(1, "Adis", 200, 0);
  bones("an enemy's Dispel Magic on them").unit(1, "hmpr", RED, 0, 300, { abils: ["Adis"] }).at(6).castAt(1, "Adis", 200, 0);
  bones("an enemy's Wand of Negation on them").unit(1, "Obla", RED, 0, 300).at(1).give(1, "wneg").at(6).useAt(1, 200, 0, 1);
  bones("our own Wand of Neutralization on them").at(1).give(0, "wneu", 1).at(6).use(0, 1);
  bones("an enemy's Wand of Neutralization on them").unit(1, "Obla", RED, 0, 300).at(1).give(1, "wneu").at(6).useOn(1, 0, 1);
  bones("an ally's Wand of Negation on them").unit(1, "Obla", ALLY, 0, 300).at(1).give(1, "wneg").at(6).useAt(1, 200, 0, 1);

  // ---------------------------------------------------------------------------------------------------
  // M. …AND THE SECOND.
  // How hard must a spell hit to stop a pouring potion? (Magic lands double on a footman.)
  // (…and lands at about half on a hero, so the two say which side of the armour is asked.)
  for (const n of [5, 9.5, 10.5, 19, 20, 21, 30, 45]) {
    Object.assign(pour(`${n} points of an enemy's spell`, "hslv", 14, (s) => s.hurt(2, 1, n, { spell: true, type: 14 })), { group: "M" });
    Object.assign(pour(`${n} points of an enemy's spell`, "pclr", 14, (s) => s.hurt(2, 0, n, { spell: true, type: 14 })), { group: "M" });
  }
  // Whom the Rune of Spirit Link takes: a row of men, a ring of them, and the ring made the other way round.
  const link = (name, spots) => {
    const s = test("M", name, 8).unit(0, "Hpal", BLUE, 0, 0, { hold: false });
    spots.forEach(([x, y], n) => s.unit(n + 1, "hfoo", BLUE, x, y));
    s.at(1).ground("rspl", 0, -120).at(2).step("PICK", 0, 0);
  };
  const ring = Array.from({ length: 12 }, (_, n) => [Math.round(400 * Math.cos(n * Math.PI / 6)), Math.round(400 * Math.sin(n * Math.PI / 6))]);
  link("Rune of Spirit Link: a row", Array.from({ length: 12 }, (_, n) => [150 + 110 * n, 0]));
  link("Rune of Spirit Link: a ring", ring);
  link("Rune of Spirit Link: the ring the other way", [...ring].reverse());
  link("Rune of Spirit Link: six near him", ring.slice(0, 6));
  // What spell immunity takes off him, his friends' spells and his enemies'.
  for (const [name, seat, list] of [["friends' spells", BLUE, ["Ainf", "Ablo", "Afla"]], ["enemies' spells", RED, ["Aslo", "Acrs", "Afae"]]]) for (const id of ["nspi", "pams"]) {
    const s = test("M", `${nameOf(id)} under ${name}`, 14).unit(0, "Hpal", BLUE, 0, 0, { tough: 2000 }).at(1).give(0, id === "nspi" ? "pams" : id);
    list.forEach((a, n) => { if (orderOf(a)) s.at(0).unit(n + 1, "Hblm", seat, 300, 150 * (n - 1), { dry: true }).at(0.5).abil(n + 1, a).at(1.5 + n).castOn(n + 1, a, 0); });
    if (id === "nspi") s.at(6).give(0, id); else s.at(6).use(0);
  }

  // Whom the Wand of Neutralization may be aimed at, what it takes off them and where it goes next.
  const ray = (name, at, arm) => {
    const s = test("M", `Wand of Neutralization: ${name}`, 14).unit(0, "Hpal", BLUE, 0, 0).unit(1, "hfoo", BLUE, 200, 0).unit(2, "hfoo", BLUE, 300, 100).unit(3, "hfoo", RED, 300, -100).unit(4, "hfoo", RED, 450, 0)
      .unit(5, "Hblm", RED, 700, 0, { dry: true, abils: ["Aslo", "Ainf"] }).unit(6, "Hblm", RED, 700, 200, { dry: true, abils: ["Aslo", "Ainf"] }).unit(7, "Hblm", BLUE, -300, 0, { dry: true, abils: ["Aslo", "Ainf"] }).unit(8, "Hblm", BLUE, -300, 200, { dry: true, abils: ["Aslo", "Ainf"] });
    arm(s.at(1));
    return s.at(1).give(0, "wneu").at(7).useOn(0, at).at(10).step("ITEMS");
  };
  const slowed = (s) => s.at(1).castOn(5, "Aslo", 1).castOn(6, "Aslo", 2), fired = (s) => s.at(1).castOn(5, "Ainf", 3).castOn(6, "Ainf", 4);
  ray("a slowed friend, another beside him", 1, slowed);
  ray("a friend with a friend's Inner Fire", 1, (s) => s.castOn(7, "Ainf", 1).castOn(8, "Ainf", 2));
  ray("an enemy with his own Inner Fire, another beside him", 3, fired);
  ray("an enemy we have slowed", 3, (s) => s.castOn(7, "Aslo", 3).castOn(8, "Aslo", 4));
  ray("a slowed friend, two enemies with Inner Fire beside him", 1, (s) => { s.castOn(5, "Aslo", 1).castOn(6, "Ainf", 3).at(4).castOn(6, "Ainf", 4); });
  ray("an enemy with Inner Fire, two slowed friends beside him", 3, (s) => { s.castOn(6, "Ainf", 3).castOn(5, "Aslo", 1).at(4).castOn(5, "Aslo", 2); });
  ray("a slowed friend beyond one with nothing on him", 2, (s) => s.castOn(5, "Aslo", 2));
  ray("the hero himself, slowed", 0, (s) => s.castOn(5, "Aslo", 0));
  ray("nobody has anything", 1, () => {});
  ray("an enemy's summon", 9, (s) => s.at(0).unit(9, "hfoo", RED, 200, 200).at(1).step("DEADLINE", 9, 0, 0, 30));

  return { tests, techs: t.needs([...cast]), nameOf: t.nameOf, itemName: nameOf };
}
