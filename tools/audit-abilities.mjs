// Ability implementation audit (docs/abilities-audit.md).
//
// Cross-references the REAL ability tables from the install against what the
// sim actually dispatches, so we can see at a glance which rows in
// Units\AbilityData.slk we handle, which ride an implemented base `code`, and
// which are still unimplemented.
//
// Sources (all read from the user's own install via ExtractedData):
//   Units\AbilityData.csv        — alias, code, hero/item, race, targs1, levels
//   Units\*AbilityFunc.txt       — art (icon), Missileart/TargetArt/Casterart/…, Order
//   Units\*AbilityStrings.txt    — Name
//   Units\UnitAbilities.csv      — which stock unit carries a row (abilList/heroAbilList)
//   Units\ItemData.csv           — which stock item carries a row (abilList)
// Implementation side:
//   src/data/abilities.ts        — KNOWN_ABILITIES (target type + autocast)
//   src/sim/spells.ts            — SPELL_HANDLERS + AURA_BUFFS
//   src/sim/orbs.ts              — ORB_ABILITIES (the orb family's registry)
//   the rest of src/sim + rts.ts, mapViewer.ts, items.ts, abilities.ts
//                                — code/id dispatch, ability-lookup calls and lookups
//
// Usage: node tools/audit-abilities.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const units = path.join(root, "Warcraft III", "ExtractedData", "merged", "Units");
const out = path.join(root, "docs", "abilities-audit.md");

// --- CSV (the extractor's own dump of the SLK) -------------------------------
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift();
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

// --- the [ABCD] key=value sections of the *Func/*Strings .txt files ----------
function parseIni(text) {
  const out = {};
  let sec = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("//")) continue;
    const m = /^\[(.+?)\]$/.exec(line);
    if (m) { sec = m[1]; out[sec] ??= {}; continue; }
    const eq = line.indexOf("=");
    if (eq < 0 || !sec) continue;
    out[sec][line.slice(0, eq).trim().toLowerCase()] = line.slice(eq + 1).trim().replace(/^"|"$/g, "");
  }
  return out;
}

const FUNC = ["Human", "Orc", "Undead", "NightElf", "Neutral", "Common", "Item", "Campaign"];
const func = {}, strs = {};
for (const race of FUNC) {
  for (const [suffix, bag] of [["Func", func], ["Strings", strs]]) {
    const p = path.join(units, `${race}Ability${suffix}.txt`);
    if (!fs.existsSync(p)) continue;
    const parsed = parseIni(fs.readFileSync(p, "latin1"));
    for (const [k, v] of Object.entries(parsed)) bag[k] = { ...(bag[k] ?? {}), ...v };
  }
}

const abilities = parseCsv(fs.readFileSync(path.join(units, "AbilityData.csv"), "latin1"));

// Who carries each row in the stock game: a unit's `abilList`/`heroAbilList`
// (UnitAbilities.slk) or an item's `abilList` (ItemData.slk). A todo nothing carries is only
// ever met in a custom map that adds it, which is why the todo table ranks those last.
const CARRIERS = new Map();
function carriedBy(list, who) {
  for (const id of (list || "").split(",")) {
    const k = id.trim();
    if (k.length !== 4) continue;
    if (!CARRIERS.has(k)) CARRIERS.set(k, new Set());
    CARRIERS.get(k).add(who);
  }
}
for (const u of parseCsv(fs.readFileSync(path.join(units, "UnitAbilities.csv"), "latin1"))) {
  carriedBy(u.abilList, u.unitAbilID);
  carriedBy(u.heroAbilList, u.unitAbilID);
}
for (const it of parseCsv(fs.readFileSync(path.join(units, "ItemData.csv"), "latin1"))) carriedBy(it.abilList, it.itemID);

// --- every file the install actually ships -----------------------------------
// So an icon or effect-art path can be CHECKED, not assumed: a `Targetart` naming a
// model the install doesn't have is a silently missing effect at runtime.
const listfile = path.join(root, "Warcraft III", "ExtractedData", "_index", "all-files.tsv");
const FILES = new Set();
if (fs.existsSync(listfile)) {
  for (const line of fs.readFileSync(listfile, "latin1").split(/\r?\n/).slice(1)) {
    const p = line.split("\t")[0];
    if (p) FILES.add(p.toLowerCase().replace(/\//g, "\\"));
  }
}

/** Does the archive ship this art path? Mirrors src/data/abilities.ts mdlPath():
 *  the data names ".mdl", the MPQ ships the compiled ".mdx". Icons are ".blp". */
function hasArt(v) {
  if (!v || v === "-") return true; // nothing named — nothing to break
  const pick = v.split(",")[0].trim().replace(/\//g, "\\").toLowerCase();
  if (!pick) return true;
  const base = pick.replace(/\.(mdl|mdx|blp|tga)$/, "");
  return FILES.has(`${base}.mdx`) || FILES.has(`${base}.blp`) || FILES.has(pick);
}

// --- what the sim implements -------------------------------------------------
const abilitiesTs = fs.readFileSync(path.join(root, "src", "data", "abilities.ts"), "utf8");
const spellsTs = fs.readFileSync(path.join(root, "src", "sim", "spells.ts"), "utf8");
const orbsTs = fs.readFileSync(path.join(root, "src", "sim", "orbs.ts"), "utf8");

const knownBlock = abilitiesTs.slice(abilitiesTs.indexOf("KNOWN_ABILITIES"), abilitiesTs.indexOf("interface Row"));
const KNOWN = new Map();
for (const m of knownBlock.matchAll(/^\s*([A-Za-z0-9]{4}):\s*\{\s*target:\s*"(\w+)"(,\s*autocast:\s*true)?/gm)) {
  KNOWN.set(m[1], { target: m[2], autocast: !!m[3] });
}

// Every alias/base code the audit knows. A 4-char literal in the source only counts as
// an implementation when it names one of these rows — that is the guard which keeps the
// scan from turning an unrelated `case "Name":` or `id === "peon"` into a false `done`.
const ROW_IDS = new Set();
for (const a of abilities) {
  for (const id of [a.alias, a.code]) if (id && id.length === 4) ROW_IDS.add(id);
}

const HANDLED = new Set();
function handled(id) {
  if (ROW_IDS.has(id)) HANDLED.add(id);
}

// SPELL_HANDLERS and AURA_BUFFS entries are `Code: …` at one indent level, and the value is
// EITHER an inline arrow (`AHhb: (api, …) => …`) OR a named function shared between rows
// (`AHtb: stormBolt,` / `ACtb: stormBolt,`). Matching only the `(` missed the second shape,
// which left Storm Bolt, Thunder Clap and Slow reading as "nothing casts it yet". Each table
// is cut at its own closing `};` so a later table at the same indent cannot leak in.
function tableKeys(src, decl) {
  const start = src.indexOf(decl);
  if (start < 0) return [];
  const end = src.indexOf("\n};", start);
  return [...src.slice(start, end < 0 ? undefined : end).matchAll(/^  ([A-Za-z0-9]{4}):\s*[\w(]/gm)].map((m) => m[1]);
}
for (const id of tableKeys(spellsTs, "const SPELL_HANDLERS")) handled(id);
for (const id of tableKeys(spellsTs, "const AURA_BUFFS")) handled(id);
// ORB_ABILITIES is the orb family's registry (src/sim/orbs.ts). Every entry is an
// implemented attack modifier: `runOrbPart` in world.ts handles the on-hit effect, and
// `itemBonuses` grants the carried damage/air-attack half. That is where `AIlb` (Orb of
// Lightning, old) and `AIpb` (Orb of Venom) live — they have no `case` of their own
// because their effect IS the flat bonus the generic orb path gives them.
const orbBlock = orbsTs.slice(orbsTs.indexOf("export const ORB_ABILITIES"), orbsTs.indexOf("/** Priority tiers"));
for (const m of orbBlock.matchAll(/^  ([A-Za-z0-9]{4}):\s*"(?:arrow|passive|item)"/gm)) handled(m[1]);

// Not every ability casts through SPELL_HANDLERS. Some are resolved in the attack/order
// path as `ab.code === "AHfa"`, some in a `switch (def.code) { case "AIat": }`, some via
// the alias (`a.id === "Aawa"`, blight's `id !== "Abgs"`), and many by handing the code
// to a lookup helper (`itemAbility(u, "AIcf")`, `passiveLevelData(u, "AUts")`,
// `findAbility(u, "Atdg")`, `abilityByCode("ANse")`). The ability registry and a unit's
// own ability list are also read by id (`abilities.get("Aegm")`, `.abilities.includes
// ("Avul")`). Scan the whole sim plus the game/UI files that dispatch too, and keep only
// literals that name a real row (ROW_IDS).
const implFiles = fs.readdirSync(path.join(root, "src", "sim"))
  .filter((name) => name.endsWith(".ts"))
  .map((name) => path.join(root, "src", "sim", name));
for (const file of ["game/rts.ts", "render/mapViewer.ts", "data/items.ts", "data/abilities.ts"]) {
  const p = path.join(root, "src", file);
  if (fs.existsSync(p)) implFiles.push(p);
}
for (const p of implFiles) {
  const src = fs.readFileSync(p, "utf8");
  // A dispatch on an ability code or row id.
  for (const m of src.matchAll(/\b(?:abilityId|abilId|alias|code|id)\s*[!=]==\s*"([A-Za-z0-9]{4})"/g)) handled(m[1]);
  // `case "AIat":` inside a switch on an ability code.
  for (const m of src.matchAll(/\bcase\s+"([A-Za-z0-9]{4})":/g)) handled(m[1]);
  // The code passed to an ability-lookup helper, in any argument position. `holdDef` is
  // mapViewer's burrow/transport card (`holdDef("Astd")`, the Orc Burrow's Stand Down).
  for (const m of src.matchAll(
    /\b(?:itemAbility|itemAbilityLevel|unitPassiveLevel|passiveLevelData|itemAbilityDefOf|findAbility|gatedPassive|channelling|abilityByCode|abilityDefByCode|abilityOf|holdDef)\s*\(([^()]*)\)/g,
  )) {
    for (const lit of m[1].matchAll(/"([A-Za-z0-9]{4})"/g)) handled(lit[1]);
  }
  // A lookup by id in the ability registry or on a unit's own ability list — every literal
  // in the argument, so a choice between two rows counts both (the altar's
  // `abilities.get(mode === "tavern" ? "Aawa" : "Arev")`).
  for (const m of src.matchAll(/\babilities\??\.get\(([^()]*)\)/g)) {
    for (const lit of m[1].matchAll(/"([A-Za-z0-9]{4})"/g)) handled(lit[1]);
  }
  for (const m of src.matchAll(/\.abilities\??\.includes\(\s*"([A-Za-z0-9]{4})"\s*\)/g)) handled(m[1]);
}

// Some abilities are not "spells" at all — the ENGINE is their implementation. A worker's
// Build, Harvest and Repair, a hero's Inventory, a transport's Cargo Hold, the Orc Burrow's
// garrison: each is a row in AbilityData because the command card needs a button, but the
// behaviour lives in the order/worker/transport systems, never in a `code` dispatch. They
// would otherwise read as `todo` forever, so they are named here with where they live.
// Verified 2026-07 by reading the cited code.
const ENGINE = {
  Aatk: "world.ts — the attack order itself (SimOrder \"attack\")",
  AInv: "world.ts SimUnit.inventory + rts.ts item slots",
  AHbu: "rts.ts build menu + world.ts placement", AObu: "rts.ts build menu + world.ts placement",
  AEbu: "rts.ts build menu + world.ts placement", AUbu: "rts.ts build menu + world.ts placement",
  ANbu: "rts.ts build menu + world.ts placement", AGbu: "rts.ts build menu + world.ts placement",
  Ahrl: "world.ts SimOrder \"harvest\"/\"return\" (gold)",
  Ahar: "world.ts SimOrder \"harvest\"/\"return\" (lumber)",
  Awha: "world.ts SimOrder \"harvest\" (Wisp/Ghoul gather)",
  Arep: "world.ts SimOrder \"repair\"",
  Artn: "world.ts harvest return-to-drop-off",
  Abtl: "world.ts battleStations()",
  Abun: "world.ts inBurrow/garrisonHost (Orc Burrow)",
  Aloa: "world.ts SimOrder \"garrison\" (transport load)",
  Adro: "world.ts transport unload",
  Acar: "world.ts transport cargo", Amtc: "world.ts transport cargo",
  // A transport's passengers die with it: `kill()` kills the hold's roster when
  // `isTransport(u)` (a burrow unloads instead). Keyed on the hold, not on the row.
  Achd: "world.ts kill() — a transport's cargo dies with it",
  // The Way Gate: `tickWaygates()` teleports whatever ENTERS the gate's 400×400 box, keyed
  // on the gate unit — `Awrp` is the row that box's size is read off by hand.
  Awrp: "world.ts tickWaygates()",
  // The move order itself: a type with no move speed has no `Amov` and nothing to order.
  Amov: "world.ts SimOrder \"move\"",
  // The hero row: experience, levels and attributes, never dispatched on the code.
  AHer: "world.ts SimUnit.hero + gainXp",
  // The Acolyte's gold-only gather (`races.ts` harvestAbility) in a Haunted Gold Mine's ring.
  Aaha: "races.ts uaco harvestAbility + world.ts harvest (Haunted Gold Mine)",
  // The Marketplace's scripted shelves (`nmrk` abilList), asked through a ternary the
  // dispatch scan above cannot see.
  Asid: "world.ts sellsKind(\"item\")", Asud: "world.ts sellsKind(\"unit\")",
  // The base's "under attack" warning: no stock unit carries the row, the engine raises it
  // (mapViewer.ts UnderAttack/TownAttack lines, UnitIgnoreAlarm in jass/natives/unitExtras.ts).
  Aalr: "mapViewer.ts under-attack warnings",
};
for (const id of Object.keys(ENGINE)) handled(id);

// A row held under a named constant rather than at its use site
// (`SPHERE_ABILITY = "Asph"`, `CREEP_SLEEP_ABILITY = "ACsp"`, `TREE_UPGRADE_ABILITY = "Atol"`):
// the constant is the dispatch.
for (const p of implFiles) {
  for (const m of fs.readFileSync(p, "utf8").matchAll(/\b[A-Z][A-Z_]*_ABILITY\s*=\s*"([A-Za-z0-9]{4})"/g)) handled(m[1]);
}

// Rows folded onto another code at the SLK boundary (`LATER_CODE_TWINS` in
// src/data/abilities.ts — Akama's `Ahid` is `Ashm`): they ride that code's handler.
const TWINS = new Map();
{
  const start = abilitiesTs.indexOf("const LATER_CODE_TWINS");
  const block = start < 0 ? "" : abilitiesTs.slice(start, abilitiesTs.indexOf("\n};", start));
  for (const m of block.matchAll(/^\s*([A-Za-z0-9]{4}):\s*"([A-Za-z0-9]{4})"/gm)) TWINS.set(m[1], m[2]);
}

// Rows a LATER PATCH took off the only stock unit that carried them. The game is always on the
// latest release (docs/patches.md), so nothing in a melee game asks for them any more; they
// stay listed apart rather than as work, with the patch that retired them.
const RETIRED = {
  Atwa: "1.32.6 took Tornado Wander off the Tornado (src/patches/data/1.32.6.json)",
};

function status(a) {
  const code = a.code || a.alias;
  const self = HANDLED.has(a.alias) || KNOWN.has(a.alias);
  const viaCode = HANDLED.has(code) || KNOWN.has(code);
  if (HANDLED.has(a.alias)) return "done";
  // Listed for the card under its own id while the handler is keyed on the base code (the
  // Healing Salve `AIrl` is aimed at a unit, and `AIrg` does the work): that is an alias.
  if (KNOWN.has(a.alias) && KNOWN.get(a.alias).target !== "passive" && code !== a.alias && HANDLED.has(code)) return "alias";
  if (KNOWN.has(a.alias)) return KNOWN.get(a.alias).target === "passive" ? "passive" : "partial";
  if (code !== a.alias && viaCode) return "alias";
  const twin = TWINS.get(a.alias) ?? TWINS.get(code);
  if (twin && (HANDLED.has(twin) || KNOWN.has(twin))) return "alias";
  if (RETIRED[a.alias] || RETIRED[code]) return "retired";
  return self ? "partial" : "todo";
}

const MARK = { done: "x", passive: "x", alias: "~", partial: "/", retired: "-", todo: " " };

/** The AbilityFunc art fields, in the order src/data/abilities.ts reads them. */
const ART_KEYS = ["missileart", "targetart", "casterart", "specialart", "effectart", "areaeffectart"];

const rows = abilities
  .filter((a) => a.alias && a.alias.length === 4)
  .map((a) => {
    const f = func[a.alias] ?? {};
    const s = strs[a.alias] ?? {};
    return {
      alias: a.alias,
      code: a.code || a.alias,
      name: s.name || "",
      race: a.race || "",
      hero: a.hero === "1",
      item: a.item === "1",
      targs: (a.targs1 || "").replace(/_/g, "").trim(),
      icon: f.art || "",
      order: f.order || f.orderon || "",
      art: ART_KEYS.filter((k) => f[k] && f[k] !== "-").length,
      // Art fields (and the icon) whose path this install does not ship — a real bug
      // wherever we already play the effect, and a trap for whoever implements it next.
      missingArt: ["art", ...ART_KEYS].filter((k) => f[k] && f[k] !== "-" && !hasArt(f[k])),
      rawArt: f,
      comment: a.comments || "",
      status: status(a),
    };
  })
  .sort((a, b) => (a.name || a.alias).localeCompare(b.name || b.alias) || a.alias.localeCompare(b.alias));

const tally = {};
for (const r of rows) tally[r.status] = (tally[r.status] ?? 0) + 1;

const esc = (v) => String(v).replace(/\|/g, "\\|");
const lines = [];
lines.push("# Ability implementation audit");
lines.push("");
lines.push("Generated by `node tools/audit-abilities.mjs` — do not hand-edit the table; edit the");
lines.push("sources (`src/data/abilities.ts` KNOWN_ABILITIES, `src/sim/spells.ts` SPELL_HANDLERS/");
lines.push("AURA_BUFFS, `src/sim/orbs.ts` ORB_ABILITIES, and the dispatch/lookup sites in the rest");
lines.push("of `src/sim` plus rts/mapViewer) and re-run. Ground truth is the user's own install via");
lines.push("`ExtractedData`. The pre-commit hook (`.husky/pre-commit`) re-runs it whenever a commit");
lines.push("touches one of those sources and the unpacked data is present.");
lines.push("");
lines.push("Status:");
lines.push("");
lines.push("- `x` **done** — a handler, an orb-registry entry, or a passive resolved elsewhere dispatches this id.");
lines.push("- `~` **alias** — no handler of its own, but its base `code` is implemented, so it inherits the behaviour.");
lines.push("- `/` **partial** — listed in `KNOWN_ABILITIES` (the UI can aim it) but nothing casts it yet.");
lines.push("- `-` **retired** — a later patch took it off the only stock unit that carried it.");
lines.push("- ` ` **todo** — not implemented.");
lines.push("");
lines.push(
  `Totals: ${rows.length} rows — ` +
    Object.entries(tally).sort().map(([k, v]) => `**${k}** ${v}`).join(", ") + ".",
);
lines.push("");
// --- art that the install does not ship --------------------------------------
const broken = rows.filter((r) => r.missingArt.length);
lines.push("## Art paths this install does not ship");
lines.push("");
lines.push("Every `Art`/`Missileart`/`TargetArt`/`Casterart`/`SpecialArt`/`Effectart`/`Areaeffectart`");
lines.push("named in the AbilityFunc files, checked against the archives' own listfile. A hit here is a");
lines.push("silently missing icon or effect at runtime — for an implemented ability that is a bug, and for");
lines.push("a `todo` one it is a trap to know about before wiring the effect up.");
lines.push("");
if (!broken.length) {
  lines.push("_None — every art path named by every ability resolves._");
} else {
  lines.push("| ID | Name | Status | Field | Path |");
  lines.push("|---|---|---|---|---|");
  for (const r of broken) {
    for (const k of r.missingArt) {
      lines.push(`| \`${r.alias}\` | ${esc(r.name)} | ${r.status} | ${k} | \`${esc(r.rawArt[k])}\` |`);
    }
  }
}
lines.push("");
lines.push("## Where this stands, and how to carry it on");
lines.push("");
lines.push(`The **scan** is complete: all ${rows.length} rows are classified below and every art path they`);
lines.push("name is checked against the archives. What remains is implementation.");
lines.push("");
lines.push("How to add one, end to end:");
lines.push("");
lines.push("1. Read the row's numbers in `Units\\AbilityData.slk`, and read what its `Data` columns");
lines.push("   MEAN — `Units\\AbilityMetaData.slk` `useSpecific` names them through");
lines.push("   `UI\\WorldEditStrings.txt`. Never infer a column from behaviour: Finger of Death's");
lines.push("   damage is dataC, and reading dataA the way other nukes do would deal 0.25.");
lines.push("2. Add a `KNOWN_ABILITIES` entry in `src/data/abilities.ts` (autocast iff its AbilityFunc");
lines.push("   row has `Orderon`/`Orderoff`). **The target type is not in the tables**: `Rng1` and");
lines.push("   `Area1` cannot tell a point-target spell from a unit-target one — Forked Lightning");
lines.push("   has both and is cast on a unit, and reading them as \"point\" is exactly how it ended");
lines.push("   up aimable at bare ground. The ability's own **Ubertip** is what says so, in words:");
lines.push("   `[ANfl]` reads \"a cone of lightning on a target enemy unit\". Read it before you");
lines.push("   choose. What IS data is who may be struck — `targs1`, read in one place");
lines.push("   (`src/sim/targeting.ts`), never re-transcribed as an `if (t.flying)` in a handler.");
lines.push("3. Add the handler to `SPELL_HANDLERS` (or `AURA_BUFFS`, or the passive path in");
lines.push("   `world.ts`) — dispatch is on the base `code`, never the alias.");
lines.push("4. Add assertions to `tools/sim-*-test.cjs` and run `pnpm sim:test`; re-run");
lines.push("   `pnpm data:audit` to refresh this file.");
lines.push("");
lines.push("Two standing rules that have already earned their keep:");
lines.push("");
lines.push("- **`abilList` membership is not availability.** Check the ability's `Requires` — that is");
lines.push("  what makes Ultravision an upgrade rather than a night elf racial.");
lines.push("- **Do not invent a number.** Where the MPQ and a reference disagree, implement what the");
lines.push("  data says and record the conflict. Open ones: Cannibalize's dataB \"Max Hit Points\"");
lines.push("  (800, which cannot bind at the stock rate), which wants a measurement against the real");
lines.push("  client to settle — see the wc3-ground-truth memory. (Kaboom!'s dataE \"Building Damage");
lines.push("  Factor\" was once on this list as \"100\"; it is 3, the 100 is dataD — issue #355.) One");
lines.push("  more has joined it:");
lines.push("  Shadow Meld's dataB \"Day/Night Duration\" (2.5) and dataC \"Action Duration\" (0.5),");
lines.push("  which have NAMES but no source saying what either measures. (Root's dataD \"Uprooted");
lines.push("  Defense Type\" (2) was on this list too; it is `defenseTypeInt` LARGE and is spent —");
lines.push("  issue #356.)");
lines.push("");
lines.push("The morph family is one mechanism, not seven. Every two-form ability names both units");
lines.push("outright — DataA \"Normal Form Unit\" and an \"Alternate Form Unit\" column — so morphing");
lines.push("IS the ability and the target unit's own row supplies the behaviour (a burrowed Crypt");
lines.push("Fiend cannot move because ucrm has spd \"-\", not because anything says so in code).");
lines.push("`morphToggle` is generic and carries all of them — Burrow, Call to Arms, Bear Form,");
lines.push("Crow Form, Stone Form, Destroyer Form, Submerge and the hero forms — each switched on");
lines.push("beside its own unit, because each has a wrinkle of its own (a morph time, a travel");
lines.push("form, a price, a landing, a cooldown that only gates the way IN — `leavesForm`).");
lines.push("Watch the column: the alternate form is UnitID1 for Abur but DataB for Amil, because");
lines.push("AbilityMetaData names the columns per ability (see altFormOf).");
lines.push("");
lines.push("Known gaps that are NOT ability rows, found while auditing:");
lines.push("");
lines.push("- Renderer: a unit with two forms in ONE model needs `alternate` animProps chosen at");
lines.push("  runtime (SimUnit.altModel) — done for rooted Ancients and burrowed units. The");
lines.push("  Ancient Protector is unverified: its alternate stand is named \"Stand Walk Alternate\",");
lines.push("  which reads like the mobile form, so its two sets may be the other way round.");
lines.push("- Which of a Morph/Morph Alternate pair is the outbound clip is assumed, not measured.");
lines.push("");

// --- what to implement next --------------------------------------------------
// Implementing a base `code` clears every alias riding it, so the todo list is worth
// working in fanout order.
const fanout = new Map();
for (const r of rows) {
  if (r.status !== "todo") continue;
  const g = fanout.get(r.code) ?? { code: r.code, name: "", ids: [], targs: r.targs, order: r.order, carriers: new Set() };
  g.ids.push(r.alias);
  for (const who of CARRIERS.get(r.alias) ?? []) g.carriers.add(who);
  if (!g.name && r.code === r.alias) g.name = r.name;
  if (!g.name) g.name = r.name;
  fanout.set(r.code, g);
}
const ranked = [...fanout.values()].sort(
  (a, b) => (b.carriers.size > 0) - (a.carriers.size > 0) || b.ids.length - a.ids.length || a.name.localeCompare(b.name),
);
const met = ranked.filter((g) => g.carriers.size);
lines.push("## Unimplemented base codes, by alias fanout");
lines.push("");
lines.push(`${ranked.length} distinct base \`code\`s cover the ${tally.todo ?? 0} todo rows. Implementing one`);
lines.push("clears every alias that derives from it, so this is the order the work pays off in. The");
lines.push(`${met.length} that a stock unit or item CARRIES (UnitAbilities.slk \`abilList\`/\`heroAbilList\`,`);
lines.push("ItemData.slk `abilList`) come first: those are met in a melee game or a campaign. The rest are");
lines.push("carried by nothing and only appear when a custom map adds them.");
lines.push("");
lines.push("| Base | Name | Rows | Carried by | targs1 | Order | IDs |");
lines.push("|---|---|---|---|---|---|---|");
for (const g of ranked) {
  lines.push(
    `| \`${g.code}\` | ${esc(g.name)} | ${g.ids.length} | ${[...g.carriers].sort().map((c) => `\`${c}\``).join(" ") || "—"} | ${
      esc(g.targs)
    } | ${esc(g.order)} | ${g.ids.map((i) => `\`${i}\``).join(" ")} |`,
  );
}
lines.push("");
const retired = rows.filter((r) => r.status === "retired");
if (retired.length) {
  lines.push("## Retired by a later patch");
  lines.push("");
  lines.push("| ID | Name | Why |");
  lines.push("|---|---|---|");
  for (const r of retired) lines.push(`| \`${r.alias}\` | ${esc(r.name)} | ${esc(RETIRED[r.alias] ?? RETIRED[r.code])} |`);
  lines.push("");
}
lines.push("## Every ability");
lines.push("");
lines.push("| | ID | Code | Name | Race | H | I | targs1 | Art | Order | Comment |");
lines.push("|---|---|---|---|---|---|---|---|---|---|---|");
for (const r of rows) {
  lines.push(
    `| ${MARK[r.status]} | \`${r.alias}\` | \`${r.code}\` | ${esc(r.name)} | ${r.race} | ${r.hero ? "H" : ""} | ${
      r.item ? "I" : ""
    } | ${esc(r.targs)} | ${r.art || ""} | ${esc(r.order)} | ${esc(r.comment)} |`,
  );
}
lines.push("");

fs.writeFileSync(out, lines.join("\n"), "utf8");
console.log(`wrote ${out} — ${rows.length} abilities:`, tally);
