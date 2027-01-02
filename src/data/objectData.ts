// Custom object data — war3map.w3u (Phase 7 — issue #33; see docs/triggers.md).
//
// Custom maps define their own units in war3map.w3u: a table of "custom" objects
// (a NEW 4-char id based on a base-game unit, plus field overrides) and a table of
// "original" objects (field overrides applied to a base-game unit in-place). Our
// UnitRegistry only ships the base-game types, so a custom rawcode (e.g. WarChasers'
// Shandris-based hero `EC12`) isn't found and its CreateUnit no-ops (7.2b). This
// loads the map's w3u, clones the base UnitDef, applies the overrides, and installs
// it into the registry's per-map overlay so custom units spawn with the right model,
// name, and stats.
//
// The overrides are keyed by 4-char META field codes (`umdl` = model file, `unam` =
// name, `uhpm` = HP, …). We map each to its UnitDef field directly — the codes and
// their meaning are verified against Units\UnitMetaData.slk (its `field`/`type`
// columns).
//
// **Every one of the 236 unit-usable codes is accounted for**, and that is enforced rather
// than hoped for: `UNIT_FIELD_NOTES` below names, with a reason, each code this file does not
// write, and tools/tests/unit-fields-test.cjs walks UnitMetaData.slk and fails if a code is in
// neither table. A silently-dropped field is exactly the bug this closes — Azure Tower
// Defense's Azure Wisp is an ORIGINAL-table override of the Acolyte (`uaco`) that renames it,
// gives it the Wisp model and sets `usnd` = "Wisp", and it kept the Acolyte's voice because
// nothing here read `usnd`. Fifty-odd other codes were being dropped the same way, on both
// tables — an edited stock unit and a brand-new custom one go through this identical path.

import War3MapW3u from "mdx-m3-viewer/dist/cjs/parsers/w3x/w3u/file";
import War3MapW3d from "mdx-m3-viewer/dist/cjs/parsers/w3x/w3d/file";
import { MappedData } from "mdx-m3-viewer/dist/cjs/utils/mappeddata";
import { PrimaryAttribute, toArmorType, toAttackType, toMoveType, toPrimaryAttribute, toRegenType, toWeaponType } from "./enums";
import { gameNum } from "./gameplayConstants";
import { casterNames, casterTips, heroUnitId, placeList, snapArmor, syncPrimaryWeapon, undeclaredSlot, type UnitDef, type UnitRegistry, type WeaponSlotDef } from "./units";
import { emptyAbilityLevel, mdlPath, reReadAbilityBuffArt, reReadAbilityEffectArt, effectIdOf, shapeRow, normalizeTargetFlags, type AbilityDef, type AbilityLevel, type AbilityRegistry, type BuffSource } from "./abilities";
import { blankItemDef, type ItemDef, type ItemRegistry } from "./items";
import type { UpgradeDef, UpgradeRegistry } from "./upgrades";
import type { TechDef, TechRegistry } from "./techtree";
import { parseWts } from "../jass/wts";
import { decodeGameText } from "../vfs/gameText";

type Val = number | string;
const s = (v: Val): string => (typeof v === "string" ? v : String(v));
const n = (v: Val): number => (typeof v === "number" ? v : parseFloat(v) || 0);

/**
 * Model/path field → the `.mdx` the MPQ actually ships (WE stores `.mdl` or no ext).
 *
 * A BLANK field is not a path — it is the DUMMY UNIT, and it answers `""`. Clearing
 * "Art - Model File" in the object editor leaves a single space behind, and WC3 then draws
 * the unit with no model at all rather than refusing to make it: that is how every map builds
 * an invisible unit to carry vision, an aura or a dummy cast. Extreme Candy War places two of
 * them, named in the map's own data — `hrdh` "Dummy Cinematic Vision Horde" and `njks` "Dummy
 * Cinematic Vision Alliance", one per team, standing in the opening shot and removed the
 * moment it ends. Appending `.mdx` to the space instead asked for a file called " .mdx", and
 * a unit whose art fails to load is one this engine used to drop (see `spawnUnit` and
 * `seedModellessPlaced`) — so the cinematic played with nobody's fog lifted.
 */
function normModel(v: string): string {
  const p = classicPath(v.trim()).replace(/\.(mdl|mdx)$/i, "");
  return p ? `${p}.mdx` : "";
}

/** A path in object data, slashes as the archives have them, and without `war3.w3mod:` in front —
 *  the prefix by which a Reforged map asks for the CLASSIC asset in either graphics mode (Hive
 *  "Game & Editor — Facts Megathread" fact 107, in the 108-fact numbering of 2026-12-19, measured
 *  on Reforged 3.0.1). The classic asset is the only one there is here. */
function classicPath(v: string): string {
  return v.replace(/\//g, "\\").replace(/^war3\.w3mod:\\?/i, "");
}

/** Icon field → the `.blp` the MPQ ships. Same shape as `normModel`, and for the same
 *  reason: the World Editor stores whatever the author typed into the box, which is a `.blp`,
 *  a `.tga` (the extension the import list uses) or — often — NO extension at all. Extreme
 *  Candy War writes `…\BTNproudmoore` and `…\BTNAvengingAssassin` bare, and a bare path
 *  resolves to nothing, so those two custom units came up with an empty command-card button. */
function normIcon(v: string): string {
  return classicPath(v).replace(/\.(blp|tga|dds)$/i, "") + ".blp";
}

/** The hero primary-attribute value that a hero's base attack damage adds in. */
function primaryVal(d: UnitDef): number {
  return d.primaryAttr === PrimaryAttribute.Strength ? d.strength
    : d.primaryAttr === PrimaryAttribute.Agility ? d.agility
    : d.primaryAttr === PrimaryAttribute.Intelligence ? d.intelligence
    : 0;
}

/** "Targets Allowed" as the sim wants it: lowercase tokens, minus the SLK's empties. */
function targetList(v: string): string[] {
  return v.split(",").map((x) => x.trim().toLowerCase()).filter((x) => x && x !== "_" && x !== "-");
}

/** A comma list kept verbatim (case and all) — an id list, not a token list. */
function idList(v: string): string[] {
  return v.split(",").map((x) => x.trim()).filter((x) => x && x !== "_" && x !== "-");
}

/** A single SLK token: lowercased, with the table's three spellings of "none" ("", "_", "-")
 *  all collapsing to "". Matches loadUnitRegistry's reading of the same columns. */
function token(v: string): string {
  const t = v.trim().toLowerCase();
  return t === "_" || t === "-" ? "" : t;
}

/** A weapon/armour SOUND base, which is a row KEY rather than a token, so its case survives.
 *  "_"/"-" is the SLK's "this row names none" and must become "" — see units.ts soundBase(). */
function soundName(v: string): string {
  const t = v.trim();
  return t === "_" || t === "-" ? "" : t;
}

/** A shadow texture name; "_" is UnitUI's "none" sentinel (units.ts shadowName()). */
function shadowName(v: string): string {
  const t = v.trim();
  return t === "_" ? "" : t;
}

const bool01 = (v: Val): boolean => n(v) === 1;

/** One weapon SLOT, addressed the way the `ua1*` / `ua2*` code families do — by its NUMBER, not
 *  its place in the list, since a type may declare only its second. A type that declares no such
 *  slot ignores the override; a map that states Targets Allowed declares it (declareSlots). */
function slot(d: UnitDef, i: 0 | 1): WeaponSlotDef | undefined {
  return d.weapons.find((w) => w.slot === i);
}
/** Write one field on both slots' worth of codes with one line each. `w1`/`w2` below. */
function w1<T>(conv: (v: Val) => T, set: (w: WeaponSlotDef, v: T) => void) {
  return (d: UnitDef, v: Val): void => { const w = slot(d, 0); if (w) set(w, conv(v)); };
}
function w2<T>(conv: (v: Val) => T, set: (w: WeaponSlotDef, v: T) => void) {
  return (d: UnitDef, v: Val): void => { const w = slot(d, 1); if (w) set(w, conv(v)); };
}

/**
 * Field-code → UnitDef setter, grouped by the OBJECT EDITOR's own categories (which are
 * UnitMetaData.slk's `category` column: abil / art / combat / editor / move / path / sound /
 * stats / tech / text) so a field can be found here the way the developer sees it there.
 *
 * Five codes are NOT here and are folded in by `applyMods` after the loop instead, because
 * each writes a column the game PRECOMPUTES an attribute into and the attribute may be
 * retuned by the same object: `uhpm`/`umpm`/`udef` (a hero's realhp/realm/realdef) and
 * `ua1b`/`ua2b` (base damage + the primary attribute). Order in the modification list is the
 * map author's, not ours, so they cannot be settled until every attribute has landed.
 *
 * Codes deliberately left out entirely are in `UNIT_FIELD_NOTES`, each with its reason.
 */
export const UNIT_SETTERS: Record<string, (d: UnitDef, v: Val) => void> = {
  // --- Abilities ------------------------------------------------------------------
  uabi: (d, v) => { d.abilities = idList(s(v)); },
  uhab: (d, v) => { d.heroAbilities = idList(s(v)); },
  // "Abilities - Default Active Ability" (UnitAbilities `auto`) — which of the unit's
  // autocastable abilities starts switched ON. The Priest is trained with Heal already
  // autocasting because his row names it here; a map that moves the autocast to another
  // ability (or clears it) is writing this one field.
  udaa: (d, v) => { d.autoAbility = token(s(v)) ? s(v).trim() : ""; },

  // --- Art ------------------------------------------------------------------------
  umdl: (d, v) => { d.model = normModel(s(v)); },
  usca: (d, v) => { d.modelScale = n(v); },
  uocc: (d, v) => { d.occlusionHeight = n(v); }, // Art - Occlusion Height (unitUI occH)
  // "Art - Selection Scale" (unitUI `scale`) — the SELECTION CIRCLE's size, which is a
  // different column from the model scale above and the one the click radius is measured in
  // (SEL_RADIUS_PER_SCALE). Azure Tower Defense sets it on 37 of its types.
  ussc: (d, v) => { d.selScale = n(v); },
  uslz: (d, v) => { d.selZ = n(v); }, // "Art - Selection Circle - Height" (unitUI selZ)
  uble: (d, v) => { d.animBlend = n(v); },
  // "Art - Animation - Walk/Run Speed": the gait the walk clips were AUTHORED at, which the
  // renderer re-rates the cycle against — see UnitDef.animWalkSpeed. A model swapped in by
  // `umdl` almost always wants these swapped with it, or its feet skate.
  uwal: (d, v) => { d.animWalkSpeed = n(v); },
  urun: (d, v) => { d.animRunSpeed = n(v); },
  // "Art - Required Animation Names" (`Animprops`) — which set of a multi-tier model's
  // sequences is this type's own (the Keep is `upgrade,first`). A custom building that names
  // its tier here rendered as tier 1 without this.
  uani: (d, v) => { d.animProps = targetList(s(v)); },
  // "Art - Required Animation Names - Attachments" (`Attachmentanimprops`) — the size of clip
  // an effect riding this unit plays (Ensnare's net; see SimWorld.bodySize).
  uaap: (d, v) => { d.attachAnimProps = targetList(s(v)); },
  // `Attachmentlinkprops` (UnitMetaData `ualp`, Profile, a stringList) — which set of attachment
  // points effects ride on this type (`alternate` on a metamorphosed hero; UnitDef.attachLinkProps).
  ualp: (d, v) => { d.attachLinkProps = targetList(s(v)); },
  uico: (d, v) => { d.icon = normIcon(s(v)); },
  // deathType: read by UNIT_BF_RAISABLE/_DECAYABLE; the corpse RULES still come from classification.
  udea: (d, v) => { d.deathType = n(v); },
  // "Art - Special": what an exploding death leaves (SetUnitExploded).
  uspa: (d, v) => { d.specialArt = normModel(s(v)); },
  // "Art - Caster Upgrade": the info panel's Rank card (UnitDef.casterUpgradeArt).
  ucua: (d, v) => { d.casterUpgradeArt = normIcon(s(v)); },
  ubpx: (d, v) => { d.buttonX = n(v); },
  ubpy: (d, v) => { d.buttonY = n(v); },
  // "Art - Tinting Color" — three 0–255 channels written as three separate codes. Each lands
  // on its own channel of the def's tint triple, so a map that reddens a unit with `uclg`
  // and `uclb` alone (which is how the editor writes it) still gets the other two.
  uclr: (d, v) => { d.tint = [n(v) / 255, d.tint[1], d.tint[2]]; },
  uclg: (d, v) => { d.tint = [d.tint[0], n(v) / 255, d.tint[2]]; },
  uclb: (d, v) => { d.tint = [d.tint[0], d.tint[1], n(v) / 255]; },
  // "Art - Ground Texture" (unitUI `uberSplat`) — the dirt/foundation decal under a building,
  // a 4-char UberSplatData.slk code. CLEARING it is the point: a map that stands a building on
  // ground it doesn't want scarred empties the field, and an empty field is a real value ("no
  // decal"), not an absence. WTii's Unit Tester empties it on all 111 of its buildings — they
  // are Human Farms wearing other models, and every one of them was drawing the Farm's
  // foundation ring on the grass underneath.
  uubs: (d, v) => { d.uberSplat = s(v).trim(); },
  // The shadow BLOB and its quad (see UnitDef.unitShadow). A custom unit wearing a model three
  // times the size of its base's kept the base's shadow footprint without these.
  ushu: (d, v) => { d.unitShadow = shadowName(s(v)); },
  ushb: (d, v) => { d.buildingShadow = shadowName(s(v)); },
  ushw: (d, v) => { d.shadowW = n(v); },
  ushh: (d, v) => { d.shadowH = n(v); },
  ushx: (d, v) => { d.shadowX = n(v); },
  ushy: (d, v) => { d.shadowY = n(v); },
  // Cast wind-up / follow-through (UnitWeapons castpt/castbsw). Both are per-UNIT, not
  // per-ability — see UnitDef.castPoint. `ucbs` was already here; `ucpt` was not, so a custom
  // caster given a 0-second cast point still played the base type's wind-up before the spell.
  ucpt: (d, v) => { d.castPoint = n(v); },
  ucbs: (d, v) => { d.castBackswing = n(v); },
  // Projectile launch offset / impact height (UnitWeapons launchx/y/z, impactz) — where the
  // missile leaves the body and how high up it lands. A custom unit on a taller model fires
  // from its base's rod height without these.
  ulpx: (d, v) => { d.launchX = n(v); },
  ulpy: (d, v) => { d.launchY = n(v); },
  ulpz: (d, v) => { d.launchZ = n(v); },
  uimz: (d, v) => { d.impactZ = n(v); },

  // --- Combat ---------------------------------------------------------------------
  // The `ua1*`/`ua2*` families write the SLOT and nothing else — the flat attack* summary on
  // the def is re-derived from the slots by syncPrimaryWeapon() once every override has
  // landed. Writing both by hand is what let `missileArt` state something `weapTp` disagreed
  // with. A unit that declares no second slot simply ignores every `*2` code.
  ua1r: w1(n, (w, v) => { w.range = v; }),
  ua2r: w2(n, (w, v) => { w.range = v; }),
  // `RngBuff` — how far the target may drift out of range after the swing has started and
  // still be hit (see WeaponSlotDef.rangeBuffer). A map that retunes a unit's reach usually
  // retunes this beside it, and the pair is what decides whether a committed blow connects.
  urb1: w1(n, (w, v) => { w.rangeBuffer = v; }),
  urb2: w2(n, (w, v) => { w.rangeBuffer = v; }),
  ua1t: w1((v) => toAttackType(s(v)), (w, v) => { w.attackType = v; }),
  ua2t: w2((v) => toAttackType(s(v)), (w, v) => { w.attackType = v; }),
  ua1c: w1(n, (w, v) => { w.cooldown = v; }),
  ua2c: w2(n, (w, v) => { w.cooldown = v; }),
  ua1d: w1(n, (w, v) => { w.dice = v; }),
  ua2d: w2(n, (w, v) => { w.dice = v; }),
  ua1s: w1(n, (w, v) => { w.sides = v; }),
  ua2s: w2(n, (w, v) => { w.sides = v; }),
  udp1: w1(n, (w, v) => { w.damagePoint = v; }),
  udp2: w2(n, (w, v) => { w.damagePoint = v; }),
  // "Animation Backswing Point" — the follow-through after the strike. Half of the pair the
  // renderer rates the swing clip by (see WeaponSlotDef.backswing), so retuning the damage
  // point alone left a custom unit's attack animation playing at the base type's speed.
  ubs1: w1(n, (w, v) => { w.backswing = v; }),
  ubs2: w2(n, (w, v) => { w.backswing = v; }),
  // `weapTp` — the column that says melee / instant / which missile kind. A map retuning it is
  // retuning whether the unit throws anything at all, so it has to reach the slot the sim
  // swings with; without this setter a custom "ranged Footman" stayed melee and a custom melee
  // Archer kept flying arrows.
  ua1w: w1((v) => toWeaponType(s(v)), (w, v) => { w.weaponType = v; }),
  ua2w: w2((v) => toWeaponType(s(v)), (w, v) => { w.weaponType = v; }),
  // `Missileart` — the Profile's, per slot. A custom unit that ships its own projectile art
  // (every third custom map does) was dropping it on the floor before this.
  ua1m: w1((v) => mdlPath(s(v)), (w, v) => { w.missileArt = v; }),
  ua2m: w2((v) => mdlPath(s(v)), (w, v) => { w.missileArt = v; }),
  ua1z: w1(n, (w, v) => { w.missileSpeed = v; }),
  ua2z: w2(n, (w, v) => { w.missileSpeed = v; }),
  // `Missilearc` — how high the shot is thrown, as a fraction of the distance (see
  // WeaponSlotDef.missileArc). A custom siege unit is mostly this number.
  uma1: w1(n, (w, v) => { w.missileArc = v; }),
  uma2: w2(n, (w, v) => { w.missileArc = v; }),
  // "Attack N - Weapon Sound" (`weapType1/2`) — the clang, per slot. Named one letter apart
  // from `ua1w` above and meaning something else entirely; see WeaponSlotDef.weaponSound.
  ucs1: w1((v) => soundName(s(v)), (w, v) => { w.weaponSound = v; }),
  ucs2: w2((v) => soundName(s(v)), (w, v) => { w.weaponSound = v; }),
  ua1g: w1((v) => targetList(s(v)), (w, v) => { w.targets = v; }),
  ua2g: w2((v) => targetList(s(v)), (w, v) => { w.targets = v; }),
  // Line-splash ("spill"), both slots. Only slot 1 was reachable before.
  usd1: w1(n, (w, v) => { w.spillDist = v; }),
  usd2: w2(n, (w, v) => { w.spillDist = v; }),
  usr1: w1(n, (w, v) => { w.spillRadius = v; }),
  usr2: w2(n, (w, v) => { w.spillRadius = v; }),
  udl1: w1(n, (w, v) => { w.damageLoss = v; }),
  udl2: w2(n, (w, v) => { w.damageLoss = v; }),
  // "Maximum Number of Targets" (`targCount`) — a bouncing missile's count, the aimed body
  // included (WeaponSlotDef.targetCount).
  utc1: w1(n, (w, v) => { w.targetCount = v; }),
  utc2: w2(n, (w, v) => { w.targetCount = v; }),
  // AREA splash — the three concentric rings an artillery shot lands in (`Farea`/`Harea`/
  // `Qarea`) and what the burst may CATCH (`splashTargs`, which is not the same list as what
  // the shot may be aimed at). A custom tower given an area of effect had none of it: 42 of
  // Azure Tower Defense's overrides are these five codes.
  ua1f: w1(n, (w, v) => { w.areaFull = v; }),
  ua2f: w2(n, (w, v) => { w.areaFull = v; }),
  ua1h: w1(n, (w, v) => { w.areaHalf = v; }),
  ua2h: w2(n, (w, v) => { w.areaHalf = v; }),
  ua1q: w1(n, (w, v) => { w.areaQuarter = v; }),
  ua2q: w2(n, (w, v) => { w.areaQuarter = v; }),
  // …and the FRACTION each outer ring gets, which is not fixed at a half and a quarter — see
  // WeaponSlotDef.areaHalfFactor.
  uhd1: w1(n, (w, v) => { w.areaHalfFactor = v; }),
  uhd2: w2(n, (w, v) => { w.areaHalfFactor = v; }),
  uqd1: w1(n, (w, v) => { w.areaQuarterFactor = v; }),
  uqd2: w2(n, (w, v) => { w.areaQuarterFactor = v; }),
  ua1p: w1((v) => targetList(s(v)), (w, v) => { w.splashTargets = v; }),
  ua2p: w2((v) => targetList(s(v)), (w, v) => { w.splashTargets = v; }),
  // "Attack N - Show UI" — whether this attack gets an ATTACK COMMAND on the card. What
  // separates a tower you can aim from a Necropolis you cannot; see WeaponSlotDef.showUI.
  uwu1: w1(bool01, (w, v) => { w.showUI = v; }),
  uwu2: w2(bool01, (w, v) => { w.showUI = v; }),
  // "Attacks Enabled" (weapsOn). A custom unit may switch a slot on or off outright — the
  // same mask the `renw` upgrades write. 1 = slot 1, 2 = slot 2, 3 = both. This can MOVE which
  // slot is primary, which is the other reason the summary is re-derived rather than patched.
  uaen: (d, v) => { d.weapons.forEach((w) => { w.enabled = (n(v) & (1 << w.slot)) !== 0; }); },
  uacq: (d, v) => { d.acquireRange = n(v); },
  // `minRange` — the dead zone inside which the unit cannot fire at all (the siege four's
  // 250). A UNIT column, not a slot one, so it is the def's; weaponsFromDef hands it on.
  uamn: (d, v) => { d.minRange = n(v); },
  udty: (d, v) => { d.armorType = toArmorType(s(v)); },
  // "Combat - Armor Sound Type" (unitUI `armor`) — the MATERIAL struck (Flesh/Metal/Wood),
  // which pairs with the attacker's weapon sound to name a UnitCombatSounds row. Not the
  // damage-table armour class, which is `udty` right above.
  uarm: (d, v) => { d.armorSound = soundName(s(v)); },
  // "Combat - Defense Upgrade Bonus" — what ONE level of an armour upgrade is worth to this
  // type (2 for a unit, 1 for a building), because WC3 leaves the magnitude off the upgrade.
  udup: (d, v) => { d.defUp = n(v); },
  // "Combat - Targeted As" — the class this unit answers to in a Targets Allowed list. See
  // UnitDef.targType: it is data, and the obvious derivation gets 17 stock rows wrong.
  utar: (d, v) => { d.targType = targetList(s(v))[0] ?? ""; },

  // --- Movement -------------------------------------------------------------------
  umvt: (d, v) => { d.moveType = toMoveType(s(v)); },
  umvs: (d, v) => { d.speed = n(v); },
  // "Movement - Speed Minimum / Maximum": the type's own clamp, 0 = the gameplay constant
  // (UnitDef.minSpeed). HumanX04 sets `umis` 40 on its Prison Wagon.
  umis: (d, v) => { d.minSpeed = n(v); },
  umas: (d, v) => { d.maxSpeed = n(v); },
  umvh: (d, v) => { d.moveHeight = n(v); },
  umvr: (d, v) => { d.turnRate = n(v); },
  uori: (d, v) => { d.orientInterp = n(v); }, // "Art - Orientation Interpolation" (sim/orient.ts)
  umxp: (d, v) => { d.maxPitch = n(v); }, // "Art - Maximum Pitch Angle (degrees)" (render/slopeLean.ts)
  umxr: (d, v) => { d.maxRoll = n(v); },
  uerd: (d, v) => { d.elevRad = n(v); }, // "Art - Elevation - Sample Radius"
  uprw: (d, v) => { d.propWin = n(v); }, // "Art - Propulsion Window (degrees)" (SimWorld.propWindowOf)

  // --- Pathing --------------------------------------------------------------------
  ucol: (d, v) => { d.collision = n(v); },
  // "Pathing - Pathing Map" — the building FOOTPRINT texture. A custom building on a bigger
  // model kept its base's footprint, so it could be squeezed into a gap it does not fit.
  upat: (d, v) => { d.pathTex = s(v).trim(); },
  // "Pathing - Placement Requires" — the one thing the ground has to BE (`blighted`, and in
  // stock data nothing else). See UnitDef.requirePlace: the column IS the rule, so a custom
  // map's own blight-bound building works for free once this is read.
  upar: (d, v) => { d.requirePlace = token(s(v)); },
  // "Pathing - Placement Prevented By" and "…Requires Water Radius": see UnitDef.preventPlace.
  upap: (d, v) => { d.preventPlace = placeList(s(v)); },
  upaw: (d, v) => { d.waterRadius = n(v); },
  // "Pathing - AI Placement Type" (UnitData `buffType`) — the building's PICK CATEGORY
  // (townhall/resource/factory/buffer), which is what a Staff of Preservation's "Building
  // Types Allowed" mask is a mask over. Nothing to do with buffs; see UnitDef.buffType.
  uabt: (d, v) => { d.buffType = token(s(v)); },

  // --- Sound ----------------------------------------------------------------------
  // "Sound - Unit Sound Set" (unitUI `unitSound`) — the label every voice line, the death
  // sound and the portrait's talking head are looked up under (UI\SoundInfo\*). THE reported
  // bug: Azure Tower Defense's Azure Wisp is `uaco` (the Acolyte) wearing the Wisp model, and
  // it kept answering in the Acolyte's voice because this code was not read.
  usnd: (d, v) => { d.soundSet = s(v).trim(); },

  // --- Stats ----------------------------------------------------------------------
  // Hero attributes and their per-level growth. The base values feed back into hit points,
  // mana, armour and attack damage — folded in by applyMods once the whole list has landed.
  ustr: (d, v) => { d.strength = n(v); },
  uagi: (d, v) => { d.agility = n(v); },
  uint: (d, v) => { d.intelligence = n(v); },
  ustp: (d, v) => { d.strPerLevel = n(v); },
  uagp: (d, v) => { d.agiPerLevel = n(v); },
  uinp: (d, v) => { d.intPerLevel = n(v); },
  // "Stats - Primary Attribute" — which attribute carries the hero's attack damage. Moving it
  // moves the damage with it (see the fold in applyMods).
  upra: (d, v) => { d.primaryAttr = toPrimaryAttribute(s(v)); },
  ulev: (d, v) => { if (!d.isHero) d.level = n(v); }, // heroes stay level 1 (no XP system yet)
  // Vitals. `uhpm`/`umpm`/`udef` are folded in by applyMods (see the header) — these are the
  // rest of the block.
  uhpr: (d, v) => { d.hpRegen = n(v); },
  // Passive regeneration's RULE, not its rate (UnitBalance `regenType`): a custom unit that
  // heals in daylight is a map rewriting this, not `uhpr`.
  uhrt: (d, v) => { d.regenType = toRegenType(s(v)); },
  umpi: (d, v) => { d.manaStart = n(v); }, // the mana a caster is BORN with, not its maximum
  umpr: (d, v) => { d.manaRegen = n(v); }, // mana/sec of the type (a hero adds its Intelligence regen)
  usid: (d, v) => { d.sightDay = n(v); d.sightDaySet = true; }, // a 0 here is meant (bornSight)
  usin: (d, v) => { d.sightNight = n(v); d.sightNightSet = true; },
  // "Stats - Death Time (seconds)". Gameplay, not just art: it is how long a dying unit goes
  // on seeing (SimWorld.kill) and how long a hero's body takes to start dissipating.
  udtm: (d, v) => { d.deathTime = n(v); },
  upoi: (d, v) => { d.points = n(v); },
  // "Stats - Is a Building". A custom unit that becomes (or stops being) a building changes
  // rally points, repair, the `structure` target key and its whole command card with it.
  ubdg: (d, v) => { d.isBuilding = bool01(v); },
  // "Stats - Can Sleep" — whether a Neutral Hostile creep of this type sleeps at night.
  usle: (d, v) => { d.canSleep = bool01(v); },
  // The editor's palette flags — and, through them, ChooseRandomCreep's pool (see
  // UnitRegistry.chooseRandomCreep): a map that hides a creep from the palette hides it from
  // the draw too.
  uhos: (d, v) => { d.hostilePal = bool01(v); },
  uspe: (d, v) => { d.special = bool01(v); },
  ucam: (d, v) => { d.campaign = bool01(v); },
  // "Editor - Tilesets" (UnitBalance `tilesets`): which tilesets ChooseRandomCreep may draw the
  // type on (UnitRegistry.chooseRandomCreep) and the Mechanical Critter may pick it for.
  util: (d, v) => { d.tilesets = s(v).split(",").map((x) => x.trim().toUpperCase()).filter((x) => x && x !== "_" && x !== "-"); },
  // "Stats - Transported Size" — how many SEATS this unit takes in a cargo hold, which is not
  // one for the siege roster. See UnitDef.cargoSize.
  ucar: (d, v) => { d.cargoSize = Math.max(1, n(v)); },
  // "Stats - Race" — which race's tech tree, upkeep and AI this type belongs to.
  urac: (d, v) => { d.race = token(s(v)); },
  // "Stats - Unit Classification" — mechanical / undead / peon / ancient / ward / summoned…
  // Far more than a label: it decides whether the unit leaves a raisable corpse, whether Heal
  // touches it, whether a Wisp is consumed by it. Azure Tower Defense re-classes 12 types.
  utyp: (d, v) => { d.classification = targetList(s(v)); },
  // "Stats - Priority" — selection sub-group order, i.e. which unit of a mixed selection the
  // portrait and the voice belong to.
  upri: (d, v) => { d.priority = n(v); },
  // "Stats - Hide Minimap Display" is the OTHER neutral-building flag; this one is
  // "Show Neutral Building Icon" — the house glyph a usable neutral building wears.
  unbm: (d, v) => { d.minimapIcon = bool01(v); },
  uhom: (d, v) => { d.hideOnMinimap = bool01(v); },
  // Economy.
  ufoo: (d, v) => { d.foodUsed = n(v); },
  ufma: (d, v) => { d.foodMade = n(v); }, // a custom Farm that supplies nothing was this
  ugol: (d, v) => { d.goldCost = n(v); },
  ulum: (d, v) => { d.lumberCost = n(v); },
  ubld: (d, v) => { d.buildTime = n(v); },
  // What a REPAIR is priced and timed against, which is its own basis and not the build one —
  // see UnitDef.goldRep. The repair ability takes its 35%/150% cut of these.
  ugor: (d, v) => { d.goldRep = n(v); },
  ulur: (d, v) => { d.lumberRep = n(v); },
  urtm: (d, v) => { d.repairTime = n(v); },
  // Bounty — what killing this unit PAYS (a flat base plus a dice roll, exactly like weapon
  // damage). The single most-overridden family in a tower-defence map: Azure Tower Defense
  // writes these 312 times, and every creep was paying its BASE type's bounty instead.
  ubdi: (d, v) => { d.bountyDice = n(v); },
  ubsi: (d, v) => { d.bountySides = n(v); },
  ubba: (d, v) => { d.bountyPlus = n(v); },
  ulbd: (d, v) => { d.lumberBountyDice = n(v); },
  ulbs: (d, v) => { d.lumberBountySides = n(v); },
  ulba: (d, v) => { d.lumberBountyPlus = n(v); },
  // Shop SHELF (UnitBalance stockMax/stockRegen/stockStart) — what a `Sellunits` ware costs in
  // TIME rather than gold. A unit with `stockMax` 0 is not stocked at all, which the sim reads
  // as "not stock-limited"; a tester map that puts every creep in the game on a shelf sets
  // these per ware, so without them a shop either hands out unlimited copies or (with a
  // `stockStart` the map meant to zero) makes you wait out the stock creep's own delay.
  usma: (d, v) => { d.stockMax = n(v); },
  usrg: (d, v) => { d.stockRegen = n(v); },
  usst: (d, v) => { d.stockStart = n(v); },

  // --- Techtree -------------------------------------------------------------------
  // Everything a building OFFERS (Trains/Builds/Researches/Requires/…) is a tech-GRAPH field
  // and is applied by applyMapTechData at the bottom of this file, off the same .w3u. This is
  // the one tech-category code that is a UnitDef field instead: "Techtree - Upgrades Used",
  // the list of upgrades that may touch this unit at all. Forged Swords arms Footmen and not
  // Riflemen because of this column, so a custom unit that lists none is a custom unit no
  // upgrade reaches.
  upgr: (d, v) => { d.upgradesUsed = idList(s(v)); },
};

/**
 * Unit field codes this file does NOT write, and why. Kept as data rather than as prose so
 * tools/tests/unit-fields-test.cjs can assert that `UNIT_SETTERS` ∪ these ∪ the text/vitals codes cover
 * every unit-usable row of UnitMetaData.slk — an override that goes missing again fails a
 * test instead of quietly reverting a unit to its base type.
 *
 * Three kinds live here: fields the WORLD EDITOR keeps for itself (which palette a type shows
 * in), fields the tech GRAPH owns (applied by applyMapTechData off this same file), and
 * fields naming an engine behaviour this project has not built yet. The last group is the
 * to-do list: give the behaviour a UnitDef field and it moves up into UNIT_SETTERS.
 */
export const UNIT_FIELD_NOTES: Record<string, string> = {
  // Owned by the tech graph — applyMapTechData reads these off the same war3map.w3u.
  ubui: "tech graph (Builds)", udep: "tech graph (DependencyOr)", umki: "tech graph (Makeitems)",
  ureq: "tech graph (Requires)", ures: "tech graph (Researches)", urev: "tech graph (Revive)",
  urq1: "tech graph (Requires1)", urq2: "tech graph (Requires2)", urq3: "tech graph (Requires3)",
  urq4: "tech graph (Requires4)", urq5: "tech graph (Requires5)", urq6: "tech graph (Requires6)",
  urq7: "tech graph (Requires7)", urq8: "tech graph (Requires8)", urqa: "tech graph (Requiresamount)",
  urqc: "tech graph (Requirescount)", usei: "tech graph (Sellitems)", useu: "tech graph (Sellunits)",
  utra: "tech graph (Trains)", uupt: "tech graph (Upgrade)",

  // World-Editor-only: which palette/tileset a type is offered under, and whether the editor
  // draws a placement helper for it. None of it survives into a running match.
  udro: "editor palette only (dropItems)", uine: "editor palette only (inEditor)",
  utss: "editor palette only (tilesetSpecific)", uuch: "editor placement helper (useClickHelper)",
  unsf: "editor palette only (EditorSuffix)",

  // Art we do not drive yet. Each names a real WC3 behaviour; the note is the feature that
  // has to exist before the field has anywhere to land.
  ubpr: "no per-bone art overrides (Boneprops)",
  ussi: "no score screen (ScoreScreenIcon)",
  utaa: "no per-unit Targetart hook",
  uept: "no height sampling (elevPts)",
  ufrd: "fog radius is taken from sight, not fogRad",
  ulos: "no fat line-of-sight (fatLOS)", uver: "a map's own fileVerFlags (the table's `_V1` twin is picked at load, units.ts unitModelPath)",
  uscb: "no bull-scaling (scaleBull)",
  usew: "no selection circle on water flag", ushr: "no shadow-on-water flag",
  utcc: "no custom team colour (customTeamColor)", utco: "no team-colour override (teamColor)",
  uisz: "no swim launch/impact heights (impactSwimZ)", ulsz: "no swim launch/impact heights (launchSwimZ)",

  // Combat we do not model yet.
  // `deathType` is a two-bit field (1 = raisable, 2 = decays), and it IS the game's answer to
  // "does this leave a corpse". The sim reaches the same answer a different way — through the
  // classification (utyp, which is applied), the hero flag and the air/ground split, each with
  // its own citation in world.ts — so wiring this in means replacing that rule wholesale
  // rather than adding a field. Left for that change, not for this one.
  udu1: "dmgUp1 — every one of the 837 stock rows leaves it empty", udu2: "dmgUp2 — likewise empty on every stock row",
  umh1: "missiles always home (MissileHoming)", umh2: "missiles always home (MissileHoming)",

  // Movement / pathing we do not model yet.
  umvf: "no move floor (moveFloor)", uabr: "no AI buffer radius (buffRadius)",
  urpo: "no unit repulsion (repulse)", urpg: "no unit repulsion (repulseGroup)",
  urpp: "no unit repulsion (repulseParam)", urpr: "no unit repulsion (repulsePrio)",

  // Sound labels we do not drive yet. `usnd` (the sound SET) is applied; these four are the
  // per-type one-off labels beside it.
  ubsl: "no per-building looping sound (BuildingSoundLabel)",
  umsl: "no movement sound (MovementSoundLabel)", ursl: "no ambient random sound (RandomSoundLabel)",
  ulfi: "no looping-sound fades (LoopingSoundFadeIn)", ulfo: "no looping-sound fades (LoopingSoundFadeOut)",

  // Stats we do not model yet.
  ucbo: "no build-on-top (canBuildOn)", uibo: "no build-on-top (isBuildOn)",
  ufle: "canFlee — no creep flee behaviour (and only 2 stock rows clear it)", ufor: "no formation ranks (formation)",
  uhhb: "no hero bar hiding (hideHeroBar)", uhhd: "no hero death message (hideHeroDeathMsg)",
  uhhm: "no hero minimap glyph hiding (hideHeroMinimap)",
  unbr: "no random neutral-building rolls (nbrandom)",
  urva: "no altar revive-at list (Reviveat)",

  // Text we do not print yet.
  ides: "Description — the HUD prints Ubertip (utub), which IS applied",
  upru: "nameCount — the proper-name pool's length is taken from upro itself",
};

/** The five codes `applyMods` folds in after the loop, plus the text codes it resolves
 *  through the .wts. Listed for the coverage test — they are handled, just not in UNIT_SETTERS. */
export const UNIT_DEFERRED_FIELDS = ["uhpm", "umpm", "udef", "ua1b", "ua2b", "unam", "upro", "utip", "utpr", "uawt", "utub", "uhot", "ucun", "ucut"];

/**
 * Apply one modified object's field overrides onto a UnitDef (mutated in place).
 *
 * Two things happen after the loop rather than inside it, because both depend on values the
 * loop may still be changing and the modification ORDER is the map author's:
 *
 *  1. **The attribute fold.** UnitBalance ships a hero's level-1 stats PRECOMPUTED —
 *     `realhp` = hp + STR×25, `realm` = manaN + INT×15, `realdef` = def − 2 + AGI×0.3, and
 *     `dmgplus1` + the primary attribute — and loadUnitRegistry stores those folded values.
 *     The object editor exposes only the BASE column, so `uhpm` = 500 on a hero means 500
 *     *before* its Strength. Applying it raw is how a custom hero came out with a fraction of
 *     the hit points the map gave it; and a bare `ustr` override has to move hp and damage
 *     with it even though it names neither.
 *  2. **syncPrimaryWeapon**, which re-derives the flat attack* summary from the slots. Doing
 *     it once, HERE, is what makes a custom unit obey exactly the rules a stock one does —
 *     including "a melee slot shows no missile art", which the base row may satisfy and an
 *     override then break (`ua1w` = normal on an Archer) or the other way about.
 */
function applyMods(def: UnitDef, mods: Array<{ id: string; value: Val }>, trigStr: (v: string) => string): void {
  // What the clone's folded values already contain, before any of this object's overrides.
  const was = { str: def.strength, agi: def.agility, int: def.intelligence, primary: primaryVal(def) };
  // The RAW (un-folded) values an override states, if it states them at all.
  let rawHp: number | undefined;
  let rawMana: number | undefined;
  let rawArmor: number | undefined;
  const rawDmg: Array<number | undefined> = [undefined, undefined];

  declareSlots(def, mods);
  for (const m of mods) {
    switch (m.id) {
      case "unam": def.name = trigStr(s(m.value)); continue;
      // Proper Names (`upro` → the Profile's `Propernames`, a stringList): the pool a HERO draws
      // its given name from, which is the name the HUD and the hover label actually print for one
      // (hud.ts prefers properName over the type name). A custom hero that ships its own name —
      // WarChasers' "Snake Aes" on a Priestess of the Moon — otherwise inherits the base hero's
      // pool and rolls a Priestess name at spawn. Resolved BEFORE splitting: the whole list is one
      // TRIGSTR_ reference, so splitting first would hand the .wts a key it can't find.
      case "upro": def.properNames = idList(trigStr(s(m.value))); continue;
      case "utip": def.tip = trigStr(s(m.value)); continue;
      case "utpr": def.reviveTip = trigStr(s(m.value)); continue; // Revivetip — the altar's button title
      case "uawt": def.awakenTip = trigStr(s(m.value)); continue; // Awakentip — and the TAVERN's
      case "utub": def.description = trigStr(s(m.value)); continue;
      case "uhot": def.hotkey = (trigStr(s(m.value)).trim()[0] ?? "").toUpperCase(); continue;
      // The caster's Rank block: a name and a spell list per research level. Resolved BEFORE
      // splitting, as `upro` is — the whole list is one TRIGSTR_.
      case "ucun": def.casterUpgradeNames = casterNames(trigStr(s(m.value))); continue;
      case "ucut": def.casterUpgradeTips = casterTips(trigStr(s(m.value))); continue;
      case "uhpm": rawHp = n(m.value); continue;
      case "umpm": rawMana = n(m.value); continue;
      case "udef": rawArmor = n(m.value); continue;
      case "ua1b": rawDmg[0] = n(m.value); continue;
      case "ua2b": rawDmg[1] = n(m.value); continue;
      default: UNIT_SETTERS[m.id]?.(def, m.value);
    }
  }

  // 1. The attribute fold. A stated base is re-folded against the FINAL attributes; an
  //    unstated one keeps the clone's already-folded value and moves by the attribute delta.
  //    Non-heroes carry no attributes, so both arms collapse to "use what was stated".
  const hero = def.isHero;
  if (rawHp !== undefined) def.hitPoints = rawHp + (hero ? def.strength * gameNum("StrHitPointBonus") : 0);
  else if (hero) def.hitPoints += (def.strength - was.str) * gameNum("StrHitPointBonus");
  if (rawMana !== undefined) def.mana = rawMana + (hero ? def.intelligence * gameNum("IntManaBonus") : 0);
  else if (hero) def.mana += (def.intelligence - was.int) * gameNum("IntManaBonus");
  // Unrounded, as the SLK's own `realdef` is (units.ts): the 0.3-per-point fold leaves tenths,
  // and "Damage Reduction" is computed off them. Snapped only to clear the float noise.
  if (rawArmor !== undefined) {
    def.armor = snapArmor(rawArmor + (hero ? gameNum("AgiDefenseBase") + def.agility * gameNum("AgiDefenseBonus") : 0));
  } else if (hero) {
    def.armor = snapArmor(def.armor + (def.agility - was.agi) * gameNum("AgiDefenseBonus"));
  }
  const primary = primaryVal(def);
  def.weapons.forEach((w) => {
    const raw = rawDmg[w.slot];
    if (raw !== undefined) w.damage = raw + primary;
    else w.damage += primary - was.primary;
  });
  // …and a list a map CLEARED takes its slot away again, as "_" does in the table.
  def.weapons = def.weapons.filter((w) => w.targets.length > 0);

  // 2. The slots are settled; re-derive the flat attack* view from them.
  syncPrimaryWeapon(def);
}

/**
 * A WEAPON SLOT IS MADE BY ITS TARGETS ALLOWED, wherever that list is written. The SLK loader
 * reads it so (units.ts `weaponSlots`: a row whose `targs` is "_" declares no slot), and 250 of
 * the 837 stock rows declare none at all — every Farm, Altar and town hall. But the object editor
 * shows BOTH attacks on every unit, so a map may base its tower on a Farm and fill one in, and
 * there was no slot for those `ua1*` edits to land on: they were all dropped, and the tower came
 * up unarmed without a word. (Mini Dota's towers are `hhou` with `ua1g` "ground,structure,…,ward",
 * `uaen` 1, `ua1b` 79 and range 700, and its Castle is an `ogre`; nothing on the map ever fired.)
 *
 * So a stated list DECLARES the slot before the edits are read, whatever order the map wrote them
 * in, and the rest of the object lands on it as on any other. It comes up switched OFF — that is
 * `uaen`'s to say, and every unarmed row's own `weapsOn` is 0.
 */
function declareSlots(def: UnitDef, mods: ReadonlyArray<{ id: string; value: Val }>): void {
  for (const i of [0, 1] as const) {
    if (slot(def, i)) continue;
    const stated = mods.find((m) => m.id === (i === 0 ? "ua1g" : "ua2g"));
    if (stated && targetList(s(stated.value)).length) def.weapons.push(undeclaredSlot(i, primaryVal(def)));
  }
  def.weapons.sort((a, b) => a.slot - b.slot);
}

/** A fresh clone of a UnitDef under a new id (arrays copied so overrides don't alias). The
 *  weapon slots are OBJECTS, so they need copying one level deeper — a shallow spread would
 *  leave a custom unit retuning the stock type's attack for every other player on the map.
 *  Every array on the def is copied, including the ones only the newer setters reach
 *  (`animProps`, `upgradesUsed`, a slot's `splashTargets`): a setter that REPLACES its array
 *  is safe either way, but one that is ever changed to mutate in place would otherwise reach
 *  through into the install's own def. */
function cloneDef(base: UnitDef, id: string): UnitDef {
  return {
    ...base,
    id,
    abilities: [...base.abilities],
    heroAbilities: [...base.heroAbilities],
    classification: [...base.classification],
    properNames: [...base.properNames],
    animProps: [...base.animProps],
    attachAnimProps: [...base.attachAnimProps],
    attachLinkProps: [...base.attachLinkProps],
    upgradesUsed: [...base.upgradesUsed],
    tint: [base.tint[0], base.tint[1], base.tint[2]],
    weapons: base.weapons.map((w) => ({ ...w, targets: [...w.targets], splashTargets: [...w.splashTargets] })),
  };
}

/**
 * Load a map's war3map.w3u custom units into the registry's per-map overlay. Returns
 * how many custom types were installed. `wtsBytes` (war3map.wts) resolves TRIGSTR_
 * name references; without it names stay as their raw key.
 */
/** Build a TRIGSTR_-resolver from a map's war3map.wts bytes (identity if none). */
export function makeTrigStr(wtsBytes?: Uint8Array): (v: string) => string {
  const table = wtsBytes ? parseWts(decodeGameText(wtsBytes)) : null;
  return (v: string): string => {
    if (!table || !v.startsWith("TRIGSTR_")) return v;
    const id = parseInt(v.slice("TRIGSTR_".length), 10);
    return Number.isNaN(id) ? v : table.get(id) ?? v;
  };
}

/** The five `Misc` rows a hero TYPE's stored vitals are folded with (see the attribute fold
 *  above): hit points per strength, mana per intelligence, armour's agility base and step, and
 *  damage per point of the primary attribute. */
export interface HeroFoldConstants {
  str: number; // StrHitPointBonus
  int: number; // IntManaBonus
  agiBase: number; // AgiDefenseBase
  agi: number; // AgiDefenseBonus
  primary: number; // StrAttackBonus
}

/** The fold constants this match reads right now (gameplayConstants.ts — the map's own
 *  war3mapMisc.txt when it states them). */
export function heroFoldConstants(): HeroFoldConstants {
  return {
    str: gameNum("StrHitPointBonus"),
    int: gameNum("IntManaBonus"),
    agiBase: gameNum("AgiDefenseBase"),
    agi: gameNum("AgiDefenseBonus"),
    primary: gameNum("StrAttackBonus"),
  };
}

/**
 * Re-fold every HERO type's stored vitals for a map that changes the attribute constants
 * (war3mapMisc.txt — docs/map-compatibility.md pass 11).
 *
 * A hero type carries its vitals ALREADY FOLDED (units.ts reads `realHP`/`realM`/`realdef`,
 * and the fold above keeps them so), and the sim adds only the attributes gained since spawn on
 * top (recomputeStats). So a map lowering `StrHitPointBonus` 25 → 15 — Angel Arena, Balanced
 * Hero Survival and six more do — moved only the strength a hero gains later, while the game's
 * own formula is base + strength × the bonus for ALL of it. The difference is applied here, per
 * type, into the registry's per-map overlay, which `clearCustom` already takes down with the map.
 * Returns how many types moved.
 */
export function refoldHeroConstants(registry: UnitRegistry, from: HeroFoldConstants, to: HeroFoldConstants): number {
  const d = { str: to.str - from.str, int: to.int - from.int, agiBase: to.agiBase - from.agiBase, agi: to.agi - from.agi, primary: to.primary - from.primary };
  if (!d.str && !d.int && !d.agiBase && !d.agi && !d.primary) return 0;
  let n = 0;
  for (const def of registry.all()) {
    if (!def.isHero) continue;
    const next = cloneDef(def, def.id);
    next.hitPoints = def.hitPoints + def.strength * d.str;
    next.mana = def.mana + def.intelligence * d.int;
    next.armor = snapArmor(def.armor + d.agiBase + def.agility * d.agi);
    const primary = primaryVal(def);
    for (const w of next.weapons) w.damage += primary * d.primary;
    syncPrimaryWeapon(next);
    registry.setCustom(def.id, next);
    n++;
  }
  return n;
}

/**
 * How an object file is laid on. A map's `war3map.w3*` starts every object from the INSTALL's
 * row; its `war3mapSkin.w3*` twin — what a 1.33+ editor writes, and what a map saved by one
 * ships (Test of Balance: skin files for units, abilities, items, destructables and doodads) —
 * is the SECOND half of the same objects. The editor split each object's fields in two when
 * skins arrived: the gameplay columns stay in `war3map.w3*`, and the ART and the WORDS (model,
 * icon, name, tooltips, sounds, scale — `umdl`/`uico`/`unam`/`utub`/`usnd`/`usca` …) moved to
 * the skin file, same object ids, same field codes. So a skin pass starts each object from the
 * row the main file already built (`skin: true`), never from the install's, or it would throw
 * the gameplay half away. Without it, every custom unit on such a map wore its BASE type's
 * model and name: Test of Balance's hero pillar was a Marketplace and its invisible
 * hero-pickers were Peasants.
 */
export interface ObjectLayer {
  skin?: boolean;
  /** A CUSTOM CAMPAIGN's chapter (data/customCampaigns.ts): the map's object data lies OVER the
   *  campaign's `war3campaign.w3*`, so a stock type the chapter retunes starts from the row the
   *  campaign already made (Demo03's `nmsc` changes its abilities and keeps the campaign's Murloc
   *  model) instead of from the install's. A CUSTOM id the campaign already made is the same:
   *  the chapter's entry is laid over the campaign's row, never rebuilt from its install base.
   *  "WarCraft: The Beginning"'s Act I Chapter One declares its Khadgar (`H602`, on `Hjai`) in
   *  its own war3map.w3u with no field changed at all; rebuilt from Jaina, the hero wore her
   *  model, portrait, name and spells instead of the campaign's young Khadgar. */
  over?: boolean;
}

export function applyMapUnitData(registry: UnitRegistry, w3uBytes: Uint8Array, wtsBytes?: Uint8Array, layer: ObjectLayer = {}): number {
  const trigStr = makeTrigStr(wtsBytes);

  const w3u = new War3MapW3u();
  w3u.load(w3uBytes);
  let count = 0;

  // Custom table: NEW unit ids, each based on (oldId) an existing type.
  for (const obj of w3u.customTable.objects) {
    const base = (layer.skin || layer.over ? registry.get(obj.newId) : undefined) ?? registry.base(obj.oldId) ?? registry.get(obj.oldId);
    if (!base) continue; // base type unknown (chained custom / non-unit) — skip, don't crash
    const def = cloneDef(base, obj.newId);
    // …and remembers what it was made from (UnitDef.baseId) — a skin layer's row is already the
    // custom one and keeps the root it carries.
    def.baseId = base.baseId ?? (base.id === obj.newId ? undefined : base.id);
    // …and is a hero by its OWN id's first letter, not by its base's (heroUnitId — fact 69). A
    // row that becomes one starts at level 1, as every hero row does (`ulev` leaves it there).
    if (!layer.skin) {
      const hero = heroUnitId(obj.newId);
      if (hero && !def.isHero) def.level = 1;
      def.isHero = hero;
    }
    applyMods(def, obj.modifications, trigStr);
    registry.setCustom(obj.newId, def);
    count++;
  }
  // Original table: field overrides applied to a base-game type in-place (overlay it).
  for (const obj of w3u.originalTable.objects) {
    const base = layer.skin || layer.over ? registry.get(obj.oldId) : registry.base(obj.oldId);
    if (!base) continue;
    const def = cloneDef(base, obj.oldId);
    applyMods(def, obj.modifications, trigStr);
    registry.setCustom(obj.oldId, def);
    count++;
  }
  return count;
}

// --- custom abilities (war3map.w3a) --------------------------------------------
//
// Abilities are level-indexed (a field has a value per rank) and their DataA..DataI
// columns use PER-ABILITY field codes (Holy Light's heal amount is `Hhb1`, Critical
// Strike's chance is `Ocr1`), so — unlike units — we can't hard-map codes. Instead we
// route every override through Units\AbilityMetaData.slk: its `field` column names the
// target (`Area`, `Cool`, `Data`, …) and `data` gives the DataA..I slot (1–9). The
// modification's `levelOrVariation` is the rank (0 = level-independent).

interface AbilMod { id: string; levelOrVariation: number; value: Val }

const emptyLevel = emptyAbilityLevel; // the canonical blank rank — see src/data/abilities.ts
const cloneLevel = (l: AbilityLevel): AbilityLevel => ({ ...l, data: [...l.data], dataStr: [...l.dataStr], buffs: [...l.buffs] });

/** A deep copy of an ability row — what a unit's or an item's OWN ability becomes the first time a
 *  script writes one of its fields (SimWorld.ownAbilityDef). */
export function cloneAbilityDef(base: AbilityDef): AbilityDef {
  return cloneAbility(base, base.id);
}

/**
 * A script's write of ONE ability field — `BlzSetAbilityIntegerLevelField(ability,
 * ABILITY_ILF_ATTACK_BONUS, 0, 9)` — onto a row. The field is named by its `AbilityMetaData.slk`
 * id (`Iatt`), which is how the World Editor names it in a w3a too, so this is the SAME routing a
 * map's object-editor edit takes (applyAbilityMods) and the two can never mean different
 * things. `level` is 1-based (the caller has already applied the map's index base); a field that
 * is not per level ignores it. False for an id the meta file does not have.
 */
/** Whether an ability HAS this field at all. A `Data` column means something different on every
 *  ability class (`DataA` is Transmute's "Gold Cost Factor" and Channel's "Follow Through Time"),
 *  so `Units\AbilityMetaData.slk` names the abilities each field id belongs to in `useSpecific`
 *  (and the ones it does not in `notSpecific`); a field id with neither applies to every ability
 *  (`amcs`, `acdn`). The engine answers a field the ability does not have with nothing — Test of
 *  Faith Reborn sets `ABILITY_RLF_GOLD_COST_FACTOR` (`Ntm1`, `useSpecific = ANtm`) on every one of
 *  its Sacred Pillar's CHANNEL buttons, and routed blindly the 225 became a 225-second follow
 *  through and the lumber factor's 75 a target type, so no button could be pressed. Matched on the
 *  base code OR the row id, since the lists name both (`Iatt` lists `AIat` and its item twins),
 *  OR, for a map's own ability, the stock row it was made from: `Impg` "Mana Points Gained" lists
 *  the rows `AIm1,AIm2,AImr` and not their code `AIma`, so Test of Balance's Acorn (`A0OJ`, made
 *  from `AIm2`) answered to neither name and the script's 150 a charge was thrown away. */
function fieldBelongsTo(def: AbilityDef, metaId: string, meta: MappedData): boolean {
  const row = meta.getRow(metaId) as { string(k: string): string | undefined } | undefined;
  const list = (k: string) => (row?.string(k) ?? "").split(",").map((x) => x.trim().toLowerCase()).filter((x) => x && x !== "_");
  const mine = (ids: string[]) => ids.includes(def.code.toLowerCase()) || ids.includes(def.id.toLowerCase()) || (!!def.baseId && ids.includes(def.baseId.toLowerCase()));
  const only = list("useSpecific");
  if (only.length && !mine(only)) return false;
  return !mine(list("notSpecific"));
}

export function writeAbilityField(def: AbilityDef, metaId: string, level: number, value: string | number, meta: MappedData): boolean {
  if (!meta.getRow(metaId) || !fieldBelongsTo(def, metaId, meta)) return false;
  applyAbilityMods(def, [{ id: metaId, levelOrVariation: Math.max(1, level), value }], meta, (v) => v);
  return true;
}

/** The read half of `writeAbilityField` — the value a row holds for one metadata field id, or
 *  undefined for a field the row does not model (the same set applyAbilityMods routes). */
export function readAbilityField(def: AbilityDef, metaId: string, level: number, meta: MappedData): number | string | boolean | undefined {
  const row = meta.getRow(metaId) as { string(k: string): string | undefined } | undefined;
  if (!row || !fieldBelongsTo(def, metaId, meta)) return undefined;
  const lvl = def.levelData[Math.min(Math.max(1, level), def.levelData.length) - 1];
  const at = Math.max(0, level - 1);
  switch ((row.string("field") ?? "").toLowerCase()) {
    case "name": return def.name;
    case "art": return def.icon;
    case "hero": return def.isHero;
    case "item": return def.isItem;
    case "levels": return def.levels;
    case "reqlevel": return def.reqLevel;
    case "levelskip": return def.levelSkip;
    case "priority": return def.stealPriority ?? 0;
    case "checkdep": return def.checkDep ?? true;
    case "hotkey": return def.hotkey;
    case "researchtip": return def.researchTip;
    case "researchubertip": return def.researchUberTip;
    case "tip": return def.tips[at] ?? def.tips[def.tips.length - 1] ?? "";
    case "ubertip": return def.uberTips[at] ?? def.uberTips[def.uberTips.length - 1] ?? "";
    case "area": return lvl?.area;
    case "cool": return lvl?.cooldown;
    case "cost": return lvl?.cost;
    case "dur": return lvl?.duration;
    case "herodur": return lvl?.heroDuration;
    case "rng": return lvl?.castRange;
    case "cast": return lvl?.castTime;
    case "unitid": return lvl?.summon;
    case "buffid": return lvl?.buffs.join(",");
    case "data": {
      const slot = parseInt(row.string("data") ?? "0", 10) - 1;
      if (!lvl || slot < 0) return undefined;
      const v = lvl.data[slot];
      return v === undefined || Number.isNaN(v) ? lvl.dataStr[slot] ?? 0 : v;
    }
    default: return undefined;
  }
}

function cloneAbility(base: AbilityDef, id: string): AbilityDef {
  return {
    ...base, id,
    levelData: base.levelData.map(cloneLevel),
    tips: [...base.tips], uberTips: [...base.uberTips], targetFlags: [...base.targetFlags], animNames: [...base.animNames],
    lightning: [...base.lightning],
    buffFx: base.buffFx.map((f) => ({ ...f, attach: [...f.attach] })),
  };
}

/**
 * Apply one custom ability's modifications, routed through AbilityMetaData.
 *
 * This is the translator that lets a map build a spell out of another one without the engine
 * knowing the spell: the clone keeps its base `code` (so the base ability's BEHAVIOUR runs) and
 * every column the map changed lands on the same `AbilityDef` field the SLK loader fills
 * (data/abilities.ts). So a field the loader reads and this does not is a map edit the engine
 * silently throws away — and that is exactly how Extreme Candy War's "Summon Void Walker" summoned
 * a Water Elemental: it is the stock `AHwe` with `Hwe1` "Summoned Unit Type" = `nvdw`, and the
 * `UnitID` field it names was not routed, so the clone went on summoning the base `hwat`.
 *
 * Two rules keep it whole:
 *
 *  · The meta `field` column is matched CASE-INSENSITIVELY. The meta file and the SLK files spell
 *    the same column differently (`EffectArt` / `Effectart`, `Effectsound` / `EffectSound`,
 *    `CasterArt` / `Casterart`), and a case-sensitive switch dropped every one it spelled the
 *    other way.
 *  · Every field the loader reads is routed here too: the summon (`UnitID`), the buffs
 *    (`BuffID`, with the buff's art re-resolved), level gates, button and learn positions, the
 *    Research/Un- tooltips and hotkeys, orders, lightning, animation names and attachment points.
 *    What is left in `default` has no `AbilityDef` field at all (editor suffix, race);
 *    requirements are the tech graph's (applyMapTechData).
 */
function applyAbilityMods(def: AbilityDef, mods: AbilMod[], meta: MappedData, trigStr: (v: string) => string, registry?: AbilityRegistry): void {
  // Grow levelData to cover the highest rank any override touches (+ an `alev` bump).
  let maxLevel = def.levels;
  for (const m of mods) {
    maxLevel = Math.max(maxLevel, m.levelOrVariation);
    if (m.id === "alev") maxLevel = Math.max(maxLevel, n(m.value));
  }
  while (def.levelData.length < maxLevel) def.levelData.push(cloneLevel(def.levelData[def.levelData.length - 1] ?? emptyLevel()));
  if (maxLevel > def.levels) def.levels = maxLevel;

  const list = (v: Val, lower: boolean): string[] =>
    s(v).split(",").map((x) => (lower ? x.trim().toLowerCase() : x.trim())).filter((x) => x && x !== "_" && x !== "-");
  let buffsChanged = false;
  let effectChanged = false;
  for (const m of mods) {
    const row = meta.getRow(m.id) as { string(k: string): string | undefined } | undefined;
    if (!row) continue;
    const field = (row.string("field") ?? "").toLowerCase();
    const lvl = def.levelData[Math.max(0, m.levelOrVariation - 1)];
    switch (field) {
      // Level-independent.
      case "name": def.name = trigStr(s(m.value)); break;
      case "art": def.icon = s(m.value).replace(/\//g, "\\"); break;
      case "unart": def.unIcon = s(m.value).replace(/\//g, "\\"); break;
      case "researchart": def.researchIcon = s(m.value).replace(/\//g, "\\"); break;
      case "hero": def.isHero = n(m.value) === 1; def.research = def.isHero; break;
      case "item": def.isItem = n(m.value) === 1; break;
      case "levels": def.levels = n(m.value); break;
      case "reqlevel": def.reqLevel = n(m.value); break;
      case "levelskip": def.levelSkip = n(m.value); break;
      case "priority": def.stealPriority = n(m.value); break;
      case "checkdep": def.checkDep = n(m.value) !== 0; break; // `achd` — see AbilityDef.checkDep
      // A hotkey is a STRING field like any tip, so the World Editor stores it the same way: as a
      // TRIGSTR key into war3map.wts. Extreme Candy War's Concussive Shot and Wing Clip write
      // `ahky` = "TRIGSTR_1737" / "TRIGSTR_2047" ("C" / "W"), and taking the first letter of the
      // KEY bound both buttons to "T". Resolve first, then take the letter.
      case "hotkey": def.hotkey = (trigStr(s(m.value)).trim()[0] ?? "").toUpperCase(); break;
      case "researchhotkey": def.researchHotkey = (trigStr(s(m.value)).trim()[0] ?? "").toUpperCase(); break;
      case "unhotkey": def.unHotkey = (trigStr(s(m.value)).trim()[0] ?? "").toUpperCase(); break;
      // Buttonpos is TWO codes writing one field name (x, then y), so these go by code.
      case "buttonpos": if (m.id === "abpx") def.buttonX = n(m.value); else def.buttonY = n(m.value); break;
      case "researchbuttonpos": if (m.id === "arpx") def.learnX = n(m.value); else def.learnY = n(m.value); break;
      case "unbuttonpos": if (m.id === "aubx") def.unButtonX = n(m.value); else def.unButtonY = n(m.value); break;
      case "researchtip": def.researchTip = trigStr(s(m.value)); break;
      case "researchubertip": def.researchUberTip = trigStr(s(m.value)); break;
      case "untip": def.unTip = trigStr(s(m.value)); break;
      case "unubertip": def.unUberTip = trigStr(s(m.value)); break;
      case "missileart": def.missileArt = mdlPath(s(m.value)); break;
      case "missilespeed": def.missileSpeed = n(m.value); break;
      case "missilearc": def.missileArc = n(m.value); break; // `amac` — see AbilityDef.missileArc
      case "casterart": def.casterArt = mdlPath(s(m.value)); break;
      case "targetart":
        def.targetArts = list(m.value, false).map(mdlPath);
        def.targetArt = def.targetArts[0] ?? "";
        break;
      case "specialart": def.specialArt = mdlPath(s(m.value)); break;
      case "effectart": def.effectArt = mdlPath(s(m.value)); break;
      case "areaeffectart": def.areaArt = mdlPath(s(m.value)); break;
      case "effectsound": def.effectSound = s(m.value).trim(); break; // a SLK label, not a path
      case "effectsoundlooped": def.effectSoundLooped = s(m.value).trim(); break;
      case "casterattach": def.casterAttach = list(m.value, true); break;
      case "targetattach":
        def.targetAttach = list(m.value, true);
        def.targetAttaches = Object.assign([...(def.targetAttaches ?? [])], { 0: def.targetAttach });
        break;
      // Model i's spec (AbilityDef.targetAttaches). Copied, never written into: the array is the
      // base row's until this map edits it.
      case "targetattach1": case "targetattach2": case "targetattach3": case "targetattach4": case "targetattach5":
        def.targetAttaches = Object.assign([...(def.targetAttaches ?? [])], { [Number(field.slice(-1))]: list(m.value, true) });
        break;
      case "specialattach": def.specialAttach = list(m.value, true); break;
      case "lightningeffect": def.lightning = list(m.value, false).map((x) => x.toUpperCase()); break;
      case "animnames": def.animNames = list(m.value, true); break;
      // `Order` / `Orderon` / `Orderoff` / `Unorder` are NOT the map's to change: "a copied ability is
      // ordered by its base's order, the copy's Order String field is ignored: a Heal copy with
      // "mend" takes "heal" and refuses "mend"" (Hive "Game & Editor — Facts Megathread" fact 49,
      // in the 108-fact numbering of 2026-12-19, measured on Reforged 3.0.1). Channel's own order is
      // a DATA field (`Ncl6`, data/abilities.ts) and is read.
      case "order": case "orderon": case "orderoff": case "unorder": break;
      // `targs` is per level in the file and one list on the def; the World Editor writes the
      // LONG vocabulary (`enemies`), folded here to the one the engine reads.
      case "targs": def.targetFlags = normalizeTargetFlags(s(m.value)); break;
      // Per-level.
      case "area": if (lvl) lvl.area = n(m.value); break;
      case "cool": if (lvl) lvl.cooldown = n(m.value); break;
      case "cost": if (lvl) lvl.cost = n(m.value); break;
      case "dur": if (lvl) lvl.duration = n(m.value); break;
      case "herodur": if (lvl) lvl.heroDuration = n(m.value); break;
      case "rng": if (lvl) lvl.castRange = n(m.value); break;
      case "cast": if (lvl) lvl.castTime = n(m.value); break;
      // The SUMMONED UNIT — Water Elemental's `Hwe1`, a Feral Spirit's `Osf1`, every "Summoned Unit
      // Type" column in the meta file names this one field.
      case "unitid": if (lvl) lvl.summon = s(m.value).trim(); break;
      case "efctid": if (m.levelOrVariation <= 1) { def.effectId = effectIdOf(s(m.value)); effectChanged = true; } break;
      case "buffid": if (lvl) { lvl.buffs = list(m.value, false); buffsChanged = true; } break;
      case "tip": def.tips[Math.max(0, m.levelOrVariation - 1)] = trigStr(s(m.value)); break;
      case "ubertip": def.uberTips[Math.max(0, m.levelOrVariation - 1)] = trigStr(s(m.value)); break;
      case "data": {
        // DataA..DataI slot from the meta `data` column (1–9). Behaviour (Holy Light's
        // heal, Critical Strike's chance) reads these off `code`, which the clone kept. A
        // column can hold a STRING (a unit list, an order id), which goes on `dataStr`.
        const slot = parseInt(row.string("data") ?? "0", 10) - 1;
        if (!lvl || slot < 0 || slot >= lvl.data.length) break;
        if (typeof m.value === "string") {
          lvl.dataStr[slot] = m.value;
          const num = Number(m.value);
          if (m.value.trim() !== "" && Number.isFinite(num)) lvl.data[slot] = num;
        } else lvl.data[slot] = n(m.value);
        break;
      }
      default: break; // no AbilityDef field (editor suffix, race, …)
    }
  }
  // A new buff brings its own worn art — re-read off the registry's buff rows (the map's own
  // `B00x` from war3map.w3h included, which is loaded first), and only when the registry knows
  // the buff: an unknown id keeps the base ability's art rather than wearing nothing.
  const firstBuff = def.levelData[0]?.buffs[0];
  const source = buffsChanged && registry && firstBuff ? registry.buffSource(firstBuff) : undefined;
  if (source) reReadAbilityBuffArt(def, source);
  const effect = effectChanged && registry ? registry.buffSource(def.effectId) : undefined;
  if (effect) reReadAbilityEffectArt(def, effect);
}

/**
 * Load a map's war3map.w3a custom abilities into the registry overlay. Returns how
 * many were installed. `metaBytes` = the install's Units\AbilityMetaData.slk (routes
 * each 4-char field code to its column/data slot); without it nothing can be applied.
 */
export function applyMapAbilityData(registry: AbilityRegistry, w3aBytes: Uint8Array, metaBytes: Uint8Array, wtsBytes?: Uint8Array, layer: ObjectLayer = {}): number {
  const meta = new MappedData(decodeGameText(metaBytes));
  const trigStr = makeTrigStr(wtsBytes);
  const w3a = new War3MapW3d();
  w3a.load(w3aBytes);
  let count = 0;

  for (const obj of w3a.customTable.objects) {
    const base = (layer.skin || layer.over ? registry.get(obj.newId) : undefined) ?? registry.base(obj.oldId) ?? registry.get(obj.oldId);
    if (!base) continue; // base ability unknown — skip (the clone would have no `code`)
    const def = cloneAbility(base, obj.newId);
    // …and remembers the row it was made from (AbilityDef.baseId) — a skin layer's row is already
    // the custom one and keeps the root it carries.
    def.baseId = base.baseId ?? (base.id === obj.newId ? undefined : base.id);
    applyAbilityMods(def, obj.modifications as AbilMod[], meta, trigStr, registry);
    shapeRow(def); // Channel's aim and button, a spellbook's contents: the row's own (data/abilities.ts)
    registry.setCustom(obj.newId, def);
    count++;
  }
  for (const obj of w3a.originalTable.objects) {
    const base = layer.skin || layer.over ? registry.get(obj.oldId) : registry.base(obj.oldId);
    if (!base) continue;
    const def = cloneAbility(base, obj.oldId);
    applyAbilityMods(def, obj.modifications as AbilMod[], meta, trigStr, registry);
    shapeRow(def); // Channel's aim and button, a spellbook's contents: the row's own (data/abilities.ts)
    registry.setCustom(obj.oldId, def);
    count++;
  }
  return count;
}

// --- custom buffs (war3map.w3h) -------------------------------------------------
//
// The last of the object files. A buff is a ROW and nothing else — its icon, name, tooltip, the
// models it hangs on its holder, its end-of-buff effect and its looping sound, all of it in the
// `[B….]` sections of the AbilityFunc/AbilityStrings files — so a map's `B00x` (and its edits of
// a stock buff) are those same columns, routed by `Units\AbilityBuffMetaData.slk`: `ftip` is
// `Bufftip`, `fart` is `Buffart`, `ftat` is `TargetArt`, `fta0`..`fta5` the attach points…
// (the meta's own `field` column). Read the way the install's buffs are (`buffDefOf`), over the
// install's rows, so a field the map did not touch is the base buff's.
//
// The flat object format, like units and items (a buff has no levels). Unread, a map's own buff
// wore its BASE's art and words: a custom Bloodlust-based `B000` on a Footman showed the
// Bloodlust hands and the "Bloodlust" status icon, whatever the map had drawn for it.

/** A buff row with the map's fields laid over it: the map's value where it set one, else the
 *  install's. Keys are matched case-insensitively, as `MappedDataRow` matches them. */
function overlayRow(base: BuffSource["f"], over: Map<string, string>): NonNullable<BuffSource["f"]> {
  return { string: (key: string) => over.get(key.toLowerCase()) ?? base?.string(key) };
}

/**
 * Load a map's war3map.w3h buffs into the registry overlay, and re-dress every ability whose
 * buff the map changed. Returns how many buffs were installed. `metaBytes` = the install's
 * `Units\AbilityBuffMetaData.slk`.
 */
export function applyMapBuffData(registry: AbilityRegistry, w3hBytes: Uint8Array, metaBytes: Uint8Array, wtsBytes?: Uint8Array, layer: ObjectLayer = {}): number {
  const meta = new MappedData(decodeGameText(metaBytes));
  const trigStr = makeTrigStr(wtsBytes);
  const w3h = new War3MapW3u(); // flat, like units and items
  w3h.load(w3hBytes);
  const changed = new Set<string>();
  const install = (id: string, base: BuffSource | undefined, mods: AbilMod[]): void => {
    const over = new Map<string, string>();
    for (const m of mods) {
      const field = meta.getRow(m.id)?.string("field");
      if (!field) continue;
      // Every text and art field may be a TRIGSTR_ like any tooltip; a number is kept as written.
      over.set(field.toLowerCase(), typeof m.value === "string" ? trigStr(m.value) : s(m.value));
    }
    registry.setCustomBuff(id, {
      f: overlayRow(base?.f, over),
      s: overlayRow(base?.s, over),
      // The install's unquoted-tooltip quirk is the install's: a tooltip the map wrote is whole.
      bareTip: over.has("buffubertip") ? false : (base?.bareTip ?? false),
    });
    changed.add(id.toLowerCase());
  };
  for (const obj of w3h.customTable.objects) {
    const base = (layer.skin || layer.over ? registry.buffSource(obj.newId) : undefined) ?? registry.baseBuffSource(obj.oldId);
    install(obj.newId, base, obj.modifications as AbilMod[]);
  }
  for (const obj of w3h.originalTable.objects) {
    const base = layer.skin || layer.over ? registry.buffSource(obj.oldId) : registry.baseBuffSource(obj.oldId);
    install(obj.oldId, base, obj.modifications as AbilMod[]);
  }
  rebuffAbilities(registry, changed);
  return changed.size;
}

/**
 * Re-read the buff art of every ability whose FIRST buff is one of `buffIds` (lower-cased), and
 * the effect-object art of every ability whose `EfctID` is one — war3map.w3h holds both kinds.
 * (Founders of the North turns Sentinel's `[XEsn]` owl into a log that marks a chopped tree.)
 * An ability's worn models are read off its buff once, when the ability is built
 * (`AbilityDef.buffFx`) — so a map that re-dresses a STOCK buff, or a custom ability built
 * before its custom buff was known, would go on wearing the old art. A stock ability is
 * re-dressed through a copy in the map's overlay, never in place: the install's defs outlive
 * the map. Run after war3map.w3a as well, which may point an ability at a map buff.
 */
export function rebuffAbilities(registry: AbilityRegistry, buffIds: ReadonlySet<string>): number {
  if (!buffIds.size) return 0;
  let count = 0;
  for (const def of registry.all()) {
    const first = def.levelData[0]?.buffs[0]?.toLowerCase();
    const source = first && buffIds.has(first) ? registry.buffSource(first) : undefined;
    const effect = def.effectId && buffIds.has(def.effectId.toLowerCase()) ? registry.buffSource(def.effectId) : undefined;
    if (!source && !effect) continue;
    const own = registry.get(def.id) !== registry.base(def.id) ? def : cloneAbilityDef(def);
    if (source) reReadAbilityBuffArt(own, source);
    if (effect) reReadAbilityEffectArt(own, effect);
    if (own !== def) registry.setCustom(def.id, own);
    count++;
  }
  return count;
}

// --- custom upgrades (war3map.w3q) ----------------------------------------------
//
// Same shape as abilities: level-indexed (an upgrade renames and re-prices itself per rank),
// so it uses the same War3MapW3d parser and the same "route the 4-char code through the game's
// own MetaData SLK" trick — here Units\UpgradeMetaData.slk, whose `field` column names the
// UpgradeData column each code writes (`gglb` → goldbase, `gef1` → effect1). Its `repeat`
// column says which fields are per-LEVEL (Name/Tip/Ubertip/Hotkey/Art/Requires) and which are
// flat; `levelOrVariation` on the modification carries the rank (0 = level-independent).
//
// NOT applied HERE: `Requires`/`Requiresamount`. Prerequisites are not an UpgradeDef field at
// all — they live in the tech GRAPH, so `greq`/`grqc` are picked up by applyMapTechData at the
// bottom of this file, which reads the same .w3q. Costs, levels, names and EFFECTS land here.

const UPGRADE_SETTERS: Record<string, (d: UpgradeDef, v: Val) => void> = {
  grac: (d, v) => { d.race = s(v); },
  gcls: (d, v) => { d.className = s(v); },
  glvl: (d, v) => { d.maxLevel = Math.max(1, n(v)); },
  gglb: (d, v) => { d.goldBase = n(v); },
  gglm: (d, v) => { d.goldMod = n(v); },
  glmb: (d, v) => { d.lumberBase = n(v); },
  glmm: (d, v) => { d.lumberMod = n(v); },
  gtib: (d, v) => { d.timeBase = n(v); },
  gtim: (d, v) => { d.timeMod = n(v); },
  // Buttonpos is TWO codes writing one field name, so these can only be told apart by code.
  gbpx: (d, v) => { d.buttonX = n(v); },
  gbpy: (d, v) => { d.buttonY = n(v); },
};

/** An upgrade's up-to-4 effect slots (`effect1..4` + `base`/`mod`/`code`), by field code. */
function applyEffectMod(def: UpgradeDef, field: string, value: Val): boolean {
  const m = /^(effect|base|mod|code)([1-4])$/.exec(field);
  if (!m) return false;
  // Address the effect by its SLOT, not by its position in the array: the loader skips empty
  // slots, so effects[0] is not necessarily effect1 — and the slot is what a tooltip's
  // "<Rhan,base1>" names (src/data/tipRefs.ts).
  const slot = parseInt(m[2], 10);
  let e = def.effects.find((x) => x.slot === slot);
  if (!e) {
    e = { slot, effect: "", base: 0, mod: 0, code: "" };
    def.effects.push(e);
  }
  if (m[1] === "effect") e.effect = s(value);
  else if (m[1] === "base") e.base = n(value);
  else if (m[1] === "mod") e.mod = n(value);
  else e.code = s(value);
  return true;
}

/** A per-level string list (names/tips/icons/hotkeys), grown to fit the rank being set. */
function setLevel(list: string[], level: number, value: string): void {
  const i = Math.max(0, level - 1);
  while (list.length <= i) list.push(list[list.length - 1] ?? "");
  list[i] = value;
}

function cloneUpgrade(base: UpgradeDef, id: string): UpgradeDef {
  return {
    ...base, id,
    effects: base.effects.map((e) => ({ ...e })),
    names: [...base.names], tips: [...base.tips], uberTips: [...base.uberTips],
    hotkeys: [...base.hotkeys], icons: [...base.icons],
  };
}

function applyUpgradeMods(def: UpgradeDef, mods: AbilMod[], meta: MappedData, trigStr: (v: string) => string): void {
  for (const m of mods) {
    const row = meta.getRow(m.id) as { string(k: string): string | undefined } | undefined;
    if (!row) continue;
    const field = row.string("field") ?? "";
    const lvl = Math.max(1, m.levelOrVariation);
    if (UPGRADE_SETTERS[m.id]) { UPGRADE_SETTERS[m.id](def, m.value); continue; }
    if (applyEffectMod(def, field, m.value)) continue;
    switch (field) {
      case "Name": setLevel(def.names, lvl, trigStr(s(m.value))); break;
      case "Tip": setLevel(def.tips, lvl, trigStr(s(m.value))); break;
      case "Ubertip": setLevel(def.uberTips, lvl, trigStr(s(m.value))); break;
      case "Hotkey": setLevel(def.hotkeys, lvl, trigStr(s(m.value))); break;
      case "Art": setLevel(def.icons, lvl, s(m.value).replace(/\//g, "\\")); break;
      default: break; // Requires/Requiresamount (see above), EditorSuffix, inherit, global
    }
  }
}

/**
 * Load a map's war3map.w3q custom upgrades into the registry overlay. Returns how many were
 * installed. `metaBytes` = the install's Units\UpgradeMetaData.slk, which routes each 4-char
 * field code to its UpgradeData column; without it nothing can be applied.
 */
export function applyMapUpgradeData(registry: UpgradeRegistry, w3qBytes: Uint8Array, metaBytes: Uint8Array, wtsBytes?: Uint8Array, layer: ObjectLayer = {}): number {
  const meta = new MappedData(decodeGameText(metaBytes));
  const trigStr = makeTrigStr(wtsBytes);
  const w3q = new War3MapW3d(); // level-indexed, like abilities
  w3q.load(w3qBytes);
  let count = 0;

  for (const obj of w3q.customTable.objects) {
    const base = (layer.skin || layer.over ? registry.get(obj.newId) : undefined) ?? registry.base(obj.oldId) ?? registry.get(obj.oldId);
    if (!base) continue;
    const def = cloneUpgrade(base, obj.newId);
    applyUpgradeMods(def, obj.modifications as AbilMod[], meta, trigStr);
    registry.setCustom(obj.newId, def);
    count++;
  }
  for (const obj of w3q.originalTable.objects) {
    const base = layer.skin || layer.over ? registry.get(obj.oldId) : registry.base(obj.oldId);
    if (!base) continue;
    const def = cloneUpgrade(base, obj.oldId);
    applyUpgradeMods(def, obj.modifications as AbilMod[], meta, trigStr);
    registry.setCustom(obj.oldId, def);
    count++;
  }
  return count;
}

// --- custom items (war3map.w3t) -------------------------------------------------
//
// Items are flat (no level data — the War3MapW3u parser, like units) and have no
// separate MetaData SLK, so — as with units — we map the 4-char field codes to
// ItemDef fields directly. An item's *behaviour* rides on the abilities it carries
// (`iabi` → abilList), dispatched off the base ability `code` in the sim, so the
// crucial fields are the ability list, class, name, and cost.

const bool = (v: Val): boolean => n(v) === 1;

const ITEM_SETTERS: Record<string, (d: ItemDef, v: Val) => void> = {
  iico: (d, v) => { d.icon = s(v).replace(/\//g, "\\"); },
  ifil: (d, v) => { d.model = normModel(s(v)); },
  isca: (d, v) => { d.scale = n(v); },
  igol: (d, v) => { d.gold = n(v); },
  ilum: (d, v) => { d.lumber = n(v); },
  ilev: (d, v) => { d.level = n(v); },
  icla: (d, v) => { d.classType = s(v); },
  iabi: (d, v) => { d.abilities = s(v).split(",").map((x) => x.trim()).filter((x) => x && x !== "_" && x !== "-"); },
  iuse: (d, v) => { d.charges = n(v); },
  icid: (d, v) => { d.cooldownGroup = s(v); },
  iicd: (d, v) => { d.ignoreCooldown = bool(v); }, // "Ignore Cooldown" — see ItemDef.ignoreCooldown
  iusa: (d, v) => { d.usable = bool(v); },
  iper: (d, v) => { d.perishable = bool(v); },
  ipow: (d, v) => { d.powerup = bool(v); },
  // Two codes, two columns (Units\UnitMetaData.slk): `idrp` is `drop` — "Dropped When Carrier
  // Dies" — and `idro` is `droppable`. `idrp` used to be routed onto `droppable`, so a map that
  // ticked "drop on death" made the item undroppable instead and never touched `idro` at all.
  idrp: (d, v) => { d.dropOnDeath = bool(v); },
  idro: (d, v) => { d.droppable = bool(v); },
  isel: (d, v) => { d.sellable = bool(v); }, // "can be sold by a shop" (JASS IsItemSellable)
  ipaw: (d, v) => { d.pawnable = bool(v); },
  iprn: (d, v) => { d.pickRandom = bool(v); },
  ihtp: (d, v) => { d.maxHp = n(v); },
  // The item's shop SHELF (ItemData stockMax/stockRegen/stockStart) — the unit twin of
  // `usma`/`usrg`/`usst` above. These are the codes the ITEM editor writes; a map that stocks
  // its own shop sets all three (the tester map sets `istr` on 273 items).
  isto: (d, v) => { d.stockMax = n(v); },
  istr: (d, v) => { d.stockRegen = n(v); },
  isst: (d, v) => { d.stockStart = n(v); },
  // "Stats - Max Stacks" (Units\\UnitMetaData.slk `ista` → `stackMax`, a 1.31 field): the one
  // thing that makes an item STACK. Unrouted, every "Stackable" item of a later-format map took
  // a slot of its own (ItemDef.stackMax).
  ista: (d, v) => { d.stackMax = n(v); },
};

function cloneItem(base: ItemDef, id: string): ItemDef {
  return { ...base, id, abilities: [...base.abilities] };
}

/**
 * Load a map's custom items into the registry overlay. Returns how many were installed.
 * `wtsBytes` resolves TRIGSTR_ name/tooltip refs.
 *
 * `bytes` is war3map.w3t — or war3map.w3u, because an item edit is not always in the item file.
 * The item and unit object files are ONE format over ONE field table: the install ships no
 * ItemMetaData.slk, and Units\UnitMetaData.slk declares the item fields itself, told apart only
 * by its `useItem` column (`igol`/`ilev`/`iabi` are `slk=ItemData`, `useItem=1`, and nothing
 * else). A Reign of Chaos-era map therefore keeps its item edits in the unit file: (4)WarChasers
 * has no w3t, a version-1 w3u, and 35 item rows in it — 34 stock items repriced (`ankh`
 * `igol`=3000) and a custom `IC17` "Ankh of Reincarnation Deluxe" built on `ankh`. Unread, its
 * shops sold at stock prices and the Deluxe Ankh its `Game_Over` trigger names did not exist.
 *
 * A row is an ITEM row when its BASE is an item, which is exact: no stock rawcode is both a unit
 * and an item (ItemData.slk's 273 ids and UnitData/UnitBalance's 836 do not meet). So both
 * loaders are simply offered the w3u, and each takes the rows whose base is in its own registry.
 */
export function applyMapItemData(registry: ItemRegistry, w3tBytes: Uint8Array, wtsBytes?: Uint8Array, layer: ObjectLayer = {}): number {
  const trigStr = makeTrigStr(wtsBytes);
  const w3t = new War3MapW3u(); // items reuse the flat unit parser (no level data)
  w3t.load(w3tBytes);
  let count = 0;

  const applyItemMods = (def: ItemDef, mods: AbilMod[]): void => {
    for (const m of mods) {
      if (m.id === "unam") { def.name = trigStr(s(m.value)); continue; }
      if (m.id === "utub") { def.description = trigStr(s(m.value)); continue; } // Ubertip
      if (m.id === "ides") { def.summary = trigStr(s(m.value)); continue; } // Description (the info panel's line)
      // The SHOP BUTTON's own words, key and slot — the three string/func columns an item shares
      // with a unit (`Tip`, `Hotkey`, `Buttonpos`). Unread, a custom item sold under its BASE's
      // title: Bleach vs One Piece's "Purchase Bow of the Quincy [|cffffcc00G|r]" read "Purchase
      // Boots of Quel'Thalas +6", and its recipes — whose Tip is the whole title, "Katen
      // Kyokotsu", with no "Purchase" in it — read "Purchase Tome of Experience". The hotkey is a
      // string field and may be a TRIGSTR_ like any tip (resolve before taking the letter).
      if (m.id === "utip") { def.tip = trigStr(s(m.value)); continue; }
      if (m.id === "uhot") { def.hotkey = (trigStr(s(m.value)).trim()[0] ?? "").toUpperCase(); continue; }
      if (m.id === "ubpx") { def.buttonX = n(m.value); continue; }
      if (m.id === "ubpy") { def.buttonY = n(m.value); continue; }
      ITEM_SETTERS[m.id]?.(def, m.value);
    }
    // HALF a button position is a whole one. The two halves are two fields, an object file
    // records only what the map CHANGED, and the editor's default for each is 0 — so a map that
    // moves an item to the bottom row writes `ubpy`=2 and nothing else (Bleach vs One Piece's
    // "Moon Armor", on a base with no Buttonpos at all). Left at "declares none" (-1) on the
    // other axis, that item was unpinned and took the FIRST slot instead of the bottom-left one.
    if (def.buttonX < 0 !== def.buttonY < 0) {
      if (def.buttonX < 0) def.buttonX = 0;
      else def.buttonY = 0;
    }
  };
  // A base row this install does not have (a stock item a later patch added) is an EMPTY row
  // with the map's fields over it (items.ts blankItemDef) rather than no item at all: the map
  // restates what makes the item work — its class, charges, price and ability — and dropping it
  // left a starting item nobody could ever hold. Only for a row that sets an ITEM field (the
  // `i…` codes, UnitMetaData's `useItem` rows — all but `ides`, the Description line units share):
  // the w3u is offered here too, and a unit row must stay a unit row.
  const unknownItem = (id: string, mods: Array<{ id: string }>): ItemDef | undefined =>
    mods.some((m) => m.id.startsWith("i") && m.id !== "ides") ? blankItemDef(id) : undefined;
  for (const obj of w3t.customTable.objects) {
    const base = (layer.skin || layer.over ? registry.get(obj.newId) : undefined) ?? registry.base(obj.oldId) ?? registry.get(obj.oldId)
      ?? unknownItem(obj.oldId, obj.modifications as AbilMod[]);
    if (!base) continue;
    const def = cloneItem(base, obj.newId);
    applyItemMods(def, obj.modifications as AbilMod[]);
    registry.setCustom(obj.newId, def);
    count++;
  }
  for (const obj of w3t.originalTable.objects) {
    const base = (layer.skin || layer.over ? registry.get(obj.oldId) : registry.base(obj.oldId)) ?? unknownItem(obj.oldId, obj.modifications as AbilMod[]);
    if (!base) continue;
    const def = cloneItem(base, obj.oldId);
    applyItemMods(def, obj.modifications as AbilMod[]);
    registry.setCustom(obj.oldId, def);
    count++;
  }
  return count;
}

// --- the map's own TECH TREE (war3map.w3u / .w3t / .w3a / .w3q) -------------------
//
// The bug this closes: **a custom map's buildings had empty command cards.** Everything a
// building OFFERS is a tech field — `Trains`, `Sellunits`, `Sellitems`, `Makeitems`,
// `Researches`, `Builds`, `Upgrade` — and none of them lives in an SLK. UnitMetaData.slk's
// `slk` column says **Profile** for every one, i.e. the per-race `*UnitFunc.txt` INI, which is
// exactly what `loadTechRegistry` reads and what a map's object data OVERRIDES. So a registry
// built only from the install answers "trains nothing, sells nothing" for every type a map
// declares, and `buildCommandCard` has nothing to draw.
//
// It is not a rare corner: a map that gives you a building to click is *made* of these fields.
// "WTii's Unit Tester" is ~105 pre-placed buildings, all of them a Human Farm (`hhou`) with a
// `Sellunits`/`Trains`/`Researches` list bolted on and nothing else — every one of them came up
// blank. The other half of the same bug is quieter: a CUSTOM id (`h002`) is not in the install
// graph at all, so even a Tavern-based shop (`ntav` → `n001`) lost the base type's own wares,
// because a clone inherits nothing it isn't given.
//
// So the graph gets the same per-map overlay the unit/item/ability/upgrade registries already
// have: clone the base node, apply the map's fields, install under the object's id. All four
// object files feed ONE graph because all four id spaces declare requirements the same way
// (see the header of techtree.ts) — units and items through UnitMetaData's codes, abilities
// through `areq`, upgrades through `greq`.

/** The tech fields, by their 4-char code. Verified against the install's own
 *  Units\UnitMetaData.slk (`field` / `slk` / `type` columns) — see docs/wc3-data-formats.md.
 *  `ureq` and friends carry `useitem=1` as well as `useunit=1`, so ONE table serves both the
 *  .w3u and the .w3t; the ability/upgrade files use their own `areq`/`greq` and are handled
 *  by `requiresTierOf` below. */
const TECH_LIST_SETTERS: Record<string, (d: TechDef, ids: string[]) => void> = {
  utra: (d, ids) => { d.trains = ids; }, // Trains
  useu: (d, ids) => { d.sellunits = ids; }, // Sellunits
  usei: (d, ids) => { d.sellitems = ids; }, // Sellitems
  umki: (d, ids) => { d.makeitems = ids; }, // Makeitems
  ubui: (d, ids) => { d.builds = ids; }, // Builds
  ures: (d, ids) => { d.researches = ids; }, // Researches
  uupt: (d, ids) => { d.upgrade = ids; }, // Upgrade
  udep: (d, ids) => { d.dependencyOr = ids; }, // DependencyOr
};

/** Which requirement TIER a field code writes, or -1 for "not a Requires field".
 *  `ureq` = tier 0 (`Requires`), `urq1`..`urq8` = tiers 1..8 (`Requires1`..`Requires8`).
 *  An ABILITY (`areq`) has a single tier. An UPGRADE (`greq`) is tiered by LEVEL and carries
 *  that level in the modification's `levelOrVariation` instead of in the code — handled by the
 *  caller, which is why this returns 0 for it. */
function requiresTierOf(code: string): number {
  if (code === "ureq" || code === "areq" || code === "greq") return 0;
  const m = /^urq([1-8])$/.exec(code);
  return m ? parseInt(m[1], 10) : -1;
}

/** A comma-separated id list as the graph wants it. Same "_"/"-" empties `loadTechRegistry`
 *  strips — and an EMPTY string is meaningful here rather than absent: clearing a field in the
 *  object editor is how a map says "this has no requirements at all", which is precisely what
 *  the tester map does to all 88 of its upgrades. */
function techList(v: Val): string[] {
  return s(v)
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x && x !== "_" && x !== "-");
}

/** Deep clone — every field is an array, and the base node is shared with the install graph. */
function cloneTech(base: TechDef, id: string): TechDef {
  return {
    ...base,
    id,
    requiresTiers: base.requiresTiers.map((t) => [...t]),
    requiresAmount: [...base.requiresAmount],
    dependencyOr: [...base.dependencyOr],
    trains: [...base.trains],
    researches: [...base.researches],
    builds: [...base.builds],
    upgrade: [...base.upgrade],
    makeitems: [...base.makeitems],
    sellitems: [...base.sellitems],
    sellunits: [...base.sellunits],
  };
}

/** Lay a map's dependency equivalents (war3mapMisc.txt `[TWN2] DependencyOr=…`, see
 *  `MapMisc.equivalents`) over the tech graph. A section the install has no row for is a group of
 *  the map's own: a requirement may name it, and only this line says what meets it. */
export function applyMapEquivalents(tech: TechRegistry, equivalents: ReadonlyMap<string, readonly string[]>): number {
  for (const [id, ids] of equivalents) {
    const base = tech.get(id);
    const def = cloneTech(base, id);
    if (!base.id) def.name = id;
    def.dependencyOr = [...ids];
    tech.setCustom(id, def);
  }
  return equivalents.size;
}

/** One object's tech overrides, applied onto a (already cloned) node. */
function applyTechMods(def: TechDef, mods: AbilMod[], trigStr: (v: string) => string): boolean {
  let touched = false;
  let tiersUsed = Infinity;
  for (const m of mods) {
    // The display name, for the yellow "Requires: …" line a gated button prints. Carried here as
    // well as on the UnitDef because a pseudo-tech (TWN2, HERO) has no unit row to read it off.
    if (m.id === "unam" || m.id === "gnam" || m.id === "anam") {
      def.name = trigStr(s(m.value)).split(",")[0]?.replace(/^"|"$/g, "").trim() || def.name;
      continue;
    }
    const listSetter = TECH_LIST_SETTERS[m.id];
    if (listSetter) { listSetter(def, techList(m.value)); touched = true; continue; }
    if (m.id === "urev") { def.revive = n(m.value) === 1; touched = true; continue; }
    if (m.id === "urqa" || m.id === "arqa" || m.id === "grqc") {
      def.requiresAmount = techList(m.value).map((x) => parseInt(x, 10) || 1);
      touched = true;
      continue;
    }
    // `Requirescount` ("Requirements - Tiers Used") is how many tiers are live, as techtree.ts
    // reads it off the install's own rows. The tiers arrive as fields of their own, in any order,
    // and one the map doesn't mention keeps the base type's (WC3 stores the whole ladder, not a
    // diff), so the ladder grows here and is cut to the count once every field is in.
    if (m.id === "urqc") {
      tiersUsed = Math.max(1, n(m.value));
      while (def.requiresTiers.length < tiersUsed) def.requiresTiers.push([]);
      touched = true;
      continue;
    }
    const tier = requiresTierOf(m.id);
    if (tier < 0) continue;
    // An upgrade's Requires is per-LEVEL and rides `levelOrVariation` (1-based), which is
    // tier `level - 1` — `Requires` gates level 1, `Requires1` gates level 2. Verified against
    // the tester map's own .w3q, which clears `greq` at lvl 2 and lvl 3 on exactly the
    // three-level Blacksmith upgrades (Rhme/Rhar/Rhla) and at lvl 1 on the single-level ones.
    const t = m.id === "greq" ? Math.max(0, (m.levelOrVariation || 1) - 1) : tier;
    while (def.requiresTiers.length <= t) def.requiresTiers.push([]);
    def.requiresTiers[t] = techList(m.value);
    touched = true;
  }
  // 0 is a real answer: a vampire lord made from the Blood Mage needs no Keep for the second one
  // (Warhammer: Eternal Strife), only `Requires`, which a count of 0 still leaves standing.
  if (def.requiresTiers.length > tiersUsed) def.requiresTiers.length = tiersUsed;
  return touched;
}

/**
 * Merge a map's own tech tree into the registry's per-map overlay. Returns how many nodes
 * were installed. Every file is optional — a map that ships none simply runs on the install's
 * graph, which is what a melee map does.
 *
 * A CUSTOM object is always installed, even when it overrides no tech field at all: a clone
 * has to inherit its base type's wares (a `ntav`-based shop still sells the Tavern's heroes).
 * An ORIGINAL-table object is installed only when it actually says something about the tech
 * tree, so a map retuning a Footman's damage doesn't fill the overlay with copies.
 */
export function applyMapTechData(
  tech: TechRegistry,
  files: { w3u?: Uint8Array; w3t?: Uint8Array; w3a?: Uint8Array; w3q?: Uint8Array },
  wtsBytes?: Uint8Array,
  layer: ObjectLayer = {},
): number {
  const trigStr = makeTrigStr(wtsBytes);
  let count = 0;

  const merge = (oldId: string, newId: string, mods: AbilMod[]): void => {
    // An original-table object carries FOUR ZERO BYTES where a custom one carries its new
    // rawcode — not an empty string (milestone 7.29). Treat anything that isn't a real
    // rawcode as "this is an override of oldId".
    const id = newId && newId !== "\0\0\0\0" ? newId : oldId;
    const isClone = id !== oldId;
    // Overlay-aware, so a chained custom inherits its parent. Over a custom campaign's data
    // (ObjectLayer.over) a custom id the CAMPAIGN already declared starts from the campaign's
    // node, never its stock base: a chapter re-listing the campaign's barracks with no field
    // changed would otherwise hand it the stock building's Trains and Requires.
    const prior = layer.over && isClone ? tech.overlay(id) : undefined;
    const base = prior ?? tech.get(oldId);
    const def = cloneTech(base, id);
    if (!base.id) def.name = id; // no base row at all (a Farm has no tech node) — start blank
    const touched = applyTechMods(def, mods, trigStr);
    if (!touched && !isClone) return; // a pure stat/art override — nothing for the graph
    tech.setCustom(id, def);
    count++;
  };

  const flat = (bytes?: Uint8Array): void => {
    if (!bytes) return;
    const f = new War3MapW3u(); // units + items: no level data
    f.load(bytes);
    for (const o of f.customTable.objects) merge(o.oldId, o.newId, o.modifications as AbilMod[]);
    for (const o of f.originalTable.objects) merge(o.oldId, o.newId, o.modifications as AbilMod[]);
  };
  const levelled = (bytes?: Uint8Array): void => {
    if (!bytes) return;
    const f = new War3MapW3d(); // abilities + upgrades: level-indexed
    f.load(bytes);
    for (const o of f.customTable.objects) merge(o.oldId, o.newId, o.modifications as AbilMod[]);
    for (const o of f.originalTable.objects) merge(o.oldId, o.newId, o.modifications as AbilMod[]);
  };

  // Order matters exactly as it does for the other registries: customs first, so an
  // original-table override of a type a custom cloned from lands on top of the base row
  // rather than being read through a half-built overlay.
  try { flat(files.w3u); } catch (err) { console.warn("[jass] map tech (war3map.w3u) failed (non-fatal):", err); }
  try { flat(files.w3t); } catch (err) { console.warn("[jass] map tech (war3map.w3t) failed (non-fatal):", err); }
  try { levelled(files.w3a); } catch (err) { console.warn("[jass] map tech (war3map.w3a) failed (non-fatal):", err); }
  try { levelled(files.w3q); } catch (err) { console.warn("[jass] map tech (war3map.w3q) failed (non-fatal):", err); }
  return count;
}
