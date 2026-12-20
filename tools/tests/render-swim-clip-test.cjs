// Headless check that a SWIM clip plays only while the unit swims (src/render/unitAnims.ts
// `isSwimClip`, RtsController.swimPoses). The developer's rule, 2026-12-16, after a Test of Balance
// Naga Myrmidon on dry land dived under for a moment at every cast: NagaMyrmidon.mdx lists
// "Spell Swim" AHEAD of its plain "Spell", and the cast fallback's loose `/spell/` took it.
//
// The clip list is NagaMyrmidon.mdx's own, in its own order (read with the mdlx parser out of the
// 1.30.4 install), so this needs no data to run.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { buildAnimSet, scriptAnimTags, isSwimClip } = require(join(REPO, ".sim-build", "src", "render", "unitAnims.js"));

let failed = 0;
function check(what, ok, detail) {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${!ok && detail !== undefined ? `\n        got ${JSON.stringify(detail)}` : ""}`);
}

const MYRMIDON = [
  "Stand", "Walk", "Stand Ready", "Attack -1", "Attack - 2", "Death", "Decay Flesh", "Decay Bone",
  "Stand Swim", "Walk Swim", "Stand Ready Swim", "Attack Swim", "Death Swim", "Decay Swim", "MORPH swim",
  "stand swim alternate", "morph swim alternate", "Spell Swim", "Stand - 2", "Spell",
].map((name) => ({ name }));
const name = (i) => (i >= 0 ? MYRMIDON[i].name : "(none)");
const names = (is) => is.map(name);

check("isSwimClip reads the WORD, in any case", isSwimClip("Attack Swim") && isSwimClip("MORPH swim") && isSwimClip("stand swim alternate") && !isSwimClip("Swimmer") && !isSwimClip("Spell"));

console.log("on land: no swim clip anywhere in the set");
{
  const a = buildAnimSet(MYRMIDON);
  const all = [a.stand, a.walk, a.attack, a.standReady, a.death, a.morph, a.decayFlesh, ...a.standVariants, ...a.attackVariants];
  check("stand / walk / swing / ready / death are the land clips", JSON.stringify([name(a.stand), name(a.walk), name(a.standReady), name(a.death)]) === JSON.stringify(["Stand", "Walk", "Stand Ready", "Death"]));
  check("the swing pool is the two land swings", JSON.stringify(names(a.attackVariants)) === JSON.stringify(["Attack -1", "Attack - 2"]), names(a.attackVariants));
  check("no land morph exists — the dive is a SWIM clip, so nothing plays", a.morph === -1, name(a.morph));
  check("not one pick is a swim clip", all.every((i) => i < 0 || !isSwimClip(MYRMIDON[i].name)), names(all));
}

console.log("in deep water: the swim pose renames the swim clips into the plain words");
{
  const tagged = scriptAnimTags(MYRMIDON, ["swim"]);
  const a = buildAnimSet(tagged.seqs, tagged.props);
  check("it stands, walks and swings in its swim clips", JSON.stringify([name(a.stand), name(a.walk), name(a.attack)]) === JSON.stringify(["Stand Swim", "Walk Swim", "Attack Swim"]));
  check("…and dives with \"MORPH swim\"", name(a.morph) === "MORPH swim", name(a.morph));
  check("…while the cast tag matcher finds a plain \"spell\" that IS the swim cast", tagged.seqs[17].name === "spell" && tagged.seqs[19].name === "(none)", [tagged.seqs[17].name, tagged.seqs[19].name]);
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall swim-clip checks passed");
