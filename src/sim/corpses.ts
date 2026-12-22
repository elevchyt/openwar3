// Corpses as a RESOURCE — the one place "may this ability use that body?" is answered.
//
// WC3 has a whole family of abilities built on corpses, and they arrive in four shapes that
// share everything except what happens to the body at the end:
//
//   • SUMMON FROM A CORPSE — one body becomes N of a FIXED type. The Rai1..Rai4 field group
//     (AbilityMetaData `useSpecific=Arai,ACrd,AUcb,AIrd,Avng`) is these rows and only these:
//     Raise Dead (2 skeletons, `uske`), the Rod of Necromancy that copies it, Carrion
//     Scarabs (`ucs1`), and the Avatar of Vengeance's Spirits (`even`).
//   • RAISE AS THEMSELVES — up to N bodies get back up as what they were. The Hre1/Hre2
//     group: Resurrection, the two Runes of Resurrection, Animate Dead and its creep and
//     item copies.
//   • CONSUME FOR AN EFFECT — the body is spent on something that is not a unit at all:
//     Cannibalize eats it for hit points.
//   • CARRY — the Meat Wagon, which spends nothing: it picks bodies up (`Amel`, autocast),
//     drives them somewhere, and drops them again (`Amed`). Its cargo stays usable the whole
//     time; the corpses simply travel with it. That is the fourth shape, and the reason the
//     query above has to know about `heldBy` at all.
//
// All four ask the same two questions first — WHICH bodies are in reach, and WHICH of them
// this ability is allowed to have — and the answers had drifted into four hand-written
// filters that disagreed with each other. This module is the single answer; SimWorld.
// corpsesFor / claimCorpses are its only callers, and every ability goes through those.
//
// Structural interfaces, like targeting.ts, so a test's plain object satisfies them without
// building a world.

/** The corpse fields a "may I use this?" decision reads. */
export interface CorpseKind {
  /** SPENT: raised or eaten, and gone for good. One flag for every consumer, because from the
   *  corpse's point of view being raised and being eaten are the same fate. Loading is NOT
   *  this — see `heldBy`; a wagon borrows a body, it does not use it up. */
  raised: boolean;
  /** A HERO's corpse. Never usable by anything: a fallen hero goes to the altar, and no
   *  spell in the game may raise, eat, or load one. This is the rule the old filters
   *  disagreed about most — `corpsesNear` excluded heroes, `takeCorpse` did not, so
   *  Carrion Scarabs and the Avatar's Spirits could hatch out of a dead Archmage. */
  isHero: boolean;
  /** A machine leaves a wreck, not a body. Belt-and-braces — SimWorld.spawnCorpse already
   *  declines to record one — but a custom map can hand a corpse to anything. */
  mechanical: boolean;
  /** The unit type that died. Empty means there is nothing to rebuild, which matters to the
   *  raise family (it re-creates that type) and not at all to Cannibalize. */
  unitId: string;
  /** The player who owned the unit when it fell — what `friend`/`enemy` in the ability's own
   *  Targets Allowed is measured against. */
  owner: number;
  /** The unit CARRYING this body (0 = it is lying on the ground). A Meat Wagon's cargo.
   *
   *  Being carried is not the same as being spent: a held corpse is still perfectly good, and
   *  WC3 is explicit that it stays usable where it is — "Dropping corpses is not required for
   *  Necromancers to cast Raise Dead" (Liquipedia, Meat Wagon). What changes is only WHERE it
   *  is: it answers at the wagon's position, so a Necromancer beside the wagon can raise out
   *  of it, and the wagon can be driven to where the bodies are wanted.
   *
   *  The one thing it does forbid is being loaded a second time — see `forLoad`. */
  heldBy: number;
  /** The unit EATING this body (0 = nobody). A Cannibalize meal is not spent at the first
   *  bite: the body stays on the ground under the Ghoul for as long as it eats, and is gone
   *  when the meal ends however it ends. Warcraft Wiki (Ghoul): "Since the corpse is being
   *  devoured by the ghoul, it cannot be used for reanimation or the summoning of skeletons.
   *  If the ghoul dies or is forcibly moved while cannibalizing the corpse, then it
   *  automatically disappears." So while it is being eaten nobody else may have it. Optional
   *  so a record from before the field existed reads as uneaten. */
  eatenBy?: number;
  /** Seconds the body is still FALLING — what is left of its type's Art - Death Time
   *  (UnitData `death`, UnitDef.deathTime) since the unit died. Until it reaches 0 the unit is
   *  still playing its death and is not a corpse yet, so nothing may raise, eat or load it
   *  (the developer's word, first for the Rod of Necromancy, which could raise a Footman the
   *  instant it fell instead of after its 3.04 s). Only a taker that asks (CorpseNeed.fallen)
   *  waits for it. Optional so a record from before the field existed — and a body that never
   *  fell (Create Corpse, Exhume Corpses) — reads as down. */
  fallingLeft?: number;
}

/** What a claim intends to do with the bodies it takes. */
export interface CorpseNeed {
  /** Only bodies that can be LOADED: not already in someone's cargo. Everything else may use
   *  a held corpse exactly as it would one on the ground. */
  forLoad?: boolean;
  /** The taker rebuilds the unit that died, so it needs to know what that was. False for a
   *  consumer that spends the body on something else (Cannibalize does not care). */
  needsType?: boolean;
  /** Only a body that has finished FALLING (CorpseKind.fallingLeft). The developer's rule: the
   *  death clip holds back what EATS the body (Cannibalize) and what RAISES DEAD out of it
   *  (the Necromancer, the creep copy, the Rod of Necromancy) — and nothing else, so
   *  Resurrection, Animate Dead and the rest take a body the instant it drops. */
  fallen?: boolean;
}

/** How the caster stands toward the corpse's owner, resolved by the caller (the alliance
 *  matrix lives on the world, and this module stays pure). */
export type CorpseAllegiance = "ally" | "enemy";

/**
 * WHY this ability may not use this corpse — a short reason key — or null when it may.
 *
 * `flags` is the ability's own `targs1`, read for the same two halves targeting.ts reads for
 * the living: the KIND half (which is fixed for corpses — never a hero, never a machine) and
 * the ALLEGIANCE half, which for corpses is genuinely per-ability and was being ignored:
 *
 *     [AHre] Resurrection   targs1 = air,ground,dead,friend   ← YOUR dead, nobody else's
 *     [AUan] Animate Dead   targs1 = air,ground,dead          ← anyone's
 *     [Avng] Vengeance      targs1 = air,ground,dead          ← anyone's
 *     [AUcb] Carrion Scarabs targs1 = dead                    ← anyone's
 *
 * Without it a Paladin's Resurrection stood the ENEMY's dead up and handed them to him, which
 * is not an ultimate anyone would have to think about using.
 *
 * `need` is what the taker intends: whether it must know what died (it is rebuilding that
 * unit) and whether the body has to be free to LOAD (see CorpseNeed).
 */
export function corpseUseError(
  c: CorpseKind,
  flags: readonly string[] = [],
  allegiance: CorpseAllegiance = "ally",
  need: CorpseNeed = {},
): string | null {
  if (c.raised) return "spent";
  if (c.eatenBy) return "eaten"; // somebody's meal — see CorpseKind.eatenBy
  if (need.fallen && (c.fallingLeft ?? 0) > 0) return "falling"; // still dying — see CorpseNeed.fallen
  if (c.isHero) return "hero";
  if (c.mechanical) return "mechanical";
  if (need.forLoad && c.heldBy) return "held"; // already in a wagon — one cargo at a time
  if (need.needsType !== false && !c.unitId) return "notype";
  const F = new Set(flags.map((f) => f.toLowerCase()));
  // `player` is WC3's "own units" flag (Death Pact, Dark Ritual read it the same way) and
  // sits beside `friend` here; Ancestral Spirit is the row that carries it
  // (`ground,player,dead` — a Spirit Walker may only bring back his own kind).
  const friend = F.has("friend") || F.has("player");
  const enemy = F.has("enemy");
  if (friend && !enemy && allegiance !== "ally") return "notfriendly";
  if (enemy && !friend && allegiance !== "enemy") return "notenemy";
  return null;
}

/** Does this ability admit this corpse? */
export function corpseAdmits(
  c: CorpseKind,
  flags: readonly string[] = [],
  allegiance: CorpseAllegiance = "ally",
  need: CorpseNeed = {},
): boolean {
  return corpseUseError(c, flags, allegiance, need) === null;
}

/** How a claim picks when more bodies are in reach than it wants.
 *  `nearest` — the body you are standing on (Cannibalize, Carrion Scarabs, Raise Dead).
 *  `strongest` — the highest LEVEL, which is how a sweep that takes SEVERAL chooses
 *  (Resurrection, Animate Dead): "Resurrection, like Reanimate Dead, prioritizes high-level units
 *  over lower ones; Knights would take higher priority over something like a Peasant or Footmen"
 *  (Warcraft Wiki, Resurrection). Between equals, the one with most decay left (ours). */
export type CorpseOrder = "nearest" | "strongest";

/**
 * The corpse abilities that BUILD SOMETHING OUT OF A BODY — shapes A and B above — and
 * therefore the ones that must REFUSE when there is no body to build from (issue #116
 * follow-up).
 *
 * They are the ones the game itself groups: AbilityMetaData declares `Rai1..Rai4` as
 * `useSpecific=Arai,ACrd,AUcb,AIrd,Avng` (shape A) and `Hre1`/`Hre2` as
 * `useSpecific=AHre,AIrs` / `AUan,AHre,ACad,AIan,AIrs,APrl,APrr` (shape B), plus the Spirit
 * Walker's Ancestral Spirit, which is its own row.
 *
 * Keyed by the BASE CODE (AbilityData's `code` column), which is not the rawcode and is the
 * whole trap: several rows collapse onto one code and several deliberately do not. `ACrd`
 * (the creep Raise Dead) answers to `Arai`, and `AIrx`/`APrl`/`APrr` (the Scroll and the two
 * Runes of Resurrection) answer to `AHre` — so those need no entry. But `AIrd`, the ROD OF
 * NECROMANCY, keeps its own code even though it is Raise Dead in every other respect, and
 * leaving it out is exactly how it went on animating nothing out of bare ground while
 * spending a charge and starting its cooldown. `ACad`/`AIan`/`AIrs` keep their own codes the
 * same way. List the code, not the family, and check the column rather than assuming.
 *
 * CANNIBALIZE is here although it spawns nothing, because it is a CHANNEL: a Ghoul pressed
 * with no body in reach would otherwise stand in its "Stand Channel" pose for the whole
 * `Dur1` eating air. It is the one member that does not care what died (see corpseNeed).
 * The Meat Wagon is still deliberately NOT here: it borrows the body, so "there is nothing to
 * raise" is not what a failed press means for it.
 *
 * The number is the radius the ability's own handler sweeps, so the gate and the effect cannot
 * disagree about what "nearby" means. The sweep is centred where the cast is AIMED, which for
 * the five no-target members (`target: "none"` — the button IS the cast) is the caster itself.
 */
const CORPSE_SPAWNERS: ReadonlyMap<string, (lvl: CorpseSpellRow) => number> = new Map([
  // Shape A — one body becomes N of a fixed type. `Rng1` is the reach (600 for Raise Dead,
  // 900 for Carrion Beetles); `Area1` and the literal are the fallbacks a stripped custom row
  // falls back through, exactly as summonFromCorpse reads them.
  ["Arai", (l: CorpseSpellRow) => l.castRange || l.area || 600],
  ["AUcb", (l: CorpseSpellRow) => l.castRange || l.area || 600],
  ["Avng", (l: CorpseSpellRow) => l.castRange || l.area || 600],
  ["AIrd", (l: CorpseSpellRow) => l.castRange || l.area || 600], // the Rod of Necromancy's own code
  // Shape B — up to N bodies get back up as themselves. This one SWEEPS, so it is `Area1`
  // (900) that says how far, not the cast range.
  ["AHre", (l: CorpseSpellRow) => l.area || 900],
  ["AUan", (l: CorpseSpellRow) => l.area || 900],
  ["ACad", (l: CorpseSpellRow) => l.area || 900], // Animate Dead (creep), and the `stre` scroll's `AInd`
  ["AIan", (l: CorpseSpellRow) => l.area || 900], // Scroll of Animate Dead
  ["AIrs", (l: CorpseSpellRow) => l.area || 900], // Scroll of Resurrection
  // …and Ancestral Spirit, the one member the player actually aims: a point-target raise of a
  // single body, at the 250 its handler takes.
  ["Aast", () => 250],
  // …and Cannibalize (`Acan`, also `Acn2` the Abomination's and `ACcn` the creep's), which
  // eats the body it is standing on: `Rng1` = 50.
  ["Acan", (l: CorpseSpellRow) => l.castRange || 50],
]);

/** The two columns a sweep's reach is read out of (`Rng1` / `Area1`). Structural, like the
 *  rest of this module — a test's plain object satisfies it. */
export interface CorpseSpellRow {
  castRange: number;
  area: number;
}

/**
 * WHICH refusal the game prints when one of them finds nothing — and it ships both lines,
 * `Units\CommandStrings.txt` [Errors]:
 *
 *     Cantfindcorpse          = There are no usable corpses nearby.
 *     Cantfindfriendlycorpse  = There are no corpses of friendly units nearby.
 *
 * Two lines because the family splits on WHOSE dead it may have, and the split is already in
 * the row: `[AHre] targs1 = air,ground,dead,friend` and `[Aast] ground,player,dead` may only
 * have your own, so those get the second line; `[AUan] air,ground,dead` and `[Arai] dead` may
 * have anybody's and get the first. Read off the same two flags `corpseUseError` measures
 * allegiance with, so a row that changes its mind changes both together.
 */
export function corpseMissingError(flags: readonly string[] = []): string {
  const F = new Set(flags.map((f) => f.toLowerCase()));
  const friendOnly = (F.has("friend") || F.has("player")) && !F.has("enemy");
  return friendOnly ? "Cantfindfriendlycorpse" : "Cantfindcorpse";
}

/** How far one of them sweeps for bodies — the ONE answer both its handler and the
 *  can-this-be-cast gate read, so the button and the effect cannot disagree about "nearby".
 *  0 for any ability that does not build out of corpses. */
export function corpseReach(code: string, lvl: CorpseSpellRow): number {
  return CORPSE_SPAWNERS.get(code)?.(lvl) ?? 0;
}

/** What a member of the family needs of the body. Only Cannibalize eats it rather than
 *  rebuilding the unit that died, so only it takes a body whose type is unknown — and the
 *  refusal has to look with the same eyes the handler takes with, or they disagree. Eating
 *  and Raise Dead wait for the body to finish falling (CorpseNeed.fallen): `Acan` is also the
 *  Abomination's `Acn2` and the creep's `ACcn`, `Arai` the creep's `ACrd`, and `AIrd` the Rod
 *  of Necromancy's own code (AbilityData.slk `code`). SimWorld.corpsesFor lays this under
 *  every claim, so the cast, the refusal, the autocast and Computer+ all ask the same thing. */
export function corpseNeed(code: string): CorpseNeed {
  if (code === "Acan") return { needsType: false, fallen: true };
  if (code === "Arai" || code === "AIrd") return { fallen: true };
  return {};
}

/** Does this ability need a body, and therefore refuse without one? */
export function spawnsFromCorpse(code: string): boolean {
  return CORPSE_SPAWNERS.has(code);
}
