import { DIRECTIONAL_WAVES, isRepairCode, targetFlagSet, type AbilityDef, type AbilityLevel } from "../data/abilities";
import type { Command } from "../game/commands";
import { clockedBuff, survivesDispel } from "../sim/spells";
import type { SimUnit, SimWorld } from "../sim/world";

/**
 * When a computer player's units press their buttons.
 *
 * This is the one part of `src/ai/` with **no script to port** — see docs/melee-ai.md. The
 * four race files decide what a hero LEARNS (`set skill[1] = HOLY_BOLT`) and then say nothing
 * whatever about using it; casting lives in `Game.dll`, as a `heroAbility` object hung off
 * `CUnit` beside `attackAbility`/`moveAbility` (docs/reverse-engineering/tinkerworx-repos.md).
 * So the behaviour has to be reconstructed from OBSERVATION of the real client, and there is
 * exactly one systematic record of it:
 *
 *   **Boris_Spider, "Base Abilities for Custom Spells used by AI Casters"**
 *   https://www.hiveworkshop.com/threads/base-abilities-for-custom-spells-cast-by-melee-game-ai-units.193280/
 *   (approved tutorial, last updated 2014-08-16; eleven named contributors)
 *
 * Every rule in `CAST_RULES` below is a line from that thread, quoted next to it. Where the
 * thread lists an ability but records no trigger — it says so with a bare dash — the entry
 * falls through to `classDefault`, which derives one from the ability's own row.
 *
 * Two structural facts from the thread shape the whole file, and both are why this is keyed on
 * the base `code` rather than on a list of Blizzard ability ids:
 *
 *  1. **The AI casts a BASE ABILITY, not a spell.** That is the thread's entire subject: a
 *     custom map's "Thunderwrath" based on Carrion Swarm is cast by the AI exactly when
 *     Carrion Swarm is, because the engine only ever sees `code`. Keying on `code` gives us
 *     the same property for free, and it is the same seam `SPELL_HANDLERS` already uses.
 *  2. **An ability the engine has no rule for is never cast at all** — "the AI will never cast
 *     spells based on Channel-Special". A code that reaches `classDefault` with nothing to
 *     derive is left alone rather than guessed at.
 *
 * What is NOT here, because the sim already does it: **autocast**. "Autocast spells have the
 * same event for firing for their autocast and for their AI use" (post 20), so Heal, Slow,
 * Bloodlust, Curse, Faerie Fire, Frost Armor, Web, Raise Dead and the arrow orbs are
 * handled by ARMING them (see `armAutocasts`) and letting `SimWorld.tickAutocast` — a working,
 * data-driven "should this unit cast right now" — run them.
 */

/** How often a computer's casters are asked. Twice a second: fast enough that a Storm Bolt
 *  lands inside the fight that earned it, slow enough that the scan is nothing. */
export const CAST_PERIOD = 0.5;

/**
 * How many bodies an area spell wants under it.
 *
 * The thread's number, stated for every AoE it describes and never varying: "Will cast if
 * there are at least 2 to 3 units in a group" (Blizzard/Rain of Fire), "at least 2 to 3 units
 * in a cone" (the waves), "2 to 3 units around the caster" (Thunder Clap/War Stomp), "2+
 * enemies standing in the AoE" (Flame Strike), "2 or more enemy units close" (Starfall). The
 * LOW end of the range, because the same thread reports single-target casts slipping through
 * ("I've had breath of fire casted when I was fighting 1 unit vs 1 unit", post 2) — a floor of
 * 3 would forbid what the real client is observed doing.
 */
const CLUSTER = 2;

/**
 * How hurt something has to be before a heal is spent on it.
 *
 * One of the two judgement calls docs/melee-ai.md flagged as having no data behind it. The
 * thread says only "significant/any/moderate damage" (Healing Wave/Heal/Rejuvenation). A
 * quarter of the bar is the reading that keeps a 200-point Holy Light off a Footman with a
 * scratch while still catching anything actually in a fight; the sim's own Heal autocast uses
 * the other reading ("any damage at all", `t.hp >= t.maxHp` refused), and the abilities that
 * want that one are autocasts, which go through it rather than through here.
 */
const HURT = 0.75;

/** …and the caster's own bar, for the panic buttons. Wind Walk is "used when the AI-controlled
 *  units are near death"; Cannibalize is "spammed when a unit is injured, usually around 50%
 *  HP or less" — which is the only number the thread gives for a self-health gate, so it is
 *  the one both take. */
const NEAR_DEATH = 0.5;
/** How long a computer's Footman keeps his shield up after the last piercing blow: 3.0 s on 1.30.4
 *  and on Reforged alike (tools/abilities-lab, the A and C scenes with a Rifleman in them). */
const DEFEND_HOLD = 3;

/** How far a caster looks to decide there is a fight around it. The unit's own acquisition
 *  range — the same "as far as a caster's eyes" the sim's autocast already reaches with
 *  (`SimWorld.autocastSearchRange`) — floored for the casters that carry no weapon to read it
 *  off. 600 is the Priest's `acquire` in UnitWeapons.slk. */
const MIN_LOOK = 600;

/** What the AI never presses, and why each is here. */
const NEVER = new Set<string>([
  // "The regular melee game will use all abilities on the standard Blizzard maps (EXCEPT for
  // transform abilities like Destroyer Form/Bear Form/Crow Form)" — the thread's one blanket
  // exclusion. Post 44 has the reason: a morph is a different unit type, and the AI "would
  // think he lost a unit". Everything with an alternate form is therefore out.
  "AEme", // Metamorphosis
  // …and the two the thread NAMES, which were missing: Bear Form (Druid of the Claw) and Crow
  // Form (Druid of the Talon's Storm Crow Form, `Arav`; Medivh's Raven Form `Amrf`). Reported
  // 2026-12-16 on Test of Balance: the monsters' Druids of the Claw shifted into bears and back
  // again, over and over, instead of fighting.
  "Abrf", "Arav", "Amrf",
  "ANrg", // Robo-Goblin
  "ANcr", // Chemical Rage
  "ANef", // Storm, Earth and Fire — one Brewmaster becomes three units
  "Abur", // Burrow
  // …and Submerge, Burrow's row shape on the Naga (`Asb1`/`Asb2`/`Asb3`). Reported 2026-12-16 on
  // Test of Balance: the monsters' Myrmidons pressed it in the middle of a fight on dry land.
  "ANsu",
  "Aroo", // Root / Uproot
  "Acpf", // Corporeal / Ethereal Form
  "Amil", "Amic", // Call to Arms / back to work
  // Named by the thread with a flat "never":
  "AOfs", // "~Farsight - Unused"
  "AUdp", // "~Death Pact - Never"
  // SENTRY WARD, the developer's call: a Witch Doctor of the default AI's or a creep's plants
  // Healing Wards and Stasis Traps, never this. With no rule of its own it fell through to the
  // summon default below (`[Aeye]` names its ward in `UnitID`), so it went down in every fight,
  // and FIRST, being first on the card (UnitAbilities.slk `[odoc]` "Aeye,Ahwd,Asta").
  "Aeye",
  // ABSORB MANA (the Destroyer), the developer's call. `[Aabs] targs1 = player` with no duration
  // reads as a HEAL below, and the row has no cost and no cooldown, so a Destroyer that stood near
  // anything wounded of its own drained it over and over. Computer+ refuses it too
  // (plus/casting.ts); its mana comes from Devour Magic.
  "Aabs",
  // Economy and errands, which are not casts the AI decides — they belong to the parts of
  // src/ai/ that own the economy (AiPlayer.entangleMines) or to the worker's own job.
  "Aent", // Entangle Gold Mine — AiPlayer.entangleMines issues this one
  "Aeat", // Eat Tree
  "Adtn", // Detonate — a wisp trading itself for a dispel
  "Auns", // Unsummon
  "Ambt", // Replenish (the Moon Well pours itself; see tickReplenish)
  "Ashm", // Shadow Meld — a stance the sim holds, not a spell
  "Amel", "Amed", // the Meat Wagon's corpse cargo (autocast; see armAutocasts)
  // OUR call rather than the thread's, and stated so: each trades a whole unit for one cast,
  // which is a decision no observation in the thread covers. Left off until it can be based
  // on something.
  "Asds", // Kaboom! (Goblin Sapper)
  "Auco", // Unstable Concoction (Batrider)
  // …and the army-logistics spells, for the same reason: the thread records nothing about
  // when the AI blinks or mass-teleports, and a wrong guess moves an army.
  "AHmt", // Mass Teleport
  "AEbl", // Blink
  "ANpr", "ANsa", // Staff of Preservation / Sanctuary
  // MOUNT / DISMOUNT (the Hippogryph Rider): the same "transform" exclusion as the rest — two units
  // become one and back (SimWorld.couple / decouple), a different unit type each way. Reported
  // on Test of Balance: a monster Hippogryph Rider pressed its Dismount and Mount over and over,
  // never fighting. `Acoa`/`Aco2` Mount Hippogryph, `Acoh`/`Aco3` Pick up Archer, `Acoi` the
  // instant pair, `Adec` Dismount (AbilityData.slk; NightElfAbilityStrings.txt names).
  "Acoa", "Aco2", "Acoh", "Aco3", "Acoi", "Adec",
]);

/** Autocasts the AI must NOT simply switch on. Everything else with an `Orderon`/`Orderoff`
 *  pair is armed — see armAutocasts. */
const HAND_AUTOCAST = new Set<string>([
  // Defend is a STANCE wearing the autocast flag (see KNOWN_ABILITIES), and the thread gives
  // it a condition: "Activated in the same manner as Divine Shield, but only if the caster is
  // being attacked by a unit with Piercing damage". It also costs 30% of the Footman's move
  // speed while up, so leaving it on is not free. See tickDefend.
  "Adef",
  // The Moon Well's pour and a worker's Repair/Renew are jobs rather than casts: arming Renew
  // would pull wisps off the economy that src/ai/ has already assigned.
  "Ambt",
]);

/** When the AI wants an ability at all — the thread's trigger, one word. */
type Trigger =
  /** "Spammed at every cool down" — the target search is the only gate. */
  | "spam"
  /** "Uses whenever is available" — fires the moment it is off cooldown. */
  | "ready"
  /** Needs `count` bodies under the area/cone (see CLUSTER). */
  | "cluster"
  /** There is a fight within the caster's own eyes. */
  | "engaged"
  /** The caster is taking hits RIGHT NOW. */
  | "attacked"
  /** The caster's own hit points are below `hp`. */
  | "hurt"
  /** Somebody friendly (the caster included) is below `hp`. */
  | "hurtAlly"
  /** The caster's own MANA is below `hp` — Dark Ritual's whole point. */
  | "manaLow";

/** Which of the legal targets the AI reaches for first. All of these are the thread's. */
type Prefer =
  | "hero" // "has preference to target heroes" (Storm Bolt/Fire Bolt/Frost Bolt)
  | "nonhero" // "Spammed on non-heroes, may target a lone hero" (Hex)
  | "summon" // "Prefers casting on summoned units" (Banish)
  | "mana" // "Spammed on anything with mana" (Mana Burn)
  | "heroMana" // a hero first, then anything with a mana pool (Hurl Boulder)
  | "dying" // "uses it when the target is dying" (Black Arrow)
  | "furthest" // "always cast on the furthest target inside the range" (Parasite)
  | "level" // "may prefer units with higher levels" (Devour)
  | "hurt"; // the most wounded — how a heal picks (SimWorld.autocastTarget does the same)

interface CastRule {
  when: Trigger;
  /** For `cluster`: how many bodies. Defaults to CLUSTER. */
  count?: number;
  /** For `hurt`/`hurtAlly`/`manaLow`: the fraction of the bar. */
  hp?: number;
  prefer?: Prefer;
  /** Re-cast on something already carrying this ability's buff? False (the default) is the
   *  sim's own autocast doctrine — `autocastWants` refuses a target that already wears a buff
   *  from this caster. True is for the spells the thread explicitly reports being spammed
   *  regardless of what is already on the target. */
  restack?: boolean;
  /** "May not be used if air units are present (despite being allowed to hit them to)" —
   *  Thunder Clap / War Stomp, confirmed twice in the thread (the list, and post 34). */
  noAir?: boolean;
  /** Only count a body that a DISPEL would actually do something to — a summon (which it
   *  damages) or something wearing a timed buff. Dispel Magic's quorum is otherwise "any two
   *  enemies", which is every fight. */
  dispellable?: boolean;
  /** A unit-target cluster counted the way Lightning Shield's quorum is: "TOUCHING" — edge to
   *  edge, as the shield's own burn measures (SimWorld.unitsInAreaInternal) — and with
   *  BUILDINGS in the count, because warcraft3.info 176 is explicit that the Ancient of War is
   *  "included in said unit count". The building is one of the bodies the target is standing
   *  against, not one the shield will hurt (tickLightningShields spares structures). */
  touching?: boolean;
  /** Never aim this where the caster's OWN side stands inside `Area1` of the target — itself
   *  included. The spell hurts whoever is beside its wearer, whoever they belong to, and a
   *  caster that shielded a unit tangled with its own camp would be burning its camp. */
  spares?: boolean;
  /** Asked before the rest of the card, whatever slot it sits in. */
  first?: boolean;
  /** Aim at ANYBODY the target rules admit, not only at the enemy: the candidates are every
   *  unit that is not the caster's own, and `castError` (the ability's `targs1` plus its
   *  TARGET_RULES) is the whole filter. For a spell whose target is picked by what it IS rather
   *  than by whose side it is on — Dark Conversion's villagers are a PASSIVE ally of Mal'Ganis
   *  (Human06's `SetPlayerAllianceBJ( Player(6), ALLIANCE_PASSIVE, true, Player(8) )`). */
  anyone?: boolean;
  /** A buff for one of the caster's OWN side that is swinging at an enemy, never the caster
   *  itself — for a row whose `targs1` names no allegiance, which `friendlySpell` would
   *  otherwise read as aimed at the enemy. A row that names `enemy` (a map's re-aimed copy)
   *  is still aimed there. */
  fighterBuff?: boolean;
}

/**
 * The thread, as a table. One row per base ability, quoting the line it comes from.
 *
 * Reading order inside a unit's ability list is the card's own order, and the first rule that
 * fires wins — so a hero presses one button per pass. One row jumps the queue, because it was
 * SEEN to (`first`: Lightning Shield, over the Purge on the same card). For the rest, the thread's own "Future Plans" notes
 * that the AI seems to have preferences BETWEEN spells ("I've noticed that the AI will spam
 * Charm before it casts Forked Lightning") but never established what they are, so nothing
 * here pretends to.
 */
const CAST_RULES: Record<string, CastRule> = {
  // === "Spammed at every cool down" ===================================================
  // "~Chain Lightning - Spammed at every cool down, appears to ignore stunned/disabled
  //  enemies." (The stunned half is not modelled: nothing in our data says a unit is
  //  "disabled" separately from the buff that stunned it.)
  AOcl: { when: "spam", restack: true },
  // "~Frost Nova - Spammed at every cool down" — post 20 disputes the "every" ("it may be
  // casted when the unit is damaged or when the fight begins"), but every reading of it is a
  // spam with a fight around it, which is what a cast range full of enemies already means.
  AUfn: { when: "spam", restack: true },
  // "~Storm Bolt/Fire Bolt/Frost Bolt - Spammed at every cool down, has preference to target
  //  heroes." — and `SetTargetHeroes(not isNewbie)` in common.ai 779 says the same thing
  //  about the AI's aim generally, which is the one targeting preference the SCRIPTS state.
  AHtb: { when: "spam", prefer: "hero", restack: true },
  ANfb: { when: "spam", prefer: "hero", restack: true },
  // HURL BOULDER, the creeps' Storm Bolt (`ACtb`, its own code — sim/spells.ts). Not in the
  // thread; warcraft3.info's "Interacting With Creeps" (article 176) has the golems: "it'll
  // cast Hurl Boulder, which damages and stuns the target. The Golem will prioritize to
  // target hero units that are attacking it." Wowpedia's creep-ability summary adds the
  // second rung — "often prioritizing Heroes or casting units" — which is `heroMana` and is
  // deliberately NOT given to Storm Bolt itself: the thread says only "preference to target
  // heroes" for that one, and a caster tier there would be ours rather than the source's.
  ACtb: { when: "spam", prefer: "heroMana", restack: true },
  // "~Forked Lightning - Spammed on enemy heroes and/or clusters of 2+ enemy units."
  ANfl: { when: "spam", prefer: "hero", restack: true },
  // "~Life Drain - Spammed at every cool down."
  AHdr: { when: "spam", restack: true },
  // "~Mana Burn - Spammed on anything with mana"
  AEmb: { when: "spam", prefer: "mana" },
  // "~Shadow Strike - Spammed at every cool down unless victim is already afflicted with
  //  Shadow Strike (may prefer target that has less then 100% of his health…)" — the
  //  "unless already afflicted" is exactly the no-restack default.
  AEsh: { when: "spam", prefer: "dying" },
  // Parasite: "always cast on the furthest target inside the range" — and an autocast besides,
  // which the sim runs for anybody who has it armed; this is the row for a caster that has not.
  ANpa: { when: "spam", prefer: "furthest" },
  // "~Charm - Spammed on anything that can be targeted; will not target things that can't
  //  attack" — the can't-attack half is the ability's own `targs1` in our data.
  ANch: { when: "spam" },
  // "~Devour - Spammed on anything that can be targeted, may prefer units with higher levels."
  Adev: { when: "spam", prefer: "level" },
  // "~Hex - Spammed on non-heroes, may target a lone hero"
  AOhx: { when: "spam", prefer: "nonhero" },
  // "~Silence - …Preference for units with at least 75 mana as well as player units and
  //  non-heroes over heroes." (An AoE, so the preference picks where the circle goes.)
  ANsi: { when: "cluster", count: 1, prefer: "mana" },
  // "~Soul Burn - Only activates on heroes."
  ANso: { when: "spam", prefer: "hero" },
  // "~Purge -" and "~Cripple -" and "~Acid Bomb -" and "~Drunken Haze -" — listed with no
  // trigger recorded. Spam is the class default for a single-target enemy debuff anyway; the
  // rows exist so the reading is on the record. PURGE prefers a SUMMON, which is what it is
  // for (it deals a summon 400): warcraft3.info 176, "If you are attacking with an army that
  // contains a summoned unit with 200 HP or higher, said unit will be purged unless another
  // unit becomes the target" — observed on the Gnoll Warden and the Renegade Wizard, and the
  // same button on a Spirit Walker.
  Aprg: { when: "spam", prefer: "summon" },
  Acri: { when: "spam" },
  ANab: { when: "spam" },
  ANdh: { when: "spam" },
  // "~Banish - Prefers casting on summoned units."
  AHbn: { when: "spam", prefer: "summon" },
  // "~Sleep - Cast while in combat, seems to prefer non heroes."
  AUsl: { when: "engaged", prefer: "nonhero" },
  // "~Unholy Frenzy -" — no trigger recorded. It is cast on an ALLY and costs that ally
  // health, so it wants a fight to be worth it. `[Auhf] targs1` is "air,ground,organic", with no
  // allegiance flag, so without `fighterBuff` it went on the ENEMY: a camp's Darkweaver
  // (`[ACuf]`) gave the player attacking it +75 % attack speed. Computer+ has the same rule
  // (`friendlyAim`, plus/casting.ts).
  Auhf: { when: "engaged", fighterBuff: true },
  // "~Anti-magic Shell -" — no trigger recorded; a shield is for a unit under fire.
  // `[Aam2]`, the Frozen Throne Banshee's, names `friend,self`; the older `[Aams]` and `[ACam]`
  // name no side, and went on the enemy as Unholy Frenzy did.
  Aams: { when: "engaged", fighterBuff: true },
  // "~Doom -" is not in the thread at all, but is the same single-target enemy curse as its
  // neighbours and would reach the identical class default. Stated rather than derived so the
  // Pit Lord's ultimate is not held hostage to a fallback.
  ANdo: { when: "spam" },
  // Entangling Roots — likewise absent from the thread. Single-target enemy hold.
  AEer: { when: "spam" },
  // Lightning Shield — absent from the thread, and a buff aimed at an ENEMY (it burns whoever
  // stands beside the wearer), so it wants the wearer in a crowd. warcraft3.info 176, of the
  // Renegade Wizard: "When the Renegade Wizard is attacked from afar, it will cast Lightning
  // Shield on any unit that is touching at least two of your other units" — three bodies
  // inside the shield's own `Area1`, the wearer included — and "As Ancient of War (AoW) is
  // included in said unit count, Night Elf oftentimes trigger the effect by placing an Archer
  // between the AoW and a Wisp before attacking the Wizard with the Archer" (`touching`).
  //
  // THE CREEP TRICK is the other half: the wizard never shields a unit its own side is beside
  // (`spares`, the caster itself included), because the shield would burn them. That is why it
  // has to be "attacked from afar", why the same article says it "can be procced by melee
  // units alone, but it requires a bit of finesse" (a melee attacker stands against the wizard,
  // so the wizard is inside its own circle), and why the shielded unit is then walked INTO the
  // camp — and the shield keeps the wizard's name on it, so a creep it finishes pays no
  // experience ("that won't grant you any experience due to Lightning Shield having been cast
  // by Renegade Wizard", ibid.; see SimWorld.shieldCasters).
  //
  // FIRST, though the wizard's card lists Purge before it (`[nwzg] abilList` = ACpu,ACls). In
  // Ark's AoW guides the shield is what answers the opening arrow: on Amazonia (2:21-2:36) the
  // wizard's mana bar falls by one 100 at the shield and by the next 100 at the second shield,
  // 13 s later, with no Purge (75) between; Terenas Stand opens the same way.
  Alsh: { when: "cluster", count: 3, touching: true, spares: true, first: true },
  // Dark Conversion (Mal'Ganis, `ANdc`) — absent from the thread, which covers the melee and
  // creep heroes. Read off the campaign instead: Human06 counts a conversion toward its loss
  // only when the SUMMONING unit is Mal'Ganis himself (`Trig_Malganis_Gains_Convert_Conditions`,
  // `GetSummoningUnit() == udg_MalganisVariable`), and nothing in the map or in h06_green.ai
  // orders him to cast — the map's own conversions are a hidden `UC05` it creates per villager
  // and are not counted. The leaderboard in footage of the original (Normal) climbs 4 → 8 → 32
  // → 44 for Mal'Ganis over the chapter, so the engine's hero AI casts it whenever a villager is
  // in reach — which is the row's own shape: no mana (`Cost1` 0), `Cool1` 0.1, `Rng1` 1000.
  ANdc: { when: "spam", anyone: true },
  // Transmute — absent from the thread. It kills a non-hero for gold, so a live enemy in
  // range is the whole condition.
  ANtm: { when: "spam", prefer: "nonhero" },

  // === "Uses whenever is available" ===================================================
  // "~Finger of Death - Uses whenever is available" (post 36).
  ANfd: { when: "ready", prefer: "hero" },

  // === The area spells — "at least 2 to 3 units" ======================================
  // "~Blizzard/Rain of Fire - Will cast if there are at least 2 to 3 units in a group."
  AHbz: { when: "cluster" },
  ANrf: { when: "cluster" },
  // "~Flamestrike - May be cast if there are 2+ enemies standing in the AoE" (confirmed in
  // post 5: "Flamestrike is used if there at least 2 enemies standing within AOE").
  AHfs: { when: "cluster" },
  // "~Fire Breath/Shockwave/Carrion Swarm/Impale - Will cast if there are at least 2 to 3
  //  units in a cone."
  ANbf: { when: "cluster" },
  ACbf: { when: "cluster" }, // Breath of Frost — the same breath under a code of its own
  AOsh: { when: "cluster" },
  AUcs: { when: "cluster" },
  AUim: { when: "cluster" },
  // "~Fan of Knives - Spams randomly if 2 to 3 enemies around, occasionally also uses on
  //  single targets if attacked."
  AEfk: { when: "cluster" },
  // "~Starfall - Uses when there is 2 or more enemy units close." (post 36)
  AEsf: { when: "cluster" },
  // "~Thunderclap/Warstomp - Will cast if there are 2 to 3 units around the caster. May not
  //  be used if air units are present (despite being allowed to hit them to)."
  AHtc: { when: "cluster", noAir: true },
  AOws: { when: "cluster", noAir: true },
  // SLAM, the creeps' Thunder Clap (`ACtc`, its own code): "The Granite Golem has the ability
  // to … use clap/slam. This occurs if you have 3 units in range of a clap" (warcraft-gym, "A
  // summary on creep mechanics"), so three rather than the thread's two.
  ACtc: { when: "cluster", count: 3, noAir: true },
  // "~Bladestorm - Used at random, appears to use immediately if many enemies nearby."
  AOww: { when: "cluster" },
  // "~Locust Swarm / Voodoo Spirits -" — no trigger recorded; a PBAoE drain field wants
  // bodies around it like every other one.
  AUls: { when: "cluster" },
  // "~Cloud - Spams any defensive building (ranged and/or melee), usually when attacking
  //  towns". We have no Cloud, but Death and Decay and Earthquake are the two point fields
  //  aimed at a base, and neither is in the thread; both take the ordinary cluster gate.
  AUdd: { when: "cluster" },
  AOeq: { when: "cluster" },
  // "~Dispel -" — no trigger recorded. `count: 1` because one summoned unit is already worth
  // a Dispel (it damages summons), which is what the ability is FOR — and `dispellable`
  // because otherwise the quorum is "any enemy", i.e. every fight.
  Adis: { when: "cluster", count: 1, dispellable: true },
  // "~Immolation - Activates only if Immolation deals damage and there are viable targets
  //  present; it may favor use after losing hitpoints". One viable target is the stated bar.
  AEim: { when: "cluster", count: 1 },
  // "~Serpent Ward - Plants near enemies every cool down." / "~Stasis Trap -" (no trigger).
  AOwd: { when: "cluster", count: 1 },
  Asta: { when: "cluster", count: 1 },

  // === Heals and friendly buffs =======================================================
  // "~Healing Wave/Heal/Rejuvenation - Used when caster or any nearby allies take
  //  significant/any/moderate damage."
  AOhw: { when: "hurtAlly", prefer: "hurt" },
  Arej: { when: "hurtAlly", prefer: "hurt" },
  // "~Holy Light/Death Coil - Spam on any nearby Undead units or friendly non-Undead units,
  //  prefers heroes." — i.e. both are used as HEALS by the AI, on opposite polarities, and
  //  our POLARITY_SPELLS already decides which units each may touch.
  AHhb: { when: "hurtAlly", prefer: "hero" },
  AUdc: { when: "hurtAlly", prefer: "hero" },
  // "~Big Bad Voodoo -" (no trigger) and "~Roar/Howl of Terror - Used when engaging enemies".
  AOvd: { when: "engaged" },
  Aroa: { when: "engaged" },
  ANht: { when: "engaged" },
  // "~Spirit-Link - Casts on friendly units that are engaged"
  Aspl: { when: "engaged" },
  // "~Resurrection - Cast if there are friendly dead units nearby." (The bodies themselves are
  //  `castUseError`'s job — it refuses the cast outright when there is nothing to raise.)
  AHre: { when: "ready" },
  // Animate Dead is Resurrection's undead twin and is not in the thread; same gate.
  AUan: { when: "ready" },
  ACad: { when: "ready" },
  // "~Cannibalize - Spammed when a unit is injured, usually around 50% HP or less."
  Acan: { when: "hurt", hp: NEAR_DEATH },

  // === Panic buttons ==================================================================
  // "~Divine Shield - Casts when attacked, often just before the caster is dealt damage or hit
  //  by a non-friendly spell to avoid taking any damage. The health of the unit isn't a factor
  //  for it's casting." — so no `hp` gate, deliberately.
  AHds: { when: "attacked" },
  // "~Mirror Image - Cast if the caster is attacked a certain number of times. Used
  //  immediately if the caster is about to be hit by a spell." (post 34: "Those damn
  //  blademasters always do this to me")
  AOmi: { when: "attacked" },
  // "~Wind Walk - Used when the AI-controlled units are near death"
  AOwk: { when: "hurt", hp: NEAR_DEATH },
  // "~Berserk - Used in combat, will not cast if outnumbered." (the outnumbered half is
  //  checked in `wants`, since it is about the fight and not about the ability)
  Absk: { when: "engaged" },
  // Avatar is not in the thread. It is the Mountain King's own Divine Shield — a self-buff
  // that answers being hit — and takes the same trigger.
  AHav: { when: "attacked" },
  // Mana Shield, likewise absent, is the same shape again.
  ANms: { when: "attacked" },

  // === Summons ========================================================================
  // "~Water Elemental - Casts when caster or nearby allies are engaging enemies." — and every
  // other summon in the game is the same button, so they share the rule. (Feral Spirit, the
  // Beastmaster's three, Phoenix, Inferno, Lava Spawn, Tornado, Pocket Factory, Vengeance,
  // Force of Nature, Carrion Beetles… none of which the thread names individually.)
  AHwe: { when: "engaged" },
  // Dark Portal names its demons in a LIST (`Ndp1`, `nbal,nfel`) rather than in `UnitID`, so the
  // class default cannot see that it summons and would never press it. It is the same button.
  ANdp: { when: "engaged" },

  // === Mana economy ===================================================================
  // Dark Ritual is not in the thread, and it must not reach the class default: it is aimed at
  // a FRIENDLY unit and KILLS it, so "the most wounded ally" would be exactly wrong. Its own
  // tooltip is the rule — a summoned unit, spent when the Lich is short of mana.
  AUdr: { when: "manaLow", hp: NEAR_DEATH, prefer: "summon" },
};

/** The world and the player, as the caster needs them. Kept narrow on purpose: everything
 *  here is either a read of the sim or the one door out (`AiPlayer.order` →
 *  `RtsController.execute`), so a computer's cast is gated exactly as your own click is. */
/**
 * Is this a map script's HELPER rather than anybody's soldier — an invulnerable body of no
 * collision size (`SimUnit.noBody`: no stock unit that moves is one, a map's dummy casters nearly
 * always are)? No player can click one, so a computer neither casts on it nor gives it orders:
 * Test of Balance casts each Smoke Bomb a second time through an unseen `h00Q`, and an allied
 * Computer+ spent its Unholy Frenzy on that.
 */
export function isScriptHelper(u: Pick<SimUnit, "noBody" | "invulnerable">): boolean {
  return u.noBody && u.invulnerable;
}

/**
 * The foes this side can SEE: an invisible enemy under none of our True Sight is not drawn for
 * a player, so a caster must not aim at it either — not a unit spell (`SimWorld.castError`
 * refuses that anyway, issue #378) and not a POINT spell dropped where it stands, which would
 * be the fog bypass by another door. Shared with the Computer+ caster. `own` names the side:
 * detection is a TEAM's (`SimWorld.teamDetects`), and a player with no units casts nothing.
 */
export function seenFoes(world: Pick<SimWorld, "teamDetects">, own: readonly SimUnit[], foes: SimUnit[]): SimUnit[] {
  const team = own[0]?.team;
  if (team === undefined || !foes.some((f) => f.invisible)) return foes;
  return foes.filter((f) => !f.invisible || world.teamDetects(team, f.x, f.y, f));
}

export interface CasterView {
  world: SimWorld;
  player: number;
  /** The ability row behind one of a unit's ability slots (`SimAbility.id`). */
  def(abilityId: string): AbilityDef | undefined;
  /** `AiPlayer.hostileTo` — creeps and neutral-hostile included. */
  hostile(u: SimUnit): boolean;
  /**
   * Is this an ALLIED PLAYER's unit — somebody a friendly spell may legally land on?
   *
   * Not simply "not hostile": a Goblin Merchant and a critter are neither ours nor an enemy's,
   * and a Paladin has no business spending mana on either. Optional because only the Computer+
   * caster reads it (plus/casting.ts); the classic one plays the enemy's fight and its own and
   * never looked past `hostile`.
   */
  allied?(u: SimUnit): boolean;
  /** `AiPlayer.order`. */
  order(cmd: Command): boolean;
  /**
   * An extra gate on the DELIBERATE casts alone — the ones `tryCast` aims — asked after
   * `canAct` and after the autocasts have been armed. Optional because only the creep caster
   * (src/ai/creeps.ts) has one: a creep presses nothing until its camp is in a fight, while a
   * computer player's Priest is at war from the first second. Left out, a Harpy Queen would
   * Cyclone a Peasant walking past her camp — a cast that aggroes nobody in the real game
   * because the creep never makes it.
   */
  engaged?(u: SimUnit): boolean;
  /**
   * A target this caster's own judgement will not spend `code` on, though the cast would be
   * LEGAL — asked beside `castError` in the target pick. Optional for the same reason as
   * `engaged`: only the creep caster has one, Ensnare's "only what arrives after the fight
   * began" (SimWorld.creepNetRefused), which is a rule about how a camp chooses and so no
   * business of the sim's target door.
   */
  refuses?(u: SimUnit, code: string, t: SimUnit): boolean;
  /**
   * Asked when a deliberate cast has its target and would go out: is it left for now? Only the
   * creep caster has one: the original's creeps do not press a button the moment they may
   * (src/ai/creeps.ts, CREEP_WAIT).
   */
  hesitates?(u: SimUnit, code: string): boolean;
  /** Does this spell that answers being hit go up as soon as there is a fight? The creep caster's too. */
  early?(code: string): boolean;
  /** How many bodies a cluster spell wants, where this caster's number is not the rule's. */
  quorum?(code: string): number | undefined;
  /** An AUTOCAST this caster presses like any other button, the sim's own search leaving it alone
   *  (`CREEP_PRESSED`). The creep caster's too. */
  byHand?(u: SimUnit, code: string): boolean;
  /** How far off a single-target spell looks for its body, where that is not the row's cast range.
   *  The creep caster's too: its Devour is walked up to (creeps.ts CREEP_WALKS_UP). */
  reach?(u: SimUnit, code: string, castRange: number): number;
  /** What an ENEMY is worth to a single-target spell, in place of the shared ladder's answer
   *  (plus/targeting.ts `spellValue`) — a map AI's own, for a map whose fights are not a melee
   *  game's (test-of-balance/spells.ts). Read by the Computer+ caster alone. */
  worth?(u: SimUnit, code: string, t: SimUnit): number;
  /** An enemy that does not count towards an AREA spell's quorum. The same caster's, as above. */
  uncounted?(u: SimUnit, code: string, t: SimUnit): boolean;
}

/** One computer player's casters. */
export class AiCaster {
  /** Each of our units' hit points at the END of the previous pass — the "is it being
   *  attacked" signal Divine Shield and Mirror Image turn on. Health the AI can see on its own
   *  units is not privileged information, and a drop over half a second is the plainest
   *  reading of "attacked" there is. */
  private lastHp = new Map<number, number>();

  /** While a cast ANSWERS somebody (`answer`): who, and with which spell. Null between calls. */
  private answering: { to: SimUnit; code: string } | null = null;

  constructor(private readonly view: CasterView) {}

  /** The view's questions again, where a saved game brought this back without them. */
  rewire(view: CasterView): void {
    Object.assign(this.view, view);
  }

  /** Everybody on our side, and every foe of ours that one of them can see. */
  private sides(): { own: SimUnit[]; foes: SimUnit[] } {
    const own: SimUnit[] = [];
    const foes: SimUnit[] = [];
    for (const u of this.view.world.units.values()) {
      if (u.hp <= 0 || isScriptHelper(u)) continue;
      if (u.owner === this.view.player) own.push(u);
      else if (this.view.hostile(u)) foes.push(u);
    }
    return { own, foes: seenFoes(this.view.world, own, foes) };
  }

  /** Press `code` at once, at `to`: a creep's answer to whoever struck its camp (CreepCaster). The rules
   *  are the ordinary pass's; only WHO an enemy spell is aimed at is given. True if it went out. */
  answer(u: SimUnit, code: string, to: SimUnit): boolean {
    if (!this.canAct(u) || (this.view.engaged && !this.view.engaged(u))) return false;
    this.answering = { to, code };
    try {
      const { own, foes } = this.sides();
      return this.tryCast(u, own, foes);
    } finally {
      this.answering = null;
    }
  }

  pass(): void {
    const { own, foes } = this.sides();
    for (const u of own) {
      if (!this.canAct(u)) continue;
      this.armAutocasts(u);
      this.tickDefend(u);
      if (this.view.engaged && !this.view.engaged(u)) continue;
      this.tryCast(u, own, foes);
    }
    this.lastHp.clear();
    for (const u of own) this.lastHp.set(u.id, u.hp);
  }

  /** Is this one of ours worth asking at all? */
  private canAct(u: SimUnit): boolean {
    // A creep that is a STRUCTURE casts too: the Forgotten One plants its tentacles from where it
    // sits (`[nfgo]` ACtn; 24 of them in eight tests, tools/creep-lab).
    if ((u.building && !u.isCreep) || u.paused || u.stunned || u.silenced || u.isIllusion || u.morphT > 0) return false;
    // A HIDDEN unit is a script's dummy (Human06's `UC05`, made, hidden and ordered to convert
    // one particular villager): it picks no fights of its own (SimUnit.hidden), and a cast of
    // ours would replace the order the script gave it.
    if (u.hidden) return false;
    // THE TRAP (docs/melee-ai.md): Blizzard, Starfall, Tranquility and Death and Decay are
    // CHANNELLED, and a fresh order is what cancels a channel. A chooser that runs twice a
    // second and does not skip a unit already casting would start Starfall forever and finish
    // it never.
    if (u.order === "cast") return false;
    // A worker is the economy's, not the captain's — the same line `AiPlayer.army` draws for
    // the Ghoul, from the other side: `isPeon` is the CLASSIFICATION (the nine harvest-and-
    // build units), so a Ghoul still fights and still eats corpses while a Peasant is left to
    // mine. And nobody mid-job is interrupted for a spell.
    if (u.isPeon || u.order === "harvest" || u.order === "return" || u.order === "repair") return false;
    if (u.constructing || u.repair) return false;
    return true;
  }

  // ======================================================================================
  //  Autocast — "their autocast doesn't have to be enabled for AIs"
  // ======================================================================================

  /**
   * Switch on every autocast the unit owns.
   *
   * Post 20 of the thread: "autocast spells have the same 'event for firing' for their
   * autocast and for their AI use (which means their autocast doesn't have to be enabled for
   * IAs)". The engine's AI has one code path for both; we have `SimWorld.tickAutocast`, which
   * is that code path — so arming the toggle reproduces the observed behaviour with the
   * machinery that already exists, rather than a second copy of it in here.
   *
   * That covers Heal, Inner Fire, Slow, Bloodlust, Curse, Faerie Fire, Frost Armor, Abolish
   * Magic, Web, Raise Dead, the Meat Wagon's Get Corpse and every arrow orb —
   * "~Searing Arrows - Uses it whenever the CD is off", "~Cold Arrows - PREFERRED over Searing
   * Arrows in the case the hero/unit has both spells" (which is `src/sim/orbs.ts`' priority
   * ladder, not a decision made here).
   *
   * ARMED, never toggled (`arm`): a player's button is one-at-a-time — switching one autocast
   * on switches the unit's others off (SimWorld.toggleAutocast) — and "doesn't have to be
   * enabled" means the AI is not under that rule. Toggled, a unit with TWO autocasts flipped
   * between them every pass and only ever ran half of each: the Kobold Geomancer's Slow and
   * Abolish Magic, a Priest's Heal and Inner Fire (issue #176).
   */
  private armAutocasts(u: SimUnit): void {
    for (const ab of u.abilities) {
      if (ab.level < 1 || ab.autocastOn) continue;
      const def = this.view.def(ab.id);
      if (!def?.autocast) continue;
      if (NEVER.has(def.code) || HAND_AUTOCAST.has(def.code) || isRepairCode(def.code)) continue;
      if (!this.view.world.unitMeets(u, ab.id)) continue;
      this.view.order({ c: "autocast", unitId: u.id, code: ab.code, arm: true });
    }
  }

  /**
   * Defend (`Adef`), the one autocast with a condition of its own.
   *
   * "~Defend - Activated in the same manner as Divine Shield, but only if the caster is being
   * attacked by a unit with Piercing damage (If ability is set to shield against Magic damage
   * as well)." BEING ATTACKED is the word for it: an archer merely standing near raises nothing.
   * The shield goes up on the first Pierce blow that lands (`SimUnit.piercedAt`) and comes down DEFEND_HOLD after the last — which is what the measured
   * clients do, and why a computer's Footmen are not walking about at 70% of their speed.
   */
  private tickDefend(u: SimUnit): void {
    const ab = u.abilities.find((a) => a.code === "Adef" && a.level >= 1);
    if (!ab || !this.view.world.unitMeets(u, ab.id)) return;
    const want = this.view.world.elapsed - u.piercedAt < DEFEND_HOLD;
    if (want !== ab.autocastOn) this.view.order({ c: "autocast", unitId: u.id, code: "Adef" });
  }

  // ======================================================================================
  //  The deliberate casts
  // ======================================================================================

  /** One button per unit per pass: a rule marked `first`, then the card's own order. */
  private tryCast(u: SimUnit, own: SimUnit[], foes: SimUnit[]): boolean {
    return this.tryCard(u, own, foes, true) || this.tryCard(u, own, foes, false);
  }

  private tryCard(u: SimUnit, own: SimUnit[], foes: SimUnit[], first: boolean): boolean {
    for (const ab of u.abilities) {
      if (ab.level < 1 || ab.cooldownLeft > 0) continue;
      if (this.answering && ab.code !== this.answering.code) continue;
      const def = this.view.def(ab.id);
      if (!!(def && CAST_RULES[def.code]?.first) !== first) continue;
      if (!def || def.target === "passive" || (def.autocast && !this.view.byHand?.(u, def.code))) continue;
      if (NEVER.has(def.code) || HAND_AUTOCAST.has(def.code) || isRepairCode(def.code)) continue;
      const lvl = def.levelData[Math.min(ab.level, def.levelData.length) - 1];
      if (!lvl) continue;
      const rule = CAST_RULES[def.code] ?? classDefault(def, lvl);
      if (!rule) continue;
      // Mana, cooldown, the upgrade gate, and "is there even a corpse" — asked of the sim, at
      // the same door the player's click asks (`castUseError`), so the AI can never be more
      // permissive than the button.
      if (this.view.world.castUseError(u.id, ab.code) !== null) continue;
      if (!this.wants(u, def, rule, foes)) continue;
      if (this.aim(u, ab.code, def, lvl, rule, own, foes)) return true;
    }
    return false;
  }

  /** The trigger half: does the caster want this ability RIGHT NOW, before anything is aimed?
   *  The gates that need the aim (cluster size, a wounded ally) are asked in `aim`. */
  private wants(u: SimUnit, def: AbilityDef, rule: CastRule, foes: SimUnit[]): boolean {
    if (stripsOwnShield(def.code, u)) return false;
    switch (rule.when) {
      case "spam":
      case "ready":
      case "cluster":
      case "hurtAlly":
        return true;
      case "engaged":
        // "~Berserk - Used in combat, WILL NOT CAST IF OUTNUMBERED." The one trigger in the
        // thread that counts both sides, so it is asked here rather than made a rule field.
        if (def.code === "Absk" && this.outnumbered(u, foes)) return false;
        return foes.some((f) => near(u, f, this.lookRange(u)));
      case "attacked":
        if (this.view.early?.(def.code) && foes.some((f) => near(u, f, this.lookRange(u)))) return true;
        return this.underAttack(u, foes);
      case "hurt":
        return u.hp / Math.max(1, u.maxHp) <= (rule.hp ?? HURT);
      case "manaLow":
        return u.maxMana > 0 && u.mana / u.maxMana <= (rule.hp ?? NEAR_DEATH);
    }
  }

  /** Point the ability at something and issue the cast. Returns true if one went out. */
  private aim(
    u: SimUnit,
    code: string,
    def: AbilityDef,
    lvl: AbilityLevel,
    rule: CastRule,
    own: SimUnit[],
    foes: SimUnit[],
  ): boolean {
    if (def.target === "unit") {
      const t = this.pickTarget(u, code, def, lvl, rule, own, foes);
      if (!t || this.view.hesitates?.(u, code)) return false;
      return this.view.order({ c: "cast", unitId: u.id, code, targetId: t.id, x: 0, y: 0, queued: false });
    }
    const spot = this.pickSpot(u, code, def, lvl, rule, own, foes);
    if (!spot || this.view.hesitates?.(u, code)) return false;
    return this.view.order({ c: "cast", unitId: u.id, code, targetId: 0, x: spot.x, y: spot.y, queued: false });
  }

  /**
   * The best legal target for a single-target cast.
   *
   * Legality is `SimWorld.castError` — the click-time gate, which already knows about
   * `targs1`, magic immunity, invulnerability, spell polarity (Holy Light on the undead) and
   * everything else the data says. This function only decides WHICH of the legal ones, off the
   * thread's preferences.
   *
   * Reach is the spell's own `Rng1` and nothing more. An autocast may walk to its work
   * (`autocastSearchRange`), but a deliberate cast that did would march a Lich out of his
   * army to Frost Nova something he can see and not reach.
   */
  private pickTarget(
    u: SimUnit,
    code: string,
    def: AbilityDef,
    lvl: AbilityLevel,
    rule: CastRule,
    own: SimUnit[],
    foes: SimUnit[],
  ): SimUnit | null {
    // A row that names a side says for itself who it is for; `fighterBuff` answers for the rest.
    const named = friendlySpell(def);
    const fighterBuff = !!rule.fighterBuff && !named && !targetFlagSet(def.targetFlags).has("enemy");
    const friendly = fighterBuff || named;
    const reach = this.view.reach?.(u, code, lvl.castRange) ?? lvl.castRange;
    const pool = rule.anyone ? this.others(u, reach) : friendly ? own : foes;
    let best: SimUnit | null = null;
    let bestScore = -Infinity;
    for (const t of pool) {
      if (t.building && !friendly) continue; // a building is not who a caster is fighting
      if (this.answering && !friendly && t !== this.answering.to) continue;
      if (fighterBuff && (t === u || !attacking(t, foes))) continue;
      if (rule.fighterBuff && friendly && buffOnItsWay(u, t, code, own)) continue;
      if (!near(u, t, reach)) continue;
      if (!rule.restack && this.alreadyOn(t, lvl)) continue;
      if (rule.when === "hurtAlly" && t.hp / Math.max(1, t.maxHp) > (rule.hp ?? HURT)) continue;
      // A unit-target CLUSTER (Lightning Shield): the circle is drawn around the candidate,
      // and it has to catch the quorum — the candidate itself included, at distance zero.
      if (rule.when === "cluster" && this.catchment(u, t.x, t.y, def, lvl, rule, pool, friendly).length < this.quorum(code, rule)) continue;
      if (rule.spares && this.burnsOwn(t, lvl, own)) continue;
      if (this.view.world.castError(u.id, code, t.id) !== null || wastedOnImmune(code, t)) continue;
      if (this.view.refuses?.(u, code, t)) continue;
      const s = this.score(u, t, rule.prefer);
      if (s > bestScore) {
        bestScore = s;
        best = t;
      }
    }
    return best;
  }

  /** How many bodies a cluster spell wants: the view's own number, the rule's, or CLUSTER. */
  private quorum(code: string, rule: CastRule): number {
    return this.view.quorum?.(code) ?? rule.count ?? CLUSTER;
  }

  /** Higher is better; ties break toward the nearest, which is the sim's own tie-break for a
   *  hostile autocast pick (`autocastTarget`). */
  private score(u: SimUnit, t: SimUnit, prefer: Prefer | undefined): number {
    const d = Math.hypot(t.x - u.x, t.y - u.y);
    const near1 = 1 - d / 10000; // ≤1, so it only ever breaks a tie
    switch (prefer) {
      case "hero": return (t.isHero ? 10 : 0) + near1;
      case "nonhero": return (t.isHero ? 0 : 10) + near1;
      case "summon": return (t.isSummon ? 10 : 0) + near1;
      case "mana": return (t.mana >= SILENCE_MANA ? 10 : t.maxMana > 0 ? 5 : 0) + near1;
      case "heroMana": return (t.isHero ? 20 : t.maxMana > 0 ? 10 : 0) + near1;
      case "dying": return (1 - t.hp / Math.max(1, t.maxHp)) * 10 + near1;
      case "level": return t.level + near1;
      case "hurt": return (1 - t.hp / Math.max(1, t.maxHp)) * 10 + near1;
      case "furthest": return d;
      default: return near1;
    }
  }

  /**
   * Where a point / no-target ability goes.
   *
   * Three shapes, and the ability's own row says which it is:
   *  * a **wave** (`DIRECTIONAL_WAVES`'s directional family) — the click only picks a DIRECTION,
   *    so the count is over a corridor `DataC` long and `Area1` wide, the same geometry
   *    `SPELL_HANDLERS`' wave entries sweep;
   *  * a **circle** — `Area1` around the clicked point;
   *  * **no target at all** — the circle is centred on the caster and the "point" is where he
   *    already stands.
   */
  private pickSpot(
    u: SimUnit,
    code: string,
    def: AbilityDef,
    lvl: AbilityLevel,
    rule: CastRule,
    own: SimUnit[],
    foes: SimUnit[],
  ): { x: number; y: number } | null {
    const friendly = friendlySpell(def);
    const need = rule.when === "cluster" ? this.quorum(code, rule) : (this.view.quorum?.(code) ?? (friendly ? 1 : 0));
    const pool = friendly ? own : foes;

    if (def.target === "none") {
      // A self-buff already in force is not re-cast. This is the same no-restack rule
      // `pickTarget` applies to somebody else, asked of the caster — and it is what keeps
      // Immolation from being TOGGLED off half a second after it was lit (`AEim` is a toggle:
      // pressing it again douses it), and Divine Shield, Avatar, Mana Shield, Wind Walk and
      // Berserk from being paid for twice.
      if (!rule.restack && this.alreadyOn(u, lvl)) return null;
      const hits = this.catchment(u, u.x, u.y, def, lvl, rule, pool, friendly);
      if (hits.length < need) return null;
      if (rule.noAir && hits.some((t) => t.flying)) return null;
      // A no-target cast is aimed at nothing — `issueCast` ignores the point entirely — but
      // the caster's own spot is what every other route in passes (see tickAutocast's corpse
      // branch), so it is what this passes too.
      return { x: u.x, y: u.y };
    }

    // FORCE OF NATURE IS AIMED AT THE TREES, not at anybody — `[AEfn] targs1` is "tree" alone,
    // and it is the one point spell in the game whose target is not a body. Scored like an area
    // spell it went down on whichever ENEMY caught the most bodies, which is a spot with trees
    // in it only by luck: `fellTrees` raises one Treant per felled tree, so a point with no
    // trunk inside `Area1` summons nothing and still spends `Cost1` 100 and `Cool1` 20. One
    // trunk is the whole requirement here — this caster keeps no quorum of its own.
    if (treeAim(def)) return treeSpots(this.view, u, code, lvl, foes, 1)[0] ?? null;

    const wave = DIRECTIONAL_WAVES.has(def.code);
    const reach = wave ? waveDistance(def, lvl) : lvl.castRange;
    let best: { x: number; y: number } | null = null;
    let bestCount = need - 1;
    for (const t of pool) {
      if (this.answering && !friendly && t !== this.answering.to) continue;
      if (!near(u, t, reach)) continue;
      const hits = wave
        ? this.corridor(u, t, def, lvl, pool, friendly)
        : this.catchment(u, t.x, t.y, def, lvl, rule, pool, friendly);
      if (hits.length <= bestCount) continue;
      if (rule.noAir && hits.some((o) => o.flying)) continue;
      if (this.view.world.castError(u.id, code, 0, t.x, t.y) !== null) continue;
      bestCount = hits.length;
      best = { x: t.x, y: t.y };
    }
    return best;
  }

  /** Who a circle centred on (x, y) would actually catch — the ability's own `targs1`, asked
   *  of the sim (`targsAdmit`), so a War Stomp counts what a War Stomp hits. */
  private catchment(
    u: SimUnit,
    x: number,
    y: number,
    def: AbilityDef,
    lvl: AbilityLevel,
    rule: CastRule,
    pool: SimUnit[],
    friendly: boolean,
  ): SimUnit[] {
    const area = lvl.area || MIN_LOOK;
    const out: SimUnit[] = [];
    for (const t of pool) {
      if (Math.hypot(t.x - x, t.y - y) - (rule?.touching ? t.radius : 0) > area) continue;
      if (!this.counts(u, t, def, rule, friendly)) continue;
      out.push(t);
    }
    return out;
  }

  /** Would a shield on `t` burn the caster's own side? Anything of ours standing where the
   *  shield's burn reaches — measured as the burn measures it (edge to edge, structures and
   *  the wearer spared, see SimWorld.tickLightningShields), and the caster counts. */
  private burnsOwn(t: SimUnit, lvl: AbilityLevel, own: SimUnit[]): boolean {
    const area = lvl.area || MIN_LOOK;
    for (const o of own) {
      if (o === t || o.building || o.invulnerable || o.hidden) continue;
      if (Math.hypot(o.x - t.x, o.y - t.y) - o.radius <= area) return true;
    }
    return false;
  }

  /** …and who a wave aimed through `at` would sweep: the corridor from the caster, as long and
   *  as wide as the wave itself (`waveDistance` / `waveHalfWidth` — which column each of those
   *  is depends on the family; mirrors `lineTargets` in sim/spells.ts). */
  private corridor(u: SimUnit, at: SimUnit, def: AbilityDef, lvl: AbilityLevel, pool: SimUnit[], friendly: boolean): SimUnit[] {
    const dist = waveDistance(def, lvl);
    const half = waveHalfWidth(def, lvl);
    const dx = at.x - u.x;
    const dy = at.y - u.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const out: SimUnit[] = [];
    for (const t of pool) {
      const px = t.x - u.x;
      const py = t.y - u.y;
      const along = px * ux + py * uy;
      if (along < 0 || along > dist) continue;
      if (Math.abs(px * -uy + py * ux) > half + t.radius) continue;
      if (!this.counts(u, t, def, undefined, friendly)) continue;
      out.push(t);
    }
    return out;
  }

  /** Does this unit count toward an area spell's quorum? */
  private counts(u: SimUnit, t: SimUnit, def: AbilityDef, rule: CastRule | undefined, friendly: boolean): boolean {
    if (t === u && !friendly) return false;
    if (t.invulnerable) return false;
    // A structure the target is TOUCHING is counted without asking `targs1`: Lightning Shield
    // says "ground", which no building is, and the Ancient of War still counts (see `touching`).
    if (t.building && rule?.touching && !friendly) return true;
    if (!this.view.world.targsAdmit(t, def.targetFlags)) return false;
    if (friendly) {
      // A friendly field is worth casting for units it will actually change: hurt ones for a
      // heal, and never a full-health army for a Tranquility.
      if (rule?.when === "hurtAlly" && t.hp / Math.max(1, t.maxHp) > (rule.hp ?? HURT)) return false;
      return true;
    }
    if (t.building) return false; // enemy buildings do not make a "group of units"
    if (rule?.prefer === "mana" && t.mana < SILENCE_MANA) return false; // Silence's own bar
    // A stun (and Doom) is not something the dispel would take — `survivesDispel`.
    if (rule?.dispellable && !t.isSummon && !t.buffs.some((b) => !survivesDispel(b) && clockedBuff(b))) return false;
    return true;
  }

  // --- the fight, as the AI reads it ---------------------------------------------------

  /** Has this unit lost hit points since the previous pass, or is something visibly swinging
   *  at it? Either is "attacked" for Divine Shield's purposes — and the thread is explicit
   *  that it fires "often just before the caster is dealt damage", which is the second half. */
  private underAttack(u: SimUnit, foes: SimUnit[]): boolean {
    const was = this.lastHp.get(u.id);
    if (was !== undefined && u.hp < was) return true;
    return foes.some((f) => f.targetId === u.id && near(f, u, (f.weapon?.range ?? 0) + 100));
  }

  /** `SetHeroesFlee`'s other half — Berserk's "will not cast if outnumbered". Counted inside
   *  the caster's own eyes, both sides, workers and buildings left out of it. */
  private outnumbered(u: SimUnit, foes: SimUnit[]): boolean {
    const look = this.lookRange(u);
    let them = 0;
    for (const f of foes) if (!f.building && !f.isPeon && near(u, f, look)) them++;
    let us = 0;
    for (const a of this.view.world.units.values()) {
      if (a.hp <= 0 || a.building || a.isPeon || this.view.hostile(a)) continue;
      if (a.owner !== this.view.player) continue;
      if (near(u, a, look)) us++;
    }
    return them > us;
  }

  /** Already carrying a buff this rank of the ability applies. The sim's own no-restack rule
   *  (`autocastWants` → `findBuffFrom`), narrowed to THIS ability's buff ids so two different
   *  spells never block each other. Case-insensitively, because Blizzard's own data disagrees
   *  with itself about buff-id case (see `AbilityRegistry.buff`). */
  /** Every living unit within `reach` of `u` that is not this player's own — the candidates
   *  of an `anyone` rule. Hidden ones are left out (no spell may be aimed at them anyway). */
  private others(u: SimUnit, reach: number): SimUnit[] {
    const out: SimUnit[] = [];
    for (const t of this.view.world.units.values()) {
      if (t.hp <= 0 || t.owner === this.view.player || t.hidden) continue;
      if (near(u, t, reach)) out.push(t);
    }
    return out;
  }

  private alreadyOn(t: SimUnit, lvl: AbilityLevel): boolean {
    if (!lvl.buffs.length) return false;
    const want = lvl.buffs.map((b) => b.toLowerCase());
    return t.buffs.some((b) => b.buffId && want.includes(b.buffId.toLowerCase()));
  }

  private lookRange(u: SimUnit): number {
    return Math.max(u.weapon?.acquire ?? 0, MIN_LOOK);
  }
}

/** "Preference for units with at least 75 mana" — the thread's own number, for Silence and
 *  reused by every "has mana worth burning" preference. */
const SILENCE_MANA = 75;

/**
 * Would pressing `code` THROW AWAY the caster's own invulnerability?
 *
 * Mirror Image "Dispels all magic from the Blademaster" (`[AOmi]` Ubertip) — ALL of it, which
 * the sim reads literally (`SimWorld.startMirrorImage` calls `wipeAllStatus`), so a Blademaster
 * that presses it under a Potion of Invulnerability (or any other `invuln` buff) is dispelling
 * his own shield in the middle of the fight it was drunk for. The developer's: "make sure that
 * the AI doesn't use Mirror Image while under the effect of invulnerability". Asked by every
 * caster that can press it — this file's `wants`, plus/casting.ts `wants` and plus/index.ts
 * `mirrorVanguard`.
 */
export function stripsOwnShield(code: string, u: Pick<SimUnit, "invulnerable">): boolean {
  return code === "AOmi" && u.invulnerable;
}

/** Is this ability aimed at friends? The same expression `SimWorld.tickAutocast` derives from
 *  `targs1`, and for the same reason: the ability's own Targets Allowed is the only thing that
 *  knows, and a hard-coded list would drift from it.
 *
 *  Exported, along with `waveDistance` and `near` below, because the Computer+ caster
 *  (src/ai/plus/casting.ts) reads the same three facts off the same rows. They are the parts
 *  of this file that are not a JUDGEMENT — a spell's polarity, a wave's reach and hull-to-hull
 *  distance are the data's, and two casters disagreeing about them would be a bug in one of
 *  them rather than a difference in how they play. */
export function friendlySpell(def: AbilityDef): boolean {
  const F = targetFlagSet(def.targetFlags);
  return !F.has("enemy") && (F.has("friend") || F.has("self") || F.has("player"));
}

/**
 * IMPALE'S OWN META GROUP — the one wave family whose Data columns are numbered differently.
 *
 * `Units\\AbilityMetaData.slk` declares three wave groups (see DIRECTIONAL_WAVES in
 * data/abilities.ts): `Osh1..4` (AOsh,ACsh,ACst), `Ucs1..4` (AUcs,ANbf,ACbc,ACbf,ACca,ACcv) and
 * `Uim1..4` (AUim,ACmp). The first two put the DISTANCE in `DataC`; Impale puts it in `DataA`
 * and its `DataC` is the DAMAGE — `UI\\WorldEditStrings.txt` names them `Uim1` **Wave Distance**
 * (600), `Uim2` Wave Time, `Uim3` **Damage Dealt** (75/120/165), `Uim4` Air Time.
 *
 * Which is why the family has to be a list and could not be a column-order guess. Read `DataC`
 * first and Impale's reach comes back as **75** — its damage — so no enemy is ever inside it,
 * the corridor sweeps nothing, and the Crypt Lord never presses the button at all. That was the
 * bug, in both casters at once, and it is exactly the kind of disagreement with the sim these
 * shared helpers exist to prevent: sim/spells.ts' own `AUim` handler reads `d(lvl, 0, 600)`.
 */
const IMPALE_WAVE = new Set<string>(["AUim", "ACmp"]);

/** A wave's reach — `DataC` "Distance" for the Shock Wave / Carrion Swarm family, `DataA` for
 *  the Impale group, whose meta group numbers its columns differently (see `IMPALE_WAVE` and
 *  the handlers in sim/spells.ts). Falls back to the cast range, then to the family's 700, for
 *  a custom row that fills neither. */
export function waveDistance(def: AbilityDef, lvl: AbilityLevel): number {
  const col = IMPALE_WAVE.has(def.code) ? lvl.data[0] : lvl.data[2];
  if (Number.isFinite(col) && col > 0) return col;
  return lvl.castRange || 700;
}

/** …and HALF its width, which the same split governs: `Area1` is the whole width for Impale
 *  (`(lvl.area || 250) / 2` in its handler) and the half-width for the Shock Wave / Carrion
 *  Swarm family (`lvl.area || 125` in theirs). Mirrors sim/spells.ts either way, so the
 *  corridor a caster scores is the corridor the wave actually sweeps — read as a half-width
 *  for both, Impale's 250 became a 500-wide lane and counted bodies the tendrils miss. */
export function waveHalfWidth(def: AbilityDef, lvl: AbilityLevel): number {
  if (IMPALE_WAVE.has(def.code)) return (lvl.area || 250) / 2;
  return lvl.area || 125;
}

/**
 * Is this row aimed at TREES rather than at anybody — Force of Nature's shape?
 *
 * `Units\AbilityData.slk [AEfn] targs1` is **"tree"** and nothing else, and that is the whole
 * test: the flag also turns up on rows that merely ALLOW a tree among their targets (Purge
 * names "air,ground,ward,vuln,invu,tree"), and those are aimed at bodies like anything else. A
 * row that names no body at all has named the forest.
 */
export function treeAim(def: AbilityDef): boolean {
  const F = targetFlagSet(def.targetFlags);
  return F.has("tree") && !F.has("ground") && !F.has("air") && !F.has("structure");
}

/** How many trees a tree-aimed spell will consider. A cap on the SEARCH rather than on the
 *  ability: `[AEfn] Rng1` is 800 and a forest inside 800 units of a hero is a lot of trunks,
 *  while the nearest few dozen already hold every clump worth felling. OURS. */
const TREE_CANDIDATES = 48;

/**
 * WHERE THE TREES ARE — Force of Nature's aim, and the only spot search either caster runs
 * that does not look at a body. Nearest the FIGHT first; empty when there is no cast to make.
 *
 * Two questions, in the order a player asks them:
 *
 *  1. **Is there a cast at all?** `SimWorld.fellTrees` turns up to `DataA` trees inside `Area1`
 *     of the point into Treants, one each, so a point with no tree inside it summons NOTHING
 *     and still charges the full `Cost1` 100 and `Cool1` 20. Every candidate here IS a tree —
 *     a circle drawn on a trunk always catches at least that trunk, which a circle drawn on a
 *     Grunt does not.
 *  2. **Which treeline?** The one the Treants can reach somebody from. They are summoned to
 *     fight (`Dur1` 60 — a minute of two to four bodies), so the clump nearest the enemy wins
 *     and the stand behind the hero is the wrong one however many trees are in it.
 *
 * `need` is the caller's: the classic caster asks for one trunk (it keeps no quorum of its
 * own), Computer+ for its difficulty's clump — never more than the rank can actually fell.
 */
export function treeSpots(
  view: CasterView, u: SimUnit, code: string, lvl: AbilityLevel, foes: SimUnit[], need: number,
): Array<{ x: number; y: number }> {
  const reach = lvl.castRange || 800;
  const area = lvl.area || 150;
  // `nearestTrees` PADS to its limit — it answers with the nearest trees whether or not they
  // are inside the radius, which is why every caller re-filters (`SimWorld.fellTrees` does).
  const inReach = view.world.nearestTrees(u.x, u.y, reach, TREE_CANDIDATES)
    .filter((t) => Math.hypot(t.x - u.x, t.y - u.y) <= reach);
  const out: Array<{ x: number; y: number; d: number }> = [];
  for (const t of inReach) {
    let clump = 0;
    for (const o of inReach) if (Math.hypot(o.x - t.x, o.y - t.y) <= area) clump++;
    if (clump < Math.max(1, need)) continue;
    if (view.world.castError(u.id, code, 0, t.x, t.y) !== null) continue;
    let d = Infinity;
    for (const f of foes) if (!f.building) d = Math.min(d, Math.hypot(f.x - t.x, f.y - t.y));
    out.push({ x: t.x, y: t.y, d });
  }
  out.sort((a, b) => a.d - b.d);
  return out.map(({ x, y }) => ({ x, y }));
}

/** Is another of ours already casting `code` on `t`? `alreadyOn` sees a buff only once it lands,
 *  so two Banshees pressing in one pass put two shells on one body. */
function buffOnItsWay(u: SimUnit, t: SimUnit, code: string, own: SimUnit[]): boolean {
  return own.some((o) => {
    const pc = o !== u && o.order === "cast" ? o.pendingCast : null;
    return !!pc && !pc.fired && pc.code === code && pc.targetId === t.id;
  });
}

/** Is `t` swinging at one of `foes` right now? */
function attacking(t: SimUnit, foes: SimUnit[]): boolean {
  return t.targetId !== null && t.order !== "cast" && foes.some((f) => f.id === t.targetId);
}

/** A press the game takes and that does nothing: Finger of Death on a magic-immune body goes off, costs
 *  its mana and does no damage (tools/creep-level-lab). Legal for a player; a computer spares it. */
export function wastedOnImmune(code: string, t: SimUnit): boolean {
  return code === "ANfd" && t.magicImmune;
}

/** Hull-to-hull, the way every range in the sim is measured. */
export function near(a: SimUnit, b: SimUnit, range: number): boolean {
  return Math.hypot(b.x - a.x, b.y - a.y) - a.radius - b.radius <= range;
}

/**
 * A trigger for an ability the thread does not name, derived from its own row.
 *
 * The thread covers about seventy base abilities and the game has more, so the tail needs an
 * answer — and the answer has to come from the data rather than from a second hand-written
 * list, or it is just `KNOWN_ABILITIES` again with a chance to drift. The classes are the ones
 * the thread's own entries fall into:
 *
 *   `unitid1` set          → a SUMMON      → "casts when caster or nearby allies are engaging"
 *   `targs1` names `dead`  → a RAISE       → the same, with castUseError refusing empty ground
 *   friendly unit target   → a HEAL/BUFF   → a hurt ally
 *   enemy unit target      → a NUKE/CURSE  → spam
 *   an area                → an AoE        → the cluster of 2
 *   a bare self-buff       → a PANIC       → when attacked
 *
 * Anything left over — a point spell with no area, which is a Blink or a Far Sight — gets
 * nothing, which is the thread's own default: an ability the engine has no rule for is never
 * cast.
 */
function classDefault(def: AbilityDef, lvl: AbilityLevel): CastRule | null {
  const F = targetFlagSet(def.targetFlags);
  if (lvl.summon || def.levelData.some((l) => !!l.summon)) return { when: "engaged" };
  if (F.has("dead")) return { when: "engaged" };
  const friendly = friendlySpell(def);
  if (def.target === "unit") return friendly ? { when: "hurtAlly", prefer: "hurt" } : { when: "spam" };
  if (def.target === "point") return lvl.area > 0 ? { when: "cluster" } : null;
  // no target at all
  if (lvl.area > 0) return friendly ? { when: "hurtAlly", prefer: "hurt" } : { when: "cluster" };
  return { when: "attacked" };
}
