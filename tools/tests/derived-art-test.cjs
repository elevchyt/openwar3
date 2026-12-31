// DERIVED ICONS — the art a later patch names and a 1.30.4 install lacks, computed at mount from
// the art it has (src/vfs/derivedArt.ts, docs/icons.md), checked against the REAL install.
//
//   • A PASBTN derived from its BTN matches the game's own PASBTN — tested on the pairs 1.30.4
//     ships both halves of (Evasion, Critical Strike), within a few levels of 255.
//   • A missing DISPASBTN is its DISBTN, byte for byte.
//   • A file the install HAS is never replaced.
//   • `prepare()` over the patched tables derives the 1.32 upgrade badges' icons, and every one
//     of them decodes.
//   • `isButtonIcon`: a live button icon nothing can supply is drawn as a fuchsia square; a texture
//     and a greyed twin do not.
//
// Run: pnpm sim:test   (skips without the install in `Warcraft III/`)
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
const BUILD = join(REPO, ".sim-build");
require("../commonjs-build.cjs").commonjsBuild(BUILD);
globalThis.ImageData ??= class { constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); } };
const { DerivedArtDataSource, passiveFromCommand } = require(join(BUILD, "src", "vfs", "derivedArt.js"));
const { PatchDataSource } = require(join(BUILD, "src", "vfs", "patch.js"));
const { EditionDataSource } = require(join(BUILD, "src", "vfs", "edition.js"));
const { isButtonIcon, iconFileCandidates, MISSING_ICON_URL } = require(join(BUILD, "src", "data", "commandStrings.js"));
const { BlpImage } = require(join(REPO, "node_modules", "mdx-m3-viewer", "dist", "cjs", "parsers", "blp", "image.js"));
const { openInstall } = require("../install.cjs");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `\n        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`}`);
}
const decode = (bytes) => {
  const img = new BlpImage();
  img.load(bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice());
  return img.getMipmap(0);
};
/** Mean absolute difference per channel, over RGB. */
const mae = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.data.length; i += 4) for (let c = 0; c < 3; c++) sum += Math.abs(a.data[i + c] - b.data[i + c]);
  return sum / (a.data.length / 4 * 3);
};

console.log("\nthe last resort is a fuchsia square, and only for a live button icon");
check("an extension-less icon is a .blp, then the .dds or the .tga a map imports", iconFileCandidates("BTNpot"), ["BTNpot", "BTNpot.blp", "BTNpot.dds", "BTNpot.tga"]);
check("…and so is one the loader has already put a .blp on", iconFileCandidates("BTNpot.blp"), ["BTNpot.blp", "BTNpot.dds", "BTNpot.tga"]);
check("a missing command icon", isButtonIcon("ReplaceableTextures\\CommandButtons\\BTNNoSuchThing.blp"), true);
check("a missing passive icon", isButtonIcon("ReplaceableTextures\\PassiveButtons\\PASBTNNoSuchThing.blp"), true);
check("a map's imported icon by name", isButtonIcon("war3mapImported\\BTNCustom.blp"), true);
check("not a greyed twin (its fallback is the live art)", isButtonIcon("ReplaceableTextures\\CommandButtonsDisabled\\DISBTNNoSuchThing.blp"), false);
check("not a model's texture", isButtonIcon("Units\\Human\\Footman\\Footman.blp"), false);
{
  // Decode the PNG and look at the pixels: every one is (255, 0, 255).
  const png = Buffer.from(MISSING_ICON_URL.split(",")[1], "base64");
  const idat = png.subarray(png.indexOf("IDAT") + 4, png.indexOf("IEND") - 8);
  const raw = require("node:zlib").inflateSync(idat);
  let ok = raw.length === 4 * (1 + 4 * 3);
  for (let y = 0; y < 4 && ok; y++) for (let x = 0; x < 4; x++) {
    const i = y * 13 + 1 + x * 3;
    if (raw[i] !== 255 || raw[i + 1] !== 0 || raw[i + 2] !== 255) ok = false;
  }
  check("the placeholder is a solid (255, 0, 255) square", ok, true);
}

// Our own patch art is a FILE, not a balance row: a custom map reads its frozen tables, but a
// map saved by a 1.31+ editor names the later icons in its own object data (Test of Balance's
// Sundering Blade), so the art is served in every data set.
{
  const { setMapDataSet } = require(join(BUILD, "src", "data", "edition.js"));
  const empty = { label: "empty", exists: () => false, read: async () => { throw new Error("none"); }, rawBytes: () => null, list: () => [] };
  const patched = new PatchDataSource(empty);
  const icon = "ReplaceableTextures\\CommandButtons\\BTNSunderingBlades.blp";
  console.log("\npatch art on a custom map");
  setMapDataSet("custom");
  check("a custom map still finds a patch's icon", patched.exists(icon), true);
  check("…and reads its bytes (a BLP1)", Buffer.from(patched.rawBytes(icon) ?? []).subarray(0, 4).toString("latin1"), "BLP1");
  setMapDataSet("melee");
  check("…as a melee map always did", patched.exists(icon), true);
}

if (!fs.existsSync(join(REPO, "Warcraft III", ".build.info"))) {
  console.log("skip  the rest: no install in Warcraft III/");
  process.exit(failed ? 1 : 0);
}

(async () => {
  const install = await openInstall(join(REPO, "Warcraft III"));
  const base = install.vfs ?? install;
  const vfs = new DerivedArtDataSource(new EditionDataSource(new PatchDataSource(base)));
  const CB = "ReplaceableTextures\\CommandButtons\\";
  const PB = "ReplaceableTextures\\PassiveButtons\\";
  const DB = "ReplaceableTextures\\CommandButtonsDisabled\\";

  console.log("\nthe passive rule, against the pairs 1.30.4 ships both halves of");
  for (const n of ["Evasion", "CriticalStrike"]) {
    const derived = decode(passiveFromCommand(base.rawBytes(`${CB}BTN${n}.blp`)));
    const real = decode(base.rawBytes(`${PB}PASBTN${n}.blp`));
    const bordered = decode(base.rawBytes(`${CB}BTN${n}.blp`));
    const e = mae(derived, real);
    check(`PASBTN${n} derived from BTN${n} is within 4/255 of the real one (${e.toFixed(2)}; the bordered BTN is ${mae(bordered, real).toFixed(1)})`, e < 4, true);
  }
  check("a file the install has is served as it is", Buffer.compare(Buffer.from(vfs.rawBytes(`${PB}PASBTNEvasion.blp`)), Buffer.from(base.rawBytes(`${PB}PASBTNEvasion.blp`))), 0);

  console.log("\nprepare(): the icons the patched tables name and the install lacks");
  const made = vfs.prepare();
  check(`derives the upgrade badges' art at mount (${made} icons)`, made >= 30, true);
  for (const n of ["Berserk", "DwarvenLongRifle", "HumanLumberUpgrade2", "WellSpring", "GhoulFrenzy"]) {
    check(`PASBTN${n} exists and decodes to 64×64`, (() => { const b = vfs.rawBytes(`${PB}PASBTN${n}.blp`); if (!b || !vfs.exists(`${PB}PASBTN${n}.blp`)) return null; const d = decode(b); return [d.width, d.height]; })(), [64, 64]);
  }
  check("DISPASBTNBerserk is DISBTNBerserk, byte for byte", Buffer.compare(Buffer.from(vfs.rawBytes(`${DB}DISPASBTNBerserk.blp`)), Buffer.from(base.rawBytes(`${DB}DISBTNBerserk.blp`))), 0);
  for (const [later, stock] of [["Rexxar", "BeastMaster"], ["MalFurionWithoutStag", "Furion"], ["AmbushDay", "Ambush"]]) {
    check(`BTN${later} is BTN${stock}, byte for byte`, Buffer.compare(Buffer.from(vfs.rawBytes(`${CB}BTN${later}.blp`) ?? []), Buffer.from(base.rawBytes(`${CB}BTN${stock}.blp`))), 0);
    check(`…and DISBTN${later} is DISBTN${stock}`, vfs.exists(`${DB}DISBTN${later}.blp`) && Buffer.compare(Buffer.from(vfs.rawBytes(`${DB}DISBTN${later}.blp`)), Buffer.from(base.rawBytes(`${DB}DISBTN${stock}.blp`))), 0);
  }
  for (const [later, stock] of [["units\\orc\\catapult\\catapultold.mdx", "Units\\Orc\\Catapult\\Catapult.mdx"], ["units\\nightelf\\Ballista\\ballistaold_portrait.mdx", "Units\\NightElf\\Ballista\\Ballista_Portrait.mdx"], ["units\\human\\warwagon\\warwagonold.mdx", "Units\\Human\\WarWagon\\WarWagon.mdx"], [`${CB}btnsteamtankold.blp`, `${CB}BTNSteamTank.blp`]]) {
    check(`${later.split("\\").pop()} is the Reign of Chaos ${stock.split("\\").pop()}`, vfs.exists(later) && Buffer.compare(Buffer.from(vfs.rawBytes(later)), Buffer.from(base.rawBytes(stock))), 0);
  }
  // 1.30.4 HAS the Incinerate pair, so the alias is asked of an install without it (1.17a's case).
  {
    const lacks = (p) => /BTNIncinerateO(n|ff)\.blp$/i.test(p);
    const old = new DerivedArtDataSource({ label: "no pair", exists: (p) => !lacks(p) && base.exists(p), rawBytes: (p) => (lacks(p) ? null : base.rawBytes(p)), read: (p) => base.read(p), list: () => [] });
    for (const half of ["On", "Off"]) {
      check(`without the pair, BTNIncinerate${half} is BTNIncinerate`, Buffer.compare(Buffer.from(old.rawBytes(`${CB}BTNIncinerate${half}.blp`) ?? []), Buffer.from(base.rawBytes(`${CB}BTNIncinerate.blp`))), 0);
      check(`…and DISBTNIncinerate${half} is DISBTNIncinerate`, Buffer.compare(Buffer.from(old.rawBytes(`${DB}DISBTNIncinerate${half}.blp`) ?? []), Buffer.from(base.rawBytes(`${DB}DISBTNIncinerate.blp`))), 0);
    }
    check("an install that has the pair keeps its own", Buffer.compare(Buffer.from(vfs.rawBytes(`${CB}BTNIncinerateOn.blp`)), Buffer.from(base.rawBytes(`${CB}BTNIncinerateOn.blp`))), 0);
  }
  // A texture 1.30's store dropped, kept under another path byte for byte (movedTexture).
  for (const [old, now] of [["Clouds8x8", "Weather\\Clouds8x8"], ["Water07-0", "Water\\Water07"], ["TeamColor01", "TeamColor\\TeamColor01"], ["Cliff1", "Cliff\\Cliff1"]]) {
    check(`Textures\\${old}.blp is ReplaceableTextures\\${now}.blp`, Buffer.compare(Buffer.from(vfs.rawBytes(`Textures\\${old}.blp`) ?? []), Buffer.from(base.rawBytes(`ReplaceableTextures\\${now}.blp`))), 0);
  }
  // A model 1.31 added, made from the install's Bloodlust glow (sunderingBlades). The numbers are 3.0.1's file.
  {
    const Model = require(join(REPO, "node_modules", "mdx-m3-viewer", "dist", "cjs", "parsers", "mdlx", "model.js")).default;
    const m = new Model();
    m.load(vfs.rawBytes("Abilities\\Spells\\Human\\SunderingBlades\\SunderingBlades.mdx"));
    check("SunderingBlades.mdx has Bloodlust's clips", m.sequences.map((s) => s.name), ["Birth", "stand", "Death"]);
    check("…in yellow textures the install has", m.textures.map((t) => [t.path, base.exists(t.path)]), ["Shockwave1White", "Yellow_Glow_Dim2", "Yellow_Star_Dim"].map((t) => [`Textures\\${t}.blp`, true]));
    const [burst, sparks] = m.particleEmitters2;
    check("…its emitters retuned", [burst.lifeSpan, sparks.speed, sparks.lifeSpan, sparks.emissionRate].map((n) => +n.toFixed(3)), [0.4, 36, 0.9, 5]);
    check("…and recoloured", [burst, sparks].map((e) => e.segmentColors.map((c) => Array.from(c, (n) => +n.toFixed(2)).slice(0, 2))), [[[1, 0.7], [1, 0.25], [1, 0.8]], [[0.86, 0.33], [0.87, 0.66], [0.85, 0.76]]]);
  }
  check("a PASBTN with no BTN to come from is not invented", vfs.exists(`${PB}PASBTNNoSuchThing.blp`), false);

  if (failed) {
    console.error(`\nderived icons: ${failed} check(s) FAILED`);
    process.exit(1);
  }
  console.log("\nderived icons: all checks passed");
  process.exit(0);
})();
