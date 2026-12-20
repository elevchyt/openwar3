// Headless check of a CUSTOM CAMPAIGN chapter's object data over its campaign's
// (src/data/objectData.ts `ObjectLayer.over`), and of the viewer's node hierarchy for a model
// whose file numbers a node -1 (patches/mdx-m3-viewer@5.12.0.patch, mdx/genericobject.js +
// mdx/model.js). Both were found on "WarCraft: The Beginning" Act I Chapter One, where the hero
// Khadgar was missing:
//   * the campaign's war3campaign.w3u makes `H602` (on Jaina, `Hjai`) young Khadgar, and the
//     chapter's own war3map.w3u declares `H602` again with NO field changed. The chapter pass
//     rebuilt it from Jaina, so the hero wore her model, name, portrait and spells;
//   * the Khadgar model has two particle emitters whose object id AND parent id are -1, and
//     `setupHierarchy(-1)` recursed into the root for ever: the model was thrown away, and a
//     pre-placed unit with no model is never placed — no hero, no portrait in the hero bar.
// The TECH TREE is the same layering and had the same bug: the campaign makes `o610` (on the
// Spirit Lodge, `osld`) a Shrine that trains its own `u600` and researches `R600`, and a chapter
// re-listing it by name only handed the Shrine the Spirit Lodge's Witch Doctors and Shamans.
// Both halves are built here in the layouts the readers document; no install is needed.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { applyMapUnitData, applyMapTechData } = B("data", "objectData.js");
const { UnitRegistry } = B("data", "units.js");
const { TechRegistry } = B("data", "techtree.js");
const W3u = require("mdx-m3-viewer/dist/cjs/parsers/w3x/w3u/file").default;
const ModifiedObject = require("mdx-m3-viewer/dist/cjs/parsers/w3x/w3u/modifiedobject").default;
const Modification = require("mdx-m3-viewer/dist/cjs/parsers/w3x/w3u/modification").default;
const MdxModel = require("mdx-m3-viewer/dist/cjs/viewer/handlers/mdx/model").default;
const GenericObject = require("mdx-m3-viewer/dist/cjs/viewer/handlers/mdx/genericobject").default;

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

/** A w3u (v2) with one custom object, `newId` on `oldId`, carrying string fields `mods`. */
function w3u(oldId, newId, mods) {
  const f = new W3u();
  f.version = 2;
  const o = new ModifiedObject();
  o.oldId = oldId;
  o.newId = newId;
  for (const [id, value] of Object.entries(mods)) {
    const m = new Modification();
    m.id = id;
    m.variableType = 3;
    m.value = value;
    o.modifications.push(m);
  }
  f.customTable.objects.push(o);
  return f.save();
}

const baseUnit = (id, name, model) => ({
  id, name, model, isHero: true, level: 1, hitPoints: 500, mana: 0, armor: 0, strength: 0, agility: 0, intelligence: 0,
  primaryAttr: "", abilities: [], heroAbilities: ["AHbz", "AHab", "AHwe", "AHmt"], classification: [], properNames: [],
  animProps: [], attachAnimProps: [], attachLinkProps: [], upgradesUsed: [], tint: [255, 255, 255], modelScale: 1,
  weapons: [{ damage: 0, dice: 1, sides: 1, targets: [], splashTargets: [] }],
});
const registry = () => new UnitRegistry(new Map([["Hjai", baseUnit("Hjai", "Jaina", "units\\human\\Jaina\\Jaina.mdx")]]));
const campaign = w3u("Hjai", "H602", { umdl: "war3campImported\\Hero_KhadgarYoung.mdl", unam: "Khadgar", uhab: "A60A,A62H,A63G,A61Z" });
const chapter = w3u("Hjai", "H602", {}); // the chapter's own entry: declared, nothing changed

console.log("a chapter's custom object lies over the campaign's");
{
  const reg = registry();
  applyMapUnitData(reg, campaign);
  applyMapUnitData(reg, chapter, undefined, { over: true });
  const k = reg.get("H602");
  check("the chapter's empty H602 keeps the campaign's Khadgar", [k.name, k.model], ["Khadgar", "war3campImported\\Hero_KhadgarYoung.mdx"]);
  check("…and his spells", k.heroAbilities, ["A60A", "A62H", "A63G", "A61Z"]);
  check("…and still knows it was made from Jaina", k.baseId, "Hjai");

  const named = registry();
  applyMapUnitData(named, campaign);
  applyMapUnitData(named, w3u("Hjai", "H602", { unam: "Young Khadgar" }), undefined, { over: true });
  const n = named.get("H602");
  check("a field the chapter DOES set wins, the rest stay the campaign's", [n.name, n.model], ["Young Khadgar", "war3campImported\\Hero_KhadgarYoung.mdx"]);

  const plain = registry();
  applyMapUnitData(plain, chapter);
  check("outside a campaign the same entry is Jaina's row, as before", plain.get("H602").model, "units\\human\\Jaina\\Jaina.mdx");
}

console.log("\na chapter's custom object keeps the campaign's tech node");
{
  const node = (id, over = {}) => ({
    id, name: id, requiresTiers: [[]], requiresAmount: [], dependencyOr: [],
    trains: [], researches: [], builds: [], upgrade: [], makeitems: [], sellitems: [],
    sellunits: [], revive: false, ...over,
  });
  const tech = () => new TechRegistry(new Map([["osld", node("osld", { trains: ["odoc", "oshm"], researches: ["Rowd", "Rost"], requiresTiers: [["ostr"]] })]]));
  const shrine = w3u("osld", "o610", { unam: "Shrine", utra: "u600", ures: "R600" });
  const renamed = w3u("osld", "o610", { unam: "Shrine of Sargeras" });

  const t = tech();
  applyMapTechData(t, { w3u: shrine });
  applyMapTechData(t, { w3u: renamed }, undefined, { over: true });
  check("a chapter that only renames it keeps the campaign's Trains and Researches",
    [t.get("o610").trains, t.get("o610").researches], [["u600"], ["R600"]]);
  check("…and the Spirit Lodge's own Requires, which the campaign never touched", t.get("o610").requiresTiers, [["ostr"]]);

  const own = tech();
  applyMapTechData(own, { w3u: shrine });
  applyMapTechData(own, { w3u: w3u("osld", "o610", { utra: "u601" }) }, undefined, { over: true });
  check("a tech field the chapter DOES set wins", [own.get("o610").trains, own.get("o610").researches], [["u601"], ["R600"]]);

  const plain = tech();
  applyMapTechData(plain, { w3u: renamed });
  check("outside a campaign a re-listed id starts from its base, as before", plain.get("o610").trains, ["odoc", "oshm"]);
}

console.log("\na model node numbered -1 is placed once, at its own position");
{
  const node = (objectId, parentId) => ({ name: "", objectId, parentId, flags: 0, animations: [] });
  const model = { pivotPoints: [[0, 0, 0], [1, 2, 3], [4, 5, 6]], sequences: [], globalSequences: [] };
  const objects = [node(0, -1), node(-1, -1), node(-1, -1)].map((o, i) => new GenericObject(model, o, i));
  check("an object id of -1 becomes the node's position", objects.map((o) => o.objectId), [0, 1, 2]);
  check("…which picks its own pivot", [...objects[2].pivot], [4, 5, 6]);
  const fake = { genericObjects: [node(0, -1), node(-1, -1), node(2, 0), node(-1, -1)], hierarchy: [], setupHierarchy: MdxModel.prototype.setupHierarchy };
  let threw = null;
  try {
    fake.setupHierarchy(-1);
  } catch (err) {
    threw = String(err);
  }
  check("the hierarchy of a file that still says -1 is built without recursing for ever", threw, null);
  check("…every node exactly once, children after their parent", fake.hierarchy, [0, 2, 1, 3]);
}

if (failed) {
  console.log(`\n${failed} check(s) FAILED`);
  process.exit(1);
}
console.log("\nall campaign object-layer checks passed");
