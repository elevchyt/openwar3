// Targets Allowed — WC3's `targs1`, and the one place its unit-KIND half is read.
//
// Every ability row in `Units\AbilityData.slk` carries a `targs1` list: what that ability
// may be aimed at or may strike (`ground,structure`, `air,ground,enemy,neutral,organic`,
// `_` for "anything"). It has two halves that behave very differently:
//
//   • the KIND half — air / ground / structure, organic, hero / nonhero, nonancient — which
//     is reliable data for every ability in the game, and lives here;
//   • the ALLEGIANCE half — enemy / friend / self / neutral / notself — which is reliable
//     for anything the player AIMS, but is simply absent from most hardcoded nukes (Shock
//     Wave is `ground,structure`, Carrion Swarm `ground,air`), so reading allegiance out of
//     it would invent friendly fire the real game does not have. That half stays with the
//     caller (SimWorld.targetAllowed for a cast, the handler for a nuke).
//
// Splitting the kind half out is what lets ONE implementation serve every caller that used
// to answer this question for itself: a single-target cast, an area effect and its green
// preview, a spell handler's target sweep, and an orb riding a blow. Each of those used to
// hand-write its own approximation (`if (t.flying) continue`, a `hitBuildings` argument,
// or nothing at all), and the approximations drifted from the table they were copied from.

import { targetFlagSet } from "../data/abilities";

/** The level from which a CREEP takes a spell as a hero does — patch 1.03's own note, "All creeps of
 *  level 6 or higher now have Hero magic resistance" (quoted on Wowpedia's Creep page). */
export const CREEP_HERO_RESIST_LEVEL = 6;

/** A creep strong enough to resist by LEVEL alone, nothing on its card to say so. "Creep" is the
 *  unit's RACE as much as whose it is: a figurine's Ursa Warrior and the Beastmaster's level 6 bear
 *  take 4/8/12 seconds of Sleep in a player's hands, while a level 6 Water Elemental, Spirit Hawk or
 *  Frost Wyrm sleeps the full 55 (FunnyWarcraft3, "Everything about Sleep", 0:50). */
export function strongCreep(t: { isCreep?: boolean; race?: string; level?: number }): boolean {
  return (!!t.isCreep || t.race === "creeps") && (t.level ?? 0) >= CREEP_HERO_RESIST_LEVEL;
}

/** Does this unit take the HERO column of whatever hits it — a spell's duration, and an attack
 *  effect's just the same? Bash holds a Tauren for 1 second and not 2, Envenomed Spears poison one
 *  for 1 and not 25, a Stasis Trap stuns one for 2.5 and not 6 ("Everything about Resistant Skin",
 *  0:25-3:42, and the level 6 creep column of "Resistant Skin and Spell Immunity"). */
export function resistsLikeHero(t: { isHero: boolean; resistant?: boolean; isCreep?: boolean; race?: string; level?: number }): boolean {
  return t.isHero || !!t.resistant || strongCreep(t);
}

/** The unit fields a Targets Allowed decision reads. Structural, so both the sim's SimUnit
 *  and a test's plain object satisfy it. */
export interface TargetKind {
  isHero: boolean;
  mechanical: boolean;
  building: unknown; // truthy for a structure (the sim carries the building state object)
  flying: boolean;
  ancient?: boolean;
  /** RESISTANT SKIN (`Arsk`) — Mountain Giant, Tauren, Spirit Walker, Infernal, Phoenix,
   *  Avatar of Vengeance. "Resistant units are treated as if they were heroes. They follow
   *  the same targeting behavior as heroes and effects last on resistant units as long as
   *  they would last on heroes." (Liquipedia, Resistant Skin.) So it is not a list of
   *  blocked spells: it is the `hero`/`nonhero` flags reading true for a unit that is not
   *  one — Charm and Polymorph name `nonhero` and refuse it, and anything hero-only accepts
   *  it. The DURATION half of the same rule is `dur()` in spells.ts. */
  resistant?: boolean;
  /** UnitBalance `type` "Sapper" — refused by a `nonsapper` row (issue #362). */
  sapper?: boolean;
  /** A DESTRUCTIBLE's own `targType` (`debris`, `wall`, …; SimUnit.targetKey) — "" on a unit. */
  targetKey?: string;
  /** The type's own `targType` (UnitData "Combat - Targeted As"; SimUnit.targClass) — "" or absent
   *  where no registry gave one, and then `ward` answers. */
  targClass?: string;
  /** …and what a script wrote over it (`BlzSetUnitIntegerField(u, UNIT_IF_TARGETED_AS, …)`,
   *  SimUnit.targWritten): it outranks what the body is. Absent on nearly everything. */
  targWritten?: string;
  /** UnitBalance `type` "Ward" (SimUnit.ward). */
  ward?: boolean;
}

/** Is this thing targeted as a WARD? The type's own `targType` says so — the ten planted gadgets and
 *  the Meat Wagon's Plague Ward (`uplg`), whose UnitBalance `type` is blank — and where no registry
 *  gave one, the `type` column does. */
export function isWardTarget(t: { targClass?: string; ward?: boolean }): boolean {
  return t.targClass ? t.targClass === "ward" : !!t.ward;
}

/** What an order aimed at a thing of this target KIND (`targetKeyOf`) says when no
 *  weapon or ability may strike that kind — `Units\CommandStrings.txt` [Errors], one line per kind. */
export const ATTACK_KIND_ERRORS: Readonly<Record<string, string>> = {
  air: "Noair", // "Unable to target air units."
  ground: "Noground", // "Unable to target ground units."
  structure: "Nostructure", // "Unable to target buildings."
  ward: "Noward", // "Unable to target wards."
  debris: "Nodebris", // "Unable to target debris."
  wall: "Nowall", // "Unable to target walls."
  bridge: "Nobridge", // "Unable to target bridges."
  tree: "Notree", // "Unable to target trees."
  item: "Noitem", // "Unable to target items."
};

/**
 * WHY this ability may not strike this KIND of unit — a `commandstrings.txt` [Errors] key
 * — or null when it may. Allegiance is not consulted (see the file header).
 */
export function targsKindError(target: TargetKind, flags: readonly string[] = []): string | null {
  // Normalised once per ROW and kept — see `targetFlagSet` (data/abilities.ts) for why this was
  // the hottest thing in the frame.
  const F = targetFlagSet(flags);
  // Clear-cut unit-type gates.
  //
  // A PAIR names both halves of one question, and then it restricts nothing: `hero,nonhero` is
  // "heroes and non-heroes", `ancient,nonancient` is "ancients and everything else". The stock
  // Finger of Death row is `air,ground,nonhero,structure,ancient,nonancient` for exactly that
  // reason, and Extreme Candy War's mage beams (`A00G`, built on it) are aimed at an ANCIENT
  // barrier — reading `nonancient` as a bare exclusion refused all six at the map's first second.
  const heroLike = target.isHero || !!target.resistant; // Resistant Skin — see TargetKind.resistant
  const bothHero = F.has("hero") && F.has("nonhero");
  // The line names the reason: "Unable to target Heroes.", "This unit has Resistant Skin."
  //
  // `nonhero` says nothing about a CREEP's level: Entangling Roots, Ensnare, Parasite and Finger of
  // Death go off on one of level 6, 7 and 8, on 1.30.4 and on Reforged 3.0.1 alike, from a script
  // and from a player's click (tools/creep-level-lab). What finds a creep "too powerful" is a row
  // with a "Maximum Creep Level" column of its own (`creepLevel`, sim/targetRules.ts).
  if (!bothHero && F.has("nonhero") && heroLike) return target.isHero ? "Nohero" : "Resistantskin";
  if (!bothHero && F.has("hero") && !heroLike) return "Targethero";
  // "organic" is the absence of the two inorganic kinds — WC3 has no organic flag on the
  // unit, it has `mechanical` in UnitData and buildings, and everything else is flesh.
  //
  // `organic,mechanical` is a PAIR like `hero,nonhero` — "flesh and machines" — and then it
  // restricts nothing; the structure question below still decides a building. Warcraft: the
  // Beginning's brazier puzzle aims its Freezing Bolt (`A63G`, `allies,enemy,ground,mechanical,
  // neutral,organic,structure`) at three braziers the map made BUILDINGS (`ubdg`), and read as a
  // bare `organic` every bolt was refused with "Must target organic units."
  if (F.has("organic") && !F.has("mechanical") && (target.mechanical || target.building)) return "Notmechanical"; // "Must target organic units."
  // What the target IS — the same air/structure/ground classification weaponVs() applies to
  // Targets Allowed, and for the same reason: a building is NOT "ground" (see the
  // Chimaera/Mortar Team note there). Spells read the identical flags, so the rule is
  // shared rather than re-derived.
  //
  // `ground` and `air` are the two commonest flags in the table (391 and 296 of the 799
  // rows) and they are an ALLOW-list: Entangling Roots is `ground,enemy,neutral,organic`
  // and may not root a Gryphon; the Batrider's Unstable Concoction is `air,neutral,enemy`
  // and may not be spent on a Grunt. Refusals are the game's own words — commandstrings.txt
  // [Errors] Noair/Noground/Nostructure.
  //
  // Gated only when the data names a target kind at all: plenty of rows restrict by
  // allegiance alone (Absorb Mana is `player,vuln,invu`) and stay unrestricted.
  // A structure-ONLY ability keeps the game's positive wording ("Must target a building.")
  // rather than the generic refusal — that is what Repair says when aimed at a Footman.
  if (F.has("structure") && !F.has("ground") && !F.has("air") && !target.building) return "Targetstructure";
  // `nonancient` — an EXCLUSION, not an allow-list entry, and the only one in the table
  // shaped that way. It is what keeps a Peasant from repairing a Tree of Life: Repair,
  // Restoration and the orc's Repair all list it and only the night elf's Renew does not
  // (see repairRefusal). commandstrings.txt [Errors] Notancient = "Unable to target
  // Ancients." — which exists for precisely this flag and nothing else.
  if (F.has("nonancient") && !F.has("ancient") && target.ancient) return "Notancient";
  // `nonsapper` is the table's second exclusion, the same shape: Banish (`AHbn`/`ACbn`),
  // Invisibility (`Aivs`), the Scroll of Haste (`AIsa`) and both transports' cargo holds
  // (`Sch3`/`Sch5`) name it, so a Goblin Sapper (and Gazlowe, the other `Sapper` in
  // UnitBalance) cannot be banished, hidden, hasted onto a base or flown over a wall.
  // commandstrings.txt [Errors] Notsapper = "Unable to target Sappers." (UnitEditorData
  // [targetList] 14 = nonsapper, and 18 = `sapper` its pair, which restricts nothing with it.)
  if (F.has("nonsapper") && !F.has("sapper") && target.sapper) return "Notsapper";
  if (F.has("air") || F.has("ground") || F.has("structure")) {
    // A DESTRUCTIBLE is its own class and never a "structure", though its sim body is a building
    // (rts.ts addDestructible). The rows that break crates and gates SAY so — Stampede, Flame
    // Strike, Earthquake, Bladestorm and Inferno all list `debris` beside `structure` — and
    // Starfall (`air,ground,structure,enemy,neutral`) and Death and Decay do not.
    if (target.targetKey) return F.has(target.targetKey) ? null : ATTACK_KIND_ERRORS[target.targetKey] ?? "Nostructure";
    // A WARD is a kind of its own too, and an OPT-IN one: `ward` is a word beside air/ground/structure
    // (`UI\UnitEditorData.txt` [targetList] 03=ward), and the 46 stock rows that may touch a ward all
    // SAY so — the dispels, Purge, Death and Decay, Detonate, the orb items. A row that names a kind
    // and leaves it out passes a ward by: a Staff of Preservation does not send one home (issue #208),
    // Chain Lightning, Forked Lightning and Healing Wave do not jump to one, and a Shockwave, a Thunder
    // Clap or a Frost Nova goes over it. (Blizzard and Rain of Fire name no kind and hit it.)
    if (isWardTarget(target)) return F.has("ward") ? null : "Noward";
    // …and what a SCRIPT says it is targeted as (`UNIT_IF_TARGETED_AS`) is what it is: Test of Balance
    // writes 2, ground, onto every creep it sends, its Flying Machines among them, and its Lightning
    // Javelin, a burn that says `ground`, kills those on the 1.30.4 client.
    if (target.targWritten) {
      const kinds = target.targWritten.split(",");
      return kinds.some((k) => F.has(k)) ? null : ATTACK_KIND_ERRORS[kinds[0]] ?? "Noground";
    }
    const kind = target.building ? "structure" : target.flying ? "air" : "ground";
    if (!F.has(kind)) return kind === "air" ? "Noair" : kind === "structure" ? "Nostructure" : "Noground";
  }
  return null;
}

/** Does the ability's `targs1` admit this unit as a target kind? */
export function targsAdmit(target: TargetKind, flags: readonly string[] = []): boolean {
  return targsKindError(target, flags) === null;
}

/** Is this Targets Allowed list one that can ONLY be aimed at a tree — `tree` with no unit kind
 *  beside it? Stock: War Club `[Agra]`, Eat Tree `[Aeat]`, Force of Nature `[AEfn]`, Sentinel
 *  `[Aesn]` (`tree` alone, or with `vuln,invu` / `alive,dead`). The thirteen dispels, Purge,
 *  Flame Strike, Earthquake, Volcano and Blight Dispel name it AFTER `air`/`ground`/`structure`,
 *  which says their effect reaches trees, not that they need one. */
export function aimsAtTree(flags: ReadonlyArray<string> | undefined): boolean {
  return !!flags && flags.includes("tree") && !flags.some((f) => f === "ground" || f === "air" || f === "structure" || f === "ward");
}
