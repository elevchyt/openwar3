// Headless check of what a SCRIPT's animation tag does to a unit's clips
// (src/render/unitAnims.ts `scriptAnimTags`, behind AddUnitAnimationProperties).
//
// Test of Balance tags its Sacred Pillar "alternate" between rounds and "work" near the end,
// and its Obelisk.mdx has exactly three stands — "stand", "stand work", "stand alternate" — so
// the three states must pick three different clips. A tier/state word joins the unit's props;
// any other word makes the clip carrying it stand in for the same clip without it.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { scriptAnimTags, buildAnimSet, drawVariant } = require(join(REPO, ".sim-build", "src", "render", "unitAnims.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}
const set = (names, tags, props) => {
  const seqs = names.map((name) => ({ name }));
  const t = scriptAnimTags(seqs, tags);
  return { anims: buildAnimSet(t.seqs, [...(props ?? []), ...t.props]), t };
};

const OBELISK = ["stand", "stand work", "stand alternate", "portrait", "death"];
console.log("Test of Balance's Obelisk.mdx");
check("untagged it stands in its plain stand", set(OBELISK, []).anims.stand, 0);
check("tagged `alternate` it stands in its alternate stand", set(OBELISK, ["alternate"]).anims.stand, 2);
check("…because `alternate` is a PROP, handed on to the tier logic", set(OBELISK, ["alternate"]).t.props, ["alternate"]);
check("tagged `work` it stands in its work stand", set(OBELISK, ["work"]).anims.stand, 1);
check("…and the plain stand is out of the idle pool", set(OBELISK, ["work"]).anims.standVariants, [1]);
check("…with every index still the model's own (nothing removed)", set(OBELISK, ["work"]).t.seqs.length, OBELISK.length);
check("a tag the model has no clip for changes nothing", set(OBELISK, ["gold"]).anims.stand, 0);
check("death is untouched by a stand tag", set(OBELISK, ["work"]).anims.death, 4);

console.log("\nnumbered variants and word order");
const PEASANT = ["Stand", "Stand - 2", "Stand Work", "Stand Work - 2", "Walk", "Attack"];
check("`work` replaces BOTH plain stands, keeping both work variants", set(PEASANT, ["work"]).anims.standVariants, [2, 3]);
check("a multi-word tag is all of its words", set(["Stand", "Stand Upgrade First", "Stand Upgrade Second"], ["upgrade first"]).anims.stand, 1);
check("an Ancient's `work` + its own alternate (\"Stand Work Alternate\") composes", set(["Stand", "Stand Alternate", "Stand Work Alternate"], ["work"], ["alternate"]).anims.stand, 2);

// Defend (issue #164): the engine tags a braced Footman `defend` (rts.ts applyStanceAnims), and
// Footman.mdx's own sequence list, in file order, is what the tag has to sort out.
console.log("\nFootman.mdx braced in Defend");
const FOOTMAN = ["Stand - 1", "Stand - 2", "Stand Victory", "Stand - 4", "Attack - 1", "Attack - 2", "Walk", "Stand Defend", "Walk Defend", "Death", "Decay Flesh", "Attack Defend", "Decay Bone"];
check("unbraced it fidgets through its three plain stands", set(FOOTMAN, []).anims.standVariants, [0, 1, 3]);
check("…and rolls between its two plain swings", set(FOOTMAN, []).anims.attackVariants, [4, 5]);
check("braced, \"Stand Defend\" is its ONLY idle stand (no plain stand rolled in)", set(FOOTMAN, ["defend"]).anims.standVariants, [7]);
check("…\"Attack Defend\" its only swing", set(FOOTMAN, ["defend"]).anims.attackVariants, [11]);
check("…and \"Walk Defend\" its walk", set(FOOTMAN, ["defend"]).anims.walk, 8);
check("…while its death is still its own", set(FOOTMAN, ["defend"]).anims.death, 9);

// Swimming: an amphibious unit out in deep water is tagged `swim` (rts.ts applyStanceAnims,
// RtsController.swimPoses). NagaMyrmidon.mdx's own sequence list, in file order.
console.log("\nNagaMyrmidon.mdx swimming");
const MYRMIDON = ["Stand", "Walk", "Stand Ready", "Attack -1", "Attack - 2", "Death", "Decay Flesh", "Decay Bone", "Stand Swim", "Walk Swim", "Stand Ready Swim", "Attack Swim", "Death Swim", "Decay Swim", "MORPH swim", "stand swim alternate", "morph swim alternate", "Spell Swim", "Stand - 2", "Spell"];
check("ashore it never stands in a swim clip", set(MYRMIDON, []).anims.standVariants, [0, 18]);
check("…nor walks in one", set(MYRMIDON, []).anims.walk, 1);
check("in deep water \"Stand Swim\" is its only stand", set(MYRMIDON, ["swim"]).anims.standVariants, [8]);
check("…\"Walk Swim\" its walk", set(MYRMIDON, ["swim"]).anims.walk, 9);
check("…\"Attack Swim\" its only swing", set(MYRMIDON, ["swim"]).anims.attackVariants, [11]);
check("…and \"Death Swim\" its death", set(MYRMIDON, ["swim"]).anims.death, 12);
// IllidanEvil.mdx authors one swim clip: he swims, and treads water in his plain stand.
const ILLIDAN = ["Stand", "Stand 2", "Stand 3", "Stand Ready", "Attack", "Attack 2", "Death", "Walk", "Walk Swim"];
check("Illidan swims with \"Walk Swim\"", set(ILLIDAN, ["swim"]).anims.walk, 8);
check("…and keeps his plain stands (he has no swim stand)", set(ILLIDAN, ["swim"]).anims.standVariants, [0, 1, 2]);

// HeroArchMage.mdx marks his three stands 0, 3 and 5: an MDX rarity is how SELDOM a clip plays,
// and each step halves its chance (drawVariant). Drawn evenly he shifted his staff without a pause.
console.log("\nA stand's rarity is how seldom it plays");
{
  const seqs = [{ rarity: 0 }, { rarity: 3 }, { rarity: 0 }, { rarity: 5 }]; // [2] is not one of his stands
  const N = 41000; // 1 + 1/8 + 1/32 = 37/32
  const seen = [0, 0, 0, 0];
  for (let k = 0; k < N; k++) seen[drawVariant([0, 1, 3], seqs, (k + 0.5) / N)]++;
  const share = seen.map((n) => Math.round((n / N) * 1000) / 1000);
  check("common 32/37, rarity 3 4/37, rarity 5 1/37, and never a clip outside the pool", share, [0.865, 0.108, 0, 0.027]);
  check("clips of one rarity are as likely as each other", [0.2, 0.7].map((r) => drawVariant([0, 2], seqs, r)), [0, 2]);
  check("a lone stand needs no draw, and an empty pool has none", [drawVariant([3], seqs, 0.5), drawVariant([], seqs, 0.5)], [3, -1]);
}

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall animation-tag checks passed");
