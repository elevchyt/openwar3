// What the scene labs (tools/items-lab, tools/abilities-lab) write their scenes with: a TEST is a list of
// steps on a clock of its own. lab.j plays them, make-map.mjs turns them into its steps, read-log.mjs
// tells what came of them. Coordinates are from the middle of a test's arena, seats are BLUE (the side the
// test is about), RED (its enemy), ALLY (an ally of blue), HOSTILE, PASSIVE.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { readTables, REPO } from "../creep-lab/tables.mjs";

export { REPO };
const require = createRequire(import.meta.url);
const { MappedData } = require(path.join(REPO, "node_modules/mdx-m3-viewer/dist/cjs/utils/mappeddata.js"));
const UNITS = path.join(REPO, "Warcraft III", "ExtractedData", "merged", "Units");

export const BLUE = 0, RED = 1, ALLY = 2, HOSTILE = 3, PASSIVE = 4;

/** Step kinds, in the order lab.j's DoStep splits them. */
export const OPS = [
  "UNIT",
  "GIVE", "GROUND", "USE", "USET", "USEP", "PICK", "DROP", "HAND", "CHARGES", "GONE",
  "CAST", "CASTT", "CASTP", "ORDER", "ORDERT", "ORDERP", "AIMS", "ANSWERS",
  "LIFE", "LIFEP", "MANAP", "ABIL", "STRIP", "LEARN", "LEVEL", "TOUGH", "DEEP", "DICE", "KILL", "PAUSE", "PLACE", "HURT", "REVIVE", "COOL", "EAT", "SKILL", "DEADLINE",
  "CORPSE", "HOUR", "CLOCK", "TELL", "TECH", "ITEMS", "TREE", "HANDS",
];
export const OP_LAST = { ITEM: "GONE", ORDER: "ANSWERS", STATE: "DEADLINE" };

/** Worth watching for in every test. */
const COMMON_BUFFS = ["BTLF", "BSTN", "BPSE", "Bfro", "BNss", "BNse", "Binv", "BOwk", "Bvul", "Bdet", "BIil"];

/** Orders no table states for the base code. */
const ORDERS = { Aply: "polymorph", ANfb: "firebolt", ANfd: "fingerofdeath", AHdr: "drain", ANdr: "drain", ANpa: "parasite", AHca: "coldarrows", AUin: "dreadlordinferno", Advm: "devourmagic" };

/** One of the install's object tables, asked cell by cell. */
export function table(name) {
  const m = new MappedData();
  m.load(fs.readFileSync(path.join(UNITS, name), "utf8"));
  const cell = (id, c) => (m.getRow(id)?.string(c) ?? "").trim();
  return { ids: Object.keys(m.map).filter((id) => /^\w{4}$/.test(id)), has: (id) => !!m.getRow(id), cell, list: (id, c) => cell(id, c).split(",").map((x) => x.trim()).filter((x) => /^\w{4}$/.test(x)) };
}

/** The pen a lab writes with. `abilsOf` says which abilities an item carries, so its buffs are watched for;
 *  `packed` writes a unit's life into the step that puts him down (the client's arrays end at 32,768 steps). */
export function pen(abilsOf = () => [], { packed = false } = {}) {
  const t = readTables("tft"), abil = table("AbilityData.slk"), col = abil.cell;
  const buffsOf = (id) => ["BuffID1", "BuffID2", "BuffID3", "EfctID1", "EfctID2"].flatMap((c) => abil.list(id, c));
  const orderOf = (a) => ORDERS[a] ?? ORDERS[col(a, "code")] ?? t.orderOf(a);
  const cast = new Set();
  const need = (a) => { cast.add(a); const o = orderOf(a); if (!o) throw new Error(`no order string for ${a}`); return o; };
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
      const sum = packed ? (Math.round(life * 100) * 2001 + tough / 10) * 1000 : 0;
      this.step("UNIT", k, id, seat + 8 * ((calm ? 1 : 0) + (hold ? 2 : 0) + (dry ? 4 : 0)), x, y, String(face + sum));
      if (packed) { tough = 0; life = 1; }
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
      for (const a of abilsOf(id)) this.know(a);
      this.items[as] = id;
      return this.step("GIVE", k, as, id);
    }
    ground(id, x, y, as = this.bag) {
      this.bag = Math.max(this.bag, as + 1);
      for (const a of abilsOf(id)) this.know(a);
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
    /** The player himself is wanted: the camera goes to the arena and `text` says what to press. */
    hands(text) { return this.step("HANDS", 0, 0, 0, 0, 0, text); }
    /** Everybody on the field is aimed at in turn, and a point 300 ahead; each order is taken back at once. */
    /** Every engine order he takes: at nobody, at slot `foe`, at slot `friend`, at the bare ground. */
    answers(k, a, foe, friend) { return this.know(a).step("ANSWERS", k, foe, a, friend, 0); }
    aims(k, a) { return this.know(a).step("AIMS", k, 0, a, 0, 0, need(a)); }
    /** One point of damage type `type` (26 universal, 4 normal, 14 magic), a blow or a spell's. */
    hurt(from, to, amount, { spell = false, type = 4 } = {}) { return this.step("HURT", from, to, spell ? 4 : 0, amount, type); }
  }
  const test = (group, name, len, alone = false) => new Test(group, name, len, alone);
  return { t, abil, col, tests, test, orderOf, cast };
}
