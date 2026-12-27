// Headless check of the ability targeting gate (SimWorld.targetError).
//
// The "Targets Allowed" flags (AbilityData `targs1`) decide what a spell may be aimed at,
// and the refusals are commandstrings.txt [Errors] keys. This drives the real SimWorld with
// hand-built units so the rule can be checked without a browser or the MPQs.
//
// Run: pnpm sim:test  (compiles src/sim/world.ts to CommonJS first — see tools/tsconfig.sim.json)
// The repo is `"type": "module"`, so the CommonJS the throwaway config emits needs its own
// package.json to be loadable — same trick as tools/tests/jass-corpus-test.cjs.
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));

// SimWorld only needs a pathing grid it never walks for this; targetError touches nothing else.
const world = new SimWorld({ width: 4, height: 4, cell: 128, blocked: new Uint8Array(16) }, 1);

let nextId = 1;
/** A unit stripped to what targetError actually reads. */
function unit(over = {}) {
  const u = {
    id: nextId++, owner: 0, team: 0, hp: 100, maxHp: 100, isHero: false, building: null,
    mechanical: false, flying: false, invulnerable: false, neutralPassive: false, race: "human", abilities: [], buffs: [],
    ...over,
  };
  world.units.set(u.id, u);
  return u;
}

const caster = unit({ owner: 0, team: 0 });
const enemyGround = unit({ owner: 1, team: 1 });
const enemyAir = unit({ owner: 1, team: 1, flying: true });
const enemyBuilding = unit({ owner: 1, team: 1, building: { constructionLeft: 0 } });
const allyGround = unit({ owner: 0, team: 0 });
const allyAir = unit({ owner: 0, team: 0, flying: true });
const allyBuilding = unit({ owner: 0, team: 0, building: { constructionLeft: 0 } });

// Each case is a real ability's targs1, straight out of Units\AbilityData.slk.
const CASES = [
  // Keeper of the Grove — Entangling Roots. Ground only: roots come out of the earth.
  ["AEer", "ground,enemy,neutral,organic", enemyGround, null, "roots an enemy footman"],
  ["AEer", "ground,enemy,neutral,organic", enemyAir, "Noair", "cannot root a gryphon"],
  ["AEer", "ground,enemy,neutral,organic", enemyBuilding, "Notmechanical", "cannot root a building"],
  // `organic,mechanical` is a pair and restricts nothing — Warcraft: the Beginning's Freezing Bolt
  // (A63G) is aimed at braziers the map made buildings, and its row names both.
  ["AHtb", "allies,enemy,ground,mechanical,neutral,organic,structure", enemyBuilding, null, "organic+mechanical bolts a building"],
  ["AHtb", "ground,enemy,mechanical,organic", enemyBuilding, "Nostructure", "…but a building still needs `structure`"],
  // "Notfriendly" is the game's own wording for this: "Unable to target friendly units."
  ["AEer", "ground,enemy,neutral,organic", allyGround, "Notfriendly", "cannot root an ally"],
  // Batrider — Unstable Concoction. Air only: it is the anti-air suicide.
  ["Auco", "air,neutral,enemy", enemyAir, null, "blows up on an enemy gryphon"],
  ["Auco", "air,neutral,enemy", enemyGround, "Noground", "not spent on a grunt"],
  // Shaman — Lightning Shield. Ground, either allegiance.
  ["Alsh", "ground,friend,enemy,neutral", enemyGround, null, "shields an enemy ground unit"],
  ["Alsh", "ground,friend,enemy,neutral", allyGround, null, "shields a friendly ground unit"],
  ["Alsh", "ground,friend,enemy,neutral", allyAir, "Noair", "cannot shield a flyer"],
  // Kodo Beast — Devour. Ground, non-hero, organic, enemy.
  ["Adev", "ground,nonhero,enemy,organic,neutral", enemyGround, null, "swallows a grunt"],
  ["Adev", "ground,nonhero,enemy,organic,neutral", enemyAir, "Noair", "cannot swallow a flyer"],
  // Sorceress — Slow. Both movement types, enemy only.
  ["Aslo", "air,ground,enemy", enemyAir, null, "slows an air unit"],
  ["Aslo", "air,ground,enemy", enemyGround, null, "slows a ground unit"],
  ["Aslo", "air,ground,enemy", allyGround, "Notfriendly", "cannot slow an ally"],
  // Absorb Mana — no movement flag at all, so movement type must not be gated.
  ["Aabs", "player,vuln,invu", allyAir, null, "no movement flag leaves flyers legal"],
  ["Aabs", "player,vuln,invu", allyGround, null, "no movement flag leaves ground legal"],
  // A structure-only ability keeps the game's positive wording.
  ["Arep", "structure,friend,self", allyBuilding, null, "repairs a friendly building"],
  ["Arep", "structure,friend,self", enemyBuilding, "Notenemy", "cannot repair an enemy building"],
  ["Arep", "structure,friend,self", enemyGround, "Targetstructure", "must target a building"],
];

// The World Editor's LONG vocabulary is the SLK's short one (`UI\UnitEditorData.txt` [targetList]):
// Extreme Candy War's Immolate is Unholy Frenzy re-aimed with `air,enemies,ground,neutral,organic`,
// and reading `enemies` as nothing refused every enemy as "Notenemy".
const ancientAlly = unit({ owner: 0, team: 0, ancient: true });
const heroFoe = unit({ owner: 1, team: 1, isHero: true });
CASES.push(
  ["Auhf", "air,enemies,ground,neutral,organic", enemyGround, null, "`enemies` is `enemy` (a map's Immolate)"],
  ["Auhf", "air,enemies,ground,neutral,organic", allyGround, "Notfriendly", "…and still not an ally"],
  ["Aabs", "playerunits,vulnerable,invulnerable", allyGround, null, "`playerunits`/`vulnerable` read as `player`/`vuln`"],
  // A PAIR restricts nothing — the stock Finger of Death names `ancient,nonancient`, and the map's
  // mage beams built on it are aimed at an ancient barrier.
  ["ANfd", "air,ground,nonhero,structure,ancient,nonancient,friend", ancientAlly, null, "ancient AND nonancient admits an ancient"],
  ["Aslo", "air,ground,enemy,nonancient", unit({ owner: 1, team: 1, ancient: true }), "Notancient", "…while nonancient alone still refuses one"],
  ["Aslo", "air,ground,enemy,hero,nonhero", heroFoe, null, "hero AND nonhero admits a hero"],
  // `nonsapper` (issue #362): Banish is `air,ground,nonsapper,organic`, and a Goblin Sapper is
  // UnitBalance `type` "Sapper".
  ["AHbn", "air,ground,nonsapper,organic", unit({ owner: 1, team: 1, sapper: true }), "Notsapper", "no Banish on a Goblin Sapper"],
  ["AHbn", "air,ground,nonsapper,organic", enemyGround, null, "…while anybody else is banished"],
  ["AHbn", "air,ground,sapper,nonsapper,organic", unit({ owner: 1, team: 1, sapper: true }), null, "sapper AND nonsapper admits one"],
);

// Magic Immunity (`Amim`) — the Dryad, Spell Breaker, Destroyer, Faerie Dragon. It refuses
// the ENEMY's spells and its own side's BUFFS (Bloodlust, Inner Fire…), but not a friendly HEAL —
// a Dryad is still a unit a Druid may keep alive.
const immuneFoe = unit({ owner: 1, team: 1, magicImmune: true });
const immuneAlly = unit({ owner: 0, team: 0, magicImmune: true, hp: 50 }); // hurt, so the Heal below is refused by nothing but immunity
CASES.push(
  ["Aslo", "air,ground,enemy", immuneFoe, "Immunetomagic", "no Slow on an enemy Dryad"],
  ["Ablo", "air,ground,friend,organic,self,neutral", immuneAlly, "Immunetomagic", "no Bloodlust on a friendly Spell Breaker"],
  ["Ainf", "air,ground,friend,neutral,self", immuneAlly, "Immunetomagic", "…nor Inner Fire"],
  ["Auhf", "air,ground,organic", immuneAlly, "Immunetomagic", "…nor Unholy Frenzy"],
  ["Alsh", "ground,friend,enemy,neutral", immuneAlly, "Immunetomagic", "…nor Lightning Shield"],
  ["Arej", "air,ground,friend,vuln,invu,self,organic,neutral", immuneAlly, null, "Rejuvenation lands"],
  ["Aabs", "player,vuln,invu", immuneAlly, "Immunetomagic", "Absorb Mana takes nothing from one (the live board)"],
  ["Ahea", "air,ground,friend,vuln,invu,self,organic,nonancient,neutral", immuneAlly, null, "…and so does a Priest's Heal"],
  // Off the field — swallowed, loaded, down a mine: no target for anybody's spell.
  ["Aslo", "air,ground,enemy", unit({ owner: 1, team: 1, devouredBy: 9 }), "", "no Slow on a unit in a Kodo's belly"],
  ["Ahea", "air,ground,friend", unit({ owner: 0, team: 0, hp: 50, devouredBy: 9 }), "", "…nor a Heal on one"],
  ["Aslo", "air,ground,enemy", unit({ owner: 1, team: 1, inMine: true }), "", "…nor a Slow on one down a mine"],
  // The dispels are exempt: a debuff placed before the immunity applied must be removable.
  ["Adis", "air,ground,ward,invu,vuln,tree", immuneFoe, null, "Dispel Magic still reaches it"],
  ["Aadm", "air,ground,ward,invu,vuln,tree", immuneAlly, null, "…and so does Abolish Magic"],
);

// Mana Burn (`AEmb`) — the rule `targs1` cannot state. Its flags are satisfied in full by a
// Footman, and the Demon Hunter still may not pick him: there is no mana bar to burn. The
// game ships the refusal written for this one ability — commandstrings.txt [Errors]
// `Cantmanaburn` = "Unable to cast Mana Burn on this target." An EMPTY pool is a different
// thing and stays legal, because a drained Sorceress is still a caster.
const MB = "air,ground,enemy,organic,nonancient,vuln,invu";
const foeCaster = unit({ owner: 1, team: 1, mana: 40, maxMana: 200 });
const foeDrained = unit({ owner: 1, team: 1, mana: 0, maxMana: 200 });
const foeFootman = unit({ owner: 1, team: 1, mana: 0, maxMana: 0 });
CASES.push(
  ["AEmb", MB, foeCaster, null, "burns an enemy Sorceress"],
  ["AEmb", MB, foeDrained, null, "…and one that is already empty"],
  ["AEmb", MB, foeFootman, "Cantmanaburn", "but not a Footman, who has no mana at all"],
);

// Invulnerability — `Notinvulnerable` = "That target is invulnerable." It is checked ahead of
// the flag list, so it answers for every ability alike rather than for the ones whose `targs1`
// happens to name it, and it is one-directional: a hostile spell is refused, a friendly one is
// not (the flags decide that half).
const invuFoe = unit({ owner: 1, team: 1, invulnerable: true });
const invuAlly = unit({ owner: 0, team: 0, invulnerable: true, hp: 40 }); // hurt, so the heal has work to do
CASES.push(
  ["AHtb", "air,ground,debris,enemy,neutral,organic", invuFoe, "Notinvulnerable", "no Storm Bolt on an invulnerable enemy"],
  ["AUfn", "ground,enemy,air,neutral,organic", invuFoe, "Notinvulnerable", "…nor a Frost Nova"],
  ["Ahea", "air,ground,friend,vuln,invu,self,organic,nonancient,neutral", invuAlly, null, "a friendly Heal still reaches one"],
);

let failed = 0;
for (const [code, targs, target, want, what] of CASES) {
  const flags = targs.split(",").map((s) => s.trim()).filter((s) => s && s !== "_");
  const got = world.targetError(caster, target, flags, code);
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${code}  ${what}\n        want ${want ?? "(allowed)"}, got ${got ?? "(allowed)"}`);
}

// The ATTACK half of the same rule (SimWorld.attackRefusal). issueAttack has always turned an
// attack on an invulnerable target down; what is checked here is that the refusal now has WORDS
// — and that only a deliberate Attack command hears them. A right-click is a smart order, and a
// smart click on something that cannot be attacked is simply not an attack.
const armed = (targets) => {
  const weapon = { enabled: true, targets, range: 90, ranged: false };
  return unit({ owner: 0, team: 0, abilities: [], baseSpeed: 270, uprooted: false, weapon, weapons: [weapon] });
};
const swinger = armed(["ground", "air", "structure"]);
// A unit with no weapon for the target's KIND: the Attack command (and a right-click) is refused
// with that kind's own line rather than turned into a walk at the ground under the target.
// `[hfoo] targs1 = ground,structure,debris,item,ward` (the Footman, no `air`) and the Flying
// Machine before Gyrocopter Bombs (`air` alone).
const footman = armed(["ground", "structure", "debris", "item", "ward"]);
const flyingMachine = armed(["air"]);
const ATTACK_CASES = [
  [swinger, invuFoe, true, "Notinvulnerable", "the Attack command on an invulnerable enemy says so"],
  [swinger, invuFoe, false, null, "a right-click on the same one says nothing"],
  [swinger, enemyGround, true, null, "and a vulnerable enemy is attacked as before"],
  [footman, enemyAir, true, "Noair", "a Footman's Attack on a Gryphon: Unable to target air units."],
  [footman, enemyAir, false, "Noair", "…and a right-click on it is refused the same way"],
  [footman, enemyGround, true, null, "…and it attacks a Grunt as before"],
  [flyingMachine, enemyGround, true, "Noground", "a Flying Machine's Attack on a Grunt: Unable to target ground units."],
  [flyingMachine, enemyBuilding, true, "Nostructure", "…on a building: Unable to target buildings."],
  [flyingMachine, enemyAir, true, null, "…and it attacks a Gryphon as before"],
];
for (const [attacker, target, commanded, want, what] of ATTACK_CASES) {
  const got = world.attackRefusal(attacker.id, target.id, commanded);
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  attack  ${what}\n        want ${want ?? "(allowed)"}, got ${got ?? "(allowed)"}`);
}

// An AREA ability's allegiance (SimWorld.allegianceAdmits) — what `alliesInArea` asks. Extreme
// Candy War's Boots of Haste are the stock Scroll of Speed (`AIsa`) with Targets Allowed = `self`:
// the Hero alone, never the allies around it.
const ALLEGIANCE_CASES = [
  [caster, "self", true, "a self-only area reaches its caster"],
  [allyGround, "self", false, "…and nobody else"],
  [allyGround, "air,ground,friend,self,vuln,invu,nonsapper", true, "the stock Scroll of Speed reaches an ally"],
  [caster, "air,ground,friend", true, "an ally word keeps the caster in its own area"],
  [allyGround, "air,ground", true, "no allegiance word restricts nothing"],
  [caster, "air,ground,enemy", false, "an enemy-only area leaves its caster out"],
];
for (const [target, flags, want, what] of ALLEGIANCE_CASES) {
  const got = world.allegianceAdmits(caster, target, flags.split(","));
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  area  ${what}\n        want ${want}, got ${got}`);
}

// "Aimed at a tree" is `tree` with no unit kind beside it (targeting.ts aimsAtTree). The rows are
// AbilityData.slk's own `targs1`. Asked as "mentions tree", every Dispel Magic, Flame Strike and
// Earthquake was refused on open ground with "Must target a tree." (Test of Balance, and stock).
const { aimsAtTree } = require(join(REPO, ".sim-build", "src", "sim", "targeting.js"));
const TREE_CASES = [
  ["War Club [Agra]", "tree", true],
  ["Sentinel [Aesn]", "tree,vuln,invu", true],
  ["War Club alternate [Awh2]", "tree,vuln,invu,alive,dead", true],
  ["Dispel Magic [Adis]", "air,ground,ward,invu,vuln,tree", false],
  ["Flame Strike [AHfs]", "ground,enemy,neutral,friend,structure,self,tree,debris", false],
  ["Earthquake [AOeq]", "ground,structure,debris,tree", false],
  ["Purge [Aprg]", "air,ground,ward,vuln,invu,tree", false],
  ["Storm Bolt [AHtb]", "air,ground,enemy,neutral,organic", false],
];
for (const [what, targs, want] of TREE_CASES) {
  const got = aimsAtTree(targs.split(","));
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  tree  ${what} ${want ? "must be aimed at a tree" : "is not a tree spell"}`);
}

const total = CASES.length + ATTACK_CASES.length + ALLEGIANCE_CASES.length + TREE_CASES.length;
console.log(`\n${total - failed}/${total} passed`);
process.exit(failed ? 1 : 0);
