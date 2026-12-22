// A map's own BUFFS (war3map.w3h — src/data/objectData.ts applyMapBuffData), against Blizzard's
// own Extreme Candy War 2004, which ships 27 of them.
//
// A buff is a row and nothing else: icon, name, tooltip, the models it hangs on its holder.
// Unread, a map's `B00x` wore its BASE buff's art and words, and an edit of a stock buff never
// reached the stock abilities that point at it. Pinned:
//   * a CUSTOM buff takes the map's name (a TRIGSTR_), icon and worn model, over its base;
//   * an EDIT of a stock buff re-dresses every stock ability whose first buff it is — and does
//     so through the map's overlay, so taking the map off puts the install's art back;
//   * a field the map EMPTIED (`ftat=`) is no model at all, not the base's;
//   * a custom ability pointing at a map buff wears that buff's art.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { loadAbilityRegistry } = B("data", "abilities.js");
const { applyMapBuffData, applyMapAbilityData, rebuffAbilities } = B("data", "objectData.js");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
const MAP = join(REPO, "Warcraft III", "Maps", "FrozenThrone", "Scenario", "(10)ExtremeCandyWar2004.w3x");
if (!fs.existsSync(EXTRACT) || !fs.existsSync(MAP)) {
  console.log("  skip  needs `pnpm data:extract` and the install's Extreme Candy War");
} else {
  const onDisk = (p) => {
    let dir = EXTRACT;
    for (const part of p.replace(/\//g, "\\").split("\\")) {
      if (!part) continue;
      let hit;
      try { hit = fs.readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase()); } catch { return null; }
      if (!hit) return null;
      dir = join(dir, hit);
    }
    return fs.statSync(dir).isFile() ? dir : null;
  };
  const install = {
    label: "ExtractedData",
    exists: (p) => onDisk(p) !== null,
    rawBytes: (p) => { const f = onDisk(p); return f ? new Uint8Array(fs.readFileSync(f)) : null; },
    read: async (p) => install.rawBytes(p),
    list: () => [],
  };
  const mpq = require("mdx-m3-viewer/dist/cjs/parsers/mpq");
  const archive = new (mpq.default ?? mpq).Archive();
  archive.load(new Uint8Array(fs.readFileSync(MAP)), true);
  const file = (n) => archive.get(n)?.bytes();
  const wts = file("war3map.wts");
  const reg = loadAbilityRegistry(install);
  const stockEnsnare = reg.get("Aens").buffArt;
  const fxPaths = (id) => reg.buff(id).fx.map((f) => f.path.split("\\").pop());

  console.log("the map's buffs");
  const n = applyMapBuffData(reg, file("war3map.w3h"), install.rawBytes("Units\\AbilityBuffMetaData.slk"), wts);
  check("all 27 rows of the file are installed", n, 27);
  const hell = reg.buff("B000");
  check("a custom buff (Unholy Frenzy-based B000) has the map's name, icon and model",
    [hell.name, hell.icon.split("\\").pop(), fxPaths("B000")], ["Hellfire", "BTNIncinerate.blp", ["BreathOfFireDamage.mdx"]]);
  check("…and keeps its base's attach point, which the map did not touch", hell.fx[0].attach, ["overhead"]);
  check("an emptied Targetart (Bcri, `ftat=`) is no model, not the base's", fxPaths("Bcri"), []);
  check("an edited stock buff (Bena) wears the map's model", fxPaths("Bena"), ["FreezingBreathTargetArt.mdx"]);
  check("…and so does the stock Ensnare that points at it", reg.get("Aens").buffArt.split("\\").pop(), "FreezingBreathTargetArt.mdx");

  console.log("\nthe map's abilities over them");
  applyMapAbilityData(reg, file("war3map.w3a"), install.rawBytes("Units\\AbilityMetaData.slk"), wts);
  rebuffAbilities(reg, reg.customBuffIds());
  check("an ability the map points at B000 wears Hellfire's model", reg.get("AIuf").buffArt.split("\\").pop(), "BreathOfFireDamage.mdx");

  console.log("\noff the map");
  reg.clearCustom();
  check("B000 is gone", reg.buff("B000"), undefined);
  check("…and the install's Ensnare art is back", reg.get("Aens").buffArt, stockEnsnare);
}

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall custom-buff checks passed");
