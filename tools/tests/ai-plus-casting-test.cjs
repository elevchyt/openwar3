// Headless check of the Computer+ CASTER's two decisions that are not pure arithmetic
// (src/ai/plus/casting.ts): which HALF of a polarity spell a target is, and whether this fight
// is worth offensive mana at all.
//
// Both were reported behaviours rather than theory:
//
//   1. *"the Undead AI must use the Death Coil both for damage but also for restoring health on
//      friendly/allied undead units"* and *"the Human AI must use the paladin's Holy Light on
//      allied players' units as well"*. Neither worked, and for one reason: `friendlySpell` reads
//      the `targs1` flags and **neither row carries an allegiance flag** — the engine hardcodes
//      the rule instead (`POLARITY_SPELLS`, sim/spells.ts). So both spells were pooled against
//      the ENEMY list alone and neither had a healing half at all.
//   2. *"lower the chances of casting nuke-type/offensive spells … it feels like the AI is
//      spending too much mana on small creep camps"*.
//
// Driven through `PlusCaster.pass` with a stub world, because what is being pinned is the POOL
// and the roll — neither of which is visible from the pure functions.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { PlusCaster } = require(join(REPO, ".sim-build", "src", "ai", "plus", "casting.js"));
const { PLUS_EASY, PLUS_NORMAL, PLUS_INSANE } = require(join(REPO, ".sim-build", "src", "ai", "plus", "profile.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

// The two mirror rows. `castRange` and the ranks are the game's; what matters here is that both
// are `target: "unit"` with no allegiance flag in `targetFlags`, which is the fact that broke
// them (`friendlySpell` answers false for both).
const lvl = (o = {}) => ({ area: 0, castRange: 800, cost: 0, duration: 0, heroDuration: 0, data: [200, NaN], buffs: [], summon: "", ...o });
const ABILS = {
  // ABOLISH MAGIC, with its real row: `[Aadm] targs1` "air,ground,ward,vuln,invu,tree", `Rng1`
  // 500, `DataB1` 300 "Summoned Unit Damage" — and an AUTOCAST, which is why the ladder never
  // presses it by hand and why its smart autocast leaves summons alone.
  Aadm: { code: "Aadm", target: "unit", autocast: true, targetFlags: ["air", "ground", "ward", "vuln", "invu", "tree"], levelData: [lvl({ castRange: 500, data: [0, 300] })] },
  AHhb: { code: "AHhb", target: "unit", autocast: false, targetFlags: ["air", "ground", "organic", "notself", "vuln", "invu", "nonancient"], levelData: [lvl()] },
  AUdc: { code: "AUdc", target: "unit", autocast: false, targetFlags: ["air", "ground", "organic", "notself", "vuln", "invu", "nonancient"], levelData: [lvl()] },
  // A plain single-target nuke, for the mana gate: Storm Bolt is a `disable`, Frost Nova a `nuke`.
  // THUNDER CLAP, its real rank-1 row: `[AHtc] targs1` "ground,neutral,organic", `Area1` 300,
  // `Cost1` 90, `Dur1` 5 / `HeroDur1` 3, `DataA1` 60 damage (Units\AbilityData.slk).
  AHtc: { code: "AHtc", target: "none", autocast: false, targetFlags: ["ground", "neutral", "organic"], levelData: [lvl({ area: 300, castRange: 0, cost: 90, duration: 5, heroDuration: 3, data: [60, 0], buffs: ["BHtc"] })] },
  AHtb: { code: "AHtb", target: "unit", autocast: false, targetFlags: ["air", "ground", "enemy", "organic", "vuln", "invu"], levelData: [lvl({ duration: 5, heroDuration: 1.5 })] },
  // CHAIN LIGHTNING, the Far Seer's nuke: `[AOcl] targs1` "air,ground,enemy,organic,vuln",
  // `Rng1` 700, `Cost1` 120, `Cool1` 9. Never spent on creeps (plus/casting.ts `NO_CREEP_SPELLS`).
  AOcl: { code: "AOcl", target: "unit", autocast: false, targetFlags: ["air", "ground", "enemy", "organic", "vuln"], levelData: [lvl({ castRange: 700, cost: 120 })] },
  // Unholy Frenzy — a BUFF whose row names no allegiance at all (`[Auhf] targs1` =
  // "air,ground,organic"), which is the whole of the reported bug: with the flags silent the
  // pool fell through to the enemy list and a Necromancer hasted the other player's army.
  Auhf: { code: "Auhf", target: "unit", autocast: false, targetFlags: ["air", "ground", "organic"], levelData: [lvl({ castRange: 500, duration: 45 })] },
  // Purge — `[Aprg] targs1` names no allegiance either, and it is a `disable` (its slow is
  // real), so its only gate was the target search: 75 mana at whatever stood nearest.
  Aprg: { code: "Aprg", target: "unit", autocast: false, targetFlags: ["air", "ground", "ward", "vuln", "invu", "tree"], levelData: [lvl({ castRange: 700, duration: 15 })] },
  // Dispel Magic — the AREA one, and the code Disenchant (`Adcn`) shares. Its handler clears
  // every unit inside the circle without asking allegiance, which is why the AI aims it at both
  // sides. `[Adis] Area1` 200, `Rng1` 600.
  Adis: { code: "Adis", target: "point", autocast: false, targetFlags: ["air", "ground", "ward", "invu", "vuln", "tree"], levelData: [lvl({ area: 200, castRange: 600 })] },
  // THE TWO WAVES, with their real rows — because the whole point of the section below is that
  // their Data columns are numbered DIFFERENTLY and reading one family's order off the other is
  // what silenced Impale. `Units\AbilityData.slk`, rank 1:
  //   [AOsh] Area1 125  Rng1 700  DataA 75 (damage)  DataB 900 (max damage)  DataC 800 (distance)
  //   [AUim] Area1 250  Rng1 700  DataA 600 (distance)  DataB 0.3 (wave time)  DataC 75 (damage)
  AOsh: { code: "AOsh", target: "point", autocast: false, targetFlags: ["ground", "structure"], levelData: [lvl({ area: 125, castRange: 700, data: [75, 900, 800] })] },
  AUim: { code: "AUim", target: "point", autocast: false, targetFlags: ["ground", "enemy", "neutral", "organic"], levelData: [lvl({ area: 250, castRange: 700, duration: 2, heroDuration: 2, data: [600, 0.3, 75] })] },
  // MANA BURN, with its real row: `[AEmb] targs1` "air,ground,enemy,neutral", `Rng1` 300,
  // `Cost1` 60, `Cool1` 7 and `DataA1` 50 — the rank a Demon Hunter has from hero level 1.
  AEmb: { code: "AEmb", target: "unit", autocast: false, targetFlags: ["air", "ground", "enemy", "neutral"], levelData: [lvl({ castRange: 300, cost: 60, data: [50, 0.25, 1] })] },
  // SUMMON WATER ELEMENTAL, with its real row — and every field of it matters here.
  // `Units\AbilityData.slk [AHwe]`: `targs1` "_" (no target at all), `Cost1` 125, `Cool1` 20,
  // `Dur1` 60, `UnitID1` hwat … and **`Area1` 200**, which is NOT an area of effect. It is the
  // radius the elemental is placed in around its caster. Reading it as one made the summon ask
  // for a QUORUM of two enemy bodies within 200 units of the Archmage — see `pickSpot`.
  // FORCE OF NATURE, with its real row. `Units\AbilityData.slk [AEfn]`: `targs1` **"tree"** and
  // nothing else, `Rng1` 800 to a spot, `Area1` 150/225/300 around it, `DataA` 2/3/4 trees
  // felled there with a Treant (`UnitID1` efon) standing in each hole, `Cost1` 100, `Dur1` 60.
  AEfn: { code: "AEfn", target: "point", autocast: false, targetFlags: ["tree"], levelData: [lvl({ area: 150, castRange: 800, cost: 100, duration: 60, heroDuration: 60, buffs: ["BEfn"], summon: "efon", data: [2, NaN] })] },
  AHwe: { code: "AHwe", target: "none", autocast: false, targetFlags: [], levelData: [lvl({ area: 200, castRange: 0, cost: 125, duration: 60, heroDuration: 60, buffs: ["BHwe"], summon: "hwat" })] },
  // MIRROR IMAGE, with its real row. `Units\AbilityData.slk [AOmi]`: `targs1` "_", `Cost1` 100,
  // **`Cool1` 3** against a **`Dur1` 60**, `Area1` 1000, `Rng1` 128, `DataA` 1/2/3 images —
  // and `BuffID1` `BOmi`, which is NOT a state the caster carries: it is the effect an image
  // POPS with. So `buffFree` sees nothing here, which is why the rung needed its own gate.
  // DEVOUR MAGIC, with its real row: `[Advm] targs1` "air,ground,ward,invu,vuln,tree" (no
  // allegiance), `Area1` 200, `Rng1` 600, `Cool1` 7, no mana. A dispel that feeds the Destroyer.
  Advm: { code: "Advm", target: "point", autocast: false, targetFlags: ["air", "ground", "ward", "invu", "vuln", "tree"], levelData: [lvl({ area: 200, castRange: 600, data: [50, 75, 0, 0, 160, 1] })] },
  // ABSORB MANA, with its real row: `[Aabs] targs1` "player,vuln,invu", `Rng1` 900, free.
  Aabs: { code: "Aabs", target: "unit", autocast: false, targetFlags: ["player", "vuln", "invu"], levelData: [lvl({ castRange: 900, data: [0, 99999] })] },
  // DESTROYER FORM, with its real row: `[Aave]` no target, `Cast1` 1, `Dur1` 1.1, `DataA1` uobs,
  // `UnitID1` ubsp. Its price and its research are `castUseError`'s, answered yes by the stub.
  Aave: { code: "Aave", target: "none", autocast: false, targetFlags: [], levelData: [lvl({ castTime: 1, duration: 1.1, dataStr: ["uobs"], summon: "ubsp", data: [NaN, 31, 1, 0, 8] })] },
  // STONE FORM, with its real row: `[Astn]` no target, `Cast1` 0.7, `Dur1` 0.5, `Cool1` 30,
  // `DataA1` ugar, `UnitID1` ugrm, DataB..E 7 / 0.5 / 0.5 / 8.
  Astn: { code: "Astn", target: "none", autocast: false, unOrder: "unstoneform", targetFlags: [], levelData: [lvl({ castTime: 0.7, duration: 0.5, cooldown: 30, dataStr: ["ugar"], summon: "ugrm", data: [NaN, 7, 0.5, 0.5, 8] })] },
  // CANNIBALIZE, SIPHON MANA and HEX — the three buttons the hero pairings and the Ghoul report
  // turned on (plus/casting.ts `CANNIBALIZE_HP`, `SIPHON_MANA`, `HEX_HERO_FIRST`). Real rows:
  // `[Acan]` no target (it finds its own corpse), `[AHdr]` "air,ground,organic,notself" `Rng1`
  // 600 `Dur1` 6, DataB 15 drained / DataE 30 given; `[AOhx]` an enemy unit, `Dur1` 7 /
  // `HeroDur1` 3.
  // `[Ahrl]` Harvest Lumber — the Ghoul's chop, a unit-target row the caster used to derive as a
  // spell and throw at the creep the Ghoul was swinging at.
  Ahrl: { code: "Ahrl", target: "unit", autocast: false, targetFlags: ["tree"], levelData: [lvl({ castRange: 128, duration: 1 })] },
  Acan: { code: "Acan", target: "none", autocast: false, targetFlags: ["dead"], levelData: [lvl({ duration: 15 })] },
  AHdr: { code: "AHdr", target: "unit", autocast: false, targetFlags: ["air", "ground", "organic", "notself"], levelData: [lvl({ castRange: 600, duration: 6, cost: 10, data: [0, 15, 0, 0, 30] })] },
  AOhx: { code: "AOhx", target: "unit", autocast: false, targetFlags: ["air", "ground", "enemy", "neutral", "organic"], levelData: [lvl({ castRange: 800, duration: 7, heroDuration: 3, cost: 70 })] },
  // THE DRUID OF THE CLAW's three, with their real rows (`Units\AbilityData.slk`):
  //   [Abrf] targs1 "_", Cost1 25, Dur1 1.45 (the morph), DataA1 edoc — Bear Form
  //   [Aroa] targs1 "air,ground,friend,self", Cost1 100, Dur1 45, Area1 500, DataA1 0.25 — Roar
  //   [Arej] targs1 "air,ground,friend,vuln,invu,self,organic,neutral", Cost1 125, Rng1 400,
  //          Dur1 12, DataA1 400 — Rejuvenation
  Abrf: { code: "Abrf", target: "none", autocast: false, targetFlags: [], levelData: [lvl({ cost: 25, duration: 1.45, castRange: 0, dataStr: ["edoc"] })] },
  Aroa: { code: "Aroa", target: "none", autocast: false, targetFlags: ["air", "ground", "friend", "self"], levelData: [lvl({ area: 500, castRange: 0, cost: 100, duration: 45, heroDuration: 45, buffs: ["Broa"], data: [0.25, 0] })] },
  Arej: { code: "Arej", target: "unit", autocast: false, targetFlags: ["air", "ground", "friend", "vuln", "invu", "self", "organic", "neutral"], levelData: [lvl({ castRange: 400, cost: 125, duration: 12, heroDuration: 12, buffs: ["Brej"], data: [400, 0] })] },
  // THE BREWMASTER'S PAIR, with their real rows (`Units\AbilityData.slk`, rank 1):
  //   [ANdh] targs1 "air,ground,enemy,organic,neutral", Cost1 70, Cool1 12, Rng1 550, Area1 200,
  //          Dur1 12 / HeroDur1 5 — Drunken Haze
  //   [ANbf] targs1 "ground,air,structure", Cost1 75, Cool1 10, Rng1 375, Area1 125,
  //          DataA 65, DataB 480, DataC 375 (distance), DataE 5 (the ignite) — Breath of Fire
  ANdh: { code: "ANdh", target: "unit", autocast: false, targetFlags: ["air", "ground", "enemy", "organic", "neutral"], levelData: [lvl({ area: 200, castRange: 550, cost: 70, duration: 12, heroDuration: 5, buffs: ["BNdh"], data: [0, 0.45, 0.15] })] },
  ANbf: { code: "ANbf", target: "point", autocast: false, targetFlags: ["ground", "air", "structure"], levelData: [lvl({ area: 125, castRange: 375, cost: 75, duration: 5, heroDuration: 5, buffs: ["BNbf"], data: [65, 480, 375, 300, 5] })] },
  // THE PRIEST'S PAIR, with their real rows (`Units\AbilityData.slk`, rank 1) — both AUTOCASTS,
  // and the game's toggle is one-at-a-time, so a Priest holds one of them on:
  //   [Ahea] targs1 "air,ground,friend,vuln,invu,self,organic,nonancient,neutral", Cost1 5,
  //          Rng1 250, Dur1 0, DataA1 25 — Heal
  //   [Ainf] targs1 "air,ground,friend,neutral,self", Cost1 35, Rng1 500, Dur1 60, BuffID1 Binf
  //          — Inner Fire
  Ahea: { code: "Ahea", target: "unit", autocast: true, targetFlags: ["air", "ground", "friend", "vuln", "invu", "self", "organic", "nonancient", "neutral"], levelData: [lvl({ castRange: 250, cost: 5, data: [25, 0], buffs: ["Bhea"] })] },
  Ainf: { code: "Ainf", target: "unit", autocast: true, targetFlags: ["air", "ground", "friend", "neutral", "self"], levelData: [lvl({ castRange: 500, cost: 35, duration: 60, heroDuration: 60, buffs: ["Binf"], data: [0.1, 0] })] },
  // FROST ARROWS on the Sea Witch, with its real row: `ANfa,AHca,Sea Witch - Frost Arrows`
  // (`Units\AbilityData.slk`) — the ROW is `ANfa` and the CODE is `AHca`, which is the whole of
  // issue #377: the players-only rule was keyed on the alias and matched nothing.
  ANfa: { code: "AHca", target: "unit", autocast: true, targetFlags: ["air", "ground", "enemy", "neutral"], levelData: [lvl({ castRange: 700, cost: 10 })] },
  AOmi: { code: "AOmi", target: "none", autocast: false, targetFlags: [], levelData: [lvl({ area: 1000, castRange: 128, cost: 100, duration: 60, heroDuration: 60, buffs: ["BOmi"], data: [1, 0, 2, 0.5] })] },
};

let nextId = 1;
const unit = (o = {}) => ({
  id: nextId++, owner: 0, x: 0, y: 0, radius: 16, hp: 1000, maxHp: 1000, mana: 300, maxMana: 300,
  isHero: false, isPeon: false, isCreep: false, isSummon: false, isIllusion: false, building: null,
  paused: false, stunned: false, silenced: false, morphT: 0, order: "", constructing: false,
  repair: false, immolation: false, altModel: false, altFormLeft: 0, cloaked: false, level: 1,
  race: "human", weapon: null, weapons: [], abilities: [], buffs: [], inventory: [], speed: 270,
  // `team` is how the sim's own area effects tell the sides apart, and what `worthDispelling`
  // asks of a buff's SOURCE; seat 2 is our ally, so it shares ours. `summonLeft` > 0 is the
  // sim's own test for "a Purge would destroy this" (`Aprg` in sim/spells.ts).
  team: o.owner === 1 ? 1 : 0, summonLeft: 0,
  targetId: 0, illusionOf: 0, ...o,
});
const caster = (o = {}) => unit({ isHero: true, abilities: [{ id: o.abilId ?? "AHhb", code: o.abilId ?? "AHhb", level: 1, cooldownLeft: 0, autocastOn: false }], ...o });

/**
 * Drive one caster pass and report the `cast` command it produced.
 *
 * `castError` is the sim's own door and this stub answers it the way the sim does — including
 * the polarity rule, which is the whole point: a Paladin may touch a friendly LIVING unit or an
 * enemy UNDEAD one, and a Death Knight the mirror of that.
 */
function cast(units, profile = PLUS_INSANE, opts = {}) {
  const orders = [];
  const POLARITY = { AHhb: false, AUdc: true }; // healsUndead
  const world = {
    units: new Map(units.map((u) => [u.id, u])),
    // The sim's own signature, PADDING included: `nearestTrees` hands back the nearest `limit`
    // trees whether or not they are inside `maxDist`, which is why every caller re-filters by
    // distance (`SimWorld.fellTrees` does, and so must `treeSpot`).
    nearestTrees: (x, y, maxDist, limit) => (opts.trees ?? [])
      .map((t, i) => ({ id: i + 1, x: t.x, y: t.y, lumber: 100, hp: 50, blockRadius: 64 }))
      .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))
      .slice(0, Math.max(1, limit)),
    techMeets: () => true,
    unitMeets: () => true,
    castUseError: () => null,
    targsAdmit: () => true,
    castError: (casterId, code, targetId) => {
      // A POINT cast carries no target id — `pickSpot` passes 0 and an (x, y). Nothing in the
      // stub's rules is about where the ground is, so the only answer it can give is yes.
      if (!targetId) return null;
      const t = units.find((u) => u.id === targetId);
      if (!t) return "notarget";
      // The sim's own mana-pool target rule (TARGET_RULES, sim/targetRules.ts): "Unable to cast Mana Burn on
      // this target." is what a Footman gets — a pool of zero is the test, not an empty one.
      if (code === "AEmb" && t.maxMana <= 0) return "Cantmanaburn";
      const healsUndead = POLARITY[code];
      if (healsUndead === undefined) {
        // The sim's own rule (`targetAllowed`): a row that names no allegiance flag allows ANY
        // allegiance — which is exactly why a flagless buff could be cast at the enemy at all.
        const F = new Set((ABILS[code]?.targetFlags ?? []).map((f) => f.toLowerCase()));
        if (!F.has("enemy") && !F.has("friend")) return null;
        if (F.has("friend") && !F.has("enemy")) return t.owner === 1 ? "mustargetfriendly" : null;
        return t.owner === 0 ? "mustargetenemy" : null;
      }
      const undead = t.race === "undead";
      const friendly = t.owner === 0 || t.owner === 2; // 2 is our ally — see `allied` below
      if (friendly ? undead !== healsUndead : undead === healsUndead) return "polarity";
      // A heal with nothing to heal is refused, never wasted — WC3's own `HPmaxed`.
      if (friendly && t.hp >= t.maxHp) return "HPmaxed";
      return null;
    },
  };
  const rolls = opts.rolls ? [...opts.rolls] : null;
  const c = new PlusCaster({
    world, player: 0,
    def: (id) => ABILS[id],
    hostile: (u) => u.owner === 1,
    allied: (u) => u.owner === 2,
    order: (cmd) => {
      orders.push(cmd);
      // What `issueCast` leaves on the unit at once — the body only changes when it fires.
      if (opts.pending && cmd.c === "cast") { const u = units.find((x) => x.id === cmd.unitId); if (u) u.pendingCast = { code: cmd.code, fired: false }; }
      return true;
    },
  }, profile, () => (rolls && rolls.length ? rolls.shift() : (opts.roll ?? 0)));
  // `opts.passes` is for the REACTION DELAY alone (`PlusProfile.castDelay`): the fight is first
  // seen on the pass that starts it, so a difficulty that waits two and a half seconds cannot
  // cast on the pass that noticed. Ten seconds apart, and only the LAST pass's decision is
  // reported — one caster presses at most one button a pass.
  const t0 = opts.now ?? 100;
  for (let i = 0; i < (opts.passes ?? 1); i++) {
    if (i > 0) orders.length = 0;
    c.pass(t0 + i * 10, { holdsPortal: () => false, home: { x: 0, y: 0 }, campLeft: opts.camp, campKey: opts.campKey, creepAim: opts.creepAim });
  }
  if (opts.all) return orders.filter((o) => o.c === "cast");
  return orders.find((o) => o.c === "cast") ?? null;
}

// ==========================================================================================
console.log("\n-- Holy Light and Death Coil are two spells on one button ---------------------");
// ==========================================================================================
{
  // THE HEALING HALF, which did not exist. A Paladin beside a hurt Footman of his own.
  const p = caster({ abilId: "AHhb" });
  const hurt = unit({ hp: 400, x: 200 });
  const cmd = cast([p, hurt]);
  check("a Paladin heals his own hurt Footman", cmd && cmd.code, "AHhb");
  check("…aimed at it", cmd && cmd.targetId, hurt.id);
}
{
  // …AND AN ALLY'S. `castError` never minded — the polarity rule asks about allegiance, not
  // ownership — so the only thing that stopped it was the caster's own pool.
  const p = caster({ abilId: "AHhb" });
  const ally = unit({ owner: 2, hp: 400, x: 200 });
  const cmd = cast([p, ally]);
  check("…and an ALLIED player's hurt Footman too", cmd && cmd.targetId, ally.id);
}
{
  // HEROES FIRST. `bodyValue` prices a healthy hero at barely more than a soldier — the
  // anti-chase rule — and read as-is that says heal the Footman before your own Archmage.
  const p = caster({ abilId: "AHhb", x: -200 });
  // A Footman, so `maxMana` 0 — the ladder prices anything with a mana bar as a CASTER (2.5)
  // and that is a different comparison from the one being pinned here.
  const soldier = unit({ hp: 400, maxMana: 0, x: 200 });
  const mage = unit({ hp: 450, maxHp: 1000, isHero: true, x: 100 });
  const cmd = cast([p, soldier, mage]);
  check("…and the HERO before the soldier at the same sort of health", cmd && cmd.targetId, mage.id);
}
{
  // The SMITING half still works, and it is still the enemy Undead only.
  const p = caster({ abilId: "AHhb" });
  const ghoul = unit({ owner: 1, race: "undead", hp: 300, x: 200 });
  const cmd = cast([p, ghoul]);
  check("…and it still smites an enemy Ghoul", cmd && cmd.targetId, ghoul.id);
}
{
  // A COPY IS NOT SOMEBODY TO HEAL: it deals no damage, arrives whole and is meant to die.
  const p = caster({ abilId: "AHhb" });
  const copy = unit({ hp: 400, x: 200, isIllusion: true });
  check("…and never an illusion of one", cast([p, copy]), null);
}

// --- Death Coil, the mirror ---------------------------------------------------------------
{
  // THE 30% BAR, the developer's own number. `AUdc`'s other half is the undead's opening nuke,
  // so a coil poured into a scratch is a burst that was going to finish something.
  const dk = caster({ abilId: "AUdc", race: "undead" });
  const ghoul = unit({ race: "undead", hp: 250, x: 200 }); // a quarter — under COIL_HEAL_HP
  const cmd = cast([dk, ghoul]);
  check("a Death Knight coils a friendly Ghoul at a quarter health", cmd && cmd.targetId, ghoul.id);
}
{
  const dk = caster({ abilId: "AUdc", race: "undead" });
  const scratched = unit({ race: "undead", hp: 600, x: 200 }); // 60% — hurt, but not 30%
  check("…and not one at 60%, which an ordinary heal would take", cast([dk, scratched]), null);
}
{
  // …and an ALLIED undead player's, for the same reason a Paladin reaches an ally's Footman.
  const dk = caster({ abilId: "AUdc", race: "undead" });
  const ally = unit({ owner: 2, race: "undead", hp: 250, x: 200 });
  check("…an ally's Ghoul counts", cast([dk, ally]) && cast([dk, ally]).targetId, ally.id);
}
{
  // THE HEAL OUTBIDS THE NUKE. Both halves are legal here and the two are scored on different
  // ladders, so without `POLARITY_HEAL_FIRST` the coil goes into the enemy standing in front.
  const dk = caster({ abilId: "AUdc", race: "undead" });
  const dying = unit({ race: "undead", hp: 200, x: 200 });
  const foe = unit({ owner: 1, hp: 400, x: -200 });
  const cmd = cast([dk, dying, foe]);
  check("a body worth saving outbids a body worth hurting", cmd && cmd.targetId, dying.id);
}
{
  // NEVER A SUMMON. Reported: the Death Knight coiling its own Skeleton Warriors back up — a
  // raised Skeleton is undead, friendly and hurt, and it is leaving on its own clock anyway.
  const dk = caster({ abilId: "AUdc", race: "undead" });
  const skeleton = unit({ race: "undead", hp: 100, x: 200, isSummon: true, summonLeft: 30 });
  check("a Death Knight never coils a friendly SUMMON back up", cast([dk, skeleton]), null);
  // …nor anything else on a timed life (`UnitApplyTimedLife` — a clock without `isSummon`).
  const timed = unit({ race: "undead", hp: 100, x: 200, summonLeft: 20 });
  check("…nor a friendly unit on a timed life", cast([dk, timed]), null);
  // …and with a summon AND a real body both dying, the coil goes to the body.
  const ghoul = unit({ race: "undead", hp: 250, x: 300 });
  const cmd = cast([dk, skeleton, ghoul]);
  check("…the Ghoul beside it is coiled instead", cmd && cmd.targetId, ghoul.id);
  // …and the NUKE half still reaches an enemy summon: it is only healing one that is wasted.
  const foeSummon = unit({ owner: 1, hp: 400, x: 200, isSummon: true, summonLeft: 30 });
  const hit = cast([dk, foeSummon]);
  check("…while an enemy summon may still be coiled for damage", hit && hit.targetId, foeSummon.id);
}
{
  // …and with nobody to save, it is a nuke as it always was.
  const dk = caster({ abilId: "AUdc", race: "undead" });
  const foe = unit({ owner: 1, hp: 400, x: 200 });
  const cmd = cast([dk, foe]);
  check("…and it still burns an enemy living unit", cmd && cmd.targetId, foe.id);
}

// ==========================================================================================
console.log("\n-- a fight has to be worth the mana ------------------------------------------");
// ==========================================================================================

// The roll is made ONCE PER ENGAGEMENT (`worthTheMana`), and a roll at or above the chance is a
// refusal. Against a small creep camp the chance is CREEP_SPELL_SMALL (0.25).
{
  const mk = () => caster({ abilId: "AHtb" });
  const creeps = () => [unit({ owner: 1, isCreep: true, x: 200 }), unit({ owner: 1, isCreep: true, x: 250 })];
  check("two creeps and an unlucky roll: the hammer stays on the belt",
    cast([mk(), ...creeps()], PLUS_INSANE, { roll: 0.9 }), null);
  const cmd = cast([mk(), ...creeps()], PLUS_INSANE, { roll: 0.1 });
  check("…and a lucky one spends it", cmd && cmd.code, "AHtb");
}
{
  // A BIG camp is worth it far more often — CREEP_SPELL_BIG (0.7) from four bodies up.
  const big = [1, 2, 3, 4, 5].map((i) => unit({ owner: 1, isCreep: true, x: 150 + 20 * i }));
  const cmd = cast([caster({ abilId: "AHtb" }), ...big], PLUS_INSANE, { roll: 0.5 });
  check("a five-body camp is worth it at a roll a small one is not", cmd && cmd.code, "AHtb");
}
{
  // AGAINST A PLAYER IT IS ALWAYS YES: a spell held back in the fight that decides the game is
  // wasted far more expensively than one thrown at a Gnoll.
  const cmd = cast([caster({ abilId: "AHtb" }), unit({ owner: 1, x: 200 })], PLUS_INSANE, { roll: 0.99 });
  check("…and against a player's soldier the roll never matters", cmd && cmd.code, "AHtb");
}
{
  // DEATH COIL NEEDS THE RULE STATED TWICE. The card is graded `heal` and a heal is never held
  // back, so the gate in `ready` cannot see it — the same test is applied to its nuke half in
  // `pickTarget`, or the one nuke the report named first is the one the rule misses.
  const dk = caster({ abilId: "AUdc", race: "undead" });
  const creeps = [unit({ owner: 1, isCreep: true, x: 200 }), unit({ owner: 1, isCreep: true, x: 250 })];
  check("Death Coil's nuke half is gated like every other nuke",
    cast([dk, ...creeps], PLUS_INSANE, { roll: 0.9 }), null);
  // …and its HEALING half is not: a heal is an answer to something that has already happened.
  const dk2 = caster({ abilId: "AUdc", race: "undead" });
  const dying = unit({ race: "undead", hp: 200, x: 200 });
  const cmd = cast([dk2, dying, ...creeps.map((c) => unit({ ...c, id: nextId++ }))], PLUS_INSANE, { roll: 0.9 });
  check("…and its healing half is never held back", cmd && cmd.targetId, dying.id);
}
{
  // A HEAL is never gated either, on the ordinary polarity spell.
  const p = caster({ abilId: "AHhb" });
  const hurt = unit({ hp: 400, x: 200 });
  const cmd = cast([p, hurt, unit({ owner: 1, isCreep: true, x: 250 })], PLUS_NORMAL, { roll: 0.99 });
  check("Holy Light is not held back by the mana gate", cmd && cmd.targetId, hurt.id);
}

{
  // CHAIN LIGHTNING IS NEVER SPENT ON CREEPS — the developer's "we must disable its usage against
  // creep camps". Not a roll: a five-body camp and the luckiest roll there is still say no…
  const big = () => [1, 2, 3, 4, 5].map((i) => unit({ owner: 1, isCreep: true, x: 150 + 20 * i }));
  check("Chain Lightning is never thrown into a creep camp",
    cast([caster({ abilId: "AOcl", race: "orc" }), ...big()], PLUS_INSANE, { roll: 0 }), null);
  // …and a player's army walking into the same camp turns it back on, that pass.
  const cmd = cast([caster({ abilId: "AOcl", race: "orc" }), ...big(), unit({ owner: 1, x: 300 })], PLUS_INSANE, { roll: 0 });
  check("…but it is the moment a player's army is in reach", cmd && cmd.code, "AOcl");
  // …and a scout's worker is not a player fight, exactly as `worthTheMana` reads it.
  check("…and a scouting worker does not count as one",
    cast([caster({ abilId: "AOcl", race: "orc" }), ...big(), unit({ owner: 1, isPeon: true, x: 300 })], PLUS_INSANE, { roll: 0 }), null);
}

// ==========================================================================================
console.log("\n-- a beneficial spell with no allegiance flag still goes on OUR side ----------");
// ==========================================================================================
// Reported: *"the Computer+ AI seems to like to cast Unholy Frenzy on enemy units"*. `[Auhf]
// targs1` is "air,ground,organic" — no allegiance flag — so `friendlySpell` answered false and
// the pool was the enemy list. What settles it when the data does not is the ROLE (`friendlyAim`).
{
  const n = caster({ abilId: "Auhf", race: "undead" });
  const ghoul = unit({ x: 200 });
  const foe = unit({ owner: 1, x: -200 }); // …and a fight, since a buff is pre-fight, not idle
  const cmd = cast([n, ghoul, foe]);
  check("Unholy Frenzy goes on our own Ghoul", cmd && cmd.code, "Auhf");
  check("…aimed at it, and never at the enemy", cmd && cmd.targetId, ghoul.id);
}
{
  // …and never on a map script's helper: Test of Balance's Smoke Bomb is held by an unseen,
  // invulnerable, zero-collision `h00Q` of an ally's, which wore the frenzy over bare snow.
  const n = caster({ abilId: "Auhf", race: "undead" });
  const helper = unit({ owner: 2, x: 100, invulnerable: true, noBody: true });
  const foe = unit({ owner: 1, x: 300 });
  const cmd = cast([n, helper, foe]);
  check("a script's helper unit is never buffed", cmd && cmd.targetId === helper.id, null);
}
{
  const n = caster({ abilId: "Auhf", race: "undead" });
  const ally = unit({ owner: 2, x: 200 });
  const cmd = cast([n, ally, unit({ owner: 1, x: -200 })]);
  check("…an ALLY's unit counts as ours", cmd && cmd.targetId, ally.id);
}
{
  // …and with nobody of ours to buff, nothing is cast at all — which is the bug, stated the
  // other way round: the enemy in front of it is not a target for this button.
  const n = caster({ abilId: "Auhf", race: "undead" });
  check("…and with only enemies in reach it is not pressed", cast([n, unit({ owner: 1, x: 200 })]), null);
}

// ==========================================================================================
console.log("\n-- a Purge is spent on what a Purge does -------------------------------------");
// ==========================================================================================
// Reported: *"only use Purge against enemy Summoned units and enemy units that have positive
// buffs/effects"*. Both halves are read off the sim's own handler — `summonLeft > 0` is what it
// destroys, and a buff hung by the target's OWN side is what it strips (`worthDispelling`).
const shaman = () => unit({ owner: 1, x: -400 }); // whoever hung the buff, still standing
const theirBuff = (src) => ({ kind: "haste", group: "bloodlust", timeLeft: 45, sourceId: src.id, buffId: "Bblo" });
{
  const s = caster({ abilId: "Aprg" });
  check("a plain enemy soldier with nothing on it is not purged",
    cast([s, unit({ owner: 1, x: 200 })]), null);
}
{
  const s = caster({ abilId: "Aprg" });
  const wolf = unit({ owner: 1, x: 200, summonLeft: 30, isSummon: true });
  const cmd = cast([s, wolf, unit({ owner: 1, x: 250 })]);
  check("…a SUMMON is, because the purge deletes it", cmd && cmd.targetId, wolf.id);
}
{
  const s = caster({ abilId: "Aprg" });
  const src = shaman();
  const lusted = unit({ owner: 1, x: 200, buffs: [theirBuff(src)] });
  const cmd = cast([s, lusted, src, unit({ owner: 1, x: 250 })]);
  check("…and so is one their own side has Bloodlusted", cmd && cmd.targetId, lusted.id);
}
{
  // A buff WE hung is not a reason to purge: stripping it is doing their dispelling for them.
  const s = caster({ abilId: "Aprg" });
  const slowed = unit({ owner: 1, x: 200, buffs: [{ kind: "slow", group: "slow", timeLeft: 15, sourceId: 1, buffId: "Bslo" }] });
  check("…but our own slow on it is not", cast([s, slowed]), null);
}
{
  // An AURA is back the tick after the purge lands — `timeLeft` Infinity is what says so.
  const s = caster({ abilId: "Aprg" });
  const src = shaman();
  const aura = unit({ owner: 1, x: 200, buffs: [{ kind: "armor", group: "devotion", timeLeft: Infinity, sourceId: src.id, buffId: "Bdev" }] });
  check("…nor is an aura it is standing in", cast([s, aura, src]), null);
}
{
  // Doom cannot be dispelled by anything — `dispelUnit` keeps exactly the undispellable ones.
  const s = caster({ abilId: "Aprg" });
  const src = shaman();
  const doomed = unit({ owner: 1, x: 200, buffs: [{ kind: "dot", group: "doom", timeLeft: Infinity, sourceId: src.id, undispellable: true }] });
  check("…nor a Doom, which no dispel may touch", cast([s, doomed, src]), null);
}

// ==========================================================================================
console.log("\n-- …and the AREA dispels ask the same question, of both sides -----------------");
// ==========================================================================================
// Dispel Magic (`Adis`, which is also Disenchant `Adcn`'s code) clears every unit in its circle
// whichever side they are on, so the AI aims it at both — and one body worth dispelling is
// enough, which is the classic caster's own `count: 1`.
const spotOf = (cmd) => (cmd ? { x: cmd.x, y: cmd.y } : null);
{
  const p = caster({ abilId: "Adis" });
  const plain = [1, 2, 3].map((i) => unit({ owner: 1, x: 200 + 20 * i }));
  check("a pack with nothing on it is not worth a Dispel", cast([p, ...plain]), null);
}
{
  const p = caster({ abilId: "Adis" });
  const src = shaman();
  const lusted = unit({ owner: 1, x: 300, buffs: [theirBuff(src)] });
  check("…one Bloodlusted body in it is", spotOf(cast([p, lusted, src])), { x: 300, y: 0 });
}
{
  // OUR OWN SIDE, which is the half a "debuff" role could never reach: Entangling Roots hangs
  // its `root` and `dot` with the enemy Keeper's own `sourceId`, so the same line that reads
  // Bloodlust as a buff on their Grunt reads the roots as a debuff on our Huntress.
  const p = caster({ abilId: "Adis" });
  const keeper = unit({ owner: 1, x: -600 });
  const roots = (src) => ({ kind: "root", group: "roots", timeLeft: 9, sourceId: src.id, buffId: "BEer" });
  const rooted = unit({ x: 300, buffs: [roots(keeper)] });
  check("an ENTANGLED friendly unit is dispelled free", spotOf(cast([p, rooted, keeper])), { x: 300, y: 0 });
  // …and an ALLY's, for the same reason.
  const p2 = caster({ abilId: "Adis" });
  const allyRooted = unit({ owner: 2, x: 250, buffs: [roots(keeper)] });
  check("…and an ALLY's too", spotOf(cast([p2, allyRooted, keeper])), { x: 250, y: 0 });
}
{
  // …but never a circle that would take our OWN summon with it — a dispel damages summons, and
  // the Water Elemental we paid for is worth more than the buff coming off their Grunt.
  const p = caster({ abilId: "Adis" });
  const src = shaman();
  const lusted = unit({ owner: 1, x: 300, buffs: [theirBuff(src)] });
  const ours = unit({ x: 340, summonLeft: 45, isSummon: true });
  check("a spot that would delete our own summon is not a spot", cast([p, lusted, ours, src]), null);
}

// ==========================================================================================
console.log("\n-- Impale is aimed like Shock Wave, off its OWN wave columns -------------------");
// ==========================================================================================
// Reported: *"the Computer+ AI usage of Cryptlord doesn't really like to use the Impale
// ability"*, with the developer's own fix — treat it like Shock Wave.
//
// The cause was arithmetic, not policy, and it lived in the ONE helper both casters share
// (`waveDistance`, src/ai/casting.ts). Read as the Shock Wave family is — distance in `DataC` —
// Impale's reach came back as **75**, which is its DAMAGE column: no enemy was ever inside it,
// so no candidate direction was ever considered and the button was never pressed. Its distance
// is `DataA` = 600, because `Uim1..4` is its own meta group.
{
  const cl = caster({ abilId: "AUim", race: "undead" });
  // Two Gnolls down the same line, four and five hundred out — well inside Impale's 600 reach
  // and far outside the 75 the old reading gave it.
  const a = unit({ owner: 1, x: 400 });
  const b = unit({ owner: 1, x: 500 });
  const cmd = cast([cl, a, b]);
  check("a Crypt Lord Impales a line of two", cmd && cmd.code, "AUim");
  check("…aimed down the corridor that catches them", spotOf(cmd), { x: 400, y: 0 });
}
{
  // …and the reach is the wave's own, not the cast range: `Rng1` is 700, `DataA` 600, and a
  // body at 650 is one the tendrils stop short of.
  const cl = caster({ abilId: "AUim", race: "undead" });
  const far = [650, 660].map((x) => unit({ owner: 1, x }));
  check("…and nothing past 600 is worth aiming at", cast([cl, ...far]), null);
}
{
  // THE WIDTH IS THE WHOLE WIDTH for this family (`(Area1) / 2` in the sim's own handler),
  // where the Shock Wave family's `Area1` is the half. Read as a half-width, Impale's 250 makes
  // a 500-wide lane and counts bodies the tendrils miss — here, two Gnolls 200 either side of
  // the line, which no single Impale can catch together.
  const cl = caster({ abilId: "AUim", race: "undead" });
  const spread = [200, -200].map((y) => unit({ owner: 1, x: 400, y }));
  check("…and the corridor is 125 to either side, not 250", cast([cl, ...spread]), null);
}
{
  // Shock Wave, unchanged, off ITS columns: 800 out and 125 either side.
  const tc = caster({ abilId: "AOsh", race: "orc" });
  const line = [700, 780].map((x) => unit({ owner: 1, x }));
  const cmd = cast([tc, ...line]);
  check("Shock Wave still reaches its own 800", cmd && spotOf(cmd), { x: 700, y: 0 });
}
{
  // The other half of "treat it like Shock Wave": it is a NUKE, so it is on the novice's card.
  // Graded `disable` it fell out of `rolesFor` entirely — an easy computer plays heal, nuke,
  // summon and morph and nothing else — so an easy Crypt Lord had no offensive button at all
  // while an easy Tauren Chieftain Shock Waved.
  const cl = caster({ abilId: "AUim", race: "undead" });
  const pack = [400, 460].map((x) => unit({ owner: 1, x }));
  check("an EASY computer's Crypt Lord Impales too", !!cast([cl, ...pack], PLUS_EASY, { passes: 2 }), true);
}

// ==========================================================================================
console.log("\n-- Mana Burn is aimed at the biggest BAR, and heroes hold the biggest ---------");
// ==========================================================================================
// Reported: *"the Computer+ AI is not utilizing the Demon Hunter's Mana Burn at all"*, with the
// developer's own rule for it — heroes first, then casters. Two things were wrong and the first
// is Impale's bug exactly: graded `debuff`, `AEmb` sat in a vocabulary only INSANE has
// (`rolesFor`), so the one skill every Computer+ Demon Hunter learns at level 1 could not be
// pressed at all below it. The second is the aim: `debuff` scores off `bodyValue` alone, which
// prices a healthy hero (1.15, and less once `heroFocus` scales it) UNDER any caster (2.5).
const dh = (o = {}) => caster({ abilId: "AEmb", race: "nightelf", ...o });
const sorceress = (o = {}) => unit({ owner: 1, mana: 300, maxMana: 300, ...o });
{
  const hero = unit({ owner: 1, isHero: true, mana: 300, maxMana: 300, x: 250 });
  const cmd = cast([dh(), sorceress({ x: 200 }), hero]);
  check("a Demon Hunter burns the enemy HERO", cmd && cmd.code, "AEmb");
  check("…and not the Sorceress standing closer", cmd && cmd.targetId, hero.id);
}
{
  // …and with no hero in reach, the caster is the target. A Footman never is: he has no pool at
  // all, and the sim will not let the button be aimed at him (`Cantmanaburn`).
  const witch = sorceress({ x: 200 });
  const cmd = cast([dh(), witch, unit({ owner: 1, mana: 0, maxMana: 0, x: 100 })]);
  check("…with no hero about, the caster", cmd && cmd.targetId, witch.id);
}
{
  // A HERO ALREADY BURNED DRY stops outbidding a full bar — there is nothing left on it to take.
  const dry = unit({ owner: 1, isHero: true, mana: 5, maxMana: 300, x: 150 });
  const witch = sorceress({ x: 250 });
  const cmd = cast([dh(), dry, witch]);
  check("…and a hero with an empty bar is not the target any more", cmd && cmd.targetId, witch.id);
}
{
  // …and a field of empty bars is not a cast: 60 mana to take four is what makes an AI look
  // like it is pressing buttons for the sake of it (`manaBurnWorthIt`).
  const drained = [1, 2].map((i) => unit({ owner: 1, mana: 4, maxMana: 300, x: 150 + 50 * i }));
  check("nobody worth burning, nothing pressed", cast([dh(), ...drained]), null);
}
{
  // THE FLOOR IS THE TARGET'S OWN CHEAPEST BUTTON, not a constant: keep burning while it can
  // still afford something. This Sorceress holds 40 — under a 50-mana Invisibility, over a
  // 35-mana Slow — so which of the two she has learned decides whether she is worth the press.
  const slow = { code: "Aslo", target: "unit", autocast: true, targetFlags: ["air", "ground", "enemy"], levelData: [lvl({ castRange: 600, cost: 35 })] };
  const invis = { code: "Aivs", target: "unit", autocast: false, targetFlags: ["air", "ground"], levelData: [lvl({ castRange: 600, cost: 50 })] };
  ABILS.Aslo = slow;
  ABILS.Aivs = invis;
  const bar = (code) => sorceress({ x: 200, mana: 40, abilities: [{ id: code, code, level: 1, cooldownLeft: 0, autocastOn: false }] });
  check("40 mana and a 35-mana Slow to spend it on: burned", !!cast([dh(), bar("Aslo")]), true);
  check("…40 mana and nothing under 50 to cast: left alone", cast([dh(), bar("Aivs")]), null);
}
{
  // THE VOCABULARY, which is the whole of "not utilizing it at all": `debuff` is Insane's and
  // nobody else's, so an easy or normal Demon Hunter never pressed the button in its life.
  const foe = () => unit({ owner: 1, isHero: true, mana: 300, maxMana: 300, x: 200 });
  check("an EASY computer's Demon Hunter burns mana too",
    !!cast([dh(), foe()], PLUS_EASY, { passes: 2 }), true);
  check("…and a NORMAL one", !!cast([dh(), foe()], PLUS_NORMAL, { passes: 2 }), true);
}

// ==========================================================================================
console.log("\n-- a summon's `Area1` is where the body goes, not who is caught ---------------");
// ==========================================================================================
// Reported: *"the Computer+ Archmage does not cast Water Elemental during fights or during
// creeping"*. Nothing about the summon was gated — it is `summon` in every difficulty's
// vocabulary and it costs 125 of a 300-mana bar — but the aim read `[AHwe] Area1` 200 as a
// catchment and refused to press the button until TWO enemies were standing inside 200 units of
// a hero whose own attack reaches 600. The same row shape is Feral Spirit's, the Phoenix's and
// Vengeance's, so this was every no-target summon in the game.
{
  const mage = caster({ abilId: "AHwe", isHero: true });
  const cmd = cast([mage, unit({ owner: 1, x: 500 })]);
  check("an Archmage with ONE enemy in front of him summons", cmd && cmd.code, "AHwe");
  check("…aimed at nothing — it is a bare press", cmd && cmd.targetId, 0);
}
{
  // …and the condition it DOES have is the thread's own — "casts when caster or nearby allies
  // are engaging enemies" — so an Archmage standing in an empty field keeps his mana.
  const mage = caster({ abilId: "AHwe", isHero: true });
  check("…and nothing to fight is no summon", cast([mage, unit({ owner: 1, x: 4000 })]), null);
}
{
  // Every difficulty, because `summon` is in all three vocabularies (`rolesFor`) and the
  // reported behaviour was not difficulty-specific.
  const at = (p) => !!cast([caster({ abilId: "AHwe", isHero: true }), unit({ owner: 1, x: 500 })], p, { passes: 2 });
  check("an EASY computer's Archmage summons too", at(PLUS_EASY), true);
  check("…and a NORMAL one", at(PLUS_NORMAL), true);
}

{
  // Reported: the Archmage summoned his Water Elemental in his own base the moment he left the
  // altar, and stood there with it while it timed out. Traced live: the enemy's scouting
  // Peasant was the only body within 900 of him. A worker (or a building) is not a fight.
  const mage = () => caster({ abilId: "AHwe", isHero: true });
  check("a SCOUTING WORKER in reach is no summon", cast([mage(), unit({ owner: 1, x: 500, isPeon: true })]), null);
  check("…nor an enemy building", cast([mage(), unit({ owner: 1, x: 500, building: {} })]), null);
  check("…but a soldier beside the worker is", (cast([mage(), unit({ owner: 1, x: 500, isPeon: true }), unit({ owner: 1, x: 550 })]) ?? {}).code, "AHwe");
}
{
  // Reported: *"it must first send the wolves to attack and then the rest of the army so that the
  // wolves tank most of the damage"* — so on Insane the summon is thrown on the WALK UP to the
  // camp the party is going to (`summonAhead`), before anything is in reach.
  const run = (o = {}) => {
    const mage = caster({ abilId: "AHwe", isHero: true });
    const creeps = [unit({ owner: 1, isCreep: true, x: 700 }), unit({ owner: 1, isCreep: true, x: 720, y: 100 })];
    return (cast([mage, ...creeps], o.profile ?? PLUS_INSANE, { creepAim: o.aim === undefined ? { x: 710, y: 50 } : o.aim, camp: () => o.camp ?? { alive: 2, health: 1 } }) ?? {}).code ?? null;
  };
  check("Insane throws its summon AHEAD on the walk to a creep camp", run(), "AHwe");
  check("…not with no creep run", run({ aim: null }), null);
  check("…not on a rung without the tank order (Normal)", run({ profile: PLUS_NORMAL }), null);
  check("…not at a camp already spent", run({ camp: { alive: 2, health: 0.2 } }), null);
  const far = caster({ abilId: "AHwe", isHero: true });
  check("…nor from across the map", cast([far, unit({ owner: 1, isCreep: true, x: 3000 })], PLUS_INSANE, { creepAim: { x: 3000, y: 0 } }), null);
}

// ==========================================================================================
console.log("\n-- a summon is not spent on a creep camp that is already beaten ---------------");
// ==========================================================================================
// Reported: *"when a creep camp is too weak in terms of enemies and health % left, then heroes
// with summoning abilities … must not waste another summon cast on such a weak camp. However,
// it's good if they summon when the camp is still healthy."* `campLeft` is the AiPlayer's
// `campStanding`, stubbed here to the reading under test.
{
  const summons = (camp, foes) => {
    const mage = caster({ abilId: "AHwe", isHero: true });
    const units = [mage, ...foes.map((o) => unit({ owner: 1, isCreep: true, x: 500, ...o }))];
    return (cast(units, PLUS_INSANE, { camp: () => camp }) ?? {}).code ?? null;
  };
  check("a FRESH camp gets its summon", summons({ alive: 4, health: 1 }, [{}, {}, {}, {}]), "AHwe");
  check("…and so does a fresh TWO-creep green camp (few bodies, all of its hit points)",
    summons({ alive: 2, health: 1 }, [{}, {}]), "AHwe");
  check("…and one half-way through with plenty left", summons({ alive: 3, health: 0.55 }, [{}, {}, {}]), "AHwe");
  check("a camp under a quarter of its hit points gets none, however many are left",
    summons({ alive: 5, health: 0.2 }, [{}, {}, {}, {}, {}]), null);
  check("…nor its last two creeps under half", summons({ alive: 2, health: 0.4 }, [{ hp: 300 }, { hp: 500 }]), null);
  check("…nor its last one", summons({ alive: 1, health: 0.3 }, [{ hp: 300 }]), null);
  // A PLAYER in reach is a real fight: the camp beside it is not asked.
  {
    const mage = caster({ abilId: "AHwe", isHero: true });
    const units = [mage, unit({ owner: 1, isCreep: true, x: 500, hp: 50 }), unit({ owner: 1, x: 400 })];
    const cmd = cast(units, PLUS_INSANE, { camp: () => ({ alive: 1, health: 0.05 }) });
    check("…but an enemy PLAYER beside the dying camp still gets the summon", cmd && cmd.code, "AHwe");
  }
  // No camp table (a map AI's own enemies): nothing to price, the summon goes out as before.
  check("a creep in no camp is fought as before",
    summons(null, [{ hp: 50 }]), "AHwe");
}

// ==========================================================================================
console.log("\n-- Thunder Clap goes on every creep camp, once ---------------------------------");
// ==========================================================================================
// The developer's: *"make the Mountain King use Thunder Clap against creeps as well (don't spam
// it, perhaps use it once per creep camp)"*. Against creeps an offensive press waited on the
// once-per-fight roll (25 % on a small camp), so most camps never saw it — and a camp that rolled
// yes saw it every time the cooldown came back (`ONCE_PER_CAMP`).
{
  const king = () => caster({ abilId: "AHtc", isHero: true, x: 0, y: 0 });
  const camp = (key, owner = 1, isCreep = true) => [
    unit({ owner, isCreep, x: 120, y: 0, guardX: key, guardY: 0 }),
    unit({ owner, isCreep, x: 0, y: 120, guardX: key, guardY: 0 }),
  ];
  const campKey = (c) => `camp${c.guardX}`;
  // `roll` 0.99: the engagement's mana roll says NO, which is what most creep fights got.
  const first = cast([king(), ...camp(1)], PLUS_INSANE, { roll: 0.99, campKey });
  check("the Mountain King claps a creep camp the mana roll would have skipped", first && first.code, "AHtc");
  const again = cast([king(), ...camp(1)], PLUS_INSANE, { roll: 0.99, campKey, passes: 2 });
  check("…and not a second time on the same camp", again, null);
  const lucky = cast([king(), ...camp(1)], PLUS_INSANE, { roll: 0, campKey, passes: 2 });
  check("…not even when the roll said this fight is worth the mana", lucky, null);
  // A PLAYER fight is not a camp: the clap is up every time the cooldown is.
  const players = cast([king(), ...camp(0, 1, false)], PLUS_INSANE, { roll: 0, campKey, passes: 2 });
  check("against a PLAYER's army it is pressed again", players && players.code, "AHtc");
}

// ==========================================================================================
console.log("\n-- Force of Nature is aimed at the TREES, and at the ones by the fight --------");
// ==========================================================================================
// `[AEfn] targs1` is "tree" alone — the one point spell in the game whose target is not a body.
// Aimed like an area nuke it went down on a clump of ENEMIES, which is a spot with trees in it
// only by luck: `fellTrees` raises one Treant per felled tree, so a point with no tree inside
// `Area1` summons nothing at all and still charges the 100 mana and the 20-second cooldown.
const keeper = () => caster({ abilId: "AEfn", isHero: true, x: 0, y: 0 });
{
  // A fight to the east, a lone trunk beside the hero, and a stand of trees out by the enemy.
  const foe = unit({ owner: 1, x: 600, y: 0 });
  const trees = [{ x: -100, y: 0 }, { x: 560, y: 40 }, { x: 620, y: 90 }];
  const cmd = cast([keeper(), foe], PLUS_NORMAL, { trees, passes: 2 });
  check("a Keeper casts Force of Nature at all", cmd && cmd.code, "AEfn");
  check("…on the trees and not on the enemy", cmd && Math.round(Math.hypot(cmd.x - 600, cmd.y)) < 120, true);
  check("…and not on the lone trunk behind him", cmd && cmd.x > 0, true);
}
{
  // NO TREES IN REACH, NO CAST — `Rng1` is 800, and `nearestTrees` pads its answer past the
  // radius, so a forest on the other side of the map comes back from the sim looking like a
  // candidate. 100 mana on a spot that fells nothing is the whole bug this file is pinning.
  const foe = unit({ owner: 1, x: 600, y: 0 });
  check("a forest out of range is not a spot", cast([keeper(), foe], PLUS_NORMAL, { trees: [{ x: 5000, y: 5000 }], passes: 2 }), null);
  check("…and neither is no forest at all", cast([keeper(), foe], PLUS_NORMAL, { trees: [], passes: 2 }), null);
}
{
  // THE QUORUM IS THE DIFFICULTY'S, as everywhere else here — but never more than the rank can
  // fell (`DataA` 2 at level 1), or the ability would be held to a bar it cannot reach.
  const foe = () => unit({ owner: 1, x: 600, y: 0 });
  // Well off the enemy, so that "it landed on the tree" and "it landed on the body" are
  // different answers — under the old aim this spot is the FOE's and the trunk is never read.
  const lone = [{ x: 400, y: -300 }];
  check("a NORMAL Keeper wants a clump, not one trunk", cast([keeper(), foe()], PLUS_NORMAL, { trees: lone, passes: 2 }), null);
  const easy = cast([keeper(), foe()], PLUS_EASY, { trees: lone, passes: 2 });
  check("…an EASY one presses it on the single tree", easy && [easy.x, easy.y], [400, -300]);
  check("…and two trunks together are a clump for anybody",
    !!cast([keeper(), foe()], PLUS_NORMAL, { trees: [{ x: 560, y: 0 }, { x: 620, y: 60 }], passes: 2 }), true);
}

// ==========================================================================================
console.log("\n-- Mirror Image is not re-pressed while its own images stand ------------------");
// ==========================================================================================
// Reported: the Computer+ orc "seems to be spamming the Mirror Image ability instead of waiting
// for the mirror images (illusions) to die first". `AOmi` is the one `buff` whose effect is not
// a buff — it leaves BODIES — so `buffFree` sees nothing and a `Cool1` of 3 against a `Dur1` of
// 60 pressed it twenty times a pack. And a re-cast POPS the previous images
// (`SimWorld.startMirrorImage`), so the spam was 100 mana to throw away the last 100's bodies.
const pack = () => [unit({ owner: 1, x: 200 }), unit({ owner: 1, x: 260 })];
{
  const bm = caster({ abilId: "AOmi" });
  check("a Blademaster in a fight presses Mirror Image", cast([bm, ...pack()])?.code, "AOmi");
}
{
  const bm = caster({ abilId: "AOmi" });
  const image = unit({ isIllusion: true, illusionOf: bm.id, x: 40 });
  check("…and not again while its own images are still standing", cast([bm, image, ...pack()]), null);
}
{
  // Somebody ELSE's copies are not this hero's pack — a re-cast would not pop them, and they
  // are not screening this hero either. `illusionOf` is the link, not "an illusion exists".
  const bm = caster({ abilId: "AOmi" });
  const other = unit({ isIllusion: true, illusionOf: 999, x: 40 });
  check("…while another hero's copies are nothing to do with it", cast([bm, other, ...pack()])?.code, "AOmi");
}
{
  // A dead image is not standing.
  const bm = caster({ abilId: "AOmi" });
  const popped = unit({ isIllusion: true, illusionOf: bm.id, hp: 0, x: 40 });
  check("…and the pack being dead brings the button back", cast([bm, popped, ...pack()])?.code, "AOmi");
}
{
  check("…and nothing is pressed with no fight at all", cast([caster({ abilId: "AOmi" })]), null);
}
{
  // "Dispels all magic from the Blademaster" (`[AOmi]` Ubertip; the sim's `wipeAllStatus`) — his
  // own Potion of Invulnerability included. The developer's: never press it under one.
  const bm = caster({ abilId: "AOmi", invulnerable: true });
  check("…nor while the Blademaster is INVULNERABLE (it would dispel his own potion)", cast([bm, ...pack()]), null);
  const { stripsOwnShield } = require(join(REPO, ".sim-build", "src", "ai", "casting.js"));
  check("the shared rule: Mirror Image under invulnerability throws it away", stripsOwnShield("AOmi", { invulnerable: true }), true);
  check("…and without it does not", stripsOwnShield("AOmi", { invulnerable: false }), false);
  check("…and no other button is held for it", stripsOwnShield("AOwk", { invulnerable: true }), false);
}

// ==========================================================================================
console.log("\n-- The Destroyer devours magic, and a statue becomes one when it should ---------");
// ==========================================================================================
{
  const d = caster({ abilId: "Advm", isHero: false, typeId: "ubsp", mana: 0, maxMana: 400 });
  const plain = [1, 2].map((i) => unit({ owner: 1, x: 250 + 30 * i }));
  check("a Destroyer does not Devour a pack with no magic on it", cast([d, ...plain]), null);
}
{
  const d = caster({ abilId: "Advm", isHero: false, typeId: "ubsp", mana: 0, maxMana: 400 });
  const src = shaman();
  const lusted = unit({ owner: 1, x: 300, buffs: [theirBuff(src)] });
  check("…and Devours a Bloodlusted one", spotOf(cast([d, lusted, src])), { x: 300, y: 0 });
  // …at every difficulty: it is the Destroyer's only mana, so it is not an Insane-only rung.
  const d2 = caster({ abilId: "Advm", isHero: false, typeId: "ubsp", mana: 0, maxMana: 400 });
  const src2 = shaman();
  const lusted2 = unit({ owner: 1, x: 300, buffs: [theirBuff(src2)] });
  check("…an EASY computer's Destroyer too", spotOf(cast([d2, lusted2, src2], PLUS_EASY, { passes: 2 })), { x: 300, y: 0 });
}
{
  // A summon is worth devouring by itself — 160 damage is what the button does to one.
  const d = caster({ abilId: "Advm", isHero: false, typeId: "ubsp" });
  const elemental = unit({ owner: 1, x: 350, summonLeft: 40, isSummon: true });
  check("…and an enemy summon", spotOf(cast([d, elemental])), { x: 350, y: 0 });
}
{
  const d = caster({ abilId: "Advm", isHero: false, typeId: "ubsp" });
  const src = shaman();
  const lusted = unit({ owner: 1, x: 300, buffs: [theirBuff(src)] });
  const ours = unit({ x: 320, summonLeft: 40, isSummon: true });
  check("…but never over our own summon", cast([d, lusted, src, ours]), null);
}

{
  // Absorb Mana is never pressed: `targs1 = player` reads as a friendly no-duration spell, a
  // HEAL, and the Destroyer spent it emptying its own Necromancer.
  const d = unit({ typeId: "ubsp", mana: 0, maxMana: 400, abilities: [{ id: "Aabs", code: "Aabs", level: 1, cooldownLeft: 0, autocastOn: false }] });
  const necro = unit({ x: 200, hp: 300, maxHp: 400, mana: 300, maxMana: 300 });
  check("…and never drains its own units with Absorb Mana", cast([d, necro, unit({ owner: 1, x: 300, maxMana: 0 }), unit({ owner: 1, x: 330, maxMana: 0 })]), null);
}
const statue = (o = {}) => caster({ abilId: "Aave", isHero: false, typeId: "uobs", maxHp: 500, hp: 500, ...o });
const soldiers = (n, o = {}) => Array.from({ length: n }, (_, i) => unit({ owner: 1, x: 300 + 20 * i, maxMana: 0, mana: 0, ...o }));
// STONE FORM: a hurt Gargoyle turns to stone to heal, in a fight or out of one, and flies again
// once it is mended (plus/casting.ts `STONE_HEALED`).
{
  const garg = (o = {}) => caster({ abilId: "Astn", isHero: false, typeId: "ugar", maxHp: 410, hp: 410, ...o });
  check("a healthy Gargoyle stays in the air", cast([garg(), ...soldiers(2)]), null);
  const hurt = cast([garg({ hp: 150 }), ...soldiers(2)]);
  check("…a hurt one turns to stone, enemies beside it or not", hurt && hurt.code, "Astn");
  check("…and with no fight at all", (cast([garg({ hp: 150 })]) || {}).code, "Astn");
  check("a statue still mending stays stone", cast([garg({ typeId: "ugrm", altModel: true, hp: 300 }), ...soldiers(2)]), null);
  const mended = cast([garg({ typeId: "ugrm", altModel: true, hp: 400 }), ...soldiers(2)]);
  check("…and a mended one takes wing again", mended && mended.code, "Astn");
}
{
  const s1 = statue();
  const s2 = unit({ typeId: "uobs", x: -100 });
  check("a healthy statue is not spent on a fight with no magic in it", cast([s1, s2, ...soldiers(4)]), null);
  const casters = soldiers(3, { maxMana: 200, mana: 200 });
  const cmd = cast([statue({ id: s1.id }), s2, ...casters]);
  check("…but one facing three enemy casters, with a second statue healing, becomes a Destroyer", cmd && cmd.code, "Aave");
}
{
  // Two healthy statues judged in ONE pass: the first is ordered into the form, and the second
  // must count it as gone — or the army loses both its healers to one fight.
  const casters = soldiers(3, { maxMana: 200, mana: 200 });
  const pair = [statue(), statue({ x: -90 })];
  const presses = cast([...pair, ...casters], PLUS_INSANE, { all: true, pending: true });
  check("…and of two statues in one pass, only ONE becomes a Destroyer", presses.map((c) => c.code), ["Aave"]);
}
{
  const casters = soldiers(3, { maxMana: 200, mana: 200 });
  check("…never the LAST statue while it is healthy", cast([statue(), ...casters]), null);
  const lost = cast([statue({ hp: 200 }), ...soldiers(2)]);
  check("…but a statue about to be lost is morphed, last or not", lost && lost.code, "Aave");
  check("…and not with no fight at all", cast([statue({ hp: 200 })]), null);
}
{
  const casters = soldiers(3, { maxMana: 200, mana: 200 });
  const two = [unit({ typeId: "ubsp", x: -200 }), unit({ typeId: "ubsp", x: -250 })];
  check("…and not past two Destroyers against one opponent", cast([statue({ hp: 200 }), unit({ typeId: "uobs", x: -100 }), ...two, ...casters]), null);
}


// THE GHOUL REPORT: Cannibalize was a panic button, pressed every pass while the Ghoul was being
// hit — and the press cancelled the swing it was in the middle of. It is eaten BETWEEN fights.
console.log("\n--- Cannibalize is eaten between fights, never in one ---");
{
  const ghoul = (o = {}) => caster({ abilId: "Acan", isHero: false, typeId: "ugho", race: "undead", hp: 400, maxHp: 1000, ...o });
  const g1 = ghoul();
  const creep = unit({ owner: 1, x: 120, targetId: g1.id, weapon: { range: 100, acquire: 500 } });
  check("a hurt Ghoul being hit in a camp keeps swinging", cast([g1, creep]), null);
  check("…and the same Ghoul with the camp dead eats", cast([ghoul()])?.code, "Acan");
  check("…but not when it is barely scratched", cast([ghoul({ hp: 900 })]), null);
  const chopper = caster({ abilId: "Ahrl", isHero: false, typeId: "ugho", race: "undead" });
  check("a Ghoul's Harvest Lumber is never cast at the creep it is hitting",
    cast([chopper, unit({ owner: 1, x: 100, targetId: chopper.id })]), null);
}

// THE BLOOD MAGE AND THE PALADIN: Siphon Mana FEEDS a short allied hero (a healer first), else
// DRAINS whatever on the other side has mana — never a body with none.
console.log("\n--- Siphon Mana feeds the Paladin and drains the casters ---");
{
  const bm = (o = {}) => caster({ abilId: "AHdr", mana: 280, maxMana: 300, ...o });
  const pal = caster({ abilId: "AHhb", x: 300, mana: 40, maxMana: 300 });
  const am = caster({ abilId: "AHtb", x: 250, mana: 40, maxMana: 300 });
  check("a Blood Mage with mana feeds the hero with the heal", cast([bm(), pal, am])?.targetId, pal.id);
  const sorc = unit({ owner: 1, x: 400, mana: 200, maxMana: 300 });
  const footman = unit({ owner: 1, x: 200, mana: 0, maxMana: 0 });
  check("…and a dry one drains the enemy caster, not the Footman", cast([bm({ mana: 30 }), sorc, footman])?.targetId, sorc.id);
  check("…and with nothing worth taking, does nothing", cast([bm({ mana: 30 }), unit({ owner: 1, x: 200, mana: 0, maxMana: 0 })]), null);
}

// HEX GOES ON HEROES — "hex must be used on heroes more than units".
console.log("\n--- Hex is aimed at heroes ---");
{
  const sh = caster({ abilId: "AOhx", race: "orc" });
  const hero = unit({ owner: 1, x: 400, isHero: true, level: 3 });
  const grunt = unit({ owner: 1, x: 200 });
  check("a Shadow Hunter hexes the hero over the soldier in front of him", cast([sh, grunt, hero])?.targetId, hero.id);
}

// THE DRUID OF THE CLAW — "we must make sure that it correctly utilizes the druid of the claws'
// rejuvenation, roar and bear form abilities (bear form must be used during fights and it's ok
// to leave them morphed as bears afterwards)". A plain unit, not a hero, carrying all three.
console.log("\n--- the Druid of the Claw uses all three of its buttons ---");
const druid = (o = {}) => unit({
  typeId: "edoc", race: "nightelf", mana: 400, maxMana: 400,
  abilities: ["Abrf", "Aroa", "Arej"].map((id) => ({ id, code: id, level: 1, cooldownLeft: 0, autocastOn: false })),
  ...o,
});
{
  const d = druid();
  const foes = [unit({ owner: 1, x: 300 }), unit({ owner: 1, x: 320, y: 40 })];
  const presses = cast([d, ...foes], PLUS_INSANE, { all: true, passes: 2 }).map((c) => c.code);
  check("a druid in a fight presses Bear Form or Roar", presses.some((c) => c === "Abrf" || c === "Aroa"), true);
}
{
  // Bear Form, once a fight is on — whatever else it does first — and Roar over the army it
  // stands in. The stub plays each press out: the morph leaves it in its other form
  // (`altModel`), the roar leaves its buff on everybody in the circle.
  const d = druid();
  const army = [unit({ x: 40 }), unit({ x: -40 }), unit({ y: 60 })];
  const foes = [unit({ owner: 1, x: 300 }), unit({ owner: 1, x: 320, y: 40 })];
  const seen = new Set();
  for (let i = 0; i < 6; i++) {
    for (const c of cast([d, ...army, ...foes], PLUS_INSANE, { all: true })) {
      seen.add(c.code);
      if (c.code === "Abrf") d.altModel = true;
      if (c.code === "Aroa") for (const u of [d, ...army]) u.buffs.push({ group: "Broa", id: "Broa", kind: "damagePct", timeLeft: 45 });
    }
  }
  check("…and over a few passes it morphs into a bear", seen.has("Abrf"), true);
  check("…and roars", seen.has("Aroa"), true);
}
{
  // A BEAR stays one. Already in the other form (`altModel`), the engage morph is not pressed
  // back out once the fight is over — the developer's "it's ok to leave them morphed".
  const d = druid({ altModel: true, altFormLeft: 0 });
  check("a bear with no fight near does not turn back", cast([d])?.code === "Abrf", false);
}
{
  // REJUVENATION on a hurt friend in reach, out of the fight as well as in it — for a druid that
  // has no Bear Form yet (`Redc` rank 2 unresearched), which is still a caster.
  const d = druid({ abilities: ["Aroa", "Arej"].map((id) => ({ id, code: id, level: 1, cooldownLeft: 0, autocastOn: false })) });
  const hurt = unit({ hp: 350, x: 200, race: "nightelf" });
  check("a druid rejuvenates a hurt soldier beside it", cast([d, hurt])?.code, "Arej");
  check("…aimed at it", cast([d, hurt])?.targetId, hurt.id);
}

console.log("\n--- …and once it has Bear Form, it LIVES in the bear (the developer's rule) ---");
{
  // In caster form with nothing to do, it goes back into the bear — no fight needed.
  const d = druid();
  check("a druid with Bear Form and nothing to heal turns into a bear", cast([d])?.code, "Abrf");
  // …and a hurt SOLDIER is not a reason to leave it.
  const bear = druid({ altModel: true });
  const hurt = unit({ hp: 350, x: 200, race: "nightelf" });
  check("a bear does not change back for a hurt soldier", cast([bear, hurt])?.code === "Abrf", false);
}
{
  // An own HERO under 60 %: ONE bear changes back for it, and only with the mana for both
  // presses (Bear Form 25 + Rejuvenation 125).
  const hero = unit({ isHero: true, hp: 500, maxHp: 1000, x: 200, race: "nightelf" });
  const b1 = druid({ altModel: true, x: 100 });
  const b2 = druid({ altModel: true, x: -100 });
  const orders = cast([b1, b2, hero], PLUS_INSANE, { all: true });
  check("a bear changes back for a hero under 60 %", orders.filter((c) => c.code === "Abrf").length, 1);
  check("…a hero at 70 % is not one", cast([druid({ altModel: true }), unit({ isHero: true, hp: 700, maxHp: 1000, x: 200 })])?.code === "Abrf", false);
  check("…and a bear without the mana for both stays a bear",
    cast([druid({ altModel: true, mana: 140 }), unit({ isHero: true, hp: 300, maxHp: 1000, x: 200 })])?.code === "Abrf", false);
  check("…while one with exactly enough goes", cast([druid({ altModel: true, mana: 150 }), unit({ isHero: true, hp: 300, maxHp: 1000, x: 200 })])?.code, "Abrf");
}

// ==========================================================================================
console.log("\n-- Insane kills enemy SUMMONS with its dispels ---------------------------------");
// ==========================================================================================
// The developer's: Insane "must use its dispel abilities … on enemy summoned units to kill them
// fast (like water elementals, lava spawns etc.)" — and ONLY Insane (`dispelSummons`).
{
  const dryad = caster({ abilId: "Aadm", isHero: false });
  const elemental = unit({ owner: 1, x: 400, hp: 525, maxHp: 525, summonLeft: 40, isSummon: true });
  const grunt = unit({ owner: 1, x: 200 });
  const cmd = cast([dryad, elemental, grunt]);
  check("an Insane Dryad Abolishes the Water Elemental (an AUTOCAST, pressed by hand)", cmd && cmd.code, "Aadm");
  check("…aimed at the summon", cmd && cmd.targetId, elemental.id);
  const d2 = caster({ abilId: "Aadm", isHero: false });
  check("a NORMAL Dryad leaves it to her autocast", cast([d2, unit({ ...elemental, id: nextId++ })], PLUS_NORMAL, { passes: 2 }), null);
}
{
  // …a summon a short walk OUTSIDE the cast range is still gone after (`DISPEL_REACH`)…
  const dryad = caster({ abilId: "Aadm", isHero: false });
  const far = unit({ owner: 1, x: 700, summonLeft: 40, isSummon: true });
  check("…a step outside its range too", cast([dryad, far])?.targetId, far.id);
  const d2 = caster({ abilId: "Aadm", isHero: false });
  check("…but not across the field", cast([d2, unit({ owner: 1, x: 1400, summonLeft: 40, isSummon: true })]), null);
}
{
  // The AREA dispel goes where it catches the most summon, never over our own.
  const p = caster({ abilId: "Adis", isHero: false });
  const lone = unit({ owner: 1, x: 300, y: 300, hp: 200, maxHp: 200, summonLeft: 40, isSummon: true });
  const wolves = [unit({ owner: 1, x: 500, hp: 200, maxHp: 200, summonLeft: 40, isSummon: true }), unit({ owner: 1, x: 540, hp: 200, maxHp: 200, summonLeft: 40, isSummon: true })];
  check("a Priest's Dispel goes on the pair of wolves, not the lone one", spotOf(cast([p, lone, ...wolves])), { x: 500, y: 0 });
  const p2 = caster({ abilId: "Adis", isHero: false });
  const theirs = unit({ owner: 1, x: 400, hp: 200, maxHp: 200, summonLeft: 40, isSummon: true });
  const ours = unit({ x: 420, hp: 525, maxHp: 525, summonLeft: 40, isSummon: true });
  check("…and never where it would take our own elemental with it", cast([p2, theirs, ours]), null);
}

// ==========================================================================================
console.log("\n-- the Brewmaster throws Drunken Haze, THEN Breath of Fire -------------------");
// ==========================================================================================
// The breath IGNITES what the haze has soaked (`[ANbf]` Ubertip; sim/spells.ts `ANbf`), so with
// both buttons up the haze goes first, at the clump the breath can reach, and the breath then
// goes through the soaked bodies. Asked of NORMAL, whose `rolesFor` has no `debuff` at all: the
// haze thrown FOR the breath is the combo, and is on every rung but Easy. Rolled at 0.99 so
// Normal's misclick (`castMistake`) never lands and the aim is the one being pinned.
const brewer = (o = {}) => unit({
  isHero: true, race: "other", mana: 300, maxMana: 300,
  abilities: [
    { id: "ANdh", code: "ANdh", level: 1, cooldownLeft: o.hazeCd ?? 0, autocastOn: false },
    { id: "ANbf", code: "ANbf", level: 1, cooldownLeft: o.breathCd ?? 0, autocastOn: false },
  ],
  ...o,
});
const hazed = () => [{ kind: "slow", group: "haze", timeLeft: 10, value: 0.15 }, { kind: "miss", group: "haze", timeLeft: 10, value: 0.45 }];
{
  const clump = [200, 260, 300].map((x) => unit({ owner: 1, x, maxMana: 0 }));
  const cmd = cast([brewer(), ...clump], PLUS_NORMAL, { passes: 2, roll: 0.99 });
  check("with both up, a Normal Brewmaster throws Drunken Haze first", cmd && cmd.code, "ANdh");
  check("…at the clump", clump.some((u) => u.id === cmd?.targetId), true);
}
{
  // …and once they are soaked, the breath. (A fresh caster: the flask has long since landed.)
  const clump = [200, 260, 300].map((x) => unit({ owner: 1, x, maxMana: 0, buffs: hazed() }));
  const cmd = cast([brewer({ hazeCd: 10 }), ...clump], PLUS_NORMAL, { passes: 2, roll: 0.99 });
  check("…and Breath of Fire through the soaked bodies after it", cmd && cmd.code, "ANbf");
}
{
  // No haze with only the breath's mana behind it: the breath alone is the better press.
  const clump = [200, 260, 300].map((x) => unit({ owner: 1, x, maxMana: 0 }));
  const cmd = cast([brewer({ mana: 100 }), ...clump], PLUS_NORMAL, { passes: 2, roll: 0.99 });
  check("…but not without the mana for BOTH presses", cmd && cmd.code, "ANbf");
}
{
  // THE BREATH GOES THROUGH THE SOAKED PAIR over a dry pair just like it: a soaked body burns.
  const dry = [200, 300].map((y) => unit({ owner: 1, x: 0, y, maxMana: 0 }));
  const wet = [200, 300].map((x) => unit({ owner: 1, x, y: 0, maxMana: 0, buffs: hazed() }));
  const cmd = cast([brewer({ hazeCd: 10 }), ...dry, ...wet], PLUS_NORMAL, { passes: 2, roll: 0.99 });
  check("…aimed down the soaked line rather than the dry one", cmd && spotOf(cmd).y, 0);
}
{
  // EASY presses no haze for the combo either — it has no `disable` (a novice's buttons).
  const clump = [200, 260, 300].map((x) => unit({ owner: 1, x, maxMana: 0 }));
  const cmd = cast([brewer(), ...clump], PLUS_EASY, { passes: 2, roll: 0.99 });
  check("an EASY Brewmaster just breathes", cmd && cmd.code, "ANbf");
}

// ==========================================================================================
console.log("\n-- The Priest: Heal holds the autocast slot, Inner Fire is pressed by hand ------");
// ==========================================================================================
// The developer's: "make Computer+ AI use inner fire manually and leave auto cast on heal". The
// game's toggle is ONE autocast per unit (`SimWorld.toggleAutocast`), and switching on whichever
// was off every pass lit Inner Fire and put Heal out half the time.
{
  const priest = (o = {}) => unit({
    typeId: "hmpr", mana: 200, maxMana: 200,
    abilities: ["Ahea", "Ainf"].map((id) => ({ id, code: id, level: 1, cooldownLeft: 0, autocastOn: false })),
    ...o,
  });
  const allOrders = (units, profile = PLUS_INSANE, passes = 2) => {
    const orders = [];
    const world = { units: new Map(units.map((u) => [u.id, u])), nearestTrees: () => [], techMeets: () => true, unitMeets: () => true, castUseError: () => null, targsAdmit: () => true, castError: () => null };
    const c = new PlusCaster({ world, player: 0, def: (id) => ABILS[id], hostile: (u) => u.owner === 1, allied: (u) => u.owner === 2,
      order: (cmd) => {
        orders.push(cmd);
        // …and the toggle the sim plays out: one on, every other one off.
        if (cmd.c === "autocast") {
          const u = units.find((x) => x.id === cmd.unitId);
          for (const ab of u?.abilities ?? []) ab.autocastOn = ab.code === cmd.code ? !ab.autocastOn : false;
        }
        return true;
      } }, profile, () => 0);
    for (let i = 0; i < passes; i++) c.pass(100 + i * 10, { holdsPortal: () => false, home: { x: 0, y: 0 } });
    return orders;
  };
  const p = priest();
  const orders = allOrders([p], PLUS_INSANE, 3);
  check("Heal is switched on", p.abilities.find((a) => a.code === "Ahea").autocastOn, true);
  check("…and stays on: Inner Fire is never toggled", orders.filter((o) => o.c === "autocast" && o.code === "Ainf").length, 0);
  check("…and Heal is toggled once, not every pass", orders.filter((o) => o.c === "autocast" && o.code === "Ahea").length, 1);
  // In a fight Inner Fire goes on the army by hand…
  const p2 = priest();
  const army = [unit({ x: 100 }), unit({ x: 140 })];
  const foes = [unit({ owner: 1, x: 300 }), unit({ owner: 1, x: 330 })];
  const pressed = allOrders([p2, ...army, ...foes]).filter((o) => o.c === "cast");
  check("in a fight the Priest presses Inner Fire by hand", pressed.some((o) => o.code === "Ainf"), true);
  check("…never Heal, which is the autocast's", pressed.some((o) => o.code === "Ahea"), false);
  // …but not out of the mana Heal runs on (`SLOT_HEAL_RESERVE`).
  const p3 = priest({ mana: 80 });
  p3.abilities[0].autocastOn = true;
  const low = allOrders([p3, unit({ x: 100 }), unit({ owner: 1, x: 300 }), unit({ owner: 1, x: 330 })]).filter((o) => o.c === "cast");
  check("…and not below a quarter of the bar", low.some((o) => o.code === "Ainf"), false);
}

// ==========================================================================================
console.log("\n-- Frost Arrows: armed against a player, never at a creep camp ------------------");
// ==========================================================================================
// `PLAYERS_ONLY_AUTOCAST` is keyed on the BASE code (`AHca`); the Sea Witch's row id is `ANfa`.
{
  const witch = (o = {}) => unit({
    typeId: "Nngs", isHero: true, mana: 300, maxMana: 300, weapon: { acquire: 600 },
    abilities: [{ id: "ANfa", code: "AHca", level: 1, cooldownLeft: 0, autocastOn: false }],
    ...o,
  });
  const toggles = (units) => {
    const orders = [];
    const world = { units: new Map(units.map((u) => [u.id, u])), nearestTrees: () => [], techMeets: () => true, unitMeets: () => true, castUseError: () => null, targsAdmit: () => true, castError: () => null };
    const c = new PlusCaster({ world, player: 0, def: (id) => ABILS[id], hostile: (u) => u.owner === 1 || u.owner >= 24, allied: (u) => u.owner === 2,
      order: (cmd) => {
        orders.push(cmd);
        if (cmd.c === "autocast") {
          const u = units.find((x) => x.id === cmd.unitId);
          for (const ab of u?.abilities ?? []) ab.autocastOn = ab.code === cmd.code ? !ab.autocastOn : false;
        }
        return true;
      } }, PLUS_INSANE, () => 0);
    for (let i = 0; i < 3; i++) c.pass(100 + i * 10, { holdsPortal: () => false, home: { x: 0, y: 0 } });
    return orders.filter((o) => o.c === "autocast");
  };
  const w1 = witch();
  toggles([w1, unit({ owner: 24, isCreep: true, x: 300 }), unit({ owner: 24, isCreep: true, x: 330 })]);
  check("at a creep camp the Sea Witch's Frost Arrows stay OFF", w1.abilities[0].autocastOn, false);
  const w2 = witch();
  toggles([w2, unit({ owner: 1, x: 300 }), unit({ owner: 1, x: 330 })]);
  check("…and against a player's army they are switched ON", w2.abilities[0].autocastOn, true);
  const w3 = witch();
  w3.abilities[0].autocastOn = true;
  toggles([w3, unit({ owner: 24, isCreep: true, x: 300 })]);
  check("…and a camp switches them back off", w3.abilities[0].autocastOn, false);
}

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
