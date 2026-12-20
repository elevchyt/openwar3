// Headless check of CUSTOM CAMPAIGNS (src/data/customCampaigns.ts, issue #457): the
// `war3campaign.w3f` reader, the World Editor preset tables it indexes into, and which chapters a
// custom campaign's list shows (data/campaignProgress.ts — the w3f's own flag, then whatever the
// campaign's scripts set through SetCustomCampaignButtonVisible).
//
// The parts that need no install run on a w3f written here in the layout the reader documents.
// The real file is the 1.29.2 install's `Campaigns\DemoCampaign.w3n` (1.30.4 no longer ships a
// Campaigns folder): set OPENWAR3_W3N to it, or keep the version archive where the developer's is
// (~/Documents/wc3-archive/extracted/1.29.2); without it that half is skipped and says so.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const { existsSync, readFileSync } = require("node:fs");
const { homedir } = require("node:os");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');

const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const C = require(join(REPO, ".sim-build", "src", "data", "customCampaigns.js"));
const P = require(join(REPO, ".sim-build", "src", "data", "campaignProgress.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

// --- a w3f written by hand ----------------------------------------------------------------------
function w3f({ chapters }) {
  const parts = [];
  const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v); parts.push(b); };
  const f32 = (v) => { const b = Buffer.alloc(4); b.writeFloatLE(v); parts.push(b); };
  const s = (v) => parts.push(Buffer.from(v + "\0", "utf8"));
  i32(1); i32(3); i32(6052);
  s("TRIGSTR_001"); s("Normal"); s("Me"); s("A blurb");
  i32(3); // variable difficulty + expansion
  i32(0); s(""); s("UI\\Widgets\\Glues\\Minimap-CustomCampaign-Orc");
  i32(2); s(""); // ambient preset 2 (1-based)
  i32(0); f32(0); f32(0); f32(0); parts.push(Buffer.from([1, 2, 3, 4]));
  i32(1); // orc
  i32(chapters.length);
  for (const c of chapters) { i32(c.visible); s(c.header); s(c.title); s(c.path); }
  i32(0);
  return new Uint8Array(Buffer.concat(parts));
}
const info = C.parseW3f(w3f({ chapters: [
  { visible: 0x0012f8e5, header: "Chapter One", title: "First", path: "A.w3m" },
  { visible: 0x0012f8e4, header: "Chapter Two", title: "Second", path: "B.w3m" },
] }), (s) => (s === "TRIGSTR_001" ? "Resolved" : s));
check("w3f: name through the strings", info.name, "Resolved");
check("w3f: flags", [info.variableDifficulty, info.expansion], [true, true]);
check("w3f: preset screen, minimap, ambience, race", [info.background, info.minimap, info.ambient, info.race],
  [0, "UI\\Widgets\\Glues\\Minimap-CustomCampaign-Orc", 2, 1]);
check("w3f: no fog", info.fog.style, 0);
// The visible flag is a BOOL in a 32-bit slot with stack garbage over it (DemoCampaign's own rows).
check("w3f: chapters and their low-bit visible flag", info.chapters.map((c) => [c.visible, c.header, c.title, c.path]),
  [[true, "Chapter One", "First", "A.w3m"], [false, "Chapter Two", "Second", "B.w3m"]]);

// --- the presets ------------------------------------------------------------------------------
const WED = [
  "[CampaignScreens]", "NumScreens=2",
  "00=0,WESTRING_CAMPAIGNSCREEN_TUTORIAL,0,UI\\Glues\\SinglePlayer\\TutorialCampaign3D\\TutorialCampaign3D.mdl",
  "01=0,WESTRING_CAMPAIGNSCREEN_HUMAN,0,UI\\Glues\\SinglePlayer\\HumanCampaign3D\\HumanCampaign3D.mdl",
  "[CampaignScreenTags]", "// Optional extra entries", "00=0,Tutorial",
  "[AmbientSounds]", "NumSounds=2", "00=0,WESTRING_AMBIENTSOUND_TUTORIAL,TutorialGlueScreenLoop", "01=0,WESTRING_AMBIENTSOUND_HUMAN,HumanGlueScreenLoop",
].join("\r\n");
const presets = C.parseCampaignPresets(WED);
check("presets: screens", presets.screens.map((p) => p.replace(/^.*\\/, "")), ["TutorialCampaign3D.mdl", "HumanCampaign3D.mdl"]);
check("presets: ambience labels", presets.ambient, ["TutorialGlueScreenLoop", "HumanGlueScreenLoop"]);
check("presets: screen tags", C.parseScreenTags(WED), [{ expansion: false, section: "Tutorial" }]);

// --- which chapters show ------------------------------------------------------------------------
const campaign = {
  key: C.customCampaignKey("Campaigns\\Test.w3n"), header: "", name: "", defaultOpen: true, background: null,
  fog: { style: 0, r: 0, g: 0, b: 0, a: 0, density: 0, start: 0, end: 1 }, cursor: "Human", ambientSound: null,
  missions: info.chapters.map((c) => ({ header: c.header, name: c.title, file: c.path, mission: true, playable: true })),
  intro: null, open: null, end: null,
  custom: { path: "Campaigns\\Test.w3n", visibleAtStart: info.chapters.map((c) => c.visible) },
};
const rows = () => P.openRows(campaign).map((r) => r.entry.file);
check("custom key is the file name", campaign.key, "w3n:test.w3n");
check("fresh profile: only the w3f's visible chapter", rows(), ["A.w3m"]);
P.setCustomButton(campaign.key, 1, true); // ShowCustomCampaignButton(true, 2)
check("a script shows chapter two", rows(), ["A.w3m", "B.w3m"]);
P.setCustomButton(campaign.key, 0, false);
check("…and may hide one the w3f showed", rows(), ["B.w3m"]);
check("progress never gates a custom campaign", P.completed(campaign), 0);

// --- the real DemoCampaign.w3n ----------------------------------------------------------------
const demo = [process.env.OPENWAR3_W3N, join(homedir(), "Documents/wc3-archive/extracted/1.29.2/Warcraft III/Campaigns/DemoCampaign.w3n")]
  .find((p) => p && existsSync(p));
if (!demo) {
  console.log("skip  DemoCampaign.w3n not found (set OPENWAR3_W3N)");
} else {
  const realWed = join(REPO, "Warcraft III", "ExtractedData", "merged", "UI", "WorldEditData.txt");
  const pre = existsSync(realWed) ? C.parseCampaignPresets(readFileSync(realWed, "utf8")) : { screens: [], ambient: [], screenFog: [] };
  const c = C.openCustomCampaign("Campaigns\\DemoCampaign.w3n", new Uint8Array(readFileSync(demo)), pre);
  check("Demo: name, author, difficulty line", [c.info.name, c.info.author, c.info.difficultyText],
    ["Exodus of the Horde", "Blizzard Entertainment", "Normal"]);
  check("Demo: three chapters, all in the archive", c.campaign.missions.map((m) => [m.header, m.name, m.file, m.playable]), [
    ["Chapter One", "Riders on the Storm", "Demo03.w3m", true],
    ["Chapter Two", "The Fires Down Below", "Demo04.w3m", true],
    ["Chapter Three", "Countdown To Extinction", "Demo05.w3m", true],
  ]);
  check("Demo: only chapter one shown at the start", c.campaign.custom.visibleAtStart, [true, false, false]);
  check("Demo: orc cursor, Tutorial screen", [c.campaign.cursor, c.info.background], ["Orc", 0]);
  if (pre.screens.length) check("Demo: the Tutorial backdrop model", c.campaign.background, "UI\\Glues\\SinglePlayer\\TutorialCampaign3D\\TutorialCampaign3D.mdx");
  check("Demo: an import is reachable through the archive", !!c.archive.rawBytes("war3campImported\\d03_blue.ai"), true);
  check("Demo: the campaign-wide unit edits are there", !!c.archive.rawBytes("war3campaign.w3u"), true);
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall custom campaign checks passed");
process.exit(failed ? 1 : 0);
