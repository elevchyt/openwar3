// Target RULES — the half of "may this ability be aimed at that unit?" that no Targets Allowed
// list can state, gathered into ONE registry that every door asks through the same function
// (`SimWorld.targetError`): a spell clicked off the command card, an item pressed out of the
// inventory, an autocast, a computer's choice, a JASS order and a command off the wire.
//
// `targs1` (src/sim/targeting.ts) answers what KIND of unit and what ALLEGIANCE. Some abilities
// want something the vocabulary has no word for — "a unit with a mana bar", "an Undead", "not a
// summon" — and the engine keeps those rules itself. The data gives that away in the same way
// every time: `Units\CommandStrings.txt` [Errors] ships a line for a refusal that no row could
// ever earn through its flags (`Targetmanauser`, `Targetundead`, `Notsummoned`, `Needsummoned`,
// `Creeptoopowerful`), and the ability's Ubertip states the rule in words.
//
// These rules used to live in five places: three tables in spells.ts, a code→column map in
// world.ts, and two `if (ad.code === …)` lines inside `itemUseError` that only the ITEM button
// ever asked — so Control Magic's "summoned units only" held for the Gloves of Spell Mastery and
// not for the Spell Breaker's own button, and a Wand of Mana Stealing could be aimed at an Arcane
// Vault because nobody had written its line at all. A rule belongs to the ABILITY, keyed on its
// base `code` (so an item's row, a creep's twin and a map's own ability built on the same base
// all inherit it), and is answered once, for every door.
//
// What is NOT here: a rule that is the caster's side and nothing else (the polarity spells —
// POLARITY_SPELLS in spells.ts, which the AI also reads to decide heal-or-harm; the drain's
// mana rule below asks the side too, but only to know whether a pool is being ROBBED), and
// the "would this achieve anything" refusals (a heal at full health, a replenish with nobody to
// restore), which are about the cast's effect rather than about who may be picked.

export type TargetRule =
  /** The target must HAVE a mana pool. A pool of zero is the test, not an empty one: a drained
   *  Sorceress is still a caster and burning her nothing is a legal, useless cast — a Footman
   *  or an Arcane Vault has no mana bar at all and may not be picked. A BUILDING with a pool is
   *  a legal target: a Moon Well (`emow` mana0 100 / manaN 300) may be robbed by the wand. */
  | { kind: "manaPool"; error: string }
  /** The target must be UNDEAD by CLASSIFICATION (UnitBalance.slk `type`, common.j's
   *  UNIT_TYPE_UNDEAD), not by race: a Meat Wagon is race `undead` but `type` = `Mechanical`. */
  | { kind: "undeadClass"; error: string }
  /** …and the other way round: the target may NOT be Undead by classification. */
  | { kind: "notUndeadClass"; error: string }
  /** The target must CARRY an ability of this base code, finished (a building still rising
   *  carries nothing yet) — what a row's flags cannot say is WHICH building it names. */
  | { kind: "carries"; code: string; error: string }
  /** …and must not be in the middle of casting it already: one at a time. */
  | { kind: "notCasting"; code: string; error: string }
  /** The target may not be a summoned unit — an illusion counts, being a summon in every reading
   *  the sim makes of one. */
  | { kind: "notSummon"; error: string; copies?: boolean; illusion?: string } // `copies`: an illusion is let through; `illusion`: its own line
  /** The target MUST be a summoned unit (on a summon clock) — and an ILLUSION is not one: Control
   *  Magic answers it "Must target summoned units." ("Everything about Wand of Illusion", 18:15). */
  | { kind: "summonOnly"; error: string }
  /** Something that can walk or fly at all: not a burrowed Fiend, not a Gargoyle in Stone Form. */
  | { kind: "moveable"; error: string }
  /** The target is IMMUNE TO MORPH EFFECTS — it carries a Ghost (`Agho`, or `Aeth` Ghost
   *  (Visible)) whose DataA "Immune to Morph Effects" is set (world.ts GHOST_BODY). */
  | { kind: "notMorphImmune"; error: string }
  /** A CREEP (anything Neutral Hostile owns) above the level in this Data column of the
   *  ability's own row is "too powerful" — read off the row rather than a constant, so a map
   *  that retunes the column retunes the cap. 0 in the column means no cap. */
  | { kind: "creepLevel"; column: number; error: string }
  /** A DRAIN that takes MANA from an ENEMY — its row's own Data `column` ("Mana Points
   *  Drained") above 0 — needs a pool on that enemy. Asked of the CASTER's row and side, because
   *  the Blood Mage's Siphon Mana and the Dark Ranger's Drain are one base code (`AHdr`): her
   *  life drain (DataB 0) may take a Footman, his mana drain may not. An ALLY is fed by what the row
   *  TRANSFERS (DataD life, DataE mana): Siphon Mana takes one with a mana bar, Life Drain none
   *  (tools/abilities-lab B 351, B 475, B 561). */
  | { kind: "manaDrainPool"; column: number; error: string }
  /** The target must be of the RACE named in the Data `column` of the caster's own row
   *  (UnitBalance.slk `race`) — read off the row, so a map that retunes the column retunes the
   *  rule. A blank column (`_`, `-`, empty) admits every race. */
  | { kind: "race"; column: number; error: string }
  /** Not a unit under Doom (`SimUnit.doomed`). */
  | { kind: "notDoomed"; error: string }
  /** Not a SHIP (`SimUnit.waterborne`). */
  | { kind: "notNaval"; error: string }
  /** It must WEAR something this caster's dispel would take: a spell an enemy put on a friend, or one
   *  his own side put on an enemy (spells.ts `wearsDispellable`). */
  | { kind: "dispellable"; error: string }
  /** The CASTER's own bar has room for what this takes: Death Pact at full life, Dark Ritual at full
   *  mana. */
  | { kind: "barNotFull"; bar: "life" | "mana"; error: string }
  /** Not an ETHEREAL one: the ability deals physical damage, and none of it would land. */
  | { kind: "notEthereal"; error: string };

const manaPool = (error: string): TargetRule => ({ kind: "manaPool", error });
const undeadClass = (error: string): TargetRule => ({ kind: "undeadClass", error });
const notUndeadClass = (error: string): TargetRule => ({ kind: "notUndeadClass", error });
const carries = (code: string, error: string): TargetRule => ({ kind: "carries", code, error });
const notCasting = (code: string, error: string): TargetRule => ({ kind: "notCasting", code, error });
const summonOnly = (error: string): TargetRule => ({ kind: "summonOnly", error });
const notMorphImmune = (error: string): TargetRule => ({ kind: "notMorphImmune", error });
const creepLevel = (column: number): TargetRule => ({ kind: "creepLevel", column, error: "Creeptoopowerful" });

/**
 * Every ability's target rules, by base `code`, in the order they are asked (the first refusal
 * is the line the player reads).
 */
export const TARGET_RULES: Readonly<Record<string, readonly TargetRule[]>> = {
  // ── needs a mana pool ─────────────────────────────────────────────────────────────────────
  // Mana Burn's `targs1` is `air,ground,enemy,organic,nonancient,vuln,invu`, which a Footman
  // satisfies in full, and commandstrings.txt ships a line written for exactly this one ability:
  // `Cantmanaburn` = "Unable to cast Mana Burn on this target."
  AEmb: [manaPool("Cantmanaburn")], // Demon Hunter — Mana Burn (and every row built on it)
  // Wand of Mana Stealing — "Steals mana from a target unit and gives it to the Hero" (ItemStrings
  // [woms] Ubertip). Its `targs1` is `notself` and NOTHING else: no kind word at all, so the flags
  // admit a building, and what refuses the Arcane Vault is that it has no mana to steal. The line
  // is the general-purpose one beside Cantmanaburn: `Targetmanauser` = "Must target a unit with
  // mana." The Moon Well, which has a pool, stays a legal target (the developer's observation of
  // the real client: the wand drains a Moon Well and hands the mana to the hero).
  Aste: [manaPool("Targetmanauser")],
  // SIPHON MANA — "Drains <AHdr,DataB1> mana per second from an enemy" (HumanAbilityStrings
  // [AHdr] Ubertip): an enemy with no mana bar has nothing to drain, and the Blood Mage siphoned
  // a Footman for the full rate (issue #357). `targs1` is `air,ground,organic,notself`, so it is
  // this rule that refuses him — with the same `Targetmanauser` line the wand uses.
  AHdr: [{ kind: "manaDrainPool", column: 1, error: "Targetmanauser" }],

  // The Staff of Teleportation, at a ship: "Unable to target naval units." ("Everything about Staff
  // of Teleportation", 5:58).
  AHmt: [{ kind: "notNaval", error: "Nonaval" }],

  // The Wand of Neutralization (and the creeps' Ray of Disruption, the same code) is refused on a
  // body with nothing on it to take off, and on a friend wearing only a friend's Inner Fire or an enemy
  // wearing only our Slow (the 1.30.4 client, tools/items-lab M). No [Errors] line was written for
  // it, so the refusal is the generic one.
  AIdc: [{ kind: "dispellable", error: "Notthisunit" }],

  // UNSTABLE CONCOCTION is physical damage (Liquipedia, Troll Batrider: "dealt as physical damage"), which a
  // banished body lets through. Asked of the dive every step, so a target banished on the way sends the
  // Batrider home instead of blowing him up on nothing. `Notethereal` = "Ethereal units can only be hit by
  // spells and Magic damage."
  Auco: [{ kind: "notEthereal", error: "Notethereal" }],

  // ── needs an Undead ───────────────────────────────────────────────────────────────────────
  // The sacrifices take a "friendly Undead unit" (both Ubertips, word for word), and both rows
  // read `air,ground,player,nonhero,invu,vuln`, which a Meat Wagon satisfies in full. The line is
  // the game's own: `Targetundead` = "Must target an Undead unit."
  // Neither is spent on a bar that is full (tools/abilities-lab B 376, B 386).
  AUdp: [undeadClass("Targetundead"), { kind: "barNotFull", bar: "life", error: "HPmaxed" }], // Death Knight — Death Pact
  AUdr: [undeadClass("Targetundead"), { kind: "barNotFull", bar: "mana", error: "Manamaxed" }], // Lich — Dark Ritual

  // ── may not take an Undead ────────────────────────────────────────────────────────────────
  // DISEASE CLOUD — "Undead are immune to Disease Cloud" (classic.battle.net, the Abomination's
  // and the Meat Wagon's pages, in so many words). Its rows read `ground,enemy,organic,neutral`,
  // which an enemy Ghoul satisfies in full, so the immunity is a rule the engine keeps and no flag
  // states. By CLASSIFICATION, as the sacrifices are: what is immune is the Ghoul, the Fiend, the
  // Banshee — the Meat Wagon is race undead but `Mechanical`, and `organic` already keeps it out.
  // A hostile aura asks `targetError`, so this reaches both the Abomination's and the cloud's.
  // The line is the game's own `Notundead` = "Unable to target an Undead unit."
  Aapl: [notUndeadClass("Notundead")],

  // ── names one building ────────────────────────────────────────────────────────────────────
  // The Acolyte's own Sacrifice (`[Alam]`): "Target a Sacrificial Pit to sacrifice the Acolyte
  // and turn it into a Shade" (UndeadAbilityStrings). Its `targs1` is `structure,player`, which
  // a Ziggurat satisfies in full; what names the PIT is that the pit is the building that does
  // the sacrificing — it carries `Asac`, the other half of the same rite — so a map's own pit
  // is a pit too. Both lines are the game's, written for exactly this button:
  // `Targetpit` = "Must target a Sacrificial Pit." and `Pitalreadysacrificing` = "Sacrificial
  // Pit is already sacrificing an Acolyte."
  Alam: [carries("Asac", "Targetpit"), notCasting("Asac", "Pitalreadysacrificing")],

  // ── may not take a summon ─────────────────────────────────────────────────────────────────
  // THE TRANSFORMS — "Casting Hex on a summoned unit does nothing… summoned units are immune to
  // being hexed by design" (classic.battle.net, Shadow Hunter); Polymorph carries the same
  // clause. `UI\UnitEditorData.txt` [targetList] has no "summoned" entry in 1.30.4, and yet
  // [Errors] ships `Notsummoned` = "Unable to target summoned units." — a line written for a rule
  // no row can state is the engine telling us it keeps that rule itself. A summon is on a clock
  // already, and a critter takes no damage it cannot dodge and gives none, so Hex would otherwise
  // be the cheapest possible ANSWER to every summon in the game.
  // The creep rows are aliases of these two (`AChx` and Rokhan's `ANhx` are code `AOhx`, `ACpy`
  // is code `Aply`), so they arrive here under the base code with nothing listed for them.
  // …and neither takes a body whose Ghost says it is "Immune to Morph Effects" (`Eth1`/`Gho2`,
  // DataA — the Shade's and the wards'). The line is the game's [Errors] `Cantpolymorphunit` =
  // "This unit is immune to Polymorph." Asked after the summon rule, so a summoned ghost reads
  // the summon line, which is the more general "no".
  // An ILLUSION is let through and destroyed by it, the mana spent (SpellApi.popIllusion).
  AOhx: [{ kind: "notSummon", error: "Notsummoned", copies: true }, notMorphImmune("Cantpolymorphunit")], // Shadow Hunter — Hex
  // …and Polymorph's own cap, `Ply1` "Maximum Creep Level" (DataA = 5): its row lost `nonhero` in
  // 1.36.2, and a level 6 creep still refuses it ("Resistant Skin and Spell Immunity", the board).
  Aply: [{ kind: "notSummon", error: "Notsummoned", copies: true }, notMorphImmune("Cantpolymorphunit"), creepLevel(0)], // Sorceress — Polymorph
  // Transmute (issue #204) — the same refusal for a different reason: a summon has no `goldcost`
  // to be melted down into (UnitBalance prices a Water Elemental at 0), so the ultimate would be
  // a kill that pays nothing. Liquipedia (Alchemist): "Can not target summoned units." Its other
  // rule is the creep cap: "Transmute cannot be used on Heroes, or creeps above level
  // <ANtm,DataC1>" — the hero half is the row's own `nonhero`, the level half is DataC (= 5).
  ANtm: [{ kind: "notSummon", error: "Notsummoned", copies: true }, creepLevel(2)],
  // The staves — Staff of Preservation (`ANpr`) and Staff of Sanctuary (`ANsa`): "Cannot target
  // summoned units." (Liquipedia, both pages). A Water Elemental has no home to be sent to.
  // A copy hears a line of its own: "Unable to target illusions." ("Everything about Wand of Illusion", 12:44).
  ANpr: [{ kind: "notSummon", error: "Notsummoned", illusion: "Notillusion" }],
  ANsa: [{ kind: "notSummon", error: "Notsummoned", illusion: "Notillusion" }],

  // ── must take a summon ────────────────────────────────────────────────────────────────────
  // Control Magic — "Takes control of an enemy summoned unit" (HumanAbilityStrings [Acmg]), on
  // the Spell Breaker's own card and on the Gloves of Spell Mastery (`AIcm`, code `Acmg`) alike.
  // `Needsummoned` = "Must target summoned units." — the positive line, not `Notsummoned`.
  // `Nch1` "Maximum Creep Level" (DataA) is declared for `ANch,ACch,Acmg` in AbilityMetaData.
  // A net, and a Kodo's mouth, close on nothing in an ethereal body (tools/abilities-lab B 390, B 392).
  Aens: [{ kind: "moveable", error: "Targetmoveable" }, { kind: "notEthereal", error: "Notethereal" }], // "Must target moveable units." ("Everything about Ensnare", 2:29)
  Acmg: [summonOnly("Needsummoned"), creepLevel(0)],

  // ── creep level caps ──────────────────────────────────────────────────────────────────────
  // Charm — "Charm cannot be used on Heroes, or creeps above level <ANch,DataA1>." (the hero half
  // is the row's `nonhero`). `Nch1` is DataA, as above.
  ANch: [creepLevel(0)],
  // ── a race of its own ──────────────────────────────────────────────────────────────────────
  // Dark Conversion (Mal'Ganis): "Puts a target villager to sleep and converts it into a
  // zombie." (`[ANdc]` Ubertip). `targs1` = air,ground,organic,nonhero — a Footman satisfies
  // all of it — and the rule is DataA "Race to Convert" = commoner. No [Errors] line was written
  // for it, so the refusal is the generic `Notthisunit` ("Unable to target this unit.").
  ANdc: [{ kind: "race", column: 0, error: "Notthisunit" }],
  // Scepter of Mastery — Charm with an item's numbers: `Icre` "Maximum Creep Level" is DataA on
  // `AIco` (AbilityMetaData), "Cannot be used on Heroes or on creeps higher than level <AIco,DataA1>."
  AIco: [creepLevel(0)],
  // DEVOUR — `Dev1` **"Max Creep Level"** for `useSpecific = "Adev,ACdv"`, i.e. DataA on both the
  // Kodo's row and the creeps'. Without it a Kodo Beast swallowed a level 10 Dragon whole.
  // …and a DOOMED unit is not to be swallowed: "Unable to devour target." ("Everything about Doom", 9:47).
  Adev: [creepLevel(0), { kind: "notDoomed", error: "Cantdevour" }, { kind: "notEthereal", error: "Notethereal" }],
  ACdv: [creepLevel(0), { kind: "notDoomed", error: "Cantdevour" }, { kind: "notEthereal", error: "Notethereal" }],
  // Spell Steal: `Needstealbuff` "Target has no stealable buffs." (tools/abilities-lab B 416).
  Asps: [{ kind: "dispellable", error: "Needstealbuff" }],
  // DOOM — DataD "Maximum Creep Level" (5), the Beastmaster's level 6 bear and the figurines' level 6+
  // summons refused in a player's hands, a level 6 Water Elemental or Frost Wyrm taken (0:20, 1:16).
  ANdo: [creepLevel(3)],
  // POSSESSION — `Pos1`, DataA 5, on both editions' rows.
  Apos: [creepLevel(0)],
  Aps2: [creepLevel(0)],
};

/** The rules an ability with this base code carries — empty for most of them. */
export function targetRulesOf(code: string): readonly TargetRule[] {
  return TARGET_RULES[code] ?? NO_RULES;
}
const NO_RULES: readonly TargetRule[] = [];
