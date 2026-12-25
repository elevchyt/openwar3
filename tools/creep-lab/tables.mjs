// What the Creep Lab tests, read from the install's own tables (`pnpm data:extract` first): which
// abilities have a button, one unit that carries each, and the units with several.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readCamps } from "./camps.mjs";

const require = createRequire(import.meta.url);
export const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { MappedData } = require(path.join(REPO, "node_modules/mdx-m3-viewer/dist/cjs/utils/mappeddata.js"));
const MERGED = path.join(REPO, "Warcraft III", "ExtractedData", "merged");
// Reign of Chaos's tables lie at `Melee_V0\\` beside the live ones (docs/editions.md).
const ROC = path.join(MERGED, "Melee_V0", "Units");
const LIVE = path.join(MERGED, "Units");
let UNITS = LIVE;

const slk = (name) => {
  const m = new MappedData();
  m.load(fs.readFileSync(path.join(UNITS, name), "utf8"));
  return m;
};
const cell = (table, id, column) => (table.getRow(id)?.string(column) ?? "").trim();
const list = (s) => s.split(",").map((x) => x.trim()).filter((x) => /^\w{4}$/.test(x));

/** Every `[ABCD]` section of the files matching `re`, keys lower-cased. */
function sections(re) {
  const out = {};
  for (const f of fs.readdirSync(UNITS).filter((n) => re.test(n))) {
    let sec = null;
    for (const line of fs.readFileSync(path.join(UNITS, f), "utf8").split(/\r?\n/)) {
      const head = /^\[(.+?)\]/.exec(line);
      if (head) { sec = out[head[1]] ??= {}; continue; }
      const eq = line.indexOf("=");
      if (sec && eq > 0) sec[line.slice(0, eq).trim().toLowerCase()] = line.slice(eq + 1).trim().replace(/^"|"$/g, "");
    }
  }
  return out;
}

/** The order string of a class whose Func rows name none, joined out of `UI\TriggerData.txt` the
 *  way src/data/abilities.ts `fillIntrinsicOrders` does (it says why). */
function classOrders() {
  const code = {}, order = {}, out = {};
  for (const line of fs.readFileSync(path.join(MERGED, "UI", "TriggerData.txt"), "utf8").split(/\r?\n/)) {
    const s = /^HeroSkill(\w+)=\d+,heroskillcode,'(\w{4})'/.exec(line);
    if (s) code[s[1].toLowerCase()] = s[2];
    const o = /^UnitOrder(\w+)=\d+,unitorder\w+,`(\w+)`/.exec(line);
    if (o) order[o[1].toLowerCase()] ??= o[2].toLowerCase();
  }
  for (const n in code) if (order[n]) out[code[n]] = order[n];
  return out;
}

/** Base codes that carry an order and are no spell: work, cargo, roots, and passives whose Func row
 *  names an order nobody can give (Bash, Spiked Carapace, the Chimaera's breath). */
const NOT_A_SPELL = new Set([
  "Ahar", "Aaha", "Ahrl", "Awha", "Arep", "Aren", "Arst", "Amil", "Amic", "Aloa", "Adro", "Adri", "Amel", "Amed", "Aroo",
  "Aent", "Aeat", "Agra", "Abtl", "Astd", "Alam", "Asac", "Auns", "Ambt", "Aawa", "ANcl", "Acoi", "Adec",
  "AHbh", "AUts", "Acor", "Afrz", "ANde", "AInv", "AIta",
]);
/** …and codes with a button and no order string in any table. */
const ALSO_A_SPELL = new Set(["Aast", "Advm", "ANfd", "AHdr", "ANfb", "AOhw", "AHca", "AIdc", "Adis", "Afak"]);
/** The strings those answer to in practice. No table states them, so the control scenario is what
 *  says whether one is right: a wrong string only means "the control had no answer". */
const KNOWN_ORDER = { ANfb: "firebolt", Advm: "devourmagic", Aast: "ancestralspirit", Adis: "disenchant" };

export function readTables(edition = "tft") {
  UNITS = edition === "roc" ? ROC : LIVE;
  const abil = slk("AbilityData.slk");
  const unitAbil = slk("UnitAbilities.slk");
  const data = slk("UnitData.slk");
  const balance = slk("UnitBalance.slk");
  const ui = slk("unitUI.slk");
  const upgrade = slk("UpgradeData.slk");
  const func = sections(/AbilityFunc\.txt$/i);
  const words = { ...sections(/(Ability|Unit)Strings\.txt$/i) };
  const byClass = classOrders();

  const codeOf = (id) => cell(abil, id, "code");
  const orderOf = (id) => {
    const f = func[id] ?? {};
    return (f.order || byClass[codeOf(id)] || KNOWN_ORDER[codeOf(id)] || "").toLowerCase();
  };
  const isSpell = (id) => {
    const code = codeOf(id);
    if (!code || NOT_A_SPELL.has(code)) return false;
    return ALSO_A_SPELL.has(code) || !!orderOf(id);
  };
  const nameOf = (id) => (words[id]?.name || cell(abil, id, "comments") || id).split(",")[0].replace(/[^\x20-\x7e]|["\\|]/g, "");

  const units = [];
  for (const id of Object.keys(unitAbil.map)) {
    // MappedData lower-cases nothing of a row's id; the balance table has every real unit
    // (the Forgotten One is a creep that casts, and is flagged a building because it never moves)
    if (!balance.getRow(id) || (cell(balance, id, "isbldg") === "1" && id !== "nfgo")) continue;
    const race = cell(data, id, "race");
    const hero = list(cell(unitAbil, id, "heroAbilList"));
    const all = list(cell(unitAbil, id, "abilList"));
    units.push({
      id, race, all, hero: hero.filter(isSpell), spells: all.filter(isSpell),
      auto: cell(unitAbil, id, "auto"),
      campaign: cell(ui, id, "campaign") === "1",
      moves: Number(cell(balance, id, "spd")) > 0,
      level: Number(cell(balance, id, "level")) || 0,
    });
  }

  /** The upgrades an ability's own `Requires` names, at their top rank. */
  const needs = (ids) => {
    const out = new Map();
    for (const id of ids) {
      for (const r of (func[id]?.requires ?? "").split(",").map((x) => x.trim())) {
        const row = upgrade.getRow(r);
        if (row) out.set(r, Math.max(1, Number(row.string("maxlevel")) || 1));
      }
    }
    return [...out];
  };
  const cardOf = (id) => list(cell(unitAbil, id, "abilList"));
  return { units, orderOf, nameOf, codeOf, cardOf, needs };
}

const SCENES = 15;
const mask = (...on) => Array.from({ length: SCENES }, (_, i) => (on.includes("all") || on.includes(i) ? "1" : "0")).join("");

/** The whole programme: phases, and the jobs of each in order. */
export function programme(edition = "tft") {
  const t = readTables(edition);
  const CREEP = new Set(["creeps"]);
  const RACIAL = new Set(["human", "orc", "undead", "nightelf", "naga", "demon", "other", "commoner"]);
  const usable = t.units.filter((u) => u.moves || u.id === "nfgo");
  // one carrier an ability: a stock (not campaign) unit first, then the one with the fewest others
  const carrier = (pool) => {
    const best = new Map();
    const rank = (u) => (u.campaign ? 100 : 0) + u.spells.length;
    for (const u of pool) for (const a of u.spells) if (!best.has(a) || rank(u) < rank(best.get(a))) best.set(a, u);
    return [...best].map(([a, u]) => ({ unit: u.id, abil: a, order: t.orderOf(a), strip: u.spells.filter((x) => x !== a) }));
  };
  // …and one unit for each different set of buttons
  const kits = (pool) => {
    const seen = new Set(), out = [];
    for (const u of pool) {
      const key = [...u.spells].sort().join();
      if (u.spells.length < 2 || seen.has(key)) continue;
      seen.add(key);
      out.push({ unit: u.id, abil: "", order: "", strip: [] });
    }
    return out;
  };
  const creeps = usable.filter((u) => CREEP.has(u.race) && !u.hero.length);
  const creepSolo = carrier(creeps);
  const have = new Set(creepSolo.map((j) => j.abil));
  const racial = usable.filter((u) => RACIAL.has(u.race) && !u.hero.length);
  const racialSolo = carrier(racial).filter((j) => !have.has(j.abil));
  const heroes = usable.filter((u) => u.hero.length);
  const heroBest = new Map();
  for (const u of heroes) for (const a of u.hero) if (!heroBest.has(a) || (heroBest.get(a).campaign && !u.campaign)) heroBest.set(a, u);
  const heroSolo = [...heroBest].map(([a, u]) => ({ unit: u.id, abil: a, order: t.orderOf(a), strip: u.spells }));

  const FIGHTS = mask(0, 3, 6, 7, 8, 9, 10, 12);
  const known = new Set(t.units.filter((u) => CREEP.has(u.race)).map((u) => u.id));
  const { camps, missing } = readCamps((id) => known.has(id));
  const camp = camps.map((c) => ({ unit: c.units[0].id, abil: "", order: "", strip: [], camp: c }));
  const phases = [
    { name: "camps off the melee maps, by day", owner: 2, tech: false, natural: true, scenes: mask(0, 1, 2, 3, 4, 5, 6, 7), jobs: camp },
    { name: "camps off the melee maps, at night", owner: 3, tech: false, natural: true, scenes: mask(0, 1), jobs: camp },
    { name: "creep abilities one by one, on creeps", owner: 0, tech: false, natural: false, scenes: mask("all"), jobs: creepSolo },
    { name: "creeps with all their abilities and their own mana", owner: 0, tech: false, natural: true, scenes: FIGHTS, jobs: kits(creeps) },
    { name: "racial abilities on creeps, nothing researched", owner: 0, tech: false, natural: false, scenes: mask(5, 14), jobs: racialSolo },
    { name: "racial abilities one by one, on creeps, researched", owner: 0, tech: true, natural: false, scenes: mask("all"), jobs: racialSolo },
    { name: "racial units with all their abilities, as creeps", owner: 0, tech: true, natural: true, scenes: FIGHTS, jobs: kits(racial) },
    { name: "racial abilities one by one, on a computer player", owner: 1, tech: true, natural: false, scenes: mask("all"), jobs: racialSolo },
    { name: "creep abilities one by one, on a computer player", owner: 1, tech: true, natural: false, scenes: mask("all"), jobs: creepSolo },
    { name: "hero abilities one by one, on creeps", owner: 0, tech: true, natural: false, scenes: mask("all"), jobs: heroSolo },
    { name: "hero abilities one by one, on a computer player", owner: 1, tech: true, natural: false, scenes: mask("all"), jobs: heroSolo },
  ];
  return { phases, techs: t.needs([...have, ...racialSolo.map((j) => j.abil)]), nameOf: t.nameOf, codeOf: t.codeOf, cardOf: t.cardOf, missing };
}
