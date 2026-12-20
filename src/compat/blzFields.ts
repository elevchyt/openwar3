// The 1.31 object-FIELD constants, and what each one reads (docs/map-compatibility.md).
//
// `BlzGetUnitIntegerField(u, UNIT_IF_PRIMARY_ATTRIBUTE)` is how a map saved after 2019 asks the
// engine for a column of its own object data at run time. None of it exists in a 1.30.4
// `common.j`, so our compat prelude declares it — and this file is the ONE place the list
// lives, because the prelude's constants and the native's switch have to agree exactly and
// nothing would catch them drifting apart.
//
// **The numbers are ours.** A `ConvertUnitIntegerField(n)` index never appears in a map FILE:
// the map writes the constant's NAME, the compiler resolves it through our declaration, and our
// own native compares the same index back. So the index is simply this array's position, and
// adding a field means adding a row.
//
// **What a field READS is the unit's TYPE row**, out of the same registry the rest of the engine
// reads (`UnitDef`). That is what the getter half of the family means, and it is right for every
// field a map asks about here: a Blademaster's `UNIT_RF_STRENGTH_PER_LEVEL` is a property of
// Blademasters — unless THIS unit has a value of its own, which the per-unit field layer answers
// first (SimWorld.unitField). The SETTER half writes that layer (SimWorld.setUnitField): each
// write lands where the engine already reads that value per unit, so nothing here is a second
// copy of the unit.
//
// A row with a null `reads` is DECLARED and not answered: the map compiles and runs, the read
// logs once and returns the typed default. That is deliberate — a constant a map mentions is
// better declared than missing, because an undefined global in Lua is a hard error and in JASS
// is a silent null.
//
// EVERY field constant of Reforged 3.0.1's `common.j` is declared (issue #443): the unit and
// weapon rows below the "later" marks, the item table, and the ability rows of
// src/compat/blzFieldTable.ts. A few unit rows above those marks are names no shipped
// `common.j` has; they are kept, since a map already written against them must keep compiling.

import { LATER_ABILITY_FIELD_TABLE } from "./blzFieldTable";

/** What the engine side is asked for. Each is a field of `UnitDef` unless the comment says
 *  otherwise; `null` means we have nothing to answer with yet. */
export type UnitFieldKey =
  | "primaryAttribute" | "level" | "defenseType" | "armorType" | "targetedAs"
  | "goldBountyBase" | "goldBountyDice" | "goldBountySides"
  | "lumberBountyBase" | "lumberBountyDice" | "lumberBountySides"
  | "foodUsed" | "foodProduced" | "goldCost" | "lumberCost" | "buildTime"
  | "strengthPerLevel" | "agilityPerLevel" | "intelligencePerLevel"
  | "startingStrength" | "startingAgility" | "startingIntelligence"
  | "scalingValue" | "selectionScale" | "animationRunSpeed" | "animationWalkSpeed"
  | "acquisitionRange" | "turnRate" | "deathTime" | "castPoint" | "castBackswing"
  | "attackRange" | "attackCooldown" | "attackDamageBase" | "attackDice" | "attackSides"
  | "collisionSize" | "speed" | "sightRadiusDay" | "sightRadiusNight"
  | "hitPointsMaximum" | "manaMaximum" | "manaInitial" | "manaRegeneration"
  | "hitPointsRegeneration" | "defense" | "isBuilding" | "canSleep" | "isHero"
  | "raisable" | "decayable" | "hideOnMinimap" | "minimumAttackRange" | "pointValue"
  // THIS unit's CURRENT values, with no type row behind them (SimWorld.unitField answers them
  // for a live unit): its life, its mana, its altitude and the sight it sees with right now.
  | "life" | "mana" | "flyHeight" | "sightRadius"
  // …and a HERO's three attributes, each three ways (SimWorld.unitField says which is which).
  | "strength" | "agility" | "intelligence"
  | "strengthPermanent" | "agilityPermanent" | "intelligencePermanent"
  | "strengthWithBonus" | "agilityWithBonus" | "intelligenceWithBonus"
  // The WEAPON fields, read and written per weapon SLOT (the native translates the map's index).
  | "weaponAttackRange" | "weaponAttacksEnabled" | "weaponAttackType";

export interface BlzFieldDef {
  /** The constant a map writes. */
  name: string;
  /** The `UnitDef` property this answers with, or null for "declared, not answered". */
  reads: UnitFieldKey | null;
}

/**
 * The INTEGER unit fields (`unitintegerfield`, `BlzGetUnitIntegerField`).
 *
 * `UNIT_IF_PRIMARY_ATTRIBUTE` is the one whose VALUES are not ours, because a map compares
 * against them as literals. Balanced Hero Survival v0.70 settles it in its own trait trigger,
 * where each branch modifies the attribute it has just tested for:
 *
 *     if (BlzGetUnitIntegerField(u, UNIT_IF_PRIMARY_ATTRIBUTE) == 1) → bj_HEROSTAT_STR
 *     if (… == 2) → bj_HEROSTAT_INT
 *     if (… == 3) → bj_HEROSTAT_AGI
 *
 * so **1 = strength, 2 = intelligence, 3 = agility**, and 0 for a unit with no primary
 * attribute at all. Note that this is NOT the order the World Editor lists them in —
 * `UI\UnitEditorData.txt` `[attributeType]` is `00=AGI, 01=INT, 02=STR`, which is the
 * DROPDOWN's order and a different thing from the value the native answers with. Test of
 * Balance v1.24 uses the same three values on the same field, which corroborates the set
 * without disambiguating it.
 */
export const UNIT_INTEGER_FIELDS: ReadonlyArray<BlzFieldDef> = [
  { name: "UNIT_IF_PRIMARY_ATTRIBUTE", reads: "primaryAttribute" },
  { name: "UNIT_IF_LEVEL", reads: "level" },
  { name: "UNIT_IF_DEFENSE_TYPE", reads: "defenseType" },
  { name: "UNIT_IF_ARMOR_TYPE", reads: "armorType" },
  { name: "UNIT_IF_TARGETED_AS", reads: "targetedAs" },
  { name: "UNIT_IF_GOLD_BOUNTY_AWARDED_BASE", reads: "goldBountyBase" },
  { name: "UNIT_IF_GOLD_BOUNTY_AWARDED_NUMBER_OF_DICE", reads: "goldBountyDice" },
  { name: "UNIT_IF_GOLD_BOUNTY_AWARDED_SIDES_PER_DIE", reads: "goldBountySides" },
  { name: "UNIT_IF_LUMBER_BOUNTY_AWARDED_BASE", reads: "lumberBountyBase" },
  { name: "UNIT_IF_LUMBER_BOUNTY_AWARDED_NUMBER_OF_DICE", reads: "lumberBountyDice" },
  { name: "UNIT_IF_LUMBER_BOUNTY_AWARDED_SIDES_PER_DIE", reads: "lumberBountySides" },
  { name: "UNIT_IF_FOOD_USED", reads: "foodUsed" },
  { name: "UNIT_IF_FOOD_PRODUCED", reads: "foodProduced" },
  { name: "UNIT_IF_GOLD_COST", reads: "goldCost" },
  { name: "UNIT_IF_LUMBER_COST", reads: "lumberCost" },
  { name: "UNIT_IF_HIT_POINTS_MAXIMUM", reads: "hitPointsMaximum" },
  { name: "UNIT_IF_MANA_MAXIMUM", reads: "manaMaximum" },
  { name: "UNIT_IF_MANA_INITIAL_AMOUNT", reads: "manaInitial" },
  { name: "UNIT_IF_DEFENSE", reads: "defense" },
  { name: "UNIT_IF_SIGHT_RADIUS_DAY", reads: "sightRadiusDay" },
  { name: "UNIT_IF_SIGHT_RADIUS_NIGHT", reads: "sightRadiusNight" },
  { name: "UNIT_IF_STRENGTH_PER_LEVEL", reads: null }, // a real on our side; see the real list
  { name: "UNIT_IF_AGILITY_PER_LEVEL", reads: null },
  { name: "UNIT_IF_INTELLIGENCE_PER_LEVEL", reads: null },
  // UnitBalance `points`, the TYPE's — what `GetUnitPointValue` reads. No shipped `common.j`
  // has this name; it is one of the rows kept for maps already written against it.
  { name: "UNIT_IF_POINT_VALUE", reads: "pointValue" },
  { name: "UNIT_IF_FORMATION_RANK", reads: null },
  { name: "UNIT_IF_ORIENTATION_INTERPOLATION", reads: null },
  { name: "UNIT_IF_ELEVATION_SAMPLE_POINTS", reads: null },
  { name: "UNIT_IF_TINTING_COLOR_RED", reads: null },
  { name: "UNIT_IF_TINTING_COLOR_GREEN", reads: null },
  { name: "UNIT_IF_TINTING_COLOR_BLUE", reads: null },
  { name: "UNIT_IF_TINTING_COLOR_ALPHA", reads: null },
  { name: "UNIT_IF_MOVE_TYPE", reads: null },
  { name: "UNIT_IF_TARGETED_AS_2", reads: null },
  { name: "UNIT_IF_UPGRADES_USED", reads: null },
  // --- later: the rest of Reforged's list.
  { name: "UNIT_IF_LOOPING_FADE_IN_RATE", reads: null },
  { name: "UNIT_IF_LOOPING_FADE_OUT_RATE", reads: null },
  // A hero's CURRENT attributes (`uagc`/`uinc`/`ustc`, `…m` PERMANENT, `…b` WITH_BONUS in
  // Reforged 3.0.1's `common.j`) have no editor column behind them and no row in its
  // UnitMetaData.slk, so what each one MEANS is read off recorded Reforged runs: MirrorImaged's
  // `probes/expected/units.reforged.txt` (each field read, then written with 7, on a fresh
  // Paladin), `heroes.txt` (a write of 7 and of 0 to a PERMANENT field) and
  // `items-carried.txt` (a tome and a +3 item) — MIT, read for its numbers only:
  //   plain      reads GetHeroStr(h, false) — the white number, a tome's points included —
  //              and a write is SetHeroStr's: "set Hpal true 7", life and mana following;
  //   PERMANENT  reads the same white number, and ANY write leaves the attribute at 1
  //              ("set Hpal true 1", agility 0 → 1 too) — a Reforged bug (hiveworkshop 317769
  //              lists it), matched because a map that falls into it sees a 1;
  //   WITH_BONUS reads GetHeroStr(h, true), items and buffs included, and refuses a write
  //              ("set Hpal false 22").
  // On a unit that is not a hero the game CLOSES (the probe's "units-attribute"); we answer 0.
  { name: "UNIT_IF_AGILITY", reads: "agility" },
  { name: "UNIT_IF_INTELLIGENCE", reads: "intelligence" },
  { name: "UNIT_IF_STRENGTH", reads: "strength" },
  { name: "UNIT_IF_AGILITY_PERMANENT", reads: "agilityPermanent" },
  { name: "UNIT_IF_INTELLIGENCE_PERMANENT", reads: "intelligencePermanent" },
  { name: "UNIT_IF_STRENGTH_PERMANENT", reads: "strengthPermanent" },
  { name: "UNIT_IF_AGILITY_WITH_BONUS", reads: "agilityWithBonus" },
  { name: "UNIT_IF_INTELLIGENCE_WITH_BONUS", reads: "intelligenceWithBonus" },
  { name: "UNIT_IF_STRENGTH_WITH_BONUS", reads: "strengthWithBonus" },
  { name: "UNIT_IF_UNIT_CLASSIFICATION", reads: null },
  { name: "UNIT_IF_HIT_POINTS_REGENERATION_TYPE", reads: null },
  { name: "UNIT_IF_PLACEMENT_PREVENTED_BY", reads: null },
];

/** The REAL unit fields (`unitrealfield`, `BlzGetUnitRealField`). */
export const UNIT_REAL_FIELDS: ReadonlyArray<BlzFieldDef> = [
  { name: "UNIT_RF_STRENGTH_PER_LEVEL", reads: "strengthPerLevel" },
  { name: "UNIT_RF_AGILITY_PER_LEVEL", reads: "agilityPerLevel" },
  { name: "UNIT_RF_INTELLIGENCE_PER_LEVEL", reads: "intelligencePerLevel" },
  { name: "UNIT_RF_SCALING_VALUE", reads: "scalingValue" },
  { name: "UNIT_RF_SELECTION_SCALE", reads: "selectionScale" },
  { name: "UNIT_RF_ANIMATION_RUN_SPEED", reads: "animationRunSpeed" },
  { name: "UNIT_RF_ANIMATION_WALK_SPEED", reads: "animationWalkSpeed" },
  { name: "UNIT_RF_ACQUISITION_RANGE", reads: "acquisitionRange" },
  { name: "UNIT_RF_TURN_RATE", reads: "turnRate" },
  { name: "UNIT_RF_DEATH_TIME", reads: "deathTime" },
  { name: "UNIT_RF_CAST_POINT", reads: "castPoint" },
  { name: "UNIT_RF_CAST_BACK_SWING", reads: "castBackswing" },
  { name: "UNIT_RF_SPEED", reads: "speed" },
  { name: "UNIT_RF_COLLISION_SIZE", reads: "collisionSize" },
  { name: "UNIT_RF_HIT_POINTS_REGENERATION_RATE", reads: "hitPointsRegeneration" },
  { name: "UNIT_RF_MANA_REGENERATION", reads: "manaRegeneration" },
  { name: "UNIT_RF_BUILD_TIME", reads: "buildTime" },
  { name: "UNIT_RF_MINIMUM_ATTACK_RANGE", reads: "minimumAttackRange" },
  { name: "UNIT_RF_OCCLUSION_HEIGHT", reads: null },
  // `ufyh` in Reforged 3.0.1's `common.j`, not the editor's `umvh` "Movement - Height": the
  // altitude the unit is at NOW, which `GetUnitFlyHeight` reads and `SetUnitFlyHeight(u, h, 0)`
  // writes — a write here is that snap, model lift included (MapViewerScene's setUnitField).
  { name: "UNIT_RF_FLY_HEIGHT", reads: "flyHeight" },
  { name: "UNIT_RF_ELEVATION_SAMPLE_RADIUS", reads: null },
  { name: "UNIT_RF_MAXIMUM_PITCH_ANGLE_DEGREES", reads: null },
  { name: "UNIT_RF_MAXIMUM_ROLL_ANGLE_DEGREES", reads: null },
  { name: "UNIT_RF_SHADOW_IMAGE_HEIGHT", reads: null },
  { name: "UNIT_RF_SHADOW_IMAGE_WIDTH", reads: null },
  { name: "UNIT_RF_SHADOW_IMAGE_CENTER_X", reads: null },
  { name: "UNIT_RF_SHADOW_IMAGE_CENTER_Y", reads: null },
  { name: "UNIT_RF_PRIORITY", reads: null },
  // --- later. DEFENSE is the armour `UNIT_IF_DEFENSE` already reads. SIGHT_RADIUS, HP and MANA
  // are the unit's CURRENT values (ids `usir`/`uhpc`/`umpc` in Reforged 3.0.1's `common.j`, no
  // editor column — the editor's sight is the `usid`/`usin` pair the two integer rows read).
  // HP is `GetWidgetLife`'s life and a write is `SetWidgetLife`'s (the 0.405 death threshold
  // included); MANA is UNIT_STATE_MANA; SIGHT_RADIUS is the radius the fog and the unit's own
  // acquisition use THIS instant — day's or night's, upgrades included. What a WRITE to it
  // means by day and by night nothing we have settles (hiveworkshop 325447 asks exactly that and
  // gets no answer), so
  // that reading is OURS: the value written is the unit's sight in both until written again
  // (SimWorld.setUnitField "sightRadius").
  { name: "UNIT_RF_FLY_MAX_HEIGHT", reads: null },
  { name: "UNIT_RF_FOG_OF_WAR_SAMPLE_RADIUS", reads: null },
  { name: "UNIT_RF_SELECTION_CIRCLE_HEIGHT", reads: null },
  { name: "UNIT_RF_DEFENSE", reads: "defense" },
  { name: "UNIT_RF_SIGHT_RADIUS", reads: "sightRadius" },
  { name: "UNIT_RF_OCCLUDER_HEIGHT", reads: null },
  { name: "UNIT_RF_HP", reads: "life" },
  { name: "UNIT_RF_MANA", reads: "mana" },
];

/** The BOOLEAN unit fields (`unitbooleanfield`, `BlzGetUnitBooleanField`). */
export const UNIT_BOOLEAN_FIELDS: ReadonlyArray<BlzFieldDef> = [
  { name: "UNIT_BF_IS_A_BUILDING", reads: "isBuilding" },
  { name: "UNIT_BF_SLEEPS", reads: "canSleep" },
  { name: "UNIT_BF_IS_A_HERO_UNIT", reads: "isHero" },
  { name: "UNIT_BF_RAISABLE", reads: "raisable" },
  { name: "UNIT_BF_DECAYABLE", reads: "decayable" },
  { name: "UNIT_BF_CAN_BE_BUILT_ON", reads: null },
  { name: "UNIT_BF_CAN_BUILD_ON", reads: null },
  { name: "UNIT_BF_CAN_FLEE", reads: null },
  { name: "UNIT_BF_HIDE_HERO_BAR", reads: null },
  { name: "UNIT_BF_HIDE_HERO_MINIMAP_DISPLAY", reads: null },
  { name: "UNIT_BF_HIDE_HERO_DEATH_MESSAGE", reads: null },
  { name: "UNIT_BF_HIDE_MINIMAP_DISPLAY", reads: "hideOnMinimap" },
  { name: "UNIT_BF_USE_EXTENDED_LINE_OF_SIGHT", reads: null },
  { name: "UNIT_BF_NEUTRAL_BUILDING_SHOWS_MINIMAP_ICON", reads: null },
  { name: "UNIT_BF_HERO_HIDE_HERO_INTERFACE_ICON", reads: null },
  // --- later
  { name: "UNIT_BF_HERO_HIDE_HERO_MINIMAP_DISPLAY", reads: null },
  { name: "UNIT_BF_HERO_HIDE_HERO_DEATH_MESSAGE", reads: null },
  { name: "UNIT_BF_SCALE_PROJECTILES", reads: null },
  { name: "UNIT_BF_SELECTION_CIRCLE_ON_WATER", reads: null },
  { name: "UNIT_BF_HAS_WATER_SHADOW", reads: null },
  { name: "UNIT_BF_SHOW_AIR_TO_GROUND", reads: null },
  { name: "UNIT_BF_FORCE_DISPLAY_HP", reads: null },
];

/** The STRING unit fields (`unitstringfield`, `BlzGetUnitStringField`). */
export const UNIT_STRING_FIELDS: ReadonlyArray<BlzFieldDef> = [
  { name: "UNIT_SF_NAME", reads: null }, // `BlzGetUnitName` already answers this
  { name: "UNIT_SF_PROPER_NAMES", reads: null },
  { name: "UNIT_SF_GROUND_TEXTURE", reads: null },
  { name: "UNIT_SF_SHADOW_IMAGE_UNIT", reads: null },
];

/** The WEAPON fields (`BlzGetUnitWeapon…Field(u, field, index)`). Three are answered PER SLOT —
 *  the range the rebalance maps double, the "Attacks Enabled" switch and the attack type, the
 *  three the sim keeps on each weapon (SimWorld.unitField) — and the rest of Reforged's list is
 *  declared: a weapon's damage, cooldown and missile are read off the TYPE's first weapon
 *  elsewhere, and answering them here would hand a second weapon the first one's numbers. */
export const UNIT_WEAPON_REAL_FIELDS: ReadonlyArray<BlzFieldDef> = [
  { name: "UNIT_WEAPON_RF_ATTACK_RANGE", reads: "weaponAttackRange" },
  // --- later
  ...[
    "BACKSWING_POINT", "DAMAGE_POINT", "BASE_COOLDOWN", "DAMAGE_LOSS_FACTOR", "DAMAGE_FACTOR_MEDIUM",
    "DAMAGE_FACTOR_SMALL", "DAMAGE_SPILL_DISTANCE", "DAMAGE_SPILL_RADIUS", "PROJECTILE_SPEED", "PROJECTILE_ARC",
    "AREA_OF_EFFECT_FULL_DAMAGE", "AREA_OF_EFFECT_MEDIUM_DAMAGE", "AREA_OF_EFFECT_SMALL_DAMAGE",
  ].map((n): BlzFieldDef => ({ name: `UNIT_WEAPON_RF_ATTACK_${n}`, reads: null })),
];
export const UNIT_WEAPON_INTEGER_FIELDS: ReadonlyArray<BlzFieldDef> = [
  { name: "UNIT_WEAPON_IF_ATTACK_ATTACK_TYPE", reads: "weaponAttackType" },
  // --- later
  ...[
    "DAMAGE_NUMBER_OF_DICE", "DAMAGE_BASE", "DAMAGE_SIDES_PER_DIE", "MAXIMUM_NUMBER_OF_TARGETS",
    "WEAPON_SOUND", "AREA_OF_EFFECT_TARGETS", "TARGETS_ALLOWED",
  ].map((n): BlzFieldDef => ({ name: `UNIT_WEAPON_IF_ATTACK_${n}`, reads: null })),
];
export const UNIT_WEAPON_BOOLEAN_FIELDS: ReadonlyArray<BlzFieldDef> = [
  { name: "UNIT_WEAPON_BF_ATTACKS_ENABLED", reads: "weaponAttacksEnabled" },
  // --- later
  { name: "UNIT_WEAPON_BF_ATTACK_SHOW_UI", reads: null },
  { name: "UNIT_WEAPON_BF_ATTACK_PROJECTILE_HOMING_ENABLED", reads: null },
];
export const UNIT_WEAPON_STRING_FIELDS: ReadonlyArray<BlzFieldDef> = [{ name: "UNIT_WEAPON_SF_ATTACK_PROJECTILE_ART", reads: null }];

/** Every family, in the order their `Convert*` natives are declared. */
export const UNIT_FIELD_FAMILIES = [
  { convert: "ConvertUnitIntegerField", type: "unitintegerfield", fields: UNIT_INTEGER_FIELDS },
  { convert: "ConvertUnitRealField", type: "unitrealfield", fields: UNIT_REAL_FIELDS },
  { convert: "ConvertUnitBooleanField", type: "unitbooleanfield", fields: UNIT_BOOLEAN_FIELDS },
  { convert: "ConvertUnitStringField", type: "unitstringfield", fields: UNIT_STRING_FIELDS },
  { convert: "ConvertUnitWeaponRealField", type: "unitweaponrealfield", fields: UNIT_WEAPON_REAL_FIELDS },
  { convert: "ConvertUnitWeaponIntegerField", type: "unitweaponintegerfield", fields: UNIT_WEAPON_INTEGER_FIELDS },
  { convert: "ConvertUnitWeaponBooleanField", type: "unitweaponbooleanfield", fields: UNIT_WEAPON_BOOLEAN_FIELDS },
  { convert: "ConvertUnitWeaponStringField", type: "unitweaponstringfield", fields: UNIT_WEAPON_STRING_FIELDS },
] as const;

/**
 * The ABILITY fields (`abilityintegerlevelfield` and its seven siblings — the 1.31 ability-field
 * API, which reads and rewrites ONE unit's or ONE item's ability; natives/abilityFields.ts).
 *
 * Unlike the unit fields these carry no index of ours: each one's value is its column's own id
 * in `Units\AbilityMetaData.slk` as a rawcode, because that id is how the engine already routes a
 * field — the World Editor writes it into a map's w3a for the same column, and
 * data/objectData.ts writeAbilityField takes it straight through applyAbilityMods. The name's
 * suffix IS that id where the name has one (`_REJ1` → `Rej1`); where it has none the id is the
 * meta row whose column and `useSpecific` abilities match what the maps apply it to (a Claws of
 * Attack's `Iatt`, a Sobi Mask's `Imrp`, `acdn` for the "Cool" column).
 *
 * These rows are the ones a map in the corpus names, each checked by hand against what the maps
 * apply it to (`tools/tests/jass-ability-fields-test.cjs` asserts every id is a real 1.30.4 meta row).
 * The rest of the later game's list is src/compat/blzFieldTable.ts, joined on in
 * `ALL_ABILITY_FIELDS`.
 */
export type AbilityFamily = "integer" | "real" | "boolean" | "string" | "integerlevel" | "reallevel" | "booleanlevel" | "stringlevel";

export interface AbilityFieldDef {
  name: string;
  /** Which of the eight families — the JASS type and its `Convert…` native. */
  family: AbilityFamily;
  /** The `AbilityMetaData.slk` id. */
  id: string;
}

export const ABILITY_FAMILIES: Readonly<Record<AbilityFamily, { type: string; convert: string; prefix: string }>> = {
  integer: { type: "abilityintegerfield", convert: "ConvertAbilityIntegerField", prefix: "ABILITY_IF_" },
  real: { type: "abilityrealfield", convert: "ConvertAbilityRealField", prefix: "ABILITY_RF_" },
  boolean: { type: "abilitybooleanfield", convert: "ConvertAbilityBooleanField", prefix: "ABILITY_BF_" },
  string: { type: "abilitystringfield", convert: "ConvertAbilityStringField", prefix: "ABILITY_SF_" },
  integerlevel: { type: "abilityintegerlevelfield", convert: "ConvertAbilityIntegerLevelField", prefix: "ABILITY_ILF_" },
  reallevel: { type: "abilityreallevelfield", convert: "ConvertAbilityRealLevelField", prefix: "ABILITY_RLF_" },
  booleanlevel: { type: "abilitybooleanlevelfield", convert: "ConvertAbilityBooleanLevelField", prefix: "ABILITY_BLF_" },
  stringlevel: { type: "abilitystringlevelfield", convert: "ConvertAbilityStringLevelField", prefix: "ABILITY_SLF_" },
};

export const ABILITY_FIELDS: ReadonlyArray<AbilityFieldDef> = [
  // "Stats - Item Ability" / "Stats - Hero Ability" — AbilityMetaData `aite` / `aher`.
  { name: "ABILITY_BF_ITEM_ABILITY", family: "boolean", id: "aite" },
  // The item stat columns (Test of Balance's stacking items rewrite these per charge).
  { name: "ABILITY_ILF_ATTACK_BONUS", family: "integerlevel", id: "Iatt" },
  { name: "ABILITY_ILF_AGILITY_BONUS", family: "integerlevel", id: "Iagi" },
  { name: "ABILITY_ILF_INTELLIGENCE_BONUS", family: "integerlevel", id: "Iint" },
  { name: "ABILITY_ILF_STRENGTH_BONUS_ISTR", family: "integerlevel", id: "Istr" },
  { name: "ABILITY_ILF_DEFENSE_BONUS_IDEF", family: "integerlevel", id: "Idef" },
  { name: "ABILITY_ILF_HIT_POINTS_GAINED_IHPG", family: "integerlevel", id: "Ihpg" },
  { name: "ABILITY_ILF_MANA_POINTS_GAINED_IMPG", family: "integerlevel", id: "Impg" },
  { name: "ABILITY_RLF_ATTACK_SPEED_INCREASE_ISX1", family: "reallevel", id: "Isx1" },
  { name: "ABILITY_RLF_MANA_REGENERATION_BONUS_AS_FRACTION_OF_NORMAL", family: "reallevel", id: "Imrp" },
  { name: "ABILITY_RLF_ATTACK_DAMAGE_INCREASE_CAC1", family: "reallevel", id: "Cac1" },
  // Chain Lightning's two (an item's `AIcl` is `code = AOcl`, whose rows these are).
  { name: "ABILITY_RLF_DAMAGE_PER_TARGET_OCL1", family: "reallevel", id: "Ocl1" },
  { name: "ABILITY_ILF_NUMBER_OF_TARGETS_HIT", family: "integerlevel", id: "Ocl2" },
  // Rejuvenation's heal (Test of Balance's pillar grows it each wave).
  { name: "ABILITY_RLF_HIT_POINTS_GAINED_REJ1", family: "reallevel", id: "Rej1" },
  // The generic per-level columns.
  { name: "ABILITY_RLF_COOLDOWN", family: "reallevel", id: "acdn" },
  // Test of Faith Reborn prices every button on its Sacred Pillar through these three: a mana
  // cost per unit bought, and a Transmute-style gold / lumber factor (1.31.1 common.j:
  // `ConvertAbilityIntegerLevelField('amcs')`, `ConvertAbilityRealLevelField('Ntm1' / 'Ntm2')`).
  // Undeclared, the Lua script passed nil and every button cost 0 mana.
  { name: "ABILITY_ILF_MANA_COST", family: "integerlevel", id: "amcs" },
  { name: "ABILITY_RLF_GOLD_COST_FACTOR", family: "reallevel", id: "Ntm1" },
  { name: "ABILITY_RLF_LUMBER_COST_FACTOR", family: "reallevel", id: "Ntm2" },
  { name: "ABILITY_SLF_TOOLTIP_NORMAL_EXTENDED", family: "stringlevel", id: "aub1" },
];

/** Every ability field constant: the rows above, then the later game's table. */
export const ALL_ABILITY_FIELDS: ReadonlyArray<AbilityFieldDef> = [
  ...ABILITY_FIELDS,
  ...(Object.entries(LATER_ABILITY_FIELD_TABLE) as [AbilityFamily, readonly string[]][]).flatMap(([family, lines]) =>
    lines.flatMap((line) => line.split(" ")).map((row): AbilityFieldDef => {
      const [suffix, id] = row.split("=");
      return { name: ABILITY_FAMILIES[family].prefix + suffix, family, id };
    }),
  ),
];

/**
 * The ITEM fields (`itemintegerfield` and its three siblings — `BlzGetItemIntegerField(it, f)`).
 * Like the ability fields, each constant's value is its column's own id (`Units\UnitMetaData.slk`,
 * where the item columns live: `ilev` "Level", `iuse` "Number of Charges"), and the names and ids
 * are Reforged 3.0.1's list.
 *
 * Six are answered, each by the classic native that already reads or writes that property of ONE
 * item (`get` / `set`, natives/later.ts). A field the engine keeps no per-item value for — a tint,
 * a model, the cooldown group, whether it perishes — is declared, reads its typed default and
 * refuses a write, which is the answer a field the item does not have gets.
 */
export interface ItemFieldDef {
  name: string;
  family: "integer" | "real" | "boolean" | "string";
  /** The `UnitMetaData.slk` id (or the later game's runtime id, for `ihpc`/`ical`). */
  id: string;
  /** The classic native that answers a read, `(item) → value`. */
  get?: string;
  /** The classic native that takes a write, `(item, value)`. */
  set?: string;
}

export const ITEM_FAMILIES = {
  integer: { type: "itemintegerfield", convert: "ConvertItemIntegerField" },
  real: { type: "itemrealfield", convert: "ConvertItemRealField" },
  boolean: { type: "itembooleanfield", convert: "ConvertItemBooleanField" },
  string: { type: "itemstringfield", convert: "ConvertItemStringField" },
} as const;

export const ITEM_FIELDS: ReadonlyArray<ItemFieldDef> = [
  { name: "ITEM_IF_LEVEL", family: "integer", id: "ilev", get: "GetItemLevel" },
  { name: "ITEM_IF_NUMBER_OF_CHARGES", family: "integer", id: "iuse", get: "GetItemCharges", set: "SetItemCharges" },
  { name: "ITEM_IF_COOLDOWN_GROUP", family: "integer", id: "icid" },
  { name: "ITEM_IF_MAX_HIT_POINTS", family: "integer", id: "ihtp" },
  // The item's CURRENT life — an item is a widget.
  { name: "ITEM_IF_HIT_POINTS", family: "integer", id: "ihpc", get: "GetWidgetLife", set: "SetWidgetLife" },
  { name: "ITEM_IF_PRIORITY", family: "integer", id: "ipri" },
  { name: "ITEM_IF_ARMOR_TYPE", family: "integer", id: "iarm" },
  { name: "ITEM_IF_TINTING_COLOR_RED", family: "integer", id: "iclr" },
  { name: "ITEM_IF_TINTING_COLOR_GREEN", family: "integer", id: "iclg" },
  { name: "ITEM_IF_TINTING_COLOR_BLUE", family: "integer", id: "iclb" },
  { name: "ITEM_IF_TINTING_COLOR_ALPHA", family: "integer", id: "ical" },
  { name: "ITEM_RF_SCALING_VALUE", family: "real", id: "isca" },
  // Write-only: 1.30.4 sets these two per item and has no native that reads them back.
  { name: "ITEM_BF_DROPPED_WHEN_CARRIER_DIES", family: "boolean", id: "idrp", set: "SetItemDropOnDeath" },
  { name: "ITEM_BF_CAN_BE_DROPPED", family: "boolean", id: "idro", set: "SetItemDroppable" },
  { name: "ITEM_BF_PERISHABLE", family: "boolean", id: "iper" },
  { name: "ITEM_BF_INCLUDE_AS_RANDOM_CHOICE", family: "boolean", id: "iprn" },
  { name: "ITEM_BF_USE_AUTOMATICALLY_WHEN_ACQUIRED", family: "boolean", id: "ipow", get: "IsItemPowerup" },
  { name: "ITEM_BF_CAN_BE_SOLD_TO_MERCHANTS", family: "boolean", id: "ipaw", get: "IsItemPawnable", set: "SetItemPawnable" },
  { name: "ITEM_BF_ACTIVELY_USED", family: "boolean", id: "iusa" },
  { name: "ITEM_SF_MODEL_USED", family: "string", id: "ifil" },
];

/** An item field by the rawcode its constant carries. */
export function itemFieldById(code: number): ItemFieldDef | undefined {
  return ITEM_FIELDS.find((f) => rawcode(f.id) === code);
}

/** A metadata id as the rawcode integer a `Convert…Field(n)` carries (and back, in the native). */
function rawcode(id: string): number {
  let v = 0;
  for (let i = 0; i < 4; i++) v = (v * 256 + id.charCodeAt(i)) | 0;
  return v;
}

/** The JASS `globals` block that declares every constant above — generated, so the prelude and
 *  the native can never disagree about an index. */
export function fieldConstantsJass(): string {
  const lines = ["globals"];
  for (const family of UNIT_FIELD_FAMILIES) {
    for (const [i, f] of family.fields.entries()) {
      lines.push(`    constant ${family.type} ${f.name} = ${family.convert}(${i})`);
    }
  }
  for (const f of ALL_ABILITY_FIELDS) {
    const fam = ABILITY_FAMILIES[f.family];
    lines.push(`    constant ${fam.type} ${f.name} = ${fam.convert}(${rawcode(f.id)}) // '${f.id}'`);
  }
  for (const f of ITEM_FIELDS) {
    const fam = ITEM_FAMILIES[f.family];
    lines.push(`    constant ${fam.type} ${f.name} = ${fam.convert}(${rawcode(f.id)}) // '${f.id}'`);
  }
  lines.push("endglobals");
  return lines.join("\n");
}

/** The field a given family's index names, for the native's side of the same table. */
export function unitFieldAt(convert: string, index: number): BlzFieldDef | undefined {
  return UNIT_FIELD_FAMILIES.find((f) => f.convert === convert)?.fields[index];
}
