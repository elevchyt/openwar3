import { MappedData } from "mdx-m3-viewer/dist/cjs/utils/mappeddata";
import { SKIN_FILES, backfillStrings, loadProfile } from "./reforgedProfiles";
import { layCustomKeys } from "./customKeys";
import { versionIndex } from "./edition";
import type { DataSource } from "../vfs/types";
import {
  ArmorType,
  AttackType,
  MoveType,
  PrimaryAttribute,
  RegenType,
  WeaponType,
  isRangedWeapon,
  toArmorType,
  toAttackType,
  toMoveType,
  toPrimaryAttribute,
  toRegenType,
  toWeaponType,
} from "./enums";
import { decodeGameText } from "../vfs/gameText";
import { gameNum } from "./gameplayConstants";

/** An armour value with the float noise of the Agility fold cleared (13 × 0.3 is 3.9000000000000004). */
export const snapArmor = (v: number): number => Math.round(v * 1e6) / 1e6;

// Unit data registry (plan §4). Merges WC3's split unit SLK tables into one
// lookup keyed by unit id — our own data layer, independent of the renderer.
// Movement speed etc. live across several files: UnitData (race/movement),
// UnitBalance (spd/collision/hp/costs), UnitUI (model), UnitWeapons (attack).

/** One weapon SLOT of a unit (UnitWeapons.slk's parallel `*1` / `*2` column families).
 *
 *  A WC3 unit may carry two attacks and choose between them BY TARGET — this is not a
 *  curiosity, it is how half the anti-air roster works. The Flying Machine's slot 1 is
 *  `air`-only and its slot 2 bombs the ground; the Gryphon Rider hammers ground with
 *  slot 1 and air with slot 2; the Mortar Team keeps a separate `structure`-only slot for
 *  buildings. Modelling one weapon per unit made a Footman able to swing at a Gryphon and
 *  a Siege Engine able to mow down Footmen — neither of which WC3 permits. */
export interface WeaponSlotDef {
  /** Which of the row's two weapon slots this is, 0-based (slot 1 = 0). Carried because the
   *  list SKIPS undeclared slots, so a unit with only a slot-2 attack has it at index 0 — and
   *  `BlzSetUnitBaseDamage(u, d, <weapon 2>)` has to find slot 2, not the first entry. */
  slot: number;
  /** This slot's bit in `weapsOn` ("Attacks Enabled"). The Flying Machine ships weapsOn=1
   *  (air only) and the Chimaera weapsOn=2 (ground only — its acid breath is slot 1, OFF).
   *  The `renw` upgrade effect REPLACES the whole mask: Flying Machine Bombs (`Rhgb`) and
   *  Corrosive Breath (`Recb`) carry renw=3 → both slots; Impaling Bolt (`Repb`) carries
   *  renw=2 → the Glaive Thrower SWAPS to slot 2 (which is why it starts hitting trees). */
  enabled: boolean;
  /** `targs1`/`targs2` — "Targets Allowed". The Footman's list has no `air`, which is
   *  precisely why he cannot answer a Gryphon Rider; the Siege Engine's is `structure,debris`,
   *  which is why it can only knock down buildings. Empty = the row declares no slot. */
  targets: string[];
  damage: number; // dmgplus1/2 (+ the hero's primary attribute, folded in as it is for slot 1)
  dice: number;
  sides: number;
  cooldown: number;
  damagePoint: number;
  /** `backSw1/2` — "Animation Backswing Point": the follow-through AFTER the strike
   *  lands, before the unit may act again. It never gates the cooldown. Attack speed
   *  divides it along with the damage point, which is the one thing the renderer wants
   *  it for: the live/base ratio of the pair IS the attack-speed factor the swing clip
   *  plays at (see rts.ts attackAnimRate — the pair is NOT the clip's length). */
  backswing: number;
  range: number;
  /** `RngBuff1/2` — "Range Motion Buffer": how far the target may drift OUTSIDE this weapon's
   *  range AFTER the swing has begun and still be struck by it. Every armed row in the game
   *  states one — 250 on all but a handful (the Knight, the Hippogryph and the Pit Lord swing
   *  300; a worker's second slot, and the Flying Machine's bombs, 120/125) — and it is what
   *  makes a WC3 unit that has committed to a blow land it on someone already walking away
   *  instead of whiffing at the last moment. See SimWorld.tickSwing. */
  rangeBuffer: number;
  weaponType: WeaponType; // weapTp1/2 — normal = melee, instant = hitscan, the rest fly
  attackType: AttackType; // atkType1/2 → the damage table's row
  /** This slot's weapon-impact base — the clang half of `<weapon><armour>`, paired with the
   *  TARGET's material to name a UnitCombatSounds row ("MetalHeavySlice" + "Flesh"). "" = a
   *  silent blow. It is `UnitWeapons.weapType1/2`, which the object editor exposes as
   *  **"Attack 1 - Weapon Sound"** (`ucs1`/`ucs2` in UnitMetaData) — NOT `weapTp1/2`, the
   *  neighbouring column with the confusingly similar name that holds normal/missile/instant.
   *  See weaponSlots() for why `UnitUI.weap1/2` is only the fallback. */
  weaponSound: string;
  /** This slot's `Missileart` AS DECLARED — a per-slot comma list in the UnitFunc profile.
   *  Whether the slot actually shows it is `weaponType`'s call: ask slotMissileArt(), never
   *  this field, or you re-open the melee-hero bug it exists to close. */
  missileArt: string;
  missileSpeed: number; // ...and so is `Missilespeed` (Flying Machine: 2000 air, 900 bombs)
  /**
   * `Missilearc` — the Profile's, per slot like the two above: how high the shot is THROWN,
   * as a fraction of the distance it is thrown. Not a height and not an angle: the peak of the
   * flight above the straight launch→impact line is `arc × distance` (sim/missile.ts), so the
   * same Mortar Team lobs a shell four times as high at 1150 as at 290. The stock rows are
   * 0.35 on the Mortar Team, the Demolisher and the Cannon Tower, 0.3 on the Meat Wagon, 0.15
   * on every bow, and 0.05 on the Glaive Thrower — whose bolt is the one siege shot that is
   * FIRED rather than lobbed, and that number is the whole difference.
   */
  missileArc: number;
  /** Line-splash ("spill") — `spillDist1/2` + `spillRadius1/2` + `damageLoss1/2`. The
   *  Gryphon Rider's hammer already carries a 50-unit spill RADIUS and a 0.2 falloff, but a
   *  spill DISTANCE of 0, so it hits one unit; Storm Hammers (`Rhhb`, `rasd` = 200) opens the
   *  distance and the same hammer starts carrying through the rank behind its target. */
  spillDist: number;
  spillRadius: number;
  damageLoss: number; // fraction of damage shed per further unit down the line
  /**
   * AREA splash — `Farea`/`Harea`/`Qarea` (the Object Editor's "Area of Effect (Full/Medium/
   * Small Damage)"), the three concentric rings an ARTILLERY shot lands in: full damage inside
   * `areaFull`, half out to `areaHalf`, a quarter out to `areaQuarter`. The Cannon Tower is
   * 50/100/125, the Demolisher 25/50/150, the Mortar Team 25/100/200. 0 = a single-target hit.
   */
  areaFull: number;
  areaHalf: number;
  areaQuarter: number;
  /**
   * What FRACTION of the damage each outer ring gets — `Hfact`/`Qfact` (the Object Editor's
   * "Damage Factor - Medium/Small Damage"). The names of the rings are a trap: they are NOT
   * fixed at a half and a quarter, and 26 of the 73 splashing slots in the game say so. The
   * Demolisher and every catapult are 0.4/0.25, the Mortar Team 0.4/0.1, the Cannon Tower
   * 0.5/0.1, the Frost Wyrm 0.2/0.1, the Glaive Thrower 0.4/0.25, the Chimaera 0.5/0.1 —
   * i.e. the entire siege roster. Two slots state no factor at all and take the half/quarter
   * the ring is named for, which is the only case the old hard-coded pair was right about.
   */
  areaHalfFactor: number;
  areaQuarterFactor: number;
  splashTargets: string[]; // `splashTargs` — what the AREA may catch (vs `targets`, what it may aim at)
  /**
   * `targCount` — "Attack N - Maximum Number of Targets": how many bodies ONE attack strikes,
   * the aimed one included. Only a MISSILE (BOUNCE) slot (`weapTp` = `mbounce`) spends it: the
   * Huntress's glaive is 2 (one bounce; Upgrade Moon Glaive's `ratc` makes it 3) and Naisha's
   * is 5. On those two rows `Farea` (400) is how far a bounce may reach, `damageLoss` (0.5)
   * what each hop sheds, and `splashTargs` who a bounce may land on. Every other row says 1.
   */
  targetCount: number;
  /**
   * `showUI` — "Attack N - Show UI". Whether this attack gets an ATTACK COMMAND on the card.
   *
   * This is what separates a tower from a town hall: every tower, and the Orc Burrow, ships
   * `showUI1=1` and can be told what to shoot; the fourteen rows that ship 0 are the Undead
   * halls (Necropolis / Halls of the Dead / Black Citadel) and the Night Elf Ancients — armed
   * buildings whose attack is not yours to aim. See mapViewer's building command card.
   */
  showUI: boolean;
}

export interface UnitDef {
  id: string;
  /** For a map's CUSTOM type (a w3u custom-table object), the stock type it was made from —
   *  the object's `oldId`, followed through a chain of customs to the stock root. Undefined for
   *  a stock type. What a rule keyed on a stock id asks when the map has renamed the thing: the
   *  ATR maps replace every Mercenary Camp with their own `n00A` (based on `nmer`, its stock
   *  list emptied and refilled by script), and a camp is still a camp. */
  baseId?: string;
  name: string;
  /** The unit's internal TYPE name (unitUI "name": "townhall", "greathall", "footman").
   *  Not the display name — this is what JASS's GetPlayerTypedUnitCount matches on, which
   *  is how blizzard.j's melee library counts a team's main halls (7.3). */
  typeName: string;
  race: string; // human | orc | undead | nightelf | ...
  /** UnitBalance.slk `tilesets` — the tileset letters the World Editor lists the unit under
   *  ("L,F,W,Y,X,V,Q,J" for the Sheep, "*" for anywhere). Upper-case, and empty when the row
   *  names none. Read by the Mechanical Critter, which picks a critter that belongs on the map. */
  tilesets: string[];
  model: string; // MDX path, backslashes, with extension
  modelScale: number;
  /** Art - Occlusion Height (unitUI `occH`). What `BlzGetUnitZ` adds on top of the surface
   *  under a unit — "plus the unit's occluder height" (jassbot, BlzGetUnitZ) — and NOT its fly
   *  height. 0 for nearly every ground unit. */
  occlusionHeight: number;
  selScale: number; // Art - Selection Scale (unitUI "scale"); ring size basis
  selZ: number; // Art - Selection Circle - Height (unitUI "selZ"): 230 on a flyer, 0 on the ground
  /** Art - Animation - Walk Speed / Run Speed (unitUI "walk"/"run"). NOT how fast the unit
   *  moves — the movement speed at which the model's "Walk" / "Walk Fast" clips were AUTHORED
   *  to look natural at 1.0x playback. They are literal copies of the MDX sequence's own
   *  MoveSpeed field (verified against the real models: Kodo Beast's Walk=100 /
   *  Walk Fast=240 match its SLK 100/240 exactly). The renderer re-rates the walk cycle by
   *  `current speed / gait` so a slowed or hasted unit's feet stay planted — nearly every
   *  stock unit has spd > walk (Footman 270 vs 210), so they habitually walk slightly fast.
   *  Only 33 units author a distinct `run` (a "Walk Fast" clip); for the rest walk == run. */
  animWalkSpeed: number;
  animRunSpeed: number;
  animBlend: number; // Art - Animation Blend Time (unitUI "blend", seconds): cross-fade
  // duration between animation sequences. Real WC3 default is 0.15s (808 of ~836 units);
  // a handful differ (0.01/0.3/0.4/0.5/1.5). Verified against War3Patch.mpq UnitUI.slk.
  // `Animprops` ("Art - Required Animation Names", in the per-race *UnitFunc.txt profile —
  // NOT the SLK). A tiered building is ONE model whose tiers live in it as SEQUENCES:
  // TownHall.mdx carries Stand / Stand Upgrade First / Stand Upgrade Second, and HumanTower.mdx
  // carries the Scout, Guard, Cannon and Arcane towers the same way. The unit's Animprops say
  // which set is its own — the Keep is `upgrade,first`, the Castle `upgrade,second`, the Arcane
  // Tower `upgrade,third`. Without this, every tier renders as tier 1. See applyAnimProps().
  animProps: string[];
  /**
   * UnitFunc `Attachmentanimprops` — "Art - Required Animation Names - Attachments": the
   * qualifiers an effect ATTACHED to this unit plays its clips with. It is how the game sizes
   * a buff model that ships one set of clips per body (Ensnare's net), and it is the whole
   * size class: unset — the small set — on the Peasant, the Footman and the Grunt, `medium` on
   * the Tauren, the Knight, the Gargoyle and the Gryphon Rider, `large` on the Kodo Beast and
   * the Frost Wyrm. A tiered row carries its tier too (`upgrade,second,large`). See
   * SimWorld.bodySize.
   */
  attachAnimProps: string[];
  /**
   * `Attachmentlinkprops` — which SET of the model's attachment points ("… Ref" nodes) this
   * type's effects hang off. A two-form model carries both sets and hides the one its current
   * form is not using (a KATV visibility track at 0 across the other form's clips): the
   * Demon Hunter's `HeroDemonHunter.mdx` has "Origin Ref" AND "Origin Alternate Ref", and
   * `[Edmm]` (Metamorphosis) names `alternate`. Parent Immolation's flames to the plain
   * "Origin Ref" on the demon and they are drawn under a node that is switched off — the
   * spell burned with no fire on him. See mapViewer attachmentNode.
   */
  attachLinkProps: string[];
  soundSet: string; // unitUI "unitSound" label (e.g. "Footman") → UI\SoundInfo lookups
  /**
   * UnitUI `red`/`green`/`blue` — "Art - Tinting Color", the model's own vertex colour as
   * 0..1 multipliers (the SLK writes 0–255, and 255,255,255 = untinted). WC3 uses it for the
   * recoloured variants it did not author a texture for (the Ghoul/Abomination greens, the
   * Chaos units), and a custom map uses it constantly: Azure Tower Defense tints 38 of its
   * types. It multiplies the model exactly as JASS `SetUnitVertexColor` does, which is the
   * same channel our fog dimming composes over — see rts.ts applyFogTint.
   */
  tint: readonly [number, number, number];
  /**
   * UnitData `targType` — "Combat - Targeted As", the class this unit answers to in another
   * unit's "Targets Allowed" list. Every row declares exactly one of `ground` / `structure` /
   * `air` / `ward`, so it is data rather than a derivation, and 17 rows disagree with the
   * obvious guess: the twelve WARDS (Serpent/Healing/Sentry/Plague/Stasis) are `ward` and not
   * `ground`, the Fountains of Health/Mana are `structure` while carrying `isbldg=0`, and one
   * flyer (`zjug`) is targeted as `ground`. See sim/world.ts targetKeyOf, which prefers this
   * over its own building/flying fallback.
   */
  targType: string;
  /** The PRIMARY slot's weapon-impact base ("MetalMediumSlice"), a view of `weapons` filled
   *  in by syncPrimaryWeapon; "" = a silent blow. Its source is the slot's own
   *  `weapType1/2`, not `UnitUI.weap1` — see WeaponSlotDef.weaponSound and weaponSlots(). */
  weaponSound: string;
  /** unitUI "weap2" — the HARVEST chop ("AxeMediumChop"), which is not a weapon slot and so
   *  stays a unit-level field; "" = none. (The Peasant and Peon write the same value in both
   *  tables, so the two readings agree where they overlap.) */
  lumberSound: string;
  armorSound: string; // unitUI "armor" material struck ("Metal"/"Flesh"/…) → combat-sound suffix
  icon: string; // command-card BTN icon path (from UnitFunc "art")
  /** "Art - Special" (UnitFunc `Specialart`) — what an EXPLODING death leaves instead of a body:
   *  `[hfoo] Specialart=…\HumanLargeDeathExplode.mdl`. Played by SimWorld.kill for a unit a script
   *  marked with `SetUnitExploded`. "" for a row that names none (optional, as on a stub row). */
  specialArt?: string;
  /** A CASTER's Rank block on the info panel (hud.ts `rankStat`) — the card icon (UnitFunc
   *  `Casterupgradeart`, `infocard-banshee.blp`), and per research level the rank's name and
   *  the spells it has (UnitStrings `Casterupgradename=Initiate, Adept, Master`,
   *  `Casterupgradetip="- Curse","- Curse|n- Anti-magic Shell",…`). Nineteen stock rows state
   *  them, level 0 first. Absent on every other type (optional, as on a stub row). */
  casterUpgradeArt?: string;
  casterUpgradeNames?: string[];
  casterUpgradeTips?: string[];
  description: string; // command-card tooltip body (UnitStrings "Ubertip"), WC3 markup intact
  // The command-card tooltip TITLE, exactly as the game writes it (UnitStrings
  // "Tip"): "Train |cffffcc00P|reasant" / "Build |cffffcc00F|rarm". It already
  // carries the Train/Build verb and gilds the hotkey letter, so the HUD renders
  // it verbatim rather than re-deriving either.
  tip: string;
  /** The same title for the REVIVE button an altar puts up when this hero is dead
   *  (UnitStrings "Revivetip"): "Revive |cffffcc00D|remon Hunter". A separate field from
   *  `tip` because the game authors it separately — `tip` says "Train", this one says
   *  "Revive", and the gilded hotkey letter can differ between them. Empty for everything
   *  that is not a hero. */
  reviveTip: string;
  /**
   * …and the same title again for the TAVERN's button (UnitStrings "Awakentip").
   *
   * A Tavern does not revive a hero, it **awakens** one — the game's own word for it, in its
   * own comment: `Units\MiscGame.txt` says "Max awaken (tavern) cost of a hero" over
   * `HeroMaxAwakenCostGold`, and the whole ladder beside it is spelled `Awaken*` where the
   * altar's is `Revive*`. It is a different button on a different building at a different
   * price, so it gets a field of its own rather than sharing the altar's.
   *
   * In the stock 1.30.4 data it reads the SAME as `reviveTip` on all 89 hero rows that carry
   * either — Blizzard wrote "Revive <hero>" for both, because "Revive" is still the word the
   * player sees — so wiring it changes nothing on a stock install. What it changes is every
   * install that is not stock: a player's `CustomKeys.txt` may set one and not the other (it
   * is one of the eleven fields — see data/customKeys.ts), a map may set `uawt` without
   * setting `utpr`, and a localized install may have translated the two differently. Falls
   * back to `reviveTip` for data that ships only one.
   */
  awakenTip: string;
  hotkey: string; // command hotkey letter (UnitStrings "Hotkey")
  buttonX: number; // command-card grid column (0-3), from "buttonpos"
  buttonY: number; // command-card grid row (0-2)
  isHero: boolean;
  // A hero's pool of given names (UnitStrings "Propernames", a comma-separated
  // list: "Shadowsong,Shadowfury,…,Painkiller,…"). Each hero draws one at birth
  // and the info panel titles it above the XP bar, with "Level N <Name>" inside.
  // Empty for everything that isn't a hero.
  properNames: string[];
  priority: number; // UnitData `prio`: selection sub-group order (heroes 9, Footman 6, Peasant 1) — higher sorts first & leads the group
  /** UnitData `buffType` — the building's PICK CATEGORY, one of `townhall` / `resource` /
   *  `factory` / `buffer`, and "" (SLK "_") for everything that has none. The column name is
   *  a red herring: it has nothing to do with buffs. It is the unit half of the object
   *  editor's `pickFlags` domain, whose four bits UI\UnitEditorData.txt lists in exactly this
   *  order — TOWNHALL / RESOURCE / FACTORY / BUFFER — and WorldEditStrings names "Hall",
   *  "Resource", "Factory", "General". The staves' "Building Types Allowed" (ANpr/ANsa DataA
   *  = 15 = all four) is a mask over it, which is how the sim picks where a Staff of
   *  Preservation sends its target — see SimWorld.staffDestination.
   *
   *  Only 63 of the 836 rows carry one, and the split is the ranked list Liquipedia
   *  documents for the staves: `factory` = the unit/hero producers (Barracks, Workshop,
   *  Arcane Sanctum, the Altars, the Ancients of War/Lore/Wind), `buffer` = the towers, the
   *  Moon Well and the Orc Burrow, `resource` = the three gold mines, `townhall` = the
   *  twelve main halls. A Farm, Blacksmith, Lumber Mill, Arcane Vault, Gryphon Aviary,
   *  Hunter's Hall or Chimaera Roost carries none — which is exactly Liquipedia's
   *  "cannot be teleported to" list, for both races it documents. */
  buffType: string;
  /**
   * UnitData `cargoSize` — "Stats - Transported Size", how many SEATS this unit takes in a
   * cargo hold. Not a headcount: a transport ship's hold is 10 and a Demolisher, Mortar Team,
   * Kodo Beast, Glaive Thrower, Meat Wagon, Sea Giant or Goblin Sapper each cost 2 of it,
   * while a Siege Engine, Rocket Engine or Mountain Giant costs 4 — so one ship carries five
   * Demolishers or two Siege Engines, not ten of either. 1 for everything else, which is what
   * a row that states none means. See SimWorld.garrisonLoad.
   */
  cargoSize: number;
  moveType: MoveType; // UnitData `movetp` (None for buildings/immovable units)
  isBuilding: boolean;
  pathTex: string; // pathing-footprint texture (buildings); "" for units
  /** UnitBalance `requirePlace` — "Pathing - Placement Requires". The ONE thing the ground a
   *  building goes on has to be, over and above being buildable at all. Only one value is
   *  used in the whole stock table: **`blighted`**, on exactly eleven Undead structures — the
   *  Ziggurat and both its towers, the Crypt, Graveyard, Altar of Darkness, Temple of the
   *  Damned, Slaughterhouse, Boneyard, Tomb of Relics and Sacrificial Pit.
   *
   *  What is NOT in that list is the point: the Necropolis chain and the Haunted Gold Mine,
   *  which is precisely the manual's "the Necropolis and a Haunted Gold Mine can be placed on
   *  normal land" (classic.battle.net/war3/undead/basics.shtml). The column IS the rule, so
   *  nothing anywhere needs a list of ids, and a custom map's own blight-bound building works
   *  for free. Lowercased; "" when the row says none. See SimWorld.footprintBlighted. */
  requirePlace: string;
  /** UnitBalance `preventPlace` — "Pathing - Placement Prevented By": the kinds of ground NO cell
   *  of the footprint may be (UI\UnitEditorData.txt [pathingListPrevent]: blighted, unbuildable,
   *  unflyable, unwalkable, unamph, unfloat). `unbuildable` on every ordinary building; the
   *  shipyards and the Naga's structures say `unwalkable` instead, which is what lets them stand
   *  in the SHALLOWS — wadeable, and marked unbuildable — where nothing else may. Empty prevents
   *  nothing. See PathingGrid.placeable. */
  preventPlace: string[];
  /** UnitData `requireWaterRadius` — "Pathing - Placement Requires Water Radius": water has to lie
   *  within this of the site. 384 on the five shipyards and 0 on everything else. See
   *  PathingGrid.waterWithin. */
  waterRadius: number;
  // Art - Ground Texture (unitUI "uberSplat"): a 4-char UberSplatData.slk code
  // (e.g. HTOW, HMED) for the dirt/foundation decal painted on the terrain under a
  // building. "" (SLK "_") = no splat. Resolved to a texture + scale via
  // loadUberSplatRegistry (src/data/ubersplats.ts).
  uberSplat: string;
  // unitUI "nbmmIcon" — WE: "Art - Neutral Building - Show Minimap Icon". Set on the
  // neutral buildings a player can actually *use* (taverns, shops, mercenary camps,
  // fountains, laboratories, waygates, dragon roosts); clear on the scenery ones
  // (murloc/gnoll/troll huts, city buildings, centaur tents). Only the former get a
  // house glyph on the minimap.
  minimapIcon: boolean;
  /** unitUI `hideOnMinimap` ("Art - Hide Minimap Display", `uhom`) — no dot on anybody's minimap.
   *  Set on no stock unit; W3Champions' Risk Europe draws its own marks and sets it. */
  hideOnMinimap?: boolean;
  // Unit shadow blob (unitUI shadow columns) — WC3's cheap "shadow system": a soft,
  // directional shadow decal painted on the terrain under the unit. `unitShadow` names a
  // texture in ReplaceableTextures\Shadows\ (Shadow, ShadowFlyer, …); "" = none (SLK "_"),
  // as on buildings (which carry `buildingShadow` instead). The quad is shadowW×shadowH
  // world units with its MIN corner at (unit − shadowX, unit − shadowY): a Footman's 140²
  // blob with a 50 offset centres at +20,+20 — north-east, i.e. the top-right screen
  // direction WC3 always casts. Verified against War3.mpq UnitUI.slk.
  unitShadow: string;
  buildingShadow: string; // per-building baked shadow texture (unitUI "buildingShadow"); "" = none
  shadowW: number;
  shadowH: number;
  shadowX: number;
  shadowY: number;
  speed: number; // world units / second
  /** UnitBalance `minSpd` / `maxSpd` ("Movement - Speed Minimum / Maximum", `umis`/`umas` in a
   *  map's w3u): this TYPE's own speed floor and ceiling. **0 means the gameplay constant**
   *  (`MinUnitSpeed`/`MaxUnitSpeed`, or the building pair), and a non-zero value REPLACES it in
   *  either direction — the stock table says so twice: every critter carries `minSpd` equal to
   *  its own `spd` (19 rows at 100, `ntor` 75), which the 150 floor would otherwise eat, and
   *  the Goblin Alchemist's three Chemical Rage forms carry `maxSpd` 522, above the 400
   *  ceiling. HumanX04 (The Search for Illidan) is why it matters: its w3u sets `umis` 40 on
   *  the Prison Wagon (`eilw`), Maiev and her guards, so the script's SetUnitMoveSpeed(40)
   *  crawls the caravan as written instead of racing it to Maiev at 150. */
  minSpeed: number;
  maxSpeed: number;
  /** UnitData `turnRate` (a 0..1 scale, see sim turnSpeed()). **0 means the unit CANNOT turn** —
   *  which is what the SLK's "-" says, and every structure row carries it: a Guard Tower, a
   *  Ziggurat and a Phoenix Egg all read `turnRate="-", orientInterp=0`. A tower shoots
   *  whatever comes into range from the facing it was PLACED at (its head may swivel inside
   *  its own attack clip, but the model never rotates). The uprootable Ancients are the
   *  structures that DO turn, and the data says so: `etol`/`etoa` carry turnRate 0.4. A WARD
   *  says "-" as well and does turn, being no structure (sim WARD_TURN_RATE). */
  turnRate: number;
  /** UnitData `orientInterp` — which of nine curves the BODY comes round to a new facing along
   *  (sim/orient.ts). How it looks turning, never how soon it walks or swings. */
  orientInterp: number;
  /** UnitUI `maxPitch` / `maxRoll` ("Maximum Pitch/Roll Angle (degrees)"): how far the body leans with
   *  the slope it stands on, and `elevRad`, how far off it reads the ground (render/slopeLean.ts). */
  maxPitch: number;
  maxRoll: number;
  elevRad: number;
  moveHeight: number; // fly altitude above ground (0 for ground units)
  /** UnitData `propWin` — the propulsion window, DEGREES: how far off its heading a unit may be
   *  and still move forward; past it, it turns on the spot (SimWorld.propWindowOf). What
   *  `GetUnitDefaultPropWindow` answers (in degrees, as the file has it —
   *  Blizzard.j's GetUnitDefaultPropWindowBJ passes it through unconverted). */
  propWin: number;
  collision: number;
  // Fog-of-war sight radii (UnitBalance.slk `sight`/`nsight`, world units). Night
  // is normally shorter — e.g. Footman 1400/800, Peasant 800/600, Town Hall 900/600.
  // Ultravision (the `Ault` ability) makes a unit use `sight` at night instead of `nsight`.
  // Stock melee units DO carry it — the four night elf heroes, the Archer and the Glaive
  // Thrower list it in UnitAbilities.slk — but it is gated behind the Ultravision upgrade
  // (`[Ault] Requires=Reuv`, researched at the Hunter's Hall), so a night elf takes the
  // same night penalty as everyone until that research lands. See recomputeStats.
  sightDay: number;
  sightNight: number;
  /** A MAP wrote this type's day / night sight (w3u `usid` / `usin`) — so a 0 there is a 0, not
   *  an empty column for `bornSight` to fill. */
  sightDaySet?: boolean;
  sightNightSet?: boolean;
  /**
   * UnitData.slk `death` — "Death Time (seconds)", the length of this type's death animation
   * (Footman 3.04, Paladin 1.5, Phoenix 0.7). The World Editor calls it "Stats - Death Time"
   * and the object-data field is `udtm`.
   *
   * It is a GAMEPLAY number, not just an art one: a unit goes on seeing for exactly this long
   * after it falls (capped by MiscData `DyingRevealRadius` — see SimWorld.kill), and a hero's
   * body is not finished with until its death clip and then its Dissipate have both run
   * (see `heroBodyTime`), which is what the altar's revive button waits on.
   */
  deathTime: number;
  /** UnitData.slk `points` — the type's "Point Value" (`upoi`), which `GetUnitPointValue` and
   *  `GetUnitPointValueByType` answer. Nothing in the engine reads it: it is a number a SCRIPT
   *  keys on, and DotA keys its whole item shop on it (a sold unit worth 200–499 is an item
   *  purchase, see the jass natives). */
  points: number;
  /** UnitData `deathType` — 0 none, 1 raise, 2 decay, 3 both (UI\\UnitEditorData.txt
   *  [deathType]). Read for UNIT_BF_RAISABLE / _DECAYABLE; the corpse rules themselves still come
   *  from classification (SimWorld.spawnCorpse). */
  deathType?: number;
  hitPoints: number;
  /** UnitBalance.slk `regenHP` — the unit type's own hit-point regeneration (hp/sec). The sim
   *  adds the attribute/buff/item regen on top of this (world.ts recomputeStats), so this is
   *  the DATA value, quoted by the tooltips that promise it ("<ucrm,regenHP> hit points per
   *  second"). Only the Phoenix (`hphx`) ships a NEGATIVE one: -25, i.e. it burns down. */
  hpRegen: number;
  /** UnitBalance.slk `regenType` — WHEN `hpRegen` applies (always / night / blight / none).
   *  See RegenType: this column, not the race field, is what makes night elves heal after
   *  dark and the Undead heal only on blight. */
  regenType: RegenType;
  mana: number;
  /** UnitBalance.slk `mana0` — the mana a unit is BORN with, which is not its maximum. A
   *  Priest is trained at 75 of 200, a Sorceress at 75, a Moon Well finishes construction at
   *  100 of 300 (Liquipedia lists it as "Initial Mana"). 40 of the game's rows differ from
   *  their `manaN`, and every one of them is a caster you have to wait on. */
  manaStart: number;
  /** UnitBalance.slk `regenMana` — mana/sec for a caster's TYPE (a hero's ADDS its
   *  Intelligence regen on top: every melee hero row is 0.01, see SimWorld.baseManaRegen). It is a real per-type number and it spreads wide: a Sorceress
   *  0.667, a Priest 0.72, a Spirit Walker 1, a Moon Well and an Obsidian Statue 1.5. The sim
   *  used one flat approximation for all of them until this column arrived. 0 when the row
   *  has none, which is most units — they have no mana either. */
  manaRegen: number;
  armor: number;
  // UnitBalance.slk `defUp` — how much ONE level of an armour upgrade is worth to this
  // unit. WC3's armour upgrades (`rarm`: Plating, Leather Armor, Masonry) deliberately
  // ship with an EMPTY base/mod in UpgradeData.slk, because the magnitude is a property of
  // the target, not of the upgrade: 2 for a unit, 1 for a building. So Mithril Plating
  // (level 3) is +6 armour on a Footman but Imbued Masonry (level 3) is only +3 on a Farm.
  defUp: number;
  // Shop stock for a unit a shop SELLS (Tavern heroes, Mercenary Camp creeps) — the same
  // three fields as ItemDef, but from UnitBalance.slk. A Mercenary Camp bandit is 1/160/60:
  // one on the shelf, first available at 1:00, another 160 seconds after each hire.
  //
  // `stockRegen` 0 is NOT "never again" — it is "no time need pass", i.e. the ware replenishes
  // the instant it is taken and so is effectively UNLIMITED. Only 15 units in UnitBalance.slk
  // carry it and they are the Tavern heroes (1/0/135) plus a few campaign heroes: a Tavern hero
  // is gated until 2:15 by `stockStart` and from then on is always there — every player can hire
  // the Naga Sea Witch, and hiring then cancelling does not delete her from the match. (No ITEM
  // in ItemData.slk has regen 0 at all, so the shelf-empties-forever reading never had a case
  // to stand on.) See SimWorld.ShopStock.unlimited.
  stockMax: number;
  stockRegen: number;
  stockStart: number;
  // UnitBalance.slk `upgrades` ("Upgrades Used") — the upgrades that affect this unit, and
  // the reason Forged Swords arms Footmen while Gunpowder arms Riflemen even though both
  // are the same `ratd` effect: hfoo lists Rhme, hrif lists Rhra. An upgrade the unit does
  // not list is simply not applied to it.
  upgradesUsed: string[];
  foodUsed: number;
  foodMade: number;
  goldCost: number;
  lumberCost: number;
  buildTime: number;
  /**
   * What a full repair is priced and timed AGAINST — UnitBalance `goldRep` / `lumberRep` /
   * `reptm` ("Stats - Repair Gold/Lumber Cost", "Stats - Repair Time"). The repair ABILITY
   * then takes its cut of them (`Arep` DataA = 0.35 of the cost, DataB = 1.5 of the time).
   *
   * Not the same as the build cost and time, which is what the engine used to substitute:
   * an upgraded tier states its own basis, so a Keep, a Castle and a Stronghold all repair
   * in 120 seconds where they were BUILT in 140, and a Scout Tower repairs in 20 where it
   * was built in 25. A custom map may move any of the three on its own.
   */
  goldRep: number;
  lumberRep: number;
  repairTime: number;
  /**
   * What killing this unit PAYS the killer — UnitBalance `bountyplus` + `bountydice`×d`bountysides`
   * ("Stats - Bounty Awarded - Base / Number of Dice / Sides per Die" in the World Editor).
   *
   * A flat base plus a dice roll, exactly like a weapon's damage (`dmgplus1`/`dice1`/`sides1`),
   * and the numbers say so: a Gnoll (`ngno`, level 1) is 3 + 1d3 = 4-6 gold, which is what a
   * level-1 creep hands over in a real melee game.
   *
   * Every unit in the game carries a bounty — a Footman is 20 + 6d3 — but who actually PAYS is a
   * per-player switch (`PLAYER_STATE_GIVES_BOUNTY`), and in melee only the creeps have it on;
   * see SimWorld.awardBounty. The lumber trio is real too and is read for a custom map's sake,
   * but no stock TFT unit sets it (verified: 0 non-zero `lumberbounty*` rows in UnitBalance.slk).
   */
  bountyDice: number;
  bountySides: number;
  bountyPlus: number;
  lumberBountyDice: number;
  lumberBountySides: number;
  lumberBountyPlus: number;
  /** Every weapon slot the UnitWeapons row declares, in slot order. This is the real attack
   *  data; the flat `attack*` fields below are a summary of the PRIMARY slot for the HUD. */
  weapons: WeaponSlotDef[];
  // The primary weapon (the first slot `weapsOn` has switched on), flattened for the HUD
  // info card, the impact-sound lookup, and war3map.w3u's `ua1*` overrides. For the ~4 units
  // whose primary is not slot 1 (the Chimaera), this is still the attack the player sees.
  attackDamage: number; // weapon 1 base (dmgplus1); total = base + dice rolls
  attackDice: number; // number of damage dice (dice1)
  attackSides: number; // sides per damage die (sides1)
  attackCooldown: number;
  attackDamagePoint: number; // dmgpt1: delay from swing start to strike/launch (s)
  attackBackswing: number; // backSw1: the follow-through after the strike (s) — see WeaponSlot.backswing
  // Ability casting animation timing, per-unit (UnitWeapons.slk castpt/castbsw),
  // NOT per-ability. WC3's Object Editor exposes these as "Art - Animation - Cast
  // Point" / "Cast Backswing". Cast point = the wind-up the caster plays before a
  // spell takes effect (added to the ability's own Casting Time); 0 = instant.
  // Cast backswing = the recovery animation AFTER the effect — pure follow-through
  // that a new order cancels for free (the "animation canceling" micro). Verified
  // against the real game data (Archmage 0.3/2.4, Paladin 0.5/1.67, MK 0.4/0.5).
  /** UnitWeapons `minRange` — how close is too close to fire (the siege roster's dead zone);
   *  read by UNIT_RF_MINIMUM_ATTACK_RANGE. */
  minRange?: number;
  castPoint: number;
  castBackswing: number;
  attackRange: number;
  acquireRange: number; // auto-acquisition range (0 = never auto-attacks)
  canSleep: boolean; // UnitData `cansleep`: Neutral Hostile creeps of this type sleep at night
  /** unitUI `hostilePal` / `special` / `campaign` — the World Editor's palette flags ("offered
   *  under Neutral Hostile", "hidden special unit", "campaign-only"). No match reads them except
   *  through `ChooseRandomCreep`, whose pool they are (UnitRegistry.chooseRandomCreep). */
  hostilePal?: boolean;
  special?: boolean;
  campaign?: boolean;
  weaponType: WeaponType; // weapTp1: normal = melee, instant = hitscan, the rest fly
  attackType: AttackType; // atkType1 → the damage table's row
  armorType: ArmorType; // defType → the damage table's column
  missileArt: string; // weapon-1 projectile model (MDX path, backslashes) — "" if melee
  missileSpeed: number; // projectile travel speed (world units/sec)
  // Projectile launch offset from the unit's origin, in its LOCAL frame — and the frame is
  // launchY FORWARD, launchX to the RIGHT, launchZ up (see the sim's launchPoint for the
  // rows and models that settle it), rotated by facing — UnitWeapons.slk launchx/y/z. e.g.
  // the Archmage fires his fireball from launchz=66 (rod height), the Archer from
  // launchy=62 (her bow, held out in front), the Frost Wyrm from launchy=115, launchz=-60
  // (its jaw, far forward and below the pivot), not from the unit's feet. impactZ is the
  // height the missile aims for on the target (impactz, 60 for most; a stated 0 on the
  // dragons — their breath lands at the feet).
  launchX: number;
  launchY: number;
  launchZ: number;
  impactZ: number;
  // Hero attributes (0 for non-heroes).
  strength: number;
  agility: number;
  intelligence: number;
  strPerLevel: number; // hero attribute growth per level (STRplus/AGIplus/INTplus)
  agiPerLevel: number;
  intPerLevel: number;
  primaryAttr: PrimaryAttribute; // None for non-heroes
  level: number;
  abilities: string[]; // innate abilities (UnitAbilities.slk abilList)
  heroAbilities: string[]; // learnable hero abilities in slot order (heroAbilList)
  autoAbility: string; // default autocast ability id (UnitAbilities.slk "auto"), "" = none
  classification: string[]; // UnitBalance "type": mechanical/undead/peon/ancient/… (lowercased)
}

/**
 * Is ability slot `id` (base `code`) the one `UnitAbilities.slk`'s `auto` column arms at birth?
 *
 * The column names the BASE CODE for a creep and the slot id for a player unit — and for a
 * player unit the two are the same string, which is how reading it as a slot id ever worked:
 *
 *     hmpr  auto=Ahea  abilList=Ahea,Ainf,Adis,Aihn      (the Priest: id === code)
 *     nomg  auto=Ablo  abilList=ACbb                     (the Ogre Magi: ACbb IS code Ablo)
 *     nkog  auto=Aslo  abilList=ACsw,ACdm                 (the Kobold Geomancer)
 *     ndtp  auto=Anhe  abilList=Anh1                      (the Dark Troll Shadow Priest)
 *
 * Every creep caster in the file is written the second way, so `def.autoAbility === id` armed
 * nothing on any of them: the Ogre Magi never Bloodlusted, the Geomancer never Slowed, the
 * Shadow Priest never Healed. Matched on either, in the order the column is read.
 */
/**
 * Is a unit type a HERO? The ID says so, not the row it was copied from: a type whose id begins
 * with an UPPERCASE letter is a hero, any other is not. A custom unit copied from a Peasant under
 * `Azzz` is a hero, a copy of the Paladin under `hzzz` is not, and `IsHeroUnitId` answers for
 * any id at all, one that names no type included (`Zzzz`). Hive "Game & Editor — Facts
 * Megathread" fact 69, measured on Reforged 3.0.x. Every stock row agrees with it (836 in
 * 1.30.4's UnitBalance.slk, 928 in Reforged's), which is why the install's own rows still read
 * it off `primary` below and only a map's custom ids are decided here (objectData.ts).
 */
export function heroUnitId(id: string): boolean {
  const c = id.charCodeAt(0);
  return c >= 65 && c <= 90; // 'A'..'Z'
}

/** The sight a unit is BORN with, by day and by night. UnitBalance's `sight`/`nsight` as written,
 *  except where the row gives NONE: a type with no day sight sees 1400 and one with no night
 *  sight sees its day sight (or 800) after dark. Those fallbacks are OURS and older than this
 *  function — they keep a map's object with an empty sight column from scouting nothing — and
 *  they live HERE, at the door, so that a 0 the live unit holds later (a script blinding it)
 *  means 0 (sim/vision.ts sightNow). */
export function bornSight(def: Pick<UnitDef, "sightDay" | "sightNight" | "sightDaySet" | "sightNightSet"> | undefined): { day: number; night: number } {
  // …and never where a MAP wrote the number. A 0 it wrote is "sees nothing": Warcraft: the
  // Beginning's Alchemy Recipes (`n61O`, `usid=0 usin=0`) is the player's own unit, standing
  // inside the sealed dungeon of its second chapter, and read as an empty column it lit 1400
  // units of the dungeon from the first second.
  const day = def?.sightDaySet ? def.sightDay : def?.sightDay || 1400;
  const night = def?.sightNightSet ? def.sightNight : def?.sightNight || def?.sightDay || 800;
  return { day, night };
}

export function autoArmed(def: { autoAbility: string }, id: string, code: string): boolean {
  return def.autoAbility !== "" && (def.autoAbility === id || def.autoAbility === code);
}

interface Row {
  string(key: string): string | undefined;
}

export class UnitRegistry {
  // Base (install) defs are immutable; a per-MAP overlay holds custom types + field
  // overrides from the map's war3map.w3u (see src/data/objectData.ts). get() checks the
  // overlay first, so a custom unit id resolves and an original-table override wins.
  // Cleared on map change (clearCustom) so one map's data never leaks into the next.
  constructor(private defs: Map<string, UnitDef>, private custom = new Map<string, UnitDef>()) {}

  get(id: string): UnitDef | undefined {
    return this.custom.get(id) ?? this.defs.get(id);
  }
  has(id: string): boolean {
    return this.custom.has(id) || this.defs.has(id);
  }
  all(): UnitDef[] {
    return [...new Map([...this.defs, ...this.custom]).values()]; // custom overrides base by id
  }
  get size(): number {
    return new Set([...this.defs.keys(), ...this.custom.keys()]).size;
  }
  byRace(race: string): UnitDef[] {
    return this.all().filter((d) => d.race === race);
  }
  /** The base (install) def for `id`, ignoring the custom overlay — the thing a
   *  custom unit clones from. */
  base(id: string): UnitDef | undefined {
    return this.defs.get(id);
  }
  /** ChooseRandomCreep(level) (common.j) — a random creep TYPE of that level, or undefined.
   *  Nothing in the install states the pool, so it was read off the real 1.30.4 client: 4000
   *  draws at each level on a Lordaeron Summer map gave exactly the rows below, all 28 of them.
   *   - Neutral Hostile palette (`hostilePal`), not a hidden `special` row, not a building or hero;
   *   - RACE `creeps`, whatever the palette says. Every `*`-tileset palette row of another race
   *     (the Zombie `nzom`, undead level 1; the Chaos orcs; the naga) was never drawn. A map
   *     relies on it: Test of Balance turns each stock unit it wants in its waves to `creeps`
   *     and keeps its scripted monsters `undead`, so without this day 1 could send `h01M`, a
   *     level-2 Mortar Team that hits for 1100;
   *   - on the map's TILESET (UnitBalance `tilesets`, "*" for anywhere), as jassdoc says: "the
   *     base tileset of the map". `tileset` undefined skips the filter (no map loaded yet).
   *  The `campaign` flag is NOT asked: the one `*` creep that carries it (`nglm`) was drawn.
   *  A map's custom creep joins it by keeping its base's flags, as a w3u copy does.
   *  `level` < 0 is any level (the rule common.j states for its item twin).
   *  The order is the registry's own (base rows, then the map's), so a seeded RNG draws the
   *  same type on every client. */
  chooseRandomCreep(level: number, rng: () => number, tileset?: string): UnitDef | undefined {
    const ts = tileset?.toUpperCase();
    const pool = this.all().filter((d) => d.hostilePal && d.race === "creeps" && !d.special && !d.isBuilding && !d.isHero
      && (level < 0 || d.level === level)
      && (!ts || d.tilesets.includes("*") || d.tilesets.includes(ts)));
    return pool.length ? pool[Math.floor(rng() * pool.length)] : undefined;
  }
  /**
   * The pool `ChooseRandomNPBuilding` draws from: "a random neutral passive building, such as
   * the 'Goblin Merchant' or 'Tavern' … not necessarily on the map already" (jassdoc). No file
   * lists it, so the pool is READ: the buildings UnitUI marks with a neutral-building minimap
   * icon (`nbmmIcon`) — the Tavern, the shops, the Mercenary Camps, the Goblin Laboratory, the
   * fountains — which is the engine's own answer to "which neutral buildings matter". That
   * reading is OURS. Registry order, so a seeded RNG draws the same type on every client.
   */
  chooseRandomNPBuilding(rng: () => number): UnitDef | undefined {
    const pool = this.all().filter((d) => d.isBuilding && d.minimapIcon && !d.special && !d.campaign);
    return pool.length ? pool[Math.floor(rng() * pool.length)] : undefined;
  }
  /** Add/override a def in the per-map overlay (custom object data). */
  setCustom(id: string, def: UnitDef): void {
    this.custom.set(id, def);
  }
  /** Drop all custom-object-data overrides (on map change). */
  clearCustom(): void {
    this.custom.clear();
  }
}

const SLK = {
  data: "Units\\UnitData.slk",
  balance: "Units\\UnitBalance.slk",
  ui: "Units\\UnitUI.slk",
  weapons: "Units\\UnitWeapons.slk",
  abilities: "Units\\UnitAbilities.slk",
};

// Canonical display names ("Great Hall", not the SLK's internal "ogre1") live
// in per-race INI string files.
const STRING_FILES = [
  "Units\\HumanUnitStrings.txt",
  "Units\\OrcUnitStrings.txt",
  "Units\\UndeadUnitStrings.txt",
  "Units\\NightElfUnitStrings.txt",
  "Units\\NeutralUnitStrings.txt",
  "Units\\CampaignUnitStrings.txt",
];

// Command-card icon (`art`) and grid position (`buttonpos`) live in the per-race
// UnitFunc INI files, not the SLKs.
const FUNC_FILES = [
  "Units\\HumanUnitFunc.txt",
  "Units\\OrcUnitFunc.txt",
  "Units\\UndeadUnitFunc.txt",
  "Units\\NightElfUnitFunc.txt",
  "Units\\NeutralUnitFunc.txt",
  "Units\\CampaignUnitFunc.txt",
];

export function loadUnitRegistry(vfs: DataSource): UnitRegistry {
  const table = (path: string): MappedData | null => {
    const bytes = vfs.rawBytes(path);
    return bytes ? new MappedData(decodeGameText(bytes)) : null;
  };
  const data = table(SLK.data);
  const balance = table(SLK.balance);
  const ui = table(SLK.ui);
  // A map in Reforged's layout files the model, sound and scale columns in UnitSkin.txt
  // (data/reforgedProfiles.ts); the row is UnitUI's either way.
  if (ui) for (const path of SKIN_FILES.unit) {
    const bytes = vfs.rawBytes(path);
    if (bytes) loadProfile(ui, decodeGameText(bytes));
  }
  const weapons = table(SLK.weapons);
  const abilities = table(SLK.abilities);

  const names = new MappedData();
  for (const path of STRING_FILES) {
    const bytes = vfs.rawBytes(path);
    if (bytes) names.load(decodeGameText(bytes));
  }
  const funcs = new MappedData();
  for (const path of FUNC_FILES) {
    const bytes = vfs.rawBytes(path);
    if (bytes) funcs.load(decodeGameText(bytes));
  }
  for (const path of SKIN_FILES.unit) {
    const bytes = vfs.rawBytes(path);
    if (bytes) loadProfile(funcs, decodeGameText(bytes));
  }
  backfillStrings(names, funcs);
  // …and the player's own hotkeys/tips/slots over the top of both, when Options → Gameplay →
  // "Hotkeys:" is on Custom (data/customKeys.ts). Here, at the table, rather than on each
  // `UnitDef` below: everything that reads a unit's Hotkey, Tip, Revivetip or Buttonpos reads
  // it through these two tables.
  layCustomKeys(names, funcs);

  const defs = new Map<string, UnitDef>();
  if (!data || !ui) return new UnitRegistry(defs);

  for (const id of Object.keys(data.map)) {
    const d = data.getRow(id) as Row | undefined;
    const u = ui.getRow(id) as Row | undefined;
    const file = u ? str(u, "file") : "";
    if (!file) continue; // header rows / non-placeable entries have no model

    const b = balance?.getRow(id) as Row | undefined;
    const w = weapons?.getRow(id) as Row | undefined;
    const a = abilities?.getRow(id) as Row | undefined;

    const strings = names.getRow(id) as Row | undefined;
    const fn = funcs.getRow(id) as Row | undefined;
    const [bx, by] = fn ? parseButtonPos(str(fn, "buttonpos")) : [0, 0];

    // Heroes: the base hp/manaN/def fields are the BASE values, and what a level-1 hero has is
    // base + attributes — Paladin: hp 100 + STR 22×25 = 650, manaN 0 + INT 17×15 = 255,
    // def 2 − 2 + AGI 13×0.3 = 3.9. Their attack base also gets the primary attribute
    // (Paladin dmg 0 + STR 22 + 2d6 = 24–34).
    //
    // The sum is done HERE and never read off `realhp`/`realm`/`realdef`. Those three columns are
    // Blizzard's own spreadsheet showing that same sum (all 264 hero rows of the install's four
    // UnitBalance tables agree with it to the last digit) and nothing the game needs — which is why
    // a map OPTIMISER that ships its own table drops them along with `mindmg1`/`avgdmg1`/`maxdmg1`.
    // Reading them gave every hero of such a map its base alone: MiniDota 0.49's Paladin was born
    // with 90 hit points and no mana at all.
    const primary = toPrimaryAttribute(b ? str(b, "primary") : "");
    const isHero = primary !== PrimaryAttribute.None; // only heroes carry a primary attribute
    const strAttr = b ? num(b, "STR", 0) : 0;
    const agiAttr = b ? num(b, "AGI", 0) : 0;
    const intAttr = b ? num(b, "INT", 0) : 0;
    const primaryVal =
      primary === PrimaryAttribute.Strength ? strAttr
      : primary === PrimaryAttribute.Agility ? agiAttr
      : primary === PrimaryAttribute.Intelligence ? intAttr
      : 0;

    // Both weapon slots. The primary (= the first one `weapsOn` enables) is flattened into the
    // legacy attack* fields afterwards, by syncPrimaryWeapon. A unit with no weapons row, or
    // with weapsOn=0 (every building, the Scout Tower), ends up with no slots at all and
    // simply cannot attack.
    const slots = weaponSlots(w, fn, primaryVal, u);
    const animProps = fn ? (str(fn, "Animprops") || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
    const attachAnimProps = fn ? (str(fn, "Attachmentanimprops") || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
    const attachLinkProps = fn ? (str(fn, "Attachmentlinkprops") || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) : [];

    defs.set(id, {
      id,
      name: (strings && str(strings, "Name")) || (u && (str(u, "Name") || str(u, "name"))) || id,
      typeName: u ? str(u, "name") : "",
      race: d ? str(d, "race") : "",
      tilesets: (b ? str(b, "tilesets") : "").split(",").map((s) => s.trim().toUpperCase()).filter((s) => s && s !== "_" && s !== "-"),
      model: unitModelPath(vfs, file, u ? num(u, "fileVerFlags", 0) : 0),
      modelScale: u ? num(u, "modelScale", 1) : 1,
      occlusionHeight: u ? num(u, "occH", 0) : 0,
      selScale: u ? num(u, "scale", 1) : 1,
      selZ: u ? num(u, "selZ", 0) : 0,
      animWalkSpeed: u ? num(u, "walk", 0) : 0,
      animRunSpeed: u ? num(u, "run", 0) : 0,
      animBlend: u ? num(u, "blend", 0.15) : 0.15,
      animProps,
      attachAnimProps,
      attachLinkProps,
      soundSet: u ? str(u, "unitSound") : "",
      // "Art - Tinting Color": three 0–255 columns, absent on an untinted row. See UnitDef.tint.
      tint: u ? [num(u, "red", 255) / 255, num(u, "green", 255) / 255, num(u, "blue", 255) / 255] : [1, 1, 1],
      targType: (d ? str(d, "targType") : "").toLowerCase().trim(),
      weaponSound: "", // a view of the primary slot — syncPrimaryWeapon fills it below
      lumberSound: soundBase(u ? str(u, "weap2") : ""),
      armorSound: soundBase(u ? str(u, "armor") : ""),
      icon: fn ? str(fn, "art") : "",
      specialArt: fn ? mdxPath(str(fn, "specialart")) : "",
      ...(fn && str(fn, "Casterupgradeart")
        ? {
            casterUpgradeArt: str(fn, "Casterupgradeart"),
            casterUpgradeNames: casterNames(strings ? str(strings, "Casterupgradename") : ""),
            casterUpgradeTips: casterTips(strings ? str(strings, "Casterupgradetip") : ""),
          }
        : {}),
      // Tooltip text (Name/Tip/Ubertip/Hotkey) lives in the per-race *UnitStrings*
      // INI, NOT the *UnitFunc* INI (which only holds art/buttonpos/missile). The
      // description was previously read from `fn` → always empty → generic fallback.
      description: strings ? rawTip(str(strings, "Ubertip")) : "",
      tip: strings ? rawTip(str(strings, "Tip")) : "",
      reviveTip: strings ? rawTip(str(strings, "Revivetip")) : "",
      awakenTip: strings ? rawTip(str(strings, "Awakentip")) : "",
      hotkey: strings ? (str(strings, "Hotkey").trim()[0] ?? "").toUpperCase() : "",
      buttonX: bx,
      buttonY: by,
      isHero,
      properNames: strings
        ? str(strings, "Propernames").split(",").map((s) => s.trim()).filter(Boolean)
        : [],
      priority: d ? num(d, "prio", 0) : 0, // UnitData `prio` — WC3 selection-order priority
      buffType: ((d ? str(d, "buffType") : "") || "").toLowerCase().trim().replace(/^[-_]$/, ""),
      // A row that states no size takes ONE seat — the reading 518 of the 836 rows write out.
      cargoSize: Math.max(1, d ? num(d, "cargoSize", 1) : 1),
      moveType: toMoveType(d ? str(d, "movetp") : ""),
      isBuilding: (b ? num(b, "isbldg", 0) : 0) === 1,
      pathTex: d ? str(d, "pathTex") : "",
      requirePlace: ((b ? str(b, "requirePlace") : "") || "").toLowerCase().trim().replace(/^[-_]$/, ""),
      preventPlace: placeList(b ? str(b, "preventPlace") : ""),
      waterRadius: d ? num(d, "requireWaterRadius", 0) : 0,
      uberSplat: u ? str(u, "uberSplat") : "", // building ground-texture code (UberSplatData.slk)
      minimapIcon: (u ? num(u, "nbmmIcon", 0) : 0) === 1,
      hideOnMinimap: (u ? num(u, "hideOnMinimap", 0) : 0) === 1,
      // Shadow decal art + geometry (see UnitDef). "_" (SLK "none") → "".
      unitShadow: u ? shadowName(str(u, "unitShadow")) : "",
      buildingShadow: u ? shadowName(str(u, "buildingShadow")) : "",
      shadowW: u ? num(u, "shadowW", 0) : 0,
      shadowH: u ? num(u, "shadowH", 0) : 0,
      shadowX: u ? num(u, "shadowX", 0) : 0,
      shadowY: u ? num(u, "shadowY", 0) : 0,
      speed: b ? num(b, "spd", 0) : 0,
      minSpeed: b ? num(b, "minSpd", 0) : 0,
      maxSpeed: b ? num(b, "maxSpd", 0) : 0,
      // "-" is NOT a missing value here, it is "no turn rate" — so it must not fall back to
      // the 0.5 default the way `num` would. See UnitDef.turnRate: 0 = this thing never rotates.
      // Neither is an EMPTY cell in a row that exists: a map optimizer (the "widgetizer" that
      // bakes a map's object data into SLKs of its own) drops every "-" cell on the way out —
      // DotA 6.77b's UnitData.slk has 838 rows with no turnRate at all and not one "-", the
      // stock table 216 dashes and no blank — so reading a blank as 0.5 swivelled every
      // Ziggurat-based tower on the map toward what it shot at. Only a unit with NO UnitData
      // row at all takes the default.
      turnRate: d ? num(d, "turnrate", 0) : 0.5,
      orientInterp: d ? num(d, "orientInterp", 0) : 0,
      maxPitch: u ? num(u, "maxPitch", 0) : 0,
      maxRoll: u ? num(u, "maxRoll", 0) : 0,
      elevRad: u ? num(u, "elevRad", 0) : 0,
      moveHeight: d ? num(d, "moveheight", 0) : 0,
      propWin: d ? num(d, "propWin", 60) : 60,
      // Layering quirk: collision lives in UnitBalance.slk in the
      // expansion/patch MPQs but in UnitData.slk in the RoC base.
      collision: (b && num(b, "collision", 0)) || (d ? num(d, "collision", 0) : 0),
      // Sight radii live in UnitBalance.slk (`sight` day / `nsight` night). Verified
      // against the real game data; buildings use the same fields (Town Hall 900/600).
      sightDay: b ? num(b, "sight", 0) : 0,
      sightNight: b ? num(b, "nsight", 0) : 0,
      // UnitData.slk `death` — how long this type takes to die. See UnitDef.deathTime.
      deathTime: d ? num(d, "death", 0) : 0,
      points: d ? num(d, "points", 0) : 0,
      deathType: d ? num(d, "deathType", 3) : 3,
      hitPoints: (b ? num(b, "hp", 0) : 0) + (isHero ? strAttr * gameNum("StrHitPointBonus") : 0),
      hpRegen: b ? num(b, "regenHP", 0) : 0,
      regenType: toRegenType(b ? str(b, "regenType") : ""),
      mana: (b ? num(b, "manaN", 0) : 0) + (isHero ? intAttr * gameNum("IntManaBonus") : 0),
      manaStart: b ? num(b, "mana0", 0) : 0,
      manaRegen: b ? num(b, "regenMana", 0) : 0,
      // NOT rounded: armour is a real in WC3 and a hero's is fractional off its Agility
      // (2.6 on a Death Knight — 1 − 2 + 12×0.3). The info panel prints 3, and the
      // Armor slab's "Damage Reduction: 13%" is only right off the 2.6.
      armor: snapArmor((b ? num(b, "def", 0) : 0) + (isHero ? gameNum("AgiDefenseBase") + agiAttr * gameNum("AgiDefenseBonus") : 0)),
      defUp: b ? num(b, "defUp", 0) : 0,
      stockMax: b ? num(b, "stockMax", 0) : 0,
      stockRegen: b ? num(b, "stockRegen", 0) : 0,
      stockStart: b ? num(b, "stockStart", 0) : 0,
      upgradesUsed: b ? (str(b, "upgrades") || "").split(",").map((s) => s.trim()).filter(Boolean) : [],
      foodUsed: b ? num(b, "fused", 0) : 0,
      foodMade: b ? num(b, "fmade", 0) : 0,
      goldCost: b ? num(b, "goldcost", 0) : 0,
      lumberCost: b ? num(b, "lumbercost", 0) : 0,
      buildTime: b ? num(b, "bldtm", 0) : 0,
      // The repair basis, which defaults to the BUILD basis only when the row states none —
      // every structure states all three. See UnitDef.goldRep.
      goldRep: b ? num(b, "goldRep", num(b, "goldcost", 0)) : 0,
      lumberRep: b ? num(b, "lumberRep", num(b, "lumbercost", 0)) : 0,
      repairTime: b ? num(b, "reptm", num(b, "bldtm", 0)) : 0,
      bountyDice: b ? num(b, "bountydice", 0) : 0,
      bountySides: b ? num(b, "bountysides", 0) : 0,
      bountyPlus: b ? num(b, "bountyplus", 0) : 0,
      lumberBountyDice: b ? num(b, "lumberbountydice", 0) : 0,
      lumberBountySides: b ? num(b, "lumberbountysides", 0) : 0,
      lumberBountyPlus: b ? num(b, "lumberbountyplus", 0) : 0,
      weapons: slots,
      // The eleven "Attack 1" summary fields below are a VIEW of the primary slot, filled in
      // by syncPrimaryWeapon() once the def exists — the same call a map's overrides run
      // through — so nothing here can state what the slot does not. (Missile art and speed
      // come from the per-race UnitFunc.txt rather than UnitWeapons.slk: Archmage
      // FireBallMissile, Archer ArrowMissile.)
      attackDamage: 0,
      attackDice: 0,
      attackSides: 0,
      attackCooldown: 0,
      attackDamagePoint: 0,
      attackBackswing: 0,
      // castpt/castbsw live in UnitWeapons.slk alongside the attack timing (they
      // apply to the unit's casting, not to any one weapon). Default 0 → an instant
      // cast / no backswing for units with no weapons row (wards, most summons).
      castPoint: w ? num(w, "castpt", 0) : 0,
      minRange: w ? num(w, "minRange", 0) : 0, // UnitWeapons `minRange` — the artillery dead zone
      castBackswing: w ? num(w, "castbsw", 0) : 0,
      attackRange: 0,
      acquireRange: w ? num(w, "acquire", 0) : 0,
      canSleep: (d ? num(d, "cansleep", 0) : 0) === 1,
      hostilePal: (u ? num(u, "hostilePal", 0) : 0) === 1,
      special: (u ? num(u, "special", 0) : 0) === 1,
      campaign: (u ? num(u, "campaign", 0) : 0) === 1,
      weaponType: WeaponType.None,
      attackType: AttackType.None,
      armorType: toArmorType(b ? str(b, "defType") : ""),
      missileArt: "",
      missileSpeed: 900,
      // Launch/impact offsets live in UnitWeapons.slk (launchx/y/z, impactz). Verified
      // against the real game data: Archmage launchx=15/launchz=66, Archer launchy=62.
      launchX: w ? num(w, "launchx", 0) : 0,
      launchY: w ? num(w, "launchy", 0) : 0,
      launchZ: w ? num(w, "launchz", 0) : 0,
      impactZ: w ? num(w, "impactz", 0) : 0,
      strength: strAttr,
      agility: agiAttr,
      intelligence: intAttr,
      strPerLevel: b ? num(b, "STRplus", 0) : 0,
      agiPerLevel: b ? num(b, "AGIplus", 0) : 0,
      intPerLevel: b ? num(b, "INTplus", 0) : 0,
      primaryAttr: primary,
      // Heroes spawn at level 1. UnitBalance's `level` for heroes is 5 (their
      // creep-threat/bounty level), which wrongly showed newly-trained heroes as
      // Level 5. With no XP/leveling system yet, pin trained heroes to level 1.
      level: isHero ? 1 : b ? num(b, "level", 0) : 0,
      // Trimmed like every other list here: `nhyd` (the Hydra) is `"Aspo, Aspt"`, the one stock
      // row with a space, and an untrimmed `" Aspt"` misses its row — so the Hydra never split
      // into its hatchlings on death (issue #354).
      abilities: a ? (str(a, "abilList") || "").split(",").map((s) => s.trim()).filter(Boolean) : [],
      heroAbilities: a ? (str(a, "heroAbilList") || "").split(",").map((s) => s.trim()).filter(Boolean) : [],
      autoAbility: a ? str(a, "auto") : "",
      classification: b ? (str(b, "type") || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean) : [],
    });
    syncPrimaryWeapon(defs.get(id)!); // fill the attack* view from the slots just built
  }
  return new UnitRegistry(defs);
}

/**
 * The missile model a weapon slot ACTUALLY shows. **The one place this rule lives** — the SLK
 * loader, a map's `war3map.w3u` overrides and the sim all ask here, so a stock hero, a retuned
 * one and a brand-new custom unit are decided by the same line.
 *
 * `weapTp` is the only column with a vote, and it has three answers:
 *
 *   `normal`    MELEE. No art at all, however the row is written. This is the whole
 *               Warden/Demon Hunter class of bug: every hero ships a switched-off slot 2
 *               (`weapsOn` = 1, `missile`, range 500) that an orb wakes as an air attack
 *               (docs/orbs.md, `DataE` = "Enabled Attack Index"), and the ONE `Missileart` on
 *               the hero's UnitFunc row belongs to THAT slot. WardenMissile,
 *               DemonHunterMissile, BrewmasterMissile and GargoyleMissile occur nowhere else
 *               in the install — no ability, no other unit — so letting the melee slot inherit
 *               one invents a projectile the game never throws, and a missile impact sound
 *               where WC3 plays none.
 *   `instant`   RANGED hitscan. The art IS shown, but as a one-shot burst on the unit struck
 *               rather than a thing in flight — all six stock instant slots name a
 *               `*Impact.mdx` carrying a lone "Birth" sequence (see World.tickSwing).
 *   the rest    A travelling projectile (launchesMissile).
 */
export function slotMissileArt(w: WeaponSlotDef): string {
  return isRangedWeapon(w.weaponType) ? w.missileArt : "";
}

/**
 * Re-derive a UnitDef's flat "Attack 1" summary from its weapon SLOTS — the slots are the
 * truth, these fields are a view of the primary one (the first `weapsOn` enables).
 *
 * Called at load and again after a map's overrides land, so the two can never drift. They did:
 * every `ua1*` setter used to write the slot AND its own copy of the summary by hand, which is
 * how `missileArt` ended up stating something `weapTp` disagreed with — and `uaen` ("Attacks
 * Enabled") could move which slot is primary without any of the summary following it.
 */
export function syncPrimaryWeapon(def: UnitDef): void {
  const prime = def.weapons.find((s) => s.enabled) ?? def.weapons[0];
  if (!prime) return; // no weapons row at all (every building, the Scout Tower) — nothing to view
  def.attackDamage = prime.damage;
  def.attackDice = prime.dice;
  def.attackSides = prime.sides;
  def.attackCooldown = prime.cooldown;
  def.attackDamagePoint = prime.damagePoint;
  def.attackBackswing = prime.backswing;
  def.attackRange = prime.range;
  def.weaponType = prime.weaponType;
  def.attackType = prime.attackType;
  def.missileArt = slotMissileArt(prime);
  def.missileSpeed = prime.missileSpeed;
  def.weaponSound = prime.weaponSound;
}

/** A weapon/armour sound base as the SLK writes it, or "" for "this row names none". The
 *  tables spell absence three ways — an empty cell, "_" and "-" — and only "" may reach a
 *  row key, since "_" + "Flesh" is a lookup that quietly finds nothing. */
function soundBase(v: string): string {
  const s = (v || "").trim();
  return s === "_" || s === "-" ? "" : s;
}

/** `Casterupgradename=Initiate, Adept, Master` — one name per research level, level 0 first. */
export function casterNames(v: string): string[] {
  return v.split(",").map((s) => s.replace(/^\s*"|"\s*$/g, "").trim()).filter(Boolean);
}

/** `Casterupgradetip="- Curse","- Curse|n- Anti-magic Shell",…` — one QUOTED body per level. The
 *  seam is the `","` between them, as in upgrades.ts `quotedList`: a spell's name may hold a
 *  comma of its own. */
export function casterTips(v: string): string[] {
  return v ? v.split(/"\s*,\s*"/).map((s) => s.replace(/^\s*"|"\s*$/g, "").trim()) : [];
}

// WC3 tooltip text (Tip/Ubertip) uses |cAARRGGBB…|r colour codes and |n line
// breaks. That markup IS the tooltip's formatting, so only the surrounding quotes
// the reader leaves on come off here; the HUD renders the rest (src/ui/wc3Text.ts).
function rawTip(v: string): string {
  return v.replace(/^"|"$/g, "").trim();
}

/** Both weapon slots of a UnitWeapons row. A slot exists only if it declares Targets
 *  Allowed (`targs`) — the SLK writes "_" in every column of an undeclared slot. `enabled`
 *  is that slot's bit in `weapsOn`; a slot can exist and be OFF, which is the whole point
 *  of the `renw` upgrades (see WeaponSlotDef).
 *
 *  `ui` is the unit's UnitUI row, read for ONE thing: the weapon-sound fallback. WC3 writes
 *  that sound down TWICE, in two tables, and neither copy is complete:
 *
 *    UnitWeapons `weapType1/2`  the per-ATTACK sound, and the one the object editor exposes
 *                               ("Attack 1 - Weapon Sound", `ucs1`/`ucs2`).
 *    UnitUI      `weap1/2`      a unit-level pair that usually says the same thing.
 *
 *  183 armed units agree. 60 name a sound ONLY on the slot — the Warden (MetalHeavySlice),
 *  Maiev, the Dreadlord, Anub'arak, the Mountain Giant, and every spider, turtle and murgul
 *  — and reading UnitUI alone left all 60 landing blows in total silence, which is the
 *  Warden bug. 36 name one ONLY in UnitUI (the Keeper of the Grove, Cenarius, Sylvanas…),
 *  and 32 of those carry no SND "K" event either, so reading the slot alone would silence
 *  THEM. So: the slot's own sound, and UnitUI only when the slot names none. (All 60 + 36
 *  pair with their target's material to name a real UnitCombatSounds row — checked against
 *  the install by tools/tests/sim-weapon-sound-test.cjs.) */
function weaponSlots(w: Row | undefined, fn: Row | undefined, primaryVal: number, ui: Row | undefined): WeaponSlotDef[] {
  if (!w) return [];
  const mask = num(w, "weapsOn", 0);
  // `Missileart` / `Missilespeed` (UnitFunc.txt) are themselves per-slot comma lists when the
  // unit has two attacks: the Flying Machine's is "GyroCopterImpact.mdl,GyroCopterMissile.mdl"
  // at speeds 2000,900 — the air shot and the bombs. One entry serves both slots (the Gryphon
  // fires the same hammer at ground and air).
  const arts = (fn ? str(fn, "missileart") : "").split(",").map((s) => s.trim()).filter(Boolean);
  const speeds = (fn ? str(fn, "missilespeed") : "").split(",").map((s) => parseFloat(s.trim())).filter((n) => !Number.isNaN(n));
  // …and `Missilearc` the same way: the Guard Tower's is "0.0,0.15" (its bolt, then its arrow).
  const arcs = (fn ? str(fn, "missilearc") : "").split(",").map((s) => parseFloat(s.trim())).filter((n) => !Number.isNaN(n));
  const out: WeaponSlotDef[] = [];
  for (const n of [1, 2]) {
    const targets = list(str(w, `targs${n}`));
    if (!targets.length) continue; // the row declares no such slot
    const weaponType = toWeaponType(str(w, `weapTp${n}`));
    out.push({
      slot: n - 1,
      enabled: (mask & (1 << (n - 1))) !== 0,
      targets,
      damage: num(w, `dmgplus${n}`, 0) + primaryVal,
      dice: num(w, `dice${n}`, 0),
      sides: num(w, `sides${n}`, 0),
      cooldown: num(w, `cool${n}`, 0),
      damagePoint: num(w, `dmgpt${n}`, 0),
      backswing: num(w, `backSw${n}`, 0),
      range: num(w, `rangeN${n}`, 0),
      // Every armed stock row states its buffer, so the fallback is only ever reached by a
      // custom row that dropped the column — and 584 of the 587 that state one say 250.
      rangeBuffer: num(w, `RngBuff${n}`, 250),
      weaponType,
      attackType: toAttackType(str(w, `atkType${n}`)),
      weaponSound: soundBase(str(w, `weapType${n}`)) || soundBase(ui ? str(ui, `weap${n}`) : ""),
      // …as DECLARED. Whether it is ever shown is `weapTp`'s call and is asked at every use
      // site through slotMissileArt() — never gated here, because a map may flip `weapTp`
      // (`ua1w`) on this very slot afterwards and clearing the art now would lose it.
      missileArt: mdxPath(arts[n - 1] ?? arts[0] ?? ""),
      missileSpeed: speeds[n - 1] ?? speeds[0] ?? 900,
      missileArc: arcs[n - 1] ?? arcs[0] ?? 0,
      spillDist: num(w, `spillDist${n}`, 0),
      spillRadius: num(w, `spillRadius${n}`, 0),
      damageLoss: num(w, `damageLoss${n}`, 0),
      areaFull: num(w, `Farea${n}`, 0),
      areaHalf: num(w, `Harea${n}`, 0),
      areaQuarter: num(w, `Qarea${n}`, 0),
      // …and only when the row states NOTHING does a ring take the fraction it is named for.
      areaHalfFactor: num(w, `Hfact${n}`, 0.5),
      areaQuarterFactor: num(w, `Qfact${n}`, 0.25),
      splashTargets: list(str(w, `splashTargs${n}`)),
      targetCount: num(w, `targCount${n}`, 1),
      // The column is missing on a custom row that never thought about it; an attack that
      // exists is one you can aim, so "not stated" reads as shown — only an explicit 0 hides it.
      showUI: num(w, `showUI${n}`, 1) !== 0,
    });
  }
  return out;
}

/**
 * A slot the table leaves UNDECLARED, as the object editor shows it when a map fills one in
 * (objectData.ts `declareSlots`). These are the stock rows' own values for such a slot, the same
 * on every one of them: no number at all except one target, `atkType` "normal" and `showUI` 1.
 */
export function undeclaredSlot(slot: 0 | 1, primaryVal: number): WeaponSlotDef {
  return {
    slot, enabled: false, targets: [], damage: primaryVal, dice: 0, sides: 0, cooldown: 0,
    damagePoint: 0, backswing: 0, range: 0, rangeBuffer: 250, weaponType: WeaponType.None,
    attackType: AttackType.Normal, weaponSound: "", missileArt: "", missileSpeed: 900, missileArc: 0,
    spillDist: 0, spillRadius: 0, damageLoss: 0, areaFull: 0, areaHalf: 0, areaQuarter: 0,
    areaHalfFactor: 0.5, areaQuarterFactor: 0.25, splashTargets: [], targetCount: 1, showUI: true,
  };
}

/** A comma-separated token list, minus the SLK's "-"/"_" empties, lowercased. */
function list(v: string): string[] {
  return v.split(",").map((s) => s.trim().toLowerCase()).filter((s) => s && s !== "_" && s !== "-");
}

// A unit's model file (UnitUI `file`, no extension) → the .mdx to load. Some models ship an SD
// variant suffixed `_V1` that carries EXTRA sequences the plain file omits — notably
// HeadHunter_V1.mdx holds the Troll Berserker's "* Alternate" clips that HeadHunter.mdx lacks.
// We only reach for `_V1` when the unit actually needs those alternate clips (its Animprops name
// `alternate`), since forcing `_V1` on every unit swaps sequence sets in ways that break some
// models' idle/stand pickers; everything else keeps the plain `.mdx`.
/**
 * The model a unit type draws, honouring UnitUI's `fileVerFlags` (UnitMetaData `uver`, type
 * "versionFlags"): bit `1 << version` set means the type has a model of its own for that game
 * VERSION, at `<file>_V<version>.mdx` — the same `_V0`/`_V1` suffix war3skins keys carry
 * (edition.ts versionIndex: 0 Reign of Chaos, 1 The Frozen Throne).
 *
 * Nineteen rows carry `2` in every one of the four table sets and no row carries anything
 * else, and they are exactly the install's thirteen `_V1.mdx` twins: the Demolisher (`ocat`,
 * `ncat` — catapult_V1.mdx wears `Textures\Demolisher.blp` where Catapult.mdx wears
 * `Catapult.blp`), the Ballista, Gyrocopter, Priest, Sorceress, both War Wagon rows, the
 * Headhunter and Berserker, the Lich and Kel'Thuzad, the Fel Hound and the five Murlocs. So
 * The Frozen Throne draws the `_V1` model and Reign of Chaos the plain one.
 *
 * This replaced a guess — "take `_V1` when the type's Animprops say alternate" — which found
 * the Berserker's (HeadHunter_V1 holds its alternate clips) and missed the other seventeen. A
 * flagged twin the install does not ship falls back to the plain file.
 */
function unitModelPath(vfs: DataSource, file: string, verFlags: number): string {
  // The stock table writes the column bare (`units\human\Footman\Footman`), but nothing makes a
  // map's own `Units\UnitUI.slk` do so: a hand-edited one carries the extension the author
  // typed — `units\orc\WolfRider\WolfRider.mdl`, `cloud7777.mdx` (DotA v6.77b AI Fun, eleven
  // rows) — and the game takes either. Appended to blindly that asked for `WolfRider.mdl.mdx`,
  // which is in no archive, so those heroes had no body. Same rule as objectData's `normModel`.
  const base = file.trim().replace(/\//g, "\\").replace(/\.(mdl|mdx)$/i, "");
  const v = versionIndex();
  const twin = `${base}_V${v}.mdx`;
  return verFlags & (1 << v) && vfs.exists(twin) ? twin : `${base}.mdx`;
}

// A .mdl model path from the Func profile → the .mdx the MPQ actually ships.
function mdxPath(v: string): string {
  if (!v) return "";
  const p = v.replace(/\//g, "\\").replace(/\.mdl$/i, "");
  return /\.mdx$/i.test(p) ? p : `${p}.mdx`;
}

// "buttonpos" is "col,row" on the 4×3 command grid; default top-left.
function parseButtonPos(v: string): [number, number] {
  const m = /(\d+)\s*,\s*(\d+)/.exec(v);
  return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : [0, 0];
}

// SLK cells use "-" for "none"; treat that (and missing) as empty/default.
function str(row: Row, key: string): string {
  const v = row.string(key);
  return v === undefined || v === "-" ? "" : v;
}
// Shadow texture code as stored in UnitUI.slk: "_" is the SLK's "none" sentinel → "".
function shadowName(v: string): string {
  return v === "_" ? "" : v;
}
/** A `preventPlace` cell as its words: lowercased, "_" (the SLK's none) as an empty list. */
export function placeList(cell: string): string[] {
  return cell.split(",").map((w) => w.trim().toLowerCase()).filter((w) => w && w !== "_" && w !== "-");
}

function num(row: Row, key: string, fallback: number): number {
  const v = row.string(key);
  if (v === undefined || v === "-") return fallback;
  const n = parseFloat(v);
  return Number.isNaN(n) ? fallback : n;
}

/**
 * A destructible's unit def — how a gate, a crate or a barricade becomes something the sim
 * can hold, hit and kill (issue: "the gate cannot be targeted").
 *
 * WC3's own class tree has a destructable and a unit meeting one level up: both are
 * `CWidget`s, which is where life, the collider and "can this be attacked" live
 * (docs/reverse-engineering/tinkerworx-repos.md). Our sim only ever had units, so a
 * destructible existed as map geometry and a JASS handle and nothing else — no life to
 * spend, no body to stand next to, no identity a weapon could match. Rather than grow a
 * second combat path beside the unit one, an attackable destructible becomes a real sim
 * unit built from THIS def, and every existing rule — approach, fan-out, damage point,
 * backswing, death — applies to it unchanged.
 *
 * What the destructible data actually says (`Units\DestructableData.slk`):
 *   • `targType` is the weapon-target class, and weapons really do name it: every melee
 *     unit carries `ground,structure,debris,item,ward`, so `debris` (the gates and crates)
 *     is attackable by anyone and `bridge`/`decoration` are attackable by no one.
 *   • `armor` is the MATERIAL struck (Wood/Stone/Flesh) — the same thing a unit's UnitUI
 *     `armor` column is, i.e. the impact SOUND. It is not a damage-table class, and there
 *     is no destructable row in the table (`DamageBonus*` carries exactly the eight unit
 *     armour classes), so a blow lands undivided: `ArmorType.Unknown`, which the damage
 *     table already resolves to a 1.0 multiplier.
 *   • `radius` is the collider; `selectable` decides whether a click can pick it up at all.
 *
 * Everything a unit is and a destructible is not is zeroed here rather than left to a
 * default: no speed, no sight (it reveals nothing for anybody), no food, no weapons, no
 * bounty and no XP (`level` 0 — killing a gate levels nobody).
 */
export function destructibleUnitDef(d: {
  typeId: string;
  name: string;
  maxLife: number;
  radius: number;
  /** `selcircsize` — the DIAMETER of the game's selection circle, in world units. */
  selCircle: number;
  armorSound: string;
  targType: string;
  /** Bust for the portrait pane, already resolved to a real `.mdx` (or "" for none). */
  portraitModel: string;
}): UnitDef {
  return {
    // Prefixed so it can never collide with a real unit id in the registry — a
    // destructible type code (`LTe1`) and a unit type code are the same four characters
    // drawn from different tables.
    id: `dest:${d.typeId}`,
    name: d.name || "Destructible",
    typeName: "destructible",
    race: "other",
    tilesets: [],
    // The renderer never spawns a body for one of these (the doodad batch already drew it),
    // so `model` is read for exactly one thing: the selection portrait. The data ships a
    // dedicated bust for that — the doodad's own model is a piece of terrain.
    model: d.portraitModel,
    modelScale: 1,
    occlusionHeight: 0,
    // The selection circle, which is the field the CLICK is measured against, and it is
    // NOT `radius`. `radius` is the "Elevation Sample Radius" — 50 on every gate in the
    // game, so a 640-unit-long Elven Gate could only be picked within a stride of its
    // centre, and the far half of it read as terrain. `selcircsize` ("Selection Size -
    // Game") is what the data sizes a selection by, and it says 512 for those same gates,
    // 128 for a tree, 60 for a crate. `selScale` is a MULTIPLE of the 72-unit circle a
    // unit at scale 1 wears (SEL_RADIUS_PER_SCALE), so the diameter converts by 72.
    selScale: (d.selCircle || d.radius * 2 || 72) / 72,
    selZ: 0,
    animWalkSpeed: 0,
    animRunSpeed: 0,
    animBlend: 0.15,
    animProps: [],
    attachAnimProps: [],
    attachLinkProps: [],
    soundSet: "",
    tint: [1, 1, 1],
    // A destructible's own weapon-target class is carried in `classification` (see the tail of
    // this def) because that is where SimUnit.targetKey reads it from; this field is the UNIT
    // table's column and a destructible has no row in it.
    targType: "",
    weaponSound: "",
    lumberSound: "",
    armorSound: d.armorSound,
    icon: "",
    description: "",
    tip: "",
    reviveTip: "",
    awakenTip: "",
    hotkey: "",
    buttonX: 0,
    buttonY: 0,
    isHero: false,
    properNames: [],
    priority: 0,
    buffType: "",
    cargoSize: 1, // a destructible is never carried
    moveType: MoveType.None,
    // Not a BUILDING: `isBuilding` carries a tail of building behaviour with it (rally
    // points, a production queue, repair, the "structure" weapon-target key). Immobility
    // comes from MoveType.None and speed 0 instead, and the target key from `targType`.
    isBuilding: false,
    pathTex: "", // the map loader already stamped the destructible's own footprint
    requirePlace: "", // a destructible is never PLACED by a player
    preventPlace: [],
    waterRadius: 0,
    uberSplat: "",
    minimapIcon: false,
    unitShadow: "",
    buildingShadow: "",
    shadowW: 0,
    shadowH: 0,
    shadowX: 0,
    shadowY: 0,
    speed: 0,
    minSpeed: 0,
    maxSpeed: 0,
    turnRate: 0,
    orientInterp: 0,
    maxPitch: 0,
    maxRoll: 0,
    elevRad: 0,
    moveHeight: 0,
    propWin: 60,
    collision: d.radius,
    sightDay: 0,
    sightNight: 0,
    deathTime: 0,
    points: 0,
    hitPoints: d.maxLife,
    hpRegen: 0,
    regenType: RegenType.None,
    mana: 0,
    manaStart: 0,
    manaRegen: 0,
    armor: 0,
    defUp: 0,
    stockMax: 0,
    stockRegen: 0,
    stockStart: 0,
    upgradesUsed: [],
    foodUsed: 0,
    foodMade: 0,
    goldCost: 0,
    lumberCost: 0,
    buildTime: 0,
    goldRep: 0, // a destructible is never repaired
    lumberRep: 0,
    repairTime: 0,
    bountyDice: 0,
    bountySides: 0,
    bountyPlus: 0,
    lumberBountyDice: 0,
    lumberBountySides: 0,
    lumberBountyPlus: 0,
    weapons: [],
    attackDamage: 0,
    attackDice: 0,
    attackSides: 0,
    attackCooldown: 0,
    attackDamagePoint: 0,
    attackBackswing: 0,
    castPoint: 0,
    castBackswing: 0,
    attackRange: 0,
    acquireRange: 0,
    canSleep: false,
    weaponType: WeaponType.None,
    attackType: AttackType.None,
    // See the header: no destructable row in the damage table → no multiplier.
    armorType: ArmorType.Unknown,
    missileArt: "",
    missileSpeed: 0,
    launchX: 0,
    launchY: 0,
    launchZ: 0,
    impactZ: 0,
    strength: 0,
    agility: 0,
    intelligence: 0,
    strPerLevel: 0,
    agiPerLevel: 0,
    intPerLevel: 0,
    primaryAttr: PrimaryAttribute.None,
    level: 0,
    abilities: [],
    heroAbilities: [],
    autoAbility: "",
    // The weapon-target class, verbatim from `targType`. SimUnit.targetKey reads it.
    classification: [`targ:${d.targType}`],
  };
}
