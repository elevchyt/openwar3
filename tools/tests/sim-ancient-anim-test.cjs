// Which clips an ANCIENT plays, planted and walking.
//
// A night elf Ancient is one model carrying two units: a building that trains and blocks cells,
// and a slow angry tree that walks and swings. Which half is showing is `SimUnit.altModel`, and
// the mapping is the reverse of the obvious guess — the PLAIN clips are the walking form (only
// an uprooted Ancient walks, and "Walk" has no alternate twin) and the `* Alternate` ones are
// the planted tree. The training pose being "Stand Work Alternate" is the proof: an Ancient
// trains only while planted.
//
// Three things that go wrong here are all invisible to a headless sim and obvious on screen:
//
//   • a rooted Ancient standing in its WALKER's pose. AncientOfWar.mdx renames cleanly, but
//     AncientProtector.mdx authors its planted stand as "Stand Walk Alternate" — a name no
//     plain-stand pattern matches and whose tokens match none of the four mobile "Stand"/
//     "Stand 2-4" clips, so those used to win and a planted tower stood like a walker.
//   • an UPROOTED Ancient in the planted tree's working pose: WC3 halts a walking Ancient's
//     production queue rather than cancelling it, and an unanchored "stand work" match finds
//     "Stand Work Alternate" with the alternate props off.
//   • the morph pair played backwards. A form's Morph is the clip it plays to LEAVE that form,
//     so "Morph Alternate" is the planted tree hauling its roots up and the plain "Morph" is
//     the walker settling down.
//
// The sequence names below are read straight out of the models when this machine has an
// install, so this breaks if the assumption about the ART breaks, not just if the code changes.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const { existsSync } = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { buildAnimSet, animPropsFor, findBirthFields, applyAnimProps, pickSequence, portraitClips } = require(join(REPO, ".sim-build", "src", "render", "unitAnims.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

// Transcribed off the real 1.30.4 models (read back through the running game), preserving the
// models' own inconsistent casing — the pickers are case-insensitive and must stay so.
const FALLBACK = {
  "buildings\\nightelf\\AncientOfWar\\AncientOfWar.mdx": [
    "", "Stand - 1", "Stand- 2", "Walk", "Attack - 1", "Attack - 2", "Spell Eattree", "Morph",
    "stand alternate", "Morph Alternate", "death", "stand work alternate", "Birth",
    "death alternate", "decay alternate", "decay", "Attack Alternate",
  ],
  "buildings\\nightelf\\AncientOfLore\\AncientOfLore.mdx": [
    "stand", "walk", "Attack", "stand - 2", "Morph", "stand alternate", "Stand Work Alternate",
    "Death", "morph alternate", "Birth", "Death Alternate", "Decay Alternate", "Stand - 3",
    "Attack - 2", "Decay", "Spell EatTree", "alternate attack",
  ],
  "buildings\\nightelf\\AncientProtector\\AncientProtector.mdx": [
    "Stand", "Stand 2", "Stand 3", "Stand 4", "Stand Ready", "Attack", "Attack 2", "Death",
    "Walk", "Spell EatTree", "Morph", "Stand Walk Alternate", "Attack Alternate",
    "Morph Alternate", "Birth", "Death Alternate",
  ],
  // The Tree of Life, whose model carries TIER tokens on every clip (one file serves the Tree
  // of Life, of Ages and of Eternity) AND names its production pose in an order no substring
  // test can see.
  "buildings\\nightelf\\TreeofLife\\TreeofLife.mdx": [
    "Stand Upgrade First Second", "Walk", "Morph", "stand birth alternate work upgrade first second",
    "hold", "Stand Alternate Upgrade First Second", "Morph Alternate", "Attack", "Death",
    "Birth Alternate", "Death Alternate", "Decay Alternate", "Decay", "Spell Eat Tree", "ATTACK ALTERNATE",
  ],
  // A night elf building that is NOT an Ancient: no alternate half at all, and its production
  // pose is the plain "Stand Work" every other race's buildings use.
  // The Entangled Gold Mine: one "Stand Work <ordinal>" per wisp inside, authored out of order.
  "buildings\\nightelf\\EntangledGoldMine\\EntangledGoldMine.mdx": [
    "Birth", "Stand Work Fifth", "Stand Work Fourth", "Stand Work Second", "Stand Work First",
    "Stand Work Third", "Stand", "Death", "Decay", "Portrait -1",
  ],
  "buildings\\nightelf\\ChimaeraRoost\\ChimaeraRoost.mdx": ["Birth", "stand", "Stand Work", "Portrait", "Death"],
  // The four human towers in one file. Note there is no plain "Attack" ANYWHERE — every tier's
  // armed idle and its swing are one and the same clip — and that the tier tokens are reordered
  // from tier to tier, with a double space in the Cannon Tower's.
  "buildings\\human\\HumanTower\\HumanTower.mdx": [
    "Birth", "Stand Ready Attack", "Portrait", "Birth Upgrade First Second third",
    "Stand Upgrade First Ready Attack", "Portrait Upgrade First", "Attack Stand  Ready Upgrade Second",
    "Stand Upgrade Second", "Portrait Upgrade Second", "Stand Upgrade Third Attack Ready",
    "Portrait Upgrade Third", "Death", "Decay",
  ],
  // A creep whose ONLY swing carries a tier token no unit in the game asks for. Nothing in
  // NeutralUnitFunc.txt sets `Animprops=upgrade`, so if a propped clip were blanked outright
  // for the base tier, every furbolg would be left swinging its "Attack spell" cast.
  "units\\creeps\\Furbolg\\Furbolg.mdx": [
    "Walk", "Stand", "Death", "Attack upgrade", "Attack spell", "StandHit", "Decay Flesh", "Decay Bone",
  ],
  // The two DRUIDS: one model, two units, and the morphed unit's UnitFunc row says
  // `Animprops=alternateex` — a token the WORLD model never spells (only "Alternate"), while
  // the PORTRAIT bust spells both. Transcribed off the 1.30.4 install.
  "Units\\NightElf\\DruidOfTheClaw\\DruidoftheClaw.mdx": [
    "Stand - 1", "Morph", "Stand Channel", "Spell Slam", "Spell", "Death", "Attack", "Attack - 2", "walk",
    "Stand - 2", "Decay Flesh", "Decay Flesh Alternate", "Stand Alternate", "Walk Alternate",
    "Stand Alternate - 3", "Stand Alternate - 2", "Attack Alternate - 2", "Attack Spell Alternate",
    "Death Alternate", "Morph Alternate", "Decay Bone", "Decay Alternate",
  ],
  "Units\\NightElf\\DruidOfTheClaw\\DruidoftheClaw_portrait.mdx": [
    "Portrait Alternate AlternateEx - 1", "Portrait Alternate AlternateEx- 2", "Portrait Talk Alternate AlternateEx - 1",
    "Portrait - 1", "Portrait - 2", "Portrait Talk - 1",
  ],
  "Units\\NightElf\\DruidOfTheTalon\\DruidoftheTalon.mdx": [
    "Stand Alternate -1", "Walk Alternate -2", "Walk Alternate -3", "Stand Alternate", "Stand Alternate -2",
    "Death Alternate", "Walk Alternate", "Stand -1", "Stand -2", "Spell", "Attack -1", "Attack -2", "Death",
    "Walk", "Morph", "Morph Alternate", "Attack Alternate", "Spell Alternate", "Decay Flesh", "Decay Bone",
  ],
  "Units\\NightElf\\DruidOfTheTalon\\DruidoftheTalon_Portrait.mdx": [
    "Portrait Talk Alternate AlternateEx", "Portrait Alternate AlternateEx", "Portrait -1", "Portrait -2",
    "Portrait Talk -1", "Portrait Talk -2",
  ],
  "Units\\Orc\\HeadHunter\\HeadHunter_V1_portrait.mdx": [
    "Portrait Alternate AlternateEx", "Portrait Alternate AlternateEx -2", "Portrait Alternate AlternateEx -3",
    "Portrait Talk Alternate AlternateEx", "Base", "Portrait -1", "Portrait -2", "Portrait - 3",
    "Portrait Talk -1", "Portrait Talk -2",
  ],
  // The Goblin Alchemist's bust, whose plain talk clip carries a word that is not an action
  // ("GOBLIN"), so the override test alone lets it survive into Chemical Rage.
  "Units\\Creeps\\HEROGoblinALCHEMIST\\HEROGoblinALCHEMIST_Portrait.mdx": [
    "Portrait", "Portrait - 2", "Portrait - 3", "Portrait talk - GOBLIN",
    "Portrait Alternate", "Portrait Alternate - 2", "Portrait Alternate - 3", "Portrait Talk Alternate",
  ],
};

/** A model's sequence names, read from the install when this machine has one. */
async function readSequences() {
  const out = new Map();
  const wc3 = join(REPO, "Warcraft III");
  if (!existsSync(wc3)) return out;
  try {
    const { openInstall } = require("../install.cjs");
    const Model = require("mdx-m3-viewer/dist/cjs/parsers/mdlx/model");
    const { vfs } = await openInstall(wc3);
    for (const path of Object.keys(FALLBACK)) {
      const bytes = vfs.rawBytes(path);
      if (!bytes) continue;
      const model = new (Model.default ?? Model)();
      model.load(bytes);
      out.set(path, model.sequences.map((s) => s.name));
    }
  } catch {
    /* fall through to the transcripts */
  }
  return out;
}

main().catch((err) => { console.error(err); process.exit(1); });

async function main() {

const fromInstall = await readSequences();
const sequences = (path) => fromInstall.get(path) ?? FALLBACK[path];
// `def` is the UnitDef shape animPropsFor reads — the Ancients carry NO static Animprops, so
// the ability is what decides which half they wear, moment to moment.
const sets = (path) => {
  const seqs = sequences(path).map((name) => ({ name }));
  const of = (rooted) => {
    const a = buildAnimSet(seqs, animPropsFor({ animProps: [] }, rooted));
    return { a, name: (i) => (i >= 0 && i < seqs.length ? seqs[i].name : null) };
  };
  return { rooted: of(true), walking: of(false) };
};

console.log("the Ancient of War: planted is the ALTERNATE half");
{
  const { rooted, walking } = sets("buildings\\nightelf\\AncientOfWar\\AncientOfWar.mdx");
  check("planted, it stands in its alternate stand", rooted.name(rooted.a.stand), "stand alternate");
  check("…trains in \"Stand Work Alternate\"", rooted.name(rooted.a.standWork), "stand work alternate");
  check("…and dies its alternate death", rooted.name(rooted.a.death), "death alternate");
  check("walking, it stands in the plain one", walking.name(walking.a.stand), "Stand - 1");
  check("…walks", walking.name(walking.a.walk), "Walk");
  check("…dies the plain death", walking.name(walking.a.death), "death");
  // The one that put a walking Ancient in the planted tree's working pose: its queue is
  // HALTED, not cancelled, so pickSequence still asks for a work clip while it walks.
  check("…and has no work pose to borrow while it walks", walking.a.standWork, -1);
}

console.log("the Druids: `Animprops=alternateex` on the morphed unit means the model's `Alternate` half");
{
  // `[edcm]`/`[edtm]` (NightElfUnitFunc.txt) carry `Animprops=alternateex`; `[edoc]`/`[edot]`
  // carry none. The world models spell their clips "… Alternate" only, so the prop has to be
  // read as the author read it, or the bear stands in the elf's poses (developer).
  const druid = (path, props, alt) => {
    const seqs = sequences(path).map((name) => ({ name }));
    const a = buildAnimSet(seqs, animPropsFor({ animProps: props }, alt));
    return { a, name: (i) => (i >= 0 && i < seqs.length ? seqs[i].name : null) };
  };
  const bear = druid("Units\\NightElf\\DruidOfTheClaw\\DruidoftheClaw.mdx", ["alternateex"], true);
  check("the bear stands in its alternate stand", bear.name(bear.a.stand), "Stand Alternate");
  check("…swings its alternate swing", bear.name(bear.a.attack), "Attack Alternate - 2");
  check("…walks its alternate walk", bear.name(bear.a.walk), "Walk Alternate");
  check("…dies its alternate death", bear.name(bear.a.death), "Death Alternate");
  check("…and leaves the form on \"Morph Alternate\"", bear.name(bear.a.morph), "Morph Alternate");
  const elf = druid("Units\\NightElf\\DruidOfTheClaw\\DruidoftheClaw.mdx", [], false);
  check("the elf stands in the plain stand", elf.name(elf.a.stand), "Stand - 1");
  check("…and dies the plain death", elf.name(elf.a.death), "Death");
  const crow = druid("Units\\NightElf\\DruidOfTheTalon\\DruidoftheTalon.mdx", ["alternateex"], true);
  check("the storm crow stands in its alternate stand", crow.name(crow.a.stand), "Stand Alternate -1");
  check("…and swings its alternate swing", crow.name(crow.a.attack), "Attack Alternate");
  // The PORTRAIT busts spell both tokens, and each half has its own talking head — the
  // picker render/modelViewer.ts calls (unitAnims.portraitClips).
  const bust = (path, props) => {
    const raw = sequences(path);
    const { rest, talk } = portraitClips(raw.map((name) => ({ name })), props);
    return { rest: raw[rest] ?? null, talk: raw[talk] ?? null };
  };
  const clawBear = bust("Units\\NightElf\\DruidOfTheClaw\\DruidoftheClaw_portrait.mdx", animPropsFor({ animProps: ["alternateex"] }, true));
  check("the bear's bust rests on its own clip", clawBear.rest, "Portrait Alternate AlternateEx - 1");
  check("…and talks with its own mouth", clawBear.talk, "Portrait Talk Alternate AlternateEx - 1");
  const clawElf = bust("Units\\NightElf\\DruidOfTheClaw\\DruidoftheClaw_portrait.mdx", animPropsFor({ animProps: [] }, false));
  check("the elf's bust rests on the plain one (it used to show the bear)", clawElf.rest, "Portrait - 1");
  check("…and talks with the plain mouth", clawElf.talk, "Portrait Talk - 1");
  // `[otbk] Animprops=alternate`: the Berserker's half of the Headhunter's bust spells BOTH state
  // words, and he wears only the one.
  const HH = "Units\\Orc\\HeadHunter\\HeadHunter_V1_portrait.mdx";
  check("the Berserker's bust is his own", bust(HH, ["alternate"]).rest, "Portrait Alternate AlternateEx");
  check("…and so is its mouth", bust(HH, ["alternate"]).talk, "Portrait Talk Alternate AlternateEx");
  check("…and the Headhunter keeps the plain one", bust(HH, []).rest, "Portrait -1");
  const talonCrow = bust("Units\\NightElf\\DruidOfTheTalon\\DruidoftheTalon_Portrait.mdx", animPropsFor({ animProps: ["alternateex"] }, true));
  check("the crow's bust is the alternate one", talonCrow.rest, "Portrait Alternate AlternateEx");
  const talonElf = bust("Units\\NightElf\\DruidOfTheTalon\\DruidoftheTalon_Portrait.mdx", animPropsFor({ animProps: [] }, false));
  check("…and the talon druid's the plain one", talonElf.rest, "Portrait -1");
  // CHEMICAL RAGE: the ogre is the alternate half of the Alchemist's bust (SimUnit.altModel).
  const ALCH = "Units\\Creeps\\HEROGoblinALCHEMIST\\HEROGoblinALCHEMIST_Portrait.mdx";
  const ogre = bust(ALCH, animPropsFor({ animProps: [] }, true));
  check("the raging ogre's bust rests on its own clip", ogre.rest, "Portrait Alternate");
  check("…and talks with the ogre's mouth, not the goblin's", ogre.talk, "Portrait Talk Alternate");
  const goblin = bust(ALCH, animPropsFor({ animProps: [] }, false));
  check("the goblin's bust rests on the plain clip", goblin.rest, "Portrait");
  check("…and talks with the goblin's mouth", goblin.talk, "Portrait talk - GOBLIN");
}

console.log("…and the Morph pair is the clip each form plays to LEAVE itself");
{
  const { rooted, walking } = sets("buildings\\nightelf\\AncientOfWar\\AncientOfWar.mdx");
  check("uprooting plays the planted half's Morph", rooted.name(rooted.a.morph), "Morph Alternate");
  check("planting plays the walker's", walking.name(walking.a.morph), "Morph");
}

console.log("the Ancient of Lore agrees, in its own casing");
{
  const { rooted, walking } = sets("buildings\\nightelf\\AncientOfLore\\AncientOfLore.mdx");
  check("planted stand", rooted.name(rooted.a.stand), "stand alternate");
  check("planted work pose", rooted.name(rooted.a.standWork), "Stand Work Alternate");
  check("planted morph (uprooting)", rooted.name(rooted.a.morph), "morph alternate");
  check("walking stand", walking.name(walking.a.stand), "stand");
}

console.log("the Ancient Protector, whose planted stand is named for a walk");
{
  const { rooted, walking } = sets("buildings\\nightelf\\AncientProtector\\AncientProtector.mdx");
  check("the model still authors no plain-looking alternate stand",
    sequences("buildings\\nightelf\\AncientProtector\\AncientProtector.mdx").filter((n) => /alternate/i.test(n) && /^stand/i.test(n)),
    ["Stand Walk Alternate"]);
  check("planted, it stands in its OWN half all the same", rooted.name(rooted.a.stand), "Stand Walk Alternate");
  check("…and not in one of the walker's four", rooted.a.standVariants.map(rooted.name), ["Stand Walk Alternate"]);
  check("…it swings its alternate attack", rooted.name(rooted.a.attack), "Attack Alternate");
  check("…dies its alternate death", rooted.name(rooted.a.death), "Death Alternate");
  check("…and trains nothing at all", rooted.a.standWork, -1);
  check("uprooted, the four mobile stands come back", walking.a.standVariants.map(walking.name), ["Stand", "Stand 2", "Stand 3", "Stand 4"]);
}

console.log("the Tree of Life trains in a clip no substring match can find");
{
  const TOL = "buildings\\nightelf\\TreeofLife\\TreeofLife.mdx";
  const { rooted, walking } = sets(TOL);
  check("the model still spells its work pose out of order",
    sequences(TOL).filter((n) => /work/i.test(n)), ["stand birth alternate work upgrade first second"]);
  check("planted, it trains in that clip", rooted.name(rooted.a.standWork), "stand birth alternate work upgrade first second");
  check("…and stands in its planted stand", rooted.name(rooted.a.stand), "Stand Alternate Upgrade First Second");
  check("walking, it stands in the other one", walking.name(walking.a.stand), "Stand Upgrade First Second");
  check("…and has no work pose while its queue is halted", walking.a.standWork, -1);
  check("uprooting plays the planted half's Morph", rooted.name(rooted.a.morph), "Morph Alternate");
  // An Ancient is BUILT planted, and the Tree authors no plain "Birth" — only the planted
  // half's. Read with the type's bare props the construction found nothing and scaled up.
  const tolSeqs = sequences(TOL).map((name) => ({ name }));
  const tolBirth = (props) => { const i = findBirthFields(tolSeqs, props).birthSeq; return i >= 0 ? tolSeqs[i].name : null; };
  check("it is built through its Birth Alternate", tolBirth(animPropsFor({ animProps: [] }, true)), "Birth Alternate");
  check("…which the unplanted props cannot see", tolBirth(animPropsFor({ animProps: [] }, false)), null);
  check("planting plays the walker's", walking.name(walking.a.morph), "Morph");
}

console.log("…and a TIERED one does not fidget between its two forms");
{
  // A Tree of Ages walks around carrying `upgrade,first`, and BOTH of the model's stands
  // carry those same tier tokens — so a superset test claimed both and the walking tree
  // cycled through its own planted pose. A state prop is exclusive; a tier prop is not.
  const TOL = "buildings\\nightelf\\TreeofLife\\TreeofLife.mdx";
  const seqs = sequences(TOL).map((name) => ({ name }));
  const name = (i) => (i >= 0 && i < seqs.length ? seqs[i].name : null);
  const ages = (rooted) => buildAnimSet(seqs, animPropsFor({ animProps: ["upgrade", "first"] }, rooted));
  check("uprooted, a Tree of Ages has ONE stand", ages(false).standVariants.map(name), ["Stand Upgrade First Second"]);
  check("planted, it has the other ONE", ages(true).standVariants.map(name), ["Stand Alternate Upgrade First Second"]);
  check("…and still finds its work pose through the tier tokens",
    name(ages(true).standWork), "stand birth alternate work upgrade first second");
  // The planted half's OTHER clips carry no tier tokens at all ("ATTACK ALTERNATE", "Morph
  // Alternate", "Death Alternate") — one set shared by all three trees. A tiered tree must
  // still take them over the walker's, or a planted Tree of Ages swings its walking Attack.
  for (const [tier, props] of [["Ages", ["upgrade", "first"]], ["Eternity", ["upgrade", "second"]]]) {
    const planted = buildAnimSet(seqs, animPropsFor({ animProps: props }, true));
    const walking = buildAnimSet(seqs, animPropsFor({ animProps: props }, false));
    check(`planted, a Tree of ${tier} swings "ATTACK ALTERNATE"`, planted.attackVariants.map(name), ["ATTACK ALTERNATE"]);
    check("…uproots on \"Morph Alternate\"", name(planted.morph), "Morph Alternate");
    check("…and dies its planted death", name(planted.death), "Death Alternate");
    check("walking, it swings the plain Attack", walking.attackVariants.map(name), ["Attack"]);
    check("…and plants on the plain Morph", name(walking.morph), "Morph");
  }
}

console.log("a night elf building that is NOT an Ancient has one half and one work pose");
{
  const seqs = sequences("buildings\\nightelf\\ChimaeraRoost\\ChimaeraRoost.mdx").map((name) => ({ name }));
  const a = buildAnimSet(seqs, animPropsFor({ animProps: [] }, false));
  const name = (i) => (i >= 0 && i < seqs.length ? seqs[i].name : null);
  check("it stands", name(a.stand).toLowerCase(), "stand"); // the model's own casing varies
  check("…and produces in the plain \"Stand Work\"", name(a.standWork), "Stand Work");
  check("…with no morph to play", a.morph, -1);
}

console.log("the BASE tier is a tier: it does not borrow the ranks above it");
{
  // A rank-1 structure has no `Animprops` line at all (hwtw, htow, uzig, etol …), which is not
  // "no opinion" — its clips are the ones authored WITHOUT tokens. Reading the empty list as
  // "nothing to filter" let a Scout Tower see all four towers' clips at once; since
  // HumanTower.mdx authors no plain "Attack", the swing picker's loose fallback swept up every
  // name containing "attack" and rolled one per shot, so the tower popped into the Guard,
  // Cannon and Arcane towers and back at every blow. Reported on Azure Tower Defense, whose
  // "Azure Guard Tower" is a `hwtw` override; the stock Scout Tower did it too.
  const HT = "buildings\\human\\HumanTower\\HumanTower.mdx";
  const seqs = sequences(HT).map((name) => ({ name }));
  const name = (i) => (i >= 0 && i < seqs.length ? seqs[i].name : null);
  const tower = (props) => buildAnimSet(seqs, props);
  check("the model still authors no plain Attack for anyone",
    sequences(HT).filter((n) => /^attack(\s*-?\s*\d+)?\s*$/i.test(n)), []);
  check("…and still names four attack-ish clips, one per tier",
    sequences(HT).filter((n) => /attack/i.test(n)).length, 4);

  const scout = tower([]); // hwtw — no Animprops
  check("the Scout Tower has exactly ONE swing", scout.attackVariants.map(name), ["Stand Ready Attack"]);
  check("…which is its own stand clip, so rts.ts loops it instead of re-triggering",
    scout.standVariants.includes(scout.attackVariants[0]), true);
  // findBirthFields reads the same filter, so the construction clip is picked per tier too.
  const birth = (props) => name(findBirthFields(seqs, props).birthSeq);
  check("…and it raises through its own untokened Birth", birth([]), "Birth");

  // The three upgraded tiers were already confined to their own clips; they must stay so.
  check("the Guard Tower swings its own", tower(["upgrade", "first"]).attackVariants.map(name),
    ["Stand Upgrade First Ready Attack"]);
  check("the Cannon Tower swings its own", tower(["upgrade", "second"]).attackVariants.map(name),
    ["Attack Stand  Ready Upgrade Second"]);
  check("the Arcane Tower swings its own", tower(["upgrade", "third"]).attackVariants.map(name),
    ["Stand Upgrade Third Attack Ready"]);
  check("…and all three still share the one Birth clip authored for them",
    [["upgrade", "first"], ["upgrade", "second"], ["upgrade", "third"]].map(birth),
    ["Birth Upgrade First Second third", "Birth Upgrade First Second third", "Birth Upgrade First Second third"]);
}

console.log("…but a propped clip the base tier has no answer for is still ITS clip");
{
  // The other half of the rule: props NARROW a choice, they do not leave a unit with nothing.
  // Blanking every propped clip outright is the tempting fix and it breaks three models —
  // hence the "loses only to a prop-free clip naming the same action" test.
  const fur = "units\\creeps\\Furbolg\\Furbolg.mdx";
  const fseqs = sequences(fur).map((name) => ({ name }));
  const fname = (i) => (i >= 0 && i < fseqs.length ? fseqs[i].name : null);
  check("nothing sets Animprops=upgrade, so the furbolg's tokened swing is all it has",
    fname(buildAnimSet(fseqs, []).attack), "Attack upgrade");
  check("…and its cast is still kept out of the rotation",
    buildAnimSet(fseqs, []).attackVariants.map(fname), ["Attack upgrade"]);

  // The Tree of Life (etol) carries no Animprops either, and its ONLY non-alternate stand is
  // tokened for the two ranks above it. It must keep it — a base tier with no stand is never
  // the answer. (The tiered/alternate readings of the same model are checked above.)
  const TOL = "buildings\\nightelf\\TreeofLife\\TreeofLife.mdx";
  const tseqs = sequences(TOL).map((name) => ({ name }));
  const tname = (i) => (i >= 0 && i < tseqs.length ? tseqs[i].name : null);
  const life = buildAnimSet(tseqs, animPropsFor({ animProps: [] }, false));
  check("the Tree of Life still stands", tname(life.stand), "Stand Upgrade First Second");
  check("…and dies its OWN death, not the planted half's", tname(life.death), "Death");
}

console.log("an Entangled Gold Mine wears one work clip per wisp inside it");
{
  const EGM = "buildings\\nightelf\\EntangledGoldMine\\EntangledGoldMine.mdx";
  const eseqs = sequences(EGM).map((name) => ({ name }));
  const ename = (i) => (i >= 0 && i < eseqs.length ? eseqs[i].name : null);
  const a = buildAnimSet(eseqs, []);
  const mine = (n) => ({ building: { queue: [], constructionLeft: 0, buildTimeTotal: 0 }, garrison: Array(n).fill(1), worker: null, working: false, order: "stop", ringSlot: 0, constructing: 0, repair: null });
  const got = [0, 1, 2, 3, 4, 5].map((n) => ename(pickSequence(a, mine(n), false)));
  check("empty → Stand, 1..5 wisps → First..Fifth", got,
    ["Stand", "Stand Work First", "Stand Work Second", "Stand Work Third", "Stand Work Fourth", "Stand Work Fifth"]);
  // A tiered building's work clip names an ordinal too, and must not be read as a crew size.
  const hall = buildAnimSet([{ name: "Stand" }, { name: "Stand Work" }, { name: "Stand Work Upgrade First" }], []);
  check("…and nothing else has a crew set", hall.standWorkCrew, []);
}

console.log(failed === 0 ? "\nancient animations: all checks passed" : `\nancient animations: ${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);

}
