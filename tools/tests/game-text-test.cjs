// THE GAME'S TEXT IS UTF-8 (src/vfs/gameText.ts) — a German player's umlauts.
//
// The tables were read one byte per character, which an English install cannot show (its text
// is ASCII) and a localized one showed on every screen: "Verbündete" as "VerbÃ¼ndete". The
// patch chain rewrites the same files, so it must read and write them the same way.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const { readFileSync, readdirSync } = require("node:fs");
const REPO = join(__dirname, "..", "..");
const BUILD = join(REPO, ".sim-build");
require("node:fs").writeFileSync(join(BUILD, "package.json"), '{"type":"commonjs"}');
const { decodeGameText, encodeGameText } = require(join(BUILD, "src", "vfs", "gameText.js"));
const { patchTable } = require(join(BUILD, "src", "patches", "tables.js"));
const { norm } = require(join(BUILD, "src", "ui", "mapSearch.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}
const utf8 = (s) => new TextEncoder().encode(s);
const ansi = (s) => Uint8Array.from(Buffer.from(s, "latin1"));

console.log("decoding");
check("UTF-8", decodeGameText(utf8("ÄÖÜ äöü ß")), "ÄÖÜ äöü ß");
check("a script of another family", decodeGameText(utf8("Плотник 농부 农民")), "Плотник 농부 农民");
check("the BOM is not text", decodeGameText(utf8("﻿[hfoo]\r\n")), "[hfoo]\r\n");
check("an ArrayBuffer", decodeGameText(utf8("ü").buffer), "ü");
check("ANSI", decodeGameText(ansi("Größe\r\nhören")), "Größe\r\nhören");
check("one ANSI line leaves the UTF-8 ones alone",
  decodeGameText(Uint8Array.from([...utf8("Name=Müller\r\n"), ...ansi("Tip=hören\r\n"), ...utf8("Name=Jäger")])),
  "Name=Müller\r\nTip=hören\r\nName=Jäger");
check("a view into a larger buffer", decodeGameText(Uint8Array.from([0xff, ...ansi("ö"), 0xff]).subarray(1, 2)), "ö");

console.log("the patch chain's rewrite");
const txt = patchTable("Units\\HumanUnitStrings.txt",
  utf8('[hblm]\r\nName=Blutmagier\r\nTip="Heilt 300 Trefferpunkte für Verbündete"\r\n'),
  { hblm: { Name: "Höhlenjäger — neu", Tip: { replace: [["300", "150"]] } } });
check("a TXT keeps the words it does not touch, and takes ours",
  decodeGameText(txt), '[hblm]\r\nName=Höhlenjäger — neu\r\nTip="Heilt 150 Trefferpunkte für Verbündete"\r\n');
new TextDecoder("utf-8", { fatal: true }).decode(txt); // throws if the two encodings were mixed
const slk = decodeGameText(patchTable("Units\\X.slk",
  utf8('ID;PWXL;N;E\r\nB;X2;Y2;D0\r\nC;X1;Y1;K"id"\r\nC;X2;K"name"\r\nC;X1;Y2;K"a"\r\nC;X2;K"Für 5 Ä’s"\r\nE\r\n'),
  { a: { name: { replace: [["5", "6"]] } } }));
check("an SLK cell", slk.includes('K"Für 6 Ä’s"'), true);

console.log("map search");
check("an umlaut is a letter, typed with or without its dots", [norm("Höhle"), norm("hohle")], ["hohle", "hohle"]);
check("so is Cyrillic", norm("Остров (2)"), "остров2");

// Every shipped file the readers open must be what they take it for. Free without the install.
console.log("the install");
const merged = join(REPO, "Warcraft III", "ExtractedData", "merged");
let files = [];
for (const dir of ["Units", "Custom_V1/Units", "Custom_V0/Units", "Melee_V0/Units", "UI/FrameDef", "UI/FrameDef/Glue", "UI/FrameDef/UI"]) {
  try {
    files.push(...readdirSync(join(merged, dir)).filter((n) => /\.(txt|slk|fdf)$/i.test(n)).map((n) => join(merged, dir, n)));
  } catch { /* not unpacked */ }
}
if (!files.length) console.log("  skip  no ExtractedData (pnpm data:extract)");
else check(`all ${files.length} tables and FrameDefs are valid UTF-8`, files.filter((f) => {
  try { new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(f)); return false; } catch { return true; }
}), []);
check("encode is decode's other half", decodeGameText(encodeGameText("für €")), "für €");

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
