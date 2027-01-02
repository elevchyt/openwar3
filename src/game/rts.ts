import { GROUP_KEYS, groupEntry, type ControlGroupEntry } from "./groupSummary";
import type { MatchCheat } from "../data/cheats";
import { applyFix, type Fix } from "./replayFix";
import { bloodScale, stepBloodGrowth, type BloodGrowth } from "./bloodGrowth";
import { aimsAtTree, isWardTarget } from "../sim/targeting";
import { WidgetState } from "mdx-m3-viewer/dist/cjs/viewer/handlers/w3x/widget";
import { jassOwnerOf, SimWorld, TOWN_PORTAL_AIM, weaponsFromDef, inventoryCapacity, isOffField, isChanneled, CREEP_CAMP_ACQUIRE_RANGE, BUILD_START_HP_FRAC, ANIM_FOR_DURATION, HERO_FADE_TIME, HERO_DISSIPATE_TIME, type WorkerState, type SimUnit, type SimMine, type SimItem, type BuildingState, type QueuedOrder, type RallyKind, type SimAbility, type HeroInit, type SimLightning, type CombatText, type FallenHero, type SimSpellEffect, type StoredUnitState, type HeldItem } from "../sim/world";
import { TOWN_PORTAL_CODE, abilityReach } from "./rangeIndicator";
import { AIMS_AT_A_PLACE, DIRECTIONAL_WAVES, FELLS_TREES_UNLISTED, KNOWN_ABILITIES, carriesRally, NO_AOE_CURSOR, REVEAL_CODES, TREE_UPGRADE_ABILITY, aoeCursorRadius } from "../data/abilities";
import type { Command } from "./commands";
import { PATHING_CELL, footprintCells, type PathingGrid } from "../sim/pathing";
import { flyHeight } from "../sim/missile";
import { FlyOver } from "../render/flyOver";
import { DEG, leanQuat, slopeUnder } from "../render/slopeLean";
import { footprintRadius, type PlacedFootprint, type Footprint } from "../sim/destructibles";
import { GOLD_MINE_ID } from "../world/mapUnits";
import { PlacedIndex, type PlacedRef } from "./placement";
import { Authority } from "./authority";
import { ApmMeter, gestureKey } from "./apm";
import { simHooks, authorityHooks, visionHooks, rosterHooks, mineForScript, MINE_ID_BASE } from "./jassHooks";
import type { EngineHooks } from "../jass/runtime";
import { armorSoundFrom } from "../data/unitFieldCodes";
import type { SimView } from "./simView";

export type { PlacedRef };
/** What each walking unit still has ahead of it, for the dev drawer's Show Pathing. */
export type UnitRoutes = Array<Array<[number, number]>>;
import {
  type AnimSet,
  animPropsFor,
  buildAnimSet,
  scriptAnimTags,
  findBirthFields,
  setAnimRate,
  attackAnimRate,
  drawVariant,
  isSwingClip,
  isSwimClip,
  walkAnim,
  pickSequence,
  seqDuration,
  eventCycle,
} from "../render/unitAnims";
import { groupTargets, ringTargets, type FormationWorld } from "./formations";
import { VisionMap, FogState, fogStateOf } from "../sim/vision";
import { Viewpoint, VisionSet } from "./viewpoint";
import { GhostMemory } from "./ghosts";
import { CLIENT_HZ, MATCH_HZ } from "./simRate";
import { MatchLink, SNAPSHOT_INTERVAL, type DialogMessage, type MatchLinkSetup, type SuspendMessage } from "./matchLink";
import type { MapScreenMessage } from "./mapScreen";
import { PoseInterpolator, type PoseOut } from "./poseInterp";
import type { ChatLine } from "./chat";
import { applyWorldSnapshot } from "./snapshotApply";
import { Predictions } from "./predictions";
import { perfLog } from "../dev/perfLog";
import { emptyFx, fxIsEmpty, wireItemReveal, type WorldSnapshot, type UnitSnapshot, type GroundItemSnapshot, type ProjectileSnapshot, type FxSnapshot, type Noise, type WatchedPlayer, type WireDeath } from "./snapshot";
import { CommandRouter, accepted } from "../net/commandLink";
import { CreepCamps, hiddenFor, minimapDots, minimapIcons, dotsFromSnapshot, type MinimapDot, type MinimapGlyph } from "./minimapView";
import { minimapDotTone, nextAllyColorMode, observerTeamColors, toAllyColorMode, worldFilterColor, type AllyColorMode, type ColorSide } from "./allyColor";
import type { RenderBuildJob, RenderUnit } from "./renderUnit";
import { SnapshotIndex } from "./renderView";
import type { FogArea, FogModifier } from "./fog";
import { AllianceTable, AllianceType, SLOTS as ALLIANCE_SLOTS } from "../sim/alliances";
import type { HeightSampler, FootprintMaxSampler } from "./heightmap";
import { lookAtBone } from "./lookAt";
import { modelPickVolumes, pickTier, rayVolume, rebaseVolumes, type CollisionHost, type CollisionShapeNode, type PickVolume } from "../render/modelCollision";
import { autoArmed, bornSight, type UnitRegistry, type UnitDef } from "../data/units";
import { ArmorType, AttackType, isNeutralSlot, MoveType, neutralSlot, PlayerSlot, playerSeats, PrimaryAttribute } from "../data/enums";
import { MELEE, dataNum, gameNum, xpToReachLevel } from "../data/gameplayConstants";
import { type AbilityRegistry, type AbilityDef, type AbilityLevel } from "../data/abilities";
import { AURA_BUFFS, CHILL_BUFFS, PHASE_SHIFT_GROUP } from "../sim/spells";
import { REINCARNATION_BODY, moveDomain, rallyLegs, type RallyLeg } from "../sim/world";
import { resolveTipRefs } from "../data/tipRefs";
import { disabledIconPath } from "../data/commandStrings";
import { observePlayer, type ObserverPlayerView } from "./observerView";
import { researchableFor, scoreRow, type ScoreRow, type ScoreSeat, type ScoreTable } from "./scoreTable";
import { type ItemRegistry } from "../data/items";
import { BUILDER_ONLY, workerProfileFor, harvestAbilityOf, depotRoleFor, isHarvestCode, type PlayableRace } from "../data/races";
import { AI_SCRIPT_FOR } from "../ai";
import { armAiSeats, pickAi } from "./aiSeating";
import { playedGame, plusAllowed } from "../mods/games";
import { ScriptAi, type ScriptAiSources } from "../ai/scriptAi";
import { CreepCaster } from "../ai/creeps";
import { ComputerPlusAi, type ConcedeReading, type PlusHost, type PlusLogReading } from "../ai/plus";
import { CandyWarAi, type CandyHost } from "../ai/plus/extreme-candy-war";
import { WarChasersAi } from "../ai/plus/warchasers";
import { BalanceAi, type BalancePort } from "../ai/plus/test-of-balance";
import { MiniDotaAi, type MiniDotaPort } from "../ai/plus/mini-dota";
import { LegionTdAi } from "../ai/plus/legion-td";
import { GrandPrixAi, type GrandPrixPort } from "../ai/plus/azeroth-grand-prix";
import { type TechRegistry } from "../data/techtree";
import { type UpgradeRegistry } from "../data/upgrades";
import type { SoundBoard, SoundCategory } from "../audio/sounds";
import type { ModelTops } from "../render/modelExtents";
import { WorldOverlays, healthBarsVisibility, heroStatusBars, type HoverLine, type BarAbility, type BarSpec, type CrewLabelSpec, type VoiceLabelSpec } from "../render/worldOverlays";
import type { VoiceLabels } from "./voiceLabels";
import { INSANE_HARVEST_FACTOR, MELEE_INSANE, MELEE_NORMAL } from "../ai/ids";
import { mobilePerf } from "../render/mobilePerf";
import { BLEND_CROWD, steadyPose } from "../render/videoQuality";

/** What the single-player dev tools can do to the local player's side (RtsController.cheat). */
export type CheatKind = MatchCheat | "food" | "fastbuild" | "controlall";

/** The cheats that are switches: thrown on the page too when the rules are on their own thread. */
export const MIRRORED_CHEATS: ReadonlySet<CheatKind> = new Set<CheatKind>([
  "fastbuild", "godmode", "novictory", "nodefeat", "controlall",
  "warpten", "fastresearch", "notech", "nofoodlimit", "mana", "nocooldown", "fastdecay", "holdclock",
]);

/** What a player has selected and grouped (`RtsController.handHeld`). */
export interface HandHeld {
  selected: number[];
  primary: number | null;
  groups: Array<[string, number[]]>;
}

// Ties the headless SimWorld to the rendered map (plan §5 vertical slice):
// seeds movable units from the loaded map, syncs sim state → model instances
// each frame, and handles click-to-select / right-click-to-move picking.
// Keeps the sim authoritative; the instances just display it.


// Minimal shapes for the mdx-m3-viewer bits we drive.
export interface Instance {
  localLocation: Float32Array;
  localRotation: Float32Array;
  frame: number;
  /** Animation playback rate (mdx-m3-viewer multiplies dt by this before advancing the
   *  clip). WC3 re-rates the attack and walk clips through it — see animRate(). */
  timeScale: number;
  sequenceEnded: boolean; // mdx-m3-viewer: true once a non-looping clip finishes (drives the idle fidget re-roll)
  setLocation(v: ArrayLike<number>): unknown;
  setRotation(q: ArrayLike<number>): unknown;
  /** Location, rotation and scale in one write and ONE recalculation (placeInstance). Optional,
   *  with the local scale, because a test's stub instance need not carry them. */
  setTransformation?(loc: ArrayLike<number>, rot: ArrayLike<number>, scale: ArrayLike<number>): unknown;
  localScale?: Float32Array;
  /** mdx-m3-viewer's "re-sample every channel on the next update" flag, which its
   *  `recalculateTransformation` raises (placeInstance keeps raising it). */
  forced?: boolean;
  /** Instances parented to THIS one (not to one of its bones). */
  children?: ArrayLike<unknown>;
  setSequence(i: number): unknown;
  setSequenceLoopMode(m: number): unknown;
  setUniformScale(s: number): unknown;
  setTeamColor?(id: number): unknown; // re-tint team-coloured parts (SetUnitColor/SetUnitOwner)
  setBlendTime?(seconds: number): unknown; // per-unit animation cross-fade (UnitUI `blend`)
  /** Was it drawn on the last frame, and does it blend its clips in a crowd too (BLEND_CROWD)?
   *  The viewer patch's own. */
  ow3OnScreen?(): boolean;
  ow3KeepBlend?: boolean;
  /** `SetUnitLookAt`'s bone lock, read by the viewer patch's node walk (`ow3LookAt` in
   *  mdx/modelinstance.js): the bone's index in HIERARCHY order (`sortedGenericObjects`), the
   *  world point it turns to face, and `on` — false eases the bone back to its animation and the
   *  patch drops the record when it has. Null for nothing locked. */
  ow3LookAt?: { node: number; x: number; y: number; z: number; on: boolean } | null;
  worldLocation?: ArrayLike<number>;
  hide(): void;
  show(): void;
  vertexColor?: Float32Array; // MDX tint; multiplied by fog brightness to dim in fog
  setVertexColor?(c: ArrayLike<number>): unknown;
  /** The instance's SKELETON — one node per generic object, a `COLLISIONSHAPE` included.
   *  A node's `worldMatrix` is where that part of the model is actually DRAWN, which is what
   *  the click ray has to be cast against (see render/modelCollision.ts). */
  nodes?: ArrayLike<{ worldMatrix: ArrayLike<number> }>;
  /** The instance's emitters — `clear()` kills every particle already in flight (a halted
   *  scaffold's dust, see the construction branch of the entry sync). */
  particleEmitters?: ArrayLike<{ clear(): void }>;
  particleEmitters2?: ArrayLike<{ clear(): void }>;
  ribbonEmitters?: ArrayLike<{ clear(): void }>;
  model: {
    sequences: Array<{ name: string; interval?: ArrayLike<number>; rarity?: number }>;
    /** The model's own click volumes. Optional because a placed doodad body we have only
     *  borrowed, or a stub in a test, need not carry any. */
    collisionShapes?: ArrayLike<CollisionShapeNode>;
    /** Its attachment points ("Overhead Ref", …) and where each stands at rest, in model units. */
    attachments?: ArrayLike<{ name: string; pivot?: ArrayLike<number> }>;
    /** The skeleton in HIERARCHY order — what `SetUnitLookAt` matches a bone name against. */
    sortedGenericObjects?: ArrayLike<{ name: string }>;
  };
}
interface MapUnit {
  instance: Instance;
  row?: { string(k: string): string | undefined; number(k: string): number };
  // mdx-m3-viewer's Widget.update() auto-plays a Stand clip whenever state is IDLE,
  // so anything we drive ourselves (walk, attack, death, cast) must sit in WALK.
  state: WidgetState;
}
interface Camera {
  worldToScreen(out: Float32Array, v: Float32Array, viewport: Float32Array): Float32Array;
  screenToWorldRay(out: Float32Array, v: Float32Array, viewport: Float32Array): Float32Array;
}
/** One pre-placed unit, as war3mapUnits.doo lists it. Position + type is enough to match a
 *  rendered instance back to its row, and the row's INDEX is what fixes its sim id. */

export interface RtsHost {
  readonly canvas: HTMLCanvasElement;
  readonly camera: Camera;
  viewport(): Float32Array;
  units(): MapUnit[];
  unitsReady(): boolean;
  /** A player-colour SLOT as a CSS colour, off the install's own `TeamColorNN.blp`
   *  (render/teamColor.ts). This object never opens the archives — same reason
   *  `neutralColor` and `setIconResolver` are handed in — and the only thing that asks is the
   *  team-coloured health bar (render/worldOverlays.ts `OverlayHost`, which this satisfies). */
  teamColorCss?(slot: number): string | null;
  /** The tops of a model's extents (render/modelExtents.ts), off the map-first asset layer —
   *  where a status bar floats. Null when the file cannot be read. Cached by the host. */
  modelTops?(path: string): ModelTops | null;
  /** The camera's focus point — where the status bars' scale is measured (worldOverlays.ts). */
  focus?(): ArrayLike<number> | null;
}

/** One pocket of the console's cargo panel (SelectionInfo.cargo). */
export type HudSelectionCargo = { simId: number; icon: string; disIcon: string | null; hpFrac: number; size: number; name: string; desc: string };

export interface SelectionInfo {
  id: number;
  typeId: string;
  race: string;
  name: string;
  owner: number;
  hp: number;
  maxHp: number;
  mana: number;
  maxMana: number;
  armor: number; // BASE armour (level/agility, without buff bonuses)
  armorBonus: number; // green "+N" armour from buffs/auras
  invulnerable: boolean; // immune to damage — red "Invulnerable" line in the HUD (issue #26)
  damageMin: number; // BASE damage range (without buff bonuses)
  damageMax: number;
  damageBonus: number; // green "+N" attack damage from buffs/auras
  attackType: AttackType; // → the damage-table row (info-card icon)
  armorType: ArmorType; // → the damage-table column (info-card icon)
  attackUpgrade: number; // level of the owner's melee/ranged research, printed IN the icon; -1 = none reaches this type
  armorUpgrade: number; // level of the owner's armour research, printed IN the icon; -1 = none reaches this type
  /** The Damage / Armor hover slabs' "Upgrade:" lines — the research's NAME at the level the
   *  owner holds ("Unholy Strength" at 0 and 1, "Improved Unholy Strength" at 2). "" = none. */
  attackUpgradeName: string;
  armorUpgradeName: string;
  /** A CASTER's rank — the Rank card where a hero's attributes go (HudSelection.rank). */
  rank: { level: number; art: string; name: string; upgrade: string; spells: string } | null;
  /** The LIVE armour, unrounded — what "Damage Reduction" is computed from. A hero's is
   *  fractional (`realdef` 2.6 on a Death Knight): the panel prints 3 and the slab says 13 %. */
  armorTotal: number;
  attackRange: number; // the live weapon's reach — "Range: Melee" at MeleeRangeMax or less
  attackCooldown: number; // seconds between swings, attack speed divided in — the "Speed:" rung
  moveSpeed: number; // live move speed — the Armor slab's "Move Speed:" rung (0 = never moves)
  isHero: boolean;
  properName: string; // hero's given name ("Painkiller"); "" for non-heroes
  level: number;
  xp: number; // hero current experience
  xpThis: number; // XP threshold for the current level
  xpNext: number; // XP threshold for the next level (== xpThis at max level)
  /** May this viewer read the hero's experience? Its own side and a watcher; an enemy's reads as a class line. */
  xpShown: boolean;
  skillPoints: number; // unspent hero skill points
  strength: number; // base attribute (item bonus excluded)
  agility: number;
  intelligence: number;
  strengthBonus: number; // item contribution (green "+N" / red "-N")
  agilityBonus: number;
  intelligenceBonus: number;
  primaryAttr: PrimaryAttribute; // None for non-heroes
  model: string;
  /** Wearing the ALTERNATE half of its model (SimUnit.altModel): a bear-form Druid of the
   *  Claw, a burrowed Crypt Fiend, a rooted Ancient. The portrait reads it to show the same
   *  half the field does — the bust is keyed on the unit, and a morph keeps the unit. */
  altModel: boolean;
  isWorker: boolean;
  isBuilding: boolean;
  underConstruction: boolean;
  buildProgress: number; // 0..1 construction completion
  trainProgress: number; // 0..1 of the unit currently training (queue[0])
  secondsLeft: number; // seconds remaining on the active construction/training job
  queueLength: number;
  /** The queue is ONE job that is the building's only one — a Sacrificial Pit training the
   *  Shade an Acolyte became (RenderBuildJob.rite). The original draws the Shade's icon, the
   *  bar and Cancel, and none of the six numbered queue slots a Barracks shows. */
  soleJob: boolean;
  /** The local player OWNS it, so its production queue is theirs to cancel. A team-mate's
   *  building shows its queue (readsSideOf) but every slot in it is somebody else's. */
  queueOwned: boolean;
  /** A TEAM-MATE's building (never our own, never an enemy's): its owner's name, bank and
   *  food, for the panel's `SimpleInfoPanelIconAlly` block. See `allyPanelOf`. */
  ally?: { name: string; gold: number; lumber: number; foodUsed: number; foodMax: number } | null;
  queue: Array<{ icon: string; name: string; kind: string; desc: string }>; // the queue, head first (HudSelection.queue)
  icon: string; // the selected thing's own command-card icon (BLP path)
  /** The worker HIDDEN inside this structure while it goes up — an Orc peon, and only an Orc
   *  peon (`buildsFromInside`): every other race's builder is still standing on the terrain
   *  where you can click it. 0 when there is none. The construction panel puts its icon under
   *  the building's so the peon can be had back without cancelling the build. */
  builderId: number;
  builderIcon: string; // that worker's command-card icon (BLP path), "" when builderId is 0
  carryGold: number;
  carryLumber: number;
  isMine: boolean; // a selected gold mine (resource, not a unit)
  goldRemaining: number; // gold left in the selected mine
  isItem: boolean; // a selected ground item (show name + description instead of stats)
  description: string; // item description (Ubertip), shown when isItem
  isSummon: boolean; // a temporary summoned unit (shows the "Summoned Unit" timer bar)
  /** The local viewpoint sees this unit as an illusion (blue wash + summon timer). Gated by
   *  viewpoint exactly like isSummon: an ENEMY's illusion reports false, so nothing in the
   *  HUD gives it away. See docs/illusions.md. */
  isIllusion: boolean;
  summonSecondsLeft: number; // seconds until the summon expires
  /** What the summon bar says: the raising ability's Name for a timed raise ("Animate Dead"),
   *  "Summoned Unit" for everything else. */
  summonLabel: string;
  /** Wears Animate Dead's RAISED_TINT (the portrait bust too). */
  isRaised: boolean;
  summonFrac: number; // remaining fraction of its lifetime (bar fill)
  /** A TIMED ALTERNATE FORM wears the same expiry bar — see the HudSelection twin. "" = none. */
  timedFormLabel: string;
  timedFormSecondsLeft: number;
  timedFormFrac: number;
  /** …and so does a HEXED one, which is the same fact about it once more: a clock is running
   *  and it will be itself again when the clock stops. "" = not hexed. See hexBarOf. */
  hexLabel: string;
  hexSecondsLeft: number;
  hexFrac: number;
  /** Active auras/buffs/debuffs, as the info panel's Status row shows them: the BUFF's
   *  own icon, name and tooltip body (`Buffart`/`Bufftip`/`Buffubertip`), and whether it is a
   *  NEGATIVE one (SimBuff.hostile), which titles its tooltip red rather than green. `level` is
   *  the rank it was laid at, 0 for an ability with only one (SimBuff.level). */
  buffs: Array<{ icon: string; name: string; tip: string; hostile: boolean; level: number }>;
  /** Who is ABOARD — the cargo panel's slots (docs/transports.md): each passenger's id, icon,
   *  health, and the SEATS it takes (UnitDef.cargoSize — a Demolisher spans two). Empty for
   *  anything with nobody inside, which is almost everything. */
  cargo: HudSelectionCargo[];
  /** The hold's capacity in seats (SimUnit.garrisonCap) — how many slots the panel draws. */
  cargoSlots: number;
  /** The one "passenger" is a MEAL: a Kodo Beast's (or a devouring creep's) swallowed unit,
   *  being digested. Same panel, one seat, but it cannot be put off, it is drawn red, and
   *  hovering it raises the unit's own name + Ubertip (HUD renderCargo). */
  cargoDevour: boolean;
}

// A ground selection/hover ring the renderer draws as a flat model.
export interface RingInfo {
  x: number;
  y: number;
  z: number;
  /**
   * The WALKABLE DECK the ring's owner is standing on, when it is standing on one — a bridge,
   * a stone ramp, an invisible platform (docs/walkable-destructibles.md). Absent on ordinary
   * ground, which is nearly always.
   *
   * A selection circle is an ubersplat and an ubersplat CONFORMS to the terrain, corner by
   * corner (render/uberSplatOverlay.ts). Over a bridge that puts it in the river, hundreds of
   * units below the planks its unit is visibly standing on. Where there is a deck the ring is
   * drawn FLAT on the deck instead — a deck has no terrain corners to conform to, and it is
   * flat enough to need none.
   *
   * An AIR unit's circle is flat for the same reason and hangs in the air round it
   * (RtsController.ringInTheAir), so it is stated here too.
   */
  deck?: number;
  radius: number;
  owner: number;
  team: number;
  sizeToRadius?: boolean; // scale the ring to `radius` (buildings/mines) vs constant
  /**
   * Which of the THREE colours `UI\MiscData.txt`'s `[SelectionCircle]` block defines this ring
   * wears — `ColorFriend=255,0,255,0`, `ColorNeutral=255,255,255,0`, `ColorEnemy=255,255,0,0`,
   * i.e. green / yellow / red, and there is no fourth. Green is what YOU own; an ally is not
   * you, and rings the neutral yellow along with the shops, the critters, the gold mines and
   * every player the map plays as neutral. Resolved here, where the alliance table is.
   */
  allegiance: "own" | "neutral" | "enemy";
  isBuilding?: boolean; // draw the square bracket ring (SelectionCircleBuilding) vs the round one
  /** One of OUR units whose last command was an ALLY's, under shared control (issue #397): its
   *  ring is drawn DOTTED, the install's own `ReplaceableTextures\Selection\
   *  SelectionCircle{Small,Med,Large}Dotted.blp` twins of the solid rings. */
  dashed?: boolean;
}



interface Entry {
  simId: number;
  /** Drawn between steps (`lerpOn`): the body's last THREE step poses — base position, facing
   *  and the slope it stands on, oldest first — that `interpolate` draws it between, and where it drew it last
   *  (`lerpX`/`lerpY`). Ask `drawnX`/`bodyX`, never these: a match whose rules move to their
   *  thread, or a LAN client's, stops drawing between steps once it is loaded, and what these
   *  last held is where every unit STARTED. */
  lerpPoses?: [Float32Array, Float32Array, Float32Array];
  lerpX?: number;
  lerpY?: number;
  /** The bar this body was given on the last sync (updateHealthBars), moved with it. */
  barSpec?: BarSpec;
  /** Game time and steps a phone held this body's sync back by (syncEntries, off camera). */
  owedDt?: number;
  owedSteps?: number;
  unit: MapUnit;
  anims: AnimSet;
  moveHeight: number;
  /** `movetp` = "float": the unit rides the WATER SURFACE rather than the ground under it
   *  (see `standZ`). Ships and shipyards; set wherever `moveHeight` is. */
  floats?: boolean;
  /** An AMPHIBIOUS body (`movetp` = "amph", the Naga) out in deep water this frame
   *  (`RtsController.swimming`): it rides the water's surface as a hull does and wears its
   *  model's "* Swim" clips (applyStanceAnims). */
  swims?: boolean;
  /** This unit changed shape between a walker and a flyer (an Obsidian Statue into a
   *  Destroyer), so its height is the SIM's (`flyHeight`) rather than its type's: it stays on
   *  the ground through its Morph clip and climbs over the row's Altitude Adjustment Duration
   *  (SimWorld.shiftAltitude) instead of popping 240 units up the frame the type swaps. */
  /** The floor height `syncEntries` last found under this unit, where (`floorX`/`floorY`), for
   *  which footprint and on which floor (`RtsController.floorEpoch`). The lookup — a bilinear
   *  sample of the terrain, the bridges' decks, a footprint's tallest corner — was run for every
   *  unit on the map every frame and nine tenths of them had not moved (FloorCache). A hull is
   *  never kept: the water it rides takes an offset the viewer fills in late. */
  floorX?: number;
  floorY?: number;
  floorZ?: number;
  floorFoot?: number;
  floorEpoch?: number;
  /** The slope of that floor, and how far this type may lean with it (render/slopeLean.ts). */
  slopeX?: number;
  slopeY?: number;
  maxPitch?: number;
  maxRoll?: number;
  liftFromSim?: boolean;
  /** How much higher this flyer rides for the trees under it (render/flyOver.ts), this frame. */
  over?: number;
  /** The flyer is held DOWN by a net (Web, or Ensnare on a flyer): the height it returns to,
   *  while the model follows the sim's lowered `flyHeight` (syncEntries). Absent otherwise. */
  netLift?: number;
  /**
   * The body is RIDING a carrier (docs/spell-fx.md § Carriers — Cyclone's funnel): its model
   * is drawn `off` from where the unit stands and turned by `turn` on top of its own facing,
   * both handed over by the renderer every frame (`setRide`). Only the PICTURE moves — the
   * unit's position, its pathing, its selection circle, the drag box and the click volumes
   * (`pickVolumes` puts them back) all stay where it stands. Absent on nearly everything.
   */
  ride?: { off: Float32Array; turn: Float32Array } | null;
  /** Where syncEntries last stood this unit's model — the pose a ride is measured FROM, and
   *  the one its click volumes are put back onto. Kept only for a riding unit. */
  standLoc?: Float32Array;
  standQuat?: Float32Array;
  // Building footprint half-extents in WORLD units (0 for mobile units). When set, the
  // render Z seats the structure on the tallest terrain its footprint spans (issue #15).
  footHalfW: number;
  footHalfH: number;
  selRadius: number; // selection-ring radius in WORLD units (from selScale)
  typeId: string; // unit-type id (e.g. "hpea"); drives the command card
  race: string;
  name: string;
  foodUsed: number;
  foodMade: number;
  isHero: boolean;
  level: number;
  modelPath: string; // for the HUD portrait
  /** The model actually DRAWN when it is not the type's own — a Hex or Polymorph critter
   *  (SimUnit.hexForm). Absent/"" for a unit wearing its own body. See `retype`. */
  skinPath?: string;
  /** While a critter skin is on, the unit's OWN body — hidden, kept for the way back out: the
   *  moment the hex ends, and above all the moment the unit DIES, when there is no time to load a
   *  model before the Death clip has to play on it (see `unskin`). */
  ownBody?: { instance: Instance; modelPath: string };
  baseScale: number; // model scale at full size (buildings scale up while built)
  curScale: number; // last uniform scale applied (avoid redundant sets)
  bloodGrowth?: BloodGrowth; // how far a Bloodlust has swollen it (game/bloodGrowth.ts)
  birthSeq: number; // "Birth" sequence index (-1 = none → scale-up fallback)
  birthStart: number; // Birth animation frame interval, for scrubbing
  birthEnd: number;
  /** How far up a rising building is DRAWN, between the steps its progress comes in (`glideRise`). */
  rise?: Rise;
  hidden: boolean; // instance currently hidden (worker in a gold mine, OR fog of war)
  /** This building's clock is STOPPED because it is drawn from fog memory — a picture of the
   *  last thing you saw, and a picture does not move (see applyFogFreeze). */
  frozen: boolean;
  inMine: boolean; // worker is inside a gold mine (hidden, but it stays selected)
  insideBuild: boolean; // Orc peon inside the structure it is building (hidden, stays selected)
  inBurrow: boolean; // peon garrisoned inside an Orc Burrow (also deselects)
  devoured: boolean; // unit swallowed by a Kodo (also deselects)
  scriptHidden: boolean; // hidden by the map's script, ShowUnit (also deselects)
  /** Lying in its Death pose while it reincarnates (REINCARNATION_BODY, see lieDown).
   *  Undefined for everything that never has. */
  lying?: boolean;
  /** This building DIED while this client could not see it, so the authority is still sending
   *  us its last-seen image (item 6d). The model stays standing and the entry stays alive —
   *  it is now drawn from the ghost record, not from a unit. Only ever set on a client. */
  ghosted: boolean;
  /**
   * **This body is BORROWED — the RTS may read it, but never decide what is drawn there.**
   *
   * A destructible has no model of its own: `attachDestructibleBody` hands us the viewer's
   * OWN placed doodad, the one war3map.doo laid down (see its note on instance reuse). And
   * the renderer swaps that doodad out from under us whenever it has to MOVE — a gate under
   * an axe, or swinging open — because a placed doodad's animation never advances, so
   * mapViewer hides the static and puts an animated stand-in in its place (`doodadActor`).
   *
   * So the instance we hold may already be retired, and we have no way to know. Every draw
   * decision here — fog show/hide, the death clip, corpse adoption — has to be skipped and
   * left to mapViewer's own doodad fog pass, which owns the whole `map.doodads` array and is
   * the only side that knows about the stand-in. `hidden` is still tracked (the health bar,
   * the hover slab and the selection all read it); only the instance is left alone.
   *
   * A destroyed elven gate on Rise of the Naga is what it looks like when we forget: the RTS
   * adopted the gate's static doodad as a CORPSE, `fogCorpse` re-showed it every frame, and
   * mdx-m3-viewer's `Widget.update` stood it back up on its looping `stand` clip — the intact
   * door, drawn over the rubble the stand-in was correctly holding.
   */
  borrowedBody?: true;
  /** A `SetUnitColor` the script put on THIS unit — the colour it wears in place of its
   *  owner's. Kept so the Ally Color Mode filter can be lifted back off it (unitColor). */
  colorOverride?: number;
  curSeq: number; // sequence index currently playing (avoid redundant sets)
  // Art - Animation - Walk/Run Speed (unitUI): the movement speeds the model's "Walk"/"Walk
  // Fast" clips were authored for. The walk cycle is re-rated by speed/gait — see walkAnim().
  animWalkSpeed: number;
  animRunSpeed: number;
  timeScale: number; // JASS SetUnitTimeScale — an override MULTIPLIED onto the animation rate
  curRate: number; // last playback rate applied (avoid redundant sets)
  lastSwingSeq: number; // last sim swingSeq the attack clip was re-triggered for
  /** Seconds of a killing blow's follow-through still to hold (SimUnit.swingFollowThrough), or
   *  -1 when none is being held. A CLOCK, not merely "until the clip ends": the viewer does not
   *  advance an instance the camera is not looking at, so a kill made off-screen would otherwise
   *  hold its frozen backswing until the player scrolled over, and play it out then. */
  followLeft: number;
  lastChopSeq: number; // last sim chopSeq the chop clip was re-triggered for
  /** Seconds until this worker's next HAMMER BLOW lands (build/repair). -1 = not hammering,
   *  so the next blow re-arms off the work clip; `workBlowPeriod` 0 = this model carries no
   *  hammer event and never will. See tickWorkBlow. */
  workBlowT: number;
  workBlowPeriod: number; // the work clip's own length — how often the hammer comes round
  castAnimT: number; // >0 while a cast animation is held (skips the normal picker)
  /** The held clip outlives the CAST: it neither ends with the order nor breaks on movement
   *  (Bladestorm — see ANIM_FOR_DURATION). Cleared when castAnimT runs out. */
  castAnimSticky: boolean;
  /** Hold the clip for as long as the unit STANDS STILL, whatever its order says — and drop
   *  it the moment it walks. This is the softer half of `castAnimSticky`, and the difference
   *  is what `Animnames` draws: `spell,looping` (Healing Spray) is a caster who keeps
   *  performing and stops the moment he walks off, where Bladestorm's spin IS the ability and
   *  holds through anything. It is a rule about the HOLD, not about the loop mode — the same
   *  rule a one-shot gesture that must play out needs (the Acolyte's summon, see
   *  playWorkAnimOnce), which is set to ModelDefined and held by this all the same.
   *  Cleared when castAnimT runs out. */
  castAnimHeld: boolean;
  /** The storm this body is spinning in, for its SOUND (tickSpinSound): which clip, and how many
   *  milliseconds into it the loop has come. Absent when it is not spinning. */
  spin?: { seq: number; t: number };
  /** Clips a script QUEUED behind the one this body is holding (`QueueUnitAnimation`), oldest
   *  first; each plays when the hold before it runs out. The picture's alone — the sim never
   *  hears of it (docs/replays.md). See RtsController.queueUnitAnimation. */
  animQueue?: string[];
  /** The last clip a SCRIPT put on this body, as it asked for it, and the sequence that was — what
   *  a saved game puts back while it is still held (`captureLooks`). */
  scriptClip?: { name: string; seq: number };
  /** The TARGET tier's Birth clip while this building is upgrading into it (Scout Tower →
   *  Guard Tower). Resolved once per target and cached here because it costs a sequence-name
   *  pass; `seq` -1 means "this pair has no upgrade clip to play". See upgradeBirthFor. */
  upgradeBirth?: { toTypeId: string; seq: number; start: number; end: number };
  moveEma: number; // smoothed actual/expected displacement — gates the walk clip
  // The position this entry was DRAWN at last frame. The walk/stand picker needs "how far did
  // the drawn unit move this frame", and that is a render fact — the previous DRAWN position —
  // not a sim one. It used to read `SimUnit.prevX/prevY`, which coincides only because the sim
  // and the render tick 1:1 (Phase A). A client drawing 10 Hz snapshots at 60 fps has no such
  // coincidence, and this is the one field the entry sync read that a snapshot does not carry —
  // so tracking it here is what lets the sync be fed a snapshot at all (docs/multiplayer.md
  // item 10c-2). Seeded < 0 so the first frame reads "no previous" and the ratio defaults to 1.
  prevDrawnX: number; // NaN until the first frame draws it, then last frame's drawn x
  prevDrawnY: number;
  baseColor?: Float32Array; // model's own tint, captured before any fog dimming
  fogTintB?: number; // last fog brightness applied (avoids redundant setVertexColor)
  aoeHi?: boolean; // last AoE-target green-tint state applied (avoids redundant setVertexColor)
  illus?: boolean; // last Mirror-Image blue-wash state applied (owner/allies only)
  raised?: boolean; // last Animate Dead tint state applied
  frost?: boolean; // last frost-slow (Bfro) tint state applied — see FROST_TINT
  fade?: number; // last ghost fade applied (invisible/ethereal) — see INVIS_ALPHA
  /** How long the invisibility now coming on takes in total, captured the first frame this
   *  entry saw it — a buff carries what is LEFT of its transition, never what it started
   *  with, so the blend has no other way to know how far along it is. 0 = nothing fading. */
  fadeSpan?: number;
  /** Last alternate-model state this entry's animation set was built for (see animPropsFor).
   *  Undefined until a unit first shows it can be in two forms, which is what keeps the sync
   *  off the overwhelming majority of units that only ever have one. */
  altModel?: boolean;
  /** That alternate half is AVATAR's (the `avatar` buff, not a root or a morph), which plays
   *  its transition the other way round — see applyFormAnims. */
  avatarForm?: boolean;
  /** Avatar's "Morph Alternate" already played as its CAST gesture (playCastAnim), so the
   *  form change it lands in must not play it a second time. Spent by applyFormAnims. */
  avatarMorphed?: boolean;
}

// A unit that is invisible (Wind Walk) or ethereal (Banish, Spirit Walker form) renders
// half-faded — the ghosting WC3 gives both (issue #66). It is a hardcoded engine look
// there, not data: no ability carries a transparency field, and Wind Walk's [AOwk]/[BOwk]
// declare no art whatsoever, so there is nothing in the MPQs to read this from.
const INVIS_ALPHA = 0.5;

// …and it is reached by BLENDING. The transition is a visual period as much as a mechanical
// one — the unit is "blending out" while it is still perfectly targetable, which is what makes
// an opponent's window to punish a Wind Walk something they can SEE (hiveworkshop 370226; see
// spells.ts invisTransition for the mechanical half).
//
// The blend STARTS at the press, follows the ability's own transition down (Wind Walk's 0.6s
// `[AOwk]` DataA, Shadow Meld's 1.5 "Fade Duration", the quarter second the Sorceress's
// Invisibility and the Potions come on over) — and is RATE-LIMITED, so however short that
// number is, the picture still takes GHOST_FADE_TIME to travel the whole way. Without the
// limit a quarter-second transition is not a fade at all: it reads as the model snapping to
// half opacity, which is the complaint this exists to answer.
//
// The consequence is deliberate and worth naming: a unit can be untargetable while its model
// is still finishing its dissolve. Only FRIENDLY eyes ever see that — an enemy without
// detection is not shown an invisible unit at all — so nothing is drawn to a player who could
// act on it. The ramp and its duration are OURS, like INVIS_ALPHA; nothing in the MPQs
// describes either.
const GHOST_FADE_TIME = 0.9;

// The blue wash an illusion wears for its owner and their allies — the same "not the real
// thing" read a building has while it is being placed. Multiplies the mesh, so the unit's
// own colours still show through underneath. Nothing in the MPQs carries this (AOmi
// declares no tint field); like INVIS_ALPHA it is a hardcoded engine look.
// Exported so the HUD's 3D portrait bust wears the same wash as the unit on the terrain —
// see docs/illusions.md.
export const ILLUSION_TINT = [0.22, 0.42, 1.9] as const;
// The colour Animate Dead's raised bodies wear: "Art - Tinting Color" 60/40/40 (red/green/blue,
// 0–255), as the developer read it off the World Editor. A multiply like the illusion wash, so
// the type's own tint and the fog dimming still compose underneath it.
export const RAISED_TINT = [60 / 255, 40 / 255, 40 / 255] as const;
// …and what its ICON in the group selection is washed with, which is a lighter red than the model's:
// 0.61 / 0.25 / 0.25 of the game's own art, fitted over a One-Headed Ogre's button on the 1.30.4
// client (a developer's screenshot of Test of Balance's Animate Dead, at 45 pixels a side).
export const RAISED_ICON_TINT = [155 / 255, 63 / 255, 63 / 255] as const;
// The cold a FROST slow leaves on its target: Liquipedia's Slowed page (the generic `Bfro` buff
// every frost source hangs — Frost Attack, Frost Breath, Frost Nova, the Orb of Frost) says
// "The target appears blue, while this buff is active"; Cold / Frost Arrows' own buffs wear it
// too (spells.ts CHILL_BUFFS). No table carries the colour (MiscData
// and MiscGame name only the slow's two magnitudes), so this number is OURS: a light multiply,
// well short of the illusion wash, so the unit reads as chilled rather than as a copy.
export const FROST_TINT = [0.7, 0.82, 1.25] as const;

// Green multiply-tint on a unit's whole mesh while it's a valid target of an armed
// AoE spell (issue #20) — the same idea as the dark-blue "about to be built" ghost
// (PENDING_GHOST_TINT), so a caught unit reads clearly as "this will be hit".
const AOE_TARGET_TINT = [0.25, 1.0, 0.25] as const;

/** What a range circle is asked for: an ability at a rank, whatever is in a pocket, or a blow. */
export type Ranged = { def: AbilityDef; rank: number } | { slot: number } | { attack: "attack" | "attackground" };

/** One circle of "Show range indicators": a stable key for the overlay, a centre and a radius. */
export interface RangeRing {
  key: string; x: number; y: number; radius: number;
  /** Drawn on the MINIMAP as well: a Town Portal's halls, which are rarely where the hero is. */
  onMinimap?: boolean;
}

/** A row whose `Rng1` is the table's "anywhere on the map" — 99999 on every one that says it
 *  (Units\AbilityData.slk: the Town Portal, Mass Teleport, Far Sight, Blink, the reveals). */
const reachesAnywhere = (def: AbilityDef | undefined): boolean => (def?.levelData[0]?.castRange ?? 0) >= 99999;

// With a mixed group selected, several units can refuse the same click for different
// reasons, and WC3 shows ONE line. Least to most specific: a unit that doesn't have the
// spell at all tells the player nothing; "not enough mana" tells them plenty. The
// target-rule keys (Targetenemy, Holybolttarget, …) aren't listed and outrank all of
// these — the player aimed at something specific, so naming what's wrong with it is
// always the most useful thing to say.
const CAST_ERROR_RANK = [SimWorld.SILENT_REFUSAL, "Notthisunit", "Targetunit", "Canttargetloc", "Cooldown", "Nomana", "Outofbounds"];
const castErrorRank = (key: string): number => {
  const i = CAST_ERROR_RANK.indexOf(key);
  return i < 0 ? CAST_ERROR_RANK.length : i;
};

/** The word a `hex` buff's expiry bar prints, by the BUFF ROW that landed it — the STATE the
 *  clock is counting down, which is what that bar is for. Both words are the game's own, out of
 *  the rows' `Buffubertip`s: "This unit is Hexed; it has been transformed into a critter."
 *  (`[BOhx]`, Units\OrcAbilityStrings.txt) and "This unit is Polymorphed; it is transformed
 *  into a sheep." (`[Bply]`, HumanAbilityStrings.txt). Their `Bufftip`s say "Hex" and
 *  "Polymorph" instead — the ABILITY's name, which the Status icon beside the bar already
 *  shows. Hex is the fallback, for a map's own transform built on either base. */
const HEX_BAR_LABEL: Record<string, string> = { BOhx: "Hexed", Bply: "Polymorphed" };


// Brightness of a remembered-but-not-seen building in fog — matches the ground veil's
// EXPLORED_DARK (0.5) so a greyed structure sits at the same dimness as its terrain.
const FOG_EXPLORED_BRIGHT = 0.5;

export type { FogArea, FogModifier } from "./fog";
// A unit ordered to move but pinned in place by the crowd (actual displacement
// far below what its speed would cover) shouldn't run the walk clip — it just
// jogs on the spot, awkwardly. Below this share of expected displacement (EMA-
// smoothed to avoid flicker), fall back to the stand pose instead.
const MOVE_ANIM_MIN_RATIO = 0.2;
const MOVE_EMA_ALPHA = 0.25; // per-tick blend toward the current ratio
/** Bodies drawn between steps (RtsController.lerpTo): a move further than this in one step is a jump
 *  (a blink, a teleport, a script placing the unit), drawn at once rather than glided. */
const LERP_JUMP = 160;

/** How far into the fog a click may pick a body (RtsController.fogOrderable): null, not at all. */
type FogReach = "order" | "aim" | null;

// Corpse lifecycle (WC3): a dead unit plays Death, then — if the model has them —
// Decay Flesh and Decay Bone, and the bones linger until the sim corpse fully
// decays (88s after death; see world.ts CORPSE_TOTAL_TIME). Units that leave no
// corpse (air/mechanical/buildings) simply vanish once the Death clip ends. Clip
// lengths come from the MDX intervals; these are the fallbacks when unknown.
/** Where a body is in its run off the field. The first three are an ordinary corpse rotting;
 *  the last two are a HERO dissipating instead (issue #126). */
type CorpsePhase = "death" | "flesh" | "bone" | "dissipate" | "fade";
/** The tint a body fades from when its instance carries none of its own. */
const WHITE_TINT = new Float32Array([1, 1, 1, 1]);
const DEATH_CLIP_FALLBACK = 1.6; // seconds to hold a Death clip of unknown length
const DECAY_CLIP_FALLBACK = 3; // seconds to hold a Decay Flesh clip of unknown length
const CAST_ANIM_HOLD = 0.8; // seconds a cast animation is held from the picker
/** A script's LOOPING clip (SetUnitAnimation "stand work") is held until the unit stops
 *  being idle rather than for a time — this is "no deadline" written as a finite clock, so the
 *  hold test can tell it from a timed gesture by size alone (setUnitAnimation). */
const SCRIPT_LOOP_HOLD = 1e9;
/** Tokens in an `Animnames` list that name no clip: they say how the picked one PLAYS
 *  ("looping") rather than which one it is. Kept out of the name match, so `spell,looping`
 *  (Healing Spray, Stampede, Earthquake, Starfall) resolves to "Spell" and not to nothing. */
const ANIM_MODIFIERS = new Set(["looping"]);
/** Casters whose AbilityFunc row names no `Animnames` at all, but whose MODEL carries a clip
 *  meant for exactly that ability. Only Bladestorm needs it in 1.30: `[AOww]` is bare, and
 *  "Attack Walk Stand Spin" is the whirlwind itself. It is asked for FIRST, ahead of the plain
 *  "Spell" a bare row otherwise means: the Blademaster has no Spell clip, so the order once
 *  didn't matter, but a custom hero built on Bladestorm usually has both — Test Area's Big
 *  Smoke (BigSmoke.mdx: Spell … Attack Walk Stand Spin) played one Spell gesture and then
 *  stood still for the rest of the storm. Without the clip the ultimate plays with no spin. */
const CAST_ANIM_DEDICATED: Record<string, RegExp> = {
  AOww: /\bspin\b/i,
};
/**
 * Casts whose caster simply STANDS there — no gesture at all, whatever its model happens to
 * carry. The Obsidian Statue's two replenishes are the case, and they are a trap rather than
 * a preference:
 *
 *   • `Units\UndeadAbilityFunc.txt` gives `[Arpl]` and `[Arpm]` no `Animnames`, so the rule
 *     below reaches for a plain "Spell" clip;
 *   • `ObsidianStatue.mdx` has none. Its whole sequence list is Stand / Walk / **Attack
 *     Spell** / Death / Decay, once per form (`… Alternate` is the Destroyer half) — and
 *     "Attack Spell" is the statue's ATTACK, its `weapTp1 = missile`, `atkType1 = magic`
 *     bolt (UnitWeapons `uobs`), not a cast pose.
 *
 * So both the `spell` token match and the loose `/spell/i` sweep under it land on the attack,
 * and the statue took a swing at the air every time it healed or fed mana to something. The
 * real client just leaves it standing — which is also what the model gives it, since the only
 * thing that moves during a replenish is the art the ability hangs on it (spells.ts,
 * `replenishCasterArt`). Returning here leaves the ordinary idle picker in charge, and a
 * standing unit's idle IS its Stand.
 *
 * Entangle Gold Mine (`Aent`) is the same silence in a second row: `[Aent]` in
 * `Units\NightElfAbilityFunc.txt` names a `Casterart` (the Roots model at the origin) and no
 * `Animnames`, and a Tree of Life has no gesture for it — the roots going out ARE the cast,
 * and the tree stands as it was. Left to the fallback, a planted Tree reached for "Spell Eat
 * Tree" or its ATTACK ALTERNATE and swung at the mine.
 */
const CAST_ANIM_STAND = new Set(["Arpl", "Arpm", "Aent"]);
/** The engine's OWN buff rows, for the states no ability defines a buff for.
 *
 *  A stun is the case that matters: Storm Bolt, Firebolt and the Mountain King's Bash carry
 *  no `BuffID` at all, yet a stunned unit shows the "Stunned" icon in every game — because the
 *  engine hangs `BPSE` on anything it pauses. The row says as much itself: Bufftip "Stunned",
 *  Buffubertip "This unit will not move.", `EditorSuffix= (Pause)`, art BTNStun
 *  (Units\CommonAbilityFunc.txt / CommonAbilityStrings.txt). `Bvul` is the same thing for
 *  invulnerability. Only consulted when the buff named no row of its own. */
const KIND_BUFF_ROW: Record<string, string> = { stun: "BPSE", invuln: "Bvul" };
/** Does the model mark clip `seq` as LOOPING (no MDX NonLooping flag)? Read off the instance's
 *  own model, as the viewer's clock does when it decides whether a clip wraps. */
function seqLoops(e: { unit: { instance: { model?: unknown } } }, seq: number): boolean {
  const s = (e.unit.instance.model as { sequences?: { nonLooping?: number }[] } | undefined)?.sequences?.[seq];
  return s !== undefined && s.nonLooping === 0;
}
// mdx-m3-viewer sequence loop modes, named from its ModelInstance code (its own doc
// comment is stale). The mode is not "how many times to play" — it decides who wins
// when the clip ends: the model's own MDX looping flag, or us.
enum SequenceLoopMode {
  /** Obey the clip's MDX `nonLooping` flag — Stands loop, Attack/Death clips play once. */
  ModelDefined = 0,
  /** Never loop: play once, hold the final frame, raise `sequenceEnded`. Forces a
   *  normally-looping clip (a Stand) to END so we can re-roll the next idle-stand
   *  variant when it finishes — the fidget cycle, issue #38. */
  PlayOnce = 1,
  /** Always loop, even a clip the model marks non-looping. */
  Loop = 2,
}
// WC3's selection circle diameter ≈ 72 world units at selection scale 1.0.
const SEL_RADIUS_PER_SCALE = 36;
// Re-clicking the same single unit this many extra times flips its selection
// voice from "What" to the annoyed "Pissed" set (WC3's easter-egg escalation).
const PISSED_AFTER = 3;
// The gold-mine ring is drawn a bit larger than the mine's collision radius (which
// drives worker entry) so it reads as a ring hugging the mine base, not its footprint.
const MINE_RING_SCALE = 1.4;
/**
 * How far a same-type grab (Ctrl-click / double-click) reaches, as a multiple of the
 * viewport, grown about the screen's own centre: 1.5 = a quarter of a screen of slack
 * beyond every edge.
 *
 * OURS, not the game's — nothing in the install states a reach and WC3's own rule is the
 * visible screen. The slack is there because the edge is a cliff: a unit whose feet are a
 * few pixels under the console, or one walking level with the army and a body outside the
 * frame, is plainly part of the group the player meant and was silently left behind. Pick
 * the whole group and the odd straggler comes with it, which is the failure a player would
 * rather have of the two.
 */
const SAME_TYPE_REACH = 1.5;
const ITEM_PICK_RADIUS = 72; // click/hover pick radius around a ground item
const ITEM_RING_RADIUS = 40; // yellow selection/hover ring radius under a ground item
const MINE_APPROACH_SPREAD = 16; // gentle widening of the gold-mine approach ring
// How long a LAN client holds its own prediction on the HUD waiting for the host to report
// it heard the command (WorldSnapshot.ack). Ours, not the game's: several round trips at any
// ping a match is playable on, and short enough that a command lost on the wire costs one
// stale card for a second rather than a frozen one.
const ACK_PATIENCE_MS = 1000;
// Order-confirmation arrow tints (Confirmation.mdx): green = move, red = a-move.
const MOVE_ARROW: [number, number, number] = [0.1, 1, 0.1];
const ATTACK_ARROW: [number, number, number] = [1, 0.15, 0.1];
// Target-circle flash tints (the twin-blink ring, like the gold mine): green for
// a friendly/own building, yellow for allied or neutral, red for a hostile one.
const FLASH_GREEN: [number, number, number] = [0.3, 1, 0.3];
const FLASH_YELLOW: [number, number, number] = [1, 0.88, 0.2];
// Harsh, saturated red (green/blue near zero) so an attack/hostile click flash reads
// as aggressively red — matches the accentuated enemy hover/selection ring tint.
const FLASH_RED: [number, number, number] = [1, 0.08, 0.05];
const TREE_FLAG_HEIGHT = 180; // lift a queue flag to a tree's canopy top
/** A rally flag planted on a BUILDING stands on top of it, at the model's own "Overhead Ref"
 *  (overheadOf). This is the height for a model that has none, or is not drawn yet. OURS. */
const RALLY_TARGET_LIFT = 110;
/** …and on a bare GOLD MINE, which has no entry to ask: `Buildings\Other\GoldMine\GoldMine.mdx`
 *  puts its "Overhead Ref" 157 above the ground. */
const MINE_FLAG_HEIGHT = 157;
/** A rally flag planted on a UNIT stands at its head (rallyLift / headHeight). OURS: no file
 *  places the flag, so these only bound the model-extent reading to something sane. */
const RALLY_HEAD_FRACTION = 0.85;
const RALLY_HEAD_FALLBACK = 100;
const RALLY_HEAD_MIN = 60;
const RALLY_HEAD_MAX = 260;
const TREE_COLLIDER_HEIGHT = 110; // pick trees against a raised plane so clicking up the trunk/canopy still selects them
// Max world distance from the click's ground point to a pickable unit. Gates out
// far/behind-camera units that screen-projection alone would wrongly match.
const PICK_WORLD_MAX = 700;
// Slack around a model's collision shapes, in CSS pixels. OURS — the game's volumes are
// exact and this is only give for the mouse; see pickAt.
const PICK_PAD_PX = 4;
/**
 * How tall a BUILDING with no collision shape of its own is clickable to (world units).
 *
 * A building's click volume in WC3 is a low SLAB sitting on its footprint, not its
 * silhouette — read straight off the install, where 85 of the 87 building collision boxes
 * start at z = 0 and their height runs 26 (Town Hall, Ziggurat) to 300 (Temple of Tides),
 * a median of 113 and 0.23 of the model's own height. So a Necropolis is clicked by its base
 * and not by its spire, and that is the game's own answer, not ours.
 *
 * The number itself IS ours: it is the corpus's median, standing in for a slab the 89
 * shapeless models' artists never drew. See docs/selection.md.
 */
const BUILDING_SLAB = 113;
// How far PAST the terrain hit a click volume may still be reached (world units). OURS: slack
// on the terrain-occlusion test, not a rule of the game's. See pickAt.
const PICK_GROUND_SLACK = 48;
// NOTE: there is deliberately NO selection cap here any more. WC3 stops a selection at 12 units
// (we long stopped at 24), but OpenWar3 lifts it (issue #109): a box-select, a same-type grab or
// a control group holds as many units as you put in it. The HUD absorbs the size instead of the
// sim — `showSelectionGrid` steps the icon grid down a tier every 12 units and folds whatever is
// past the last tier into a "+N" badge on the final icon.
// Neutral Passive (WC3 player 15): shops, taverns, labs, merchants, fountains,
// critters. Owner < 0 (grey minimap, never a player), a distinct team, and the
// sim's `neutralPassive` flag makes them non-hostile with a yellow ring.
const NEUTRAL_PASSIVE_OWNER = -1;
const NEUTRAL_PASSIVE_TEAM = -2;
/** Neutral Hostile (WC3 player 12) — the CREEP player. Owner -1 / team -1 is the same pair
 *  every map-placed creep already gets (see trySeed), so a creep the SCRIPT makes and one the
 *  editor placed are the same thing to the sim: hostile to every player team, hostile to
 *  nobody on its own, grey on the minimap, and never counted as a player's unit. */
const NEUTRAL_HOSTILE_OWNER = -1;
const NEUTRAL_HOSTILE_TEAM = -1;
/** The UnitUI `unitSound` sets of the neutral buildings whose selection makes no interface
 *  click (RtsController.foreignSelectClick): every fountain's `FountainOfLife`,
 *  `FountainOfLifeBlood`, `FountainOfLifeDefiled`, and the Way Gate's `Waygate`. */
const NEUTRAL_SILENT_SOUNDSET = /^(FountainOfLife|Waygate$)/i;

/** One icon in the multi-selection grid. */
export interface SelIcon {
  simId: number;
  icon: string; // BLP command icon path
  hpFrac: number;
  manaFrac: number; // -1 when the unit has no mana pool (no bar drawn), like the hero bar
  focused: boolean; // part of the currently-focused sub-group
  owner: number;
  illusion: boolean; // an image the LOCAL viewpoint may tell apart (the tint's own rule)
  raised: boolean; // a body Animate Dead raised (RAISED_ICON_TINT)
}

/** One button of the hero bar in the screen's top-left corner (issue #95). */
export interface HeroBarEntry {
  simId: number;
  icon: string; // BLP command icon path
  hpFrac: number;
  manaFrac: number; // -1 when the hero has no mana pool (no bar drawn)
  skillPoints: number; // unspent skill points — >0 lights the button's glow
  /**
   * This hero is DEAD and waiting on an altar.
   *
   * It keeps its slot rather than leaving the bar, because the bar is your roster and the
   * roster is what "your second hero" counts down — the same order the altar seats its revive
   * buttons in. The button draws the icon's own `CommandButtonsDisabled\DIS*` twin while it
   * is set (see `disabledIcon`), which is the original's way of saying "you can't press this":
   * the twin is desaturated AND drawn without the gold frame, and the missing frame is most
   * of what reads as unavailable.
   */
  dead: boolean;
  /** The BLP path of the greyed art for `dead` — the icon's `CommandButtonsDisabled\\DIS*`
   *  twin. A PATH, not a decoded URL: the HUD resolves every other icon it draws through its
   *  own `blpUrl`, and this is one more of them. Null when the icon has no directory to
   *  strip; the HUD then falls back to the live art. */
  disabledIcon: string | null;
  /** Seconds until it stands back up, and how far along that is (0..1) — the countdown the
   *  original prints over a reviving hero's portrait. Both 0 while it merely lies dead with
   *  nobody paying for it. */
  reviveSecondsLeft: number;
  reviveFrac: number;
}

// The floating name slab WC3 draws above the unit under the cursor. Colours
// measured off the real client's mouseover shots: the owner (player) line
// is red for an enemy, gold for an ally; the unit's own name and its level are
// white. Everything below the owner line is white regardless of allegiance.
const HOVER_OWNER_ENEMY = "#ff0303"; // WC3 red — a hostile player's name
const HOVER_OWNER_ALLY = "#ffcc00"; // WC3 gold — an allied player's name
/** An ally whose units we COMMAND (shared control, issue #397): the owner's name goes green —
 *  the developer's call: the very green of a full health readout under the portrait
 *  (`.hud-hp-value`, style.css), not the bluish 74,210,105 a video frame of the real client gave. */
const HOVER_OWNER_SHARED = "#46e05a";
const HOVER_TEXT = "#ffffff"; // unit name, "Level N", "Gold: N" — always white

/** A body owed to a script-created unit: the sim unit already exists at this resolved
 *  position, and the renderer attaches a model to it when one has loaded. */
export interface ScriptSpawn {
  typeId: string;
  x: number;
  y: number;
  facing: number;
  player: number;
  team: number;
  simId: number;
}

/** One change to a player's SELECTION, for the trigger engine's selection events
 *  (`EVENT_PLAYER_UNIT_SELECTED` / `_DESELECTED`). Raised here rather than by the sim
 *  because a selection is not world state — it belongs to whoever is looking at the
 *  world. See RtsController.drainSelectionEvents. */
export interface SelectionEvent {
  unitId: number;
  /** The player who selected it — `GetTriggerPlayer()`, and NOT the unit's owner: the
   *  hero a picker clicks belongs to a slot nobody is playing. */
  player: number;
  selected: boolean;
}

/** A type's INVENTORY abilities — every one of them is base code `AInv` (the hero's own `AInv`,
 *  the Pack Mule's `Apak`, the four racial `Ai?n` backpacks) — with the slots each opens. The
 *  sim opens them only once each one's `Requires` is met (`SimUnit.backpacks`): a Footman lists
 *  `Aihn` from the start, and has no inventory until the Backpack research is in. */
function inventoryAbilities(innate: ReadonlyArray<{ id: string; code: string; data: ReadonlyArray<unknown> }>): Array<{ id: string; slots: number }> {
  return innate.filter((a) => a.code === "AInv").map((a) => ({ id: a.id, slots: inventoryCapacity(a.data[0]) }));
}

/** What a SCRIPT did to one unit's look — render state, so it lives on the body (or waits for one
 *  still loading) and a saved game carries it apart from the world (`captureLooks`). */
export interface UnitLook {
  scale?: number;
  vertex?: [number, number, number, number];
  timeScale?: number;
  color?: number;
  /** SetUnitFlyHeight: the height itself, or (`liftFromSim`) the sim's climb. */
  lift?: number;
  liftFromSim?: boolean;
  /** The clip it is holding (SetUnitAnimation) and those queued behind it. */
  anim?: string;
  animQueue?: string[];
}

/** The least time between two of a Locust Swarm's bite noises (RtsController.swarmSoundDue). Ours. */
const SWARM_SOUND_GAP_MS = 280;

export class RtsController {
  private sim: SimWorld;
  private entries: Entry[] = [];
  private byId = new Map<number, Entry>();
  /** A script's animation tags per unit (`AddUnitAnimationProperties`), kept by SIM id rather
   *  than on the entry: a script tags the unit it has just created, a line after `CreateUnit`,
   *  while its model is still loading — the tag has to be there when the body arrives. */
  private readonly animTags = new Map<number, string[]>();
  /** Units braced in Defend (`Adef` switched on), which wear the model's "defend" clips — see
   *  applyStanceAnims. By sim id beside `animTags`, because it is the same kind of word. */
  private readonly stancePoses = new Set<number>();
  /** Mountain Giants with a War Club in hand (`Agra`, its `warclub` buff), which swing the
   *  model's "Upgrade" clips — MountainGiant.mdx's own names for the tree in hand: "Stand
   *  Upgrade", "Walk Upgrade", "Attack Upgrade" beside the plain ones. See applyStanceAnims. */
  private readonly clubPoses = new Set<number>();
  /** Amphibious units out in deep water, which wear the model's "swim" clips — NagaMyrmidon
   *  .mdx's "Stand Swim", "Walk Swim", "Attack Swim", "Death Swim" beside its plain ones;
   *  IllidanEvil.mdx has only "Walk Swim", so he treads water in his plain stand. The same
   *  word a pose tag is (unitAnims.scriptAnimTags). See applyStanceAnims. */
  private readonly swimPoses = new Set<number>();

  /** The clip set for a unit: its type's props, plus whatever its script has tagged it with
   *  (unitAnims.scriptAnimTags). Every rebuild of a unit's clips goes through here. */
  private animSetFor(simId: number, seqs: Array<{ name: string }>, props: string[] | undefined): AnimSet {
    const scripted = this.animTags.get(simId);
    let tags = this.stancePoses.has(simId) ? [...(scripted ?? []), "defend"] : scripted;
    if (this.clubPoses.has(simId)) tags = [...(tags ?? []), "upgrade"];
    if (this.swimPoses.has(simId)) tags = [...(tags ?? []), "swim"];
    if (!tags?.length) return buildAnimSet(seqs, props);
    const tagged = scriptAnimTags(seqs, tags);
    return buildAnimSet(tagged.seqs, [...(props ?? []), ...tagged.props]);
  }
  /**
   * Defs for the sim units the unit REGISTRY does not hold: the map's destructibles, whose
   * type codes come out of `DestructableData.slk` rather than `UnitData.slk`. Combat reads a
   * def for the same thing here as anywhere — the armour MATERIAL that picks the impact
   * sound — and without this a gate under an axe was struck in total silence.
   *
   * Keyed by SIM ID, not by type id, because a destructible's render body is optional: the
   * doodad pass already drew the gate, so `attachDestructibleBody` only ever lands if a
   * widget is found for it, and the `byId` entry that carries a type id may simply not
   * exist. The sim id is what a hit event actually carries.
   */
  private destructibleDefs = new Map<number, UnitDef>();
  /** `BlzSetItemExtendedTooltip` — one item's own long description, by item ENTITY id (the
   *  inventory entry and the ground item share it). Presentation, so it lives here beside the
   *  slot view that reads it rather than in the sim; a new map is a new controller. */
  private itemTooltips = new Map<number, string>();
  /** …and the rest of one item's own words and icon (`BlzSetItemTooltip` / `…Description` /
   *  `…IconPath`), keyed on the item's entity id the same way. */
  private itemTextEdits = new Map<number, Partial<Record<"name" | "tooltip" | "description" | "icon", string>>>();
  // Multi-unit selection: `selected` holds the whole group, `primary` is the
  // leader that drives the HUD (portrait, info panel, command card).
  private selected = new Set<number>();
  /** What `selected` held the last time the trigger engine was told about it, so the next
   *  drain can say what entered and what left (see drainSelectionEvents). */
  private selectionSeen = new Set<number>();
  /** Units this frame's click RE-ISSUED into the selection although they were already in
   *  it — WC3's double-click/Ctrl-click rebuilds the selection rather than leaving it
   *  alone, so the unit is deselected and selected again. See drainSelectionEvents. */
  private reselected: number[] = [];
  private primary: number | null = null;
  private focusedKey = ""; // sub-group (type, or hero id) currently focused
  private selectedMine: number | null = null; // a selected gold mine (resource)
  private selectedItem: number | null = null; // a selected ground item (shows its info on the HUD)
  private aoeHighlight = new Set<number>(); // sim ids of units an armed AoE spell would hit (green-tinted)
  private sounds: SoundBoard | null = null; // unit voice lines (set by the host)
  private lastVoiceId: number | null = null; // last single unit that spoke (for What→Pissed escalation)
  private voiceStreak = 0; // consecutive re-clicks of that same unit
  private lastIdleWorker: number | null = null; // last idle worker selected via the badge/F8/~ cycle
  private lastCycledBuilding: number | null = null; // last building the gamepad's L2 cycle picked (issue #162)
  private buildingTiers = new Map<string, number>(); // type id → its tech tier, for that cycle (`techTier`)
  private groups = new Map<string, number[]>(); // control groups "0".."9" → ordered member sim ids
  private localPlayer = 0; // owner whose units a drag-box selects
  private localTeam = 0; // team whose combined sight reveals the fog of war
  // Viewer instances the RTS drives visibility for (seeded neutrals + creeps). The
  // map renderer skips these when it fog-hides the remaining static map widgets, so
  // the two systems never fight over the same instance. Populated once at seed time.
  private seededInstances = new Set<unknown>();
  // Every viewpoint in the match, created on demand (viewpoint.ts). Exactly ONE exists at
  // runtime — the local player's — because nothing asks for a second yet; Phase E's snapshots
  // are what start calling viewpointFor with somebody else's slot.
  private viewpoints!: VisionSet;
  /** Buildings each player still believes are standing (docs/multiplayer.md item 6b/6c). Fed
   *  from `drainDeadStructures` and cleared by sight. Nothing RENDERS these yet — the local
   *  player still loses a destroyed building off its own screen, which is item 6d — but the
   *  memory is now correct, which is what a snapshot needs. */
  private ghosts = new GhostMemory();
  /** The match's end of the wire, once a LAN game hands one over (item 10b). null in
   *  single-player, where the local sim is the only authority and there is nothing to send to
   *  or diff against. */
  private matchLink: MatchLink | null = null;
  /** The latest snapshot, id-indexed. Empty on the host and in single-player; on a client it
   *  is where the renderer's visibility answers come from (see `modelHidden`). */
  private readonly snapshot = new SnapshotIndex();
  /** Seconds since the match began — the authority's clock the snapshot is stamped with, so a
   *  client can drop one that arrived out of order. */
  private matchTime = 0;
  // …and this machine's own, cached because the render path asks it many times a frame.
  // Re-pointed by setLocalPlayer, which is the only thing that can change it.
  private local!: Viewpoint;
  // Who is allied with whom (7.22). Seeded from the lobby's teams, then mutable by the
  // script (SetPlayerAlliance) — so "Player - Make X treat Y as an Ally" and shared
  // vision are real. The sim reads it through SimWorld.alliedPlayers (installed below).
  private alliances = new AllianceTable();
  // Script-placed fog modifiers (CreateFogModifierRect/Radius). The REGISTRY stays here
  // rather than on the Viewpoint because modifier ids are one global handle space shared
  // with JASS; each rebuild is handed the running ones and picks out its own (Viewpoint
  // .rebuild). Created STOPPED — FogModifierStart is what runs one (the same "the BJ shows
  // it, the native doesn't" shape as timer dialogs), so `running` is not a formality.

  private hovered: number | null = null;
  private hoveredMine: number | null = null; // a gold mine under the cursor (neutral)
  private hoveredItem: number | null = null; // a ground item under the cursor (yellow hover ring)
  private previewIds: number[] = []; // units under the live drag-box (marquee preview rings)
  // Custom-map pre-placed PLAYER units (war3mapUnits.doo, owner slots 0–11). Unlike
  // creeps (owner -1) these are seeded OWNED + simulated, so the local player's own
  // units lift the fog of war (issue #33) and are selectable/commandable. Empty on
  // melee maps (which pre-place no player units — WC3 spawns those at runtime).
  // The pathing footprint stamped for each pre-placed building, by position. Handed to
  // the building's sim unit as it seeds so its death frees the ground it stood on.
  private seedingEnabled = false; // gate: don't adopt map units until start setup (teams/local player) is ready
  private seeded = false; // true once trySeed has run at least one scan (creepCamps gate)
  // Melee start-location clear zones (blizzard.j MeleeClearExcessUnits): each USED
  // start location clears the map's Neutral Hostile creeps (and non-structure
  // Neutral Passive critters) within bj_MELEE_CLEAR_UNITS_RADIUS, so a player's
  // base spawns on clean ground. Unused start locations keep their creep camp
  // (that's how a 4-player map played by 2 leaves the empty corners creeped).
  // Set at melee start; empty on custom maps (they run their own triggers).
  private startClearZones: Array<{ x: number; y: number; r2: number }> = [];
  // Instances trySeed cleared as excess (never seeded, hidden for good). The fog
  // pass must skip these too, so managesViewerInstance covers them as well.
  private clearedInstances = new Set<unknown>();
  // Map-placed unit instances trySeed has already handled (seeded OR deliberately
  // skipped). The viewer pushes each Unit into map.units only AFTER its model
  // finishes loading (async), so we adopt them progressively rather than in a
  // single racing pass — see trySeed.
  private processedInstances = new Set<object>();
  private lastSeenUnitCount = -1; // map.units length at the last scan (grows as models stream in)
  /** The authority half — ownership, economy, supply, hero rules, order plumbing.
   *  See game/authority.ts; it imports no renderer, no DOM and no transport. */
  private authority: Authority;
  private overlays: WorldOverlays; // floating HP bars + the hover slab (DOM, client-only)
  /** Voice Control's name tags, while it is on (`setVoiceLabels`); null draws none. */
  private voiceLabels: VoiceLabels | null = null;
  private iconUrl: ((path: string) => string | null) | null = null; // BLP path → drawable URL (setIconResolver)
  // The single floating name/owner slab shown above the unit (or gold mine / ground
  // item) under the cursor. Built lazily into the world layer so it tracks its target
  // Display names for the owner line ("Computer (Normal)", a human's account name).
  // Seeded from the lobby at match start; a player with no entry falls back to "Player N".
  private playerNames = new Map<number, string>();
  // Corpses adopt the dead unit's model instance and sequence it through Death →
  // Decay Flesh → Decay Bone in place, holding the bones until the sim corpse
  // decays (88s). `corpseId` links to the sim corpse so a spell that raises it
  // (Resurrection/Raise Dead) can remove the model at once; -1 = no corpse, so the
  // model just vanishes when its Death clip ends. `phaseT` = seconds in the phase.
  //
  // A HERO's body is the same list and a different ending (issue #126): Death → Dissipate,
  // whose last second fades the body away → gone. It never has a `corpseId`, because a hero
  // leaves no remains for anything to raise, eat or carry — see SimWorld.spawnCorpse.
  private corpses: Array<{ instance: Instance; corpseId: number; anims: AnimSet; phaseT: number; phase: CorpsePhase; hero?: boolean; heroId?: number; simId?: number; held?: boolean; fadeFrom?: Float32Array }> = [];
  private flashRequests: Array<{ x: number; y: number; z: number; radius: number; color: [number, number, number]; sizeToRadius: boolean; unitId?: number }> = [];
  private treePulses: Array<{ x: number; y: number }> = []; // trees to flash yellow on harvest
  // scratch buffers to avoid per-frame allocation
  private loc = new Float32Array(3);
  private quat = new Float32Array(4);
  private world = new Float32Array(3);
  private screen = new Float32Array(2);
  private world2 = new Float32Array(3);
  private screen2 = new Float32Array(2);
  private ray = new Float32Array(6);
  private groundT = Infinity; // ray parameter of the last groundHit (terrain occlusion in pickAt)
  private volumes: PickVolume[] = []; // scratch: one body's click volumes, rebuilt per candidate

  constructor(
    grid: PathingGrid,
    private heightAt: HeightSampler,
    private host: RtsHost,
    private registry: UnitRegistry,
    private abilities: AbilityRegistry,
    private items: ItemRegistry,
    private tech: TechRegistry,
    private upgrades: UpgradeRegistry,
    // Highest terrain height across a building's footprint — used to seat structures
    // on the tallest level they touch instead of the (often lower) centre (issue #15).
    private footMaxHeight: FootprintMaxSampler,
    // The swatch every unit with NO owner wears (a creep, a shop, a critter): black, at an
    // index that depends on which table the install ships (render/teamColor.ts
    // `neutralTeamColor`). Passed in because the answer is in the ART and this object never
    // opens the archives.
    private neutralColor: number,
  ) {
    // Registries power casting/learning/auras + items, and (issue #57) the tech tree:
    // requirements, research effects and shop stock.
    // Seed 1 is a placeholder: the real match seed isn't known until the lobby settles,
    // and arrives via setSeed() at beginMatch — before anything rolls. See setSeed.
    this.sim = new SimWorld(grid, 1, this.abilities, this.items, this.registry, this.tech, this.upgrades);
    this.creepCampView = new CreepCamps(this.sim); // minimap camp clustering, cached off sim.units
    // Fog-of-war grid, aligned to the same world origin as the pathing grid and
    // spanning the whole map (pathing is 32-unit cells; span = cells × 32).
    const [vox, voy] = grid.origin;
    this.viewpoints = new VisionSet(
      this.sim,
      this.alliances,
      // Everything that blocks sight for the whole map: the trees and the other destructibles
      // with an Occlusion Height (SimWorld.sightBlockers).
      () => [...this.sim.trees.values(), ...[...this.sim.sightBlockers.values()].flat()],
      vox,
      voy,
      grid.width * PATHING_CELL,
      grid.height * PATHING_CELL,
    );
    this.local = this.viewpoints.viewpointFor(0); // re-pointed once the lobby says who we are
    // Gate the sim's auto-acquisition on the fog of war (issue #17): idle units only
    // aggro enemies their team can actually SEE. Only the local team's sight is
    // modelled, so other teams pass through as visible (unchanged behaviour).
    // Every team is asked of its OWN grid now. This used to short-circuit every non-local
    // team to "sees everything", because no grid existed for them — harmless while one client
    // rendered one viewpoint, and wrong the moment a host simulates somebody else's army.
    // viewpointForTeam prefers an existing player viewpoint, so the local team keeps being
    // answered by the very grid it always was.
    // …and a unit with an OWNER is answered by that player's viewpoint rather than by whichever
    // player its team happens to list first: a campaign's force is a team whose players need
    // not share vision (VisionSet.visibleToSide, NightElf05's sleeping Druids of the Claw).
    this.sim.visibleToTeam = (team, x, y, owner) => this.viewpoints.visibleToSide(team, owner, x, y);
    this.sim.exploredByTeam = (team, x, y, owner) => this.viewpoints.exploredBySide(team, owner, x, y);
    // What a player may be TOLD about ground they are not looking at. A frozen client's world
    // holds nothing its player was not sent, so there everything in it is known.
    this.sim.knownTo = (player, u) => this.frozenClient || this.viewpoints.knows(player, u);
    this.sim.spotSeenBy = (player, x, y, blockRadius) => this.frozenClient || this.viewpoints.looksAt(player, x, y, blockRadius);
    this.sim.onUprooting = (u) => this.ghosts.noteDestroyed(u, this.viewpoints.viewerSeats());
    // …and on terrain: a treeline or cliff between watcher and target blinds the watcher,
    // whatever team it's on. This is what stops ranged creeps shooting a hero standing on
    // the far side of a forest they cannot see through.
    this.sim.lineOfSight = (x1, y1, x2, y2, radius, flying) => this.local.vision.hasLineOfSight(x1, y1, x2, y2, radius, flying);
    // Allegiance between two PLAYER slots comes from the alliance matrix, not the team
    // (7.22) — so a script that allies two players actually stops them fighting. Creeps
    // (owner < 0) are excluded by SimWorld.playerAllegiance and keep the team rule.
    this.sim.alliedPlayers = (a, b) => this.alliances.coAllied(a, b);
    this.sim.sightLentTo = (owner, team) => {
      for (let p = 0; p < ALLIANCE_SLOTS; p++) {
        if (p !== owner && this.alliances.sharesVisionWith(owner, p) && this.local.teamOfPlayer(p) === team) return true;
      }
      return false;
    };
    // …and whether one will SHOOT the other is the attacker's own PASSIVE grant, which is a
    // different question with a different answer: the matrix is directed, and a campaign that
    // wants one side to hold its fire writes one direction only. See SimWorld.hostile.
    this.sim.passivePlayers = (a, b) => this.alliances.get(a, b, AllianceType.Passive);
    this.sim.passiveWritten = (a, b) => this.alliances.passiveWritten(a, b);
    // …and whose heroes learn from whose kills is the SHARED_XP grant, not the peace between them.
    this.sim.xpSharedWith = (a, b) => this.alliances.get(a, b, AllianceType.SharedXp);
    // …and who may RESCUE whose units is the owner's RESCUABLE grant (SimWorld.tickRescue).
    this.sim.rescuablePlayers = (owner, player) => this.alliances.get(owner, player, AllianceType.Rescuable);
    this.authority = new Authority(this.sim, registry, abilities, tech, upgrades);
    // SHARED CONTROL (issue #397) is the OWNER's grant in the alliance matrix: plain control
    // is `ALLIANCE_SHARED_CONTROL`, full control `ALLIANCE_SHARED_ADVANCED_CONTROL` (which
    // `ShareEverythingWithTeam` grants a leaver's team alongside the first).
    // The dev drawer's Control All cheat lays a FULL grant from every player seat over the
    // matrix for the player who flipped it (`controlAllPlayer`) — the neutrals stay their own.
    this.authority.controlGrant = (owner, player) =>
      player === this.controlAllPlayer && player >= 0 && owner >= 0 && !isNeutralSlot(owner) ? 2
        : this.alliances.get(owner, player, AllianceType.SharedAdvancedControl) ? 2
        : this.alliances.get(owner, player, AllianceType.SharedControl) ? 1 : 0;
    // Upkeep taxes mined gold by the FOOD a player uses, which the authority derives.
    this.sim.foodUsedOf = (player) => this.authority.foodFor(player).used;
    this.overlays = new WorldOverlays(host);
  }

  dispose(): void {
    this.overlays.dispose();
  }

  /** Which player's units a drag-box selects (set at melee start). */
  setLocalPlayer(id: number): void {
    this.localPlayer = id;
    // Ask the SET rather than renaming the viewpoint we happen to hold: the set catches a new
    // one up on the height field, the tree blockers and the lobby's fog mode, all of which are
    // installed before this is called (mapViewer runs initVisionBlockers while the terrain
    // loads, a good half-second earlier).
    this.local = this.viewpoints.viewpointFor(id);
    this.local.setTeam(this.localTeam);
  }

  /** Start the match's RNG from the lobby's seed. Called at beginMatch, which is after the
   *  world exists but before any unit is seeded — i.e. before a single roll. In a LAN game
   *  every client is handed the HOST's seed, so a damage die that comes up 3 on the host
   *  comes up 3 everywhere (docs/multiplayer.md). */
  setSeed(seed: number): void {
    this.sim.reseed(seed);
  }

  /** Player display names for the hover tooltip's owner line (set at match start from the
   *  lobby seating: an AI slot reads the label of its own difficulty, "Computer (Easy)" /
   *  "(Normal)" / "(Insane)"). */
  setPlayerNames(names: Map<number, string>): void {
    this.playerNames = names;
  }

  /** Which slots the lobby seated as COMPUTERS. Their map-placed units hold their ground
   *  (see SimUnit.guarding); a human's do not. */
  private aiPlayers = new Set<number>();

  /**
   * `SetPlayerController(p, MAP_CONTROL_NEUTRAL | _RESCUABLE)` — this slot is PLAYED as a
   * neutral, and **that is an alliance, not a shield**.
   *
   * It was a permanent flag: while a player was neutral-controlled, `hostile()` answered false
   * for every pair it was in and nothing could ever fight it. That stops Illidan attacking the
   * Fishing Village, which is what it was written for — and it also makes a scene the same map
   * stages impossible. The Wildkin cinematic sets the Trackers (a neutral-controlled player)
   * and the Wildkin at each other on purpose:
   *
   *     call SetPlayerAllianceStateBJ( udg_AP2_Trackers, udg_AP6_Wildkin, bj_ALLIANCE_UNALLIED )
   *     call SetPlayerAllianceStateBJ( udg_AP6_Wildkin, udg_AP2_Trackers, bj_ALLIANCE_UNALLIED )
   *
   * — both ways, deliberately, so a Berserk Wildkin can maul an Archer on camera; the scene
   * then writes bj_ALLIANCE_NEUTRAL back to stop it. Against a flag those lines are inert and
   * the fight the shot is OF never happens.
   *
   * So it is granted the way the game grants it: `bj_ALLIANCE_NEUTRAL` is exactly "clear the
   * ally settings, then set ALLIANCE_PASSIVE" (Blizzard.j's SetPlayerAllianceStateBJ), and a
   * neutral controller is that, mutually, with every other slot. Illidan still ignores the
   * village — he is passive toward it from config() onward — and the map's own later alliance
   * calls override it for the pairs they name, because they write the same setting.
   */
  setPlayerNeutral(player: number, neutral: boolean): void {
    if (neutral) this.sim.neutralPlayers.add(player);
    else this.sim.neutralPlayers.delete(player);
    if (!neutral) return;
    // Every player's slot and the two engine players a map talks to by name: Neutral Hostile (12,
    // or 24 on the wide table — whose creeps would otherwise maul the village) and Neutral Passive.
    for (const other of [...Array(playerSeats()).keys(), neutralSlot(PlayerSlot.NeutralHostile), neutralSlot(PlayerSlot.NeutralPassive)]) {
      if (other === player) continue;
      this.alliances.set(player, other, AllianceType.Passive, true);
      this.alliances.set(other, player, AllianceType.Passive, true);
    }
  }

  setAiPlayers(players: Iterable<number>): void {
    this.aiPlayers = new Set(players);
    this.sim.computerPlayers = new Set(this.aiPlayers);
  }

  /**
   * ARM Blizzard's own melee AI with the lobby's computer seats (issue #119; src/ai/).
   *
   * Arm, not start. `MeleeStartingAI` is what actually seats a computer in the real game — the
   * map's own Melee Initialization trigger calls it, and the engine loads `Scripts\<race>.ai`
   * for each slot that is PLAYING and MAP_CONTROL_COMPUTER — and that call now reaches us, one
   * player at a time, as `StartMeleeAI` (→ `startMeleeAIFor`). So this only records what the
   * LOBBY knows and the script does not: which seat sits where, at what difficulty, off which
   * match seed. A map whose init trigger omits "Run melee AI scripts", and every custom map
   * (which runs none of the melee library), gets no computer opponents at all — which is what
   * the real game does with them, and used to be something we did anyway.
   *
   * AUTHORITY-SIDE ONLY, by construction: `tick` drives it inside the branch a frozen client
   * never enters, and every decision leaves through `execute`, which is the same door and the
   * same judgement a human player's click gets. A computer cannot cheat here because there is
   * no route by which it could.
   */
  prepareMeleeAI(
    slots: ReadonlyArray<{ player: number; race: PlayableRace; startX: number; startY: number; difficulty: number; plus?: boolean }>,
    seed: number,
    starts: ReadonlyArray<{ player: number; x: number; y: number }> = slots.map((s) => ({ player: s.player, x: s.startX, y: s.startY })),
    races: ReadonlyMap<number, PlayableRace> = new Map(slots.map((s) => [s.player, s.race])),
    melee = false,
    campaign = false,
    alteredMelee = false,
  ): void {
    // A CAMPAIGN chapter's computers are always Blizzard's — the chapter's own `.ai` script, or a
    // race script if a chapter ever asks for one — and never Computer+, whatever the slot carries
    // (game/aiSeating.ts, pinned by tools/tests/ai-seating-test.cjs).
    this.campaignMatch = campaign;
    slots = armAiSeats(slots, campaign || !plusAllowed());
    this.meleeSeats = new Map(slots.map((s) => [s.player, s]));
    // Is this a MELEE map? The lobby knows and the script does not, and it is the one thing
    // `startMeleeAIFor` needs that it cannot read off the seat — see there. A new match says
    // its piece again, so the note below is once per MATCH and not once per session.
    this.meleeMap = melee;
    // …and a custom map that sets up a melee match anyway (its script runs the whole Melee
    // Initialization — the all-random "ATR" maps), which Computer+ plays (game/aiSeating.ts).
    this.alteredMeleeMap = alteredMelee;
    this.warnedPlusOnCustom = false;
    // EVERY playing seat's start location, computers and people alike — what a Computer+ scout
    // walks its tour round (src/ai/plus/, `PlusHost.startLocations`). `slots` is only the
    // computers, so this is a second list rather than a projection of that one; it defaults to
    // the computers' own so an older caller still names something real.
    this.meleeStarts = starts;
    // …and what EVERY playing seat is playing, people included — lobby data of exactly the same
    // standing as the start locations above it (a melee lobby prints both beside a player's name
    // before the match starts). What reads it is Computer+ naming an opponent to its teammates:
    // "im going to hit the undead" (src/ai/plus/teamchat.ts). `slots` is the computers alone,
    // so this is a second list rather than a projection of it.
    this.meleeRaces = races;
    this.meleeSeed = seed;
    // Built here rather than as a field: `this.sim` is assigned in the constructor BODY, so a
    // field initializer that reached for it would capture `undefined`.
    const host: PlusHost = {
      world: this.sim,
      registry: this.registry,
      abilities: this.abilities,
      items: this.items,
      tech: this.tech,
      upgrades: this.upgrades,
      execute: (player, cmd) => this.execute(player, cmd),
      footprintOf: (tex) => this.footprintOf(tex),
      coAllied: (a, b) => this.alliances.coAllied(a, b),
      creepCamps: () => this.creepCampView.all(),
      // The computer's OWN eyes, not the local player's — every seat has a viewpoint from
      // tick 0 (VisionSet.seat), so this is the same grid its units acquire through.
      visible: (player, x, y) => this.viewpoints.viewpointFor(player).vision.stateAt(x, y) === FogState.Visible,
      foodCeiling: (player) => this.authority.foodCapCeilingOf(player),
      hasFreeHero: (player) => this.authority.hasFreeHero(player),
      // The two things only Computer+ asks for (src/ai/plus/). Both leave through the SAME
      // doors a person's would: a line of chat is routed and relayed exactly as a typed one,
      // and "I have lost, I am leaving" is the ordinary player-left event the map's own melee
      // script is already listening for.
      say: (player, text, scope) => this.onChatSaid?.({ from: player, text, target: { scope: scope ?? "all" } }),
      leave: (player) => this.onPlayerLeft?.(player),
      startLocations: () => this.meleeStarts,
      // What COLOUR a seat wears, which is how one computer names another player to its
      // teammates ("im going to hit blue"). Not the seat number: `SetPlayerColor` can move it,
      // and what a person reads off the minimap is the colour (see `playerColor`).
      playerColor: (player) => this.playerColor(player),
      // …and what they are PLAYING, which is the better name and the one it reaches for first.
      playerRace: (player) => this.meleeRaces.get(player) ?? null,
      // …and whether a seat's game is over, which only the map's script knows (`isPlayerOut`).
      playerOut: (player) => this.isPlayerOut?.(player) ?? false,
      // …and whether this is an ALTERED MELEE map (the all-random "ATR" maps), on which
      // Computer+ hires mercenaries as part of its army (plus/index.ts `mercSupplyPass`).
      alteredMelee: () => this.alteredMeleeMap,
    };
    this.meleeAi = new ScriptAi(host, true);
    this.scriptAi = new ScriptAi(host);
    this.computerPlus = new ComputerPlusAi(host);
    // Kept for the one AI that is not seated by a melee script — Extreme Candy War's heroes, which
    // a custom map's start seats itself (`startCandyWarAI`). A new match starts it over.
    this.plusHost = host;
    this.candyWar = null;
    this.warChasers = null;
    this.grandPrix = null;
    this.balance = null;
    this.miniDota = null;
    this.legionTd = null;
  }

  /** The lobby's answer for each computer seat — where it starts, how hard it plays, and which
   *  of the two AIs plays it — held until the map's script asks for it. Empty outside a match. */
  private meleeSeats = new Map<number, { player: number; race: PlayableRace; startX: number; startY: number; difficulty: number; plus?: boolean }>();
  /** Where every PLAYING seat starts — the lobby's own list, held for the Computer+ scout. */
  private meleeStarts: ReadonlyArray<{ player: number; x: number; y: number }> = [];
  /** …and what each of them is playing, held for the same reason (`PlusHost.playerRace`). */
  private meleeRaces: ReadonlyMap<number, PlayableRace> = new Map();
  private meleeSeed = 1;

  /**
   * `StartMeleeAI(p, "orc.ai")` — put ONE computer behind Blizzard's melee AI.
   *
   * Called from the map's own script (Blizzard.j MeleeStartingAI → PickMeleeAI), which is the
   * only thing in the game that seats a melee computer. The RACE comes from the script's
   * filename, exactly as it does in the original, so a map that asks for "orc.ai" gets an orc
   * player whatever the lobby said; a name we don't recognise falls back to the seat's own race.
   *
   * The seat itself (start location, difficulty, the match seed) is the LOBBY's and was armed
   * by `prepareMeleeAI` before a line of the script ran — the script names who plays, not
   * where they sit.
   */
  /** Where a map's own `.ai` scripts come from, and the engine table their VM calls — the
   *  renderer's, published as the map's script boots (MapViewerScene.runMapScript). `melee` asks
   *  for one of the four race files, which is always the install's. */
  aiScriptHost: { sources(name: string, melee?: boolean): ScriptAiSources | null; hooks(): EngineHooks | null } | null = null;

  /** `StartMeleeAI(p, "war3mapImported\\Murloc_AI.ai")` — a computer on a script of the map's
   *  own (src/ai/scriptAi.ts). A file nobody can find, or no name at all, leaves the
   *  seat with nothing to run but its units still CAST (ai/scriptAi.ts CasterSeat): Test of
   *  Balance seats its wave enemies with `StartMeleeAI(Player(20), "")`. */
  private startScriptAI(player: number, script: string, seat: { race: PlayableRace; startX: number; startY: number; difficulty: number }): void {
    const sources = this.aiScriptHost?.sources(script) ?? null;
    if (!sources || !this.scriptAi) {
      if (script) console.warn(`[ai] StartMeleeAI(${player}, "${script}"): no such AI script in the map or the install — its units cast, and that computer does nothing else`);
      this.scriptAi?.addCaster(player);
      return;
    }
    const [startX, startY] = this.townFor(player, seat.startX, seat.startY);
    this.scriptAi.add(player, script, seat.race, seat.difficulty, startX, startY, this.meleeSeed, sources, this.aiScriptHost?.hooks() ?? null);
  }

  /**
   * A seat the lobby never armed — a CAMPAIGN computer the chapter's w3i does not list as a
   * computer slot (a rescuable or neutral-controlled side the mission hands an AI later, as
   * Orc03 does Grom's `Player(3)` mid-mission). Its town is where its buildings stand (else its
   * units), its race the one the map gave the slot, its difficulty the middle one — a campaign
   * script reads `GetGameDifficulty()`, never `MeleeDifficulty()`.
   */
  private unseatedComputer(player: number): { player: number; race: PlayableRace; startX: number; startY: number; difficulty: number; plus?: boolean } | null {
    // Never a PERSON's seat: the lobby's computers are all in `meleeSeats` already, so a seat
    // that is still PLAYING here is somebody's ("This should only be used for computer-controlled
    // player slots" — the editor's own hint for Start Campaign AI Script, UI\TriggerStrings.txt).
    if (this.meleeStarts.some((s) => s.player === player)) return null;
    let bx = 0, by = 0, bn = 0, ux = 0, uy = 0, un = 0;
    for (const u of this.sim.units.values()) {
      if (u.owner !== player || u.hp <= 0) continue;
      if (u.building) { bx += u.x; by += u.y; bn++; } else { ux += u.x; uy += u.y; un++; }
    }
    if (!bn && !un) return null;
    const [x, y] = bn ? [bx / bn, by / bn] : [ux / un, uy / un];
    return { player, race: this.meleeRaces.get(player) ?? "human", startX: x, startY: y, difficulty: MELEE_NORMAL };
  }

  /** Where `player`'s town stands: its main hall (UnitData `buffType` = "townhall") nearest the
   *  given point, else the point itself. See startMeleeAIFor. */
  private townFor(player: number, x: number, y: number): [number, number] {
    let best: [number, number] = [x, y];
    let bestD = Infinity;
    for (const u of this.sim.units.values()) {
      if (u.owner !== player || !u.building) continue;
      if (this.registry.get(u.typeId)?.buffType !== "townhall") continue;
      const d = (u.x - x) ** 2 + (u.y - y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = [u.x, u.y];
      }
    }
    return best;
  }

  /**
   * The computers of a custom map that no script ever gives an AI. Their units still CAST, and
   * need no autocast switched on for it: with `StartMeleeAI` never called, a computer's Blood Mage
   * on 1.30.4 threw Storm Bolts, Silences and Sleeps at whoever came near and kept Frost Armor,
   * Bloodlust, Inner Fire and Spirit Link on its own (tools/abilities-lab D, F, G). A seat whose
   * AI comes later in the match loses this one to it (ScriptAi.add).
   */
  seatIdleCasters(isComputer: (player: number) => boolean): void {
    for (const player of this.aiPlayers) {
      if (!isComputer(player) || this.aiSeatLog.some(([p]) => p === player) || this.warChasers?.has(player)) continue;
      this.scriptAi?.addCaster(player, true);
    }
  }

  startMeleeAIFor(player: number, script: string): void {
    // Every seat a script asks for is written down IN ORDER: a saved game (docs/save-games.md)
    // seats the same computers on the same scripts before it writes their brains back over them,
    // so each one gets the wiring it would have had (its host, its JASS VM's engine table).
    this.aiSeatLog.push([player, script]);
    const seat = this.meleeSeats.get(player) ?? this.unseatedComputer(player);
    if (!this.meleeAi) return;
    this.scriptAi?.dropCaster(player); // whatever it gets below casts for it (seatIdleCasters)
    if (!seat) {
      // Nothing of its on the map yet, so no town to seat an AI at — but a wave map may well say
      // `StartMeleeAI(p, "")` before it makes its first enemy, and those still cast.
      if (!script && !this.meleeStarts.some((s) => s.player === player)) this.scriptAi?.addCaster(player);
      return;
    }
    // The file is named by its BASENAME for the four melee races (`Scripts\human.ai` and
    // `human.ai` are the same AI). Any other name is the MAP's own script, and it is RUN, never
    // replaced by a race AI: a Murloc player on elf.ai builds nothing a Murloc can build and
    // stands still for the match, which is what (4)Monolith's creep players used to do.
    // (game/aiSeating.ts `pickAi` — the whole decision, pinned headlessly.)
    const pick = pickAi(script, seat, { melee: this.meleeMap, alteredMelee: this.alteredMeleeMap, campaign: this.campaignMatch });
    // A whole-game mod has a melee script for each of its races, under names of its own.
    const modded = pick.ai === "script" && !!playedGame() && (this.meleeMap || this.alteredMeleeMap) && !!this.aiScriptHost?.sources(script, true);
    if (pick.ai === "script" && !modded) return this.startScriptAI(player, script, seat);
    const race = pick.ai === "script" ? seat.race : pick.race;
    // WHERE the computer's town is comes from its own buildings, never the lobby. common.ai
    // does not read a start location at all — its towns are the engine's (`TownHasHall`,
    // `TownHasMine`, `TownWithMine`), clusters around the player's halls — and by the time a
    // script asks for StartMeleeAI its starting units already stand. A melee map puts them on
    // the start location, so nothing changes there; (4)Monolith shuffles its four start REGIONS
    // in Init Variables and builds each player's town in whichever one it drew, so a computer
    // seated by the lobby's coordinates put its Farm and Altar on the far side of the map from
    // its Town Hall, and an Undead one, with no blight there, never built anything at all.
    const [startX, startY] = this.townFor(player, seat.startX, seat.startY);
    // COMPUTER+ (issue #124) — the lobby's Advanced Options switch, arriving here as the seat's
    // own flag. It is the same seam, the same moment and the same arguments: the map's melee
    // script still decides WHO plays and as what, and only which of the two AI objects the seat
    // lands in changes. The two share no state, so a match may hold both.
    //
    // **On a CUSTOM map it is refused**, whatever the switch said. Computer+ is a MELEE player
    // end to end (docs/computer-plus.md): a build order, an expansion clock, a tier-up ladder,
    // a wave that sets off at another player's town. A custom map has none of those things to
    // mean — its "computer" is whatever its own triggers make of the seat — so a Computer+
    // seated there spends the match building a base the map never asked for, and every rule
    // that reads the tech tree or the start locations is reading a melee shape that is not
    // there. Blizzard's own AI is what such a map was written against and is what the seat
    // gets: the switch is a melee setting, and this is where it stops being one.
    //
    // …EXCEPT an ALTERED MELEE map: a custom map whose own script runs the whole Melee
    // Initialization (world/mapKind.ts `runsMeleeInit` — the all-random "ATR" maps). It has
    // every one of those melee things, because it set them up with the melee library itself;
    // what it adds is a rule on top (a random hero out of the altar), and Computer+ meets that
    // with its altar fallback (plus/index.ts `settleHeroSlots`).
    //
    // The custom maps that DO have Computer+ are seated somewhere else entirely and are
    // untouched by this — Extreme Candy War (`startCandyWarAI`), WarChasers (`startWarChasersAI`),
    // Azeroth Grand Prix, Test of Balance and Mini Dota, each with its own AI object and its own
    // rules for that one map (src/ai/plus/customMaps.ts lists them). None goes through `StartMeleeAI`,
    // because a scenario runs none of the melee library.
    // …and in a CAMPAIGN chapter, never at all (`pickAi` answers "melee" with
    // `plusRefused: "campaign"`, silently — a chapter offers no switch to have ticked).
    if (pick.ai === "melee" && pick.plusRefused === "custom") {
      this.warnOncePlusOnCustom();
    } else if (pick.ai === "plus") {
      this.computerPlus?.add(player, race, seat.difficulty, startX, startY, this.meleeSeed);
      // Insane Computer+ plays like a skilled player, and a skilled player ANIMATION-CANCELS:
      // it moves out of a blow's backswing and gives its next order the tick a spell goes off
      // (SimWorld.cancelsBackswing). Every other computer plays each animation out.
      if (seat.difficulty === MELEE_INSANE) this.sim.cancelsBackswing.add(player);
      // …and no harvest bonus, at any difficulty. Computer+ does not cheat — see
      // docs/computer-plus.md and `AiPlayer.bypassFog`, which it also switches off.
      return;
    }
    const file = modded ? script : AI_SCRIPT_FOR[race];
    const sources = this.aiScriptHost?.sources(file, true) ?? null;
    if (!sources) {
      console.warn(`[ai] ${file}: this install has no such melee AI script — that computer's units cast, and it does nothing else`);
      this.meleeAi.addCaster(player);
      return;
    }
    this.meleeAi.add(player, file, race, seat.difficulty, startX, startY, this.meleeSeed, sources, this.aiScriptHost?.hooks() ?? null);
    // The one thing an INSANE computer gets that is the engine's rather than the script's:
    // it is credited TWICE what its workers actually carried home. common.ai never mentions
    // MELEE_INSANE — the difficulty is not in the strategy, it is in the till.
    //
    // "On insane difficulty in Warcraft III skirmishes, the AI receives twice the amount of
    // gold and lumber as the player than what it actually harvested, whereas on easy and
    // normal difficulty it only receives the normal amount" (TV Tropes, Not Playing Fair
    // With Resources; the same doubling is described on the Hive thread "How to double
    // resources workers harvest?" as the Insane AI banking +20 for a +10 load).
    //
    // Applied to the CREDIT and not to the load, which is why the multiplier lives on the
    // stash rather than on the Harvest ability's gold capacity: the mine still gives up ten
    // gold a trip and runs dry on the same schedule as everybody's. An insane computer is
    // paid double for the same digging, not digging twice as fast.
    if (seat.difficulty === MELEE_INSANE) this.sim.setHarvestBonus(player, INSANE_HARVEST_FACTOR);
  }

  /** Is this match a campaign chapter? Set by `prepareMeleeAI`; Computer+ is never seated in one. */
  private campaignMatch = false;
  /** Was this match started on a MELEE map? Set by `prepareMeleeAI`; read by
   *  `startMeleeAIFor`, which refuses Computer+ anywhere else. */
  private meleeMap = false;
  /** …or a custom map whose script runs the whole melee init (`prepareMeleeAI`). */
  private alteredMeleeMap = false;
  private warnedPlusOnCustom = false;
  /** Say once, per match, that a Computer+ seat became a classic one — so a player who ticked
   *  the box and then watched Blizzard's AI play is not left guessing. */
  private warnOncePlusOnCustom(): void {
    if (this.warnedPlusOnCustom) return;
    this.warnedPlusOnCustom = true;
    console.info("[ai] Computer+ is a melee player — on a custom map its seats play Blizzard's AI instead (docs/computer-plus.md).");
  }

  private meleeAi: ScriptAi | null = null;
  /** Computers running a script of their MAP's own (src/ai/scriptAi.ts) — (4)Monolith's creeps. */
  private scriptAi: ScriptAi | null = null;
  /** The Computer+ seats (issue #124, src/ai/plus/). A separate object from `meleeAi` on
   *  purpose: the two AIs share no mutable state, and a seat is in exactly one of them. */
  private computerPlus: ComputerPlusAi | null = null;
  /** The host `prepareMeleeAI` built, for `startCandyWarAI`. */
  private plusHost: PlusHost | null = null;
  /** Computer+ on Extreme Candy War (src/ai/plus/extreme-candy-war/) — null on every other map. */
  private candyWar: CandyWarAi | null = null;
  /** Computer+ on WarChasers (src/ai/plus/warchasers/) — null on every other map. */
  private warChasers: WarChasersAi | null = null;
  /** Computer+ on Azeroth Grand Prix (src/ai/plus/azeroth-grand-prix/) — null on every other map. */
  private grandPrix: GrandPrixAi | null = null;
  /** Computer+ on Test of Balance (src/ai/plus/test-of-balance/) — null on every other map. */
  private balance: BalanceAi | null = null;
  /** Computer+ on Mini Dota (src/ai/plus/mini-dota/) — null on every other map. */
  private miniDota: MiniDotaAi | null = null;
  /** Computer+ on Legion TD (src/ai/plus/legion-td/) — null on every other map. */
  private legionTd: LegionTdAi | null = null;
  /** Selections a COMPUTER made this step (`selectForAi`), raised with the local player's own in
   *  `drainSelectionEvents`. */
  private aiSelections: SelectionEvent[] = [];

  /**
   * Seat Computer+ on EXTREME CANDY WAR's hero seats (src/ai/plus/extreme-candy-war/, docs/candy-war-ai.md).
   *
   * Called by the custom-map start once the script has run, and only for that map: a scenario runs
   * none of the melee library, so nothing else would ever seat a computer there, and in the real
   * game a computer seat on this map stands in the hero picker for the whole match. `readBool` reads
   * a boolean global of the running script (`udg_GameOn`), which is how the AI knows the intro is
   * over and the picker is open.
   *
   * Nothing is GRANTED here. The seat's starting gold, food cap, leaderboard row and share of the
   * player count all come from the map's own init, because the script is told the seat is a
   * player's (`MapViewerScene.runMapScript`'s `onBoot`).
   */
  startCandyWarAI(seats: ReadonlyArray<{ player: number; difficulty: number }>, readBool: (name: string) => boolean | null): void {
    if (!this.plusHost || !seats.length) return;
    const host: CandyHost = {
      ...this.plusHost,
      select: (player, unitId) => this.selectForAi(player, unitId),
      scriptBool: readBool,
      heroKills: () => this.sim.heroKills,
    };
    const ai = (this.candyWar ??= new CandyWarAi(host));
    for (const s of seats) ai.add(s.player, s.difficulty, this.meleeSeed);
  }

  /**
   * Seat Computer+ on WARCHASERS' hero seats (src/ai/plus/warchasers/, docs/warchasers-ai.md).
   *
   * The same seam as `startCandyWarAI` and for the same reason: a scenario runs none of the melee
   * library, so nothing else would seat a computer, and in the real game a computer seat on this map
   * stands on the hero picker's floor as a wisp for the whole match. It needs nothing but the plain
   * Computer+ host — it picks by walking its wisp, which the map's own region triggers see.
   */
  startWarChasersAI(seats: ReadonlyArray<{ player: number; difficulty: number }>): void {
    if (!this.plusHost || !seats.length) return;
    const ai = (this.warChasers ??= new WarChasersAi(this.plusHost));
    for (const s of seats) ai.add(s.player, s.difficulty, this.meleeSeed);
  }

  /**
   * Seat Computer+ on AZEROTH GRAND PRIX's racer seats (src/ai/plus/azeroth-grand-prix/, docs/grand-prix-ai.md).
   *
   * The same seam as `startCandyWarAI`: a scenario runs none of the melee library, and this map's
   * script counts nobody but `MAP_CONTROL_USER` as a racer, so in the real game a computer seat
   * is not in the race at all. `port` is the seat's doors onto the SCRIPT — its arrow keys, the lap
   * dialog and what the board shows — which the scene owns because the interpreter is the scene's.
   * The cart's buttons go through `execute` like anybody's. Nothing is granted: the seat is given
   * its picker, its cart and its place on the board by the map's own init, because the script is
   * told the seat is a player's (`MapViewerScene.runMapScript`'s `onBoot`).
   */
  startGrandPrixAI(seats: ReadonlyArray<{ player: number; difficulty: number }>, port: GrandPrixPort): void {
    if (!seats.length) return;
    const ai = (this.grandPrix ??= new GrandPrixAi({ world: this.sim, execute: (player, cmd) => this.execute(player, cmd) }));
    ai.attach(port);
    for (const s of seats) ai.add(s.player, s.difficulty, this.meleeSeed);
  }

  /**
   * Seat Computer+ on TEST OF BALANCE's hero seats (src/ai/plus/test-of-balance/, docs/test-of-balance-ai.md).
   *
   * The same seam as `startCandyWarAI`: a scenario runs none of the melee library, and this map's
   * script counts nobody but `MAP_CONTROL_USER` as a player — the draft, the reward dialogs and the
   * wait on everybody's answer all ask it — so in the real game a computer seat is an empty chair
   * beside the pillar. `port` is the seat's doors onto the SCRIPT (the reward dialog, the pillar's
   * handle, the day's number), which the scene owns because the interpreter is the scene's. The
   * hero's own buttons go through `execute` like anybody's. Nothing is granted: the seat's picker,
   * its hero, its roast and its vial all come from the map's own init, because the script is told
   * the seat is a player's (`MapViewerScene.runMapScript`'s `onBoot`).
   */
  startBalanceAI(seats: ReadonlyArray<{ player: number; difficulty: number }>, port: BalancePort): void {
    if (!this.plusHost || !seats.length) return;
    const ai = (this.balance ??= new BalanceAi(this.plusHost));
    ai.attach(port);
    for (const s of seats) ai.add(s.player, s.difficulty, this.meleeSeed);
  }

  /**
   * Seat Computer+ on MINI DOTA's hero seats (src/ai/plus/mini-dota/, docs/mini-dota-ai.md).
   *
   * The same seam as `startCandyWarAI`, for the other lane map and for every version of it. `port` is
   * the Reforged copies' hero-picker window, which is the script's and so the scene's; the older
   * copies sell their heroes out of taverns, which the AI walks to and buys from through `execute`.
   * Nothing is granted: the seat's gold, its income and its place on the board come from the map's
   * own init, because the script is told the seat is a player's (`runMapScript`'s `onBoot`).
   */
  startMiniDotaAI(seats: ReadonlyArray<{ player: number; difficulty: number }>, port: MiniDotaPort): void {
    if (!this.plusHost || !seats.length) return;
    const ai = (this.miniDota ??= new MiniDotaAi({ ...this.plusHost, heroKills: () => this.sim.heroKills }));
    ai.attach(port);
    for (const s of seats) ai.add(s.player, s.difficulty, this.meleeSeed);
  }

  /**
   * Seat Computer+ on LEGION TD's builder seats (src/ai/plus/legion-td/, docs/legion-td-ai.md).
   *
   * The same seam as `startCandyWarAI`, for a map whose script cannot be read (it is obfuscated
   * Lua): the seat's builder, its gold and its place on the board come from the map's own init,
   * because the script is told the seat is a player's (`runMapScript`'s `onBoot`), and what the
   * map PRINTS reaches the AI through `heardScript`.
   */
  startLegionTdAI(seats: ReadonlyArray<{ player: number; difficulty: number }>): void {
    if (!this.plusHost || !seats.length) return;
    const ai = (this.legionTd ??= new LegionTdAi(this.plusHost));
    for (const s of seats) ai.add(s.player, s.difficulty, this.meleeSeed);
  }

  /**
   * A line the map's SCRIPT printed for `player` (`DisplayTextToPlayer` and its kin, after the
   * script's own local-player gate). A custom map's computers read the announcements a person
   * reads — Legion TD's "LEVEL 3: 100 Scorpions (…)" is the only place the next wave is described.
   * Authority-side, like `heardChat`.
   */
  heardScript(player: number, text: string): void {
    this.legionTd?.scriptLine(player, text);
  }

  /**
   * A computer player SELECTS a unit — for the map's selection triggers and nothing else.
   *
   * WC3 raises `EVENT_PLAYER_UNIT_SELECTED` for a player's selection, and a whole genre of custom map
   * reads it (a hero picker, a vote sign). A computer has no selection panel, so it has no other way
   * to use one; this raises exactly the event a person's click would, for that player, and touches no
   * one's actual selection. Authority-side, like every AI decision.
   */
  selectForAi(player: number, unitId: number): void {
    this.aiSelections.push({ unitId, player, selected: true });
  }

  /** The creeps' spellcasting, made on the first authority tick of a seeded match and kept
   *  for the match — see src/ai/creeps.ts. */
  private creepCaster: CreepCaster | null = null;

  // --- saved games (issue #159, docs/save-games.md) -----------------------------------------------

  /** Every `StartMeleeAI`/`StartCampaignAI` the map's script made, in order (startMeleeAIFor). */
  readonly aiSeatLog: Array<[number, string]> = [];
  /** The ability rows a SCRIPT rewrote mid-match (`BlzSetAbilityTooltip`, `BlzSetAbilityIcon`) —
   *  the per-map overlay the map's own object data does not put back on a load. */
  private readonly abilityEdits = new Map<string, AbilityDef>();

  /**
   * The objects a match makes LAZILY, made now — before a saved game is written over this
   * controller. The codec writes a saved object INTO the one already standing at its place, which
   * is how it keeps that object's wiring; one that does not exist yet would come back without it.
   */
  prepareForLoad(): void {
    this.creepCaster ??= new CreepCaster(this.sim, this.abilities);
  }

  /**
   * A saved game has just been written over the world (docs/save-games.md). The ENTRIES — the
   * models standing for units — are still the ones the map's own start adopted, so they are
   * reconciled with the world as it now is: an entry whose unit the save does not have is
   * retired, an entry whose unit is now another type is reported for a new model, and every unit
   * that has no entry is reported for a body. The caller (the scene, which owns model loading)
   * does the loading; nothing here touches the sim.
   */
  /**
   * The LOOKS a script gave units (`SetUnitScale`, `SetUnitVertexColor`, `SetUnitTimeScale`,
   * `SetUnitColor`): render state, kept on the entries rather than in the world, so a saved game
   * takes them off the entries here and `restoreLooks` puts them back on the bodies of the load.
   */
  captureLooks(): Array<[number, UnitLook]> {
    const out: Array<[number, UnitLook]> = [];
    for (const e of this.entries) {
      const look: UnitLook = {};
      const def = this.registry.get(e.typeId);
      if (e.baseScale !== (def?.modelScale || 1)) look.scale = e.baseScale;
      if (e.baseColor) look.vertex = [e.baseColor[0], e.baseColor[1], e.baseColor[2], e.baseColor[3]];
      if (e.timeScale !== 1) look.timeScale = e.timeScale;
      if (e.colorOverride !== undefined) look.color = e.colorOverride;
      if (e.liftFromSim) look.liftFromSim = true;
      else if (def && e.moveHeight !== lift(def.moveHeight)) look.lift = e.moveHeight;
      // The clip a script has it holding (`SetUnitAnimation`) and what is queued behind it.
      if (e.scriptClip && e.castAnimHeld && e.castAnimT > 0 && e.curSeq === e.scriptClip.seq) {
        look.anim = e.scriptClip.name;
        if (e.animQueue?.length) look.animQueue = [...e.animQueue];
      }
      if (Object.keys(look).length) out.push([e.simId, look]);
    }
    // …and a look still waiting for its body is the same thing a step earlier.
    const waiting = new Set([...this.pendingLook.keys(), ...this.pendingAnim.keys(), ...this.pendingAnimQueue.keys()]);
    for (const id of waiting) {
      if (this.byId.has(id)) continue;
      const look: UnitLook = { ...this.pendingLook.get(id) };
      const anim = this.pendingAnim.get(id), queue = this.pendingAnimQueue.get(id);
      if (anim !== undefined) look.anim = anim;
      if (queue?.length) look.animQueue = [...queue];
      out.push([id, look]);
    }
    return out;
  }

  /** `inPlace`: the bodies are a LATER moment's (a replay's keyframe), so each is first put back
   *  to its type's own look — one the keyframe does not name had none. */
  restoreLooks(looks: ReadonlyArray<[number, UnitLook]>, inPlace = false): void {
    if (inPlace) for (const e of this.entries) this.resetLook(e);
    for (const [id, look] of looks) {
      if (!this.sim.units.has(id)) continue;
      if (look.scale !== undefined) this.setUnitScale(id, look.scale);
      if (look.vertex) this.setUnitVertexColor(id, ...look.vertex);
      if (look.timeScale !== undefined) this.setUnitTimeScale(id, look.timeScale);
      if (look.color !== undefined) this.setUnitTeamColor(id, look.color);
      this.wearLift(id, look);
      if (look.animQueue) this.pendingAnimQueue.delete(id); // the controller's own copy of the same queue
      if (look.anim !== undefined) this.setUnitAnimation(id, look.anim);
      for (const q of look.animQueue ?? []) this.queueUnitAnimation(id, q);
    }
  }

  private wearLift(simId: number, look: UnitLook): void {
    if (look.lift !== undefined) this.setUnitFlyHeight(simId, look.lift);
    if (look.liftFromSim) this.setUnitFlyHeight(simId, 0, 1);
  }

  /** A body as its type dresses it: every script look taken off (restoreLooks, in place). */
  private resetLook(e: Entry): void {
    const def = this.registry.get(e.typeId);
    if (!def) return;
    e.baseScale = def.modelScale || 1;
    e.selRadius = (def.selScale || 1) * SEL_RADIUS_PER_SCALE;
    e.animRunSpeed = def.animRunSpeed ?? 0;
    this.applyFieldOverrides(e);
    const tint = tintColor(def) ?? new Float32Array([1, 1, 1, 1]);
    this.setUnitVertexColor(e.simId, tint[0], tint[1], tint[2], tint[3]);
    if (e.timeScale !== 1) this.setUnitTimeScale(e.simId, 1);
    if (e.colorOverride !== undefined) {
      e.colorOverride = undefined;
      const u = this.sim.units.get(e.simId);
      if (u) e.unit.instance.setTeamColor?.(this.unitColor(u.owner));
    }
    e.liftFromSim = undefined;
    e.moveHeight = lift(def.moveHeight);
  }

  /** What `attachInstance` reads off the script's own maps — the animation TAGS, the blend time
   *  and the unit fields — for a body that was standing before the save was written in behind it. */
  private redressBody(e: Entry, inPlace: boolean): void {
    const def = this.registry.get(e.typeId);
    const seqs = e.unit.instance.model?.sequences;
    if (!def || !seqs || e.borrowedBody) return;
    const blend = this.scriptBlend.get(e.simId);
    if (blend !== undefined || inPlace) e.unit.instance.setBlendTime?.(blend ?? def.animBlend);
    this.applyFieldOverrides(e);
    if (!inPlace && !this.animTags.has(e.simId)) return;
    e.anims = this.animSetFor(e.simId, seqs, animPropsFor(def, e.altModel ?? this.sim.units.get(e.simId)?.altModel ?? false));
    if (this.animTags.has(e.simId)) this.setUnitAnimation(e.simId, ""); // worn at once: addUnitAnimationProperties says why
  }

  reconcileAfterLoad(inPlace = false): { needBody: SimUnit[]; retyped: Array<{ id: number; to: string }> } {
    for (const [id, def] of this.abilityEdits) this.abilities.setCustom(id, def);
    // The sight footprints were cast over the ground the load replaced (a tree it stands up
    // again, or has down): a cache, so it is simply cast afresh.
    this.viewpoints.forgetFootprints();
    const retyped: Array<{ id: number; to: string }> = [];
    for (const e of [...this.entries]) {
      const u = this.sim.units.get(e.simId);
      if (!u) {
        this.dropEntry(e);
        continue;
      }
      if (e.typeId !== u.typeId) retyped.push({ id: e.simId, to: u.typeId });
      // Loaded over a match that was already PLAYING (a replay seeked back in place, issue
      // #454): the body was in the middle of whatever its unit was doing then — a spell clip
      // held, a swing followed through, a walk measured from where it was drawn. Those are the
      // picture's clocks, not the unit's, so they are let go and the picker starts afresh from
      // the unit as it now is; everything it shows by an EDGE (in a mine, lying down) is read
      // off the unit next frame anyway.
      if (inPlace) this.releaseClips(e);
      if (e.typeId === u.typeId) this.redressBody(e, inPlace);
    }
    // …and the corpses drawn are the later match's: the load's are bodied again by the caller.
    if (inPlace) {
      for (const c of this.corpses) c.instance.hide();
      this.corpses.length = 0;
    }
    const needBody = [...this.sim.units.values()].filter((u) => !this.byId.has(u.id));
    // Who is selected, grouped and hovered is the save's, and may name a unit that is gone.
    for (const id of [...this.selected]) if (!this.sim.units.has(id)) this.selected.delete(id);
    this.hovered = null;
    this.creepCampView.reset();
    this.lastSeenUnitCount = -1;
    this.retintUnits();
    return { needBody, retyped };
  }

  /** Let go of everything an entry's body was holding on its own clock (reconcileAfterLoad). */
  private releaseClips(e: Entry): void {
    e.castAnimT = 0;
    e.castAnimSticky = false;
    e.castAnimHeld = false;
    e.animQueue = undefined;
    e.followLeft = -1;
    e.workBlowT = -1;
    e.curSeq = -1;
    e.curRate = -1;
    e.moveEma = 0;
    e.prevDrawnX = NaN;
    e.prevDrawnY = NaN;
    e.floorEpoch = undefined;
    this.pendingAnim.delete(e.simId);
    this.pendingAnimQueue.delete(e.simId);
  }

  /**
   * A player has LEFT the game — raised for a Computer+ seat that has conceded.
   *
   * Wired by the presentation side to `EVENT_PLAYER_LEAVE` on the map's own script, because
   * that is where the meaning of leaving lives: Blizzard.j's `MeleeTriggerActionPlayerLeft`
   * hands the units to Neutral Passive and calls `MeleeDoLeave`, and the victory check that
   * follows is the map's. Nothing here decides any of it.
   */
  onPlayerLeft: ((player: number) => void) | null = null;

  /** `allyourbasearebelongtous` / `somebodysetupusthebomb` — end the match for `player`. The
   *  SCENE's to answer (render/mapViewer.ts), because who has won is the map script's business:
   *  it runs Blizzard.j's own CustomVictoryBJ / CustomDefeatBJ, which is what a campaign chapter
   *  and a melee map both end through. */
  onEndCheat: ((player: number, won: boolean) => void) | null = null;
  /** `itvexesme` / `strengthandhonor` are on: what the script's IsNoVictoryCheat /
   *  IsNoDefeatCheat answer (natives/dialogs.ts). Match state, so a save keeps it. */
  noVictory = false;
  noDefeat = false;
  /** A cheat was used — the replay recorder's tap (game/replay.ts). */
  onCheat: ((player: number, kind: CheatKind, n?: number) => void) | null = null;
  /** …and a selection cheat, with the units it acted on. */
  onCheatSelected: ((kind: "hp" | "mp" | "cooldown" | "kill", ids: readonly number[]) => void) | null = null;
  /** A replay CORRECTION was applied (`fix`): the recorder keeps it as an input (game/replay.ts). */
  onFix: ((player: number, fix: Fix) => void) | null = null;

  /**
   * Inside the AI block of a step (`tick`) — what a replay stamps an input's PHASE with, since a
   * computer decides after the inputs that arrived between frames and before the world steps.
   */
  inAiPhase = false;

  /**
   * PLAYBACK of a replay (issue #158): the computers are seated as usual — seating may itself
   * set things on the world — but never THINK. Their decisions are in the file, handed back
   * at exactly the point of the step they were made (`replayAiInputs`).
   */
  replayAiInputs: (() => void) | null = null;

  /** Inside a map AI script's tick — see the AI block in `tick`. */
  inScriptAi = false;

  /** The player who switched the dev drawer's Control All cheat on, or null (`cheat`). */
  controlAllPlayer: number | null = null;

  /**
   * A DEV tool's hand on seats — src/w3g's re-enactment of a Warcraft III replay (issue #459).
   * Ticked in the AI block, beside the computers, so what it gives through `execute` is
   * recorded exactly as a computer's decisions are and the .o3r plays back without it. Set only
   * by a dev boot (`MapViewerScene.devSeatDriver`); nothing in the game reads it otherwise.
   */
  seatDriver: { tick(dt: number): void } | null = null;

  /** What a seat driver is handed: the sim and the object tables it translates against. */
  seatDriverParts(): { sim: SimWorld; registry: UnitRegistry; abilities: AbilityRegistry; items: ItemRegistry; upgrades: UpgradeRegistry; tech: TechRegistry } {
    return { sim: this.sim, registry: this.registry, abilities: this.abilities, items: this.items, upgrades: this.upgrades, tech: this.tech };
  }

  /**
   * Has this seat been REMOVED from the match — `RemovePlayer`, defeated or left? Answered by
   * the presentation side, which is where the script's `playerGameOver` hook lands. A leaver
   * in a team game keeps its units on the field (`ShareEverythingWithTeam`), so nothing in the
   * sim can tell; Computer+ asks this to know a teammate has gone (`PlusHost.playerOut`).
   */
  isPlayerOut: ((player: number) => boolean) | null = null;

  /** The owner-line label for a player slot — the lobby name, or a generic
   *  "Player N" fallback so an un-seeded slot still reads sensibly. */
  private playerLabel(owner: number): string {
    return this.playerNames.get(owner) ?? `Player ${owner + 1}`;
  }

  /** `SetPlayerColor` — slot → the colour index its units, dots and name wear.
   *  Empty means "the slot's own index", which is WC3's default and what every melee map
   *  keeps; only an override lives here. */
  private playerColors = new Map<number, number>();

  /**
   * A player slot's COLOUR, which is not the same thing as the slot.
   *
   * The renderer used to hand `owner` straight to `setTeamColor` ("player slot doubles as
   * team color for now"), which holds for melee — every slot keeps its default colour — and
   * fails on any map that says otherwise. Rise of the Naga is the plain case: its config()
   * assigns the twelve defaults, then a trigger runs
   *
   *     call SetPlayerColorBJ( udg_AP1_Player, PLAYER_COLOR_BLUE, true )
   *
   * so Maiev's slot 0 is BLUE, not red. `changeExisting` recoloured the units standing there
   * at the time (that is a `ForGroup` of `SetUnitColor`, which we did honour), and everything
   * spawned afterwards came out red — half the player's army one colour, half the other.
   *
   * A NEUTRAL owner (-1, both the creeps and the shops) is not a slot at all and wears the
   * black neutral swatch (`neutralColor`). Handing the viewer -1 bound no swatch and drew the
   * creeps' team-coloured parts in the viewer's opaque-white fallback texture.
   */
  playerColor(owner: number): number {
    if (owner < 0) return this.neutralColor;
    return this.playerColors.get(owner) ?? owner;
  }

  /** `SetPlayerColor` — the player's colour from here on. Deliberately does NOT recolour the
   *  units already on the field: WC3 leaves that to `SetPlayerColorBJ`'s `changeExisting`
   *  loop over `SetUnitColor`, which is why that parameter exists at all. */
  setPlayerColor(owner: number, color: number): void {
    this.playerColors.set(owner, color);
  }

  // --- Ally Color Mode (the button right of the minimap, and Alt-A) ------------------------
  //
  // See game/allyColor.ts for what the three modes are and where the game states them. The
  // state lives here for the same reason `playerColors` does: this object owns both halves of
  // the question — who is allied with whom, and what colour a slot wears — and it is the one
  // place the minimap and the world can be answered from consistently.
  //
  // It is a LOCAL display setting, never a fact about the world: nothing here reaches the sim,
  // the wire or another seat, and a client that turns it on sees a recoloured picture of the
  // same match everybody else is playing.

  /** `SetAllyColorFilterState`'s state — 0 off, 1 minimap, 2 minimap + game world.
   *
   *  OpenWar3 boots in MODE 3 (state 2 — minimap AND game world), which is a deliberate
   *  departure from the original's own default: TriggerData's `_SetAllyColorFilterState_Defaults=0`
   *  is what the 2003 client starts in, and Alt-A / the button still cycles away from it. The
   *  mode is a purely LOCAL display setting (nothing here reaches the sim, the wire or another
   *  seat), so choosing a different starting one changes what this machine sees and nothing
   *  about the match. A script that sets the state still overrules it. */
  private allyColorFilter: AllyColorMode = 2;

  /** Called when the mode changes, so the console's button can wear the face of the mode it
   *  is now in. The bodies on the field are re-tinted here (`retintUnits`) — they are ours. */
  onAllyColorModeChange: (() => void) | null = null;

  /** `GetAllyColorFilterState`, and what the button paints its face from. */
  allyColorMode(): AllyColorMode {
    return this.allyColorFilter;
  }

  /** `SetAllyColorFilterState` — from the script, or from the button/Alt-A through
   *  `cycleAllyColorMode`. Out-of-range states clamp (TriggerData: `_Limits=0,2`). */
  setAllyColorMode(state: number): void {
    const next = toAllyColorMode(state);
    if (next === this.allyColorFilter) return;
    this.allyColorFilter = next;
    this.retintUnits();
    this.onAllyColorModeChange?.();
  }

  /** Alt-A / the button: step to the next of the three modes and report where we landed. */
  cycleAllyColorMode(): AllyColorMode {
    this.setAllyColorMode(nextAllyColorMode(this.allyColorFilter));
    return this.allyColorFilter;
  }

  /** This machine holds NO SEAT and is only WATCHING the match (MeleeConfig.observer). Two
   *  readings turn on it and no others: who is an ALLY (`playersAreCoAllied` — everybody is),
   *  and what the ally-colour filter paints (`observedColors`). */
  private observing = false;
  /**
   * Player -> the colour slot the ally-colour filter paints them in while watching.
   *
   * A watcher has no side for the filter to answer from, so it colours the TEAMS instead —
   * team 1 blue, team 2 red, the rest of the palette after them. The ladder itself is
   * `observerTeamColors` (game/allyColor.ts); the caller says who is on which team.
   */
  private observedColors = new Map<number, number>();

  /** Watch this match rather than play it: nobody on the field is ours, and everybody on it
   *  is an ally (see `observing`). `seats` is who is playing and on whose team. */
  observeMatch(seats: ReadonlyArray<{ player: number; team: number }>): void {
    this.observing = true;
    // …an ally of everybody, so their invisible units are drawn to it faded, as to their own side.
    this.local.setWatcher(true);
    this.observedColors = observerTeamColors(seats);
    this.retintUnits();
  }

  /** What `owner` is to the LOCAL player. Both neutrals arrive as owner -1 (see
   *  NEUTRAL_HOSTILE_OWNER / NEUTRAL_PASSIVE_OWNER), which is why a creep is left alone
   *  rather than reddened — allyColor.ts's `allyFilterColor` says why that is the safer half. */
  private colorSide(owner: number): ColorSide {
    if (owner < 0) return "neutral";
    if (owner === this.localPlayer) return "self";
    return this.alliances.coAllied(this.localPlayer, owner) ? "ally" : "enemy";
  }

  /**
   * Is `owner` an ally of the person AT THIS MACHINE — the question every friend-or-foe
   * reading on this screen asks (a selection ring, a hover's owner line, the cursor).
   *
   * A creep is nobody's ally (it arrives as owner -1 and would otherwise fall through the
   * watcher's rule), which is what keeps a creep camp red on an observer's screen. Everything
   * else while watching is a player, and a watcher is allied with all of them.
   */
  private localAlly(owner: number): boolean {
    if (this.observing) return owner >= 0;
    return this.alliances.coAllied(owner, this.localPlayer);
  }

  /** Is this machine only WATCHING (`observing`)? */
  isObserving(): boolean {
    return this.observing;
  }

  /** Is this a MECHANICAL CRITTER that the local viewer must take for a neutral one — not on
   *  its owner's side (SimUnit.critterGuise, issue #194)? Asked by every picture the host draws
   *  of a unit for its own player: the ring, the bar, the hover slab, the cursor. A client is
   *  never asked: its payload already named the critter Neutral Passive (`snapshotFor`). */
  private guised(u: { owner: number; critterGuise?: boolean }): boolean {
    return !!u.critterGuise && !this.localAlly(u.owner);
  }

  /** Which of the minimap's own friend-or-foe tones this dot takes — `self` (white) in every
   *  mode, ally/enemy once one is on, null to keep the player's colour.
   *
   *  A WATCHER takes none of the three: there is no friend and no foe to paint, and what the
   *  filter does for it instead is a per-team COLOUR, which is a player-colour slot rather
   *  than a tone (see `dotColor`). */
  private minimapTone(owner: number): MinimapDot["tone"] {
    if (this.observing) return null;
    return minimapDotTone(this.allyColorFilter, this.colorSide(owner));
  }

  /** The colour slot a minimap DOT is painted in: the watched game's per-team colour while
   *  the filter is on and nobody is playing here, else the player's own (`SetPlayerColor`
   *  moves that, which is why it is asked rather than assumed). */
  dotColor(owner: number): number {
    const observed = this.allyColorFilter > 0 ? this.observedColors.get(owner) : undefined;
    return observed ?? this.playerColor(owner);
  }

  /**
   * The colour a unit's team-coloured parts should wear in the WORLD — what every
   * `setTeamColor` on a body goes through (mapViewer).
   *
   * `override` is a `SetUnitColor` the script put on this one unit; it stands in for the
   * player's colour, and the FILTER stands over both. A filter is a display mode over the
   * whole picture, so while one is on it has the last word — exactly as it does over
   * `SetPlayerColor`.
   */
  unitColor(owner: number, override?: number): number {
    // A WATCHER's filter paints one colour per TEAM rather than mode 3's blue/teal/red, for
    // want of a side of its own — and only in mode 3, exactly as the ordinary filter only
    // reaches the world there (`worldFilterColor`).
    if (this.observing) {
      const observed = this.allyColorFilter >= 2 ? this.observedColors.get(owner) : undefined;
      return observed ?? override ?? this.playerColor(owner);
    }
    return worldFilterColor(this.allyColorFilter, this.colorSide(owner)) ?? override ?? this.playerColor(owner);
  }

  /** The colour THIS BODY wears right now — `unitColor` with the unit's own `SetUnitColor`
   *  folded in — for art that hangs on a unit and must match it (the shop arrow over the
   *  patron). Asked every frame rather than once at spawn, because the ally-colour filter can
   *  change while the art is up and a stale arrow reads as somebody else's unit. */
  bodyColor(simId: number): number | undefined {
    const u = this.sim.units.get(simId);
    if (!u) return undefined;
    return this.unitColor(u.owner, this.byId.get(simId)?.colorOverride);
  }

  /**
   * Called whenever the colours the WORLD is painted in have moved — the filter changing
   * mode, an alliance changing hands under one, a watched match being seated.
   *
   * Everything OUTSIDE the field that wears a player's colour repaints from here, because a
   * name is only readable as "that player" while it matches the units on screen: chat is the
   * one that reads them (mapViewer.renderChat). The bodies themselves are done by
   * `retintUnits`, which raises this.
   */
  onWorldColorsChange: (() => void) | null = null;

  /** Re-tint every body on the field to `unitColor` — for the frame the mode changes on.
   *  Destructibles are skipped: their instance is BORROWED from the viewer (see Entry). */
  retintUnits(): void {
    for (const e of this.byId.values()) {
      if (e.borrowedBody) continue;
      const u = this.sim.units.get(e.simId);
      if (!u) continue;
      e.unit.instance.setTeamColor?.(this.unitColor(u.owner, e.colorOverride));
    }
    this.onWorldColorsChange?.();
  }

  /** Is the player's interface on screen — `ShowInterface` AND `EnableUserUI` (see
   *  MapViewerScene.syncHudVisible, which owns the pair and pushes their AND here). Read by
   *  the world-layer overlays, which belong to the interface even though they are drawn over
   *  the terrain: a cinematic shows no health bars. */
  private interfaceShown = true;

  setInterfaceShown(on: boolean): void {
    this.interfaceShown = on;
  }

  /**
   * Is ALT held down? It INVERTS "Bars Visibility:" (once the game's "Always show Health Bars"
   * checkbox, issue #401) for as long as it is, which is the
   * game's own description of the pair — `GlobalStrings.fdf` HEALTH_BARS_INFO: "This option
   * will always show unit and building health bars. While this option is enabled, holding down
   * the ALT key will temporarily hide these health bars." So with the option OFF the same key
   * shows them, which is the half issue #141 asks for — and under "Only damaged or missing
   * mana" it hides every bar (the developer's rule, 2026-12-16).
   *
   * Pushed in per frame by the map viewer, which is where the keyboard is read.
   */
  private altHeld = false;

  setAltHeld(on: boolean): void {
    this.altHeld = on;
  }

  /** Which team's combined sight lifts the fog of war (allies share vision). */
  setLocalTeam(team: number): void {
    this.localTeam = team;
    this.local.setTeam(team);
  }

  /**
   * Give every lobby seat its own viewpoint, at match start (docs/multiplayer.md Phase E
   * item 2). Call once the slots are known and before the map script runs.
   *
   * This is the point where the authority stops being able to see only through the eyes it
   * happens to be rendering. Until now a non-local player's grid was minted lazily — by
   * `viewpointForTeam` when the sim asked whether that team could acquire something — and it
   * had to GUESS the team by scanning units, because nothing ever told it. Seating states the
   * lobby's answer instead.
   *
   * Seat computer slots too. A host simulates them, so they need their own fog for the
   * acquisition gate exactly as a human does; leaving them out would gate an AI's army on
   * nothing at all.
   */
  seatPlayers(seats: Iterable<{ player: number; team: number }>): void {
    this.viewpoints.seat(seats);
  }

  /**
   * HOST: give the Observers bench its eyes (MeleeConfig.observers).
   *
   * A watcher is a snapshot RECIPIENT like any seat — the host builds one per viewpoint and
   * addresses it by player number (`HostSources.viewers`) — so it needs a viewpoint of its
   * own, and that viewpoint sees EVERYTHING: the whole map is what an observer is for. Seated
   * on a team of its own (its own number), so it shares nobody's sight and nobody shares its.
   * Reveal-all on THIS viewpoint only, never the match's fog mode — the single-player watcher's
   * rule (`setLocalRevealAll`), applied per bench seat.
   */
  seatObservers(players: readonly number[]): void {
    for (const p of players) this.observerSeats.add(p);
    this.viewpoints.seat(players.map((player) => ({ player, team: player })));
    // …and every player's invisible units reach its payload, drawn faded (VisionSet.setObserver).
    for (const player of players) this.viewpoints.setObserver(player, true);
  }

  /**
   * `PLAYER_STATE_OBSERVER` written by a SCRIPT (natives/config.ts → jassHooks state 11): the
   * player becomes an observer and sees the whole map, as a bench observer does — through the
   * same door (VisionSet.setObserver), so it is the player's viewpoint alone and never the
   * match's fog mode. Its units stay its own; this is about its EYES. Writing 0 gives it back
   * the lobby's fog. A bench seat is an observer by the lobby's say and is not un-made here.
   */
  setScriptObserver(player: number, on: boolean): void {
    if (player < 0 || this.observerSeats.has(player)) return;
    this.viewpoints.setObserver(player, on);
  }

  /** The Observers bench's seats (host side) — the recipients whose payload carries the
   *  observer lane (`WorldSnapshot.watched`). */
  private readonly observerSeats = new Set<number>();
  /** The players an observer watches, in seat order: every seat in the match that is not on
   *  the bench. Set by whoever seats the match, on both sides of the wire. */
  private observedPlayers: number[] = [];
  /** A LAN watcher's copy of the host's observer lane, by player (null on the host and on a
   *  player's client — they read their own world). */
  private watchedLane: Map<number, WatchedPlayer> | null = null;

  /** A LAN player's copy of its TEAM-MATES' banks (`WorldSnapshot.allies`), by player — null
   *  on the host, which reads the real ledgers. */
  private allyLane: Map<number, { gold: number; lumber: number }> | null = null;

  /** The ally lane for one recipient (`HostSources.alliesFor`): the bank of every player on
   *  its side. A watcher is told everybody's already (`watchedFor`). */
  private alliesFor(recipient: number): Array<{ player: number; gold: number; lumber: number }> | null {
    if (this.observerSeats.has(recipient)) return null;
    const out: Array<{ player: number; gold: number; lumber: number }> = [];
    for (const player of this.observedPlayers) {
      if (player === recipient || !this.playersAreCoAllied(player, recipient)) continue;
      const stash = this.authority.stashFor(player);
      out.push({ player, gold: stash.gold, lumber: stash.lumber });
    }
    return out.length ? out : null;
  }

  /** The shared-control lane for one recipient (`HostSources.controlFor`, issue #397): who has
   *  granted it control and how far — with a FULL grantor's research, since the recipient now
   *  runs that player's production — and which of its own units an ally is driving. */
  private controlFor(recipient: number): Pick<WorldSnapshot, "control" | "allyCommanded"> | null {
    if (this.observerSeats.has(recipient)) return null;
    const control: NonNullable<WorldSnapshot["control"]> = [];
    for (const player of this.observedPlayers) {
      if (player === recipient) continue;
      const level = this.authority.controlGrant(player, recipient);
      if (level <= 0) continue;
      control.push(level >= 2
        ? { player, level, research: Object.fromEntries(this.sim.tech?.researchedBy(player) ?? []) }
        : { player, level });
    }
    const allyCommanded: number[] = [];
    for (const u of this.sim.units.values()) {
      if (u.owner === recipient && u.commandedBy !== undefined) allyCommanded.push(u.id);
    }
    if (!control.length && !allyCommanded.length) return null;
    return {
      ...(control.length ? { control } : {}),
      ...(allyCommanded.length ? { allyCommanded } : {}),
    };
  }

  /** The players who have handed US full shared control — a leaver's team-mates, or a Full
   *  Shared Unit Control game's (issue #397): the rows of the Team Resources board, whose
   *  banks we now spend. In seat order. */
  fullControlGrantors(): number[] {
    if (this.observing) return [];
    return this.observedPlayers.filter((p) => p !== this.localPlayer && this.authority.controlGrant(p, this.localPlayer) >= 2);
  }

  /** Is this one of OUR units an ally is driving (its last command was the ally's — #397)?
   *  The host reads the sim's own mark; a client, the lane the host sent it. */
  allyDrives(id: number): boolean {
    if (this.frozenClient) return this.allyDriven.has(id);
    const u = this.sim.units.get(id);
    return !!u && u.owner === this.localPlayer && u.commandedBy !== undefined;
  }

  /** A LAN client's copy of the host's shared-control lane: the players whose grant it last
   *  wrote into its matrix, and its own units an ally is driving (the dashed ring). */
  private controlLane = new Set<number>();
  private allyDriven = new Set<number>();

  /** Write the shared-control lane into this client's alliance matrix and ledgers. The grants go
   *  through `setPlayerAlliance`, so a grant changing hands is ANNOUNCED here exactly as on the
   *  host (the matrix's onChange); a grantor missing from the lane has taken it back. */
  private applyControlLane(snap: WorldSnapshot): void {
    const me = snap.recipient;
    const seen = new Set<number>();
    for (const c of snap.control ?? []) {
      seen.add(c.player);
      this.alliances.set(c.player, me, AllianceType.SharedControl, true);
      this.alliances.set(c.player, me, AllianceType.SharedAdvancedControl, c.level >= 2);
      // …and the grantor's research, which the card and this client's authority price that
      // player's production against.
      if (c.research && this.sim.tech) {
        for (const [id, level] of Object.entries(c.research)) this.sim.tech.setResearchLevel(c.player, id, level);
      }
    }
    for (const p of this.controlLane) {
      if (seen.has(p)) continue;
      this.alliances.set(p, me, AllianceType.SharedAdvancedControl, false);
      this.alliances.set(p, me, AllianceType.SharedControl, false);
    }
    this.controlLane = seen;
    this.allyDriven = new Set(snap.allyCommanded ?? []);
  }

  /**
   * What the info panel prints beside a TEAM-MATE's building: whose it is, and that player's
   * gold, lumber, food and — derived from the food, as our own is — upkeep. The real client
   * shows this INSTEAD of the building's queue (`SimpleInfoPanel.fdf`
   * `SimpleInfoPanelIconAlly`, beside the building's own Damage/Armor blocks); the queue of a
   * building is its owner's business, the bank of an ally is the team's.
   *
   * Null for our own building (it shows its queue), for an enemy's or a neutral's (their bank
   * is scouting information), for one we command through shared control, and for a watcher,
   * who has the observer HUD's scoreboard for this.
   */
  private allyPanelOf(id: number, owner: number): { name: string; gold: number; lumber: number; foodUsed: number; foodMax: number } | null {
    if (owner < 0 || owner === this.localPlayer || this.observing) return null;
    if (this.controls(id) || !this.localAlly(owner)) return null;
    const stash = this.allyLane?.get(owner) ?? this.authority.stashFor(owner);
    const food = this.authority.foodFor(owner); // derived from the units, so a client has it too
    return { name: this.playerLabel(owner), gold: Math.floor(stash.gold), lumber: Math.floor(stash.lumber), foodUsed: food.used, foodMax: food.made };
  }

  setObservedPlayers(players: readonly number[]): void {
    this.observedPlayers = [...players];
  }

  /**
   * What the observer HUD shows about `player` (issue #168, game/observerView.ts). The unit
   * records answer everything on both sides of the wire; the bank, the research and the dead
   * heroes come from the watcher's lane on a LAN client, where the local ledgers only ever hold
   * the recipient's own.
   */
  observerView(player: number): ObserverPlayerView {
    const lane = this.watchedLane?.get(player) ?? null;
    return observePlayer({
      units: this.sim.units,
      registry: this.registry,
      abilities: this.abilities,
      items: this.items,
      upgrades: this.upgrades,
      stash: (p) => lane ?? this.authority.stashFor(p),
      food: (p) => this.authority.foodFor(p),
      apm: (p) => lane?.apm ?? this.authority.actions.apm(p, this.sim.elapsed),
      research: (p) => (lane ? Object.entries(lane.research) : this.sim.tech?.researchedBy(p) ?? []),
      fallen: (p) => lane?.fallen ?? this.sim.fallenHeroesOf(p),
      disabledIcon: (icon) => disabledIconPath(icon),
    }, player);
  }

  /**
   * One player's line of the SCORE SCREEN (issue #199, game/scoreTable.ts) — what the sim counted
   * (sim/matchStats.ts) plus the two things read off the world at the end: the heroes the player
   * fielded, living and fallen, and its research. The seat facts are the caller's (the renderer
   * owns names, colours and who won). Only meaningful on the AUTHORITY; a LAN client is handed
   * the host's table instead.
   */
  scoreRowFor(seat: Omit<ScoreSeat, "tally" | "heroes" | "research">): ScoreRow {
    const heroes = [...this.sim.units.values()]
      .filter((u) => u.owner === seat.player && u.isHero && !u.isIllusion)
      .map((u) => ({ typeId: u.typeId, icon: this.registry.get(u.typeId)?.icon ?? "", level: u.level, xp: u.xp }));
    for (const f of this.sim.fallenHeroesOf(seat.player)) {
      heroes.push({ typeId: f.typeId, icon: this.registry.get(f.typeId)?.icon ?? "", level: f.level, xp: f.xp });
    }
    const research = new Map(this.sim.tech?.researchedBy(seat.player) ?? []);
    return scoreRow(
      { ...seat, tally: this.sim.stats.of(seat.player), heroes, research },
      researchableFor(seat.race, this.tech, this.upgrades),
    );
  }

  /** Seconds of match played — the observer's clock. A LAN client's own sim never steps, so it
   *  reads the host's time off the newest payload. */
  matchSeconds(): number {
    return this.frozenClient ? (this.lastApplied?.time ?? 0) : this.sim.elapsed;
  }

  /** The observer lane for one recipient (`HostSources.watchedFor`): every watched player's
   *  bank, APM, research and fallen heroes — for a watcher on the bench, and nobody else. */
  private watchedFor(recipient: number): WatchedPlayer[] | null {
    if (!this.observerSeats.has(recipient)) return null;
    return this.observedPlayers.map((player) => {
      const stash = this.authority.stashFor(player);
      return {
        player,
        gold: stash.gold,
        lumber: stash.lumber,
        apm: this.authority.actions.apm(player, this.sim.elapsed),
        research: Object.fromEntries(this.sim.tech?.researchedBy(player) ?? []),
        fallen: this.sim.fallenHeroesOf(player).map((f) => ({
          id: f.id, typeId: f.typeId, properName: f.properName, level: f.level, revivingAt: f.revivingAt, bodyLeft: f.bodyLeft,
          // …and what it learned and carries, for the observer HUD's hero rows (observerView.ts).
          abilities: f.abilities.map((a) => ({ id: a.id, level: a.level })),
          inventory: f.inventory.map((it) => (it ? { itemId: it.itemId, charges: it.charges } : null)),
        })),
      };
    });
  }

  /** Seed the alliance matrix from the lobby's teams (7.22). Called once start setup
   *  knows who is on which team, BEFORE the map script runs — so the script's own
   *  `SetPlayerAlliance` calls land on top of it rather than under it. `grantsOf` carries a
   *  custom map's own force flags (see SimWorld's `seedFromTeams`). */
  seedAlliances(teamOf: (player: number) => number, grantsOf?: (team: number) => { allied: boolean; sharedVision: boolean } | undefined): void {
    this.alliances.seedFromTeams(teamOf, grantsOf);
  }

  /** Watch the alliance matrix for grants that actually change hands — what the "You have
   *  been granted control of %s's units." line is raised off (see AllianceTable.onChange). */
  set onAllianceChange(fn: (source: number, other: number, type: number, value: boolean) => void) {
    this.alliances.onChange = fn;
  }

  /** JASS SetPlayerAlliance / GetPlayerAlliance. */
  setPlayerAlliance(source: number, other: number, type: number, value: boolean): void {
    this.alliances.set(source, other, type, value);
    // Who is teal and who is red is an ALLIANCE, so a side changing hands repaints the field
    // while an ally-colour filter is on. (Cheap: the matrix only moves on a script's say-so.)
    if (this.allyColorFilter > 0 && type === AllianceType.Passive) this.retintUnits();
  }
  getPlayerAlliance(source: number, other: number, type: number): boolean {
    return this.alliances.get(source, other, type);
  }
  /** blizzard.j's PlayersAreCoAllied — what IsPlayerAlly and every ally count read. */
  playersAreCoAllied(a: number, b: number): boolean {
    // The one rule the matrix cannot hold: EVERYBODY is an ally to a WATCHER. Its seat is
    // outside the table on purpose (ui/lobby.ts OBSERVER_PLAYER is one past the last slot
    // there is), so the table answers "not allied" for it — and read that way every player on
    // the screen comes back an ENEMY: red rings, red owner names, a red cursor, and not one
    // ping or warning heard. A watcher is in the match against nobody, so it is on everybody's
    // side. (Both directions, because a caller may ask either way round.)
    if (this.observing && (a === this.localPlayer || b === this.localPlayer)) return true;
    return this.alliances.coAllied(a, b);
  }

  /** JASS `CripplePlayer(whichPlayer, toWhichPlayers, flag)` — reveal (or re-hide) a
   *  player's units to a set of players. This is NOT shared vision: shared vision lends
   *  you a player's SIGHT (you see through their units' eyes), whereas a cripple/expose
   *  reveals that player's own units *to* you, wherever they stand. It is what melee
   *  does to a player whose "Build Town Hall" timer runs out (blizzard.j
   *  MeleeExposePlayer → CripplePlayer(p, everyoneNotCoAllied, true)).
   *
   *  We render one viewpoint, so only the local player's membership of the force matters. */
  cripplePlayer(player: number, toPlayers: readonly number[], flag: boolean): void {
    // Every recipient in the force, not just this machine's player. The old early-out was
    // client-by-construction: correct while one viewpoint was rendered, and silently wrong
    // the moment the authority has to answer for somebody else.
    for (const recipient of toPlayers) this.viewpoints.setExposed(recipient, player, flag);
  }

  /** CreateFogModifierRect / CreateFogModifierRadius[Loc] — created STOPPED (the native
   *  does not start it; FogModifierStart does). Returns the modifier's id. */
  createFogModifier(m: Omit<FogModifier, "running">): number {
    return this.viewpoints.createFogModifier(m);
  }
  fogModifierStart(id: number): void {
    this.viewpoints.fogModifierStart(id);
  }
  fogModifierStop(id: number): void {
    this.viewpoints.fogModifierStop(id);
  }
  destroyFogModifier(id: number): void {
    this.viewpoints.destroyFogModifier(id);
  }

  /** SetFogStateRect / SetFogStateRadius[Loc] — a ONE-SHOT stamp, not a standing
   *  modifier: it changes the fog where it lands and then lets the grid carry on. On our
   *  rebuilt-every-tick `visible` layer a one-shot VISIBLE therefore only *lights* the
   *  area for an instant — but `explored` is sticky, so the lasting effect is that the
   *  area is discovered (grey), and a one-shot MASKED un-discovers it. That is what the
   *  native is used for in practice; a script that wants an area held open uses a
   *  modifier, which is exactly the distinction the two APIs exist to draw. */
  setFogState(player: number, state: number, area: FogArea): void {
    this.viewpoints.stampFor(player, area, fogStateOf(state));
  }

  /** FogEnable / FogMaskEnable — the grey veil and the black mask, switched globally,
   *  and the IsFog*Enabled getters a cinematic saves and restores them through (7.24). */
  setFogEnabled(on: boolean): void {
    this.viewpoints.setFogEnabled(on);
  }
  setFogMaskEnabled(on: boolean): void {
    this.viewpoints.setFogMaskEnabled(on);
  }
  isFogEnabled(): boolean {
    return this.viewpoints.isFogEnabled();
  }
  isFogMaskEnabled(): boolean {
    return this.viewpoints.isFogMaskEnabled();
  }

  /** Does the local viewpoint render `player`'s fog? True for the local player and any
   *  team-mate — the grid is per-TEAM, so a modifier placed on an ally's fog shows up in
   *  ours, and one placed on an opponent's is invisible here (correctly: it is their fog,
   *  not ours). */
  private seesFor(player: number): boolean {
    return this.local.seesFor(player);
  }

  /**
   * Does the person at THIS MACHINE read `player`'s own side of the game — the things a
   * team-mate is shown and an opponent is not: what a building is making and how long is left
   * on it, which of four identical Blademasters are copies, and the summon clock running over
   * one of them?
   *
   * `seesFor` alone is TEAM membership, and a WATCHER is on nobody's team: its seat sits
   * outside the lobby's slots on purpose (ui/lobby.ts `OBSERVER_PLAYER`), so asked about
   * every player on the field it answers no, and an observer would read the match with an
   * OPPONENT's eyes — the one thing a watcher is not. It is on everybody's side instead,
   * which is exactly the rule `playersAreCoAllied` already states for it.
   *
   * A creep is still nobody's team-mate (owner < 0), for `localAlly`'s reason: it falls
   * through the watcher's rule rather than belonging to it, so a watcher reads a neutral
   * building precisely as a player does.
   */
  private readsSideOf(player: number): boolean {
    if (this.observing) return player >= 0;
    return this.seesFor(player);
  }

  /** Is this the watched player's own unit, or a team-mate's: one whose doings are no secret here? */
  onLocalTeam(u: { team: number }): boolean {
    return u.team === this.localTeam;
  }

  /** The fog-of-war grid — read by the minimap (HUD) and the 3D fog overlay. */
  getVision(): VisionMap {
    return this.local.vision;
  }

  /** True if the RTS drives this viewer instance's fog visibility (seeded neutral
   *  shop or creep). The map renderer skips these when fog-hiding static widgets. */
  managesViewerInstance(inst: unknown): boolean {
    return this.seededInstances.has(inst) || this.clearedInstances.has(inst);
  }

  /** Melee-only: register the USED start locations so trySeed clears the creep
   *  camps (and non-structure critters) the map placed on them, matching
   *  blizzard.j MeleeClearExcessUnits. Call before the seeding scans run; unused
   *  start locations are simply omitted, so their camps survive. */
  setStartLocationClearZones(centers: Array<{ x: number; y: number }>, radius = MELEE.MELEE_CLEAR_UNITS_RADIUS): void {
    const r2 = radius * radius;
    this.startClearZones = centers.map((c) => ({ x: c.x, y: c.y, r2 }));
  }

  /** True when (x,y) is within a used start location's melee clear radius. */
  private inStartClearZone(x: number, y: number): boolean {
    for (const z of this.startClearZones) {
      const dx = x - z.x;
      const dy = y - z.y;
      if (dx * dx + dy * dy <= z.r2) return true;
    }
    return false;
  }

  /** Remove a map-placed unit's viewer instance as melee "excess" (a creep camp or
   *  critter sitting on a used start location): hide it for good and take over its
   *  visibility so the fog pass never shows it again. It is never seeded, so it has
   *  no sim presence — exactly the effect of blizzard.j RemoveUnit. */
  private clearExcessInstance(inst: { hide(): void }): void {
    inst.hide();
    this.clearedInstances.add(inst);
  }

  /** `iseedeadpeople`: reveal the whole map (toggle). A pure override — turning it
   *  back off restores the real fog you'd actually explored. */
  setRevealAll(on: boolean): void {
    this.viewpoints.setStartFog(on ? "revealall" : null);
  }

  /** Lobby "start explored": reveal the whole map as grey terrain memory, keeping
   *  live fog (current sight stays lit, enemy movement in the grey stays hidden). */
  exploreAll(): void {
    this.viewpoints.setStartFog("explored");
  }
  toggleRevealAll(): boolean {
    const on = !this.local.revealed;
    this.setLocalRevealAll(on);
    this.askRules?.("reveal", on);
    return on;
  }

  /** THE RULES THREAD: the page's player sees everything, or stops (`toggleRevealAll` over there). */
  revealAllTo(player: number, on: boolean): void {
    this.viewpoints.viewpointFor(player).setRevealAll(on);
  }

  // --- the rules on a thread of their own (docs/rules-thread.md) ----------------------------------

  /** The match is played ALONE although it has a wire: its rules are on a thread of this machine.
   *  True on both ends, and what single player alone may do (the cheats) is allowed again. */
  alone = false;
  /** THE PAGE's end: ask the thread for it. */
  askRules: ((what: string, ...args: unknown[]) => void) | null = null;

  /** THE RULES THREAD: only a frame's last step is worth a payload (`MatchLink.hold`). */
  holdPayload(on: boolean): void {
    if (this.matchLink) this.matchLink.hold = on;
  }

  /** What the player has in hand, for a saved game written on the thread. */
  handHeld(): HandHeld {
    return { selected: [...this.selected], primary: this.primary, groups: [...this.groups] };
  }

  /**
   * THE RULES THREAD: run `fn` as though `player`, the page's, sat HERE. A saved game is loaded by a
   * machine its player sits at, so the controller is written down as that machine would hold it.
   */
  asPlayer<T>(player: number, team: number, hand: HandHeld | null, fn: () => T): T {
    const was = {
      localPlayer: this.localPlayer, localTeam: this.localTeam, local: this.local, observing: this.observing,
      observedColors: this.observedColors, selected: this.selected, primary: this.primary, groups: this.groups,
    };
    const watcher = this.viewpoints.without(this.localPlayer);
    Object.assign(this, { localPlayer: player, localTeam: team, local: this.viewpoints.viewpointFor(player), observing: false, observedColors: new Map() });
    if (hand) Object.assign(this, { selected: new Set(hand.selected), primary: hand.primary, groups: new Map(hand.groups) });
    try {
      return fn();
    } finally {
      Object.assign(this, was);
      watcher();
    }
  }

  /** Reveal the whole map to THIS MACHINE and to nobody else — an observer's eyes, and
   *  `iseedeadpeople`'s. Deliberately not `setRevealAll`, which is the LOBBY's fog mode and
   *  therefore the whole match's: handing that to a watcher would hand it to every computer
   *  in the game as well (see VisionSet.setStartFog). */
  setLocalRevealAll(on: boolean): void {
    this.local.setRevealAll(on);
  }

  /** Rebuild every viewpoint's sight NOW rather than at its next 10 Hz turn — for a change a
   *  watcher makes while the world is stopped (a paused replay's Fog of War box). */
  rebuildVision(): void {
    const rebuilt = this.viewpoints.rebuildAll();
    for (const vp of rebuilt) this.ghosts.forgetSeen(vp.player, vp, (id) => this.sim.units.get(id));
    if (rebuilt.includes(this.local)) this.pruneFogged();
    // …and every entry's own `hidden`, which the bars and the picker read — refreshed by the
    // entry sync, which a stopped world does not run (the held start's `settleHeld` does the same).
    this.syncEntries(0, 1);
  }

  /** Install the fog's line-of-sight height field + tree blockers, so vision is
   *  shadowed by high ground and treelines. Called once the map's trees are seeded.
   *  `cliffHeightAt` is the CLIFF-LEVEL sampler (makeCliffLevelSampler), not the full
   *  terrain height — only real cliff levels block WC3 sight, not rolling groundHeight
   *  (see hiveworkshop "About high ground advantage" #255594). */
  initVisionBlockers(cliffHeightAt: HeightSampler): void {
    this.viewpoints.initBlockers(cliffHeightAt);
    // …and the same levels decide whether a MELEE blow can reach (SimWorld.meleeApart).
    this.sim.setCliffLevelField(cliffHeightAt);
  }

  /** A tree was felled — it stops blocking sight (harvesting can open a sight line).
   *  `radius` must match the one it was stamped with, so it releases its own cells. */
  onTreeFelled(x: number, y: number, radius: number): void {
    this.viewpoints.onTreeFelled(x, y, radius);
  }
  /** …and a tree a script planted or regrew starts blocking it again. */
  onTreePlanted(x: number, y: number, radius: number): void {
    this.viewpoints.onTreePlanted(x, y, radius);
  }

  /** Is this unit off screen for `vp` — for ANY reason, not just fog?
   *
   *  Two kinds of reason, and keeping them apart is the point. A unit inside a gold mine, in
   *  a burrow, swallowed by a Kodo or removed outright is off screen for EVERYONE; fog and
   *  invisibility are answers that depend on who is looking. The minimap used to read
   *  `Entry.hidden` for this, which is the same sum computed once for the local viewpoint —
   *  fine for the one client rendering it, useless for asking about anybody else. */
  /** @see minimapView.hiddenFor — the viewpoint-independent reasons, then fog and invisibility. */
  private hiddenFor(vp: Viewpoint, u: SimUnit): boolean {
    return hiddenFor(vp, u);
  }

  /** May the local player CLICK this unit right now — select it, hover it, aim an order at
   *  it? A different question from whether its model is drawn (fogHides), and the difference
   *  is the whole of issue #62: a structure you have explored KEEPS its image in the fog,
   *  because WC3 leaves the last thing you saw standing there, but the image is a MEMORY, not
   *  eyes on the building. You can see the Goblin Merchant across the map; you cannot shop at
   *  it, select it, or send a unit to attack it, until something of yours is actually looking.
   *  So: your own units always; an EXPOSED player's units (the melee cripple penalty reveals
   *  them wherever they stand); and otherwise only what your team currently sees. */
  private fogBlocksClick(u: SimUnit): boolean {
    return this.local.fogBlocksClick(u);
  }

  /** Does the local player SEE `u` right now — eyes on it, and nothing hiding it? */
  inPlainSight(u: SimUnit): boolean {
    return !this.local.fogBlocksClick(u) && !this.local.invisHides(u);
  }

  /** The same test for a GOLD MINE, which is not a sim unit and so has its own pick path (it is
   *  found from the ground point, not from the unit entries — see mineAt). Only the BLACK keeps a
   *  mine from you as something to give an ORDER at: one standing in explored fog is rallied to and
   *  sent workers at like one in sight. Read off footage of the original, where five Peons are
   *  right-clicked onto a mine nobody is near. Pointing at one asks for more: see mineSeenAt. */
  private fogBlocksMine(m: { x: number; y: number }): boolean {
    return !this.local.hasExplored(m);
  }

  /** The gold mine at a ground point — the ONLY way a mine is picked, so that the gate above holds
   *  for every click that can land on one (right-click harvest, rally; mineSeenAt adds its own). */
  private mineAt(x: number, y: number, radius: number): SimMine | null {
    const m = this.sim.nearestMine(x, y, radius);
    return m && !this.fogBlocksMine(m) ? m : null;
  }

  /**
   * What a ground point over a gold mine PICKS — the mine itself, or the building standing on it.
   *
   * A Haunted or an Entangled Gold Mine is raised OVER the rock rather than in its place (the
   * SimMine goes on holding the gold — SimMine.entangledBy), so the mine's broad ground pick sat
   * underneath the building and took every click that missed the building's own flat base slab
   * (docs/selection.md): aiming at your Haunted Gold Mine selected the Gold Mine. In the original
   * the building IS the mine from then on — `BlightGoldMineForPlayerBJ` removes the mine unit
   * outright — so a covered mine is never a click target of its own. The point picks the
   * BUILDING (select, hover, right-click), or nothing while that building's model is still
   * loading (`entangledBy` -1) or is not one the cursor may take (hidden, fog memory).
   * Rally points and the Gather cursor still resolve to the mine, which is what they work.
   */
  private minePickAt(x: number, y: number, radius: number): { mine: SimMine | null; cover: number | null } {
    const m = this.mineAt(x, y, radius);
    if (!m || !m.entangledBy) return { mine: m, cover: null };
    const id = m.entangledBy;
    if (id < 0) return { mine: null, cover: null };
    const e = this.byId.get(id);
    const takes = !!e && !e.hidden && !this.drawnFromMemory(id) && this.frameUnit(id) !== undefined;
    return { mine: null, cover: takes ? id : null };
  }

  /** `minePickAt` for the POINTER: the hover (ring, hand, slab) and the left click that selects. A
   *  mine you have no eyes on is only ground to both, because either would read out the gold left in
   *  it, which is what scouting is for (the developer's rule). A right-click still reaches it. */
  private mineSeenAt(x: number, y: number): { mine: SimMine | null; cover: number | null } {
    const pick = this.minePickAt(x, y, 300);
    return pick.mine && this.local.fogBlocksAt(pick.mine) ? { mine: null, cover: null } : pick;
  }

  /** `pickAt`'s fallback for a click that missed a covered mine's building but landed on its
   *  rock (see minePickAt). A ground item at the same point wins, as it does over a bare mine. */
  private mineCoverAt(cssX: number, cssY: number): number | null {
    const g = this.groundPoint(cssX, cssY);
    if (!g || this.itemAt(g[0], g[1], ITEM_PICK_RADIUS)) return null;
    return this.minePickAt(g[0], g[1], 300).cover;
  }

  /** The gold left in the mine this building stands on — a Haunted or an Entangled Gold Mine,
   *  finished or rising — or null for any other unit, and for a mine this viewer has not seen
   *  (the snapshot's -1). */
  private coverGold(id: number): number | null {
    const mineId = this.sim.units.get(id)?.mineId ?? 0;
    const m = mineId > 0 ? this.sim.mines.get(mineId) : undefined;
    return m && m.entangledBy === id && m.gold >= 0 ? m.gold : null;
  }

  /** The ground item at a point — the ONLY way an item is picked, so the fog gate holds for
   *  hover, select and right-click-to-pick-up alike (the same deal mineAt gives a mine).
   *
   *  An item is NOT remembered under fog the way a building is: a building you have seen
   *  keeps standing on the terrain as an image, but an item is a live widget and vanishes
   *  with the eyes on it. Without this gate the cursor read straight through pitch-black
   *  unexplored ground and named every tome on the map. */
  private itemAt(x: number, y: number, radius: number): SimItem | null {
    const it = this.sim.itemAt(x, y, radius);
    return it && !this.fogBlocksItem(it) ? it : null;
  }

  /** Whether a ground item's model should be drawn — the renderer's half of the same fog
   *  rule the pick above enforces, so what you can name is exactly what you can see. */
  itemVisible(id: number): boolean {
    const it = this.sim.items.get(id);
    return !!it && !this.fogBlocksItem(it);
  }

  /** No eyes on this spot right now → the item under it is neither drawn nor pickable. */
  private fogBlocksItem(it: { x: number; y: number }): boolean {
    return this.local.fogBlocksAt(it);
  }

  /** Anything that has slipped into the fog leaves the selection and the hover (issue #62).
   *  WC3 never lets you keep watching through the fog: the moment your last eye on a unit
   *  closes it drops out of your selection — and a remembered building drops with it, even
   *  though its image stays standing on the terrain. Run off the vision rebuild, so it costs
   *  one pass over a ≤12-unit selection every 0.1s. */
  private pruneFogged(): void {
    for (const id of [...this.selected]) {
      const u = this.sim.units.get(id);
      // Not a unit of OURS, though: the only one the fog keeps a click off is a 0-sight unit on
      // unexplored ground (Viewpoint.fogBlocksClick), and a SCRIPT may still select it for us —
      // With Courage to Battle's "Alchemy Recipes" button selects the alchemy table, shut in
      // its dungeon, from anywhere on the map, and the book is read off that selection.
      if (u && u.owner !== this.localPlayer && this.fogBlocksClick(u)) this.deselect(id);
    }
    if (this.hovered !== null) {
      const u = this.sim.units.get(this.hovered);
      if (u && this.fogBlocksClick(u)) this.hovered = null;
    }
    // A gold mine drops out of the hand and the hover with the last eyes on it (mineSeenAt).
    const sm = this.selectedMine !== null ? this.sim.mines.get(this.selectedMine) : null;
    if (sm && this.local.fogBlocksAt(sm)) this.selectedMine = null;
    const hm = this.hoveredMine !== null ? this.sim.mines.get(this.hoveredMine) : null;
    if (hm && this.local.fogBlocksAt(hm)) this.hoveredMine = null;
  }

  /**
   * The record the FRAME is drawn from (docs/multiplayer.md item 10c-2c-2).
   *
   * On the host and in single-player this is the live sim unit. On a client that has been sent
   * a snapshot it is the payload's record — the authority's answer rather than the client's own
   * prediction of it. Every position-anchored draw goes through here and nothing else, which is
   * what makes the switch ATOMIC: the model, its health bar, its selection ring and its hover
   * slab cannot end up reading different worlds, because there is only one place to read from.
   *
   * `undefined` means "no record" and has two different causes that want the same handling: the
   * unit is gone from the sim (a race between a death and this frame), or the client was not
   * SENT it. Both mean "do not draw", and `modelHidden` already says so.
   *
   * Panel readouts (`infoFor`, the command card) deliberately do NOT come through here yet.
   * They are drawn at a fixed place in the HUD rather than over the terrain, so a frame's
   * disagreement there is invisible rather than a Frankenstein — see item 10c-2c-3.
   */
  private frameUnit(id: number): RenderUnit | undefined {
    // ONE source now, even on a client — the record store. Under option 2 the applier makes
    // the records ≡ the payload (create/update/REMOVE, so "absent → undefined → hide" is the
    // same maphack-safe answer the SnapshotIndex gave), and the records are what the pose
    // buffer (`poses`) draws between payloads. Drawing the raw payload here was the July playtest's
    // "incredibly choppy" client: the interpolation wrote smooth poses into records nobody's
    // frame ever read, while every model jumped at the wire's 10 Hz.
    return this.sim.units.get(id);
  }

  /** Should this unit's model be on screen at all?
   *
   *  Two answers to one question, and which one is asked is the whole of item 10c-2c. The host
   *  and single-player consult the LOCAL fog grid, because they hold the world. A client that
   *  has been sent a snapshot reads the answer OUT of the payload instead — it arrived
   *  AoI-filtered, so asking our own grid again would be re-deriving a decision the authority
   *  already made, and a client that re-derives it is a client that can decide differently
   *  (the maphack `dotsFromSnapshot` refuses to ship). Pinned equal to `hiddenFor` in
   *  `tools/tests/sim-minimap-test.cjs`, so the switch cannot change what is drawn. */
  private modelHidden(id: number): boolean {
    if (this.snapshot.active) return this.snapshot.hidden(id);
    const u = this.sim.units.get(id);
    return u === undefined || this.hiddenFor(this.local, u);
  }

  /** `modelHidden`, inverted, for the renderer's ubersplat pass: a building's ground splat is
   *  part of its IMAGE, so it shows exactly when the model does — live or remembered — and is
   *  withheld with it. Splats used to bypass this entirely and answer to nothing but the fog
   *  VEIL, which leaked a never-scouted building's foundation through explored fog (the host
   *  reading a client's base off the ground), and left orphaned foundations where a frozen
   *  client's applier had removed the building's record. */
  buildingImageShown(id: number): boolean {
    return !this.modelHidden(id);
  }

  /** Same answer for any unit, for the lightning pass (issue #97): a bolt is drawn while
   *  either of the units it links is on screen, and withheld when both are in the dark —
   *  otherwise a Chain Lightning cast out of sight lights up the fog it was cast into. */
  unitImageShown(id: number): boolean {
    return !this.modelHidden(id);
  }

  /**
   * Is this unit's live state something the viewer actually KNOWS right now — or is it an
   * image left standing in the fog?
   *
   * The health bar and the hover slab both hang on this: WC3 leaves a scouted building's model
   * on the terrain but takes its health bar away, because a bar is a live reading and a memory
   * is not (issue #62). On a client the payload has already answered — a `remembered` record
   * arrives with its hp, its queue and its construction timer redacted to zero, so reading the
   * bit is reading the authority's decision rather than re-deriving it from a grid the client
   * should not be consulting.
   */
  private drawnFromMemory(id: number): boolean {
    // `u` is the RECORD now (frameUnit), and a SimUnit must not grow a `remembered` field
    // (renderUnit.ts says why) — so the memory bit is read off the payload INDEX, which still
    // tracks the newest snapshot for exactly these per-recipient facts.
    const su = this.sim.units.get(id);
    // A DESTRUCTIBLE always crosses the wire as live (visibilityFor says why), so its fog is the
    // client's own to ask about, as `fogHides` already is.
    if (this.snapshot.active && !su?.targetKey) return this.snapshot.unit(id)?.remembered === true;
    return su !== undefined && this.fogBlocksClick(su);
  }

  /** Apply the combined visibility decision (gold-mine + fog) to one render entry,
   *  toggling the instance and firing the mine-entry deselect side-effect once.
   *
   *  `hide` is decided by the caller (`modelHidden`) rather than here: on a client it is the
   *  payload's answer, and this method has no business knowing which of the two it got. */
  private applyVisibility(e: Entry, u: RenderUnit, hide: boolean, dt: number): void {
    if (u.inMine !== e.inMine) {
      e.inMine = u.inMine;
      // A worker ducking into a gold mine KEEPS the selection, as it does in the original
      // game: the second it spends in the shaft is part of its round trip, not a hand-over,
      // and a Peasant you are watching comes back out still selected. Only the hover goes —
      // there is no body to hover. Its ring goes with its position (selectionRings skips
      // anything off the field), so for that second all that stays on screen is the panel.
      if (u.inMine && this.hovered === e.simId) this.hovered = null;
    }
    if (u.insideBuild !== e.insideBuild) {
      e.insideBuild = u.insideBuild;
      // An Orc peon vanishing into its build KEEPS the selection too (unlike a burrow, which
      // takes the worker out of your hands): the peon is still yours to order, and the
      // orders you queue on it while it works are what it does the moment it steps back out.
      // Its ring goes with its position (selectionRings skips anything off the field), so all
      // that stays on screen is the panel.
      if (u.insideBuild && this.hovered === e.simId) this.hovered = null;
    }
    if (u.inBurrow !== e.inBurrow) {
      e.inBurrow = u.inBurrow;
      if (u.inBurrow) {
        this.deselect(e.simId); // a peon climbing into a burrow drops out of the selection
        if (this.hovered === e.simId) this.hovered = null;
      }
    }
    const devoured = u.devouredBy > 0;
    if (devoured !== e.devoured) {
      e.devoured = devoured;
      if (devoured) {
        this.deselect(e.simId); // a unit swallowed by a Kodo drops out of the selection
        if (this.hovered === e.simId) this.hovered = null;
      }
    }
    if (u.hidden !== e.scriptHidden) {
      e.scriptHidden = u.hidden;
      if (u.hidden) {
        // `ShowUnit(u, false)`: "unselectable and untargetable" (hiveworkshop 325292) — out of the
        // selection it was in, like a peon into a burrow. Shown again, it is not re-selected.
        this.deselect(e.simId);
        if (this.hovered === e.simId) this.hovered = null;
      }
    }
    if (hide !== e.hidden) {
      // The flag is tracked for EVERY entry — the health bar, the hover slab and the
      // selection all read it — but a borrowed body's instance is not ours to toggle, and
      // this is the edge that used to put a destroyed gate's door back: mapViewer had hidden
      // the static doodad in favour of the stand-in, and the first re-reveal showed it again.
      e.hidden = hide;
      if (hide) {
        if (!e.borrowedBody) e.unit.instance.hide();
        if (this.hovered === e.simId) this.hovered = null;
      } else if (!e.borrowedBody) {
        e.unit.instance.show();
      }
    }
    if (!hide && !e.borrowedBody) this.applyFogTint(e, u, dt); // borrowed: mapViewer's doodad pass tints it
  }

  /**
   * A REINCARNATING unit — an Ankh of Reincarnation, the Tauren Chieftain's ultimate, the creep
   * copy — LIES WHERE IT FELL (issue #179): the sim keeps
   * it `vanished` for the delay — off the field, so no bar, no ring, no hover, no click — but
   * marks the body with REINCARNATION_BODY, and this draws it. It dies the way any hero dies on
   * screen (its own Death clip, its death cry) and then simply stays down in the last frame of
   * that clip: none of the corpse run a real death hands it to, so no Dissipate — the hero is
   * not dead and does not leave. The grave over it is the reincarnation's own hold effect
   * (ReincarnationTarget.mdl, SimWorld.goDown), and getting up is the ordinary stand the picker
   * takes back to as that effect plays its Death.
   *
   * Fogged like any other image: the body is drawn only where the local player has eyes, and
   * the cry is heard only there, as `onDeath`'s is. True while the body is lying, which keeps
   * the animation picker off it.
   */
  private lieDown(e: Entry, u: RenderUnit, dt: number): boolean {
    const lying = u.vanished && u.buffs.some((b) => b.group === REINCARNATION_BODY);
    if (!lying) {
      if (e.lying) {
        e.lying = false;
        e.curSeq = -1; // the picker sets the stand afresh (and applyVisibility's edge shows it)
      }
      return false;
    }
    this.applyVisibility(e, u, true, dt); // off the field, as far as everything else is concerned
    const seen = !this.local.fogBlocksAt(u);
    if (!e.lying) {
      e.lying = true;
      const def = this.registry.get(e.typeId);
      const loc = e.unit.instance.localLocation;
      if (seen && def?.soundSet) this.sounds?.play(def.soundSet, "Death", { x: loc[0], y: loc[1], z: loc[2] });
      e.unit.state = WidgetState.WALK; // keep mdx-m3-viewer from overriding the death sequence
      e.unit.instance.timeScale = 1;
      if (e.anims.death >= 0) {
        e.curSeq = e.anims.death;
        e.unit.instance.setSequence(e.anims.death);
        e.unit.instance.setSequenceLoopMode(SequenceLoopMode.PlayOnce); // once, holding its last frame: it stays down
      }
    }
    if (seen && e.anims.death >= 0) e.unit.instance.show();
    else e.unit.instance.hide();
    return true;
  }

  /** Re-skin a unit that has changed FORM: rebuild its animation set for the new state and
   *  play the transition clip on the way.
   *
   *  The model never changes — one MDX carries both forms — so this is not a remodel, just a
   *  different reading of the same sequence list (see animPropsFor). The set is built for the
   *  state being moved TO, because that is the state the unit will be standing/working in
   *  when the transition ends.
   *
   *  The TRANSITION clip is the other way round: it comes from the state being moved FROM.
   *  A form's Morph clip is the one it plays to LEAVE that form, which is what its name says
   *  — "Morph Alternate" belongs to the alternate half, so it is the ROOTED Ancient pulling
   *  its roots up, and the plain "Morph" is the walking one settling back down. Read off the
   *  destination instead (which is what this did), each direction plays the other's clip and
   *  an Ancient visibly uproots itself while it plants.
   *
   *  Two abilities arrive here and neither is named: an Ancient rooting (`Aroo`, where the
   *  planted pose is the alternate one) and a Crypt Fiend burrowing (`Abur`, where the
   *  underground pose is). CryptFiend.mdx and AncientOfWar.mdx are built the same way —
   *  "Stand"/"Stand Alternate" with a Morph pair between — so both need exactly this and the
   *  sim tells them apart, not the renderer.
   *
   *  The first call for a unit sets the baseline without playing anything: a freshly built
   *  Ancient is already rooted and should simply BE planted, not animate itself into it. */
  private applyFormAnims(e: Entry, u: RenderUnit, def: UnitDef | undefined): void {
    const alt = u.altModel;
    if (e.altModel === alt) return;
    const first = e.altModel === undefined;
    e.altModel = alt;
    // AVATAR is the one form whose transition belongs to the form being ENTERED. The Mountain
    // King's model authors a single "Morph Alternate" and no plain "Morph" — it is the hero
    // swelling into the stone giant, played as the spell lands (the developer's reading of the
    // real client), and he shrinks back with no clip at all. Read by the Ancient rule it would
    // play on the way OUT, backwards in meaning. Carried on the entry across the change, since
    // by the time the giant shrinks the buff that says why is already gone.
    const avatar = alt ? u.buffs.some((b) => b.group === "avatar") : !!e.avatarForm;
    e.avatarForm = alt && avatar;
    if (!alt) e.avatarMorphed = false; // a stale cast gesture (one interrupted before it landed)
    const seqs = e.unit.instance.model?.sequences;
    if (!seqs) return;
    e.anims = this.animSetFor(e.simId, seqs, animPropsFor(def, alt));
    if (first) return; // baseline only — no transition to play
    if (avatar && alt && e.avatarMorphed) {
      e.avatarMorphed = false;
      return; // the cast already swelled him into it (playCastAnim)
    }
    // The clip belongs to the form being LEFT, so it is read out of that form's set (Avatar's
    // out of the form ENTERED — above). One extra buildAnimSet, only on a form change.
    const morph = avatar ? e.anims.morph : this.animSetFor(e.simId, seqs, animPropsFor(def, !alt)).morph;
    // Hold the morph clip for its own length: castAnimT keeps the ordinary stand/walk picker
    // off this unit until the Ancient has finished hauling itself up or settling down.
    //
    // STICKY, unlike a cast gesture. The ordinary hold is released the moment the unit stops
    // casting, which is right for a throw or a slam — WC3 animation-cancelling is instant —
    // but a shape change is not a gesture in front of an ability, it is the unit becoming the
    // other thing, and nothing cancels it. Chemical Rage only looked right without this by
    // accident: the Alchemist is still in his cast backswing on the way IN, so `order` was
    // "cast" and the hold survived, while the way OUT is a timer expiring with no order at
    // all — the picker took the ogre straight to an idle stand and the return morph never
    // played a frame.
    if (morph < 0) return; // model authors no transition — snap to the new set
    const inst = e.unit.instance;
    inst.setSequence(morph);
    inst.setSequenceLoopMode(SequenceLoopMode.ModelDefined);
    e.curSeq = morph;
    e.unit.state = WidgetState.WALK; // hold it against the idle picker, as a cast clip does
    e.castAnimT = seqDuration(inst, morph, CAST_ANIM_HOLD);
    e.castAnimSticky = true;
  }

  /**
   * Defend is a POSE as well as a stance. Footman.mdx authors "Stand Defend", "Walk Defend" and
   * "Attack Defend" beside its plain "Stand - 1/2/4", "Walk" and "Attack - 1/2", and while the
   * shield is up those three ARE the unit's stand, walk and swing — the engine's own "defend"
   * animation tag, the same word a script may hand AddUnitAnimationProperties. So it rides the
   * tag path (unitAnims.scriptAnimTags): a tagged clip replaces every variant of the same action,
   * which is what keeps the idle fidget and the swing roll from drawing a plain clip while braced
   * (both pools shrink to the one defend clip; "Stand Victory" is a different action and stays).
   *
   * No re-seat is needed: the picker compares the playing clip against the new set on the very
   * next line and moves the unit onto it — stand, walk or the next swing. */
  private applyStanceAnims(e: Entry, u: RenderUnit): void {
    const on = u.abilities.some((a) => a.code === "Adef" && a.autocastOn);
    const club = u.buffs.some((b) => b.group === "warclub");
    const swim = !!e.swims;
    if (on === this.stancePoses.has(e.simId) && club === this.clubPoses.has(e.simId) && swim === this.swimPoses.has(e.simId)) return;
    if (on) this.stancePoses.add(e.simId);
    else this.stancePoses.delete(e.simId);
    if (club) this.clubPoses.add(e.simId);
    else this.clubPoses.delete(e.simId);
    if (swim) this.swimPoses.add(e.simId);
    else this.swimPoses.delete(e.simId);
    const seqs = e.unit.instance.model?.sequences;
    if (!seqs) return; // no body yet — attachInstance builds the set through animSetFor
    e.anims = this.animSetFor(e.simId, seqs, animPropsFor(this.registry.get(e.typeId), u.altModel));
  }

  /**
   * Stop a building's model while it is drawn from MEMORY, and start it again when eyes
   * return. Returns whether it is stopped this frame, so the caller skips everything that
   * would otherwise animate it.
   *
   * What the fog leaves standing is the last thing you SAW — a picture, not a feed — and a
   * picture does not move. Without this, a scouted enemy Barracks kept assembling itself in
   * the fog: the entry sync went on scrubbing its Birth clip to the LIVE construction timer,
   * and a finished one went on looping its Stand, so the state of a base you had no eyes on
   * could be read off its model. The same goes for the map's furniture — a Fountain of Life
   * in explored fog went on pouring — and for a tier upgrade rising out of sight.
   *
   * It is the instance's own clock that is stopped (`timeScale` 0 — the loading screen's
   * "seek, never play", and mdx-m3-viewer scales the whole update by it, so the clip, its
   * particles and its cross-fade all stand still together) rather than a frame the entry
   * re-pins, which costs nothing per frame and leaves whatever the model was showing exactly
   * where it was. The thaw hands the rate back through `setAnimRate`, whose memo is reset
   * first: it remembers the rate it last WROTE, and that rate is the one to write again. On
   * a client the payload has already said `remembered` and redacted the construction timer
   * to zero — which, unfrozen, read as a FINISHED building; frozen, the last-seen frame stays.
   *
   * A building that DIES out of sight is not this method's: its image is the ghost record's
   * (`GhostMemory`), and a ghosted entry never reaches the picker at all.
   */
  private applyFogFreeze(e: Entry): boolean {
    const frozen = !e.hidden && this.drawnFromMemory(e.simId);
    if (frozen !== e.frozen) {
      e.frozen = frozen;
      if (frozen) {
        e.unit.instance.timeScale = 0;
      } else {
        e.curRate = NaN; // force the re-write: setAnimRate skips a rate equal to its memo
        setAnimRate(e, 1); // the picker re-rates a walk or a swing itself; a building has neither
      }
    }
    return frozen;
  }

  /** Dim an enemy/neutral BUILDING that's shown from fog memory (last-seen, out of
   *  current sight) to the same grey as the ground veil — WC3 greys remembered
   *  structures. Own units and anything currently in sight stay full colour; mobile
   *  enemy units never reach here (fogHides already hides them out of sight). Tint
   *  multiplies the model's own base colour so a unit's team/UnitData tint survives. */
  private applyFogTint(e: Entry, u: RenderUnit, dt: number): void {
    const inst = e.unit.instance;
    if (!inst.setVertexColor) return;
    let b = 1;
    // On a client this is `u.remembered` — the SAME fact, decided by the authority and carried
    // in the payload, rather than the client re-running a fog rule of its own (item 10c-2c-2).
    if (this.drawnFromMemory(e.simId)) {
      b = FOG_EXPLORED_BRIGHT; // remembered-but-not-seen → half-bright grey
    }
    // Green whole-mesh tint while this unit is a valid target of an armed AoE spell.
    const hi = this.aoeHighlight.has(e.simId);
    // A Mirror Image illusion wears a blue wash — and ONLY its owner, their allies and a
    // WATCHER see it. That asymmetry is the ability: you must be able to pick your images
    // apart from your hero, while the enemy sees N identical Blademasters and has to guess.
    // So it keys off the LOCAL viewpoint (readsSideOf), not off the unit itself — and an
    // observer is an ally of everybody, which is why it reads BOTH sides' copies. There is
    // no guess for it to be spoiled: it is playing against nobody.
    // On the wire the bit is ALREADY viewpoint-resolved: item 5 masks it at the source, so an
    // enemy's snapshot simply says `false` and no viewpoint test is needed (nor available — a
    // client rendering someone else's answer has no business re-deciding it). On the sim path
    // the local viewpoint is still what knows, and a watcher's seat is a LOCAL one (observer
    // mode is skirmish-only: `snapshotFor` is built per seated recipient, and a watcher holds
    // no seat), so the rule below is the whole of it.
    const illus = u.isIllusion && (this.snapshot.active || this.readsSideOf(u.owner));
    // Half-fade the ghosted states (issue #66). This has to compose with the tint here
    // rather than be written straight to the instance: baseColor caches the model's own
    // colour and this method re-emits from it every time the fog brightness changes, so
    // an alpha written anywhere else would be clobbered on the next re-emit.
    const fade = this.ghostAlpha(e, u, dt);
    const raised = u.raisedBy !== "";
    // …and a unit under a frost slow — Slowed or Cold / Frost Arrows' — wears the cold
    // (FROST_TINT). Read off the buff ROW, which crosses the wire with every buff, so a client
    // needs nothing new to draw it.
    const frost = u.buffs.some((x) => CHILL_BUFFS.has(x.buffId));
    if (e.fogTintB === b && e.aoeHi === hi && e.fade === fade && e.illus === illus && e.raised === raised && e.frost === frost) return; // unchanged since last tick
    e.raised = raised;
    e.frost = frost;
    e.fogTintB = b;
    e.aoeHi = hi;
    e.illus = illus;
    e.fade = fade;
    this.writeTint(e);
  }

  /** Compose and write the tint applyFogTint last decided (the states it memoised on the
   *  entry) over the model's own colour. Split out so a death can drop one wash — the frost —
   *  without re-deciding the others off a unit that no longer exists. */
  private writeTint(e: Entry): void {
    const inst = e.unit.instance;
    if (!inst.setVertexColor) return;
    if (!e.baseColor) {
      const c = inst.vertexColor;
      e.baseColor = c ? new Float32Array([c[0], c[1], c[2], c[3]]) : new Float32Array([1, 1, 1, 1]);
    }
    const base = e.baseColor;
    const b = e.fogTintB === undefined || Number.isNaN(e.fogTintB) ? 1 : e.fogTintB; // NaN: "re-emit me" (remodel)
    const g = e.aoeHi ? AOE_TARGET_TINT : ([1, 1, 1] as const);
    const m = e.illus ? ILLUSION_TINT : ([1, 1, 1] as const);
    const r = e.raised ? RAISED_TINT : ([1, 1, 1] as const);
    const f = e.frost ? FROST_TINT : ([1, 1, 1] as const);
    inst.setVertexColor([base[0] * b * g[0] * m[0] * r[0] * f[0], base[1] * b * g[1] * m[1] * r[1] * f[1], base[2] * b * g[2] * m[2] * r[2] * f[2], base[3] * (e.fade ?? 1)]);
  }

  /**
   * How faded this unit's model is drawn THIS step: 1 solid, `INVIS_ALPHA` ghosted.
   *
   * Two things decide it. `ghostTarget` says where the fade is up to according to the sim,
   * and this walks the drawn value DOWN toward that at no more than the whole swing per
   * `GHOST_FADE_TIME`. The limit is what makes a quarter-second transition look like a
   * dissolve rather than a switch; everything longer than it (a Shadow Meld's 1.5s "Fade
   * Duration") is already slower and is simply followed.
   *
   * Coming OUT is not a fade at all: a unit leaving Shadow Meld, Wind Walk, Invisibility or
   * any other hiding is back to its full opacity the instant it is revealed — there is no
   * "Fade Duration" on the way back in any of their rows, and the game draws none.
   *
   * Seeded AT the target the first time an entry is drawn, not at 1: a unit that walks into
   * view already invisible is already invisible, and easing it in from solid would announce
   * to its owner's allies a hero that has been hidden for half a minute.
   */
  private ghostAlpha(e: Entry, u: RenderUnit, dt: number): number {
    const target = this.ghostTarget(e, u);
    const prev = e.fade ?? target;
    const step = ((1 - INVIS_ALPHA) / GHOST_FADE_TIME) * Math.max(0, dt);
    if (target === 0) return 0; // out of existence, at once (ghostTarget)
    return target >= prev ? target : Math.max(target, prev - step);
  }

  /**
   * Where the fade is up to according to the SIM: 1 before it starts, `INVIS_ALPHA` once it is
   * in force, and a straight ramp between the two across the transition.
   *
   * While its Transition Time runs a unit is not invisible at all — it can be seen, shot at,
   * and hit by anything already in the air — so the picture leaves solid the moment the button
   * is pressed and is on its way down for the whole window. Even the abilities that state no
   * transition have one (spells.ts `invisTransition`), so nothing here starts at the target.
   *
   * The buff's own `delay` is what is left of the wait, and it crosses the wire, so a client
   * draws the same blend off the same number rather than re-deriving one of its own. What it
   * does NOT carry is the wait's LENGTH — hence `Entry.fadeSpan`.
   */
  private ghostTarget(e: Entry, u: RenderUnit): number {
    // PHASE SHIFTED: not faded but gone. The bar stays up over the sparkle, as in the original.
    if (u.buffs.some((b) => b.group === PHASE_SHIFT_GROUP)) {
      e.fadeSpan = 0;
      return 0;
    }
    if (u.ethereal || u.invisible) {
      e.fadeSpan = 0;
      return INVIS_ALPHA;
    }
    let left = Infinity;
    for (const b of u.buffs) if (b.kind === "invisible" && b.delay > 0) left = Math.min(left, b.delay);
    if (!Number.isFinite(left)) {
      e.fadeSpan = 0;
      return 1; // no invisibility coming on — solid
    }
    // The longest `delay` this entry has seen on this transition IS its length: the first
    // frame of a Wind Walk reports ~0.6 and a Shadow Meld ~1.5, and it only counts down from
    // there. Re-seeded rather than assumed, so a unit that walks into view halfway through
    // somebody's fade still blends the rest of the way instead of jumping.
    if (!e.fadeSpan || left > e.fadeSpan) e.fadeSpan = left;
    const t = Math.max(0, Math.min(1, 1 - left / e.fadeSpan));
    return 1 - (1 - INVIS_ALPHA) * t;
  }

  /** Wire the voice/sound board (owned by the host, which has the VFS). */
  setSoundBoard(sounds: SoundBoard | null): void {
    this.sounds = sounds;
  }

  /** Play the focused unit's selection voice — "What", escalating to "Pissed"
   *  after PISSED_AFTER consecutive re-clicks of the SAME single unit. Only your
   *  own units talk back (enemy/neutral clicks are silent, like WC3). */
  private announceSelection(): void {
    const e = this.primary !== null ? this.byId.get(this.primary) : undefined;
    const u = this.primary !== null ? this.sim.units.get(this.primary) : undefined;
    // A unit we command through shared control talks back as our own does (issue #397).
    const own = !!e && !!u && (u.owner === this.localPlayer || this.controls(this.primary!));
    const single = own && this.selected.size === 1;
    // Escalation counter is per single own unit. Selecting anything else — a different
    // unit, an enemy/neutral, a group, or nothing selectable — resets it, so the next
    // re-click restarts at "What" (matches WC3's annoyed easter-egg). Staying on the
    // SAME single unit preserves the streak (advanced below, per line actually played).
    if (!single || this.primary !== this.lastVoiceId) {
      this.voiceStreak = 0;
      this.lastVoiceId = single ? this.primary : null;
    }
    if (!this.sounds || !own || !e) return; // enemy/neutral/empty: state reset above, no voice
    const def = this.registry.get(e.typeId);
    if (!def?.soundSet) return;
    const cat: SoundCategory = single && this.voiceStreak >= PISSED_AFTER ? "Pissed" : "What";
    // Count the streak by voice lines actually HEARD, not clicks: re-clicking while the
    // unit is still talking drops the line (play returns false), so it must not advance
    // the counter — otherwise click-spam races to "Pissed" without the intervening
    // "What"s ever playing. source = this unit → overlaps other units' lines.
    // A building's selection line runs on its own "Less frequent" timer (audio/responsePacing.ts).
    if (this.sounds.play(def.soundSet, cat, undefined, this.primary!, u!.building ? "building" : "unit") && single) this.voiceStreak++;
  }

  /** A left-click that selects something that is NOT yours answers with the interface click —
   *  UISounds.slk `InterfaceClick` = Sound\Interface\MouseClick1.wav, a UI sound on this client
   *  alone (no position), the row the command card's press plays. Your own units answer with
   *  their "What" voice instead (announceSelection), which nobody else's ever does. It sounds
   *  for: any unit or building of another PLAYER, ally or enemy; and a NEUTRAL building (a
   *  Tavern, a Goblin Laboratory, a Goblin Merchant, a Marketplace…) — but never a neutral unit
   *  (a Sheep, a creep), a gold mine, a fountain or a Way Gate (the developer's rule). A gold
   *  mine is the row carrying `Agld`; the fountains share no ability (nbfl/ndfl carry Avul
   *  alone), but every one of the five stock rows — nfoh, nmoo, nbfl, nfnp, ndfl — has a UnitUI
   *  `unitSound` of `FountainOfLife*`, and the Way Gate (nwgt) one of its own, `Waygate`, which
   *  a map's copy of either keeps (NEUTRAL_SILENT_SOUNDSET). Only the plain click: a selection a
   *  shift-click refused made no selection and so no sound. */
  private foreignSelectClick(id: number): void {
    const u = this.sim.units.get(id);
    const def = this.registry.get(this.byId.get(id)?.typeId ?? ""); // a destructible has no row: silent
    if (!this.sounds || !u || !def || u.owner === this.localPlayer || this.controls(id)) return;
    if (u.owner < 0) {
      // NEUTRAL_PASSIVE_OWNER / NEUTRAL_HOSTILE_OWNER: buildings only, mines, fountains and
      // Way Gates aside.
      if (!u.building || def.abilities.includes("Agld") || NEUTRAL_SILENT_SOUNDSET.test(def.soundSet)) return;
    }
    this.sounds.playUi("InterfaceClick");
  }

  /** The def behind a sim unit: the registry's, or — for the map's destructibles, which have
   *  no registry row — the one they were seeded with (see destructibleDefs). */
  private defOf(simId: number): UnitDef | undefined {
    return this.registry.get(this.byId.get(simId)?.typeId ?? "") ?? this.destructibleDefs.get(simId);
  }

  /**
   * What the step's fighting and felling SOUNDS like: weapon on armour (the attacker's weapon
   * material against the target's), a missile landing, a gun going off, an axe on wood — all
   * sourced from the game's combat sounds. Taken off the sim whoever is listening: this machine
   * (`playNoises`), and every player whose world is written from our payloads (`FxSnapshot.noises`).
   */
  private takeNoises(): Noise[] {
    const out: Noise[] = [];
    for (const id of this.sim.drainAttackSwings()) {
      const au = this.sim.units.get(id);
      if (au) out.push({ k: "swing", id, x: au.x, y: au.y });
    }
    for (const h of this.sim.drainHits()) {
      const tgt = this.defOf(h.targetId);
      // The clang is the WEAPON THAT LANDED THE BLOW against the target's MATERIAL — taken
      // from the hit, not from the attacker's def, so nothing here has to know which of a
      // unit's two slots was swinging (an orb-woken air attack, a Flying Machine's bombs).
      // Nor is the attacker consulted at all when the blow names a weapon: it may have died
      // while its arrow was still in the air, and a dead shooter has no def to ask. Both
      // halves are normalised to "" when the row names none (units.ts soundBase), so absence
      // is falsy rather than the SLK's literal "_".
      // …the struck UNIT's own material where a script set one (UNIT_IF_ARMOR_TYPE), else its type's.
      const armorCode = this.sim.units.get(h.targetId)?.fieldOverrides?.armorSound;
      const armor = armorCode !== undefined ? armorSoundFrom(armorCode) : tgt?.armorSound;
      if (h.weaponSound && armor) {
        out.push({ k: "hit", weapon: h.weaponSound, armor, x: h.x, y: h.y }); // melee: material clang
        continue;
      }
      // No weapon sound: a missile's own impact noise instead — the missile that LANDED it,
      // which the hit carries (SimWorld.hits), and only failing that the def's one art: a
      // two-slot unit throws two different missiles (the Chimaera's acid and lightning).
      const art = h.missileArt || this.defOf(h.attackerId)?.missileArt;
      if (art) out.push({ k: "missile", art, x: h.x, y: h.y }); // ranged
    }
    for (const workerId of this.sim.drainChops()) {
      const w = this.sim.units.get(workerId);
      const weapon = this.defOf(workerId)?.lumberSound;
      if (w && weapon) out.push({ k: "hit", weapon, armor: "Wood", x: w.x, y: w.y }); // trees are "Wood" armour
    }
    return out;
  }

  /** Sound them here. */
  private playNoises(noises: readonly Noise[]): void {
    if (!this.sounds) return;
    for (const n of noises) {
      // YOU DO NOT HEAR AN AXE, A RIFLE OR A BLOW YOU CANNOT SEE. Live sight of the place it
      // happened, not a memory of the ground: without this the whole map's lumber was audible
      // from the first minute — an opponent's Peons hacking away in unscouted fog, one clang per
      // chop, which is both a count of his lumber workers and a bearing on his base — and a
      // gunshot out of the fog is a bearing on his army for anyone wearing headphones. A hit
      // carries where the blow LANDED (SimWorld.hits), since the struck unit may already have
      // been reaped. The renderer's half of the same rule is the wobble a tree gives
      // (mapViewer.updateTreeActors); a client's payload has been through it once already.
      if (this.local.fogBlocksAt(n)) continue;
      const at = { x: n.x, y: n.y, z: this.heightAt(n.x, n.y) };
      if (n.k === "hit") this.sounds.playImpact(n.weapon, n.armor, at);
      else if (n.k === "missile") {
        if (this.swarmSoundDue(n.art, "impact")) this.sounds.playMissile(n.art, "impact", at);
      } else {
        // A unit's own attack/fire sound (rifleman gunshot, mortar boom, dragon breath,
        // tower fire) lives on its MODEL as an SND "K" event — play it when the swing
        // fires. Melee units without such an event are silent here; their audible attack
        // is the weapon-impact clang. Resolved authentically (AnimLookups→AnimSounds).
        //
        // The gunshot is an event of the SWING's clip, and a body in a Bladestorm is not playing
        // it: the spin holds through every blow, and is what is heard (tickSpinSound).
        const model = this.byId.get(n.id)?.spin ? undefined : this.defOf(n.id)?.model;
        if (model) this.sounds.playModelAttack(model, at);
      }
    }
  }

  /** Play the focused unit's order acknowledgement ("Yes" or "YesAttack"). */
  private ack(attack: boolean): void {
    if (!this.sounds || this.primary === null) return;
    const e = this.byId.get(this.primary);
    const u = this.sim.units.get(this.primary);
    // A unit we command through shared control answers us as our own does (issue #397).
    if (!e || !u || !this.controls(this.primary) || u.building) return; // buildings don't voice orders
    const def = this.registry.get(e.typeId);
    if (!def?.soundSet) return;
    // source = focused unit
    if (this.sounds.play(def.soundSet, attack ? "YesAttack" : "Yes", undefined, this.primary)) {
      // Being sent somewhere is the unit TALKING, and the annoyed escalation only builds on
      // uninterrupted re-clicking: a "Yes"/"YesAttack" in the middle of it restarts the count,
      // so the next click is a plain "What" again rather than resuming at "Pissed". Counted by
      // the line actually HEARD, exactly as announceSelection advances the streak.
      this.voiceStreak = 0;
    }
  }

  /** What war3mapUnits.doo declares about every placed entity, and the id it reserved
   *  for each. See game/placement.ts — the renderer still hands this data in through the
   *  setters below, which are the same public surface it always called. */
  private placed = new PlacedIndex();

  setNeutralPassive(positions: Array<{ x: number; y: number }>): void {
    this.placed.setNeutralPassive(positions);
  }

  setPlacedOrder(order: PlacedRef[]): void {
    this.placed.setPlacedOrder(order);
  }

  setCreepData(data: Array<{ x: number; y: number; aggro: number; hostile?: boolean; drops?: Array<{ items: Array<{ id: string; chance: number }> }> }>): void {
    this.placed.setCreepData(data);
  }

  setPlayerUnitSeeds(seeds: Array<{ x: number; y: number; owner: number; team: number }>): void {
    this.placed.setPlayerUnitSeeds(seeds);
  }

  setPlacedFootprints(stamps: PlacedFootprint[]): void {
    this.placed.setPlacedFootprints(stamps);
  }

  /**
   * How to read a building's pathing footprint out of its `pathTex`. Injected because decoding
   * one is a VFS read and this half must not import an archive — the renderer already caches
   * them, a headless host would read its own install.
   */
  /**
   * How to turn a BLP path into something an `<img>`/`background-image` can draw. Injected for
   * the same reason the footprint reader is: decoding one is a VFS read, and this half must not
   * import an archive. The renderer already caches every decode (and pre-warms every ability
   * icon AND its DIS* twin), so this is a map lookup by the time the world layer asks.
   *
   * Only the world layer asks. Everywhere else this object hands out icon PATHS and lets the
   * HUD resolve them through its own `blpUrl` — but a floating bar has no HUD behind it, so
   * the row over an ally's head is the one place that needs the URL itself.
   */
  setIconResolver(resolve: (path: string) => string | null): void {
    this.iconUrl = resolve;
  }

  /** Whether a NEW building of a type can not be founded at a point — the scene's own test, the
   *  one the placement ghost draws (MapViewerScene.siteBlocked). Asked of a SCRIPT's build order
   *  (`IssueBuildOrder`), which has no ghost in front of it. */
  private siteBlocked: ((defId: string, x: number, y: number) => boolean) | null = null;
  setSiteCheck(blocked: ((defId: string, x: number, y: number) => boolean) | null): void {
    this.siteBlocked = blocked;
  }

  setFootprintReader(read: (texPath: string) => Footprint | null): void {
    this.footprintOf = read;
    // …and the same reader, in the shape the SIM asks its one question in: how far from a
    // site's centre its edge is, so a builder can be walked up to the EDGE rather than into
    // the middle of what it is about to raise (SimWorld.buildApproach). The wider axis, so
    // the stand-off clears an oblong footprint whichever way the worker comes at it.
    this.sim.buildHalfExtent = (defId) => {
      const tex = this.registry.get(defId)?.pathTex;
      const fp = tex ? read(tex) : null;
      return fp ? (Math.max(fp.w, fp.h) * PATHING_CELL) / 2 : 0;
    };
    this.sim.buildSnap = (defId, x, y) => {
      const tex = this.registry.get(defId)?.pathTex;
      const fp = tex ? read(tex) : null;
      const grid = this.sim.grid;
      return fp && grid ? grid.snapForBuildingRect(x, y, fp.w, fp.h) : [x, y];
    };
  }
  private footprintOf: (texPath: string) => Footprint | null = () => null;

  /**
   * JASS `CreateUnit` — the AUTHORITY half (docs/multiplayer.md Phase E item 1h).
   *
   * `CreateUnit` is SYNCHRONOUS: the very next statement may add an ability, set the hero's
   * level, or order the unit somewhere. So the sim unit is created right here and its id returned
   * at once; the BODY is queued and attached a few frames later, when its model has loaded.
   *
   * This is why the dual-writer trick from item 1c does not fit `createUnit` and the list was
   * wrong to predict it: the placement is RESOLVED here — a building snaps to the build grid, a
   * ground unit created on a blocked cell is displaced to the nearest fit — and
   * `createUnit(): number` can only carry an id back, not the resolved position the renderer needs
   * to put a model at. A queue carries both.
   */
  /**
   * `ReviveHero(h, x, y, doEyecandy)` / `ReviveHeroLoc` — a trigger brings a fallen hero back,
   * instantly, where it says (docs/map-compatibility.md pass 7). 72 call sites across the
   * corpus, in eight of its eleven maps: every arena and hero-survival map revives this way.
   *
   * It is the ALTAR's revival with the altar taken out, not a new one: the hero comes back under
   * the id it died with, so the handle a script kept is the living hero again (see the altar path
   * in mapViewer's train drain), with its level, ranks, items and name, and the ALTAR's vitals —
   * MiscGame's `HeroRevive*` set, full life and starting mana. The game has exactly two sets,
   * Revive and Awaken, and a trigger's is the former: the standard advice for a full-mana revive
   * is "instantly revive… followed by Set mana to max" (hiveworkshop 115134).
   *
   * Three things it has to get right that the altar never faces:
   *
   *   * FOOD gates it. "It doesn't work if the food cost of the hero is higher than how much food
   *     you have" (hiveworkshop 263960; 241073 — "another reason why the campaign heroes cost 0
   *     food"). A dead hero no longer counts toward food used, so it needs room again — asked of
   *     the same `foodRefusal` training asks.
   *   * A hero QUEUED at an altar is revived by the trigger, not twice: its altar job is cancelled
   *     through the player's own `canceltrain` command, refund and all, before the hero stands
   *     up — or the altar would later spawn it again under the id it now lives under.
   *   * The altar waits for the body to finish (`FallenHero.bodyLeft`); a trigger does not, and
   *     "revive on death" maps depend on that. So a body still dissipating is taken off the field.
   *
   * False when there is no fallen hero behind the handle (it is alive, or was never a hero), or
   * when food refuses — which is the native's own boolean.
   */
  reviveHeroByScript(heroId: number, x: number, y: number, eyeCandy: boolean): boolean {
    const f = this.sim.fallen.get(heroId);
    if (!f) return false;
    const def = this.registry.get(f.typeId);
    if (!def) return false;
    // (A hero the script took off the food count — SetUnitUseFood — needs no room to come back.)
    if (!f.keep?.own.foodFree && this.foodRefusal(f.owner, def.foodUsed) !== "") return false;
    if (f.revivingAt) {
      const b = this.sim.units.get(f.revivingAt);
      const queue = b?.building?.queue ?? [];
      const index = queue.findIndex((j) => j.kind === "revive" && j.heroId === heroId);
      const slot = queue[index];
      if (b && slot) this.execute(slot.kind === "revive" && slot.buyer !== undefined ? slot.buyer : b.owner, { c: "canceltrain", buildingId: b.id, index });
    }
    for (let i = this.corpses.length - 1; i >= 0; i--) {
      if (this.corpses[i].heroId !== heroId) continue;
      this.corpses[i].instance.hide();
      this.corpses.splice(i, 1);
    }
    const facing = (MELEE.UNIT_FACING * Math.PI) / 180; // Blizzard.j's bj_UNIT_FACING
    this.addSimUnit(def, x, y, facing, f.owner, f.team, 0, heroId); // under the id it died with
    this.sim.reviveFallenHero(heroId, heroId, "altar", eyeCandy);
    this.sim.noteScriptRevive(heroId); // its revive start and finish, both now
    this.scriptSpawns.push({ typeId: f.typeId, x, y, facing, player: f.owner, team: f.team, simId: heroId }); // …a body later
    return true;
  }

  createScriptUnit(player: number, typeId: string, x: number, y: number, facingDeg: number, teamOf: (p: number) => number): number {
    const def = this.registry.get(typeId);
    if (!def) return -1;
    if (typeId === GOLD_MINE_ID) return this.createScriptMine(def, x, y);
    const grid = this.sim.grid;
    const fp = def.isBuilding && def.pathTex ? this.footprintOf(def.pathTex) : null;
    if (fp) [x, y] = grid.snapForBuildingRect(x, y, fp.w, fp.h);
    // A ground unit created ON a blocked cell — the classic "spawn a creep out of a building"
    // trigger passes the building's own centre — is displaced by WC3 to the nearest free spot,
    // so it emerges beside the structure rather than stuck inside it. Snap it to the nearest
    // cell its footprint fits, exactly as a freshly-trained unit leaves its factory. Flyers and
    // buildings are exempt (buildings snap above).
    if (!def.isBuilding && def.moveType !== MoveType.Fly) {
      // …in the medium the unit actually moves through. A transport ship is created ON the
      // sea (Rise of the Naga's harbour fills its docks with `CreateUnit(p, 'etrs', …)` at
      // water coordinates), and asked the GROUND question every one of those was "displaced"
      // onto the nearest beach — a fleet of boats standing on the sand.
      const domain = moveDomain(def.moveType);
      const n = footprintCells(def.collision || 16);
      const [cx, cy] = grid.worldToCell(x, y);
      if (!grid.footprintFits(cx, cy, n, domain)) {
        const fit = grid.nearestFit(cx, cy, n, undefined, undefined, domain) ?? grid.nearestWalkable(cx, cy, undefined, domain);
        if (fit) [x, y] = grid.cellToWorld(fit[0], fit[1]);
      }
    }
    const facing = (facingDeg * Math.PI) / 180;
    // `Player(PLAYER_NEUTRAL_AGGRESSIVE)` is not a thirteenth PLAYER — it is the creep slot,
    // and a unit created on it must come out as a creep, not as a coloured player's unit on a
    // team of its own. This is how nearly every custom map makes its monsters: WTii's Unit
    // Tester answers a purchase at a "Creep - …" shop with a dozen
    // `CreateNUnitsAtLoc(…, Player(PLAYER_NEUTRAL_AGGRESSIVE), …)` calls, and the camp came up
    // owned by a live player — coloured, allied to nobody, and attacking no one. Mapped to the
    // same owner/team pair `trySeed` gives a map-PLACED creep, so both are one thing to the
    // sim; the guard AI that pair implies is applied in addSimUnit. Neutral Passive (15) is
    // the other half — shops, critters, fountains a script creates — and takes the passive
    // pair, which is what makes them non-hostile with a yellow ring.
    const creep = player === neutralSlot(PlayerSlot.NeutralHostile);
    // 13/14/15 — never a fighting slot. And ONLY those: 16–23 are real players on a map saved
    // for the 24-player table (enums.ts isNeutralSlot).
    //
    // Neutral VICTIM (13) is the exception among them, and Blizzard.j says what it is:
    // `ConfigureNeutralVictim` makes every player hostile to it and it passive to every player
    // — a body anybody may attack — and a map may turn that round. Founders of the North
    // writes ALLIANCE_PASSIVE false in BOTH directions and spawns its dungeon monsters on
    // Player(13). So it is filed on the fighting side of the neutrals with its own slot
    // (SimUnit.neutralSlot), and `hostile` asks the alliance matrix about that slot; filed as
    // passive, those monsters stood in their dungeon unable to attack or to be attacked.
    const victim = player === neutralSlot(PlayerSlot.NeutralVictim);
    const passive = isNeutralSlot(player) && !creep && !victim;
    const owner = creep || victim ? NEUTRAL_HOSTILE_OWNER : passive ? NEUTRAL_PASSIVE_OWNER : player;
    const team = creep || victim ? NEUTRAL_HOSTILE_TEAM : passive ? NEUTRAL_PASSIVE_TEAM : teamOf(player);
    const simId = this.reserveUnitId();
    this.addSimUnit(def, x, y, facing, owner, team, 0, simId); // exists NOW
    this.sim.placeCreated(simId, x, y); // …on the point itself, not its footprint's grid
    // The score screen counts what a script hands a player too — the melee starting units are
    // exactly this, and are what each race's opening Unit Score is made of (sim/matchStats.ts).
    if (!creep && !passive && !victim) this.sim.noteGained(simId);
    // …and a computer on a script of its own gives what a trigger hands it a GUARD POST where it
    // stands, as it does its preplaced units (src/ai/scriptAi.ts GuardPosts).
    if (!creep && !passive && !victim) this.scriptAi?.unitCreated(simId);
    const su = this.sim.units.get(simId);
    if (su && creep) {
      // The same guard behaviour a map-placed creep gets (makeCreep).
      this.makeCreep(su, def);
      su.guardFacing = facing;
    } else if (su && victim) {
      su.neutralSlot = player;
    } else if (su && passive) {
      su.neutralPassive = true;
      // Neutral Victim (13) and Neutral Extra (14) are filed as Neutral Passive but stay their
      // own players to the script — GetOwningPlayer, and whose shared vision the unit lends
      // (SimUnit.neutralSlot). A scenario builds set pieces on Neutral Extra and grants its
      // sight with `SetPlayerAlliance(Player(14), p, ALLIANCE_SHARED_VISION, true)`.
      if (player !== neutralSlot(PlayerSlot.NeutralPassive)) su.neutralSlot = player;
    }
    this.scriptSpawns.push({ typeId, x, y, facing, player: owner, team, simId }); // …gets a body later
    return simId;
  }

  /**
   * `CreateUnit(…, 'ngol', …)` — a gold mine, which to the sim is a record in `mines` and not a
   * unit (SimWorld.addScriptMine). Placed as a building is (snapped to its footprint's grid),
   * sized as the map's own mines are (the footprint's BLOCKED extent — registerResourceNodes),
   * and filled with the gold a mine is born holding: `[Agld]` Gold Mine's `DataA1` = 12500,
   * which is also the World Editor's own default for the amount
   * (`UI\TriggerData.txt` `_SetResourceAmount_Defaults=_,12500`). The handle is the mine's
   * (MINE_ID_BASE), so the `SetResourceAmount` a script writes next lands on the gold.
   */
  private createScriptMine(def: UnitDef, x: number, y: number): number {
    const fp = def.pathTex ? this.footprintOf(def.pathTex) : null;
    if (fp) [x, y] = this.sim.grid.snapForBuildingRect(x, y, fp.w, fp.h);
    const gold = this.abilities.get("Agld")?.levelData[0]?.data[0] || 12500;
    const radius = fp ? footprintRadius(fp) || 96 : 96;
    return MINE_ID_BASE + this.sim.addScriptMine(x, y, gold, radius).id;
  }

  /**
   * JASS `RestoreUnit` — the hero (or the stash) a previous chapter wrote into the game cache
   * (docs/campaigns.md, `SimWorld.storeUnitState`).
   *
   * A restore is a CREATE plus a state, in that order and through the ordinary door: the unit
   * is made exactly as `CreateUnit` makes one — same displacement off a blocked cell, same
   * deferred body — and `applyStoredUnit` then makes it the unit it was. Sharing the create is
   * the point: a restored Arthas is an ordinary unit of his type the moment he exists, so
   * nothing downstream needs to know he came out of a cache.
   *
   * -1 when the stored type is not a unit this install knows, which the native reports as
   * "no unit created" — the branch every chapter in the game already has a fallback for
   * ("If the hero data wasn't found, create a default hero").
   */
  restoreScriptUnit(
    stored: StoredUnitState,
    player: number,
    x: number,
    y: number,
    facingDeg: number,
    teamOf: (p: number) => number,
  ): number {
    const simId = this.createScriptUnit(player, stored.typeId, x, y, facingDeg, teamOf);
    if (simId < 0) return -1;
    this.sim.applyStoredUnit(simId, stored);
    return simId;
  }

  private scriptSpawns: ScriptSpawn[] = [];

  /** Bodies owed to script-created units since the last drain. The renderer loads each model
   *  and attaches it to the sim unit that already exists — the same shape as
   *  `drainSummonRequests`, and for the same reason. A headless host simply never drains. */
  drainScriptSpawns(): ScriptSpawn[] {
    if (!this.scriptSpawns.length) return this.scriptSpawns;
    const out = this.scriptSpawns;
    this.scriptSpawns = [];
    return out;
  }

  /** Attach the map-stamped footprint at this position (if any) to a freshly-seeded
   *  building, so it owns its collision and takes it away when it dies. */
  private adoptPlacedFootprint(simId: number, x: number, y: number): void {
    const p = this.placed.claimFootprintAt(x, y);
    if (p) this.sim.setPathStamp(simId, p.fp, p.x, p.y);
  }

  /** Open the seeding gate. Called once start setup (start locations / teams / local
   *  player / player seeds) is fully configured, so trySeed never adopts a map unit
   *  with stale owner/team data. Both startMelee and startCustom call this. */
  enableSeeding(): void {
    this.seedingEnabled = true;
  }

  /** The local player's current selection, as sim ids (JASS GroupEnumUnitsSelected). */
  selectedUnitIds(): number[] {
    return [...this.selected];
  }

  /** Drop the whole selection. JASS `ClearSelection`, and what cinematic mode does on the
   *  way in — a cinematic plays with nothing selected, so no selection ring or command card
   *  survives into the shot (7.24). */
  clearSelection(): void {
    this.selected.clear();
    this.selectedMine = null;
    this.selectedItem = null;
    this.primary = null;
    this.focusedKey = "";
  }

  /** JASS `SelectUnit(u, flag)` — add the unit to (or drop it from) the selection. WC3 ADDS,
   *  it does not replace: a script that wants a fresh selection calls ClearSelection first. */
  scriptSelect(simId: number, select: boolean): void {
    if (!select) {
      this.deselect(simId);
      return;
    }
    if (!this.sim.units.has(simId) || this.selected.has(simId)) return;
    this.selected.add(simId);
    if (this.primary === null) {
      this.primary = simId;
      this.focusedKey = this.groupKeyOf(simId);
    }
    this.announceSelection();
  }

  /** THE RULES THREAD: the selection is the one made at the page, `again` those clicked twice. */
  adoptSelection(ids: number[], again: number[]): void {
    this.selected.clear();
    for (const id of ids) if (this.sim.units.has(id)) this.selected.add(id);
    this.primary = this.selected.values().next().value ?? null;
    this.reselected.push(...again);
  }
  scriptLedgers(): ReturnType<Authority["scriptLedgers"]> {
    return this.authority.scriptLedgers();
  }
  setScriptLedgers(told: ReturnType<Authority["scriptLedgers"]>): void {
    this.authority.setScriptLedgers(told);
  }

  /** Remove a unit from the selection (keeping the primary consistent). */
  private deselect(id: number): void {
    this.selected.delete(id);
    if (this.primary === id) this.refocus(this.focusedKey);
  }

  /**
   * What has entered and left the local player's selection since the last drain —
   * `EVENT_PLAYER_UNIT_SELECTED` / `_DESELECTED` (common.j 24/25), which nothing raised
   * before and which a large family of custom maps is built on: a hero picker, a shop that
   * describes what you clicked, a "click the sign to vote" mode chooser. Extreme Candy War
   * 2004 is the plain case — `TriggerRegisterPlayerSelectionEventBJ` for every player, and
   * a `Pick Heroes` trigger that hands you the hero on the SECOND selection of the same
   * costume — so with no event at all its heroes could never be picked.
   *
   * Diffed rather than raised at each mutation site, because a selection changes down a
   * dozen routes (a click, a drag box, a control group, the hero bar, `SelectUnit` from the
   * script itself, a unit dying or walking into a mine) and every one of them must count.
   * The re-selection pulse — a deselect+select pair for a unit a double-click re-issued —
   * is the one thing a diff cannot see, so the click path records it (see selectAt).
   *
   * Only the local player has a selection here, so these are all his: the remote slots
   * aren't playing, and inventing selections for them would fire triggers that never fired.
   */
  drainSelectionEvents(): SelectionEvent[] {
    // A COMPUTER's selections first (`selectForAi`) — they are not part of the local selection the
    // diff below reads, and they never change it.
    const out: SelectionEvent[] = this.aiSelections;
    this.aiSelections = [];
    // WC3's order within one change: what left, then what arrived.
    for (const id of this.reselected) {
      if (!this.selectionSeen.has(id) || !this.selected.has(id)) continue; // a real change; the diff has it
      out.push({ unitId: id, player: this.localPlayer, selected: false });
      out.push({ unitId: id, player: this.localPlayer, selected: true });
    }
    this.reselected.length = 0;
    for (const id of this.selectionSeen) if (!this.selected.has(id)) out.push({ unitId: id, player: this.localPlayer, selected: false });
    for (const id of this.selected) if (!this.selectionSeen.has(id)) out.push({ unitId: id, player: this.localPlayer, selected: true });
    if (out.length) this.selectionSeen = new Set(this.selected);
    return out;
  }

  // --- sub-group focus (multi-unit selection) -------------------------------

  /** Grouping key: units group by type; each hero is its own group. */
  private groupKeyOf(id: number): string {
    const e = this.byId.get(id);
    if (!e) return "";
    return this.registry.get(e.typeId)?.isHero ? `h${id}` : e.typeId;
  }

  /** A unit's selection priority (UnitData `prio`) — heroes 9, Footman 6, … 0. */
  private priorityOf(id: number): number {
    const e = this.byId.get(id);
    return e ? this.registry.get(e.typeId)?.priority ?? 0 : 0;
  }

  /**
   * The selection in the order WC3 displays it: unit priority (UnitData `prio`)
   * descending, so heroes lead, then by sim id ascending.
   *
   * The tie-break must NOT be the order the player happened to add the units. WC3's
   * selection is a property of WHO is selected, not of how you selected them — box-drag
   * two heroes and shift-click the same two in the opposite order and you get the same
   * command card. This used to fall out of `this.selected`'s insertion order, which
   * agreed with WC3 only for a box-drag (the entries it scans are in creation order);
   * shift-clicking the younger hero first put it ahead of the elder one. Sim ids are
   * handed out in creation order (`PlacedIndex`), so ordering by id IS "oldest first".
   */
  private orderedSelection(): number[] {
    return [...this.selected].sort((a, b) => this.priorityOf(b) - this.priorityOf(a) || a - b);
  }

  /** Distinct group keys, in that same order. Drives the icon grid, Tab cycle, primary. */
  private orderedGroups(): string[] {
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const id of this.orderedSelection()) {
      const k = this.groupKeyOf(id);
      if (k && !seen.has(k)) {
        seen.add(k);
        keys.push(k);
      }
    }
    return keys;
  }

  private firstOfGroup(key: string): number | null {
    for (const id of this.orderedSelection()) if (this.groupKeyOf(id) === key) return id;
    return null;
  }

  /** The whole sub-group the command card is showing — every selected unit of the FOCUSED
   *  group, in the card's own order, so the primary (the one `selectedInfo` describes) leads.
   *
   *  A command-card order in WC3 goes to the SELECTION rather than to its leader: select two
   *  Barracks, click Footman once, and each Barracks starts a Footman, so both walk out
   *  together. The spread is what makes the work fair — the queues stay level because every
   *  click adds one job to each — and it is the caller's job to stop when the player runs out
   *  (each order is charged as it is issued, so a stash that covers one Footman buys exactly
   *  one). Empty when nothing (or a mine / a ground item) is selected. */
  focusedGroupIds(): number[] {
    if (this.primary === null) return [];
    const key = this.groupKeyOf(this.primary);
    if (!key) return [this.primary];
    const out: number[] = [];
    for (const id of this.orderedSelection()) if (this.groupKeyOf(id) === key) out.push(id);
    return out;
  }

  /** Ctrl is held while an order is given: it goes to the ACTIVE SUB-GROUP alone. The game's
   *  own key list says so in as many words — `UI\HelpStrings.txt`: "Ctrl (when held issuing a
   *  command) - Send action to currently active subgroup only." Set by the input layer from
   *  the live key state, so a Move pressed on the card and aimed with Ctrl down counts too. */
  subgroupOrders = false;

  /** Who an order given right now reaches: the whole selection, or — Ctrl held — the focused
   *  sub-group of it (`subgroupOrders`). Every site that ISSUES an order iterates this rather
   *  than `selected`; what the selection merely IS (rings, control groups, the diff) does not. */
  private get orderees(): ReadonlySet<number> {
    return this.subgroupOrders && this.primary !== null ? new Set(this.focusedGroupIds()) : this.selected;
  }

  /** Recompute the focused group + primary from the current selection, keeping
   *  `preferKey` focused if it still exists. */
  private refocus(preferKey = ""): void {
    const groups = this.orderedGroups();
    this.focusedKey = preferKey && groups.includes(preferKey) ? preferKey : groups[0] ?? "";
    this.primary = this.firstOfGroup(this.focusedKey);
  }

  /** Icons for the multi-selection grid (empty for a single unit / mine). */
  selectionIcons(): SelIcon[] {
    if (this.selected.size <= 1) return [];
    const out: SelIcon[] = [];
    const ordered = this.orderedSelection();
    for (const key of this.orderedGroups()) {
      for (const id of ordered) {
        if (this.groupKeyOf(id) !== key) continue;
        const u = this.sim.units.get(id);
        const e = this.byId.get(id);
        if (!u || !e) continue;
        out.push({
          simId: id,
          icon: this.registry.get(e.typeId)?.icon ?? "",
          hpFrac: u.maxHp > 0 ? u.hp / u.maxHp : 1,
          manaFrac: u.maxMana > 0 ? u.mana / u.maxMana : -1, // -1: no pool, so no mana bar (issue #109)
          focused: key === this.focusedKey,
          owner: u.owner,
          illusion: u.isIllusion && (this.snapshot.active || this.readsSideOf(u.owner)),
          raised: !!u.raisedBy,
        });
      }
    }
    return out;
  }

  /** Single-click a unit's icon in the multi-select grid. If the clicked unit's
   *  sub-group is NOT the focused one, just move focus onto it — like Tab — keeping the
   *  whole selection intact (no isolation, no voice). If it IS already focused, drill
   *  down to select only that one specific unit (leaving group mode). */
  selectGridUnit(simId: number): void {
    this.selectionAction();
    if (!this.selected.has(simId)) return;
    if (this.groupKeyOf(simId) === this.focusedKey) {
      this.selectSingle(simId); // already-focused group → isolate to just this unit
      return;
    }
    // A different sub-group: focus it (keep the full selection), staying silent since
    // focusing isn't a fresh selection — same as cycleFocus/Tab.
    this.focusedKey = this.groupKeyOf(simId);
    this.primary = this.firstOfGroup(this.focusedKey);
  }

  /** Ctrl-click a unit's grid icon: keep only its sub-group — every selected unit of that
   *  type (a hero is a sub-group of one) — and drop the rest of the selection. It is a
   *  narrowing of what you already hold, like the drill-down to one unit, so it speaks. */
  selectGridType(simId: number): void {
    this.selectionAction();
    if (!this.selected.has(simId)) return;
    const key = this.groupKeyOf(simId);
    for (const id of [...this.selected]) if (this.groupKeyOf(id) !== key) this.selected.delete(id);
    this.selectedMine = null;
    this.selectedItem = null;
    this.focusedKey = key;
    this.primary = this.firstOfGroup(key);
    this.voiceStreak = 0;
    this.announceSelection();
  }

  /** Shift-click a unit's grid icon: remove just that one unit from the CURRENT
   *  selection (this moment's group, not a saved control group). No-op when it isn't
   *  selected or is the last unit left (the grid only shows for a multi-selection). */
  deselectUnit(simId: number): void {
    this.selectionAction();
    if (!this.selected.has(simId) || this.selected.size <= 1) return;
    this.deselect(simId); // removes it + refocuses the primary if it was the one removed
  }

  /** Cycle focus to the next (Tab) or previous (Shift+Tab) sub-group. Tab only
   *  MOVES the focus within the existing selection — it is not a fresh selection, so
   *  the newly-focused units stay SILENT (no "What"), matching WC3. */
  cycleFocus(reverse = false): void {
    this.selectionAction();
    const groups = this.orderedGroups();
    if (groups.length <= 1) return;
    const n = groups.length;
    const i = groups.indexOf(this.focusedKey);
    this.focusedKey = groups[(((i + (reverse ? -1 : 1)) % n) + n) % n];
    this.primary = this.firstOfGroup(this.focusedKey);
  }

  /** Select ONLY this unit (double-clicking its icon in the multi-select grid). */
  selectSingle(simId: number): void {
    if (!this.sim.units.has(simId)) return;
    this.selected.clear();
    this.selectedMine = null;
    this.selectedItem = null;
    this.selected.add(simId);
    this.primary = simId;
    this.focusedKey = this.groupKeyOf(simId);
    this.voiceStreak = 0;
    this.announceSelection();
  }

  /** If a spell/attack is armed, apply it to a unit clicked in the HUD group grid
   *  (so skills can be targeted through the console). Returns true if consumed. */
  tryTargetArmedAt(simId: number, queued = false): boolean | "armed" {
    // Set Rally Point: a flag on the unit the icon stands for, as on its body. Shift keeps the
    // button armed for the next one (`"armed"`), as it does on the map.
    if (this.orderMode === "rally") {
      const t = this.sim.units.get(simId);
      if (!t || !this.plantRally({ x: t.x, y: t.y, kind: "unit", targetId: simId }, queued)) return false;
      this.shiftRearmed = queued ? "rally" : null;
      if (queued) return "armed";
      this.orderMode = null;
      return true;
    }
    if (this.orderMode === "cast" && this.armedCast) {
      const cast = this.armedCast;
      // A point-target spell can't aim at a single icon — nothing to refuse, just disarm.
      if (cast.target !== "unit") {
        this.orderMode = null;
        this.armedCast = null;
        return true;
      }
      const err = this.castRefusal(cast.code, simId);
      if (err !== null) return this.refuseOrder(err); // stays armed, exactly as on the map
      this.orderMode = null;
      this.armedCast = null;
      this.castFromSelection(cast.code, simId, 0, 0);
      return true;
    }
    // A unit-target ITEM aims through the console too — clicking an ally's portrait in the
    // group grid is a legitimate way to point a Staff of Sanctuary at it.
    if (this.orderMode === "item" && this.armedItem?.mode === "useunit") {
      const armed = this.armedItem;
      const id = this.primary;
      if (id === null || !this.controls(id)) {
        this.orderMode = null;
        this.armedItem = null;
        return true;
      }
      const err = this.sim.itemUseError(id, armed.slot, simId, true); // out of reach walks, never refuses
      if (err !== null) return this.refuseOrder(err); // stays armed, exactly as on the map
      this.orderMode = null;
      this.armedItem = null;
      this.execute(this.localPlayer, { c: "useitem", unitId: id, slot: armed.slot, targetId: simId, x: 0, y: 0, queued });
      return true;
    }
    if (this.orderMode === "attack") {
      const t = this.sim.units.get(simId);
      // The active unit is a legal target here too (issue #178) — see orderClickAt.
      if (t && this.onlyOrderee(simId)) return this.refuseOrder("Notself");
      if (t) {
        let any = false;
        for (const id of this.orderees) if (id !== simId && this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "attack", targetId: simId, force: true, solo: this.soloOrder(simId) }, queued: false })) any = true;
        // Refused for everyone — a tower aimed past its range — says why and stays armed,
        // exactly as the same click on the MAP does (orderClickAt). The console is another
        // way to name a target, not another rule about what may be attacked.
        if (!any && this.refuseAttackTarget(simId, true)) return true;
        this.orderMode = null;
        if (any) this.ack(true);
        return true;
      }
      this.orderMode = null;
      return true;
    }
    return false;
  }

  /**
   * The hero bar's half of `tryTargetArmedAt`: an armed spell, item or attack pointed at the
   * (index+1)-th hero's BUTTON is pointed at that hero.
   *
   * Same rule as the group grid, for the same reason — the console is another way to NAME a
   * target, not another rule about what may be targeted — and the hero bar is where it is
   * needed most, since the hero a Heal or a Staff of Preservation is meant for is very often
   * the one body on the map you cannot see. Everything below it (the refusals, the "stays
   * armed" on a refusal, the disarm a point-target spell gets) is that method's, unchanged.
   *
   * Answers false for a dead slot and for nothing armed, so the click falls through to the
   * button's ordinary meanings (hand an item over, select the hero).
   */
  tryTargetArmedAtHero(index: number, queued = false): boolean | "armed" {
    const hero = this.heroBarUnit(index);
    if (!hero) return false;
    return this.tryTargetArmedAt(hero.id, queued);
  }

  /**
   * The 3D PORTRAIT's half of `tryTargetArmedAt`: an armed spell, item or attack clicked on
   * the portrait is aimed at the unit the portrait shows — the primary selection. It is how a
   * Priest puts Inner Fire on HIMSELF and how a hero drinks a Healing Salve without finding his
   * own body under the cursor, and in the game it is simply one more place to click the unit.
   *
   * Answers what became of the click, not just whether it was taken, because the portrait's
   * own meaning (snap the camera to the unit) must not ALSO fire on a refusal: `"refused"`
   * keeps the order armed exactly as the same click on the body does, `"spent"` used or
   * disarmed it, and `null` means nothing aimable was armed — the click is the camera's.
   */
  tryTargetArmedAtPortrait(): "spent" | "refused" | null {
    const id = this.primary;
    if (id === null || !this.sim.units.has(id)) return null;
    const aimed =
      this.orderMode === "attack" ||
      (this.orderMode === "cast" && this.armedCast !== null) ||
      (this.orderMode === "item" && this.armedItem?.mode === "useunit");
    if (!aimed) return null;
    return this.tryTargetArmedAt(id) ? "spent" : "refused";
  }

  /** A worker of the local player that's doing nothing (not gathering, building,
   *  moving, or constructing) — the ones the idle-worker button/F8/~ cycle.
   *
   *  A WORKER is the `peon` classification, not "can harvest", and the Ghoul is the whole
   *  reason to say so: it chops lumber, but `UnitBalance.slk`'s `type` column reads `Peon` on
   *  the Peasant, the Peon, the Wisp and the Acolyte (`Peon,undead`) and plain `undead` on the
   *  Ghoul. A Ghoul standing around is a soldier standing around — it is army, not economy,
   *  and an army idles by design. Counted, it kept the badge lit through every fight and sent
   *  F8 to a unit nobody wants to send back to work. `SimUnit.isPeon` already keys the other
   *  half of the same fact (workers never auto-acquire; a Ghoul fights like any soldier).
   *
   *  A worker walking to a job is not idle: `order` is `garrison`/`harvest`/`build` for the
   *  whole walk, so a wisp on its way into an Entangled Gold Mine — including one standing at
   *  the door of one that is still closing its roots, which is a wait, not an idleness — is
   *  never counted here.
   *
   *  And neither is one that is OFF THE FIELD. `enterHost` parks a passenger on `idle`,
   *  because inside a hold there is no order to have; a Wisp in an entangled mine is
   *  nevertheless mining and a peon in a burrow is manning it, and the badge that offers to
   *  fly the camera to them is offering to select a unit that is not on the map. `inMine` was
   *  the only off-field state tested for; `isOffField` is all of them. */
  private isIdleWorker(u: SimUnit | undefined): u is SimUnit {
    return !!u && u.owner === this.localPlayer && u.isPeon && u.order === "idle" && !u.buildPending && u.constructing === 0 && !isOffField(u);
  }

  private idleWorkerIds(): number[] {
    const out: number[] = [];
    for (const e of this.entries) if (this.isIdleWorker(this.sim.units.get(e.simId))) out.push(e.simId);
    return out.sort((a, b) => a - b); // stable cycle order
  }

  /** Count of idle workers (drives the HUD idle-worker badge). */
  idleWorkerCount(): number {
    let n = 0;
    for (const e of this.entries) if (this.isIdleWorker(this.sim.units.get(e.simId))) n++;
    return n;
  }

  /** Select the NEXT idle worker (cycling), replacing the current selection.
   *  Returns true if one was selected (host then centres the camera on it). */
  cycleIdleWorker(): boolean {
    this.selectionAction();
    const idle = this.idleWorkerIds();
    if (!idle.length) return false;
    let idx = 0;
    if (this.lastIdleWorker !== null) {
      const cur = idle.indexOf(this.lastIdleWorker);
      idx = cur >= 0 ? (cur + 1) % idle.length : 0;
    }
    const id = idle[idx];
    this.lastIdleWorker = id;
    this.selected.clear();
    this.selected.add(id);
    this.selectedMine = null;
    this.selectedItem = null;
    this.refocus();
    this.announceSelection();
    return true;
  }

  /** Select the NEXT of the local player's town centers (UI\HelpStrings.txt: Backspace, "Cycle
   *  through town center buildings"), standing or still going up. */
  cycleTownHall(): boolean {
    this.selectionAction();
    const halls = this.entries
      .map((e) => this.sim.units.get(e.simId))
      .filter((u): u is SimUnit => !!u && u.owner === this.localPlayer && u.hp > 0 && !!this.registry.get(u.typeId)?.classification.includes("townhall"))
      .map((u) => u.id)
      .sort((a, b) => a - b);
    if (!halls.length) return false;
    const id = halls[(halls.findIndex((h) => this.selected.has(h)) + 1) % halls.length];
    this.selected.clear();
    this.selected.add(id);
    this.selectedMine = null;
    this.selectedItem = null;
    this.refocus();
    this.announceSelection();
    return true;
  }

  // --- select all army ("-") -------------------------------------------------

  /**
   * Is this unit ARMY — the thing the "-" key gathers (issue #131)?
   *
   * No file in the install answers this: WC3 has no "select all army" key and so no table
   * saying what an army is. What the game DOES carry is every piece the question is made of,
   * so the rule below is stated in the data's own terms rather than in a list of unit ids:
   *
   *  - **Not a building.** A group is units XOR buildings here as everywhere else.
   *  - **Not off the field** (`isOffField`) — a Peon in a Burrow, a Wisp in an Entangled Gold
   *    Mine, an Acolyte's crew, a passenger in a hold. They have a position, so a naive sweep
   *    finds them, and selecting one selects a unit that is not on the map.
   *  - **Not a worker.** `UnitBalance.slk`'s `type` column reads `Peon` on the Peasant, the
   *    Peon, the Wisp and the Acolyte (`Peon,undead`) — that is `SimUnit.isPeon`, and it is
   *    the same flag the idle-worker badge keys off (see `isIdleWorker`).
   *  - **Not a HARVESTING one.** The Ghoul is `undead`, not `Peon`, so it is a soldier by the
   *    line above — and the issue's own rule is that a Ghoul *on the lumber line* is not army.
   *    `SimWorld.atWork` is already that exact predicate (it is what keeps a working gatherer
   *    out of a Town Portal's party), and it covers the whole round trip — walking out,
   *    chopping, and hauling the load home — plus building and repairing.
   *  - **Not a harvesting MACHINE.** The Goblin Shredder is the one unit in the game whose
   *    entire `abilList` is a harvest row (`ngir` = `Ahr3`, base code `Ahrl`) — verified by
   *    sweeping UnitAbilities.slk against AbilityData.slk's `code` column: nothing else in the
   *    install lists a harvest ability and nothing besides. A unit that can do nothing but
   *    gather is economy whether or not it happens to be gathering this second, and unlike the
   *    Ghoul it never stops being one.
   *  - **Not a TRANSPORT.** A cargo hold whose ability `code` is `Acar` — AbilityData's own
   *    "Cargo Hold (Ship)" `Sch5` (every transport ship: hbot/obot/nbot/etrs/ubot) and "Cargo
   *    Hold (Transport)" `Sch3` (the Goblin Zeppelin). `Abun` (Burrow) and `Aenc` (Gold Mine)
   *    are the same family but sit on BUILDINGS, which the first rule already dropped.
   *  - **Not a WARD.** A Sentry, Healing or Serpent Ward, a Stasis Trap, a Goblin Land Mine: a
   *    planted gadget that cannot walk, so an army order means nothing to it and it only takes
   *    up room in the group. Both of the data's words for one are asked — `UnitBalance` `type`
   *    "Ward" and `UnitData` `targType` "ward" — because the Meat Wagon's Plague Ward (`uplg`)
   *    has only the second.
   */
  private isArmyUnit(u: SimUnit | undefined): u is SimUnit {
    if (!u || u.owner !== this.localPlayer || u.building || isOffField(u)) return false;
    if (u.isPeon) return false;
    if (u.ward || isWardTarget(u)) return false; // planted, not led
    if (this.sim.atWork(u)) return false; // a Ghoul chopping lumber is economy for as long as it chops
    if (this.harvestOnly(u.typeId)) return false; // the Goblin Shredder
    if (this.sim.cargoHoldCode(u.typeId) === "Acar") return false; // zeppelin / transport ship
    return true;
  }

  /** A unit type whose whole ability list is harvest rows — it can do nothing but gather.
   *  Read off the type's `abilList` resolved to BASE codes (a custom map's `A000` based on
   *  `Ahar` is still `Ahar`), the same resolution `workerProfileFor` is asked with. */
  private harvestOnly(typeId: string): boolean {
    const abils = this.registry.get(typeId)?.abilities;
    if (!abils?.length) return false;
    return abils.every((id) => isHarvestCode(this.abilities.get(id)?.code ?? id));
  }

  /** "-": select the player's whole ARMY — every unit `isArmyUnit` admits — replacing the
   *  current selection. False when there is none, so nothing is cleared and no selection
   *  voice line plays for an empty grab. */
  selectAllArmy(): boolean {
    this.selectionAction();
    const army: number[] = [];
    for (const e of this.entries) if (this.isArmyUnit(this.sim.units.get(e.simId))) army.push(e.simId);
    if (!army.length) return false;
    this.selected.clear();
    for (const id of army) this.selected.add(id);
    this.selectedMine = null;
    this.selectedItem = null;
    this.refocus();
    this.announceSelection();
    return true;
  }

  // --- the building cycle (the gamepad's L2, issue #162) ----------------------

  /**
   * Where a building of this type falls in the L2 cycle (and the touch layer's Town button).
   *
   * The ORDER is the developer's (issue #162, then widened to every building): the main hall,
   * the altar, the unit producers tier by tier, the upgrade buildings, the towers, the shops,
   * and then everything else — farms, Moon Wells, Ziggurats, burrows. WC3 has no such key and
   * so no table saying what these are; every rung is read off the data the rest of the engine
   * already reads them off:
   *
   *  - **hall** — UnitBalance `type` carries `TownHall` (`classification`), the flag that folds
   *    a Castle into "a Town Hall" for the melee AIs as well;
   *  - **altar** — the profile's `Revive=1`, the one thing every race's altar and nothing
   *    else of a player's has (`TechRegistry.revives`);
   *  - **producer** — `Trains` (`producesUnits`, the same test the rally point is given by);
   *  - **upgrade building** — `Researches` and nothing trained (Blacksmith, Lumber Mill, War
   *    Mill, Graveyard, Hunter's Hall…);
   *  - **tower** — a building with an attack (UnitWeapons `weapsOn`, so a weaponless one has no
   *    slots: Guard/Cannon/Arcane Tower, Watch Tower, Spirit/Nerubian Tower, Ancient
   *    Protector), and the Scout Tower, which has none but whose `Upgrade` list is towers. Two
   *    supply buildings are kept out: the Orc Burrow (`weapsOn=1`, but its arrows are its
   *    peons' — known by its `Abun` hold, as everywhere) and the Ziggurat, whose `Upgrade` list
   *    is towers too but which MAKES FOOD (asked before that list, while a Spirit Tower — food
   *    and an attack — is a tower);
   *  - **shop** — `Makeitems` or `Sellitems` (Arcane Vault, Voodoo Lounge, Tomb of Relics,
   *    Ancient of Wonders) — TESTED before the tower, since the Ancient of Wonders attacks;
   *  - **the rest** — every other building of the player's, supply first in practice since
   *    that is most of it.
   */
  private buildingRank(typeId: string): [number, number] | null {
    const def = this.registry.get(typeId);
    if (!def?.isBuilding) return null;
    const tech = this.tech.get(typeId);
    if (def.classification.includes("townhall")) return [0, 0];
    if (tech.revive) return [1, 0];
    const tier = this.techTier(typeId);
    if (tech.trains.length) return [2, tier];
    if (tech.researches.length) return [3, tier];
    // A shop is asked before the attack: the Ancient of Wonders is an Ancient, and every
    // Ancient has one. Its rung still comes after the towers'.
    if (tech.makeitems.length || tech.sellitems.length) return [5, tier];
    if (this.sim.cargoHoldCode(typeId) === "Abun") return [6, tier]; // a burrow is a farm
    if (def.weapons.length) return [4, tier];
    if (def.foodMade > 0) return [6, tier];
    if (tech.upgrade.some((id) => !!this.registry.get(id)?.weapons.length)) return [4, tier]; // the Scout Tower
    return [6, tier];
  }

  /**
   * A building's TIER — 1, 2 or 3 — read off what it `Requires`: a hall counts for the step of
   * its upgrade chain it is (a Keep is the second hall its own `satisfies` reaches, a Castle the
   * third), the pseudo-techs `TWN2`/`TWN3` say theirs in their names, and a building required
   * in turn counts for its own tier (the Gryphon Aviary sits behind the Lumber Mill and a
   * Castle). Nothing required is tier 1.
   */
  private techTier(typeId: string, depth = 0): number {
    const hit = this.buildingTiers.get(typeId);
    if (hit !== undefined) return hit;
    let tier = 1;
    if (this.registry.get(typeId)?.classification.includes("townhall")) {
      tier = Math.max(1, this.tech.satisfies(typeId).filter((id) => this.registry.get(id)?.classification.includes("townhall")).length);
    } else if (depth < 6) {
      for (const { tech } of this.tech.requirements(typeId)) {
        const twn = /^TWN(\d)$/i.exec(tech);
        tier = Math.max(tier, twn ? Number(twn[1]) : this.registry.get(tech)?.isBuilding ? this.techTier(tech, depth + 1) : 1);
      }
    }
    this.buildingTiers.set(typeId, tier);
    return tier;
  }

  /** L2: select the NEXT of the player's buildings in `buildingRank` order — one at a time,
   *  wrapping round — replacing the current selection. False when there is none to select
   *  (the host then leaves the camera where it is). */
  cycleBuilding(restart = false): boolean {
    this.selectionAction();
    const ranked: Array<{ id: number; rank: [number, number] }> = [];
    for (const e of this.entries) {
      const u = this.sim.units.get(e.simId);
      if (!u || u.owner !== this.localPlayer || !u.building || isOffField(u)) continue;
      const rank = this.buildingRank(u.typeId);
      if (rank) ranked.push({ id: u.id, rank });
    }
    if (!ranked.length) return false;
    // Within one rung, the order the buildings went up in — sim ids are handed out in order.
    ranked.sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.id - b.id);
    const ids = ranked.map((r) => r.id);
    // Carry on from what the last press picked, or from the building selected now if the
    // player has clicked one since — so the cycle always moves on from what is on screen.
    const only = this.selected.size === 1 ? [...this.selected][0] : null;
    // `restart` (the touch layer's Town button after any other action) goes back to the hall.
    const from = restart ? null : only !== null && ids.includes(only) ? only : this.lastCycledBuilding;
    const at = from !== null ? ids.indexOf(from) : -1;
    const id = ids[(at + 1) % ids.length];
    this.lastCycledBuilding = id;
    this.selected.clear();
    this.selected.add(id);
    this.selectedMine = null;
    this.selectedItem = null;
    this.refocus();
    this.announceSelection();
    return true;
  }

  // --- control groups (keys 1-0) --------------------------------------------

  /** Own selection members, partitioned units-vs-buildings; units WIN a mixed pick
   *  (WC3 exclusion rule: a group is units XOR buildings). Uncapped (issue #109). */
  private ownSelectionByKind(): { kind: "unit" | "building" | null; ids: number[] } {
    const units: number[] = [];
    const buildings: number[] = [];
    for (const id of this.selected) {
      const u = this.sim.units.get(id);
      if (!u || !this.controls(id)) continue; // ours, or shared with us (issue #397)
      (u.building ? buildings : units).push(id);
    }
    if (units.length) return { kind: "unit", ids: units };
    if (buildings.length) return { kind: "building", ids: buildings };
    return { kind: null, ids: [] };
  }

  /** A group as STORED, pruned of the ids that are gone for good (lazy cleanup). A FALLEN HERO
   *  of ours is not gone: a revived hero comes back under the id it died under, "still in the
   *  control group you put it in" (mapViewer's revive path), so its id stays in the group while
   *  it lies dead and only the recall skips it (issue #380). So is any other dead unit while
   *  its BODY lies there, because Resurrection gives the same unit back (SimWorld.bodyLies). A LAN
   *  client is sent only the bodies it can see, so it cannot tell a rotted one from one in the
   *  fog, and keeps the id: a dead id is never handed to another unit. */
  private storedGroup(key: string): number[] {
    const g = this.groups.get(key);
    if (!g) return [];
    const kept = g.filter((id) => this.sim.units.has(id) || this.sim.fallen.get(id)?.owner === this.localPlayer
      || this.frozenClient || this.sim.bodyLies(id));
    if (kept.length !== g.length) this.groups.set(key, kept);
    return kept;
  }

  /** The members of a group a recall SELECTS: on the field and still OURS. Ownership is asked
   *  here rather than pruned, so a unit taken by Charm or Possession is never pulled into a
   *  selection beside our army (issue #380), while one a trigger merely lends and hands back
   *  returns to its group. */
  private livingGroup(key: string): number[] {
    return this.storedGroup(key).filter((id) => this.sim.units.has(id) && this.controls(id)); // a shared unit leaves when control is taken back (#397)
  }

  /** Ctrl+N: bind the current own selection to control group N (overwrite). An
   *  empty selection leaves the existing group untouched (WC3) — and says so, in the two
   *  lines commandstrings.txt [Errors] keeps for it (issue #299): `Emptycontrolgroup` =
   *  "Unable to form an empty control group." with nothing selected, `Invalidcontrolgroup` =
   *  "Unable to form a control group with units you do not control." with a selection that
   *  holds nothing of yours (an enemy hero, a creep, a gold mine). */
  assignGroup(key: string): void {
    this.selectionAction();
    const { ids } = this.ownSelectionByKind();
    if (!ids.length) {
      this.refuseGroup();
      return;
    }
    this.groups.set(key, ids);
    this.onGroup?.("set", key, ids);
  }

  /** The control-group refusal for the selection as it stands — see assignGroup. A selected
   *  gold mine or ground item is a selection too, and not one you control. */
  private refuseGroup(): void {
    const empty = this.selected.size === 0 && this.selectedMine === null && this.selectedItem === null;
    this.refuseOrder(empty ? "Emptycontrolgroup" : "Invalidcontrolgroup");
  }

  /** A control group was set, added to or recalled — the replay's input track
   *  (game/inputTrack.ts). Null when nobody is taking one. */
  onGroup: ((op: "set" | "add" | "recall", key: string, ids: readonly number[]) => void) | null = null;
  /** The local player issued a command — the same track, for where it came from. */
  onLocalCommand: ((cmd: Command) => void) | null = null;

  /** The unit type of the selection's ACTIVE subgroup ("" with nothing selected). */
  activeSubgroupType(): string {
    return this.primary !== null ? (this.sim.units.get(this.primary)?.typeId ?? "") : "";
  }

  /** Shift+N: append the current selection to group N, keeping the group's kind
   *  (units XOR buildings), skipping duplicates. No size cap (issue #109). */
  appendGroup(key: string): void {
    this.selectionAction();
    // The STORED group, so the dead in it keep their place through the append (#380).
    const existing = this.storedGroup(key);
    const live = existing.filter((id) => this.sim.units.has(id));
    const sel = this.ownSelectionByKind();
    // A group of nothing but the dead who may come back is a group of UNITS.
    const kind = live.length ? (this.sim.units.get(live[0])?.building ? "building" : "unit")
      : existing.some((id) => this.sim.fallen.has(id) || this.sim.bodyLies(id)) ? "unit" : sel.kind;
    // Nothing of ours to add is the same refusal Ctrl+N gives (assignGroup); a selection of
    // the group's OTHER kind is merely skipped, as it always was.
    if (!sel.ids.length) this.refuseGroup();
    if (!kind) return;
    const merged = [...existing];
    const seen = new Set(existing);
    for (const id of this.selected) {
      const u = this.sim.units.get(id);
      if (!u || !this.controls(id) || seen.has(id)) continue;
      if ((u.building ? "building" : "unit") !== kind) continue;
      merged.push(id);
      seen.add(id);
    }
    if (merged.length) {
      this.groups.set(key, merged);
      this.onGroup?.("add", key, merged);
    }
  }

  /** N (tap): recall group N as the active selection. Returns false if empty. */
  recallGroup(key: string): boolean {
    this.selectionAction();
    const ids = this.livingGroup(key);
    if (!ids.length) return false;
    this.onGroup?.("recall", key, ids);
    this.selected.clear();
    for (const id of ids) this.selected.add(id);
    this.selectedMine = null;
    this.selectedItem = null;
    this.refocus();
    this.announceSelection();
    return true;
  }

  /** The groups with somebody in them, for the "Control Groups on HUD" bar (ui/controlGroupBar.ts).
   *  The members are the ones a recall would SELECT, so the number on a slot is the size of the
   *  selection a press of it makes. */
  controlGroups(): ControlGroupEntry[] {
    const out: ControlGroupEntry[] = [];
    for (const key of GROUP_KEYS) {
      if (!this.groups.has(key)) continue;
      const members = this.livingGroup(key).map((id) => {
        const def = this.registry.get(this.sim.units.get(id)!.typeId);
        return { id, priority: def?.priority ?? 0, icon: def?.icon ?? "" };
      });
      const entry = groupEntry(key, members, this.selected);
      if (entry) out.push(entry);
    }
    return out;
  }

  /**
   * The local player's living heroes, in the order the hero bar (and F1/F2/F3) uses.
   *
   * WC3 locks that order to the sequence the heroes were hired/spawned in and never lets the
   * player re-arrange it, so sim id — which only ever counts up as units are created — IS the
   * order. Illusions are excluded: a Mirror Image is a hero by unit type, but it is a copy on
   * a timer, not one of your heroes (see docs/illusions.md).
   *
   * Read off the SIM, not off the render entries: "which heroes are mine" is a question about
   * the world, and a hero is yours from the instant it is trained — not from the instant its
   * model finishes streaming. Walking `entries` meant a freshly hired Tavern hero (hiring is
   * instant) was missing from the bar and from F1/F2/F3 for as long as its MDX took to load.
   */
  private localHeroes(): number[] {
    const heroes: number[] = [];
    for (const u of this.sim.units.values()) {
      if (u.owner !== this.localPlayer || u.isIllusion || u.hp <= 0) continue;
      if (this.registry.get(u.typeId)?.isHero) heroes.push(u.id);
    }
    return heroes.sort((a, b) => a - b);
  }

  /** The hero bar's ROSTER: living heroes and fallen ones together, in hire order (a sim id
   *  ascends with it, and a fallen hero keeps the id it died under). A dead hero holding its
   *  place is the whole point — the bar is what "your second hero" counts, and the altar
   *  seats its revive buttons off the same order. */
  private localHeroRoster(): Array<{ id: number; fallen: FallenHero | null }> {
    const out = this.localHeroes().map((id) => ({ id, fallen: null as FallenHero | null }));
    for (const f of this.sim.fallen.values()) if (f.owner === this.localPlayer) out.push({ id: f.id, fallen: f });
    return out.sort((a, b) => a.id - b.id);
  }

  /** The hero-bar buttons (issue #95): one per living local hero, in hire order, with the
   *  two bars the button carries and the unspent skill points its glow is gated on. */
  heroBar(): HeroBarEntry[] {
    const out: HeroBarEntry[] = [];
    for (const { id, fallen } of this.localHeroRoster()) {
      if (fallen) {
        const icon = this.registry.get(fallen.typeId)?.icon ?? "";
        // The job bringing it back, if any — read off the building that is paying, since the
        // roster entry only records WHICH building (one at a time; see FallenHero.revivingAt).
        const job = this.reviveJobFor(fallen);
        out.push({
          simId: id, icon,
          hpFrac: 0, manaFrac: -1, skillPoints: 0,
          dead: true,
          disabledIcon: icon ? disabledIconPath(icon) : null,
          reviveSecondsLeft: job ? Math.max(0, Math.ceil(job.timeLeft)) : 0,
          reviveFrac: job && job.buildTime > 0 ? 1 - job.timeLeft / job.buildTime : 0,
        });
        continue;
      }
      const u = this.sim.units.get(id);
      if (!u) continue;
      out.push({
        simId: id,
        icon: this.registry.get(u.typeId)?.icon ?? "",
        hpFrac: u.maxHp > 0 ? u.hp / u.maxHp : 1,
        manaFrac: u.maxMana > 0 ? u.mana / u.maxMana : -1, // -1: no pool, so no mana bar
        // No badge on a hero with nothing to learn — its points have nowhere to go (hasHeroSkills).
        skillPoints: this.sim.hasHeroSkills(u) ? u.skillPoints : 0,
        dead: false, disabledIcon: null, reviveSecondsLeft: 0, reviveFrac: 0,
      });
    }
    return out;
  }

  /**
   * The LIVING hero behind hero-bar button `index`, or undefined.
   *
   * Indexed against the ROSTER (`localHeroRoster`), which is what the bar draws — a dead hero
   * holds its slot, so counting the living alone would slide every button after it onto the
   * wrong hero. A dead slot answers undefined, and each of the three gestures the bar
   * supports (select, right-click an order at, hand an item to) then simply does nothing:
   * none of them means anything aimed at a corpse.
   */
  private heroBarUnit(index: number): SimUnit | undefined {
    const entry = this.localHeroRoster()[index];
    if (!entry || entry.fallen) return undefined;
    return this.sim.units.get(entry.id);
  }

  /** The queued revival that is bringing this fallen hero back, or null while it lies dead. */
  private reviveJobFor(f: FallenHero): { timeLeft: number; buildTime: number } | null {
    if (!f.revivingAt) return null;
    const b = this.sim.units.get(f.revivingAt)?.building;
    for (const j of b?.queue ?? []) if (j.kind === "revive" && j.heroId === f.id) return j;
    return null;
  }

  /** Every fallen hero of a player, in roster order — the altar card reads this. */
  fallenHeroesOf(player: number): FallenHero[] {
    return this.sim.fallenHeroesOf(player);
  }

  /**
   * Right-click on the (index+1)-th hero's button in the top-left hero bar.
   *
   * The hero bar's buttons stand in for the heroes themselves — that is why clicking one
   * selects it and double-clicking jumps the camera to it — so the orders you can aim at a
   * hero in the world can be aimed at its button too, without hunting for it on the map.
   * `dropItemOnHero` is the third gesture; this is the right-click's, and what it means is
   * decided by what is SELECTED, exactly as the world's right-click on that hero's body is:
   *
   *   • a unit-producing BUILDING — rally it onto the hero, deliberately the same command the
   *     world click issues (`kind: "unit"`), so the new units follow the hero as it moves and
   *     the rally flag rides on it;
   *   • anything else — FOLLOW the hero, fanned into formation slots around it, which is what
   *     a right-click on a friendly unit means everywhere else in the game (rightClick's own
   *     friendly-unit branch, offsets and green ring and all). Marshalling an army on the hero
   *     is the whole reason to aim at the button rather than hunt for the body, which may be
   *     off screen — the case the gesture exists for.
   *
   * `queued` is shift, as it is for a world order: a follow waits its turn, a rally flag goes up
   * behind the ones already there. Returns false when neither meaning applies — a dead
   * slot, an empty selection, a selection of somebody else's units.
   */
  rightClickHero(index: number, queued = false): boolean {
    // A right-click DISARMS whatever is being aimed rather than ordering with it — WC3's own
    // rule, and the one the minimap's right-click already follows (minimapClick). The LEFT
    // button is what spends an armed order on a portrait (tryTargetArmedAtHero).
    if (this.cancelAim()) return true;
    const hero = this.heroBarUnit(index);
    if (!hero) return false;
    const heroId = hero.id;
    if (this.pickShopBuyer(heroId)) return true; // a SHOP selected: this hero buys there
    if (this.primary !== null && this.sim.acceptsRally(this.primary)) {
      return this.plantRally({ x: hero.x, y: hero.y, kind: "unit", targetId: heroId }, queued);
    }
    // Follow, the world click's own order.
    const followers = [...this.orderees].filter((id) => id !== heroId);
    if (!followers.length) return false;
    let any = false;
    for (const id of followers) {
      if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "follow", targetId: heroId }, queued })) any = true;
    }
    if (!any) return false;
    // The same green confirm the world click flashes on the body, at the body — the hero may
    // be off screen, and a ring drawn in the world is the honest place to say where it went.
    const selR = this.byId.get(heroId)?.selRadius ?? hero.radius;
    this.ack(false); // the move quote: this is a move order, not an attack
    this.flashRing(hero.x, hero.y, selR, FLASH_GREEN, false, this.liftOver(this.byId.get(heroId), hero.x, hero.y), heroId);
    return true;
  }

  /**
   * Drop an inventory item onto the (index+1)-th hero's button: hand it over.
   *
   * `slot` names the item when the gesture was a DRAG out of the inventory grid; without it
   * the armed item is used, which is the click-then-click half of the same thing (right-click
   * an item to pick it up, then click the hero you want it to go to — the world gesture,
   * answered by a portrait instead of by a body on the map).
   *
   * The command is the ordinary `giveitem`, so everything downstream is unchanged: the giver
   * walks into range, a full inventory refuses, and a hero out of reach is walked to.
   * Returns false if there was nothing to give or nobody to give it to.
   */
  dropItemOnHero(index: number, slot?: number): boolean {
    const heroId = this.heroBarUnit(index)?.id;
    return heroId === undefined ? false : this.dropItemOn(heroId, slot);
  }

  /**
   * …and the same hand-over aimed at ANY unit named through the console — the group grid's
   * icons (issue #145).
   *
   * A console icon stands in for the body it shows, for giving an item exactly as for casting a
   * spell at it (`tryTargetArmedAt`): a hero whose inventory you want to fill is very often the
   * one body on the map you cannot see, and the grid is where you can always find it. Every rule
   * is the world gesture's — the same `giveitem` command, so the giver walks into range, a full
   * inventory refuses, and nothing is given to the giver itself.
   *
   * The one thing it asks of the target that the world click does not have to: that it HAS
   * pockets. A right-click on a Footman's body in the world simply moves the hero there; there
   * is no such fallback behind a grid icon, and false here leaves the click its ordinary
   * meaning (focus that sub-group).
   */
  dropItemOn(targetId: number, slot?: number): boolean {
    const from = this.primary;
    if (from === null || targetId === from || !this.controls(from)) return false;
    const armed = slot === undefined ? (this.orderMode === "item" && this.armedItem?.mode === "move" ? this.armedItem.slot : undefined) : slot;
    if (armed === undefined || !this.sim.units.get(from)?.inventory[armed]) return false;
    const to = this.sim.units.get(targetId);
    if (!to || to.hp <= 0 || !to.inventory.length) return false;
    this.armedItem = null; // whichever way it was aimed, the gesture is spent
    this.orderMode = null;
    const stays = this.sim.itemLeaveError(from, armed); // undroppable: "Item must remain in your inventory."
    if (stays !== null) {
      this.refuseOrder(stays);
      return true; // the click was the gesture, and it has been answered
    }
    return this.execute(this.localPlayer, { c: "giveitem", unitId: from, slot: armed, targetId });
  }

  /**
   * Shift+F1/F2/F3, and a shift-click on the portrait: ADD the (index+1)-th hero to the current selection — the selection, not a
   * control group.
   *
   * The same join a shift-click on the hero's body makes (selectAt's additive branch): a
   * selection is the player's own units XOR buildings, so only a selection of own units (or
   * nothing) can take a hero. With a building or somebody else's unit held there is nothing to
   * join, and the key selects the hero alone rather than doing nothing. False when there is no
   * such living hero.
   */
  addHeroToSelection(index: number): boolean {
    this.selectionAction();
    const hero = this.heroBarUnit(index);
    if (!hero) return false;
    if (this.selected.has(hero.id)) return true;
    const joins = [...this.selected].every((id) => {
      const s = this.sim.units.get(id);
      return !!s && this.controls(id) && !s.building;
    });
    if (!joins) return this.selectHero(index);
    this.selected.add(hero.id);
    this.selectedMine = null;
    this.selectedItem = null;
    this.refocus(this.focusedKey);
    this.announceSelection();
    return true;
  }

  /** F1/F2/F3: select the (index+1)-th of the local player's heroes (stable order),
   *  independent of the numbered control groups. Returns false if there's none — which
   *  includes a hero that is DEAD: it keeps its place in the roster (and its greyed portrait
   *  in the bar) but there is nothing on the map to select. */
  selectHero(index: number): boolean {
    this.selectionAction();
    const id = this.heroBarUnit(index)?.id;
    if (id === undefined) return false;
    this.selected.clear();
    this.selected.add(id);
    this.selectedMine = null;
    this.selectedItem = null;
    this.refocus();
    this.announceSelection();
    return true;
  }

  /**
   * Where the camera goes when a control-group digit or a hero key is double-tapped — and
   * what a held one then rides: the selection's LEADING unit, the group's "captain".
   *
   * That is the same unit the console's portrait shows — `orderedSelection`'s first, i.e.
   * highest UnitData `prio` (a hero leads), oldest first on a tie — which is `primary` once
   * `refocus` has run. It is deliberately NOT the centroid of the members: a centroid is a
   * point in the middle of the group rather than a point ON any of it, so the instant a group
   * is not standing in one clump — a straggler left behind, a hero out front, one worker
   * still walking home — it lands on empty ground between them and the jump reads as putting
   * the camera in the wrong place. Anchoring on the leader also makes the two follows agree:
   * holding the portrait (`focusSelected` → `selectedPosition`) already rides the primary.
   *
   * Falls down the rest of the group rather than answering null the moment the leader itself
   * cannot be read, which happens two ways: `primary` is read off the RENDER entries
   * (`byId`), so it is null for the frame or two before a freshly trained unit's model has
   * landed, and a leader that dies mid-hold is out of the sim before the selection is pruned.
   * Either way the group is still there and a held key must go on riding it.
   */
  selectionAnchor(): [number, number] | null {
    const order = this.primary !== null ? [this.primary, ...this.orderedSelection()] : this.orderedSelection();
    for (const id of order) {
      const u = this.sim.units.get(id);
      if (u) return [this.drawnX(u), this.drawnY(u)];
    }
    return this.selectedPosition(); // nothing selected, or what is selected is a gold mine
  }

  /**
   * The unit a Ctrl+C camera lock rides: the selection's LEADING unit — the same one the
   * portrait shows and `selectionAnchor` centres on — and only while it is the local
   * player's own or an ALLY's.
   *
   * An enemy's unit is not lockable. A lock is a way of watching something you command or
   * fight beside; riding a hostile unit would be a camera parked in his base for as long as
   * he lives, which is a fog bypass by another name. "Friendly" is the same question every
   * other friend-or-foe reading on this screen asks (`localAlly`, and see the
   * friendly-means-allied rule), so a creep or a neutral-passive shop is not one either.
   *
   * Falls down the rest of the group like `selectionAnchor` does, for the same two reasons
   * (the leader may be a frame from having a render entry, or may have just died) — and here
   * it also skips PAST an enemy leader, so an own unit box-selected alongside somebody else's
   * is still what the lock lands on.
   */
  cameraLockTarget(): number | null {
    const order = this.primary !== null ? [this.primary, ...this.orderedSelection()] : this.orderedSelection();
    for (const id of order) {
      const u = this.sim.units.get(id);
      if (!u || u.neutralPassive) continue;
      if (u.owner === this.localPlayer || this.localAlly(u.owner)) return id;
    }
    return null;
  }

  /** Drop dead units from the selection and repoint the primary if it died. */
  private pruneSelection(): void {
    let changed = false;
    for (const id of this.selected) if (!this.sim.units.has(id)) { this.selected.delete(id); changed = true; }
    if (changed || (this.primary !== null && !this.sim.units.has(this.primary))) this.refocus(this.focusedKey);
    // …and a mine a building has been raised over, which is no longer a thing to hold (minePickAt).
    const sm = this.selectedMine !== null ? this.sim.mines.get(this.selectedMine) : undefined;
    if (this.selectedMine !== null && (!sm || sm.entangledBy)) this.selectedMine = null;
    if (this.selectedItem !== null && !this.sim.items.has(this.selectedItem)) this.selectedItem = null;
  }

  /** Hide the floating health bars (e.g. when the map view is not active). */
  pause(): void {
    this.overlays.hideBars();
  }

  /** Seed movable units (creeps) and neutral-passive sites from the map.
   *
   *  The viewer sets `unitsReady` synchronously but pushes each Unit into
   *  `map.units` only once its model has finished loading ASYNCHRONOUSLY. A
   *  one-shot pass therefore races the model loads and silently drops any
   *  creep/neutral whose model hasn't arrived yet — which is exactly what broke
   *  when map models moved to blob-url loading (issue #14): those loads resolve a
   *  frame or two later than the old in-memory promises, so the single seed pass
   *  saw an empty list. Instead we re-scan whenever the count grows and adopt each
   *  instance exactly once, so late-loading units are still picked up. */
  private trySeed(): void {
    if (!this.seedingEnabled) return; // wait until start setup configured teams/owners
    if (!this.host.unitsReady()) return;
    const units = this.host.units();
    if (units.length === this.lastSeenUnitCount) return; // no new instances since the last scan
    this.lastSeenUnitCount = units.length;
    for (const unit of units) {
      if (this.processedInstances.has(unit.instance)) continue; // already seeded/skipped
      this.processedInstances.add(unit.instance);
      const loc = unit.instance.localLocation;
      // A pre-placed ITEM (war3mapUnits.doo carries items alongside units — an item row has
      // `itemid` where a unit row has `unitid`, and the viewer renders both because its
      // unit table is UnitData + UnitUI + **ItemData**). Hide it: the map's OWN script
      // creates the real one (main() → CreateAllItems() → CreateItem), which spawns a live,
      // pickable sim item with its own model (7.18) — so the viewer's widget is a duplicate,
      // and a decorative one at that (it can't be picked up). Verified over the whole
      // bundled corpus: every map with .doo item entries also ships CreateAllItems(), so
      // deferring to the script never loses an item.
      //
      // The COLUMN, not the registry, is what makes this an item: the two identity columns are
      // mutually exclusive across every stock row, so carrying `itemid` at all settles it. Asking
      // the ItemRegistry instead used to work only because a map's custom item reported its BASE
      // item's id (see mapViewer.repairCustomRowIds) — now that a custom row names itself, a
      // registry that hadn't been handed this map's .w3t overlay would call it "not an item" and
      // fall through to the unit path.
      if (unit.row?.string("itemid") !== undefined) {
        this.clearExcessInstance(unit.instance);
        continue;
      }
      // A START LOCATION is not a unit. war3mapUnits.doo lists each player's as an `sloc`
      // record and the viewer draws it as the World Editor does (StartLocation.mdx, the flag
      // in a ring of stones), with no row because no table has one. It is hidden by the scene
      // and must never be seeded — and the branches below find a body by POSITION, so a
      // marker standing exactly where the map put a neutral building was adopted as that
      // building's twin: Prologue02 has a Circle of Power on a start location, and the
      // editor's flag stood in it, selectable, with a life bar.
      if (!unit.row) {
        unit.instance.hide();
        continue;
      }
      const def = this.registry.get(unit.row?.string("unitid") ?? "");
      // Pre-placed PLAYER unit (custom map, owner 0–11): adopt it as an OWNED,
      // simulated unit (issue #33) — this is what gives the local player vision of
      // and control over their own units. Checked before the neutral/creep branches
      // (owners are disjoint) and before the movetp gate (so owned buildings seed too).
      const seed = def ? this.placed.playerSeedAt(loc[0], loc[1]) : null;
      if (seed) {
        this.seedPlayerUnit(unit, def!, loc, seed.owner, seed.team);
        continue;
      }
      // Neutral Passive (shops/taverns/labs/merchants/fountains/critters): seed
      // it as a static, non-hostile, yellow-ringed selectable — even though it's
      // a building with no walk clip.
      if (this.placed.isNeutralPassiveAt(loc[0], loc[1])) {
        // MeleeClearExcessUnit clears NON-structure Neutral Passive units (loose
        // critters) from a used start location, but leaves the structures (shops,
        // fountains, gold mines) standing. Match that: drop critters, keep buildings.
        if (!(def?.isBuilding ?? false) && this.inStartClearZone(loc[0], loc[1])) {
          this.clearExcessInstance(unit.instance);
          continue;
        }
        this.seedNeutral(unit, def, loc);
        continue;
      }
      // Buildings/immovable: the def's parsed MoveType (toMoveType folds "_"/"none"/blank to
      // None) — and it carries a map's `umvt` override, which the raw row does not.
      const seqs = unit.instance.model.sequences;
      const stationary = !def || def.moveType === MoveType.None || !seqs.some((s) => /walk/i.test(s.name));
      if (stationary) {
        // A Neutral Hostile STRUCTURE is still a unit of the creep player's, and it has to be
        // in the sim like any other — this branch used to drop it as scenery, which left a
        // model on the field with nothing behind it: no life bar, no click, nothing a weapon
        // could be pointed at, and the script's `CreateUnit` row bound to no unit at all
        // (`findPlacedUnit` answered -1). Human03, "Ravages of the Plague", ends when the
        // Grain Warehouse (`ngwr`, owned by `PLAYER_NEUTRAL_AGGRESSIVE` in its
        // CreateNeutralHostileBuildings) DIES — `TriggerRegisterUnitEvent(gg_trg_Ending01,
        // gg_unit_ngwr_0074, EVENT_UNIT_DEATH)` — so the chapter could not be won (issue #463).
        if (def && this.placed.isCreepAt(loc[0], loc[1])) {
          // blizzard.j MeleeClearExcessUnit removes EVERY Neutral Hostile unit near a used
          // start location — "Remove any Neutral Hostile units from the area", structures
          // included (only the Neutral Passive half spares them).
          if (this.inStartClearZone(loc[0], loc[1])) this.clearExcessInstance(unit.instance);
          else this.seedHostileStatic(unit, def, loc);
        }
        continue;
      }
      // Neutral Hostile creep sitting on a USED start location: removed so the
      // player's base spawns clean (blizzard.j MeleeClearExcessUnits). Unused
      // start locations aren't zones, so their camps survive to guard the corner.
      if (this.inStartClearZone(loc[0], loc[1])) {
        this.clearExcessInstance(unit.instance);
        continue;
      }
      const anims = buildAnimSet(seqs, def?.animProps);
      unit.instance.setBlendTime?.(def?.animBlend ?? 0.15); // per-unit anim cross-fade (issue #8)
      // The id this creep's .doo row reserved — NOT the order its model happened to load in.
      const simId = this.placed.reserveIdAt(loc[0], loc[1], def?.id ?? "");
      const su = this.sim.add(
        {
          id: simId,
          owner: -1, // map-placed units are neutral (creeps)
          team: -1,
          race: def?.race ?? "",
          typeId: def?.id ?? "",
          x: loc[0],
          y: loc[1],
          facing: quatToZ(unit.instance.localRotation),
          speed: def?.speed || 270, // real movement speed from UnitBalance.slk
          turnRate: def?.turnRate ?? 0.5,
          radius: def?.collision || 16,
          flying: def?.moveType === MoveType.Fly,
          flyHeight: lift(def?.moveHeight ?? 0), // same lift as the Entry, so missiles match the model's altitude
          sightDay: bornSight(def).day,
          sightNight: bornSight(def).night,
          hp: def?.hitPoints || 100,
          maxHp: def?.hitPoints || 100,
          mana: def?.mana ?? 0,
          maxMana: def?.mana ?? 0,
          armor: def?.armor ?? 0,
          armorType: def?.armorType ?? ArmorType.Unknown,
          weapons: def ? weaponsFromDef(def) : [],
          castPoint: def?.castPoint ?? 0,
          castBackswing: def?.castBackswing ?? 0,
          worker: null,
          depotGold: false,
          depotLumber: false,
        },
        null,
        // …WITH ITS CARD. A map-placed creep was seeded with no abilities at all — every other
        // route into the sim (addSimUnit) builds them, and this one, the route every creep on
        // every melee map takes, did not. So the Ogre Magi had no Bloodlust to arm, the Trapper
        // no Ensnare, the Nightcrawler no Envenomed Weapons, the golems no Spell Immunity (which
        // recomputeStats reads off the card: `Amim`/`Arsk` on it is what makes a unit immune or
        // resistant). It read as "creeps are missing their abilities", and they were.
        { level: def?.level ?? 0, abilities: def ? this.buildInitialAbilities(def) : [], mechanical: def?.classification.includes("mechanical") ?? false, isPeon: def?.classification.includes("peon") ?? false, ward: def?.classification.includes("ward") ?? false },
      );
      // Map-placed movable units are Neutral Hostile creeps: give them guard AI —
      // home post at the spawn, an aggro range from the map's per-creep target-
      // acquisition (falling back to the unit's own acquire range), and the
      // night-sleep flag from unit data. This is what makes them leash back home
      // after a chase and doze at night instead of chasing forever.
      su.isCreep = true;
      // …where it ACTUALLY STANDS — see createScriptUnit for why the settled position and not
      // the .doo's.
      su.guardX = su.x;
      su.guardY = su.y;
      su.guardFacing = su.facing;
      const aggro = this.placed.creepAggroAt(loc[0], loc[1]);
      // Normal (-1) vs Camp (-2) vs a number — the World Editor's "Target Acquisition Range"
      // radio (WorldEditStrings WESTRING_UPROPS_AR_NORMAL / _AR_CAMP). Camp is **200**
      // (CREEP_CAMP_ACQUIRE_RANGE): the editor's own label reads "Camp (200)", and it is what
      // makes a camp "passive" — a creep that has to be approached to 200 before it stirs.
      // Melee mapmakers put Normal on the gold-mine guards and Camp on everything else; a
      // Camp creep also ignores the building-placement notification, so you can build beside
      // it in peace.
      su.aggroRange = aggro > 0 ? aggro : aggro === -2 ? CREEP_CAMP_ACQUIRE_RANGE : su.weapon?.acquire ?? def?.acquireRange ?? 0;
      su.campGuard = aggro === -2;
      su.canSleep = def?.canSleep ?? false;
      this.sim.setUnitDrops(simId, this.placed.creepDropsAt(loc[0], loc[1])); // scatter loot on death
      this.seededInstances.add(unit.instance); // RTS drives this creep's fog visibility
      const entry: Entry = {
        simId,
        unit,
        anims,
        // The form baseline, stated (see spawnUnit): `undefined` means "not baselined yet" to
        // applyFormAnims, which then swallows a unit's FIRST form change as a baseline and
        // plays no transition — so a map-placed Crypt Fiend or Gargoyle popped into its other
        // half the first time it changed and only shuffled from the second time on. Everything
        // seeded here is drawn in its plain half, which is what `anims` above already assumes.
        altModel: false,
        moveHeight: lift(def?.moveHeight ?? 0),
        floats: def?.moveType === MoveType.Float,
        footHalfW: 0, // creeps are mobile — centre-sampled ground, no footprint seat
        footHalfH: 0,
        selRadius: (def?.selScale || 1) * SEL_RADIUS_PER_SCALE,
        typeId: def?.id ?? unit.row?.string("unitid") ?? "",
        race: def?.race ?? "",
        name: def?.name ?? unit.row?.string("unitid") ?? "Unit",
        foodUsed: def?.foodUsed ?? 0,
        foodMade: def?.foodMade ?? 0,
        isHero: def?.isHero ?? false,
        level: def?.level ?? 0,
        modelPath: def?.model ?? "",
        baseScale: def?.modelScale || 1,
        curScale: def?.modelScale || 1,
        ...findBirthFields(unit.instance.model.sequences, def?.animProps),
        hidden: false,
        inMine: false,
        insideBuild: false,
        inBurrow: false,
        devoured: false,
        scriptHidden: false,
      ghosted: false,
      frozen: false,
        curSeq: -1,
        animWalkSpeed: def?.animWalkSpeed ?? 0,
        animRunSpeed: def?.animRunSpeed ?? 0,
        timeScale: 1,
        curRate: 1,
        lastSwingSeq: -1,
        followLeft: -1,
        lastChopSeq: -1,
        workBlowT: -1,
        workBlowPeriod: 0,
        castAnimT: 0,
        castAnimSticky: false,
        castAnimHeld: false,
        moveEma: 1,
        prevDrawnX: NaN,
        prevDrawnY: NaN,
      };
      this.entries.push(entry);
      this.byId.set(simId, entry);
      // The body is BORROWED from the viewer's own .doo pass, which tinted it with the .doo's
      // player number — 12, `PLAYER_NEUTRAL_AGGRESSIVE` — and on a 1.30.4 install TeamColor12
      // is MAROON (render/teamColor.ts), so every creep on the map came up red-shouldered
      // until something ran `retintUnits` (cycling the Ally Color Mode did). Every other route
      // into the sim tints through `unitColor` on the way in (mapViewer.spawnUnit); this one is
      // the route every creep on every melee map takes, and it did not.
      unit.instance.setTeamColor?.(this.unitColor(su.owner));
      this.creepCampView.arrived(); // a creep arrived — the camps take it in lazily
    }
    this.seeded = true;
  }

  /**
   * Seed a Neutral Passive entity (shop/tavern/lab/merchant/fountain/critter): a non-hostile
   * sim unit with the yellow ring, so it is hoverable, selectable and ringed.
   *
   * "Neutral Passive" is a SLOT, not a promise to stand still, and treating the two as the
   * same thing is what froze Extreme Candy War's opening. Its whole intro cast — the bats
   * over the graveyard, the villagers who scatter, the abominations lumbering after them —
   * is pre-placed on Neutral Passive and moved by `IssuePointOrderLocBJ` from the cinematic
   * trigger. We gave every neutral-passive unit `speed: 0`, so those orders were accepted
   * and then obeyed by standing perfectly still, and the intro played out as a group photo.
   *
   * So the split is BUILDING vs MOBILE, which is what it always meant: a shop, a fountain or
   * a tavern is static and keeps the Z the map placed it at (the viewer draws it, tick()
   * doesn't), while a critter or a cinematic extra gets its real movement from unit data and
   * is driven like any other unit. Weapons stay empty either way — a neutral-passive unit
   * never fights, which is the part of "passive" that IS a promise.
   */
  private seedNeutral(unit: MapUnit, def: UnitDef | undefined, loc: Float32Array): void {
    const simId = this.placed.reserveIdAt(loc[0], loc[1], def?.id ?? "");
    this.seededInstances.add(unit.instance); // RTS drives this shop/critter's fog visibility
    const isBuilding = def?.isBuilding ?? false;
    const flying = !isBuilding && def?.moveType === MoveType.Fly;
    // Buildings get a (complete) building state so pickAt/rings treat them as
    // structures (footprint-sized ring, lowered collider); their footprint is
    // already stamped by the map loader, so speed 0 → no cell reservation here.
    const building: BuildingState | null = isBuilding
      ? { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: loc[0], rallyY: loc[1], rallyKind: "none", rallyTargetId: 0, producesUnits: false }
      : null;
    const u = this.sim.add(
      {
        id: simId,
        owner: NEUTRAL_PASSIVE_OWNER,
        team: NEUTRAL_PASSIVE_TEAM,
        race: def?.race ?? "",
        typeId: def?.id ?? "",
        x: loc[0],
        y: loc[1],
        facing: quatToZ(unit.instance.localRotation),
        // A structure never moves (and its footprint is already stamped by the map loader, so
        // speed 0 also means no cell reservation here); anything else moves at its own pace,
        // because a script can order it to.
        speed: isBuilding ? 0 : def?.speed ?? 0,
        turnRate: def?.turnRate ?? 0.5,
        radius: def?.collision || 16,
        flying,
        // A static neutral keeps the Z the map placed it at; a mobile one rides the ground
        // plus its own flight height, the same lift its Entry gets.
        flyHeight: flying ? lift(def?.moveHeight ?? 0) : 0,
        sightDay: bornSight(def).day,
        sightNight: bornSight(def).night,
        hp: def?.hitPoints || 100,
        maxHp: def?.hitPoints || 100,
        mana: 0,
        maxMana: 0,
        armor: def?.armor ?? 0,
        armorType: def?.armorType ?? ArmorType.Unknown,
        weapons: [],
        castPoint: 0, // neutral-passive structures never cast
        castBackswing: 0,
        worker: null,
        depotGold: false,
        depotLumber: false,
      },
      building,
      {
        // Neutral shops/labs/merchants/taverns carry "Invulnerable (Neutral)" (Avul) in
        // their abilList — permanently immune + untargetable (issue #26).
        baseInvulnerable: !!def?.abilities.includes("Avul"),
        // …and the rest of that abilList is what a fountain IS. `Avul` was the only entry
        // ever read here, so a Fountain of Health arrived with an empty ability list and
        // stood there as scenery: its `ACnr` (and the Fountain of Mana's `ANre`) are plain
        // regeneration auras — `Units\UnitAbilities.slk` gives it `Avul,ACnr` and nothing
        // else — and an aura a unit does not carry is an aura nothing applies. Same builder
        // every other unit's abilities come from, so a neutral building is no longer the one
        // seeding path that silently drops them.
        abilities: def ? this.buildInitialAbilities(def) : [],
      },
    );
    u.neutralPassive = true;
    if (isBuilding) this.adoptPlacedFootprint(simId, loc[0], loc[1]); // its collision dies with it
    const entry: Entry = {
      simId,
      unit,
      anims: this.animSetFor(simId, unit.instance.model.sequences, def?.animProps),
      altModel: false, // the form baseline, stated — see the note on the creep seed above
      // A static neutral keeps its map-placed Z (tick() does not drive it); a mobile one is
      // drawn like any unit, so it needs the same flight lift its sim unit carries.
      moveHeight: isBuilding ? 0 : lift(def?.moveHeight ?? 0),
      floats: def?.moveType === MoveType.Float,
      footHalfW: 0, // neutral-passive buildings keep their map-placed Z (not driven here)
      footHalfH: 0,
      selRadius: (def?.selScale || 1) * SEL_RADIUS_PER_SCALE,
      typeId: def?.id ?? unit.row?.string("unitid") ?? "",
      race: def?.race ?? "",
      name: def?.name ?? unit.row?.string("unitid") ?? "Neutral",
      foodUsed: 0,
      foodMade: 0,
      isHero: false,
      level: 0,
      modelPath: def?.model ?? "",
      baseScale: def?.modelScale || 1,
      curScale: def?.modelScale || 1,
      ...findBirthFields(unit.instance.model.sequences, def?.animProps),
      hidden: false,
      inMine: false,
      insideBuild: false,
      inBurrow: false,
      devoured: false,
      scriptHidden: false,
      ghosted: false,
      frozen: false,
      curSeq: -1,
      animWalkSpeed: def?.animWalkSpeed ?? 0,
      animRunSpeed: def?.animRunSpeed ?? 0,
      timeScale: 1,
      curRate: 1,
      lastSwingSeq: -1,
      followLeft: -1,
      lastChopSeq: -1,
      workBlowT: -1,
      workBlowPeriod: 0,
      castAnimT: 0,
        castAnimSticky: false,
        castAnimHeld: false,
      moveEma: 1,
      prevDrawnX: NaN,
      prevDrawnY: NaN,
    };
    this.entries.push(entry);
    this.byId.set(simId, entry);
    // Same borrowed-body tint as a creep's (see trySeed): the viewer painted it with the .doo's
    // player number, and a shop's is 15 — a live slot's colour, never the neutral swatch.
    unit.instance.setTeamColor?.(this.unitColor(u.owner));
  }

  /**
   * The placed units the RENDERER will never deliver, seeded straight from the .doo.
   *
   * `trySeed` adopts what the viewer hands it, and the viewer only builds a widget for a unit
   * whose MODEL loaded (`loadUnitsAndItems`: `this.load(path).then(model => { if (model) … })`).
   * A type with no model therefore never arrives — and that is not an edge case, it is WC3's
   * DUMMY UNIT: clear "Art - Model File" in the object editor and you get an invisible unit
   * that still holds its ground, its sight and its abilities (see `normModel`). Extreme Candy
   * War's opening cinematic is built on exactly two of them, `hrdh` "Dummy Cinematic Vision
   * Horde" and `njks` "Dummy Cinematic Vision Alliance" — one placed in the shot per team, and
   * removed the moment the cinematic ends. They are the ONLY thing lifting the fog there (the
   * map's script reveals nothing, and re-MASKS the area afterwards, which is the proof it was
   * uncovered), so without them the whole intro played black.
   *
   * Only a type with no model at all qualifies. Art we merely failed to find is a broken asset
   * and stays dropped, so it still looks broken instead of quietly becoming an invisible unit.
   *
   * Called once adoption has settled (`waitForMapUnits`) — before then, "unclaimed" only means
   * "still streaming".
   */
  seedModellessPlaced(modelExists: (path: string) => boolean = () => true): number {
    let seeded = 0;
    for (const p of this.placed.unclaimedPlaced()) {
      const def = this.registry.get(p.typeId);
      // "No model" is also a model FILE that is not there: pointing Art - Model File at a path
      // that does not exist ("NONE.mdx", "Whatever.mdx") is the community's standard way to
      // make an invisible dummy, and the unit still works (hiveworkshop 165420). The viewer
      // cannot deliver such a unit — it has nothing to load — so it is seeded here or lost:
      // Test of Balance's four `umdl=none` Dummies, carrying the player's starting items.
      if (!def || (def.model && modelExists(def.model))) continue;
      // Owner by the same three-way split trySeed uses; a dummy has no aggro post, no drop
      // table and no footprint to inherit, so `addSimUnit` alone is the whole seed.
      const seed = this.placed.playerSeedAt(p.x, p.y);
      const owner = seed ? seed.owner : this.placed.isNeutralPassiveAt(p.x, p.y) ? NEUTRAL_PASSIVE_OWNER : -1;
      const team = seed ? seed.team : this.placed.isNeutralPassiveAt(p.x, p.y) ? NEUTRAL_PASSIVE_TEAM : -1;
      this.addSimUnit(def, p.x, p.y, p.facing, owner, team, 0, this.placed.reserveIdAt(p.x, p.y, def.id));
      seeded++;
    }
    return seeded;
  }

  /** Adopt a pre-placed PLAYER unit (custom map) as an OWNED, simulated unit by
   *  reusing the viewer's already-rendered .doo instance — the same instance-reuse
   *  trySeed does for creeps, but owned instead of neutral. This is what lifts the
   *  fog over the local player's own units and makes them selectable (issue #33).
   *  addUnit builds the full sim unit (buildings included) from the instance; we
   *  hand its fog visibility to the RTS so the static-widget pass doesn't fight it. */
  private seedPlayerUnit(unit: MapUnit, def: UnitDef, loc: Float32Array, owner: number, team: number): void {
    const facing = quatToZ(unit.instance.localRotation);
    // addSimUnit + attachInstance rather than addUnit, because addUnit's `reservedId` means
    // "the sim unit already exists, just give it a body" (the JASS CreateUnit path) and
    // returns -1 when it doesn't. A pre-placed unit needs its reserved id at CREATION.
    const simId = this.addSimUnit(def, loc[0], loc[1], facing, owner, team, 0, this.placed.reserveIdAt(loc[0], loc[1], def.id));
    this.attachInstance(simId, unit.instance, def);
    this.sim.noteGained(simId); // the score screen's Units/Buildings Produced (sim/matchStats.ts)
    // A pre-placed BUILDING takes ownership of the footprint the map loader stamped for
    // it, so levelling it reopens the ground — WarChasers' gnoll huts are exactly this.
    if (def.isBuilding) this.adoptPlacedFootprint(simId, loc[0], loc[1]);
    // The .doo instance is a viewer WIDGET (still in map.units), so mdx-m3-viewer's
    // Widget.update() keeps auto-playing its Stand clip. We suppress that by writing
    // `state = WidgetState.WALK` on the SAME widget object the viewer iterates — but
    // addUnit made a fresh {instance,state} wrapper, so the write landed on the wrong
    // object and walk/attack/death never stuck (the viewer re-stood it every frame).
    // Point the entry at the ORIGINAL map.units widget (exactly how the creep seed
    // works) so our state writes reach the viewer's copy. Without this, adopted units
    // are frozen in Stand and never loop their walk (regression from issue #33).
    const e = this.byId.get(simId);
    if (e) e.unit = unit;
    this.seededInstances.add(unit.instance); // RTS now drives this unit's fog visibility
  }

  /**
   * Adopt a pre-placed Neutral Hostile unit that does not walk — a STRUCTURE on the creep slot
   * (Human03's Grain Warehouse and Infected Granary, a murloc hut, a gnoll tower) or anything
   * else the map stood there immobile — as a full sim unit of the creep player's.
   *
   * It is built exactly as a placed PLAYER building is (`seedPlayerUnit`: `addSimUnit` with its
   * reserved id, then the viewer's own widget as its body and the map loader's footprint as
   * its collision), and made a creep exactly as a script's `CreateUnit(Player(
   * PLAYER_NEUTRAL_AGGRESSIVE), …)` makes one (`createScriptUnit`) — so the same structure is
   * the same unit whichever of the two doors the map put it through. Only the .doo carries the
   * editor's per-unit acquisition and drop table, so those are read here as `trySeed` reads
   * them for a walking creep.
   */
  private seedHostileStatic(unit: MapUnit, def: UnitDef, loc: Float32Array): void {
    const facing = quatToZ(unit.instance.localRotation);
    const simId = this.addSimUnit(def, loc[0], loc[1], facing, NEUTRAL_HOSTILE_OWNER, NEUTRAL_HOSTILE_TEAM, 0, this.placed.reserveIdAt(loc[0], loc[1], def.id));
    this.attachInstance(simId, unit.instance, def);
    if (def.isBuilding) this.adoptPlacedFootprint(simId, loc[0], loc[1]); // its collision dies with it
    // The ORIGINAL map.units widget, so our animation state reaches the copy the viewer
    // iterates (see seedPlayerUnit).
    const e = this.byId.get(simId);
    if (e) e.unit = unit;
    this.seededInstances.add(unit.instance); // RTS drives its fog visibility
    const su = this.sim.units.get(simId);
    if (su) {
      this.makeCreep(su, def);
      const aggro = this.placed.creepAggroAt(loc[0], loc[1]);
      if (aggro > 0) su.aggroRange = aggro;
      else if (aggro === -2) su.aggroRange = CREEP_CAMP_ACQUIRE_RANGE;
      su.campGuard = aggro === -2;
    }
    this.sim.setUnitDrops(simId, this.placed.creepDropsAt(loc[0], loc[1])); // scatter loot on death
    // The body was tinted with the .doo's player number, 12 (see trySeed's creep branch).
    unit.instance.setTeamColor?.(this.unitColor(NEUTRAL_HOSTILE_OWNER));
  }

  /** What makes a unit of the creep slot a CREEP: it holds the ground it stands on, leashes
   *  back to it after a chase and dozes at night if its type sleeps — and it joins (or makes)
   *  a camp. Shared by the script's `CreateUnit` on Neutral Hostile and the placed structures
   *  `seedHostileStatic` adopts. */
  private makeCreep(su: SimUnit, def: UnitDef): void {
    su.isCreep = true;
    // The post is where it ACTUALLY STANDS, not where it was asked to stand: `SimWorld.add`
    // settles a new unit onto a clear spot, and every guard test measures from this point —
    // `atHome` (which is what lets it doze at night, CREEP_HOME_EPS 64), the leash, and camp
    // membership. Taking the requested position instead leaves a creep permanently "away
    // from its post" by however far it was nudged, which reads as a camp that never sleeps
    // and keeps trying to walk home.
    su.guardX = su.x;
    su.guardY = su.y;
    su.guardFacing = su.facing;
    su.aggroRange = su.weapon?.acquire ?? def.acquireRange ?? 0;
    su.canSleep = def.canSleep;
    // …and it is a camp, or part of one, like any other creep (CreepCamps.arrived).
    this.creepCampView.arrived();
  }

  /** Add a freshly-spawned unit (instance already attached to the scene) — used
   *  by melee init to place each race's starting units. Returns the sim id. */
  /** Reserve a sim id up front — for the async spawn path (a script CreateUnit must
   *  hand JASS a unit handle synchronously, but the render instance loads later). The
   *  reserved id is later passed to addUnit so both refer to the same unit. */
  reserveUnitId(): number {
    return this.placed.nextUnitId();
  }

  addUnit(instance: Instance, def: UnitDef, x: number, y: number, facing: number, owner = 0, team = 0, constructionTime = 0, reservedId?: number): number {
    // A reserved id means the script-spawn path already created the SIM unit (JASS
    // CreateUnit is synchronous — the trigger may level/order/move the unit the very next
    // statement); we're only here to give it its body, now that the model has loaded. If
    // that unit is already GONE (a trigger that RemoveUnit'd it while the model was still
    // streaming), there is nothing to attach to — report -1 so the caller drops the model.
    if (reservedId !== undefined) {
      if (!this.sim.units.has(reservedId)) return -1;
      this.attachInstance(reservedId, instance, def);
      return reservedId;
    }
    const simId = this.addSimUnit(def, x, y, facing, owner, team, constructionTime);
    this.attachInstance(simId, instance, def);
    return simId;
  }

  /** Create the SIM unit alone — no model. The JASS `CreateUnit` path: the script needs a
   *  live unit *now* (it may immediately add abilities, set its level, or order it about),
   *  but the model streams in async. `attachInstance` gives it a body when it arrives; the
   *  render loop syncs its position from the sim, so it simply appears where it has got to. */
  addSimUnit(def: UnitDef, x: number, y: number, facing: number, owner = 0, team = 0, constructionTime = 0, reservedId?: number): number {
    const simId = reservedId ?? this.placed.nextUnitId();
    // A COMPUTER player's unit holds the ground it is put on until something commands it —
    // the leash half of the guard behaviour (SimUnit.guarding). Applied HERE rather than at
    // the .doo adoption, because a campaign map does not place its cast in war3mapUnits.doo:
    // it writes `CreateUnit` calls into `CreateAllUnits()`, so Illidan and every one of his
    // Naga arrive through the script path. A human's units never get it — yours go where you
    // send them and stay there — and the flag is cleared the moment anything orders the unit.
    const guarding = this.aiPlayers.has(owner) && !def.isBuilding;
    // The type's innate abilities as the two data-driven rules below want them: the BASE code
    // (a map's `A000` cloned from `Ahar` is still `Ahar`) plus the rank-1 Data columns.
    const innate = def.abilities.map((id) => {
      const a = this.abilities.get(id);
      return { id, code: a?.code ?? id, data: a?.levelData[0]?.data ?? [] };
    });
    // A worker is whatever CARRIES a harvest ability, not one of five known ids — see
    // workerProfileFor. The map's own builder is a Peasant with `Ahar` and a custom `Builds`
    // list, and without this it had no worker state, so no Build button and no gathering.
    // A unit with a `Builds` list and no harvest row is a builder all the same (BUILDER_ONLY).
    const profile = workerProfileFor(def.id, innate.map((a) => a.code)) ?? (this.tech.builds(def.id).length ? BUILDER_ONLY : null);
    // …and a depot is whatever carries `Artn` ("Return Resources"), whose two Data columns ARE
    // these two flags — so a custom map's own Town Hall takes gold, and the War Mill and the
    // Graveyard take lumber. See depotRoleFor.
    const depot = depotRoleFor(def.classification, innate);
    // baseLumberCapacity is the pre-upgrade load; Improved Lumber Harvesting raises the live
    // `lumberCapacity` off it each tick (recomputeStats), so the profile stays the baseline.
    // …and the RATES come off the row this unit was handed, not off the profile's own alias —
    // one base code, three rate cards (harvestAbilityOf). The Goblin Shredder is the whole of
    // this: `ngir`'s abilList is `Ahr3`, which is `Ahrl` with ten lumber a swing and a 200 load.
    const worker: WorkerState | null = profile
      ? { ...profile, harvestAbility: harvestAbilityOf(innate) ?? profile.harvestAbility, baseLumberCapacity: profile.lumberCapacity, carryGold: 0, carryLumber: 0 }
      : null;
    // Structures get building state (construction + a training queue); rally
    // point defaults to just south of the building.
    const building: BuildingState | null = def.isBuilding
      ? { constructionLeft: constructionTime, buildTimeTotal: constructionTime || 1, builderIds: [], goldCost: def.goldCost, lumberCost: def.lumberCost, queue: [], rallyX: x, rallyY: y - 200, rallyKind: "none", rallyTargetId: 0, producesUnits: this.tech.producesUnits(def.id) || carriesRally(def.abilities, this.abilities) }
      : null;
    // A hero is born with a given name drawn from its `Propernames` list (the
    // Demon Hunter's "Painkiller", the Paladin's "Uther"-alikes) — the info panel
    // shows it above the XP bar, with "Level N Demon Hunter" inside the bar.
    const hero: HeroInit | undefined = def.isHero
      // The draw comes off the SIM's seeded stream, not Math.random: properName is written
      // into sim state and shown to every player, so two machines watching the same match
      // must name the hero the same thing.
      ? { properName: def.properNames.length ? def.properNames[Math.floor(this.sim.random() * def.properNames.length)] : "", level: Math.max(1, def.level), str: def.strength, agi: def.agility, int: def.intelligence, strPerLevel: def.strPerLevel, agiPerLevel: def.agiPerLevel, intPerLevel: def.intPerLevel, primaryAttr: def.primaryAttr }
      : undefined;
    this.sim.add(
      {
        id: simId,
        owner,
        team,
        race: def.race,
        typeId: def.id,
        x,
        y,
        facing,
        speed: def.speed,
        turnRate: def.turnRate,
        radius: def.collision || 16,
        flying: def.moveType === MoveType.Fly,
        flyHeight: lift(def.moveHeight), // same lift as the Entry, so missiles match the model's altitude
        sightDay: bornSight(def).day,
        sightNight: bornSight(def).night,
        hp: constructionTime > 0 ? (def.hitPoints || 100) * BUILD_START_HP_FRAC : def.hitPoints || 100,
        maxHp: def.hitPoints || 100,
        // Mana it is BORN with, not its pool: UnitBalance's `mana0`, which is short of `manaN`
        // for every caster you have to wait on (a Priest at 75/200, a Moon Well at 100/300).
        // A structure still going up has NONE — the bar itself is withheld until it is
        // finished (recomputeStats), and finishConstruction is where it is filled to `mana0`.
      // `mana0`, and 0 means 0: the Destroyer opens empty against its pool of 400, and so does a
      // map's unit given a pool (`umpm`) and no Initial (`umpi`) — Founders of the North's pigs
      // and sheep are RAISED by filling theirs, and a fallback to the whole pool had them grown
      // the moment they were bought. No stock row leaves it blank beside a pool.
      mana: constructionTime > 0 ? 0 : def.manaStart,
        maxMana: def.mana,
        armor: def.armor,
        armorType: def.armorType,
        weapons: weaponsFromDef(def),
        castPoint: def.castPoint,
        castBackswing: def.castBackswing,
        worker,
        depotGold: depot.gold,
        depotLumber: depot.lumber,
      },
      building,
      // "Invulnerable (Neutral)" (Avul): neutral buildings — goblin merchant, goblin
      // laboratory, mercenary camp, tavern, gold mine, marketplace — carry it in their
      // abilList by default and are permanently immune/untargetable (issue #26).
      // "Peon" classification = a worker: it never auto-acquires a target, so it won't
      // join a fight it wasn't explicitly ordered into (issue #41). Note the Ghoul
      // harvests lumber but is NOT Peon-classified — it fights like any other unit.
      // "Ward" classification = a planted gadget (Serpent/Healing/Sentry Ward, Stasis Trap,
      // …): like a worker, it is the last thing a creep camp turns on (SimUnit.ward).
      { hero, abilities: this.buildInitialAbilities(def), mechanical: def.classification.includes("mechanical"), isPeon: def.classification.includes("peon"), ward: def.classification.includes("ward"), ancient: def.classification.includes("ancient"), level: def.level, baseInvulnerable: def.abilities.includes("Avul"), backpacks: inventoryAbilities(innate) },
    );
    // A structure spawned WITH a build time is a foundation just laid — that's the
    // moment EVENT_(PLAYER_)UNIT_CONSTRUCT_START fires (7.17). A pre-placed/instant
    // building (constructionTime 0) was never "constructed", so it raises nothing.
    if (constructionTime > 0) this.sim.noteConstruct(simId, "start");
    if (guarding) {
      const su = this.sim.units.get(simId);
      if (su) su.guarding = true;
    }
    return simId;
  }

  /**
 * Make an attackable DESTRUCTIBLE a real sim unit — the gate you have to break to get on
 * with the mission.
 *
 * Everything a destructible needs in a fight, a unit already has: a body to stand next to,
 * life to spend, a damage point, a backswing, a death. WC3 agrees at the class level (a
 * destructable and a unit are both CWidgets — docs/reverse-engineering/tinkerworx-repos.md),
 * so this reuses the unit path rather than growing a second combat loop beside it. Three
 * lines are what make it a destructible and not a unit:
 *
 *   • **neutralPassive**, which is exactly WC3's own rule. hostile() is false for a
 *     neutral-passive unit in BOTH directions, so nothing ever AUTO-acquires a gate — units
 *     walk past crates and barricades until you point at one, which is the behaviour — and
 *     it keeps destructibles off the minimap for free.
 *   • **targetKey**, its targType, so a weapon matches it as debris/wall and not as a
 *     structure. Every melee unit in the game already lists debris in Targets Allowed.
 *   • **no body of our own.** The doodad pass already drew it, so the instance handed in is
 *     that same widget, reused exactly as a pre-placed unit's is (see seedPlayerUnit) —
 *     the entry the HUD selects through points at what the viewer is really drawing.
 *
 * The map loader has already stamped its footprint and nothing is stamped here, because the
 * footprint OUTLIVES the sim unit: a dead gate keeps its posts (pathTexDeath). Swapping it
 * is the renderer's job, through the killDestructible path it already had.
 */
  addDestructible(def: UnitDef, x: number, y: number, facing: number, life: number): number {
    const simId = this.addSimUnit(def, x, y, facing, NEUTRAL_PASSIVE_OWNER, NEUTRAL_PASSIVE_TEAM);
    this.destructibleDefs.set(simId, def);
    const u = this.sim.units.get(simId);
    if (u) {
      u.neutralPassive = true;
      u.targetKey = destructibleTargetKey(def);
      // A record the editor placed part-damaged keeps the life it was placed with.
      u.hp = Math.max(1, Math.min(life || u.maxHp, u.maxHp));
    }
    return simId;
  }

  /** Give a destructible its body once the doodad pass has actually built one.
   *
   *  Same late-attach a script-spawned unit gets, and for the same reason: the sim unit has
   *  to exist before the model does. Without a body there is no Entry, and without an Entry
   *  the cursor cannot find it — a gate you can order units onto but cannot CLICK. Ignored
   *  if it already has one. */
  attachDestructibleBody(simId: number, def: UnitDef, instance: Instance): void {
    if (this.byId.has(simId) || !this.sim.units.has(simId)) return;
    this.attachInstance(simId, instance, def);
    // …on LOAN. The instance is the map's own doodad and mapViewer may retire it at any
    // moment — see Entry.borrowedBody, which is what keeps us from drawing over the swap.
    const e = this.byId.get(simId);
    if (e) e.borrowedBody = true;
  }
  /** Give a sim unit its rendered body: the model instance + everything derived from it
   *  (animation set, birth clip, scale). Called the moment the model is ready — the same
   *  frame for the melee/placement paths, a few frames later for a script-spawned unit
   *  (whose sim unit already exists). A second call for the same unit is ignored. */
  private attachInstance(simId: number, instance: Instance, def: UnitDef): void {
    if (this.byId.has(simId)) return;
    // An Ancient is BUILT rooted, so it starts on the alternate (planted) half of its model.
    // Everything else starts on the plain half and only the sim can move it off (a Crypt
    // Fiend that burrows). See animPropsFor / applyFormAnims.
    const alt = this.sim.units.get(simId)?.altModel ?? false;
    const anims = this.animSetFor(simId, instance.model.sequences, animPropsFor(def, alt));
    // Per-unit animation blending: cross-fade between sequences over this unit's
    // own UnitUI `blend` time (0.15s for most WC3 units) so walk↔stand↔attack
    // transitions ease instead of hard-cutting (issue #8).
    instance.setBlendTime?.(this.scriptBlend.get(simId) ?? def.animBlend);
    // The TYPE's own size (UnitUI `modelScale`), stated on the body HERE. A map-placed unit
    // had it — mdx-m3-viewer's w3x `Unit` calls `uniformScale(row.modelScale)` when it builds
    // the .doo instance — but every body WE mint (trained, bought, script-spawned) was handed
    // to the entry with `curScale` already equal to `baseScale`, so the render loop's
    // "re-apply when they differ" never fired and the instance kept the viewer's default 1.
    // A creep-camp Ogre Mauler at its 1.6 stood beside a 1.0 one bought from the Mercenary
    // Camp; every type whose scale is not exactly 1 was wrong the same way.
    instance.setUniformScale(def.modelScale || 1);
    const entry: Entry = {
      simId,
      unit: { instance, state: WidgetState.IDLE },
      anims,
      // A real boolean, not `undefined`: `undefined` means "no baseline yet" to
      // applyFormAnims, which then SWALLOWS the first form change as a baseline — and for
      // everything but an Ancient (built rooted) the first form change is the morph the
      // player just paid for. Stating it here is what lets the transition clip play.
      altModel: alt,
      moveHeight: lift(def.moveHeight),
      floats: def.moveType === MoveType.Float,
      footHalfW: 0, // set by setBuildingFootprint() once the footprint is stamped
      footHalfH: 0,
      selRadius: (def.selScale || 1) * SEL_RADIUS_PER_SCALE,
      typeId: def.id,
      race: def.race,
      name: def.name,
      foodUsed: def.foodUsed,
      foodMade: def.foodMade,
      isHero: def.isHero,
      level: def.level,
      modelPath: def.model,
      baseScale: def.modelScale || 1,
      curScale: def.modelScale || 1,
      // The TYPE's own "Art - Tinting Color" (UnitUI red/green/blue) as the model's base
      // colour, which fog dimming then multiplies — the same channel JASS SetUnitVertexColor
      // writes, so a trigger recolouring the unit later simply replaces this. Stated here
      // rather than left for applyFogTint to sample off the instance, because that samples
      // only ONCE and would bake in whatever the model happened to be wearing.
      baseColor: tintColor(def),
      // Read with the same props as `anims`: an Ancient is built PLANTED, so its construction
      // clip is the alternate half's. TreeOfLife.mdx authors no plain "Birth" at all — only
      // "Birth Alternate" — so with the type's bare props the Tree found nothing and fell back
      // on the scale-up, rising out of the ground as a shrunken finished tree.
      ...findBirthFields(instance.model.sequences, animPropsFor(def, alt)),
      hidden: false,
      inMine: false,
      insideBuild: false,
      inBurrow: false,
      devoured: false,
      scriptHidden: false,
      ghosted: false,
      frozen: false,
      curSeq: -1,
      animWalkSpeed: def?.animWalkSpeed ?? 0,
      animRunSpeed: def?.animRunSpeed ?? 0,
      timeScale: 1,
      curRate: 1,
      lastSwingSeq: -1,
      followLeft: -1,
      lastChopSeq: -1,
      workBlowT: -1,
      workBlowPeriod: 0,
      castAnimT: 0,
        castAnimSticky: false,
        castAnimHeld: false,
      moveEma: 1,
      prevDrawnX: NaN,
      prevDrawnY: NaN,
    };
    this.entries.push(entry);
    this.applyFieldOverrides(entry); // a script's scale / selection / run speed, set before the body loaded
    this.byId.set(simId, entry);
    // A borrowed .doo body arrives tinted with its SLOT; a slot's colour is not its index once
    // `SetPlayerColor` has moved it (see playerColor), and the ally-colour filter paints over
    // both — `unitColor` is the one call every other spawn goes through. A fresh instance from
    // mapViewer.spawnUnit was tinted the same way already, so the write is idempotent there.
    {
      const owned = this.sim.units.get(simId);
      if (owned) instance.setTeamColor?.(this.unitColor(owned.owner, entry.colorOverride));
    }
    if (entry.baseColor) instance.setVertexColor?.(entry.baseColor); // a tinted type, worn now
    this.applyPendingLook(entry); // a script's SetUnitColor / VertexColor / Scale from before the body loaded
    if (anims.stand >= 0) {
      // Play an idle stand on spawn; leave curSeq unset (-1) so the first idle tick starts the
      // fidget cycle (pickSequence → the idle branch rolls the next variant). PlayOnce so a
      // model whose stand has >1 variant ends this clip and hands off; single-variant models get
      // pinned to Loop by that same idle branch.
      instance.setSequence(anims.stand);
      instance.setSequenceLoopMode(SequenceLoopMode.PlayOnce);
      entry.curSeq = -1;
    }
    // …and a script's SetUnitAnimation from before the body loaded, worn AFTER the spawn stand
    // it overrides (see pendingLook). The ice dragon a Bleach vs One Piece hero breathes is a
    // model whose ONLY clip is "Death", told `SetUnitAnimation(u, "death")` on the line after
    // its CreateUnit: dropped, it had nothing to play and was never seen at all.
    const anim = this.pendingAnim.get(simId);
    const queued = this.pendingAnimQueue.get(simId); // read first: setUnitAnimation empties it
    this.pendingAnim.delete(simId);
    this.pendingAnimQueue.delete(simId);
    if (anim !== undefined) this.setUnitAnimation(simId, anim);
    if (queued) for (const q of queued) this.queueUnitAnimation(simId, q);
  }

  /**
   * Re-read every render fact a unit's TYPE decides, on the body it is already wearing.
   *
   * This is the whole of a morph between two types that share ONE model, which is how WC3
   * writes most form pairs: `Nalc`/`Nalm`/`Nal2`/`Nal3` are four unit ids over one
   * HeroGoblinAlchemist.mdx, `ucry`/`ucrm` two over one CryptFiend.mdx. Handing those a new
   * instance (which is what remodel does, and what this used to be part of) throws away the
   * pose mid-play — including the "Morph" transition applyFormAnims has just started — so
   * the Alchemist popped into his ogre with no shuffle between the two.
   *
   * It deliberately leaves the POSE alone (`curSeq`, the swing/chop latches, `altModel`):
   * that is the body's state, not the type's, and the body has not changed.
   */
  retype(simId: number, def: UnitDef, skin: UnitDef | null = null): boolean {
    const entry = this.byId.get(simId);
    if (!entry) return false;
    // A morph is how a unit ENTERS its alternate form (a Crypt Fiend burrowing), so the
    // sequence list has to be read with that form's props or it arrives wearing the plain
    // half — the burrowed Fiend standing above ground.
    //
    // A SKIN (a Hex critter) is the other way round: everything the model decides — its clips,
    // its scale, its tint — is the critter's, and everything the TYPE decides — the name, the
    // food, the selection ring, the flying height — stays the unit's own, because that is all
    // still the same unit underneath.
    const props = skin ? animPropsFor(skin, false) : animPropsFor(def, this.sim.units.get(simId)?.altModel ?? false);
    const seqs = entry.unit.instance.model.sequences;
    entry.anims = this.animSetFor(simId, seqs, props);
    Object.assign(entry, findBirthFields(seqs, props));
    // A form that moved it between the ground and the air: from here on the SIM says how high.
    const was = this.registry.get(entry.typeId);
    if (!skin && was && (was.moveType === MoveType.Fly) !== (def.moveType === MoveType.Fly)) entry.liftFromSim = true;
    const regroup = entry.typeId !== def.id && this.selected.has(simId);
    entry.typeId = def.id;
    // A MORPHED unit is a different sub-group from the ones that did not morph: a Druid of the
    // Claw in Bear Form is an `edcm` beside the `edoc`s, with its own card (Roar, Rejuvenation
    // are the caster's; the bear has none of them), its own icon cell and its own Tab stop —
    // every form pair in the game (Talon/Storm Crow, burrowed Crypt Fiend, Destroyer, Militia)
    // the same. Grouping is by type (groupKeyOf), so the type change alone splits the group;
    // what has to follow it is the FOCUS — the focused key still named the old type, so the
    // highlighted cells and the card the primary was showing disagreed about which half of the
    // selection an order goes to. A unit that morphed while it was the primary takes the focus
    // with it into its new form (it was what the player was looking at); otherwise the focus
    // stays on the group it was on, if any of that group is left.
    if (regroup) {
      if (this.primary === simId) this.focusedKey = this.groupKeyOf(simId);
      this.refocus(this.focusedKey);
    }
    entry.race = def.race;
    entry.name = def.name;
    entry.foodUsed = def.foodUsed;
    entry.foodMade = def.foodMade;
    entry.level = def.level;
    entry.modelPath = def.model;
    entry.skinPath = skin ? skin.model : "";
    entry.baseScale = (skin ?? def).modelScale || 1;
    entry.curScale = (skin ?? def).modelScale || 1;
    entry.unit.instance.setUniformScale(entry.baseScale); // a retype onto a shared model keeps the body — resize it (attachInstance's note)
    entry.selRadius = (def.selScale || 1) * SEL_RADIUS_PER_SCALE;
    entry.moveHeight = lift(def.moveHeight);
    entry.floats = def.moveType === MoveType.Float;
    // The new type's tint, STATED rather than left undefined — a morph between two types that
    // share one model (Nalc→Nalm) keeps its instance, so an untinted new type would otherwise
    // fall through to applyFogTint sampling the body, and sample the OLD type's colour (already
    // fog-dimmed) as its base. A retype always knows the answer, so it gives it.
    entry.baseColor = tintColor(skin ?? def) ?? new Float32Array([1, 1, 1, 1]);
    entry.fogTintB = NaN; // …and force the next fog pass to re-emit from it
    entry.unit.instance.setVertexColor?.(entry.baseColor);
    return true;
  }

  /**
   * Take a hexed unit out of its critter skin and put its OWN body back — the one `remodel` kept
   * hidden when the skin went on — in the pose the critter was standing in. Synchronous, with no
   * model to load, which is the whole point: `onDeath` calls it before the Death clip, so a unit
   * killed as a sheep falls as a Footman, and the hex ending alive swaps back in the same frame.
   *
   * False when there is no kept body to use: the unit was never skinned, or it changed TYPE under
   * the hex (the kept body is then the wrong model) — the caller loads the right one instead.
   */
  unskin(simId: number, def: UnitDef): boolean {
    const entry = this.byId.get(simId);
    const own = entry ? this.takeOwnBody(entry) : null;
    if (!entry || !own) return false;
    this.remodel(simId, own.instance, def, null);
    if (!entry.hidden) own.instance.show(); // it was put away hidden; fog still decides
    return true;
  }

  /** The kept body, posed where the critter stands, or null (see `unskin`). Always clears it. */
  private takeOwnBody(e: Entry): { instance: Instance; modelPath: string } | null {
    const own = e.ownBody;
    e.ownBody = undefined;
    if (!own || !e.skinPath || own.modelPath !== e.modelPath) return null;
    own.instance.setLocation(e.unit.instance.localLocation);
    own.instance.setRotation(e.unit.instance.localRotation);
    return own;
  }

  /** Swap a live unit's model + type-derived render facts, keeping the SAME entry — the
   *  Town Hall that just finished becoming a Keep (issue #57). The old instance is dropped
   *  and every field that came from the old UnitDef is re-read from the new one.
   *
   *  Selection survives: the entry (and its simId) is the thing the selection holds, and it
   *  is not replaced. Returns false if the unit vanished while the new model was streaming. */
  remodel(simId: number, instance: Instance, def: UnitDef, skin: UnitDef | null = null): boolean {
    const entry = this.byId.get(simId);
    if (!entry) return false;
    const old = entry.unit.instance;
    // Going INTO a critter skin, the body it replaces is the unit's own: keep it, hidden, for the
    // way back out (`unskin`). A body of its own arriving any other way retires the kept one.
    if (skin && !entry.skinPath) entry.ownBody = { instance: old, modelPath: entry.modelPath };
    else if (!skin) entry.ownBody = undefined;
    old.hide(); // drop the old body
    instance.setBlendTime?.(this.scriptBlend.get(simId) ?? (skin ?? def).animBlend);
    entry.unit = { instance, state: WidgetState.IDLE };
    if (!this.retype(simId, def, skin)) return false;
    entry.altModel = this.sim.units.get(simId)?.altModel ?? false;
    entry.curSeq = -1;
    entry.lastSwingSeq = -1;
    entry.followLeft = -1;
    entry.lastChopSeq = -1;
    entry.workBlowT = -1; // the hammer's clock is the OLD body's clip — re-arm off the new one
    entry.upgradeBirth = undefined; // resolved against the OLD body's sequence list
    if (entry.anims.stand >= 0) {
      instance.setSequence(entry.anims.stand);
      instance.setSequenceLoopMode(SequenceLoopMode.PlayOnce);
    }
    return true;
  }



  // --- JASS render-only unit effects (Phase 7 — issue #33) -------------------
  // Scale, vertex colour, fly-height lift and team colour are pure render state on
  // the Entry (the sim doesn't care), so the mutators live here, not in SimWorld.

  /** Draw the body at its own size, times whatever a Bloodlust has added. */
  private applyScale(e: Entry): void {
    const scale = e.baseScale * bloodScale(e.bloodGrowth);
    if (e.curScale === scale) return;
    e.curScale = scale;
    e.unit.instance.setUniformScale(scale);
  }

  /** JASS SetUnitScale — the model's full-size scale (the render loop re-applies it,
   *  and building-birth scaling layers on top). WC3 uses scaleX uniformly. */
  setUnitScale(simId: number, scale: number): void {
    const e = this.byId.get(simId);
    // ZERO is a size, and means none of it is drawn: DotA puts a truesight dummy inside each of its
    // towers and shrinks it away with SetUnitScale(u, 0, 0, 0) — read as "unset" it stood there as
    // a full-grown seal. Drawn at a thousandth rather than at 0, which has no inverse matrix.
    if (e) e.baseScale = scale > 0 ? scale : scale === 0 ? 0.001 : 1;
    else if (this.sim.units.has(simId)) this.pendingLookFor(simId).scale = scale; // body still loading
  }

  /**
   * The look a SCRIPT gave a unit before its body arrived. A `CreateUnit` makes the sim unit at
   * once and streams the model in afterwards, while the script goes straight on to dress the
   * handle it was given — `SetUnitColor`, `SetUnitVertexColor`, `SetUnitScale`,
   * `SetUnitTimeScale`, `SetUnitAnimation` (pendingAnim) on the very next line — and every
   * one of those used to find no entry and be dropped. Bleach vs One
   * Piece colours its six taverns that way (`SetUnitColor(udg_VF, ConvertPlayerColor(1))`
   * straight after the CreateUnit), and all six stood with the Neutral Passive black roof.
   * Held here per sim id and worn in `attachInstance`, the way `applyFieldOverrides` waits
   * for the body for a script's unit FIELDS.
   */
  private pendingLook = new Map<number, UnitLook>();
  private pendingLookFor(simId: number): UnitLook {
    let p = this.pendingLook.get(simId);
    if (!p) this.pendingLook.set(simId, (p = {}));
    return p;
  }
  /** The clip half of `pendingLook`: a `SetUnitAnimation` waiting for its body. Kept apart
   *  because it is worn last, after attachInstance has put the spawn stand on. */
  private pendingAnim = new Map<number, string>();
  /** …and the `QueueUnitAnimation`s that followed it, in order (queueUnitAnimation). */
  private pendingAnimQueue = new Map<number, string[]>();
  /** Wear (and forget) whatever `pendingLook` holds for this body — attachInstance's call. */
  private applyPendingLook(e: Entry): void {
    const p = this.pendingLook.get(e.simId);
    if (!p) return;
    this.pendingLook.delete(e.simId);
    if (p.scale !== undefined) this.setUnitScale(e.simId, p.scale);
    if (p.vertex) this.setUnitVertexColor(e.simId, ...p.vertex);
    if (p.color !== undefined) this.setUnitTeamColor(e.simId, p.color);
    if (p.timeScale !== undefined) this.setUnitTimeScale(e.simId, p.timeScale);
    this.wearLift(e.simId, p);
  }
  /** The render half of a script's per-unit FIELDS (`BlzSetUnitRealField` — SimWorld.setUnitField
   *  keeps the values): the model scale, the selection circle and the run-animation speed. Asked
   *  when a body arrives, because a script sets these on the line after CreateUnit, while the
   *  model is still loading, and again by the scene's writer each time one changes. */
  applyFieldOverrides(entryOrId: Entry | number): void {
    const e = typeof entryOrId === "number" ? this.byId.get(entryOrId) : entryOrId;
    const o = e ? this.sim.units.get(e.simId)?.fieldOverrides : undefined;
    if (!e || !o) return;
    if (o.scalingValue !== undefined) e.baseScale = o.scalingValue > 0 ? o.scalingValue : 1;
    if (o.selectionScale !== undefined) e.selRadius = (o.selectionScale || 1) * SEL_RADIUS_PER_SCALE;
    if (o.animationRunSpeed !== undefined) e.animRunSpeed = o.animationRunSpeed;
  }

  /** JASS SetUnitVertexColor — the model's own tint (0–1), which fog dimming then
   *  multiplies. Reset fogTintB so applyFogTint re-emits with the new base. */
  setUnitVertexColor(simId: number, r: number, g: number, b: number, a: number): void {
    const e = this.byId.get(simId);
    if (!e) {
      if (this.sim.units.has(simId)) this.pendingLookFor(simId).vertex = [r, g, b, a]; // body still loading
      return;
    }
    e.baseColor = new Float32Array([r, g, b, a]);
    e.fogTintB = NaN; // force applyFogTint to re-apply next frame
    e.unit.instance.setVertexColor?.([r, g, b, a]);
  }
  /** JASS SetUnitFlyHeight (render half) — the Z lift the render loop adds; the sim
   *  altitude is set alongside in SimWorld.setUnitFlyHeight. */
  setUnitFlyHeight(simId: number, height: number, rate = 0): void {
    const e = this.byId.get(simId);
    if (!e) {
      if (!this.sim.units.has(simId)) return;
      const p = this.pendingLookFor(simId); // body still loading
      if (rate > 0 && Number.isFinite(rate)) p.liftFromSim = true;
      else p.lift = height > 0 ? height : 0;
      return;
    }
    // With a RATE the height is travelled, not written: the sim flies it (its `altitudeShift`)
    // and the model follows the sim from here on, as it does for a morph (Entry.liftFromSim).
    if (rate > 0 && Number.isFinite(rate)) e.liftFromSim = true;
    else e.moveHeight = height > 0 ? height : 0;
  }
  /** JASS SetUnitTimeScale — a trigger override on the model's animation playback rate.
   *  It does not replace the engine's own attack/walk re-rating but multiplies on top of
   *  it (UI\TriggerStrings "Change Unit Animation Speed"), so a unit scaled to 2x still
   *  speeds its walk cycle up with a Bloodlust. Applied by setAnimRate. */
  setUnitTimeScale(simId: number, scale: number): void {
    const e = this.byId.get(simId);
    if (!e) {
      if (this.sim.units.has(simId)) this.pendingLookFor(simId).timeScale = scale; // body still loading
      return;
    }
    e.timeScale = scale;
    e.curRate = NaN; // force setAnimRate to re-apply against the new override next tick
  }
  /** JASS SetUnitColor / SetUnitOwner's changeColor — re-tint the team-coloured
   *  model parts to a player-colour index (our slot doubles as the colour).
   *
   *  Remembered on the entry, not just applied: the Ally Color Mode filter paints over every
   *  body while it is on, and the colour this unit goes back to when it comes off is this one
   *  rather than its owner's (see `unitColor`). */
  setUnitTeamColor(simId: number, colorIndex: number): void {
    const e = this.byId.get(simId);
    if (!e) {
      if (this.sim.units.has(simId)) this.pendingLookFor(simId).color = colorIndex; // body still loading
      return;
    }
    e.colorOverride = colorIndex;
    const u = this.sim.units.get(simId);
    e.unit.instance.setTeamColor?.(u ? this.unitColor(u.owner, colorIndex) : colorIndex);
  }
  /** JASS SetUnitAnimation / ResetUnitAnimation (7.17) — play the clip whose sequence
   *  name matches `animation` ("attack", "stand victory", "birth"; "" resets to the
   *  unit's stand). WC3 matches on the model's own sequence names, so this is a name
   *  test over `anims.seqNames`, not a fixed table. The clip is held like a cast
   *  animation so the idle picker doesn't stomp it on the next frame. */
  /**
   * JASS AddUnitAnimationProperties — add (or take back) an animation TAG on one unit
   * (unitAnims.scriptAnimTags says what a tag does to its clips). Presentation, like
   * SetUnitAnimation: the tag is the model's business, not the world's.
   *
   * The new set is worn AT ONCE — the stand re-seated, as ResetUnitAnimation does — because a
   * map-placed neutral is not re-posed every frame (the tick skips static neutrals), and that
   * is exactly what Test of Balance tags: its Sacred Pillar, "alternate" between rounds.
   */
  addUnitAnimationProperties(simId: number, props: string, add: boolean): void {
    const tag = props.trim().toLowerCase();
    if (!tag) return;
    const tags = (this.animTags.get(simId) ?? []).filter((t) => t !== tag);
    if (add) tags.push(tag);
    if (tags.length) this.animTags.set(simId, tags);
    else this.animTags.delete(simId);
    const e = this.byId.get(simId);
    const seqs = e?.unit.instance.model?.sequences;
    if (!e || !seqs) return; // no body yet — attachInstance reads the tags when it comes
    const def = this.registry.get(e.typeId);
    e.anims = this.animSetFor(simId, seqs, animPropsFor(def, this.sim.units.get(simId)?.altModel ?? false));
    this.setUnitAnimation(simId, "");
  }

  setUnitAnimation(simId: number, animation: string): void {
    const e = this.byId.get(simId);
    if (!e) {
      if (this.sim.units.has(simId)) this.pendingAnim.set(simId, animation); // body still loading (see pendingLook)
      this.pendingAnimQueue.delete(simId);
      return;
    }
    e.animQueue = undefined; // Set and Reset both start over: what was queued behind the old clip goes with it
    this.playScriptClip(e, animation);
  }

  /**
   * JASS QueueUnitAnimation (common.j `native QueueUnitAnimation takes unit whichUnit, string
   * whichAnimation`; Blizzard.j `QueueUnitAnimationBJ`) — play this clip AFTER the one the unit
   * is showing, not instead of it. The idiom is `SetUnitAnimation(u, "spell")` then
   * `QueueUnitAnimation(u, "stand")`: answered as a second Set, only "stand" was ever seen
   * (issue #297).
   *
   * The queue is the PICTURE's: nothing in the sim may wait on a clip ending (docs/replays.md),
   * so it lives on the render Entry and is advanced where the hold runs out (tick). With
   * nothing held there is nothing to wait for and the clip plays at once. Behind a LOOPING
   * script clip — which by itself never ends — the loop is let finish the pass it is on; no
   * source states that case, so that reading is OURS.
   */
  queueUnitAnimation(simId: number, animation: string): void {
    if (!animation) return;
    const e = this.byId.get(simId);
    if (!e) {
      if (!this.sim.units.has(simId)) return;
      const q = this.pendingAnimQueue.get(simId); // body still loading (see pendingLook)
      if (q) q.push(animation);
      else this.pendingAnimQueue.set(simId, [animation]);
      return;
    }
    if (e.castAnimT <= 0) {
      this.playScriptClip(e, animation);
      return;
    }
    (e.animQueue ??= []).push(animation);
    if (e.castAnimT > SCRIPT_LOOP_HOLD / 2) {
      const inst = e.unit.instance;
      const iv = inst.model?.sequences?.[e.curSeq]?.interval;
      const left = iv && iv.length >= 2 ? (iv[1] - inst.frame) / 1000 : 0;
      e.castAnimT = left > 0 ? left : seqDuration(inst, e.curSeq, CAST_ANIM_HOLD);
    }
  }

  /** The hold on this body has run out: play the next clip a script queued behind it, skipping
   *  names the model has no clip for. False when the queue is empty (the picker takes over). */
  private playQueuedAnim(e: Entry): boolean {
    while (e.animQueue?.length) {
      if (!this.playScriptClip(e, e.animQueue.shift()!)) continue;
      // A looping clip with more queued behind it plays ONE pass, as one queued behind a loop does.
      if (e.animQueue.length && e.castAnimT > SCRIPT_LOOP_HOLD / 2) {
        e.castAnimT = seqDuration(e.unit.instance, e.curSeq, CAST_ANIM_HOLD);
      }
      if (!e.animQueue.length) e.animQueue = undefined;
      return true;
    }
    e.animQueue = undefined;
    return false;
  }

  /**
   * JASS SetUnitAnimationByIndex — the model's Nth sequence, as the MDX lists them. Carried
   * through the same door as a named clip (the hold, the queue reset, the wait for a body still
   * loading), spelled `#<index>` — a form no sequence NAME can take.
   */
  /** `SetUnitBlendTime` — seconds, per unit, held here so a body that arrives later or a morph
   *  keeps the script's number rather than the type's UnitUI `blend` (see `scriptBlendTime`). */
  private readonly scriptBlend = new Map<number, number>();
  /** `SetUnitLookAt` — the bone lock each unit's script asked for (see `updateLookAts`). */
  private readonly scriptLook = new Map<number, { tokens: string[]; targetId: number; ox: number; oy: number; oz: number; inst: Instance | null; node: number }>();

  /**
   * JASS SetUnitBlendTime(u, seconds). The animation CROSS-FADE (the viewer patch's
   * `setBlendTime`, fed otherwise from UnitUI `blend`), which is also how fast a `SetUnitLookAt`
   * bone turns: "A unit's blend time determines how quickly the unit's body parts turn to face a
   * direction" (UI\TriggerStrings.txt, SetUnitBlendTimeBJHint), and jassdoc's "SetUnitLookAt is
   * affected by animation speed and blend time". Blizzard.j sets 0 on a permanent corpse
   * (CreatePermanentCorpseLocBJ) so its decay clip cuts in.
   */
  setUnitBlendTime(simId: number, seconds: number): void {
    const s = Math.max(0, seconds);
    this.scriptBlend.set(simId, s);
    this.byId.get(simId)?.unit.instance.setBlendTime?.(s);
  }

  /**
   * JASS SetUnitLookAt(u, bone, target, ox, oy, oz) — lock one bone to face `target`'s origin
   * plus the offsets "until ResetUnitLookAt is called" (jassdoc). One bone at a time: a second
   * call replaces the first. The bone is chosen from the model by `lookAtBone` (module level).
   */
  setUnitLookAt(simId: number, bone: string, targetId: number, ox: number, oy: number, oz: number): void {
    const tokens = bone.toLowerCase().split(/\s+/).filter(Boolean);
    this.scriptLook.set(simId, { tokens, targetId, ox, oy, oz, inst: null, node: -1 });
  }

  /** JASS ResetUnitLookAt(u) — "Unlocks the bone oriented by SetUnitLookAt, allowing it to move in
   *  accordance to the unit's regular animations" (jassdoc). The bone eases back over the same
   *  blend time it turned in (`on` false; the patch drops the record once it is home). */
  resetUnitLookAt(simId: number): void {
    this.scriptLook.delete(simId);
    const inst = this.byId.get(simId)?.unit.instance;
    if (inst?.ow3LookAt) inst.ow3LookAt.on = false;
  }

  /** Each locked bone's target this frame — the target unit's origin as it is DRAWN plus the
   *  script's offsets ("taken from the target's origin", the Z offset over a Z that "already
   *  factors in the terrain Z", jassdoc) — handed to the patch on the instance. A unit whose body
   *  changed is matched again; a target that is gone lets the bone go. */
  private updateLookAts(): void {
    for (const [simId, look] of this.scriptLook) {
      const e = this.byId.get(simId);
      if (!e) {
        if (!this.sim.units.has(simId)) this.scriptLook.delete(simId);
        continue;
      }
      const inst = e.unit.instance;
      if (look.inst !== inst) {
        look.inst = inst;
        const objects = inst.model.sortedGenericObjects;
        look.node = objects ? lookAtBone(Array.from(objects, (o) => o.name), look.tokens) : -1;
      }
      const t = this.byId.get(look.targetId)?.unit.instance.worldLocation;
      if (look.node < 0 || !t) {
        if (inst.ow3LookAt) inst.ow3LookAt.on = false;
        continue;
      }
      const l = inst.ow3LookAt ?? (inst.ow3LookAt = { node: look.node, x: 0, y: 0, z: 0, on: true });
      l.node = look.node;
      l.x = t[0] + look.ox;
      l.y = t[1] + look.oy;
      l.z = t[2] + look.oz;
      l.on = true;
    }
  }

  setUnitAnimationByIndex(simId: number, index: number): void {
    if (index >= 0) this.setUnitAnimation(simId, `#${Math.floor(index)}`);
  }

  /**
   * JASS SetUnitAnimationWithRarity — the named clip, choosing between a model's common variant
   * and its RARE one (an MDX sequence's `Rarity` > 0: the idle a unit only sometimes plays).
   * RARITY_FREQUENT takes the common one, RARITY_RARE the rare one; a model with only one kind
   * plays what it has. Spelled `~rare~name` / `~freq~name` for the same reason as the index.
   */
  setUnitAnimationWithRarity(simId: number, animation: string, rare: boolean): void {
    if (animation) this.setUnitAnimation(simId, `~${rare ? "rare" : "freq"}~${animation}`);
  }

  /** Which sequence a script's clip spelling names (see the two setters above), or -1. */
  private scriptClipSeq(e: Entry, animation: string): number {
    const seqs = e.unit.instance.model?.sequences as Array<{ rarity?: number }> | undefined;
    const byIndex = /^#(\d+)$/.exec(animation);
    if (byIndex) return seqs && seqs[+byIndex[1]] ? +byIndex[1] : -1;
    const byRarity = /^~(rare|freq)~(.*)$/.exec(animation);
    // A named clip may exist several times (Stand, Stand - 2): take the first match…
    const want = (byRarity ? byRarity[2] : animation).toLowerCase();
    // A swim clip only when the script ASKED for one by name ("stand swim"): "spell" on a Myrmidon
    // means its "Spell", not the "Spell Swim" listed before it (`isSwimClip`).
    const swimOk = isSwimClip(want);
    const first = e.anims.seqNames.findIndex((n) => n.toLowerCase().startsWith(want) && (swimOk || !isSwimClip(n)));
    if (!byRarity || first < 0) return first;
    // …or, asked for a rarity, the first match of that kind.
    const rare = byRarity[1] === "rare";
    const pick = e.anims.seqNames.findIndex((n, i) => n.toLowerCase().startsWith(want) && (swimOk || !isSwimClip(n)) && ((seqs?.[i]?.rarity ?? 0) > 0) === rare);
    return pick >= 0 ? pick : first;
  }

  /** `BlzGetUnitAnimationDuration` / `…ByIndex` — seconds of one clip of this unit's model: the
   *  first whose name starts with `animation`, or the sequence at that index. 0 for a unit with
   *  no body yet or a model with no such clip. */
  unitAnimationDuration(simId: number, animation: string | number): number {
    const e = this.byId.get(simId);
    if (!e) return 0;
    const seq = this.scriptClipSeq(e, typeof animation === "number" ? `#${Math.max(0, Math.floor(animation))}` : animation);
    const iv = (e.unit.instance.model?.sequences?.[seq] as { interval?: ArrayLike<number> } | undefined)?.interval;
    return seq >= 0 && iv && iv.length >= 2 ? Math.max(0, (iv[1] - iv[0]) / 1000) : 0;
  }

  /** setUnitAnimation's body, on an entry that exists. True when a clip was put on. */
  private playScriptClip(e: Entry, animation: string): boolean {
    if (!animation) {
      // Reset: back to the idle stand, released to the normal animation picker.
      e.castAnimT = 0;
      e.castAnimSticky = false;
      e.castAnimHeld = false;
      e.unit.state = WidgetState.IDLE;
      if (e.anims.stand >= 0) {
        e.unit.instance.setSequence(e.anims.stand);
        e.unit.instance.setSequenceLoopMode(SequenceLoopMode.Loop);
        e.curSeq = e.anims.stand;
      }
      return false;
    }
    const seq = this.scriptClipSeq(e, animation);
    if (seq < 0) return false; // this model has no such clip — leave it alone (WC3 no-ops too)
    e.unit.instance.setSequence(seq);
    e.unit.instance.setSequenceLoopMode(SequenceLoopMode.ModelDefined);
    e.curSeq = seq;
    e.unit.state = WidgetState.WALK; // hold it against the idle picker
    e.castAnimSticky = false;
    // Held for as long as the unit stands there, whatever its order — the script's clip is not
    // a cast, so the `order === "cast"` half of the hold never applied and the clip lasted ONE
    // frame on anything idle; a unit that WALKS still drops it, as in the game. A dummy whose
    // only clip is "Death" (Bleach vs One Piece's Hyorinmaru dragon) fell straight to no
    // sequence at all and was never drawn.
    e.castAnimHeld = true;
    e.scriptClip = { name: animation, seq };
    // …and a LOOPING clip is held until the unit leaves idle, not for one pass of it. WC3 keeps a
    // script's looping clip going for as long as the unit stands there: Prologue02's bridge
    // cinematic sets its two Peasants to "stand work" (Peasant.mdx: 0.6 s, nonLooping = 0) and
    // they hammer for the whole scene. Timed to the clip's length, ours hammered ONCE and the
    // idle picker stood them back up. A one-shot clip ("attack", "spell") still ends with itself.
    const looping = (e.unit.instance.model?.sequences?.[seq] as { nonLooping?: number } | undefined)?.nonLooping === 0;
    e.castAnimT = looping ? SCRIPT_LOOP_HOLD : seqDuration(e.unit.instance, seq, CAST_ANIM_HOLD);
    return true;
  }

  /** Record a building's footprint half-extents (WORLD units) so the render loop seats
   *  it on the tallest terrain its footprint touches rather than its centre height —
   *  otherwise a structure on a small hill/slope clips into the ground (issue #15).
   *  Called by the spawner once the footprint is known. */
  setBuildingFootprint(simId: number, halfW: number, halfH: number): void {
    const e = this.byId.get(simId);
    if (!e) return;
    e.footHalfW = halfW;
    e.footHalfH = halfH;
  }

  /** The ability list a unit spawns with. Innate abilities we implement (Priest
   *  Heal, Sorceress Slow, …) start at rank 1; a hero's learnable abilities are
   *  present at rank 0 (spent up with skill points as it levels). Abilities whose
   *  base `code` we don't handle are dropped so they never make a dead button. */
  private buildInitialAbilities(def: UnitDef): SimAbility[] {
    const out: SimAbility[] = [];
    for (const id of def.abilities) {
      const a = this.abilities.get(id);
      if (!a || !KNOWN_ABILITIES[a.code]) continue; // skip inventory/other passives
      out.push({ id, code: a.code, level: 1, cooldownLeft: 0, autocastOn: autoArmed(def, id, a.code) });
    }
    for (const id of def.heroAbilities) {
      const a = this.abilities.get(id);
      if (!a || !KNOWN_ABILITIES[a.code]) continue; // only slots we can actually cast/apply
      out.push({ id, code: a.code, level: 0, cooldownLeft: 0, autocastOn: false });
    }
    return out;
  }

  /**
   * The world does not MOVE until the map has finished setting itself up.
   *
   * WC3 runs `main()` — CreateAllUnits, InitCustomTriggers, RunInitializationTriggers —
   * to completion before a single frame of play. Ours could not: a custom map has to wait
   * for every pre-placed unit's model to stream in before the script may run (see
   * startCustom), and the sim was stepping the whole time. So for a second or two the map
   * ran with none of its own initialisation applied, and Rise of the Naga lost its mission
   * in that window: its Naga stand over the fishing village's ships all mission and are
   * held off them by one line of init
   *
   *     call SetPlayerAllianceStateBJ( udg_AP4_Naga, udg_AP3_FishingVillage, bj_ALLIANCE_NEUTRAL )
   *
   * which had not run yet. They auto-acquired the ships in the opening ticks, and two ship
   * deaths is a scripted defeat — so the chapter was unwinnable before the player had
   * moved. Seeding still runs (that is what the wait is FOR); only the step is held.
   */
  private worldHeld = false;

  /** Hold the world still (match setup), and let it go once the script has initialised.
   *
   *  Releasing it is also the moment every AI unit's POST is fixed: wherever the map left it
   *  standing, unordered, is the ground it holds (see SimUnit.guarding). Done as one sweep
   *  here rather than per-spawn, because a map has several ways to put a unit down — the
   *  `.doo` adoption, a `CreateUnit` in `CreateAllUnits`, a `CreateNUnitsAtLoc` in its init —
   *  and "standing still with no orders when the map finished setting up" is the one
   *  description that covers all of them.
   *
   *  A unit the init already ORDERED is armed too, and that is deliberate rather than sloppy:
   *  the leash only ever acts on an attack the unit picked out for ITSELF (`tickGuardLeash`),
   *  so a commanded move, a scripted attack wave and a patrol are all untouched by it — and
   *  the first thing any of those does when it lands is clear the post anyway. Requiring
   *  "idle" here instead meant the one unit that mattered — Illidan, who the map has doing
   *  something the instant the world starts — was the one unit left off the leash. */
  holdWorld(held: boolean): void {
    this.worldHeld = held;
    if (held) return;
    for (const u of this.sim.units.values()) {
      if (u.guarding || u.isCreep || u.building || u.neutralPassive || u.owner < 0) continue;
      if (!this.aiPlayers.has(u.owner)) continue;
      u.guarding = true;
      u.guardX = u.x;
      u.guardY = u.y;
      u.guardFacing = u.facing;
    }
  }

  /** A player who had the Banshee selected has the body she took (SimWorld.completePossession) —
   *  the real client's, measured: the selection goes with her soul, not to nothing. */
  private passSelection(): void {
    for (const p of this.sim.drainPossessed()) {
      if (p.player !== this.localPlayer || !this.selected.has(p.from) || !this.sim.units.has(p.to)) continue;
      const led = this.primary === p.from;
      this.selected.delete(p.from);
      this.selected.add(p.to);
      if (led) {
        this.primary = p.to;
        this.focusedKey = this.groupKeyOf(p.to);
      }
    }
  }

  /** The units the sim retired since the last look, off the screen: the collapse and the
   *  corpse for a death, the model put away for a removal. Every step does this, and so does
   *  a world held at the start gate (`settleHeld`) — the init's own removals are in here. */
  private retireDrained(): void {
    this.passSelection(); // before the Banshee it passes FROM is dropped, below
    for (const id of this.sim.drainDeaths()) {
      // A body that BURST, or was spent on the one it possessed, leaves nothing to collapse — so a
      // recipient is told nothing either, and its absence puts the model away (onRemove).
      const exploded = this.sim.diedExploded(id);
      const bySpell = this.sim.diedBySpell(id); // it blew itself up: another clip, another sound
      // Hosting a wire: the recipients must be TOLD a unit died — its absence from the next
      // payload alone reads exactly like fog, and fog plays no collapse. Position from the
      // entry's drawn spot (the corpse falls where the model stood); each recipient's filter
      // needs it for the eyes-on-the-spot test.
      if (this.matchLinkIsHost && this.matchLink && !exploded) {
        const loc = this.byId.get(id)?.unit.instance.localLocation;
        const su = this.sim.units.get(id);
        this.wireDeaths.push({ id, x: loc?.[0] ?? su?.x ?? 0, y: loc?.[1] ?? su?.y ?? 0, ...(bySpell ? { spell: true } : {}) });
      }
      this.onDeath(id, exploded, bySpell);
    }
    for (const id of this.sim.drainRemovals()) {
      // A frozen client's applier removes records for two different reasons and says which:
      // a payload-declared DEATH plays the collapse and leaves the corpse; plain absence is
      // fog and retires the model silently. The set is per-payload and idempotent — an id
      // the drain never surfaces (a death in fog we never had a record for) just expires.
      const wired = this.pendingWireDeaths.get(id);
      if (wired) {
        this.pendingWireDeaths.delete(id);
        if (wired.collapse) this.onMineCollapse(id);
        else this.onDeath(id, false, wired.spell);
      }
      else if (this.sim.takeMineCollapse(id)) {
        const loc = this.byId.get(id)?.unit.instance.localLocation;
        if (this.matchLinkIsHost && this.matchLink && loc) this.wireDeaths.push({ id, x: loc[0], y: loc[1], collapse: true });
        this.onMineCollapse(id);
      }
      else this.onRemove(id);
    }
    // Offer every dead structure to the ghost memory BEFORE the fog rebuilds below, so each
    // viewpoint is judged on the sight it had when the building fell rather than on sight it
    // gains this tick. A viewpoint that was watching keeps no image — it saw the collapse.
    for (const u of this.sim.drainDeadStructures()) this.ghosts.noteDestroyed(u, this.viewpoints.viewerSeats());
  }

  /**
   * Everything a step does that is not SIMULATION, for a world held at the start gate
   * (MapViewerScene.holdAtStart): adopt what the renderer has delivered, put away what the
   * map's init REMOVED or killed, light the fog, and draw every model where its unit stands.
   *
   * The script's init runs behind the loading screen, and `MeleeClearExcessUnits` is a page of
   * `RemoveUnit` on the creeps camped by each used start location. The sim dropped them on the
   * spot, but taking a model off the screen is the step's job (`drainRemovals`), and a held
   * world never steps — so the camp stood on the gold mine for the first frames of the match,
   * visibly, until the first tick after the key press put it away. WC3's own init is finished
   * by the time its loading screen lets you in, and so is ours now.
   *
   * No game time passes. The fog's 10 Hz clocks are left alone too — the vision is REBUILT
   * rather than ticked — so the first step after the release is exactly the step it always
   * was, and nothing the sim decides off vision moves by a tick.
   */
  settleHeld(): void {
    this.trySeed(); // the only way a delivered instance becomes a unit, held or not
    this.retireDrained();
    if (this.hovered !== null && !this.byId.has(this.hovered)) this.hovered = null;
    // Rebuilt when the roster changed, not every held frame: "press any key" can sit for as
    // long as the player likes, and nothing moves in a held world but what is adopted.
    if (this.entries.length !== this.settledEntries) {
      this.settledEntries = this.entries.length;
      const rebuilt = this.viewpoints.rebuildAll();
      for (const vp of rebuilt) this.ghosts.forgetSeen(vp.player, vp, (id) => this.sim.units.get(id));
      if (rebuilt.includes(this.local)) this.pruneFogged();
    }
    this.syncEntries(0, 1);
    this.playDeathCries(); // the init has run: nothing is left to take a body back
  }

  /** `entries.length` at the last held settle — see `settleHeld`. */
  private settledEntries = -1;

  /** One sim step of `dt` seconds. `drawSteps` is how many steps the models have not been
   *  synced for, this one included — 0 when another step follows in the same frame and will be
   *  the one drawn (see `syncEntries`). */
  tick(dt: number, drawSteps = 1): void {
    this.trySeed();
    if (this.worldHeld) return; // adoption yes, simulation no — see holdWorld
    if (this.frozenClient) {
      // Option 2 (docs/multiplayer.md, decided): a client's sim never steps. The record
      // store is written by the payload instead — create, update, and REMOVE, absence
      // being "you cannot see it", which is what finally takes the enemy's base out of
      // this process's memory rather than merely off its screen. Everything below the
      // step — the event drains, corpse bookkeeping, vision, the entry sync — runs
      // unchanged against the written records; the drains simply find empty queues.
      const latest = this.matchLink?.latest();
      if (latest && latest !== this.lastApplied) {
        this.applySnapshot(latest); // reads lastApplied for the segment duration — order matters
        this.lastApplied = latest;
      }
      // …and the few clocks that age off records the payload wrote (SimWorld.tickClient).
      this.sim.tickClient(dt);
      // Draw the records between payloads (see `poses`) — the payload wrote where every unit
      // IS, this writes where the frame should DRAW it, a measured delay behind.
      this.tickPoses(dt);
      this.tickClientProjectiles(dt);
    } else {
      // The computer players think BEFORE the step, so an order given this tick is acted on
      // in it rather than a frame late. Only here: this branch is the authority's, and a
      // frozen client must never run a second, divergent copy of the AI (docs/multiplayer.md).
      // Gated on seeding, because until the .doo has settled there are no units to command
      // and no gold mine for `MeleeFindNearestMine` to have found.
      // Sub-phases of `sim`, for the session log (src/dev/perfLog.ts). Dotted, so they are a
      // breakdown of the span they sit inside rather than siblings of it.
      this.thinkAi(dt);
      perfLog.begin("sim.world");
      this.sim.tick(dt);
      perfLog.end("sim.world");
      this.drainSimFx();
    }
    this.tickAfterStep(dt);
    if (drawSteps > 0) this.syncEntries(dt * drawSteps, drawSteps);
  }

  /** The computers' turn before a step (`tick`, and a phone's sliced step). */
  private thinkAi(dt: number): void {
    perfLog.begin("sim.ai");
    this.inAiPhase = true;
    if (this.replayAiInputs) this.replayAiInputs();
    // The Control All cheat stands every computer down (their units are the cheater's to move);
    // Neutral Hostile's camps below keep theirs.
    else if (this.controlAllPlayer !== null) { /* nobody thinks */ }
    else {
      if (this.meleeAi?.active && this.seeded) this.meleeAi.tick(dt);
      if (this.computerPlus?.active && this.seeded) this.computerPlus.tick(dt);
      if (this.candyWar?.active && this.seeded) this.candyWar.tick(dt);
      if (this.warChasers?.active && this.seeded) this.warChasers.tick(dt);
      if (this.grandPrix?.active && this.seeded) this.grandPrix.tick(dt);
      if (this.balance?.active && this.seeded) this.balance.tick(dt);
      if (this.miniDota?.active && this.seeded) this.miniDota.tick(dt);
      if (this.legionTd?.active && this.seeded) this.legionTd.tick(dt);
      if (this.seatDriver && this.seeded) this.seatDriver.tick(dt);
    }
    // A map's OWN AI script (a campaign's `o03_blue.ai`, Monolith's creep players) is part of
    // the MAP, like its triggers: it orders through the same engine hooks they do rather than
    // through `execute`, so a replay could not carry its decisions — it runs on playback as it
    // ran in the match, and what it does pass through `execute` is not recorded (`inScriptAi`).
    // A MELEE computer runs a script too, but the install's: everything it does goes through
    // `execute`, so it is recorded like a person's play (`meleeAi`, above) and does not think on
    // playback — a replay must not depend on which build's `human.ai` the viewer happens to have.
    if (this.scriptAi?.active && this.seeded && this.controlAllPlayer === null) {
      this.inScriptAi = true;
      try {
        this.scriptAi.tick(dt);
      } finally {
        this.inScriptAi = false;
      }
    }
    this.inAiPhase = false;
    // …and the map's own creeps think here too (src/ai/creeps.ts): Neutral Hostile is a
    // player with no seat, and its casting is the same authority-only pass as a computer's.
    if (this.seeded) (this.creepCaster ??= new CreepCaster(this.sim, this.abilities)).tick(dt);
    perfLog.end("sim.ai");
  }

  /** The spell/ability presentation drains after the world's step (`tick`). */
  private drainSimFx(): void {
    perfLog.begin("sim.fx");
    // The spell/ability PRESENTATION drains — ONE consumer of the sim's queues (this),
    // two audiences: this machine's own renderer (via the drainFx* methods the renderer
    // now reads instead of the sim's), and, when hosting a wire, the recipients' payloads
    // (`takeWireFx` → MatchLink's buffer). Splitting here is what lets both see each event
    // exactly once; a frozen client fills the same renderer queues from its payload.
    const fxE = this.sim.drainSpellEffects();
    const fxS = this.sim.drainSpellSplats();
    const fxL = this.sim.drainSpellLightnings();
    const fxLs = this.sim.drainLightningStops();
    const fxCs = this.sim.drainCastStarts();
    const fxCf = this.sim.drainCastFires();
    const fxT = this.sim.drainCombatTexts();
    if (fxE.length) this.fxEffects.push(...fxE);
    if (fxS.length) this.fxSplats.push(...fxS);
    if (fxL.length) this.fxLightnings.push(...fxL);
    if (fxLs.length) this.fxLightningStops.push(...fxLs);
    if (fxCs.length) {
      this.fxCastStarts.push(...fxCs);
      this.disarmOnCast(fxCs);
    }
    if (fxCf.length) this.fxCastFires.push(...fxCf);
    if (fxT.length) this.fxCombatTexts.push(...fxT);
    const fxTh = this.sim.drainTreeHits();
    const fxP = this.sim.drainPowerupPickups();
    const fxM = this.sim.drainMirrorMissiles();
    if (fxTh.length) this.fxTreeHits.push(...fxTh);
    if (fxP.length) this.fxPickups.push(...fxP);
    if (fxM.length) this.fxMirrors.push(...fxM);
    if (this.matchLinkIsHost && this.matchLink && (fxE.length || fxS.length || fxL.length || fxLs.length || fxCs.length || fxCf.length || fxT.length || fxTh.length || fxP.length || fxM.length)) {
      this.wireFx.effects.push(...fxE);
      this.wireFx.splats.push(...fxS);
      this.wireFx.lightnings.push(...fxL);
      this.wireFx.lightningStops.push(...fxLs);
      // Combat text needs no enrichment on the way out: the sim already stamped each one
      // with where it happened, which is both the anchor and the recipients' AoI test.
      this.wireFx.texts.push(...fxT);
      this.wireFx.treeHits.push(...fxTh);
      this.wireFx.mirrors.push(...fxM);
      for (const p of fxP) {
        const u = this.sim.units.get(p.unitId);
        if (u) this.wireFx.pickups.push({ ...p, x: u.x, y: u.y });
      }
      // The wire copy of a cast carries the CASTER's position — the AoI test each
      // recipient's filter runs; the sim's event names only the caster.
      for (const c of fxCs) {
        const u = this.sim.units.get(c.casterId);
        this.wireFx.castStarts.push({ ...c, x: u?.x ?? c.tx, y: u?.y ?? c.ty });
      }
      this.wireFx.castFires.push(...fxCf);
    }
    perfLog.end("sim.fx");
  }

  /** Everything after the world's step but the drawing half: deaths, fog, the link (`tick`). */
  private tickAfterStep(dt: number): void {
    perfLog.begin("sim.deaths");
    // BEFORE deaths — a killed target's entry is still around to read its armour. A client's sim
    // makes none: its noises come in the payload (`applySnapshot`).
    const noises = this.takeNoises();
    this.playNoises(noises);
    if (this.matchLinkIsHost && this.matchLink) this.wireFx.noises.push(...noises);
    // An order the sim accepted and then had to give up on — a transport's Unload All that
    // found only water at the point — is refused LATE, and to its owner alone: the same gold
    // line and error sound an order refused at the click gets (docs/transports.md).
    for (const r of this.sim.drainRefusals()) this.refuseLate(r.owner, r.key);
    // …and so is a queued unit that reached the head of its queue with no food to take: its bar
    // stands at 0 and the player hears why, once per stall (SimWorld.foodStalls).
    for (const st of this.sim.drainFoodStalls()) {
      const err = this.foodRefusal(st.owner, st.need);
      if (err) this.refuseLate(st.owner, err);
    }
    this.retireDrained();
    this.tickCorpses(dt);
    perfLog.end("sim.deaths");
    if (this.hovered !== null && !this.byId.has(this.hovered)) this.hovered = null;
    const hm = this.hoveredMine !== null ? this.sim.mines.get(this.hoveredMine) : undefined;
    if (this.hoveredMine !== null && (!hm || hm.entangledBy)) this.hoveredMine = null; // gone, or covered (minePickAt)
    if (this.hoveredItem !== null && !this.sim.items.has(this.hoveredItem)) this.hoveredItem = null;
    // Fog of war: rebuild the "currently visible" layer a few times a second — WC3
    // refreshes fog periodically, not every frame, and this keeps circle-stamping
    // cheap. The initial accumulator > interval forces a rebuild on the first tick.
    // Every viewpoint keeps its own 10 Hz clock. Only the LOCAL one's rebuild re-prunes the
    // selection, because the selection is this machine's, not the match's.
    perfLog.begin("sim.fog");
    const rebuilt = this.viewpoints.tick(dt);
    // A ghost is forgotten by SIGHT, not by a clock (measured against the real client),
    // and the moment a viewpoint's sight changes is exactly when it rebuilt.
    for (const vp of rebuilt) this.ghosts.forgetSeen(vp.player, vp, (id) => this.sim.units.get(id));
    if (rebuilt.includes(this.local)) {
      this.pruneFogged(); // whatever the new fog swallowed leaves the selection (issue #62)
    }
    perfLog.end("sim.fog");
    perfLog.begin("sim.link");
    this.driveMatchLink(dt);
    // Adopt the newest payload once per tick. On a client this is where "what may I see" stops
    // being a question we answer and becomes one we were answered (`modelHidden`).
    this.snapshot.update(this.matchLink?.latest() ?? null);
    perfLog.end("sim.link");
  }

  /**
   * A PHONE's step in slices (MapViewerScene's sliced step, render/mobilePerf.ts): the same step
   * as `tick(dt, 0)`, with the units' turns spread over the frames before the next one is due —
   * a step of a 200-unit melee is ~7 ms on a phone, more than a frame can spare on top of its
   * drawing. Begin (the computers' turn and the world's pre-pass), then `sliceTick` until it
   * answers true, then `endSlicedTick`. False when the step is not this machine's to run (a held
   * world, a frozen client): the caller steps with `tick` instead.
   */
  beginSlicedTick(dt: number): boolean {
    this.trySeed();
    if (this.worldHeld || this.frozenClient) return false;
    this.thinkAi(dt);
    perfLog.begin("sim.world");
    this.sim.beginSlicedTick(dt);
    perfLog.end("sim.world");
    return true;
  }

  /** Up to `count` more units' turns of the sliced step; true once every unit has had its turn. */
  sliceTick(dt: number, count: number): boolean {
    perfLog.begin("sim.world");
    const done = this.sim.tickUnitSlice(dt, count);
    perfLog.end("sim.world");
    return done;
  }

  /** The rest of the sliced step, once `sliceTick` is done. */
  endSlicedTick(dt: number): void {
    perfLog.begin("sim.world");
    this.sim.tickEnd(dt);
    perfLog.end("sim.world");
    this.drainSimFx();
    this.tickAfterStep(dt);
  }

  /** Drawn between steps: the pose a body was just synced to joins its last three (`lerpPoses`),
   *  the oldest dropping off; `interpolate` draws it on the scene's render clock between them. A
   *  jump further than any walk in one step (a blink, a teleport, a script's SetUnitPosition) is
   *  not glided: all three become the new pose. */
  private lerpTo(e: Entry, facing: number): void {
    const first = !e.lerpPoses;
    const p = (e.lerpPoses ??= [new Float32Array(6), new Float32Array(6), new Float32Array(6)]);
    const old = p[0];
    p[0] = p[1];
    p[1] = p[2];
    p[2] = old;
    old[0] = this.loc[0];
    old[1] = this.loc[1];
    old[2] = this.loc[2];
    old[3] = facing;
    old[4] = this.slope[0];
    old[5] = this.slope[1];
    if (first || Math.hypot(old[0] - p[1][0], old[1] - p[1][1]) > LERP_JUMP) {
      p[0].set(old);
      p[1].set(old);
    }
    const still = p[0][0] === old[0] && p[0][1] === old[1] && p[0][2] === old[2] && p[0][3] === old[3]
      && p[1][0] === old[0] && p[1][1] === old[1] && p[1][2] === old[2] && p[1][3] === old[3];
    if (still) {
      this.lerping.delete(e);
      this.placeLerp(e, 2);
    } else {
      this.lerping.add(e);
      this.placeLerp(e, this.lerpU);
    }
  }

  /** What the floor does under a body that walks: kept with its height (`floorX`), for the same reason. */
  private readSlope(e: Entry, u: RenderUnit): void {
    const def = u.building || u.flying ? undefined : this.registry.get(e.typeId);
    e.maxPitch = (def?.maxPitch ?? 0) * DEG;
    e.maxRoll = (def?.maxRoll ?? 0) * DEG;
    e.slopeX = e.slopeY = 0;
    if (!def || !(e.maxPitch > 0 || e.maxRoll > 0)) return;
    slopeUnder(this.floorSampler, u.x, u.y, def.elevRad, this.slope);
    e.slopeX = this.slope[0];
    e.slopeY = this.slope[1];
  }
  private readonly slope: [number, number] = [0, 0];
  private readonly floorSampler: HeightSampler = (x, y) => this.groundOrDeck(x, y);

  /** Draw a gliding body at `u` along its three poses: 0 the oldest, 1 the middle, 2 the newest. */
  private placeLerp(e: Entry, u: number): void {
    const p = e.lerpPoses!;
    const from = u >= 1 ? p[1] : p[0], to = u >= 1 ? p[2] : p[1];
    const a = u >= 1 ? Math.min(1, u - 1) : Math.max(0, u);
    const x = from[0] + (to[0] - from[0]) * a;
    const y = from[1] + (to[1] - from[1]) * a;
    this.loc[0] = x;
    this.loc[1] = y;
    this.loc[2] = from[2] + (to[2] - from[2]) * a;
    let df = to[3] - from[3];
    if (df > Math.PI) df -= 2 * Math.PI;
    else if (df < -Math.PI) df += 2 * Math.PI;
    leanQuat(this.lerpQuat, from[3] + df * a, from[4] + (to[4] - from[4]) * a, from[5] + (to[5] - from[5]) * a, e.maxPitch ?? 0, e.maxRoll ?? 0);
    placeInstance(e.unit.instance, this.loc, this.lerpQuat);
    e.lerpX = x;
    e.lerpY = y;
    if (e.barSpec) {
      e.barSpec.x = x;
      e.barSpec.y = y;
    }
  }

  /** Where unit `u`'s body is DRAWN this frame, which is between the sim's steps (`interpolate`) —
   *  what everything riding it is placed by: its shadow, art laid on it, a camera following it. */
  drawnX(u: { id: number; x: number }): number {
    return (this.lerpOn ? this.byId.get(u.id)?.lerpX : undefined) ?? u.x;
  }
  drawnY(u: { id: number; y: number }): number {
    return (this.lerpOn ? this.byId.get(u.id)?.lerpY : undefined) ?? u.y;
  }
  /** …the same, for whoever has its entry in hand: a bar, a ring, a tag. */
  private bodyX(e: Entry, u: { x: number }): number {
    return (this.lerpOn ? e.lerpX : undefined) ?? u.x;
  }
  private bodyY(e: Entry, u: { y: number }): number {
    return (this.lerpOn ? e.lerpY : undefined) ?? u.y;
  }

  /** Where along their last three poses the bodies are drawn this frame (0…2; `interpolate`). */
  private lerpU = 2;

  /** Drawn between steps, every frame: draw every gliding body at `u` along its last three step
   *  poses (0 the oldest, 2 the newest) — the scene's render clock (MapViewerScene.lerpAlpha). */
  interpolate(u: number): void {
    this.lerpU = Math.max(0, Math.min(2, u));
    if (!this.lerpOn || !this.lerping.size) return;
    for (const e of this.lerping) {
      if (this.byId.get(e.simId) !== e) {
        this.lerping.delete(e); // dropped since (a death, a remodel)
        continue;
      }
      this.placeLerp(e, this.lerpU);
    }
  }

  /**
   * The drawing half of `drawSteps` steps, owed by a caller that stepped with `tick(dt, 0)` so
   * that something it runs AFTER the world's step lands in the same picture. The scene does
   * that for the MAP SCRIPT, which is pumped after `tick`: a trigger that moves a unit every
   * timer tick (Azeroth Grand Prix's carts, `SetUnitPositionLoc` every 0.05 s) otherwise moved
   * the sim AFTER the models had been placed, so the camera — which follows the SIM position —
   * stood one cell ahead of a cart drawn where it had been, one frame in three: the cart
   * lurched back and forth twenty times a second.
   */
  syncDrawn(dt: number, drawSteps: number): void {
    if (drawSteps > 0 && !this.worldHeld) this.syncEntries(dt * drawSteps, drawSteps);
  }

  private unitsOnScreen = 0;

  /** Are there too many units on screen for each to blend its clips (BLEND_CROWD)? */
  get crowded(): boolean {
    return this.unitsOnScreen > BLEND_CROWD;
  }

  /**
   * The DRAWING half of a step: every model put where its unit stands, every clip picked, the
   * health bars and the hover slab. None of it is simulation — nothing here writes a sim record —
   * so it is owed once per FRAME, not once per step.
   *
   * It used to run inside every step, and a frame that retires several steps draws only the
   * last of them. That is the slow frame's own tax: at 17 fps the fixed timestep runs three or
   * four steps a frame, and a 600-unit Emerald Gardens paid this 2.5 ms pass three or four
   * times over, for one picture — the part of `sim` that grew with the frame time rather than
   * with the world. `dt` is the whole stretch since the last sync (`steps` × the step), so every
   * clock in here (a cast hold, a fade, the hammer) still runs down in game time.
   */
  private syncEntries(frameDt: number, frameSteps: number): void {
    perfLog.begin("sim.entries");
    let onScreen = 0;
    // A phone syncs a body the camera cannot see on every other frame, handing it the time and
    // steps it is owed (render/mobilePerf.ts): nobody watches it move, and every clock below
    // runs on `dt`/`steps`, so it is where it should be the moment it comes into view.
    const half = mobilePerf() ? ++this.syncTurn & 1 : -1;
    const camera = this.host.camera;
    for (const e of this.entries) {
      let dt = frameDt;
      let steps = frameSteps;
      if (half >= 0) {
        const inst = e.unit.instance as { isVisible?(c: unknown): boolean };
        // Off camera: synced every other step — and one standing idle (nothing about it moves)
        // every eighth: most of a big custom map's units, and its body is not in view to change.
        const turn = this.syncTurn;
        let skip = (e.simId & 1) !== half;
        if (!skip && ((e.simId >> 1) & 3) !== ((turn >> 1) & 3)) {
          const su = this.sim.units.get(e.simId);
          skip = !!su && su.order === "idle" && !su.moving;
        }
        if (skip && inst.isVisible && !inst.isVisible(camera)) {
          e.owedDt = (e.owedDt ?? 0) + frameDt;
          e.owedSteps = (e.owedSteps ?? 0) + frameSteps;
          continue;
        }
        if (e.owedSteps) {
          dt += e.owedDt!;
          steps += e.owedSteps;
          e.owedDt = 0;
          e.owedSteps = 0;
        }
      }
      // MOVE_EMA_ALPHA is a per-STEP blend; `steps` of them folded into one keeps the walk clip's
      // smoothing the same length of game time however many steps a frame carries.
      const emaAlpha = steps === 1 ? MOVE_EMA_ALPHA : 1 - (1 - MOVE_EMA_ALPHA) ** steps;
      // The FRAME's record: the local sim on the host and in single-player, the received
      // snapshot on a client (item 10c-2c-2). `undefined` means there is nothing to draw —
      // either the sim dropped the unit between ticks, or this client was never sent it — and
      // both want the same handling: hide the model and leave everything else alone.
      const u = this.frameUnit(e.simId);
      if (u === undefined) {
        // The ghost was FORGOTTEN — this client re-scouted the spot and found empty ground, so
        // the host dropped the image (`forgetSeen`, 6b). The entry outlived its unit only to
        // carry that image, so it goes now. WC3 shows rubble, not a replayed collapse: the
        // player walks back and the building is simply not there.
        if (e.ghosted) {
          this.forgotten.push(e); // retired after the loop — see `forgotten`
          continue;
        }
        if (!e.hidden) {
          e.hidden = true;
          e.unit.instance.hide();
          if (this.hovered === e.simId) this.hovered = null;
        }
        continue;
      }
      // Counted on the way past, off the camera's own answer of last frame: bodies up and about,
      // not the buildings and not the dead.
      if (!u.building && u.hp > 0 && e.unit.instance.ow3OnScreen?.()) onScreen++;
      if (u.isHero) e.unit.instance.ow3KeepBlend = true;
      // How far this unit moved SINCE IT WAS LAST DRAWN — a render fact the walk/stand picker
      // needs (see `prevDrawnX`). Captured before anything can `continue`, then advanced to the
      // position about to be drawn, so every entry's previous stays current whatever branch it
      // takes. NaN on the first frame means "no previous": read the current position so the
      // delta is zero and a freshly spawned unit stands rather than false-triggering a walk.
      const prevX = Number.isNaN(e.prevDrawnX) ? u.x : e.prevDrawnX;
      const prevY = Number.isNaN(e.prevDrawnY) ? u.y : e.prevDrawnY;
      // The swing counter's baseline is the same fact for the attack picker, and it is taken
      // HERE — the first frame this entry sees the unit at all — and never inside the
      // attacking branch. The sim raises `inCombat` and starts the first swing in ONE tick,
      // so "the first frame in combat" already carries that swing's increment: adopting the
      // counter there swallowed the first blow of every freshly trained unit, which stood in
      // its ready stance while the hit landed. Adopted at first sight instead, a unit that
      // was already mid-fight when we began drawing it (a client joining, a remodel) still
      // throws no phantom swing, and a fresh unit's first swing is the first increment we see.
      if (e.lastSwingSeq < 0) e.lastSwingSeq = u.swingSeq;
      e.prevDrawnX = u.x;
      e.prevDrawnY = u.y;
      // A neutral-passive STRUCTURE (shop, tavern, fountain) is drawn where the map put it —
      // the viewer already placed that widget and we only own its fog visibility. So is a
      // DESTRUCTIBLE, whose body is borrowed outright from the doodad pass (Entry.borrowedBody)
      // and whose Z is the doodad's, not the terrain's — drive one from the sim and the crate
      // floats. A mobile neutral is neither: a critter, or a cinematic extra a trigger orders
      // across the graveyard, is drawn from the sim like any other unit (see seedNeutral).
      //
      // "The viewer already placed that widget" is true only of a structure the MAP placed
      // (seedNeutral's `seededInstances`): the viewer's own clock re-rolls ITS stand clip. One a
      // SCRIPT created has no widget behind it, and nothing else picks its next stand — so a
      // shop wearing a UNIT model (DotA's are villagers, a Muradin, a Wisp), whose stand clips
      // are one-shot variants the engine is meant to re-roll, played one and froze on its last
      // frame. Those go through the idle picker below like any other unit.
      if (u.neutralPassive && (e.borrowedBody || (u.building && this.seededInstances.has(e.unit.instance)))) {
        this.applyVisibility(e, u, this.modelHidden(e.simId), dt); // static & viewer-rendered, but fog still hides/reveals it
        // …and fog still STOPS it: a Fountain of Life in explored fog does not pour. The
        // viewer's own clock drives this instance, so this is the one place it is stopped.
        if (u.building && !e.borrowedBody) this.applyFogFreeze(e);
        // Nothing below runs for this body, so a script's QUEUED clip is advanced here: the
        // hold's clock is run only while something waits behind it (queueUnitAnimation).
        if (e.animQueue && (e.castAnimT -= dt) <= 0) this.playQueuedAnim(e);
        continue;
      }
      this.loc[0] = u.x;
      this.loc[1] = u.y;
      if (e.liftFromSim) e.moveHeight = lift(u.flyHeight); // the climb is the sim's — see Entry.liftFromSim
      else if (u.flying && (e.netLift !== undefined || u.flyHeight < e.moveHeight - 0.5)) {
        // A NET has this flyer (Web, or Ensnare on a flyer — SimWorld.netAltitude): the sim
        // alone lowers its height, so the model follows the sim's down and back up, and lets go
        // once it is home again. A script's SetUnitFlyHeight writes both halves at once, so it
        // never reads as a net. `flyHeight` rides every snapshot, so a LAN client sees it too.
        e.netLift ??= e.moveHeight;
        e.moveHeight = lift(u.flyHeight);
        if (u.flyHeight >= e.netLift - 0.5) {
          e.moveHeight = e.netLift;
          e.netLift = undefined;
        }
      }
      // Buildings seat on the tallest terrain their footprint spans (issue #15); mobile
      // units (footHalfW 0) ride the centre-sampled FLOOR + their fly height — the ground, or
      // the deck of a walkable destructible where one is over it, which is what puts a unit
      // ON a bridge rather than in the river under it (`groundOrDeck`).
      // The FLOOR under a body that has not moved is the floor it stood on last frame (FloorCache).
      if (FloorCache.enabled && !e.floats && e.floorEpoch === this.floorEpoch && e.floorX === u.x && e.floorY === u.y && e.floorFoot === e.footHalfW) {
        this.loc[2] = e.floorZ!;
      } else {
        this.loc[2] =
          (e.footHalfW > 0 ? Math.max(this.footMaxHeight(u.x, u.y, e.footHalfW, e.footHalfH), this.walkableAt(u.x, u.y)) : this.groundOrDeck(u.x, u.y));
        e.floorX = u.x;
        e.floorY = u.y;
        e.floorZ = this.loc[2];
        e.floorFoot = e.footHalfW;
        e.floorEpoch = this.floorEpoch;
        this.readSlope(e, u);
      }
      e.swims = this.swimming(e, u);
      const level = u.flying || e.swims || e.floats || u.building;
      this.slope[0] = level ? 0 : e.slopeX ?? 0;
      this.slope[1] = level ? 0 : e.slopeY ?? 0;
      // A flyer rides OVER a wood. The slope is the trees' own; the catching-up is for a tree
      // felled, grown or netted down out of the way under it, which must not drop it in a frame.
      if (u.flying || e.over) {
        const over = u.flying && e.moveHeight > 0 && e.netLift === undefined ? this.flyOver.heightAt(u.x, u.y, this.sim.trees) : 0;
        e.over = e.over === undefined ? over : over + (e.over - over) * Math.exp(-dt * FLY_OVER_CATCH);
        if (e.over < 0.5) e.over = 0;
      }
      if (e.floats || e.swims) this.loc[2] = Math.max(this.loc[2], this.waterAt(u.x, u.y)); // a hull rides the surface, not the sea floor — and so does a swimmer
      this.loc[2] += e.moveHeight + (e.over ?? 0);
      const facing = this.sim.drawnFacing(e.simId);
      if (e.ride) setZQuat(this.quat, facing);
      else leanQuat(this.quat, facing, this.slope[0], this.slope[1], e.maxPitch ?? 0, e.maxRoll ?? 0);
      if (e.ride) this.placeRiding(e, this.loc, this.quat);
      else if (this.lerpOn) this.lerpTo(e, facing);
      else placeInstance(e.unit.instance, this.loc, this.quat);
      e.bloodGrowth = stepBloodGrowth(e.bloodGrowth, u.buffs, dt);
      // A reincarnating unit lies where it fell for the whole Reincarnation Delay (lieDown).
      if (this.lieDown(e, u, dt)) {
        this.applyScale(e);
        continue;
      }
      // Workers inside a gold mine vanish; enemy units vanish in the fog of war.
      this.applyVisibility(e, u, this.modelHidden(e.simId), dt);
      // A building the fog has swallowed is a STILL PICTURE: no construction scrub, no
      // upgrade scrub, no picker — nothing below may write to it until eyes return.
      if (u.building && this.applyFogFreeze(e)) continue;
      // A unit that has changed FORM wears the other half of its model — a rooted Ancient, a
      // burrowed Crypt Fiend. Skipped entirely for the vast majority, which have only one.
      if (u.altModel || e.altModel !== undefined) this.applyFormAnims(e, u, this.registry.get(e.typeId));
      this.applyStanceAnims(e, u);
      // A building under construction: play its own "Birth" animation, scrubbed
      // to the construction progress so it assembles in sync with the timer.
      // Models without a Birth clip stand as they are (below).
      if (u.building && u.building.constructionLeft > 0) {
        // The Birth clip is scrubbed by progress, not played at a rate — but the rate is still
        // the instance's CLOCK, and two things on a scaffold run off it and not off the frame:
        // its particle emitters (a human building's dust and sawdust) and its global-sequence
        // tracks (the `saw` bone). So a HALTED construction — the Peasant walked off — stops
        // the clock outright, the same still picture applyFogFreeze makes, and building again
        // starts it. (BuildingState.stalled; the frame itself is re-pinned either way.)
        // A stopped clock also stops the dust ALREADY in the air — mid-flight, hanging over
        // the site as a frozen cloud — so on the way in it is cleared: the halted scaffold is
        // the bare model, and the dust comes back with the hammering.
        const inst = e.unit.instance;
        if (u.building.stalled && inst.timeScale !== 0) {
          for (const list of [inst.particleEmitters, inst.particleEmitters2, inst.ribbonEmitters]) {
            if (list) for (let i = 0; i < list.length; i++) list[i].clear();
          }
        }
        setAnimRate(e, u.building.stalled ? 0 : 1);
        const prog = this.risen(e, "", 1 - u.building.constructionLeft / u.building.buildTimeTotal);
        if (e.birthSeq >= 0) {
          if (e.curSeq !== e.birthSeq) {
            e.curSeq = e.birthSeq;
            e.unit.state = WidgetState.WALK; // keep mdx-m3-viewer from auto-standing
            e.unit.instance.setSequence(e.birthSeq);
            e.unit.instance.setSequenceLoopMode(SequenceLoopMode.ModelDefined);
          }
          e.unit.instance.frame = e.birthStart + prog * (e.birthEnd - e.birthStart);
        } else {
          // No Birth clip (a doodad model on a map's own structure, e.g. a TreasurePile): the
          // model stands at its full size for the whole build, as war3.exe 1.27 draws it.
          // Scaling it up from a fraction of its size was ours and read as the building GROWING.
          if (e.curScale !== e.baseScale) {
            e.curScale = e.baseScale;
            e.unit.instance.setUniformScale(e.baseScale);
          }
          if (e.curSeq !== e.anims.stand && e.anims.stand >= 0) {
            e.curSeq = e.anims.stand;
            e.unit.state = WidgetState.IDLE;
            e.unit.instance.setSequence(e.anims.stand);
            e.unit.instance.setSequenceLoopMode(SequenceLoopMode.Loop);
          }
        }
        continue; // don't run the normal animation picker while building
      }
      this.applyScale(e);
      // A finished building UPGRADING into its next tier plays the TARGET tier's "Birth"
      // clip, scrubbed to the upgrade timer — the same treatment construction gets, because
      // it is the same thing: that clip exists for no other reason. HumanTower.mdx's is
      // "Birth Upgrade First Second third" — ONE clip shared by the Guard, Cannon and Arcane
      // towers, none of which can be built directly, so an upgrade is the only way to reach
      // it. Ziggurat → Spirit Tower and Town Hall → Keep are the same shape.
      //
      // Without this an upgrading building just ran `pickSequence`'s "queue is busy" branch
      // and stood on "Stand Work" — and a tower has no work clip, so that fell all the way
      // back to its ATTACK swing (see buildAnimSet's `build`).
      const upJob = u.building && u.building.queue[0]?.kind === "upgrade" ? u.building.queue[0] : null;
      if (upJob) {
        const pose = this.upgradePose(e, upJob);
        if (pose) {
          setAnimRate(e, 1); // scrubbed by progress (or held), not played at a rate
          if (e.curSeq !== pose.seq) {
            e.curSeq = pose.seq;
            e.unit.state = WidgetState.WALK; // keep mdx-m3-viewer from auto-standing
            e.unit.instance.setSequence(pose.seq);
            e.unit.instance.setSequenceLoopMode(SequenceLoopMode.ModelDefined);
          }
          e.unit.instance.frame = pose.frame;
          continue; // don't run the normal animation picker while it rises
        }
      }
      // Hold a cast animation so the throw/slam/spell gesture (or a looped channel)
      // plays out instead of being overwritten by the stand/attack picker. But drop
      // the hold the instant the unit is interrupted — a new order, or it starts
      // moving (a canceled cast backswing / channel) — so the picker takes over at
      // once and WC3 "animation canceling" looks instantaneous.
      if (e.castAnimT > 0) {
        e.castAnimT -= dt;
        // …except a spin-for-the-duration clip, which is the ability itself rather than a
        // gesture in front of it: Bladestorm's cast ENDS the instant it starts (it is not a
        // channel — the Blademaster keeps walking and killing), and its clip is authored for
        // exactly that ("Attack Walk Stand Spin"). Answering to `order === "cast"` dropped
        // the spin a frame after it began. See SimWorld.ANIM_FOR_DURATION.
        // `castAnimHeld` is the same test one notch softer: hold while the unit stands
        // there, whatever the order says. A looping gesture is sized to its EFFECT rather
        // than to the cast (Healing Spray keeps spraying after the order is done), so
        // answering only to `order === "cast"` cut it off at the backswing — and an Acolyte's
        // summon is not a cast at all, so it has no other way to be held.
        // A script's looping clip has no clock of its own, so it lasts exactly as long as the
        // unit stays IDLE: any order (a cast in place, a harvest, an attack), a fight or a chop
        // ends it as surely as a walk — a unit told to "stand work" and then attacked swings back.
        const scriptLoop = e.castAnimT > SCRIPT_LOOP_HOLD / 2;
        // …and a Birth clip gives way to the first blow or spell: a summon acts from the step it
        // exists on, its body half out of the ground or not.
        const leftIdle = (scriptLoop && ((u.order !== "idle" && u.order !== "hold") || u.inCombat || u.working))
          || (e.curSeq === e.birthSeq && (u.inCombat || u.order === "cast"));
        if (e.castAnimSticky || ((u.order === "cast" || e.castAnimHeld) && !u.moving && !leftIdle)) {
          setAnimRate(e, 1); // a cast gesture plays at its authored rate, unhasted
          if (e.spin) this.tickSpinSound(e, u, dt);
          // The clip played out with the unit still standing there: what a script queued
          // behind it (QueueUnitAnimation) goes on now, in the frame the hold ends.
          if (e.castAnimT <= 0 && e.animQueue) this.playQueuedAnim(e);
          continue;
        }
        e.animQueue = undefined; // interrupted — the queue was behind a clip that is gone
        e.castAnimT = 0;
      }
      // Attacking is swing-driven: play a (random) attack clip ONCE per swing so
      // the strike gesture matches the damage-point-timed hit/projectile, and
      // units with several attack animations vary them shot to shot. Between swings
      // the unit stands in its READY stance (below); everything else loops. A unit that walked
      // after firing (`swingBroken` — its backswing was move-canceled) does NOT show
      // the attack clip: it stands out the recovery until its next real swing.
      const attacking = u.inCombat && !this.walkingOn(u, e.simId) && !u.swingBroken && e.anims.attack >= 0;
      // Chopping is chop-driven, like the attack swing: re-trigger the "Attack
      // Lumber" clip ONCE per chop so the swing stays in phase with the chop SFX
      // (a free-running loop drifted out of sync with the sound).
      // …and a worker in a Haunted Gold Mine's RING is not chopping anything. It is kneeling
      // at a mine, and `chopLumber` falls back to the plain attack swing for a model that
      // authors no "Attack Lumber" — which the Acolyte does not — so this branch had it
      // hacking at the rock on the chop clock instead of holding its "Stand Work Gold"
      // (pickSequence's ring branch, which it never reached). `ringSlot` is the flag that
      // says which of the two jobs the harvest order is.
      const chopping = u.working && u.order === "harvest" && !this.walkingOn(u, e.simId) && !u.ringSlot && e.anims.chopLumber >= 0;
      // …and a KILLING blow is followed through (the `following` branch below). Held on a clock
      // armed from what is LEFT of the clip at the rate it is being swung (Entry.followLeft
      // says why the clip's own end is not enough on its own), and let go the moment the unit
      // walks, is ordered, starts another swing or the clip is done.
      let following = false;
      if (!chopping && !attacking) {
        const inst = e.unit.instance;
        if (!u.swingFollowThrough || this.walkingOn(u, e.simId) || !isSwingClip(e.anims, e.curSeq) || inst.sequenceEnded) {
          e.followLeft = -1;
        } else {
          if (e.followLeft < 0) {
            const end = inst.model?.sequences?.[e.curSeq]?.interval?.[1] ?? inst.frame;
            e.followLeft = Math.max(0, end - inst.frame) / 1000 / Math.max(attackAnimRate(u), 1e-3);
          }
          e.followLeft = Math.max(0, e.followLeft - dt); // parks at 0, so a spent hold is not re-armed
          following = e.followLeft > 0;
        }
      }
      if (chopping) {
        setAnimRate(e, 1);
        if (u.chopSeq !== e.lastChopSeq || e.curSeq !== e.anims.chopLumber) {
          e.lastChopSeq = u.chopSeq;
          e.curSeq = e.anims.chopLumber;
          e.unit.state = WidgetState.WALK;
          e.unit.instance.setSequence(e.anims.chopLumber);
          e.unit.instance.setSequenceLoopMode(SequenceLoopMode.ModelDefined);
        }
      } else if (attacking) {
        // Pick the swing pool matching the worker's carry state so a laden worker
        // swings its "Attack Gold"/"Attack Lumber" clip and an empty-handed one its
        // plain attack — never a random mix (issue #35). Carry pools fall back to the
        // empty-handed variants when a model lacks a carry-attack clip.
        const w = u.worker;
        // A proc'd swing (a Critical Strike, or the blow that breaks Wind Walk — see
        // SimUnit.swingSlam) shows the model's "Attack Slam" instead of a random plain
        // swing: that clip is authored for exactly this and is why the Blademaster and
        // the Mountain King have one. Models without it just swing normally.
        // …and a blow an ABILITY strikes (SimUnit.swingSpell — Corrosive Breath at a building)
        // shows the model's "Attack Spell", falling back to the plain swing without one.
        const vs =
          u.swingSlam && e.anims.attackSlam >= 0
            ? [e.anims.attackSlam]
            : u.swingSpell && e.anims.attackSpell >= 0
              ? [e.anims.attackSpell]
              : w && w.carryGold > 0 && e.anims.attackGold.length
                ? e.anims.attackGold
                : w && w.carryLumber > 0 && e.anims.attackLumber.length
                  ? e.anims.attackLumber
                  : e.anims.attackVariants;
        // A model whose "attack" IS its stand clip: the Human towers author ONE sequence
        // apiece that covers both ("Stand Ready Attack", "Stand Upgrade Third Attack Ready"),
        // so `anims.attack` and `anims.stand` land on the same index. Re-triggering that per
        // swing plays it once under ModelDefined and holds the last frame — the Arcane Tower
        // freezing mid-attack. There is no swing gesture to keep in phase here, so the clip
        // simply keeps looping the way it does when the tower is idle.
        const standAttack = vs.length === 1 && e.anims.standVariants.includes(vs[0]);
        if (standAttack) {
          if (e.curSeq !== vs[0]) {
            e.curSeq = vs[0];
            e.unit.state = WidgetState.WALK;
            e.unit.instance.setSequence(vs[0]);
            e.unit.instance.setSequenceLoopMode(SequenceLoopMode.Loop);
          }
        } else {
          // Between swings a WC3 unit is never a still picture. The attack clip plays ONCE
          // and the unit then stands in its "Stand Ready" alert stance until the next swing
          // — or in its plain Stand when the model authors no ready clip, which is what
          // every flyer does. A cooldown is routinely longer than the swing clip (the Wind
          // Rider's 2.0 s against a 1.33 s "attack", the Gryphon Rider's 2.2 s against
          // 1.67 s, the Gargoyle's ground bite 2.2 s against 1.33 s), and holding the
          // clip's last frame across that gap froze the whole body — on a flyer the wings
          // stop beating mid-air, which is what reads as "the animation is stuck after an
          // attack". The swing-clip hold was also what a unit that had merely ARRIVED in
          // range showed, before its first blow; that is the ready stance too.
          // …and a LOADED worker stands ready with the load still in hand, the same carry
          // rule the swing pool above follows ("Stand Ready Lumber" beside "Attack Lumber").
          // …EXCEPT a swing clip the MODEL marks as LOOPING (no NonLooping flag — every stock
          // attack clip has one, an imported model often does not). The real 1.30.4 client
          // neither resets nor leaves such a clip: it keeps playing straight through each
          // swing and across the cooldown. Filmed with a custom hero whose 1.7 s looping
          // "Attack - 1"/"Attack - 2" were given a 5 s cooldown, the body threw two to three
          // punches per blow at the clip's own pace, with no jump at the blow and no ready
          // stance. So once one is running it is left to run; a swing only STARTS one when
          // the unit is in something else (an approach, a stand). Restarting it at frame 0
          // was the snap, and dropping to the Stand between blows was the other one.
          // OPEN: the plain-Stand fallback is the developer's pick, NOT the real client's. Filmed
          // on 1.30.4, a Footman (no "Stand Ready"; a 1.0 s non-looping attack against a 1.35 s
          // cooldown) holds the swing's last frame for the 0.35 s between and never takes its
          // Stand — while a Wind Rider filmed the same way went on moving between its blows.
          const readyClip =
            w && w.carryGold > 0 ? e.anims.standReadyGold : w && w.carryLumber > 0 ? e.anims.standReadyLumber : e.anims.standReady;
          const ready = readyClip >= 0 ? readyClip : e.anims.stand;
          const loopingSwing = isSwingClip(e.anims, e.curSeq) && seqLoops(e, e.curSeq);
          if (u.swingSeq !== e.lastSwingSeq && loopingSwing && vs.includes(e.curSeq)) {
            e.lastSwingSeq = u.swingSeq; // the looping clip carries on through the blow
          } else if (u.swingSeq !== e.lastSwingSeq) {
            e.lastSwingSeq = u.swingSeq;
            const drawn = drawVariant(vs, e.unit.instance.model?.sequences, Math.random());
            const pick = drawn >= 0 ? drawn : e.anims.attack;
            e.curSeq = pick;
            e.unit.state = WidgetState.WALK; // non-stand state prevents mdx-m3-viewer's auto-stand
            e.unit.instance.setSequence(pick); // a same-clip restart hard-cuts (no blend) to stay in phase
            e.unit.instance.setSequenceLoopMode(SequenceLoopMode.ModelDefined);
          } else if (loopingSwing) {
            // carries on looping across the cooldown (above)
          } else if (isSwingClip(e.anims, e.curSeq) ? e.unit.instance.sequenceEnded : e.curSeq !== ready) {
            // The swing clip has finished (or nothing has been swung yet): the ready stance,
            // looped, until the next swing re-triggers the attack clip above.
            e.curSeq = ready;
            e.unit.state = WidgetState.WALK; // held against the idle fidget, as a cast clip is
            e.unit.instance.setSequence(ready);
            e.unit.instance.setSequenceLoopMode(SequenceLoopMode.Loop);
          }
        }
        // Re-rate every tick, not just on the swing: attack speed can change mid-swing
        // (a Bloodlust lands, a Slow wears off) and the clip must follow it at once. The
        // ready stance between swings is a stand and plays at its authored rate.
        setAnimRate(e, isSwingClip(e.anims, e.curSeq) ? attackAnimRate(u) : 1);
      } else if (following) {
        // The blow that KILLED its target. The sim stands the attacker down the tick the body
        // drops (reacquireOrStop → stop), which is right for the ORDER and wrong for the BODY:
        // the swing that landed it still has its backswing to play, and cutting straight to
        // the stand made every killing blow snap back mid-follow-through. So the clip plays out
        // here, at the rate it was swung at — unless the unit walks (the move-cancel, above) or
        // is given an order, which is the one thing that clears the flag and so still cancels
        // the backswing the way a Stop does in the game.
        setAnimRate(e, attackAnimRate(u));
      } else {
        // Smooth the actual/expected displacement so the walk clip only plays
        // when the unit is really making progress — a unit wedged in a crowd
        // (moving ordered, but barely inching) stands instead of jogging in place.
        const expected = u.speed * dt;
        const ratio = expected > 1e-3 ? Math.hypot(u.x - prevX, u.y - prevY) / expected : 1;
        e.moveEma += (Math.min(ratio, 1) - e.moveEma) * emaAlpha;
        // …and a unit with no speed at all is not walking, whatever its order says. An
        // ENSNARED (or Webbed, or Entangled) unit keeps its move or chase order under the net
        // with `speed` 0, and `expected` 0 read as "on schedule" — so it held the walk clip at
        // walkAnim's rate 0 and stood frozen mid-stride. Worse, a buff model parented to its
        // attachment node is updated with the HOST's dt × timeScale (mdx-m3-viewer
        // updateNodes → child.update), so the net froze with it. It stands, and breathes.
        const effMoving = this.walkingOn(u, e.simId) && u.speed > 0 && e.moveEma >= MOVE_ANIM_MIN_RATIO;
        let seq = pickSequence(e.anims, u, effMoving);
        // Walking re-rates the cycle to the unit's live move speed (and may swap in a
        // "Walk Fast" gait); every other pose plays at its authored rate — including the
        // STAND a model with no walk clip travels in (a Wisp hovers), which has no stride to
        // match to a speed and would only shimmer if it were scaled with one.
        if (effMoving && seq !== e.anims.stand) {
          const w = walkAnim(e, u, seq);
          seq = w.seq;
          setAnimRate(e, w.rate);
        } else {
          setAnimRate(e, 1);
        }
        if (seq === e.anims.stand) {
          // Plain empty-handed idle: fidget through the model's stand variants (WC3's varied
          // idle). We drive it ourselves — our units are raw MdxComplexInstances, not the
          // viewer's Widget, so its auto-stand never runs. With >1 variant, play each ONCE and
          // draw the next by the model's own rarities when it ends (drawVariant); the same clip
          // again restarts it from its first frame. With a single variant, just loop it (classic).
          const inst = e.unit.instance;
          const vs = e.anims.standVariants;
          if (vs.length > 1) {
            const onStand = vs.includes(e.curSeq);
            if (!onStand || inst.sequenceEnded) {
              const pick = drawVariant(vs, inst.model?.sequences, Math.random());
              e.curSeq = pick;
              e.unit.state = WidgetState.IDLE;
              inst.setSequence(pick);
              inst.setSequenceLoopMode(SequenceLoopMode.PlayOnce);
            }
          } else if (e.curSeq !== e.anims.stand) {
            e.curSeq = e.anims.stand;
            e.unit.state = WidgetState.IDLE;
            inst.setSequence(e.anims.stand);
            inst.setSequenceLoopMode(SequenceLoopMode.Loop);
          }
        } else if (seq !== e.curSeq && seq >= 0) {
          // Walk / carry-stand: a single looping clip (state WALK keeps the viewer from
          // overriding a pinned "Stand Gold"/"Stand Lumber" carry pose with a plain stand).
          e.curSeq = seq;
          e.unit.state = WidgetState.WALK;
          e.unit.instance.setSequence(seq);
          e.unit.instance.setSequenceLoopMode(SequenceLoopMode.Loop);
        }
      }
      this.tickWorkBlow(e, u, dt); // the hammer, on the clock the clip just picked keeps
    }
    if (this.forgotten.length) {
      for (const e of this.forgotten) this.dropEntry(e);
      this.forgotten.length = 0;
    }
    if (this.scriptLook.size) this.updateLookAts(); // after the bodies moved, so a target is aimed where it is drawn
    this.unitsOnScreen = onScreen;
    perfLog.end("sim.entries");
    perfLog.begin("sim.overlays");
    this.updateHealthBars();
    this.updateVoiceLabels();
    this.updateMineCrews();
    this.overlays.syncHoverTip(this.computeHoverTip());
    perfLog.end("sim.overlays");
  }

  /**
   * The HAMMER a worker swings while it builds or repairs — one blow per turn of its work clip.
   *
   * WC3 writes this sound down in the MODEL, exactly as it writes a rifle's shot: Peasant.mdx
   * and Peon.mdx each carry an `SNDXAREP` event object with one track parked inside each of
   * their "Stand Work" clips, and that code resolves the same way every model sound does —
   * AnimLookups `AREP` → AnimSounds `Repair` → Abilities\Spells\Other\Repair\PeonRepair1-3.wav.
   * Building and repairing are one gesture in the data (`Ahrp`/`Arep`/`Arst`/`Aren` are the same
   * button, and `pickSequence` gives both the same clip), so they are one sound here too.
   *
   * On a CLOCK rather than off the instance's frame, which is the obvious way and the wrong one:
   * mdx-m3-viewer only advances an instance the camera can SEE (ModelInstance.update bails on
   * `isVisible`), while the `Repair` row's own DistanceCutoff is 3000 — so a frame-driven blow
   * would fall silent the moment you scrolled off your own base, which is exactly when a player
   * listens for it. The clip supplies the period and the event's track its phase (the Peasant's
   * blow lands 234 ms into a 600 ms swing, the Peon's 300 into 567), so the hammer still connects
   * where the model says it does rather than at the top of the loop.
   *
   * YOU DO NOT HEAR A HAMMER YOU CANNOT SEE — `e.hidden` is the same gate the axe takes
   * (playNoises), and here it also covers the Peon that has vanished INSIDE its
   * building: WC3 does not animate a hidden unit, so it fires no event either, and what carries
   * an orc site is the building's own construction bed instead.
   *
   * A model carrying no such event stays silent, which is the authentic answer and not a gap:
   * the Acolyte authors none (it summons and walks away — docs/undead.md) and neither does the
   * Wisp (it does not hit anything; see pickSequence's note on "Stand Lumber").
   */
  private tickWorkBlow(e: Entry, u: RenderUnit, dt: number): void {
    const hammering = (u.constructing > 0 || !!u.repair?.active) && e.anims.build >= 0 && e.curSeq === e.anims.build;
    if (!hammering || e.hidden || !this.sounds) {
      e.workBlowT = -1; // re-armed off the work clip the next time it picks the hammer up
      return;
    }
    const model = this.defOf(e.simId)?.model ?? "";
    if (e.workBlowT < 0) {
      const cycle = eventCycle(e.unit.instance, e.anims.build, this.sounds.repairBlowTimes(model));
      e.workBlowPeriod = cycle?.period ?? 0; // 0 = this model has no hammer to swing
      e.workBlowT = cycle?.phase ?? 0;
    }
    if (e.workBlowPeriod <= 0) return;
    e.workBlowT -= dt;
    if (e.workBlowT > 0) return;
    e.workBlowT += e.workBlowPeriod;
    this.sounds.playRepairBlow(model, { x: u.x, y: u.y, z: this.heightAt(u.x, u.y) });
  }

  /**
   * A BLADESTORM is heard off its CLIP: WC3 fires a model's SND events each time the playhead
   * passes them, and the spin LOOPS for the whole storm. So the sound is the model's own and
   * goes on as long as the spin does — HeroBladeMaster.mdx parks one `SNDxAOWW` ("Whirlwind")
   * at the head of its spin, while a custom hero's model may carry anything: "Test Area"'s
   * Terrorist has twelve `SNDxKGYR` in his, the Flying Machine's gun, and rattles for seven
   * seconds. Played once at the cast by the ability's code, the first fell silent after a
   * second and the second was never heard at all.
   *
   * On a clock of its own and not the instance's frame, like the hammer above: the viewer does
   * not advance a body the camera is not looking at. Silent while hidden, but the clock runs on.
   */
  private tickSpinSound(e: Entry, u: RenderUnit, dt: number): void {
    const spin = e.spin!;
    const iv = (e.unit.instance.model?.sequences?.[spin.seq] as { interval?: ArrayLike<number> } | undefined)?.interval;
    const len = iv ? iv[1] - iv[0] : 0;
    // The storm is over, or another clip (a script's, a morph's) has taken the body.
    if (!iv || len <= 0 || e.curSeq !== spin.seq || e.castAnimT <= 0) {
      e.spin = undefined;
      return;
    }
    const from = spin.t;
    const to = from + Math.min(len, dt * 1000 * e.timeScale);
    spin.t = to >= len ? to - len : to;
    if (e.hidden || !this.sounds || to <= from) return;
    const path = e.skinPath || e.modelPath;
    const at = { x: u.x, y: u.y, z: this.heightAt(u.x, u.y) };
    // Half-open windows, so an event on the seam is heard once: [from, to), wrapping.
    const eps = 1e-3;
    this.sounds.playModelClipEvents(path, iv[0] + from, iv[0] + Math.min(to, len) - eps, at);
    if (to > len) this.sounds.playModelClipEvents(path, iv[0], iv[0] + to - len - eps, at);
  }

  /** Is this unit being heard off its spin (tickSpinSound)? Then the cast has no sound of its own. */
  spinSounds(simId: number): boolean {
    return !!this.byId.get(simId)?.spin;
  }

  /**
   * Take off a body what only the LIVING wear: the frost (FROST_TINT), which is the slow BUFF's,
   * and the green of an armed spell's target (AOE_TARGET_TINT), which a corpse is not. The instant
   * it dies, and here: its entry is retired with it, so nothing will ever re-emit its colour, and
   * a unit killed under the circle lay there green until it rotted.
   */
  private dropWashes(e: Entry): void {
    if (!e.frost && !e.aoeHi) return;
    e.frost = false;
    e.aoeHi = false;
    this.writeTint(e);
  }

  /** The sim removed this unit: play its death animation, then decay the corpse
   *  (flesh → bone) in place until it's fully removed (see tickCorpses). */
  private onDeath(simId: number, exploded = false, bySpell = false): void {
    this.pendingLook.delete(simId); // a look still waiting for a body that never came
    this.scriptLook.delete(simId);
    this.scriptBlend.delete(simId);
    this.pendingAnim.delete(simId);
    this.pendingAnimQueue.delete(simId);
    const e = this.byId.get(simId);
    // An EXPLODED death (SetUnitExploded) leaves nothing to animate: the sim has already put the
    // unit's "Art - Special" burst where it stood, and the body simply goes.
    if (exploded) {
      if (e) this.dropEntry(e);
      this.animTags.delete(simId);
      this.stancePoses.delete(simId);
      this.clubPoses.delete(simId);
      return;
    }
    if (!e) return;
    // A destructible does not die like a unit, and its body is not ours to bury (see
    // Entry.borrowedBody). mapViewer's `killDestructible` is already playing the model's own
    // `death` clip on the stand-in and holding the last frame — that held pose IS the
    // wreckage, the collider has already dropped to whatever `pathTexDeath` keeps, and the
    // widget's death event has been queued for the map's triggers. Retire the entry and touch
    // nothing else: adopting the gate's placed doodad as a corpse is what drew the intact door
    // back over its own rubble on Rise of the Naga.
    if (e.borrowedBody) {
      this.dropWashes(e);
      this.dropEntry(e);
      return;
    }
    // **A death you did not witness is not a death you may animate** (item 6d). The authority
    // decides that, and it says so by continuing to send the building: `GhostMemory` mints an
    // image only for a viewer who was NOT watching when it fell (6b), so a `remembered` record
    // still in our payload IS the host telling us "you have no way to know this happened".
    // Collapsing the model here would be the client volunteering intelligence its own sim
    // happens to hold — the same class of mistake as re-deriving fog, arriving through the
    // death event instead of through the grid.
    //
    // The local sim's death is still the TRIGGER, and deliberately: sequencing B means the
    // client simulates the same match, so it learns of the death at the right moment. What it
    // must not do is act on it. The payload is only consulted for permission.
    const image = this.snapshot.active ? this.snapshot.unit(simId) : undefined;
    if (image?.remembered) {
      e.ghosted = true; // stands frozen, dimmed by `drawnFromMemory`, until the ghost is forgotten
      return;
    }
    // Death cry (friend or foe — you hear the battlefield, as long as you can SEE it).
    // Buildings have no Death sound-set → resolves to nothing.
    const def = this.registry.get(e.typeId);
    // A unit killed while HEXED dies as ITSELF: its own body goes back on before anything below
    // reads the instance, so the Death clip, the corpse and the decay are the unit's and not the
    // critter's. The sim has already taken the hex off and played the poof (SimWorld.kill).
    if (e.skinPath && def) this.unskin(simId, def);
    // …and at its own SIZE: a Bloodlust's growth goes with the life, not over half a second.
    e.bloodGrowth = undefined;
    this.applyScale(e);
    // A body killed while riding a carrier (a trigger's KillUnit on a cycloned unit) dies where
    // it STANDS: the corpse is the unit's, and the funnel it was hanging from plays out alone.
    if (e.ride) this.setRide(simId, null);
    // Death cry rings out from where the unit fell (its model's last location)…
    const loc = e.unit.instance.localLocation;
    // …and only if the player has eyes on that spot. A scream out of unscouted fog is a
    // report that a fight is happening and roughly where — the same intelligence the axe
    // and the gunshot are withheld for (playNoises). Your OWN dying units are never
    // silenced by this: a viewpoint always has live sight of what it owns.
    // Held until the map's own death trigger has run (playDeathCries): it may take the body.
    //
    // A unit that blew ITSELF up goes through its model's "Death Spell" clip instead, whose explosion and
    // whose sound are both in the clip — and says nothing on the way (SimWorld.diedBySpell).
    const spellClip = bySpell && e.anims.deathSpell >= 0;
    const anims = spellClip ? { ...e.anims, death: e.anims.deathSpell } : e.anims;
    if ((spellClip || def?.soundSet) && !this.local.fogBlocksAt({ x: loc[0], y: loc[1] })) {
      this.deathCries.push({ id: simId, soundSet: def?.soundSet ?? "", at: { x: loc[0], y: loc[1], z: loc[2] }, ...(spellClip ? { blast: e.modelPath } : {}) });
    }
    this.byId.delete(simId);
    this.animTags.delete(simId);
    this.stancePoses.delete(simId);
    this.clubPoses.delete(simId);
    this.entries.splice(this.entries.indexOf(e), 1);
    this.deselect(simId);
    e.unit.state = WidgetState.WALK; // keep mdx-m3-viewer from overriding the death sequence
    // Drop any attack/walk re-rating: the model outlives its Entry as a corpse, and a unit
    // cut down mid-stride would otherwise play its Death and decay clips at its walk rate.
    e.unit.instance.timeScale = 1;
    this.dropWashes(e);
    if (anims.death >= 0) {
      e.unit.instance.setSequence(anims.death);
      e.unit.instance.setSequenceLoopMode(SequenceLoopMode.ModelDefined);
      // Adopt the model as the corpse and decay it in place (see tickCorpses).
      // Link to the sim corpse this death created (if any) so a raise spell can
      // hide the model immediately and so the sim's 88s timer drives its removal.
      const corpse = [...this.sim.corpses.values()].find((c) => c.deadId === simId);
      // A hero has no sim corpse to find (spawnCorpse declines one) and does not want the
      // "no corpse → blink out when the Death clip ends" ending either: it dissipates and
      // fades. See tickCorpses.
      // A hero's body remembers WHOSE it is, so a script that revives the hero before the body has
      // dissipated can take it off the field (reviveHeroByScript) instead of leaving it fading
      // beside the hero standing up.
      this.corpses.push({ instance: e.unit.instance, corpseId: corpse?.id ?? -1, anims, phaseT: 0, phase: "death", hero: def?.isHero, heroId: def?.isHero ? simId : undefined, simId });
    } else {
      e.unit.instance.hide();
    }
  }

  /**
   * Body a corpse that was never a unit — the Graveyard's Create Corpse lays Ghoul bodies on
   * the ground from nothing (world.ts tickGraveyards), and a corpse without a death has no
   * model to adopt. The renderer loads one (mapViewer.spawnCorpseBody) and hands it here to
   * join the ordinary decay run at its FLESH stage: the body is already dead when it appears,
   * so there is no Death clip to play, and from there it rots, fogs, is carried off and is
   * raised exactly as a fallen unit's does (tickCorpses reads nothing but the sim corpse).
   * Facing is the sim's, so every peer lays it the same way round.
   */
  adoptCorpseBody(corpseId: number, instance: Instance, anims: AnimSet, x: number, y: number, facing: number): boolean {
    const sc = this.sim.corpses.get(corpseId);
    if (!sc || sc.raised) return false; // spent while the model streamed in
    this.layBody(instance, x, y, facing);
    const c = { instance, corpseId, anims, phaseT: 0, phase: "death" as CorpsePhase };
    this.enterDecay(c, "flesh");
    this.corpses.push(c);
    return true;
  }

  /** Lay a body ALONG the ground rather than level: a fresh Ghoul is two hundred units of arms and
   *  legs, and on a slope a level one had its upper half inside the hill. */
  private layBody(instance: Instance, x: number, y: number, facing: number): void {
    this.loc[0] = x;
    this.loc[1] = y;
    this.loc[2] = this.groundOrDeck(x, y);
    instance.setLocation(this.loc);
    const R = 60; // about where a body's head and feet are
    const nx = (this.groundOrDeck(x - R, y) - this.groundOrDeck(x + R, y)) / (2 * R);
    const ny = (this.groundOrDeck(x, y - R) - this.groundOrDeck(x, y + R)) / (2 * R);
    const nz = 1 / Math.hypot(nx, ny, 1);
    // The turn that takes straight up onto the ground's normal, laid over the facing.
    setZQuat(this.quat, facing);
    const [, , s, c] = this.quat;
    const ax = -ny * nz, ay = nx * nz, aw = 1 + nz;
    const k = 1 / Math.hypot(ax, ay, aw);
    this.quat[0] = (ax * c + ay * s) * k;
    this.quat[1] = (ay * c - ax * s) * k;
    this.quat[2] = aw * s * k;
    this.quat[3] = aw * c * k;
    instance.setRotation(this.quat);
  }

  /** Does a renderer body already lie for this sim corpse? (What mapViewer asks before it
   *  loads one — a corpse that died on screen adopted its own model and needs none.) */
  corpseBodied(corpseId: number): boolean {
    return this.corpses.some((c) => c.corpseId === corpseId);
  }

  /**
   * An Entangled or Haunted Gold Mine taken away by its mine running dry. The sim retires it
   * like a cancelled building (no corpse, no kill credit — SimWorld.takeMineCollapse), but on
   * screen it goes down: all three mine models author a Death clip and it is what the real
   * client plays as the gold runs out (EntangledGoldMine.mdx and HauntedMine.mdx alike, and
   * GoldMine.mdx under them — mapViewer collapses that one, with the explosion). The body is
   * adopted as a corpse with no sim corpse behind it, so tickCorpses plays the Death, fogs it
   * as it fogs any body, and takes it away when the clip ends.
   */
  private onMineCollapse(simId: number): void {
    const e = this.byId.get(simId);
    if (!e) return;
    if (e.anims.death < 0) {
      this.dropEntry(e);
      return;
    }
    this.dropEntry(e);
    e.unit.instance.show(); // dropEntry hid it — this one goes on screen
    e.unit.state = WidgetState.WALK; // keep mdx-m3-viewer from overriding the death sequence
    e.unit.instance.timeScale = 1;
    e.unit.instance.setSequence(e.anims.death);
    e.unit.instance.setSequenceLoopMode(SequenceLoopMode.ModelDefined);
    this.corpses.push({ instance: e.unit.instance, corpseId: -1, anims: e.anims, phaseT: 0, phase: "death" });
  }

  /** Is this spot in the local player's sight right now? What a renderer effect that is not
   *  riding a sim event asks before it plays (a gold mine collapsing). */
  spotSeen(x: number, y: number): boolean {
    return !this.local.fogBlocksAt({ x, y });
  }

  /** Death cries of this step, waiting for the map's script (playDeathCries). */
  private deathCries: Array<{ id: number; soundSet: string; at: { x: number; y: number; z: number }; blast?: string }> = [];

  /**
   * The cries of the units that died this step, once the map's death triggers have run on them.
   * WC3 raises EVENT_PLAYER_UNIT_DEATH inside the kill, so a unit its own death trigger REMOVES
   * is gone before it can scream; our script is pumped after the step, and the cry was already
   * out. Founders of the North's wedding guests vanish in a glow this way, and every one of them
   * was heard dying (a user's report: silent in the original).
   */
  playDeathCries(): void {
    if (!this.deathCries.length) return;
    for (const c of this.deathCries) {
      if (this.sim.removalPending(c.id)) continue;
      if (c.blast) this.sounds?.playModelDeathSpell(c.blast, c.at);
      else this.sounds?.play(c.soundSet, "Death", c.at);
    }
    this.deathCries = [];
  }

  /** The sim removed this unit WITHOUT a death (a cancelled building): drop it
   *  and hide its instance immediately — no death animation, no corpse. The
   *  renderer plays the cancel-explosion effect over the spot instead. */
  private onRemove(simId: number): void {
    const e = this.byId.get(simId);
    if (e) {
      this.dropEntry(e);
      return;
    }
    // …or it was dead already, and what the script removed is its BODY (SimWorld.removeBody).
    const i = this.corpses.findIndex((c) => c.simId === simId);
    if (i < 0) return;
    this.corpses[i].instance.hide();
    this.corpses.splice(i, 1);
  }

  /** Retire one render entry: off the roster, out of the selection and the hover, model
   *  hidden. No death clip and no corpse — this is the path for a model that simply stops
   *  existing (a cancelled build, a forgotten ghost), not for one that dies on screen. */
  private dropEntry(e: Entry): void {
    this.byId.delete(e.simId);
    const i = this.entries.indexOf(e);
    if (i >= 0) this.entries.splice(i, 1);
    this.deselect(e.simId);
    if (this.hovered === e.simId) this.hovered = null;
    if (!e.borrowedBody) e.unit.instance.hide(); // borrowed: mapViewer decides what stands there
  }

  /** Ghost entries whose image the host has just dropped, collected during the entry sync and
   *  retired after it. Deferred because `dropEntry` splices `this.entries`, and splicing the
   *  array a `for…of` is walking silently skips the next element. */
  private readonly forgotten: Entry[] = [];
  /** The sim steps less often than the screen draws (game/simRate.ts): bodies are drawn BETWEEN
   *  their last two step poses at the frame's fraction of the next step (`interpolate`). `lerping` holds the bodies whose two poses differ. */
  lerpOn = false;
  private readonly lerping = new Set<Entry>();
  private readonly lerpQuat = new Float32Array(4);
  /** A phone's alternating off-camera sync (syncEntries). */
  private syncTurn = 0;

  /**
   * Fog a CORPSE. A corpse outlives its render Entry — the model is adopted into `corpses` and
   * sequenced through Death → Decay Flesh → Decay Bone in place — and the visibility rule that
   * governed it went with the Entry, so an archer cut down in ground nobody has scouted lay
   * there in plain sight through the black. This is that rule, applied where the bones live.
   *
   * A corpse follows the UNIT rule, not the building one: units are not remembered in WC3, so
   * it is drawn only while its spot is actually in sight and goes when the sight does. That is
   * `fogBlocksAt` — the same "no eyes on this spot" the gold mines and the ground items use,
   * and the one that answers correctly under reveal-all. Nothing else touches these instances'
   * visibility, so a plain toggle is safe.
   */
  private fogCorpse(c: { instance: Instance }): void {
    const loc = c.instance.localLocation;
    if (this.local.fogBlocksAt({ x: loc[0], y: loc[1] })) c.instance.hide();
    else c.instance.show();
  }

  private tickCorpses(dt: number): void {
    for (let i = this.corpses.length - 1; i >= 0; i--) {
      const c = this.corpses[i];
      // Organic corpses are tracked in the sim so raise/consume spells can target
      // them; the sim removes the corpse 88s after death (or a spell raises it).
      // Once it's gone, drop the model too — the bones have decayed.
      const leavesCorpse = c.corpseId >= 0;
      const sc = leavesCorpse ? this.sim.corpses.get(c.corpseId) : undefined;
      if (leavesCorpse && (!sc || sc.raised)) {
        c.instance.hide();
        this.corpses.splice(i, 1);
        continue;
      }
      // LOADED into a Meat Wagon: off the ground, but not gone. The body is still a corpse in
      // every sense — it can be raised out of the wagon where it stands — so the model is only
      // hidden, and the entry is kept so that dropping it puts it back down. Decay carries on
      // underneath, which is what stops a wagon hoarding bodies forever.
      if (sc && sc.heldBy) {
        if (!c.held) {
          c.instance.hide();
          c.held = true;
        }
        continue;
      }
      if (c.held) {
        // Dropped: it lands where the wagon was standing, so the model has to be moved before
        // it is shown again — it has not been where it fell for some time.
        c.held = false;
        this.loc[0] = sc ? sc.x : 0;
        this.loc[1] = sc ? sc.y : 0;
        this.loc[2] = this.groundOrDeck(this.loc[0], this.loc[1]);
        c.instance.setLocation(this.loc);
        c.instance.show();
      }
      this.fogCorpse(c);
      c.phaseT += dt;
      if (c.phase === "death") {
        // Wait out the death animation, then either dissipate (a hero), vanish (no corpse)
        // or begin the flesh-decay stage.
        if (c.phaseT < seqDuration(c.instance, c.anims.death, DEATH_CLIP_FALLBACK)) continue;
        if (c.hero) {
          // "Because they leave no physical remains, abilities that rely on corpses cannot
          // target a fallen Hero" — the body goes rather than rots. Every hero model authors
          // a Dissipate clip and no decay clips at all, so the art already says this.
          this.enterCorpsePhase(c, "dissipate");
          continue;
        }
        if (!leavesCorpse) {
          c.instance.hide();
          this.corpses.splice(i, 1);
          continue;
        }
        this.enterDecay(c, "flesh");
      } else if (c.phase === "dissipate") {
        // The clip plays at its own rate and then holds; what times this is MiscData's
        // DissipateTime, which is the game's own choice of clock — the constant sits under
        // "death and decay impact gameplay, so duration is specified", and it is the same
        // number the sim gates the altar's revive button on (FallenHero.bodyLeft). One clock
        // for the body and the button is the whole point: they have to end together.
        //
        // The fade is the LAST HERO_FADE_TIME of that window, not an extra phase after it —
        // see the constants' own note. HeroPaladin's Dissipate is 2.0s and the window is 3, so
        // for it the two line up exactly: the clip ends, the second of fade begins.
        if (c.phaseT < HERO_DISSIPATE_TIME() - HERO_FADE_TIME) continue;
        this.enterCorpsePhase(c, "fade");
      } else if (c.phase === "fade") {
        // …and out. A plain alpha ramp on the instance's tint — nothing else writes a corpse's
        // colour (fogCorpse only shows and hides), so this can own it outright.
        const k = Math.min(1, c.phaseT / HERO_FADE_TIME);
        const base = c.fadeFrom ?? WHITE_TINT;
        c.instance.setVertexColor?.([base[0], base[1], base[2], base[3] * (1 - k)]);
        if (k >= 1) {
          // Put the colour back before letting go of it. The instance outlives this entry, and
          // an instance handed on still wearing alpha 0 would be adopted as an invisible unit —
          // `applyFogTint` caches whatever colour it finds as the model's own `baseColor`.
          c.instance.setVertexColor?.(base);
          c.instance.hide();
          this.corpses.splice(i, 1);
        }
      } else if (c.phase === "flesh") {
        // A Graveyard's body does not rot while its building stands (SimCorpse.grave): it lies as
        // it was laid, and the clip starts when the building goes.
        c.instance.timeScale = sc?.grave ? 0 : 1;
        if (sc?.grave) {
          c.phaseT = 0;
          continue;
        }
        // Play the flesh-rot clip at 2x: nudge the instance an extra frame-step
        // (the viewer's baseUpdate advances it once more the same frame → double
        // rate), and end the phase at HALF the clip length so the bones follow the
        // moment the sped-up rot visually finishes. dt is seconds; `frame` is in
        // MDX ms, so dt*1000 exactly matches the viewer's own per-frame step.
        c.instance.frame += dt * 1000;
        if (c.phaseT >= seqDuration(c.instance, c.anims.decayFlesh, DECAY_CLIP_FALLBACK) / 2) {
          this.enterDecay(c, "bone");
        }
      }
      // "bone": the settled bones hold their final frame until the sim corpse
      // decays (removed at the top of the loop) — nothing to do per frame.
    }
  }

  /**
   * Move a HERO's body into its dissipate or fade stage (issue #126).
   *
   * `dissipate` plays the model's own clip once and holds the last frame; a model that
   * authors none simply keeps the pose it died in for the same window, which is what the fade
   * then takes away — the timing is the sim's, so it must not depend on the art.
   *
   * `fade` snapshots the colour the body is wearing right now (its team tint, dimmed by
   * whatever the fog pass last applied) so the ramp multiplies that rather than replacing it
   * with white.
   */
  private enterCorpsePhase(c: { instance: Instance; anims: AnimSet; phase: CorpsePhase; phaseT: number; fadeFrom?: Float32Array }, phase: "dissipate" | "fade"): void {
    c.phase = phase;
    c.phaseT = 0;
    if (phase === "dissipate") {
      if (c.anims.dissipate < 0) return;
      c.instance.setSequence(c.anims.dissipate);
      c.instance.setSequenceLoopMode(SequenceLoopMode.ModelDefined); // play once, then hold
      return;
    }
    const cur = c.instance.vertexColor;
    c.fadeFrom = cur ? new Float32Array([cur[0], cur[1], cur[2], cur[3]]) : new Float32Array(WHITE_TINT);
  }

  /** Move a corpse into its flesh/bone decay stage, playing the matching clip if
   *  the model has one. A model missing the flesh clip skips straight to bone; a
   *  model missing both just holds whatever frame it ended on. */
  private enterDecay(c: { instance: Instance; anims: AnimSet; phase: CorpsePhase; phaseT: number }, stage: "flesh" | "bone"): void {
    const seq = stage === "flesh" ? c.anims.decayFlesh : c.anims.decayBone;
    if (seq >= 0) {
      c.instance.setSequence(seq);
      c.instance.setSequenceLoopMode(SequenceLoopMode.ModelDefined); // play once, then hold the pose
      steadyPose(c.instance, "corpse");
      c.phase = stage;
      c.phaseT = 0;
    } else if (stage === "flesh") {
      this.enterDecay(c, "bone"); // no flesh clip → straight to bones
    } else {
      c.phase = "bone"; // no bone clip either → hold the current frame as "bones"
      steadyPose(c.instance, "corpse");
      c.phaseT = 0;
    }
  }

  /** A sequence's play length in seconds (from its MDX interval, in ms), or
   *  `fallback` when the clip is absent (index < 0) or carries no interval. */
  /** Play a caster's spell animation (matched to the ability's anim tags, e.g. Storm
   *  Bolt "throw", Thunder Clap "slam", else "Spell"/"Attack") and hold it for `hold`
   *  seconds — the whole cast (wind-up + backswing, or wind-up + channel). A channel
   *  (`loop`) prefers a "channel" clip and loops it for the duration; a one-shot cast
   *  plays its gesture once. The sim drops the hold early on interruption. */
  playCastAnim(casterId: number, code: string, hold: number, loop: boolean, abilityId = ""): void {
    const e = this.byId.get(casterId);
    if (!e) return;
    if (CAST_ANIM_STAND.has(code)) return; // no gesture at all — see CAST_ANIM_STAND
    // The ROW that was cast, when the cast names it: a map builds many abilities on one code
    // (every Channel is `ANcl`) and each brings its own `Animnames`. Asked by code alone, the
    // first `ANcl` row in the table answered for all of them — Angel Arena Allstars' Item
    // Stock barrel played some other spell's clip for its "Return".
    const def = this.abilities.get(abilityId) ?? this.abilityDefByCode(code);
    // `Animnames` is a list of NAME TOKENS that together pick one clip, not a list of
    // alternatives: `spell,slam` means the sequence called "Spell Slam", `spell,throw`
    // "Spell Throw", `spell,two` "Spell Two". Matching on the last token alone — which is
    // what this did — hands `spell,slam` the Warden's "Attack Slam" instead, so Fan of
    // Knives made her swing her glaives. So: require EVERY token, then fall back by
    // dropping tokens from the right, then to a plain "Spell".
    //
    // Dropping from the RIGHT is the engine's own rule, not a guess — and the Dreadlord is
    // the witness, because he is the case where it costs something. `[AUcs] Animnames =
    // attack,slam` and HeroDreadLord.mdx authors
    //
    //     Stand · Stand Ready · Stand - 2 · Stand - 3 · Spell · Walk
    //     Spell Slam · Death · Dissipate · Attack - 1 · Attack - 2
    //
    // — no "Attack Slam" anywhere, but a "Spell Slam" sitting right there that keeps the
    // `slam` and looks far more like a spell. The real client plays "Attack - 1" (observed
    // 2026-08-24). So the engine narrows the list left-to-right and takes what survives; it
    // does NOT score the tokens across the whole set and let a later word outvote the first.
    // That settles the whole family of rows whose caster has no clip for their full list —
    // Shock Wave on the Naga heroes, Death and Decay's `stand,channel`, and ~60 others.
    // AVATAR's gesture is the transformation itself. `[AHav]` names no Animnames, so the
    // ladder below would hand the Mountain King his "Spell Throw" — a hammer thrown at
    // nothing — and only then, as the buff landed, the swelling into the giant. His model's
    // own clip for it is "Morph Alternate" (the alternate half's morph — see applyFormAnims),
    // and that is what is played from the first frame of the cast: once, held on its last
    // frame (the giant) until the form it ends in takes over. A caster whose model authors
    // no such clip takes the ordinary ladder.
    if (code === "AHav") {
      const seqs = e.unit.instance.model?.sequences;
      const morph = seqs ? this.animSetFor(casterId, seqs, animPropsFor(this.registry.get(e.typeId), true)).morph : -1;
      if (morph >= 0) {
        e.unit.instance.setSequence(morph);
        e.unit.instance.setSequenceLoopMode(SequenceLoopMode.PlayOnce);
        e.curSeq = morph;
        e.unit.state = WidgetState.WALK;
        e.castAnimT = Math.max(hold, seqDuration(e.unit.instance, morph, CAST_ANIM_HOLD));
        e.castAnimSticky = false;
        e.castAnimHeld = false;
        e.avatarMorphed = true; // …so the form change that follows does not play it twice
        return;
      }
    }
    const tags = (def?.animNames ?? []).filter((t) => !ANIM_MODIFIERS.has(t));
    const names = e.anims.seqNames;
    // Set by the form pass below: while true, only the clips of the form the unit is WEARING
    // are candidates.
    let ownOnly = false;
    const own = e.anims.seqMine ?? [];
    // Never a SWIM clip by a loose match (`isSwimClip`): NagaMyrmidon.mdx lists "Spell Swim" ahead of
    // its plain "Spell", so `/spell/i` dived the Myrmidon under for every cast it made on land. While
    // the unit swims its swim clips are already renamed to the plain words (swimPoses).
    const pick = (re: RegExp) => names.findIndex((n, i) => (!ownOnly || own[i]) && re.test(n) && !isSwimClip(n));
    // `looping` in an Animnames list is the OTHER half of the same fact the sim's `loop` flag
    // carries: the gesture is held and repeated for the cast rather than played once. Healing
    // Spray is the row that needs it said here — `[ANhs] Animnames = spell,looping` while the
    // ability is not a channel (the Alchemist is free to walk off mid-spray, so it is not in
    // CHANNELED and the sim sends `loop = false`), and HeroGoblinAlchemist.mdx authors that
    // held pose as "Spell Channel", 2.0s and flagged looping, alongside a one-shot "Attack two
    // Spell - New" for his throws. Matching on the tag alone found the throw.
    const loops = loop || (def?.animNames ?? []).includes("looping");
    // What LOOPING looks like was confirmed in the original game (observed 2026-08-24): the
    // clip simply repeats for as long as the channel runs. There is no special "wind up, hold,
    // release" structure to model — one clip, looped, for the duration, which is what `hold`
    // (wind-up + channel, sized by the sim) and SequenceLoopMode.Loop below already do.
    //
    // Which clip depends on whether the caster's model author wrote one for it, and the data
    // splits cleanly down that line across all 47 looping/channelled caster pairs:
    //   • a dedicated channel clip, where one exists — the Archmage and Antonidas hold "Stand
    //     Channel" through Blizzard, the Lich through Death and Decay, the Shadow Hunter
    //     through Big Bad Voodoo, the Alchemist and Blood Mage "Spell Channel";
    //   • else the plain "Spell", looped — the Far Seer and Thrall through Earthquake, the
    //     Beastmaster through Stampede, the Priestess through Starfall, Varimathras through
    //     Rain of Fire. These are the rows the best-match rule rescued: "Spell Chain
    //     Lightning" and "Spell Slam" also contain the word `spell` and were being taken first.
    /**
     * The clip that BEST matches a token list: every requested token present, and among
     * those the one carrying the fewest EXTRA words.
     *
     * Best, not first — that is the whole point, and matching on "does the name contain
     * these words" and taking the first hit is what went wrong twice over. HeroWarden.mdx
     * lists "Spell Slam" (6) before "Spell" (7), so a request narrowed to `spell` took the
     * Fan of Knives slam; the Far Seer's Earthquake (`spell,looping`) took "Spell Chain
     * Lightning"; the Beastmaster's Stampede took "Spell Slam". Scoring by the leftovers
     * gives all three the plain "Spell" they asked for, and leaves an exact request alone —
     * `spell,slam` still finds "Spell Slam" whatever else the model authors.
     *
     * A trailing numeric variant is not an extra word: WC3 writes the alternates of ONE clip
     * as "Attack - 1" / "Spell - 2", and the number is which take, not a different gesture.
     *
     * Two whole classes of clip are never a legitimate answer unless they were asked for by
     * name. A `swim` clip is a state we never enter (water is unwalkable — the rest of the
     * animation code excludes them outright, see unitAnims; only playCastAnim did not, so a
     * Sea Giant's Carrion Swarm swung an "Attack Swim"). And a `channel` clip belongs to a
     * cast that is HELD: `loops` already reaches for one first when the ability is one, so
     * for anything else it is the wrong pose by construction.
     */
    const words = (n: string) => n.toLowerCase().split(/[\s\-_]+/).filter((t) => t && !/^\d+$/.test(t));
    const wordLists = names.map(words);
    const best = (want: string[]): number => {
      if (!want.length) return -1;
      let bestIdx = -1;
      let fewest = Infinity;
      for (let i = 0; i < wordLists.length; i++) {
        if (ownOnly && !own[i]) continue;
        const w = wordLists[i];
        if (!want.every((t) => w.includes(t))) continue;
        if (w.includes("swim") && !want.includes("swim")) continue;
        if (!loops && w.includes("channel") && !want.includes("channel")) continue;
        const extra = w.length - want.length;
        if (extra < fewest) {
          fewest = extra;
          bestIdx = i;
        }
      }
      return bestIdx;
    };
    let seq = -1;
    // The whole ladder runs TWICE on a unit wearing its props' own clips: first over those
    // alone, then over everything. applyAnimProps only blanks a first-form clip when the other
    // form authors the SAME action, so the ones it has no twin for stay visible — and a cast
    // would take them over the form's own. The Druid of the Claw is the case: bear Roar
    // (`[Ara2] Animnames = spell,slam`) found DruidoftheClaw.mdx's "Spell Slam", which is the
    // NIGHT ELF's roar — the model swapped back to the druid for the cast — when the bear's
    // own is "Attack Spell Alternate", reached here by dropping `slam` to a loose `spell`.
    // A unit with no own clips (no props, or none its model spells) skips straight to pass two.
    for (const pass of own.some(Boolean) ? [true, false] : [false]) {
      ownOnly = pass;
      // The ability's own dedicated clip comes before everything else (CAST_ANIM_DEDICATED):
      // Bladestorm's spin IS the ability, whatever generic Spell clip the model also carries.
      if (CAST_ANIM_DEDICATED[code]) seq = pick(CAST_ANIM_DEDICATED[code]);
      if (seq >= 0) break;
      // A looping/channelled cast prefers a dedicated "channel" clip (Blizzard, Starfall,
      // Healing Spray). Under the alternate half of a two-form model applyAnimProps has
      // already renamed "Spell Channel Alternate" to a plain "spell channel" and blanked the
      // walking form's, so a raging Alchemist sprays from his ogre body.
      if (loops) seq = pick(/channel/i);
      for (let n = tags.length; seq < 0 && n > 0; n--) seq = best(tags.slice(0, n));
      // …else the plain "Spell" clip, which is what a row with NO `Animnames` means — Shadow
      // Strike and Vengeance are both bare rows in NightElfAbilityFunc.txt. Asked for as a
      // token so the same best-match rule applies: the Warden has a clip called exactly
      // "Spell" and that is the one she should cast with.
      if (seq < 0) seq = best(["spell"]);
      // …and only then loosely, for a model whose spell clips are ALL compound and so match no
      // token cleanly — the Priest's "Spell Attack", the Spirit Walker's "Spell Morph", the
      // Sea Elemental's "blaSpell", the bear's "Attack Spell (Alternate)".
      if (seq < 0) seq = pick(/spell/i);
      if (seq >= 0) break;
    }
    ownOnly = false;
    // No Animnames and no Spell clip on the model → the caster simply stands. This used to
    // fall back to the ATTACK animation, which is not something WC3 does: the engine plays
    // the clip Animnames asks for, else "Spell", else nothing. The Blademaster has no Spell
    // clip at all (Stand/Attack/Walk/Death/Dissipate), so Mirror Image — which declares no
    // Animnames either — had him swing his sword to conjure his images.
    if (seq < 0) return;
    e.unit.instance.setSequence(seq);
    e.unit.instance.setSequenceLoopMode(loops ? SequenceLoopMode.Loop : SequenceLoopMode.ModelDefined);
    e.curSeq = seq;
    e.unit.state = WidgetState.WALK; // don't let the idle picker immediately override the cast
    e.castAnimT = hold > 0 ? hold : CAST_ANIM_HOLD; // hold the clip for the whole cast
    e.castAnimSticky = ANIM_FOR_DURATION.has(code); // …and Bladestorm keeps it past the cast
    e.spin = e.castAnimSticky ? { seq, t: 0 } : undefined; // …sounding as it turns (tickSpinSound)
    // A LOOPING gesture keeps it past the cast too, but yields to a walk. The sim has already
    // sized `hold` to the effect it accompanies — Healing Spray's 3/4/5 seconds of falling
    // bottles — so the Alchemist sprays for the whole spray instead of a third of one clip.
    // …but never for a CHANNEL, whose clip belongs to the channel and is held by the cast order
    // alone. Aerial Shackles is the row that showed it: `[Amls] Animnames = spell,looping` made
    // the Dragonhawk Rider's clip "held while he stands", sized to the full 40 s channel, so
    // when the bound flyer died (tickDrains ends the channel, the order goes back to stand) he
    // stood there spinning his lariat at nothing for the rest of it.
    e.castAnimHeld = loops && !isChanneled(code);
  }

  private abilityDefByCode(code: string): AbilityDef | undefined {
    for (const a of this.abilities.all()) if (a.code === code) return a;
    return undefined;
  }

  /** The model file a unit is currently DRAWN with. A morph that lands on the same file
   *  wants `retype`, not `remodel` — see the note on retype. */
  renderedModelPath(simId: number): string {
    const e = this.byId.get(simId);
    return e ? e.skinPath || e.modelPath : ""; // what is DRAWN — a hexed unit's critter
  }

  /** How a building is drawn right now — for models that belong to it but are not part of it (the
   *  Graveyard's stones): gone with it, and greyed with it when it is only remembered. Null for a
   *  unit nothing is drawn for. */
  buildingLook(simId: number): { hidden: boolean; remembered: boolean; bright: number } | null {
    const e = this.byId.get(simId);
    if (!e) return null;
    const remembered = this.drawnFromMemory(simId);
    return { hidden: e.hidden, remembered, bright: remembered ? FOG_EXPLORED_BRIGHT : 1 };
  }

  /** The rendered model instance for a unit — for effects that ride the model's
   *  attachment points (e.g. the Blood Mage's orbiting spheres, issue #37). */
  unitInstance(simId: number): Instance | undefined {
    return this.byId.get(simId)?.unit.instance;
  }

  /**
   * Hang a unit's MODEL on a carrier for this frame (docs/spell-fx.md § Carriers), or take it
   * off (`off` null). `off` is how far the body is drawn from where it stands and `turn` the
   * rotation laid over its own facing — both measured by the renderer off the carrier's node
   * (mapViewer.updateRiders), which calls this every frame so the ride stays smooth on frames
   * the sim does not step. Nothing but the picture moves: see `Entry.ride`.
   */
  setRide(simId: number, off: ArrayLike<number> | null, turn?: ArrayLike<number>): void {
    const e = this.byId.get(simId);
    if (!e) return;
    if (!off) {
      if (!e.ride) return;
      e.ride = null;
      // Back on its feet NOW, rather than on the next frame the sim happens to step.
      if (e.standLoc && e.standQuat) placeInstance(e.unit.instance, e.standLoc, e.standQuat);
      return;
    }
    const r = (e.ride ??= { off: new Float32Array(3), turn: new Float32Array([0, 0, 0, 1]) });
    r.off.set(off);
    if (turn) r.turn.set(turn);
    if (e.standLoc && e.standQuat) this.placeRiding(e, e.standLoc, e.standQuat);
  }

  /** Is this unit's model riding a carrier right now (`setRide`)? */
  riding(simId: number): boolean {
    return !!this.byId.get(simId)?.ride;
  }

  /** Draw a riding body: its standing pose (kept for the click volumes and the ride's next
   *  frame) with the carrier's offset added and its turn laid over the unit's own facing. */
  private placeRiding(e: Entry, loc: Float32Array, quat: Float32Array): void {
    const r = e.ride!;
    if (loc !== e.standLoc) (e.standLoc ??= new Float32Array(3)).set(loc);
    if (quat !== e.standQuat) (e.standQuat ??= new Float32Array(4)).set(quat);
    const s = e.standLoc!, q = e.standQuat!;
    this.rideLoc[0] = s[0] + r.off[0];
    this.rideLoc[1] = s[1] + r.off[1];
    this.rideLoc[2] = s[2] + r.off[2];
    // turn × facing: the facing is applied in the body's own frame, the carrier's turn over it.
    const [ax, ay, az, aw] = r.turn;
    const [bx, by, bz, bw] = q;
    this.rideQuat[0] = aw * bx + ax * bw + ay * bz - az * by;
    this.rideQuat[1] = aw * by - ax * bz + ay * bw + az * bx;
    this.rideQuat[2] = aw * bz + ax * by - ay * bx + az * bw;
    this.rideQuat[3] = aw * bw - ax * bx - ay * by - az * bz;
    placeInstance(e.unit.instance, this.rideLoc, this.rideQuat);
  }
  private readonly rideLoc = new Float32Array(3);
  private readonly rideQuat = new Float32Array(4);

  /** Whether a unit's model is currently hidden (fog of war, or a worker inside a
   *  gold mine) — so attached effects can hide/show along with it. */
  unitHidden(simId: number): boolean {
    return this.byId.get(simId)?.hidden ?? true;
  }

  /** The drawn instances a tree may fade over (Options → Video → Occlusion, render/occlusion.ts):
   *  every unit shown on THIS machine — so nothing in the fog, in a mine or in a hold — and no
   *  building (`UI\MiscData.txt` [Occlusion] is about units; a base behind a forest is not lost).
   *  The SIM says which is one: a map-placed neutral building has no `footHalfW`, and asked by that
   *  a Tavern counted as a unit, and Founders of the North's obelisk, which stands in the middle of
   *  a fountain, kept the fountain faded for the whole match. */
  *occludees(): Generator<MapUnit["instance"]> {
    for (const e of this.entries) {
      if (e.hidden || e.footHalfW > 0 || this.sim.units.get(e.simId)?.building) continue;
      yield e.unit.instance;
    }
  }

  /**
   * The Acolyte's SUMMONING gesture: its one work pose, played once over the structure it has
   * just laid down, and then done with.
   *
   * Once, not looped, and that is the shape of the whole race. Every other worker STAYS —
   * a Peasant hammers, a Peon is inside — so its work clip runs for as long as the job does
   * and the ordinary picker can drive it off `constructing`. An Acolyte hands the structure
   * its own clock and walks away the same instant (SimWorld.assignBuilder, `selfBuilds`), so
   * by the time the picker is next asked there is no job left to read: the gesture has to be
   * fired here, at the moment it happens, and sized to the clip rather than to a job.
   *
   * `Acolyte.mdx` authors no "Stand Work" — "Stand Work Gold" is its only working pose, and
   * WC3 plays that same kneel for all three of the things an Acolyte does with its hands
   * (mine, repair, summon). Held by `castAnimHeld`, so it plays out where the Acolyte stands
   * and breaks the instant the player walks it off, which is what the original shows.
   */
  playWorkAnimOnce(simId: number): void {
    const e = this.byId.get(simId);
    const seq = e?.anims.standWorkGold ?? -1;
    if (!e || seq < 0) return;
    e.curSeq = seq;
    e.unit.state = WidgetState.WALK; // keep the idle picker off it
    e.unit.instance.setSequence(seq);
    e.unit.instance.setSequenceLoopMode(SequenceLoopMode.ModelDefined); // play once, hold the last frame
    e.castAnimT = seqDuration(e.unit.instance, seq, CAST_ANIM_HOLD);
    e.castAnimSticky = false;
    e.castAnimHeld = true; // hold while it stands there; a walk order drops it at once
  }

  /** A summoned/raised unit materializes: play its Birth clip, held while it stands there. It is
   *  only a picture: the unit walks, swings and casts from the step it exists on, and the clip
   *  gives way when it does (SimUnit.spawning). */
  beginSummonBirth(simId: number): void {
    const e = this.byId.get(simId);
    const u = this.sim.units.get(simId);
    if (!e || !u || e.birthSeq < 0) return;
    const durMs = e.birthEnd - e.birthStart;
    e.castAnimT = durMs > 0 ? durMs / 1000 : 1;
    e.castAnimSticky = false;
    e.castAnimHeld = true;
    e.unit.instance.setSequence(e.birthSeq);
    e.unit.instance.setSequenceLoopMode(SequenceLoopMode.ModelDefined);
    e.unit.state = WidgetState.WALK; // keep the picker from auto-standing over the birth clip
    e.curSeq = e.birthSeq;
  }

  /** Left-click a unit selects it. Clicking empty ground does NOT deselect (WC3
   *  has no click-to-deselect — you keep your selection until you pick another).
   *  Modifiers (WC3): `additive` (Shift) adds the unit to the current selection
   *  (toggling it back out if it's already in); `sameType` (Ctrl / double-click)
   *  grabs every on-screen own unit of that type — BUILDINGS included, which is how
   *  a player grabs every Moon Well to replenish or every Burrow to man (the group
   *  is still units XOR buildings; see `ownSelectionByKind`). */
  selectAt(cssX: number, cssY: number, mods: { additive?: boolean; sameType?: boolean } = {}): void {
    this.selectionAction();
    const id = this.pickAt(cssX, cssY) ?? this.mineCoverAt(cssX, cssY);
    if (id !== null) {
      const u = this.sim.units.get(id);
      const e = this.byId.get(id);
      // "Own" is what we COMMAND — an ally's unit shared with us joins a group as ours does (#397).
      const own = !!u && !!e && (u.owner === this.localPlayer || this.controls(id));
      // A selection is units XOR buildings (the exclusion rule the drag box and the
      // control groups already keep), so an ADDITIVE click may only join a selection
      // of its own kind — a shift-click on a barracks with footmen held is ignored
      // rather than mixing the two.
      const selKind = this.ownSelectionByKind().kind;
      const joins = own && (selKind === null || selKind === (u!.building ? "building" : "unit"));
      // Shift + same-type (shift+ctrl-click or shift+double-click) ADDS the whole
      // on-screen type group to the current selection, mirroring WC3.
      if (mods.additive && mods.sameType && joins) {
        this.selectByType(e!.typeId, true);
        return;
      }
      if (mods.additive) {
        // Already in the group → toggle it out. Otherwise add own entities of the
        // selection's own kind. A shift-click on anything else (enemy, neutral, or
        // the other kind) is ignored so a stray click never wipes the current selection.
        if (this.selected.has(id)) this.deselect(id);
        else if (joins) {
          this.selected.add(id);
          this.selectedMine = null;
          this.selectedItem = null;
          this.refocus(this.focusedKey);
          this.announceSelection();
        }
        return;
      }
      if (mods.sameType && own) {
        this.selectByType(e!.typeId);
        return;
      }
      // A double-click (or a Ctrl-click) REBUILDS the selection — WC3 clears it and selects
      // the type group afresh, even when that group is the one unit you were already
      // holding. That rebuild is what raises a second EVENT_PLAYER_UNIT_SELECTED on a unit
      // already selected, and a whole genre of custom map is written on it: Extreme Candy
      // War's hero picker shows the costume's description on the first click and hands you
      // the hero on the second (`Pick Heroes`, war3map.j — the two clicks are two selection
      // events on the same unit). A plain re-click is NOT a rebuild and raises nothing.
      if (mods.sameType && this.selected.has(id)) this.reselected.push(id);
      this.selected.clear();
      this.selected.add(id);
      this.selectedMine = null;
      this.selectedItem = null;
      this.refocus();
      this.announceSelection();
      this.foreignSelectClick(id);
      return;
    }
    // No unit under the cursor — a gold mine or a ground item is clickable too.
    const g = this.groundPoint(cssX, cssY);
    if (g) {
      // A ground item is checked FIRST: its pick radius is tight (ITEM_PICK_RADIUS),
      // while a mine's is broad (300), so an item dropped near a mine would otherwise be
      // unclickable — the mine under the same click would always win. Directly clicking
      // the item selects it; clicking the mine elsewhere still selects the mine.
      const it = this.itemAt(g[0], g[1], ITEM_PICK_RADIUS);
      if (it) {
        this.selected.clear();
        this.primary = null;
        this.selectedMine = null;
        this.selectedItem = it.id;
        this.voiceStreak = 0;
        this.lastVoiceId = null;
        return;
      }
      // A mine in the fog is not selected (mineSeenAt), and a covered one is its building (above).
      const m = this.mineSeenAt(g[0], g[1]).mine;
      if (m) {
        this.selected.clear();
        this.primary = null;
        this.selectedMine = m.id;
        this.selectedItem = null;
        this.voiceStreak = 0; // selecting a mine breaks a unit's re-click streak
        this.lastVoiceId = null;
        return;
      }
    }
    // Empty ground: keep the current selection (no manual deselect).
  }

  /** Would a plain left click at (cssX, cssY) select a GOLD MINE — a bare one, or the Haunted or
   *  Entangled Gold Mine raised over one — and nothing else under it? `selectAt`'s own order of
   *  tests: a body (which is the mine only if it is a covered mine's building), then a ground
   *  item, then the mine's broad 300 radius (a bare rock, or the building covering it —
   *  `mineCoverAt`). The touch layer asks (ui/touchControls.ts): on a touch screen a single tap
   *  on a mine only moves the cursor and a double tap selects it — the developer's rule, since
   *  that radius swallowed taps meant for the ground around the mine. A covered mine is still a
   *  mine to the player, and its building answers to the same 300 radius, so it takes the same
   *  double tap (it answered only for a bare rock once, and the night elf's and the undead's
   *  mines selected on one tap). */
  selectsMineAt(cssX: number, cssY: number): boolean {
    const id = this.pickAt(cssX, cssY);
    if (id !== null) return this.isMineCover(id);
    const g = this.groundPoint(cssX, cssY);
    if (!g || this.itemAt(g[0], g[1], ITEM_PICK_RADIUS)) return false;
    const pick = this.mineSeenAt(g[0], g[1]);
    return pick.mine !== null || pick.cover !== null;
  }

  /** Is this unit the building standing on a gold mine — a Haunted or an Entangled Gold Mine,
   *  finished or rising (the same link `coverGold` reads)? */
  private isMineCover(id: number): boolean {
    const mineId = this.sim.units.get(id)?.mineId ?? 0;
    return mineId > 0 && this.sim.mines.get(mineId)?.entangledBy === id;
  }

  /** Select every on-screen own entity of a given type (Ctrl-click / double-click).
   *  The reach is a little WIDER than the viewport — see SAME_TYPE_REACH. BUILDINGS
   *  answer to it exactly as units do — the type is what's matched, and one typeId is
   *  all units or all buildings, so the units-XOR-buildings rule holds by itself.
   *  `additive` (shift held) unions them into the current selection instead of
   *  replacing it. */
  private selectByType(typeId: string, additive = false): void {
    const picked: number[] = [];
    for (const e of this.entries) {
      if (e.typeId !== typeId || e.hidden) continue;
      const u = this.frameUnit(e.simId); // "on screen" is a question about the DRAWN position
      if (!u || !this.controls(e.simId)) continue;
      if (this.onScreen(u, e)) picked.push(e.simId);
    }
    if (!picked.length) return;
    // A same-type grab REPLACES the selection, so a unit that was in it and is in it again
    // has been deselected and reselected — the second selection event a double-click owes
    // the script (see selectAt).
    if (!additive) {
      for (const sid of picked) if (this.selected.has(sid)) this.reselected.push(sid);
      this.selected.clear();
    }
    for (const sid of picked) this.selected.add(sid);
    this.selectedMine = null;
    this.selectedItem = null;
    this.refocus(additive ? this.focusedKey : "");
    this.announceSelection();
  }

  /** True if a unit projects inside the same-type grab's reach (SAME_TYPE_REACH) — the
   *  viewport grown about its own centre, so a unit a step off the edge still answers. */
  private onScreen(u: RenderUnit, e: Entry): boolean {
    const viewport = this.host.viewport();
    const dpr = this.dpr();
    const h = this.host.canvas.height;
    this.world[0] = u.x;
    this.world[1] = u.y;
    this.world[2] = this.standZ(e, u.x, u.y) + e.moveHeight;
    this.host.camera.worldToScreen(this.screen, this.world, viewport);
    const sx = this.screen[0] / dpr;
    const sy = (h - this.screen[1]) / dpr;
    const w = this.host.canvas.clientWidth;
    const ch = this.host.canvas.clientHeight;
    const padX = (w * (SAME_TYPE_REACH - 1)) / 2;
    const padY = (ch * (SAME_TYPE_REACH - 1)) / 2;
    return sx >= -padX && sy >= -padY && sx <= w + padX && sy <= ch + padY;
  }

  /**
   * Everything the CSS-space drag box covers, split the three ways a box has to treat it.
   *
   * `own` is the local player's, with WC3's box priority already applied — mobile units win,
   * so a building is only box-picked when the box catches NO units at all (drag a box over a
   * unit and your town hall → just the unit). `foreign` is everyone else's (and the
   * neutrals'), NEAREST THE BOX'S CENTRE FIRST, because a box may only ever take ONE of
   * those: a multi-unit selection is a thing you have command of, and the original will not
   * hand you a group of somebody else's units however you drag over them.
   *
   * Shared by the live marquee preview and the commit on mouse-up so both agree exactly on
   * what the box covers.
   */
  private boxSweep(x0: number, y0: number, x1: number, y1: number): { own: number[]; foreign: number[] } {
    const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
    const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
    const viewport = this.host.viewport();
    const dpr = this.dpr();
    const h = this.host.canvas.height;
    const units: number[] = [];
    const buildings: number[] = [];
    const foreign: Array<{ id: number; d: number; building: boolean }> = [];
    for (const e of this.entries) {
      // Projected to screen and compared against the drag box, so it must be the position the
      // model was DRAWN at — box-selecting off the sim while drawing off the snapshot would
      // catch units the player can see just outside the box and miss ones inside it.
      const u = this.frameUnit(e.simId);
      if (!u || e.hidden || this.isLocust(e)) continue; // a Locust body is no one's to select
      // OURS for a box is what we may command: our own and an ally's we have been granted
      // control of (issue #397) — a shared army is grabbed with ours, not one body at a time.
      const own = u.owner === this.localPlayer || this.controls(e.simId);
      // Somebody else's body has to pass the same fog gate a CLICK on it does — an explored
      // enemy building is drawn but unseen, and a box may no more grab it than the cursor can
      // (see pickAt). Our own units are never drawn from memory, so this only ever asks about
      // the foreign ones.
      if (!own && this.drawnFromMemory(e.simId)) continue;
      this.world[0] = u.x;
      this.world[1] = u.y;
      this.world[2] = this.standZ(e, u.x, u.y) + e.moveHeight;
      this.host.camera.worldToScreen(this.screen, this.world, viewport);
      const sx = this.screen[0] / dpr;
      const sy = (h - this.screen[1]) / dpr; // gl y-up → css y-down
      // Screen-space radius of the unit's selection circle (CSS px): project a
      // point offset by its radius and measure the pixel gap. The box then tests
      // against the unit's CIRCLE, not just its centre — so a tiny rectangle drawn
      // over a unit, or the box's border merely grazing one, still selects it
      // (before, the centre had to be strictly inside, so small boxes caught nothing).
      this.world2.set(this.world);
      this.world2[0] = u.x + Math.max(u.radius, e.selRadius);
      this.host.camera.worldToScreen(this.screen2, this.world2, viewport);
      const rCss = Math.hypot(this.screen2[0] - this.screen[0], this.screen2[1] - this.screen[1]) / dpr;
      // Circle-vs-rect: distance from the centre to the nearest point inside the box.
      const nx = sx < minX ? minX : sx > maxX ? maxX : sx;
      const ny = sy < minY ? minY : sy > maxY ? maxY : sy;
      if (Math.hypot(sx - nx, sy - ny) > rCss) continue;
      if (own) (u.building ? buildings : units).push(e.simId);
      else foreign.push({ id: e.simId, d: Math.hypot(sx - midX, sy - midY), building: !!u.building });
    }
    // Units take priority — buildings only when the box caught no units at all. The same rule
    // orders the foreign list, so a box thrown over an enemy army standing in its base takes a
    // soldier rather than the barracks behind it.
    foreign.sort((a, b) => (a.building === b.building ? a.d - b.d : a.building ? 1 : -1));
    return { own: units.length ? units : buildings, foreign: foreign.map((f) => f.id) };
  }

  /**
   * What a drag box actually takes.
   *
   * OWN entities first and as a GROUP — that is the whole of what a marquee is for. Only when
   * the box catches none of ours does it fall through to somebody else's, and there it takes
   * exactly ONE: a group is a thing you have command of, so an enemy or a neutral is picked
   * the way a click picks one, never as a squad. (Which is also why a box over your army and
   * an enemy's takes only your army, with no need for a rule of its own.)
   *
   * An ADDITIVE (Shift) box may only join a selection it agrees with. A selection is units XOR
   * buildings, so a shift-drag over the army while three Moon Wells are held joins nothing
   * rather than mixing the two — the same rule the shift-click keeps (`selectAt`) and the
   * control groups enforce (`ownSelectionByKind`) — and a foreign body joins nothing at all,
   * since there is no group for it to be the second member of.
   */
  private boxPicks(x0: number, y0: number, x1: number, y1: number, additive: boolean): number[] {
    const { own, foreign } = this.boxSweep(x0, y0, x1, y1);
    const kind = additive ? this.ownSelectionByKind().kind : null;
    if (own.length) {
      if (!kind) return own;
      return own.filter((id) => (this.sim.units.get(id)?.building ? "building" : "unit") === kind);
    }
    if (additive) return []; // nothing of ours in the box, and a foreign body never joins one
    return foreign.length ? [foreign[0]] : [];
  }

  /** Commit a drag box. An empty box KEEPS the current group — WC3 has no
   *  click-to-deselect, and dragging over bare ground is not one either. */
  selectBox(x0: number, y0: number, x1: number, y1: number, additive = false): void {
    this.selectionAction();
    const picked = this.boxPicks(x0, y0, x1, y1, additive);
    if (picked.length === 0) return; // empty box: keep the current selection
    if (!additive) this.selected.clear();
    for (const id of picked) this.selected.add(id); // no cap (issue #109)
    this.selectedMine = null;
    this.selectedItem = null;
    this.refocus(additive ? this.focusedKey : "");
    this.announceSelection();
  }

  /** Update the live marquee preview: the units the drag-box currently covers get
   *  a ring (via previewRings) so the player sees exactly who will be picked
   *  before releasing — in their own allegiance colour, so the ONE enemy a box may take
   *  previews red rather than pretending to be a unit you command.
   *  Already-selected units are skipped — they keep their own
   *  selection ring, so an additive (Shift) drag shows the union without stacking.
   *  `additive` is passed through so the preview promises exactly what the release
   *  will take: with buildings held, a shift-drag over units rings nobody. */
  setPreviewBox(x0: number, y0: number, x1: number, y1: number, additive = false): void {
    this.previewIds = this.boxPicks(x0, y0, x1, y1, additive).filter((id) => !this.selected.has(id));
  }

  clearPreviewBox(): void {
    if (this.previewIds.length) this.previewIds = [];
  }

  /** Pointer move: show the ring + HP bar under the unit (or gold mine) being
   *  hovered. Gold mines aren't sim units, so they're picked from the ground
   *  point — this is what gives a neutral mine its yellow ring on hover. */
  hoverAt(cssX: number, cssY: number): void {
    this.hoveredMine = null;
    this.hoveredItem = null;
    // A ground item under the cursor wins the hover over a unit standing on it, the way it
    // wins the right-click (`rightClickAt`): the slab names the item and the ring is its
    // yellow one, so what the cursor says is what a right-click will do — pick it up. Only
    // with NO order armed: an armed order is a LEFT click, and a left click keeps the unit
    // first (selectAt), so the reticle has to keep reading the unit it will land on.
    const g = this.groundPoint(cssX, cssY);
    const item = g && this.orderMode === null ? this.itemAt(g[0], g[1], ITEM_PICK_RADIUS) : null;
    if (item) {
      this.hovered = null;
      this.hoveredItem = item.id;
      return;
    }
    // …and the body an armed click would take, or with nothing armed the one a right-click would:
    // an enemy in the heap before ours. A building setting a RALLY flag attacks nobody, so its
    // hover stays on the body its flag would land on (resolveRally).
    const rallying = this.orderMode === null && this.primary !== null && this.controls(this.primary) && this.sim.acceptsRally(this.primary);
    this.hovered = this.pickAt(cssX, cssY, this.aimPrefers(), (this.orderMode === null && !rallying) || this.orderMode === "attack");
    if (this.hovered === null && g) {
      // Mirror selectAt's priority: a ground item (tight radius) wins over a mine
      // (broad radius) so an item near a mine gets its own hover ring, not the mine's.
      const it = this.itemAt(g[0], g[1], ITEM_PICK_RADIUS);
      if (it) this.hoveredItem = it.id;
      else {
        // A covered mine hovers as its BUILDING, never as the rock under it (minePickAt).
        const pick = this.mineSeenAt(g[0], g[1]);
        this.hoveredMine = pick.mine?.id ?? null;
        this.hovered = pick.cover;
      }
    }
  }

  /** Clear the hover state (pointer left the map, e.g. onto the HUD) so the
   *  targeting reticle hides and the normal cursor returns. */
  clearHover(): void {
    this.hovered = null;
    this.hoveredMine = null;
    this.hoveredItem = null;
  }

  /** What the cursor is over, for the targeting reticle: whether something is
   *  under it and its allegiance (own/ally = friendly, gold mine / neutral
   *  passive = neutral, everyone else = enemy). */
  hoverInfo(): { has: boolean; category: "friendly" | "neutral" | "enemy" } {
    if (this.hoveredMine !== null || this.hoveredItem !== null) return { has: true, category: "neutral" };
    if (this.hovered === null) return { has: false, category: "neutral" };
    const u = this.sim.units.get(this.hovered);
    if (!u) return { has: false, category: "neutral" };
    if ((u.neutralPassive && !this.passiveFoe(u)) || this.guised(u)) return { has: true, category: "neutral" }; // shops, critters
    // A Haunted or Entangled Gold Mine is a mine to the cursor whoever owns it: the real client
    // draws YOUR OWN yellow, hand and reticle, inside your own green selection ring.
    if (this.coverGold(u.id) !== null) return { has: true, category: "neutral" };
    if (u.owner === this.localPlayer) return { has: true, category: "friendly" };
    return { has: true, category: this.foeToUs(u) ? "enemy" : "friendly" };
  }

  /** The allegiance the armed reticle wears, or null for its resting teal: a reticle is tinted
   *  only over something the armed order may actually TAKE, and the colour never says what the
   *  order is. An A-click is teal over bare ground like every other order. Read off the real
   *  1.30.4 client (Undead, Booty Bay): Attack is teal on the ground, on the unit it would be
   *  aimed by and on a Gold Mine, green on another of ours and on our buildings, red on an
   *  enemy. Move is teal on an enemy BUILDING and yellow on a mine, Patrol teal on any building
   *  or mine but green on a unit, Unsummon teal on everything it refuses. Attack Ground, Unload
   *  and the Signal name a point and nothing else, so they stay teal (inferred: no unit tested).
   *
   *  A SPELL aimed at a point is red over an enemy it would strike — Shockwave, Breath of Fire and
   *  Carrion Swarm over a creep (the developer, off the original) — by its row, never by its name. */
  reticleAim(): "friendly" | "neutral" | "enemy" | null {
    const hover = this.hoverInfo();
    if (!hover.has) return null;
    const id = this.hovered;
    const target = id !== null ? this.sim.units.get(id) : undefined;
    const aimable = (): boolean => {
      switch (this.orderMode) {
        case "attack":
          // An item on the ground is the one thing with no unit behind it the Attack may strike (issue #186).
          if (!target) return this.hoveredItem !== null;
          return !target.invulnerable && !this.onlyOrderee(target.id);
        case "move":
          return this.hoveredItem === null && !(target?.building && hover.category === "enemy");
        case "patrol":
          return !!target && !target.building;
        case "cast":
          if (!target || !this.armedCast) return false;
          if (this.armedCast.target === "point") return this.pointAimStrikes(target);
          return this.castRefusal(this.armedCast.code, target.id) === null;
        case "item":
          if (target && this.armedItem?.mode === "usepoint") return this.pointAimStrikes(target);
          return !!target && this.armedItem?.mode === "useunit" && this.primary !== null && this.sim.itemUseError(this.primary, this.armedItem.slot, target.id, true) === null;
        case "attackground":
        case "unload":
        case "signal":
          return false;
        default:
          return true; // rally (real client: tints over everything), and the worker and shop picks
      }
    };
    return aimable() ? hover.category : null;
  }

  /** Would the spell or the item armed at a POINT strike this enemy (SimWorld.pointCastStrikes)?
   *  A row that names nobody (`_`) strikes everybody or nobody: a Blizzard has an area and a wave
   *  a line, while a Blink, a Tornado and a Sentry Ward are only put down somewhere. */
  private pointAimStrikes(target: SimUnit): boolean {
    const cast = this.orderMode === "cast" ? this.armedCast : null;
    const armed = cast ?? this.armedItem;
    for (const id of cast ? this.orderees : [this.primary]) {
      const u = id !== null && this.controls(id) ? this.sim.units.get(id) : undefined;
      // The caster's OWN row: a map's copy of a Shockwave may be aimed at other things than the stock one.
      const rowId = cast ? u?.abilities.find((a) => a.id === cast.code || a.code === cast.code)?.id : this.armedItem?.abilityId;
      const def = rowId ? this.abilities.get(rowId) : undefined;
      if (!u || !def || AIMS_AT_A_PLACE.has(def.code)) continue;
      if (!def.targetFlags.length && !armed?.area && !DIRECTIONAL_WAVES.has(def.code)) continue;
      if (this.sim.pointCastStrikes(u, target, def)) return true;
    }
    return false;
  }

  /** Live units, for the metrics overlay. */
  unitCount(): number {
    return this.entries.length;
  }

  // --- HUD driver surface ---------------------------------------------------

  /** Armed command-card order; the next left-click executes it instead of
   *  selecting. "rally" sets a building's rally point; "repair" targets a
   *  damaged friendly building; "cast" targets a spell (see armedCast). */
  orderMode: "move" | "attack" | "attackground" | "patrol" | "rally" | "repair" | "harvest" | "cast" | "item" | "selectuser" | "load" | "unload" | "signal" | null = null;
  /**
   * The Minimap Signal was aimed and spent: a point on the ground or on the minimap. Not an
   * ORDER — it needs no selection and names no unit, which is why `orderClickAt` and
   * `minimapClick` answer it before either asks what is selected — so it leaves here for the
   * scene to route to the player's allies (MapViewerScene.signalPing).
   */
  onSignal: (x: number, y: number) => void = () => {};
  /** The transport awaiting the POINT its Unload All was aimed at when orderMode === "unload"
   *  (`Adro`/`Sdro`: "Unloads all carried units at a target location"). */
  armedUnload: { hostId: number } | null = null;
  /** The shop awaiting a purchaser pick when orderMode === "selectuser" (WC3's "Select
   *  Hero"/"Select Unit"). Unlike every other armed order this one belongs to a building
   *  the player may not even own — a neutral Goblin Merchant — so it carries the shop's id
   *  rather than acting on the selection. */
  armedShopUser: { shopId: number } | null = null;
  /** The cargo hold awaiting a passenger pick when orderMode === "load" — the Entangled Gold
   *  Mine's `Aenc` Load button. Like the shop pick above and unlike every other armed order,
   *  the SELECTION is the thing being ordered TO and the click names the unit that acts. */
  armedLoad: { hostId: number } | null = null;
  /** The spell armed for targeting when orderMode === "cast". `area` (>0) shows an
   *  AoE cast circle at the cursor for point-target area spells. `shopId` marks a NEUTRAL
   *  building's ability pressed by a patron (the Goblin Laboratory's Reveal, armNeutralCast):
   *  nobody in the selection is casting it, so it leaves as a `neutralcast` rather than
   *  through castFromSelection. */
  armedCast: { code: string; target: "unit" | "point"; area?: number; shopId?: number; abilityId?: string } | null = null;
  /** An armed order was dropped by the WORLD rather than by a click or a key (disarmOnCast) —
   *  the host takes the armed cursor down with it. */
  onDisarmed: (() => void) | null = null;
  /** The inventory item armed for targeting when orderMode === "item": a point-use
   *  item (blink) awaiting a ground click, a unit-use item (the staves) awaiting a unit,
   *  or a passive item awaiting a drop/give target (ground → drop, allied hero → give).
   *
   *  `abilityId`/`area` are the AIMED modes' half of what `armedCast` carries for a spell:
   *  an item that is pointed at an AREA (the Staff of Negation, the Staff of Silence, the
   *  Wand of Negation, the Amulet of Recall) is aimed exactly as Dispel Magic is, so it gets
   *  the same cursor circle and the same green preview of who it would catch. `area` is 0
   *  for everything else, which is what leaves a Kelen's Dagger a bare cursor. */
  armedItem: { slot: number; mode: "usepoint" | "useunit" | "move"; abilityId?: string; area?: number; /** Shift was held at the inventory right-click that armed a "move" (moveInventorySlot) */ queued?: boolean } | null = null;

  /** The AoE aim currently armed — the circle's radius and the `targs1` that says who it
   *  would catch — for a SPELL, an ITEM or ATTACK GROUND alike, or null when nothing
   *  area-shaped is armed.
   *
   *  One accessor because it answers one question, and every piece of AoE aiming feedback
   *  asks it: the `SpellAreaOfEffect` ground splat, the green tint on the units the cast
   *  would hit, and the green tree highlight. It used to read `armedCast` directly, which
   *  is why an item aimed at an area — a Staff of Negation is "Dispels all magical effects
   *  in a target area" (`ItemStrings [sneg]`) — armed with none of it.
   *
   *  ATTACK GROUND is aimed the same way in the original, though it is an order and has no
   *  ability row: its area is the WEAPON's, out to the last ring a shell still hurts in
   *  (SimWorld.groundShellRadius; Warsmash's MeleeUI draws the same ring), and `shell` is the
   *  gun, whose own burst says who it would catch. */
  armedAoe(): { area: number; flags: string[]; ward: boolean; shell?: SimUnit } | null {
    if (this.orderMode === "attackground") {
      const gun = this.groundGun();
      const area = gun ? this.sim.groundShellRadius(gun) : 0;
      return gun && area > 0 ? { area, flags: [], ward: false, shell: gun } : null;
    }
    const cast = this.armedCast;
    if (cast?.target === "point" && cast.area) return this.aoeOf(this.abilityDefByCode(cast.code), cast.area);
    const item = this.orderMode === "item" ? this.armedItem : null;
    if (item?.mode === "usepoint" && item.area) {
      return this.aoeOf(item.abilityId ? this.abilities.get(item.abilityId) : undefined, item.area);
    }
    return null;
  }

  /** armedAoe's answer for one ability: whose `targs1` decides who lights up — the ability's
   *  own, or the aura of the ward it drops (see wardAura). */
  private aoeOf(def: AbilityDef | undefined, area: number): { area: number; flags: string[]; ward: boolean } {
    const ward = def && !aoeCursorRadius(def) ? this.wardAura(def) : null;
    const flags = ward?.flags ?? def?.targetFlags ?? [];
    // A code that fells the trees its flag list does not name lights them up all the same
    // (Inferno, Death and Decay — FELLS_TREES_UNLISTED, issue #189).
    const trees = !ward && def && FELLS_TREES_UNLISTED.has(def.code) && !flags.includes("tree");
    return { area, flags: trees ? [...flags, "tree"] : flags, ward: !!ward };
  }

  /** The radius of the `SpellAreaOfEffect` circle an ability or an item arms with —
   *  `aoeCursorRadius`, or failing that the reach of the aura the WARD it drops will broadcast. */
  aimArea(def: AbilityDef, level: AbilityLevel | undefined = def.levelData[0]): number {
    return aoeCursorRadius(def, level) || (this.wardAura(def, level)?.area ?? 0);
  }

  /**
   * The aura a ward-dropping ability's WARD will broadcast, or null — what its aiming circle
   * previews (issue #188).
   *
   * A Healing Ward is placed with the circle up and the units it will mend lit green, like
   * any area spell, though neither of its rows names an area: `[Ahwd]`/`[AIhw]` carry `Area1`
   * "-" and `UnitID1` = `ohwd`, and the radius is the ward's own — `ohwd` abilList `Aoar`,
   * `Area1` 500, the aura it stands there broadcasting. So the circle is read off the unit
   * the row summons rather than off the row, and only when that unit IS a ward
   * (UnitBalance `type`) carrying an aura: the Sentry Ward, the Serpent Ward and the Stasis
   * Trap carry none and are placed with a bare cursor.
   */
  private wardAura(def: AbilityDef, level: AbilityLevel | undefined = def.levelData[0]): { area: number; flags: string[] } | null {
    if (def.target !== "point" || !level?.summon) return null;
    const ward = this.registry.get(level.summon);
    if (!ward?.classification.includes("ward")) return null;
    for (const id of ward.abilities) {
      const aura = this.abilities.get(id);
      const area = aura?.levelData[0]?.area ?? 0;
      if (aura && area > 0 && AURA_BUFFS[aura.code]) return { area, flags: aura.targetFlags };
    }
    return null;
  }

  /** Is a target-taking order armed — a spell reticle, or an item pointed out of the
   *  inventory? Both put the same reticle up and both suppress the ground rings under the
   *  army while they do (issue #20). An armed "move" is a DROP gesture, not an aim. */
  aimingTarget(): boolean {
    if (this.armedCast) return true;
    return this.orderMode === "item" && !!this.armedItem && this.armedItem.mode !== "move";
  }

  /** Called when an order is refused, with a commandstrings.txt [Errors] key — the host
   *  (render/mapViewer.ts) turns it into the gold line above the console and the error
   *  sound. Set by the host; the sim itself has no UI. */
  onRefuse?: (errorKey: string) => void;
  /** A refusal the SIM came to after the click, said to the player it is about: here if that is
   *  who sits here, over the wire if they sit elsewhere. */
  private refuseLate(owner: number, errorKey: string): void {
    if (owner === this.localPlayer) this.onRefuse?.(errorKey);
    else if (this.matchLinkIsHost) this.matchLink?.refusePlayer(owner, errorKey);
  }
  /** The player's own string table (`GlobalStrings.fdf` + `InfoPanelStrings.fdf`), the lookup
   *  the HUD's driver answers `uiString` with — the world hover slab words its "Level N" and
   *  "Gold: N" lines from it, so a localized install hovers in its own language (issue #300). */
  uiString?: (key: string, fallback: string) => string;

  /** Execute the armed order at a screen point. Returns true when consumed
   *  (the caller should then clear the HUD's armed state); false leaves it armed —
   *  either nothing was armed, or the order was REFUSED and the player gets to
   *  click again without re-arming the spell. */
  /** Arm the Entangled Gold Mine's Load pick. False if the hold is gone or already full,
   *  which is the button's own greying-out asked again at the press. */
  armLoad(hostId: number): boolean {
    const b = this.sim.units.get(hostId);
    if (!b || this.sim.holdRoom(b) <= 0) return false;
    if (!this.controls(hostId)) return false;
    this.orderMode = "load";
    this.armedLoad = { hostId };
    return true;
  }

  /** Arm a transport's Unload All: the next ground click is where it sails/flies to put its
   *  cargo off (`Adro`/`Sdro` are point orders). False with nothing aboard — the button is
   *  greyed for the same reason. */
  armUnload(hostId: number): boolean {
    const b = this.sim.units.get(hostId);
    if (!b || !this.sim.isTransport(b) || b.garrison.length === 0) return false;
    if (!this.controls(hostId)) return false;
    this.orderMode = "unload";
    this.armedUnload = { hostId };
    return true;
  }

  /** Click on a passenger's slot in the cargo panel: put that one off where the hold stands.
   *  False when it cannot be — a Zeppelin over the lake — and nothing happens, as in the game. */
  unloadCargo(hostId: number, passengerId: number): boolean {
    if (!this.controls(hostId)) return false;
    if (this.execute(this.localPlayer, { c: "unloadone", buildingId: hostId, unitId: passengerId })) return true;
    // "Unable to land there." — commandstrings.txt [Errors] Cantland: the gold line and the
    // error sound, exactly as "Not enough gold." arrives. Only a hold the player controls with
    // that passenger still aboard gets this far, so the one thing left to refuse is the ground.
    return this.refuseOrder("Cantland");
  }

  /**
   * Board a transport with the selection: every selected unit that can ride — ground, not a
   * building, not the transport itself — is sent to it, no more of them than it has SEATS
   * for (SimWorld.holdRoom, which counts a Demolisher as two). The rest keep their orders,
   * exactly as manHold leaves the wisps a full mine cannot take. Returns whether anybody
   * took the order, so a full hold falls through to the ordinary follow.
   */
  private boardTransport(host: SimUnit, hostId: number): boolean {
    let room = this.sim.holdRoom(host);
    let any = false;
    for (const id of this.orderees) {
      if (id === hostId || room <= 0) continue;
      const u = this.sim.units.get(id);
      if (!u || !this.sim.mayRide(u) || u.garrisonCap > 0 || u.cargoSize > room) continue;
      if (this.execute(this.localPlayer, { c: "garrison", unitId: id, buildingId: hostId })) {
        any = true;
        room -= u.cargoSize;
      }
    }
    return any;
  }

  /**
   * The other way round: a TRANSPORT (or several) is selected and the click names the unit
   * to pick up — the transport's own Load, given by right-click. Each selected transport with
   * room is sent for it; the first that gets there takes it (issueLoad refuses the rest once
   * it is aboard). Returns whether any transport took the order.
   */
  private loadInto(picked: number): boolean {
    const p = this.sim.units.get(picked);
    if (!p || !this.sim.mayRide(p) || p.garrisonCap > 0 || !this.controls(picked)) return false;
    let any = false;
    for (const id of this.orderees) {
      const t = this.sim.units.get(id);
      if (!t || !this.sim.isTransport(t) || this.sim.holdRoom(t) < p.cargoSize) continue;
      if (this.execute(this.localPlayer, { c: "load", transportId: id, unitId: picked })) any = true;
    }
    return any;
  }

  /** Can anything in the selection ATTACK — does any selected unit carry a weapon? The card's
   *  Attack button hangs on it: a Goblin Zeppelin, a Wisp or a transport ship has none and the
   *  game's card has no Attack for them, while a Zeppelin grabbed with the Footmen it is about
   *  to carry still lets the group attack-move. */
  selectionCanAttack(): boolean {
    // An ENABLED weapon, as the building card asks: a unit type whose `Attacks Enabled`
    // (`uaen`) is none still carries its base's weapon rows, switched off — Test of Balance's
    // invisible Dummy is a Peasant with both of the Peasant's attacks disabled.
    // A WARD is armed and still has no Attack (nor the Stop beside it): UnitBalance `type` =
    // "Ward" is the classification whose units take no orders from the card — the Serpent Ward
    // (osp1..4, showUI1 = 1 like any tower) only ever acquires its own targets in the game.
    for (const id of this.selected) {
      const u = this.sim.units.get(id);
      if (u && !u.ward && u.weapons.some((w) => w.enabled && w.showUI)) return true;
    }
    return false;
  }

  /** Does the card's sub-group carry ATTACK GROUND — an artillery slot that is the player's to
   *  aim (SimWorld.groundWeapon)? Only of what can walk: the button is a mobile unit's
   *  (UnitFunc gives the command to the siege units, and the Cannon Tower's card has none).
   *  Asked of the FOCUSED sub-group and not of the whole selection, unlike Attack: Move,
   *  Attack and Patrol are every soldier's, but Attack Ground is the artillery's OWN command,
   *  and a Demolisher grabbed with a band of Grunts must not put it on the Grunts' card — at
   *  3,1 it sits on a cell that is theirs, and pushed whatever the Grunts keep there aside.
   *  Tab to the artillery and the button is there; a press still reaches every gun in the
   *  selection (groundAttackAt). */
  selectionCanAttackGround(): boolean {
    return this.groundGun() !== null;
  }

  /** The gun the card's Attack Ground speaks for: the first of the focused sub-group that has
   *  the command. A sub-group is one type, so its rings are everybody's in it. */
  private groundGun(): SimUnit | null {
    for (const id of this.focusedGroupIds()) {
      const u = this.sim.units.get(id);
      if (u && !u.ward && !u.building && this.sim.groundWeapon(u)) return u;
    }
    return null;
  }

  /** ATTACK GROUND at a world point for every orderee that has the command
   *  (SimWorld.issueAttackGround); the rest of a mixed group are not addressed by it and go on
   *  with what they were doing. Returns whether anybody took it — the red arrow, the attack
   *  acknowledgement and the rearm all hang on that. `treeId` when the spot is a tree the
   *  Attack command was pointed at (attackTreeAt). */
  private groundAttackAt(wx: number, wy: number, queued: boolean, treeId?: number): boolean {
    let any = false;
    for (const id of this.orderees) {
      const u = this.sim.units.get(id);
      if (!u || !this.sim.groundWeapon(u)) continue;
      if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "attackground", x: wx, y: wy, treeId }, queued })) any = true;
    }
    if (!any) return false;
    this.ack(true);
    if (!treeId) this.queueArrow(wx, wy, ATTACK_ARROW); // red, as an attack-move's
    return true;
  }

  /** Can any selected unit MOVE — does it carry the move ability's buttons (Move, Hold Position,
   *  Patrol)? The engine grants that ability to a unit with a movement type and a speed, and to
   *  nothing else: a ward, or Test of Balance's Dummy (no `umvt`, speed 0), has no Move on its
   *  card, and a press there could only be refused. Asked of the whole selection, like Attack. */
  selectionCanMove(): boolean {
    for (const id of this.selected) {
      const u = this.sim.units.get(id);
      // An UPROOTED Ancient keeps its `building` record while it walks (its queue is halted,
      // not cancelled), and is a walker all the same: WC3 gives it Move, Hold Position and Patrol.
      if (!u || (u.building && !u.uprooted) || u.baseSpeed <= 0) continue;
      if (this.registry.get(u.typeId)?.moveType !== MoveType.None) return true;
    }
    return false;
  }

  /** Is a transport among the selected units? Decides what a right-click on a friendly
   *  ground unit means — pick it up, rather than follow it. */
  private selectionHasTransport(): boolean {
    for (const id of this.orderees) {
      const u = this.sim.units.get(id);
      if (u && this.sim.isTransport(u)) return true;
    }
    return false;
  }

  /**
   * The order modes SHIFT keeps ARMED after the click it just spent.
   *
   * Queueing is the game's own ("Holding down the Shift key while issuing commands will queue
   * up orders for a specific unit" — `UI\TipStrings.txt` Tip53), and the half of it that is
   * easy to miss is that the COMMAND survives the target: press A, then shift-click three
   * bodies, and all three go on the queue without pressing A again. Ours spent the command on
   * the first target like an unmodified click, so a shift-attack was indistinguishable from a
   * plain one and there was no way to queue a second.
   *
   * Only orders that GO ON A QUEUE are on this list, a rally point among them (each shift-click
   * is one more flag — SimWorld.setRally). A minimap signal, a shop's purchaser, a cargo pick,
   * Unload All and an aimed item are each one-of-a-kind acts the sim never queues, so holding
   * shift over one must still spend it.
   */
  private static readonly REARM_ON_SHIFT = new Set(["move", "attack", "attackground", "patrol", "repair", "harvest", "rally"]);

  /**
   * The command a shift-click (in the world or on the minimap) put back after spending it, or
   * null. The SHIFT KEY is what keeps that command armed, so letting go of it is what puts it
   * away and returns the card to its own buttons (issue #200) — the order-mode twin of the
   * shift-queued building ghost (issue #123). A command merely pressed off the card is NOT
   * marked, so a stray tap of shift while aiming one is not a cancel.
   */
  private shiftRearmed: RtsController["orderMode"] = null;

  /**
   * Put away whatever the cursor is holding: an armed order, a spell or an item being aimed, an
   * item being carried between pockets, a purchaser or passenger pick. Nothing is ordered.
   * Answers whether there was anything, so the caller can drop the console's highlight.
   */
  cancelAim(): boolean {
    this.shiftRearmed = null;
    if (!this.orderMode) return false;
    this.orderMode = null;
    this.armedCast = null;
    this.armedItem = null;
    this.armedLoad = null;
    this.armedUnload = null;
    this.armedShopUser = null;
    return true;
  }

  /**
   * Shift came back up. Disarms the command a shift-click kept armed, if it is still the one
   * armed, and answers whether it did — the caller then drops the console's highlight.
   */
  releaseShift(): boolean {
    const mode = this.shiftRearmed;
    this.shiftRearmed = null;
    if (mode === null || this.orderMode !== mode) return false;
    this.orderMode = null;
    return true;
  }

  /**
   * A click that aims the armed command. Answers whether the command was SPENT — the caller
   * uses it to drop the console's highlight — so a refusal (which leaves the reticle up for
   * another try) and a shift-click (which leaves the command armed for the next target)
   * both answer false.
   */
  orderClickAt(cssX: number, cssY: number, queued = false): boolean {
    const rearm = queued && this.orderMode !== null && RtsController.REARM_ON_SHIFT.has(this.orderMode)
      ? this.orderMode
      : null;
    const spent = this.aimArmedOrder(cssX, cssY, queued);
    // Spent AND queueable: put the command back exactly as it was. Nothing else is restored —
    // `armedCast`/`armedItem`/`armedLoad` belong to modes that are not on the list above.
    if (spent && rearm !== null) {
      this.orderMode = rearm;
      this.shiftRearmed = rearm;
      return false;
    }
    return spent;
  }

  private aimArmedOrder(cssX: number, cssY: number, queued: boolean): boolean {
    // The Minimap Signal aimed at the game world ("Targeting a position on the minimap or in the
    // game world…", MINIMAPSIGNALTOOLTIP_UBER). A click that finds no ground keeps it armed.
    if (this.orderMode === "signal") {
      const ground = this.groundPoint(cssX, cssY);
      if (!ground) return false;
      this.orderMode = null;
      this.onSignal(ground[0], ground[1]);
      return true;
    }
    // Nominating a shop's purchaser is checked BEFORE the "do I control the selection"
    // gate: the selection here is the SHOP, and the whole point of a neutral Goblin
    // Merchant is that nobody controls it. What must be controllable is the unit picked.
    if (this.orderMode === "selectuser") {
      const shopId = this.armedShopUser?.shopId;
      const picked = this.pickAt(cssX, cssY, this.aimPrefers());
      if (shopId === undefined) {
        this.orderMode = null;
        this.armedShopUser = null;
        return true;
      }
      // A refused pick keeps the order armed so the player can click again, exactly as a
      // refused cast does — you aimed at the wrong thing, you did not cancel the command.
      // The two refusals are the game's own, and it has a string for precisely this
      // ability: "Select a unit with an inventory." (commandstrings.txt Inventoryinteract).
      // An ILLUSION is refused with that same string rather than "no patron nearby": its six
      // slots are a picture (docs/illusions.md — inert copies it cannot use, drop or fill), so
      // as far as a shop is concerned it is a unit without an inventory, standing right there.
      const target = picked === null ? undefined : this.sim.units.get(picked);
      if (!target || !this.controls(picked!) || !target.inventory.length || target.isIllusion) return this.refuseOrder("Inventoryinteract");
      if (!this.execute(this.localPlayer, { c: "shopbuyer", shopId, unitId: picked! })) return this.refuseOrder("Neednearbypatron");
      this.orderMode = null;
      this.armedShopUser = null;
      return true;
    }
    // Loading a cargo hold reads the same way round as the shop pick above — the SELECTION is
    // the mine and the click names the wisp — so it is answered before the "do I control the
    // selection" gate, and a refused pick keeps the order armed for another click.
    if (this.orderMode === "load") {
      const hostId = this.armedLoad?.hostId;
      if (hostId === undefined) {
        this.orderMode = null;
        return true;
      }
      const picked = this.pickAt(cssX, cssY, this.aimPrefers());
      const p = picked === null ? undefined : this.sim.units.get(picked);
      const host = this.sim.units.get(hostId);
      if (host && this.sim.isTransport(host)) {
        // A TRANSPORT's Load: the Zeppelin sets off for the unit and the unit for the
        // Zeppelin (SimWorld.issueLoad). "Unable to load target." — [Errors] Canttransport —
        // for a building, a flier, a foe, or nobody at all. A hold with no SEATS left for
        // this passenger has its own line: `Noroom` "Cargo capacity unavailable." (issue #299).
        if (p && picked !== null && this.controls(picked) && this.sim.holdRoom(host) < p.cargoSize) return this.refuseOrder("Noroom");
        if (!p || picked === null || !this.controls(picked) || !this.execute(this.localPlayer, { c: "load", transportId: hostId, unitId: picked })) return this.refuseOrder("Canttransport");
        this.orderMode = null;
        this.armedLoad = null;
        return true;
      }
      // "Must target a Peon." — commandstrings.txt [Errors] Targetbunkerunit, which is the
      // line the Orc Burrow's own Load already refuses with. Same hold, same answer.
      if (!p || picked === null || !this.controls(picked) || !p.worker) return this.refuseOrder("Targetbunkerunit");
      if (!this.execute(this.localPlayer, { c: "garrison", unitId: picked, buildingId: hostId })) return this.refuseOrder("Targetbunkerunit");
      this.orderMode = null;
      this.armedLoad = null;
      return true;
    }
    // …and a NEUTRAL building's Reveal is armed over a selection of nothing controllable (the
    // Goblin Laboratory), so it is the one cast that must not fall through the gate below.
    const neutral = this.orderMode === "cast" && this.armedCast?.shopId ? this.armedCast : null;
    if (neutral) {
      const hit = this.groundHitAt(cssX, cssY);
      if (!hit) return this.refuseOrder("Canttargetloc");
      return this.fireNeutralCast(neutral, hit[0], hit[1]);
    }
    if (!this.orderMode || this.selected.size === 0 || !this.hasControllable()) {
      this.orderMode = null;
      return false;
    }
    const mode = this.orderMode;
    // A cast is the one order that can be REFUSED, so it validates before anything is
    // torn down: an invalid target must leave orderMode/armedCast exactly as they were
    // (the reticle is derived from them each frame, so that alone keeps it on screen).
    // Every other mode is unconditionally consumed, as before.
    if (mode === "cast") {
      const cast = this.armedCast;
      if (!cast) {
        this.orderMode = null;
        return true;
      }
      if (cast.target === "unit") {
        // An ITEM under the cursor, for a spell that may be aimed at one (castAtItem). Asked
        // first and only taken when a caster accepts it, so every other unit spell is untouched.
        const ig = this.groundPoint(cssX, cssY);
        const it = ig ? this.itemAt(ig[0], ig[1], ITEM_PICK_RADIUS) : null;
        if (it && this.castAtItem(cast.code, it.id, queued)) {
          this.orderMode = null;
          this.armedCast = null;
          this.flashRing(it.x, it.y, ITEM_RING_RADIUS, FLASH_YELLOW, true);
          return true;
        }
        let picked = this.pickAt(cssX, cssY, this.aimPrefers(), false, "aim");
        // A MASS TELEPORT dropped on the GROUND — in the yard of a town hall, between the
        // buildings of a base — means the friendly body nearest that spot, as the same click
        // on the minimap does (teleportDestNear). Every other unit spell still wants the unit.
        if (picked === null && cast.code === "AHmt") {
          const hit = this.groundHitAt(cssX, cssY);
          if (hit) picked = this.teleportDestNear(cast.code, hit[0], hit[1]);
        }
        const err = this.castRefusal(cast.code, picked ?? 0);
        if (err !== null) return this.refuseOrder(err);
        this.orderMode = null;
        this.armedCast = null;
        this.castFromSelection(cast.code, picked!, 0, 0, queued);
        return true;
      }
      // ENTANGLE GOLD MINE, aimed at a mine (the card arms it as a point — mines are not units).
      // The click names the rock; each tree in the selection walks to a spot it can entangle
      // from, roots, and the roots go out as it plants (SimWorld.issueEntangleAt).
      if (cast.code === "Aent") {
        const g = this.groundHitAt(cssX, cssY);
        const mine = g ? this.minePickAt(g[0], g[1], 320).mine : null;
        if (!mine) return this.refuseOrder("Targgetmine"); // "Must target a gold mine."
        const trees = [...this.orderees].filter((id) => this.sim.units.get(id)?.abilities.some((a) => a.code === "Aent" && a.level >= 1));
        const err = this.bestRefusal((id) => (trees.includes(id) ? this.sim.entangleRefusal(id, mine.id) : "Targgetmine"));
        if (err !== null) return this.refuseOrder(err);
        this.orderMode = null;
        this.armedCast = null;
        let any = false;
        for (const id of trees) {
          if (this.sim.entangleRefusal(id, mine.id) !== null) continue;
          if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "entangleat", mineId: mine.id }, queued })) any = true;
        }
        if (any) this.flashTarget(mine.x, mine.y, mine.radius * MINE_RING_SCALE);
        return true;
      }
      // A spell aimed at a TREE — War Club (`[Agra] targs1 = tree`), Eat Tree on an uprooted
      // Ancient — names a TRUNK, picked off the click the way a harvest click picks one: the
      // raised tree plane, then the nearest trunk within 140. The sim takes the tree nearest the
      // aim point inside the caster's own radius (SimWorld.grabTree), so the raw ground hit
      // under a click on a tree's crown pulled nothing at all — the Giant played his pull and
      // stood there with no club. Snapped to the trunk, and flashed as a harvest click on a
      // trunk is: the ring and the tree's pulse.
      //
      // "Aimed at a tree" is a row that names `tree` and NO unit kind. Naming it beside one is
      // a different statement — that the effect also reaches trees: every Dispel Magic is
      // `air,ground,ward,invu,vuln,tree`, Flame Strike and Earthquake and Volcano list it after
      // `ground,structure` — and asking only "does it mention tree" refused all of those on
      // open ground with "Must target a tree."
      if (aimsAtTree(this.abilityDefByCode(cast.code)?.targetFlags)) {
        const tree = this.treeAimAt(cssX, cssY);
        if (!tree) return this.refuseOrder("Targettree"); // "Must target a tree."
        const err = this.castRefusal(cast.code, 0, tree.x, tree.y);
        if (err !== null) return this.refuseOrder(err);
        this.orderMode = null;
        this.armedCast = null;
        if (this.castFromSelection(cast.code, 0, tree.x, tree.y, queued)) {
          this.flashTree(tree);
        }
        return true;
      }
      const hit = this.groundHitAt(cssX, cssY); // point-target spell
      if (!hit) return this.refuseOrder("Canttargetloc"); // "Unable to target there."
      // The POINT goes with the question: a refusal can depend on what is at the spot you
      // clicked, not just on the caster (an Ancestral Spirit aimed where nobody fell answers
      // "There are no corpses of friendly units nearby."). Every other point spell ignores it.
      const err = this.castRefusal(cast.code, 0, hit[0], hit[1]);
      if (err !== null) return this.refuseOrder(err);
      this.orderMode = null;
      this.armedCast = null;
      this.castFromSelection(cast.code, 0, hit[0], hit[1], queued);
      return true;
    }
    // An aimed ITEM refuses like a cast: a staff pointed at the wrong thing leaves the order
    // armed and says why, rather than eating the click. Checked before orderMode is torn
    // down, for the same reason the cast branch above is — a refusal must leave the reticle
    // exactly where it was, and the reticle is derived from these two fields each frame.
    //
    // Arming already refused a cooling-down item, but a SHARED cooldown group can start one
    // in between (drinking a potion cools every potion), so both aimed modes re-check here.
    const aimedItem = mode === "item" && this.armedItem?.mode !== "move" ? this.armedItem : null;
    if (aimedItem) {
      const id = this.primary;
      if (id === null || !this.controls(id)) {
        this.orderMode = null;
        this.armedItem = null;
        return true;
      }
      // An item aimed at a TREE is the spell aimed at one (above): the same trunk off the click,
      // the same line for a click on none, the same ring and pulse. DotA's Ancient Tango is the
      // stock `Aeat` sold as an item.
      if (aimsAtTree(this.abilities.get(aimedItem.abilityId ?? "")?.targetFlags)) {
        const err = this.sim.itemReadyError(id, aimedItem.slot);
        if (err !== null) return this.refuseOrder(err);
        const tree = this.treeAimAt(cssX, cssY);
        if (!tree) return this.refuseOrder("Targettree"); // "Must target a tree."
        this.orderMode = null;
        this.armedItem = null;
        if (this.execute(this.localPlayer, { c: "useitem", unitId: id, slot: aimedItem.slot, targetId: 0, x: tree.x, y: tree.y, queued })) this.flashTree(tree);
        return true;
      }
      const point = aimedItem.mode === "usepoint";
      const picked = point ? null : this.pickAt(cssX, cssY, this.aimPrefers(), false, "aim");
      const err = point
        ? this.sim.itemReadyError(id, aimedItem.slot)
        : this.sim.itemUseError(id, aimedItem.slot, picked ?? 0, true); // out of reach walks (SimWorld.useItem)
      if (err !== null) return this.refuseOrder(err);
      const hit = point ? this.groundHitAt(cssX, cssY) : null;
      if (point && !hit) return this.refuseOrder("Canttargetloc"); // "Unable to target there."
      // …and the unplayable black is a spot the ray CAN hit and the map still has no room in
      // (issue #117). Same line the spells get — a Dagger of Escape aimed past the edge is
      // "Targeted location is outside of the map boundary.", and keeps its charge.
      if (hit && !this.sim.inPlayableArea(hit[0], hit[1])) return this.refuseOrder("Outofbounds");
      const spot = hit ? this.sim.itemPointRefusal(id, aimedItem.slot, hit[0], hit[1]) : null;
      if (spot !== null) return this.refuseOrder(spot); // too far from a town hall for a Town Portal, …
      this.orderMode = null;
      this.armedItem = null;
      this.execute(this.localPlayer, {
        c: "useitem", unitId: id, slot: aimedItem.slot, targetId: picked ?? 0,
        x: hit?.[0] ?? 0, y: hit?.[1] ?? 0, queued,
      });
      return true;
    }
    // ATTACK GROUND is aimed at the GROUND, whatever is standing on it — that is the command's
    // whole point (a shell dropped where the enemy will be, or into fog nobody can see into),
    // so the click is never a unit pick. A point the ray finds no ground for, or one past the
    // map's edge, is refused and stays armed, as a point spell's is.
    if (mode === "attackground") {
      const hit = this.groundHitAt(cssX, cssY);
      if (!hit) return this.refuseOrder("Canttargetloc"); // "Unable to target there."
      if (!this.sim.inPlayableArea(hit[0], hit[1])) return this.refuseOrder("Outofbounds");
      if (!this.groundAttackAt(hit[0], hit[1], queued)) return this.refuseOrder("Notinrange");
      this.orderMode = null;
      return true;
    }
    // GATHER is aimed at a resource the worker works, and refuses anything else as a cast does.
    if (mode === "harvest") return this.harvestAt(cssX, cssY, queued);
    // An aimed ATTACK at a THING refuses like a cast, and for the same reason: a tower cannot
    // walk to what you point it at, so a target outside its weapon range is an order it can
    // never carry out. WC3 answers with [Errors] `Notinrange` — "Target is outside range." —
    // and does NOT spend the click: nothing is ordered, no acknowledgement is voiced, and the
    // reticle stays up for another try (the reticle is derived from `orderMode` each frame,
    // which is why this has to run BEFORE the teardown and the ack below).
    //
    // Only when NOBODY took it. A mixed selection that got the order away — the Footmen in it
    // can walk — is an order given, and the tower that couldn't is not worth a line.
    if (mode === "attack") {
      const picked = this.pickAt(cssX, cssY, this.aimPrefers(), true, "order");
      const prim = this.primary !== null ? this.sim.units.get(this.primary) : undefined;
      // The ACTIVE unit is a target like any other member of the group (issue #178): the rest of
      // the selection force-attacks it and it alone sits the order out (`id !== picked` below).
      // Excluding it here threw the click away into an attack-move onto the ground under it.
      const target = picked !== null ? this.sim.units.get(picked) : undefined;
      if (target && prim && picked !== null) {
        // The Attack command FORCE-attacks whatever is under the cursor — including
        // friendly/own units and buildings (WC3 force attack).
        let any = false;
        for (const id of this.orderees) if (id !== picked && this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "attack", targetId: picked, force: true, solo: this.soloOrder(picked) }, queued: queued })) any = true;
        if (any) {
          this.orderMode = null;
          this.ack(true);
          this.flashAttack(target.x, target.y, this.byId.get(picked)?.selRadius ?? target.radius, this.liftOver(this.byId.get(picked), target.x, target.y), picked);
          return true;
        }
        if (this.onlyOrderee(picked)) return this.refuseOrder("Notself"); // "Unable to target self."
        if (this.refuseAttackTarget(picked, true)) return false; // a tower pointed past its range, or an invulnerable target
      }
      // …or an ITEM lying on the ground (issue #186): the Attack command is the one gesture that
      // strikes an item rather than picking it up (a right-click picks it up).
      if (!target && this.attackItemAt(cssX, cssY, queued)) {
        this.orderMode = null;
        this.ack(true);
        return true;
      }
      // …or a TREE under the cursor. Whoever carries a weapon that may strike one (a Ghoul, a
      // worker — SimWorld.weaponVsTree) swings at the trunk; this is the Attack command's
      // answer and never a right-click's, which gathers (sendToTrees). The rest of a mixed
      // group falls through to the attack-move below, as it did before trees were a target.
      if (!target && this.attackTreeAt(cssX, cssY, queued)) {
        this.orderMode = null;
        this.ack(true);
        return true;
      }
      // Nothing under the cursor: fall through to the attack-MOVE on the ground point below.
    }
    this.orderMode = null;
    if (mode === "item") {
      const armed = this.armedItem;
      this.armedItem = null;
      const id = this.primary;
      if (!armed || id === null || !this.controls(id)) return true;
      // "move": the carried item goes to whatever was clicked — a SHOP buys it back (WC3 sells
      // by exactly this gesture: right-click the item, then click the Goblin Merchant / Arcane
      // Vault / Marketplace), an allied hero is handed it, and bare ground gets it dropped.
      const picked = this.pickAt(cssX, cssY, (other) => other !== id);
      const to = picked !== null ? this.sim.units.get(picked) : undefined;
      // An UNDROPPABLE item goes nowhere by this gesture — not to a shop, not to another hero,
      // not onto the grass (docs/items.md) — and the sim refuses all three; this is the line
      // that says so: [Errors] `Cantdrop` "Item must remain in your inventory." (issue #299).
      const stays = this.sim.itemLeaveError(id, armed.slot);
      if (stays !== null) {
        this.refuseOrder(stays);
        return true;
      }
      // …and a shop that will not TRADE with you is not a shop for this gesture: an enemy's
      // Vault deals in items but takes none of yours (SimWorld.canUseShop), so the click
      // falls through to the ordinary drop rather than sending a sale that must be refused.
      if (to && picked !== null && picked !== id && this.sim.canPawnAt(to) && this.sim.shopServes(picked, this.localPlayer)) {
        this.execute(this.localPlayer, { c: "sellitem", unitId: id, slot: armed.slot, shopId: picked });
      } else if (to && picked !== null && picked !== id && to.inventory.length && (this.controls(picked) || this.sim.allied(this.sim.units.get(id)!, to))) {
        // Your own hero or an ALLY's: either takes the item (or, full up, has it set down at
        // its feet — SimWorld.transferItem). An enemy hero is just ground to drop it on.
        this.execute(this.localPlayer, { c: "giveitem", unitId: id, slot: armed.slot, targetId: picked });
      } else {
        const hit = this.groundHitAt(cssX, cssY);
        if (hit) {
          this.execute(this.localPlayer, { c: "dropitem", unitId: id, slot: armed.slot, x: hit[0], y: hit[1], queued: queued || armed.queued === true });
          this.queueArrow(hit[0], hit[1], MOVE_ARROW); // green move feedback — the hero walks over to drop
        }
      }
      return true;
    }
    if (mode !== "rally") this.ack(mode === "attack"); // rally is a building order — no unit voice
    if (mode === "rally") {
      const r = this.resolveRally(cssX, cssY);
      if (r) this.plantRally(r, queued);
      return true;
    }
    if (mode === "unload") {
      // Unload All is a POINT order: the transport goes there and puts its cargo off one
      // body at a time (SimWorld.issueUnloadAt). Green move feedback, because that is what
      // the transport does first; a spot it cannot reach or cannot unload at is not a
      // refusal of the order — it goes as near as it can and hovers.
      const armed = this.armedUnload;
      this.armedUnload = null;
      const hit = this.groundHitAt(cssX, cssY);
      if (!armed || !hit) return true;
      if (this.execute(this.localPlayer, { c: "unloadat", unitId: armed.hostId, x: hit[0], y: hit[1] })) this.queueArrow(hit[0], hit[1], MOVE_ARROW);
      return true;
    }
    if (mode === "repair") {
      this.repairAt(this.pickAt(cssX, cssY, this.aimPrefers()), queued);
      return true;
    }
    if (mode === "move") {
      // A Move command AIMED AT A UNIT OR BUILDING means "go to THAT thing", so its
      // destination is the target's CENTRE — not wherever the click ray happens to meet the
      // terrain. Those two are not the same point: a model is drawn standing up the screen
      // from the ground it occupies, so clicking a barracks near its roof puts the ground
      // hit a couple of hundred units BEHIND it while clicking near its doorstep puts it in
      // front. The group was being sent to a different place depending on which part of the
      // same building was clicked. Aiming at the centre also gets the whole formation
      // packing in around the target, which is what a surround is.
      //
      // And no ground arrow: the arrow marks a spot on the terrain, and this order does not
      // name one. Feedback is the target's own ring flashing, exactly as a right-click on it
      // gives — green for our own, yellow for anyone else's (the colours the ring already
      // uses), sized to the footprint for a building and to the constant unit ring
      // otherwise, and lifted to a flyer's altitude so it hugs the model.
      const picked = this.pickAt(cssX, cssY, this.aimPrefers());
      const target = picked !== null ? this.sim.units.get(picked) : undefined;
      if (target && picked !== null) {
        const e = this.byId.get(picked);
        const prim = this.primary !== null ? this.sim.units.get(this.primary) : undefined;
        const own = !!prim && target.owner === prim.owner;
        this.groupMoveTo(target, picked, queued);
        this.flashRing(target.x, target.y, e?.selRadius ?? target.radius, own ? FLASH_GREEN : FLASH_YELLOW, !!target.building, this.liftOver(e, target.x, target.y), picked);
        return true;
      }
    }
    const dpr = this.dpr();
    this.screen[0] = cssX * dpr;
    this.screen[1] = cssY * dpr;
    this.host.camera.screenToWorldRay(this.ray, this.screen, this.host.viewport());
    const hit = this.groundHit();
    if (!hit) return true;
    this.groundOrder(mode, hit[0], hit[1], queued);
    return true;
  }

  /** The ground-point form of an armed order: patrol / attack-move / move to a world
   *  point. Shared by a click in the world (orderClickAt, once the ray has hit the
   *  terrain) and a click on the MINIMAP, which resolves straight to a world point. */
  private groundOrder(mode: "move" | "attack" | "attackground" | "patrol", wx: number, wy: number, queued: boolean): void {
    if (mode === "attackground") {
      this.groundAttackAt(wx, wy, queued);
      return;
    }
    // Every arrow here is gated on the order having been TAKEN by somebody. A ground marker is
    // a promise that something is on its way to that spot, and a selection with nothing in it
    // that can walk — a tower, a rooted Ancient — must not leave one behind (issueMove /
    // issueAttackMove / issuePatrol all refuse outright for a unit that cannot pursue).
    if (mode === "patrol") {
      let any = false;
      for (const id of this.orderees) if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "patrol", x: wx, y: wy }, queued: queued })) any = true;
      if (any) this.queueArrow(wx, wy, MOVE_ARROW);
    } else if (mode === "attack") {
      // distinct formation slot per unit (like move)
      if (this.groupAttackMove(wx, wy, queued)) this.queueArrow(wx, wy, ATTACK_ARROW); // red a-move feedback
    } else {
      if (this.groupMove(wx, wy, queued)) this.queueArrow(wx, wy, MOVE_ARROW); // spread the group into a formation
    }
  }

  /** A click on the MINIMAP, already resolved to a world point (issue #64). The minimap
   *  can only name a POINT — it has no unit picking — so the orders it carries are the
   *  ground-point ones: right-click moves, and an armed A-move / patrol / rally lands at
   *  the point, exactly as a click on the terrain would. Right-click also cancels an armed
   *  order (WC3), like right-clicking the world.
   *
   *  A SPELL (or an item) is never aimed at the minimap — the real game won't let you fire
   *  one blind at a map pixel, and neither do we: the click is swallowed and the spell stays
   *  armed, waiting for a real target in the world. The exceptions are the journeys (Town
   *  Portal, Mass Teleport — minimapTeleport) and the REVEALS (minimapReveal), whose whole
   *  point is a place the player is not looking at.
   *
   *  "ordered" → the click became a command (the HUD clears its armed highlight and must
   *  NOT pan); "ignored" → consumed, and whatever is armed stays armed (the click does
   *  nothing rather than mis-firing or panning out from under the player mid-aim);
   *  "none" → not a command at all (a plain left-click, which pans the camera). */
  minimapClick(wx: number, wy: number, right: boolean, queued: boolean): "ordered" | "ignored" | "none" {
    const mode = this.orderMode;
    // An armed signal spent on the minimap — before the selection gate below, since a signal
    // is nobody's order. A right-click disarms it, as it disarms every armed order.
    if (mode === "signal") {
      this.orderMode = null;
      if (!right) this.onSignal(wx, wy);
      return "ordered";
    }
    if (right && mode) {
      this.orderMode = null; // right-click disarms a pending target (WC3), never orders
      this.armedCast = null;
      this.armedItem = null;
      this.armedLoad = null;
      this.armedUnload = null;
      return "ordered";
    }
    // A NEUTRAL building's Reveal is armed with the Goblin Laboratory selected — nothing the
    // player controls — so it is aimed before the gate that would disarm it.
    const neutral = mode === "cast" && this.armedCast?.shopId ? this.armedCast : null;
    if (neutral) return this.fireNeutralCast(neutral, wx, wy) ? "ordered" : "ignored";
    if (!this.selected.size || !this.hasControllable()) {
      if (mode) {
        this.orderMode = null;
        this.armedCast = null;
        this.armedItem = null;
        this.armedLoad = null;
        this.armedUnload = null;
        return "ordered";
      }
      return "none";
    }
    // A Town Portal or a Mass Teleport is the exception below, and the reason there is one:
    // both are journeys to wherever the army is NOT, which is what the minimap is for.
    const teleport = this.minimapTeleport(wx, wy, queued);
    if (teleport) return teleport;
    // …and a REVEAL is the other: it looks at a place, and the places worth looking at are the
    // ones the player cannot see (REVEAL_CODES).
    const reveal = this.minimapPoint(wx, wy, queued);
    if (reveal) return reveal;
    // A spell, an item, a repair, a GATHER or a shop's purchaser pick is aimed at a thing in
    // the WORLD, never at the minimap — swallow the click and leave it armed (right-click,
    // above, is how you back out of one). A tree or a mine on the minimap is a pixel, not a
    // node, and there is no picking either of them out of it.
    if (mode === "harvest") this.refuseOrder(this.sim.gatherRefusal(this.primary ?? 0, null) ?? "Targgetresources"); // the original says so here too
    if (mode === "cast" || mode === "item" || mode === "repair" || mode === "harvest" || mode === "selectuser" || mode === "load") return "ignored";
    if (mode === "unload") {
      // Unload All is a point order and the minimap names a point as well as the ground does:
      // the transport sets off for it and unloads on arrival (SimWorld.issueUnloadAt).
      const armed = this.armedUnload;
      this.orderMode = null;
      this.armedUnload = null;
      if (armed && this.execute(this.localPlayer, { c: "unloadat", unitId: armed.hostId, x: wx, y: wy })) this.ack(false);
      return "ordered";
    }
    if (mode === "rally") {
      this.orderMode = null;
      this.plantRally({ x: wx, y: wy, kind: "point", targetId: 0 }, queued);
      if (queued) { // armed for the next flag, as below
        this.orderMode = mode;
        this.shiftRearmed = mode;
        return "ignored";
      }
      return "ordered";
    }
    if (mode) {
      // SHIFT keeps the command armed for the next waypoint, exactly as it does for a click in
      // the world (REARM_ON_SHIFT) — laying a string of attack-move points across the minimap
      // is the gesture this matters most for. "ignored" is the answer that leaves the console's
      // highlight up, which is what an armed command looks like.
      const rearm = queued && RtsController.REARM_ON_SHIFT.has(mode);
      this.orderMode = null;
      if (mode !== "attackground") this.ack(mode === "attack"); // groundAttackAt voices its own, if anybody took it
      this.groundOrder(mode, wx, wy, queued);
      if (rearm) {
        this.orderMode = mode;
        this.shiftRearmed = mode;
        return "ignored";
      }
      return "ordered";
    }
    if (!right) return "none"; // plain left-click: the HUD pans the camera
    // A building that rallies: the right-click is its flag here too, as it is in the world (moveAt).
    if (this.primary !== null && this.sim.acceptsRally(this.primary)) {
      this.plantRally({ x: wx, y: wy, kind: "point", targetId: 0 }, queued);
      return "ordered";
    }
    // Right-click with no armed order — the minimap's default (smart) command. With no unit
    // to pick, the only sensible reading of a bare point is "go there" (WC3).
    this.ack(false);
    if (this.groupMove(wx, wy, queued)) this.queueArrow(wx, wy, MOVE_ARROW);
    return "ordered";
  }

  /** A SCROLL OF TOWN PORTAL or a MASS TELEPORT aimed on the minimap — or null when what is
   *  armed is neither, and the minimap's ordinary rules apply.
   *
   *  The scroll goes to the finished hall nearest the click, and lands by the hall itself: aiming
   *  the landing is for the world alone ("You have to scroll your screen to the right location for
   *  this to work rather than clicking on the minimap", Blizzard's page on it). Mass Teleport
   *  wants "a friendly ground unit or structure" (`[AHmt]` Ubertip), and a spot on the minimap
   *  names none, so it is handed the one nearest the spot (teleportDestNear) — the same
   *  reading its world click takes when it lands on the ground beside a town hall. A refusal
   *  keeps the order armed and says why, as the same click in the world does. */
  private minimapTeleport(wx: number, wy: number, queued: boolean): "ordered" | "ignored" | null {
    const cast = this.orderMode === "cast" ? this.armedCast : null;
    if (cast?.code === "AHmt") {
      const dest = this.teleportDestNear(cast.code, wx, wy);
      if (dest === null) {
        this.refuseOrder(this.castRefusal(cast.code, 0, wx, wy) ?? "Canttargetloc");
        return "ignored";
      }
      this.orderMode = null;
      this.armedCast = null;
      this.castFromSelection(cast.code, dest, 0, 0, queued);
      return "ordered";
    }
    const item = this.orderMode === "item" ? this.armedItem : null;
    if (item?.mode === "usepoint" && this.abilities.get(item.abilityId ?? "")?.code === "AItp") {
      const id = this.primary;
      if (id === null || !this.controls(id)) {
        this.orderMode = null;
        this.armedItem = null;
        return "ordered";
      }
      const hall = this.sim.nearestHall(this.localPlayer, wx, wy);
      const err = this.sim.itemReadyError(id, item.slot) ?? (!this.sim.inPlayableArea(wx, wy) ? "Outofbounds" : hall ? null : "Notownportalhalls");
      if (err !== null || !hall) {
        this.refuseOrder(err ?? "Notownportalhalls");
        return "ignored";
      }
      this.orderMode = null;
      this.armedItem = null;
      this.execute(this.localPlayer, { c: "useitem", unitId: id, slot: item.slot, targetId: hall.id, x: hall.x, y: hall.y, queued });
      return "ordered";
    }
    return null;
  }

  /** A spell or an item that reaches ANY POINT on the map, aimed on the minimap — or null when
   *  what is armed is not one. A REVEAL (REVEAL_CODES: Far Sight, the Crystal Ball and the Arcane
   *  Tower's Reveal, the Flare Gun) is the stock game's, and it is a property of the row rather
   *  than of those codes: `Rng1` 99999 is how the table says "anywhere on the map", and a custom
   *  map's teleport says it on whatever base it was built on (DotA's Scroll of Teleportation is a
   *  Tornado, `A1R5`). It is a point order already, so the minimap's point is simply its point; a
   *  refusal keeps it armed and says why, exactly as the same click in the world does. */
  private minimapPoint(wx: number, wy: number, queued: boolean): "ordered" | "ignored" | null {
    const cast = this.orderMode === "cast" ? this.armedCast : null;
    if (cast && !cast.shopId && cast.target === "point" && (REVEAL_CODES.has(cast.code) || reachesAnywhere(this.abilityDefByCode(cast.code)))) {
      const err = this.castRefusal(cast.code, 0, wx, wy) ?? (this.sim.inPlayableArea(wx, wy) ? null : "Outofbounds");
      if (err !== null) {
        this.refuseOrder(err);
        return "ignored";
      }
      this.orderMode = null;
      this.armedCast = null;
      this.castFromSelection(cast.code, 0, wx, wy, queued);
      return "ordered";
    }
    const item = this.orderMode === "item" ? this.armedItem : null;
    const itemDef = this.abilities.get(item?.abilityId ?? "");
    if (item?.mode === "usepoint" && itemDef && (REVEAL_CODES.has(itemDef.code) || reachesAnywhere(itemDef))) {
      const id = this.primary;
      if (id === null || !this.controls(id)) {
        this.orderMode = null;
        this.armedItem = null;
        return "ordered";
      }
      const err = this.sim.itemReadyError(id, item.slot) ?? (this.sim.inPlayableArea(wx, wy) ? this.sim.itemPointRefusal(id, item.slot, wx, wy) : "Outofbounds");
      if (err !== null) {
        this.refuseOrder(err);
        return "ignored";
      }
      this.orderMode = null;
      this.armedItem = null;
      this.execute(this.localPlayer, { c: "useitem", unitId: id, slot: item.slot, targetId: 0, x: wx, y: wy, queued });
      return "ordered";
    }
    return null;
  }

  /** What a MASS TELEPORT aimed at a SPOT rather than at a unit is taken to mean: of the units
   *  the cast may legally be aimed at — the sim's own answer (castRefusal), the rule a click on
   *  the unit itself is held to — the one whose BODY is nearest the spot.
   *
   *  Measured to the edge rather than to the centre, so a click in the yard of a town hall is
   *  the hall and not the Peasant walking past it; and unbounded, as the Town Portal's own
   *  nearest-hall reading is, because a spot on the minimap is a whole region of the field.
   *  Null when nothing anywhere may be aimed at. */
  private teleportDestNear(code: string, x: number, y: number): number | null {
    let best: number | null = null;
    let bestGap = Infinity;
    for (const t of this.sim.units.values()) {
      if (t.hp <= 0) continue;
      const gap = Math.max(0, Math.hypot(t.x - x, t.y - y) - t.radius);
      if (gap >= bestGap) continue; // the cheap test first — castRefusal walks the selection
      if (this.castRefusal(code, t.id) !== null) continue;
      best = t.id;
      bestGap = gap;
    }
    return best;
  }

  // --- spellcasting ---------------------------------------------------------

  /** Ground-point pick for a screen coordinate (point-target spells, move, …). */
  private groundHitAt(cssX: number, cssY: number): [number, number] | null {
    const dpr = this.dpr();
    this.screen[0] = cssX * dpr;
    this.screen[1] = cssY * dpr;
    this.host.camera.screenToWorldRay(this.ray, this.screen, this.host.viewport());
    return this.groundHit();
  }

  /** Cast an ability from the selection. `queued` (Shift held) appends the cast to the
   *  caster's order queue instead of interrupting what it is doing.
   *
   *  An AIMED spell (a unit or a point) is cast by ONE unit, as in the game: four Dryads told
   *  to Abolish Magic on one Footman do not all spend their mana on him. The caster is the one
   *  NEAREST the target among the units that may cast it at that target right now (castError —
   *  cooldown, mana, silence and the target rules alike), so a Dryad with an empty bar is
   *  simply skipped. A unit already on its way to cast this very spell goes to the back, which
   *  is what hands the NEXT click to another Dryad rather than re-aiming the first one; and
   *  the focused sub-group (the card the button was pressed on) is asked before the rest of
   *  the selection. A NO-TARGET press (castNoTarget) still reaches everyone who knows it. */
  private castFromSelection(code: string, targetId: number, x: number, y: number, queued = false, aimed = true): boolean {
    let any = false;
    if (!aimed) {
      // An instant press goes to the FOCUSED SUB-GROUP — the units whose card the button is on —
      // not to everybody in the selection who happens to carry the ability. A FORM TOGGLE is
      // why: Bear Form and Night Elf Form are one ability (`Abrf`) read both ways, so with
      // Druids of the Claw and Bears selected together, "Bear Form" pressed on the druids' card
      // also turned every bear back into a druid. The same for every morph pair (Storm Crow,
      // Burrow, Stone Form, Uproot/Root). Only if nobody in the focused group can take it does
      // the press fall back to the whole selection (a hotkey that reached a card it is not on).
      const focused = this.focusedGroupIds().filter((id) => this.orderees.has(id));
      const pool = focused.some((id) => this.sim.castUseError(id, code) === null) ? focused : [...this.orderees];
      for (const id of pool) {
        if (this.execute(this.localPlayer, { c: "cast", unitId: id, code, targetId, x, y, queued })) any = true;
      }
      if (any) this.ack(false);
      return any;
    }
    const t = targetId ? this.sim.units.get(targetId) : undefined;
    const tx = t ? t.x : x;
    const ty = t ? t.y : y;
    const focused = new Set(this.focusedGroupIds());
    const ranked: Array<{ id: number; rank: number; d: number }> = [];
    for (const id of this.orderees) {
      const u = this.sim.units.get(id);
      if (!u || !this.controls(id) || u.isIllusion) continue;
      if (this.sim.castError(id, code, targetId, x, y) !== null) continue;
      // …and so does one in the middle of ANY spell: it would keep the press for afterwards
      // (SimWorld.keepCast), and a caster that is free now answers it now.
      const busy = (u.order === "cast" && u.pendingCast?.code === code && !u.pendingCast.fired) || this.sim.isCasting(id);
      ranked.push({ id, rank: (focused.has(id) ? 0 : 2) + (busy ? 1 : 0), d: Math.hypot(u.x - tx, u.y - ty) });
    }
    ranked.sort((a, b) => a.rank - b.rank || a.d - b.d);
    for (const r of ranked) {
      if (!this.execute(this.localPlayer, { c: "cast", unitId: r.id, code, targetId, x, y, queued })) continue;
      any = true;
      break; // one caster — the nearest that took the order
    }
    if (any) this.ack(false);
    return any;
  }

  /** Cast an armed unit-target spell at an ITEM — one on the ground, or one in the caster's own
   *  pockets — when the spell's Targets Allowed names `item` (SimWorld.castError is the judge).
   *  One caster, as every aimed spell (castFromSelection). False when nobody may, and then
   *  nothing was ordered. Angel Arena Allstars' "Send Item" is the spell this exists for. */
  private castAtItem(code: string, itemId: number, queued: boolean, only?: number): boolean {
    for (const id of this.orderees) {
      if (only !== undefined && id !== only) continue;
      const u = this.sim.units.get(id);
      if (!u || !this.controls(id) || u.isIllusion) continue;
      if (this.sim.castError(id, code, 0, 0, 0, itemId) !== null) continue;
      if (!this.execute(this.localPlayer, { c: "cast", unitId: id, code, targetId: 0, x: u.x, y: u.y, queued, itemId })) continue;
      this.ack(false);
      return true;
    }
    return false;
  }

  /** A click on one of the primary unit's own INVENTORY buttons while a unit-target spell is
   *  armed: the item in that pocket is the target, if the spell takes items (castAtItem). The
   *  game allows exactly this — a targeting cursor may be put down on an inventory button.
   *  True when the click was the cast (and the order is disarmed). */
  castAtInventorySlot(slot: number, queued = false): boolean {
    const cast = this.orderMode === "cast" ? this.armedCast : null;
    const id = this.primary;
    if (!cast || cast.target !== "unit" || cast.shopId || id === null) return false;
    const held = this.sim.units.get(id)?.inventory[slot];
    if (!held || !this.castAtItem(cast.code, held.id, queued, id)) return false;
    this.orderMode = null;
    this.armedCast = null;
    return true;
  }

  /** A CLICK on a pocket while an order is being AIMED (a spell, Attack, Move, another item, …)
   *  names the item in it as the target; it is never a press of that item. Whoever may take an
   *  item has by now taken it (castAtInventorySlot, and useInventorySlot for an armed item whose
   *  row names `item`), so what is left is refused in the game's own words — [Errors] `Noitem`,
   *  "Unable to target items." — and stays armed for another try, as any other refused aim does.
   *  Three clicks are not this: an empty pocket (no item to aim at, so nothing happens and the
   *  order stays armed), the pocket a CARRIED item is set down in, and a second press of the
   *  armed item itself, which is the double-click. True when the click is spent. */
  refuseAimAtPocket(slot: number, placing = false): boolean {
    if (!placing && this.orderMode === null) return false;
    const armed = this.orderMode === "item" ? this.armedItem : null;
    if (armed && (armed.mode === "move" || armed.slot === slot)) return false;
    const held = this.primary === null ? null : this.sim.units.get(this.primary)?.inventory[slot];
    if (!held) return true;
    const aiming = armed?.abilityId ? this.abilities.get(armed.abilityId) : undefined;
    if (aiming && this.sim.aimsAtItems(aiming)) return false;
    this.refuseOrder("Noitem");
    return true;
  }

  /** Would a LEFT press on this pocket do anything — use the item, set a carried one down in it,
   *  or name it as the target of an aimed spell or item that takes items? The HUD asks before it
   *  sinks the button: an item that is only worn (Gloves of Haste) takes no press. */
  pocketTakesPress(slot: number): boolean {
    const armed = this.orderMode === "item" ? this.armedItem : null;
    if (armed?.mode === "move") return true;
    const id = this.primary;
    const held = id === null ? null : this.sim.units.get(id)?.inventory[slot];
    if (id === null || !held || !this.controls(id)) return false;
    if (this.items.get(held.itemId)?.usable) return true;
    const cast = this.orderMode === "cast" ? this.armedCast : null;
    if (cast) return cast.target === "unit" && !cast.shopId && this.sim.castError(id, cast.code, 0, 0, 0, held.id) === null;
    const aiming = armed?.abilityId ? this.abilities.get(armed.abilityId) : undefined;
    return !!aiming && this.sim.aimsAtItems(aiming);
  }

  /** Can ANY unit in the selection cast this at that target? Returns null when one can,
   *  else why the best-placed one can't — with a whole group selected WC3 reports a single
   *  reason, and the one that gets furthest through the checks is the informative one
   *  ("Not enough mana." beats "Must target an enemy unit." from a unit that lacks the
   *  spell entirely). CAST_ERROR_RANK orders them; the last is the most specific. */
  private castRefusal(code: string, targetId: number, x = 0, y = 0): string | null {
    return this.bestRefusal((id) => this.sim.castError(id, code, targetId, x, y));
  }

  /** The same question one step earlier: can ANY unit in the selection USE this ability at
   *  all — spell known, not silenced, off cooldown, mana paid — with no target chosen yet
   *  (SimWorld.castUseError). */
  private castUseRefusal(code: string): string | null {
    return this.bestRefusal((id) => this.sim.castUseError(id, code));
  }

  /** Reduce a per-unit refusal over the selection to the ONE reason to say out loud. */
  private bestRefusal(errorOf: (unitId: number) => string | null): string | null {
    let worst: string | null = null;
    let worstRank = -1;
    for (const id of this.orderees) {
      if (!this.controls(id)) continue;
      const err = errorOf(id);
      if (err === null) return null; // someone can cast — the order stands
      const rank = castErrorRank(err);
      if (rank >= worstRank) {
        worstRank = rank;
        worst = err;
      }
    }
    return worst;
  }

  /** Arm a target-taking spell: the reticle goes up and the NEXT click aims it.
   *
   *  Unless the press itself is refusable. WC3 does not hand you a reticle for a spell the
   *  caster can't cast — press Storm Bolt with no mana and you get "Not enough mana." right
   *  there, with the cursor left alone; you never get to pick a target for a cast that was
   *  never going to leave the ground (issue #110). Warsmash keeps the same gate at the same
   *  place (`MeleeUI.onClick` enters targeting mode only `if (isUseOk())`).
   *
   *  Returns true when the spell is armed and the HUD should show it. */
  /**
   * A unit that would have cast the armed spell has just begun casting ANOTHER one — so the
   * targeting is dropped, normal reticle and AoE circle alike.
   *
   * The case this is for is an autocast: a Priest with Heal on autocast, aimed at somebody
   * with Dispel Magic, starts healing on his own. The Dispel the player was holding is not
   * going to be cast by a unit that is busy with something else, and in the game the cursor
   * goes back to the hand the moment he does. Asked of the cast STARTS (`drainCastStarts`, and
   * the client's payload of the same) so it holds for a trigger's order as much as for an
   * autocast, and on a client exactly as on the host.
   *
   * Only the units that could have answered the click count — the ones in the selection that
   * carry the armed ability's code; a Sorceress autocasting Slow beside those Priests aimed
   * nothing. An aimed ITEM belongs to the primary unit alone, and an item being CARRIED to
   * another pocket is not an aimed order at all.
   */
  private disarmOnCast(starts: ReadonlyArray<{ casterId: number }>): void {
    const cast = this.orderMode === "cast" ? this.armedCast : null;
    const item = this.orderMode === "item" && this.armedItem?.mode !== "move" ? this.armedItem : null;
    if (!cast && !item) return;
    for (const s of starts) {
      if (item) {
        if (s.casterId !== this.primary) continue;
      } else if (!this.selected.has(s.casterId) || !this.sim.units.get(s.casterId)?.abilities.some((a) => a.code === cast!.code)) {
        continue;
      }
      this.orderMode = null;
      this.armedCast = null;
      this.armedItem = null;
      this.onDisarmed?.();
      return;
    }
  }

  /** Arm a NEUTRAL building's point ability for the local player — the Goblin Laboratory's
   *  Reveal. Refused at the press, as a cast with no mana is, when the player has nobody at
   *  the door or cannot pay (SimWorld.neutralCastRefusal). Aimed with a bare reticle (it is a
   *  REVEAL, NO_AOE_CURSOR) in the world or on the minimap. */
  armNeutralCast(shopId: number, abilityId: string): boolean {
    const found = this.sim.neutralCastAbility(shopId, abilityId);
    if (!found) return false;
    const err = this.sim.neutralCastRefusal(shopId, this.localPlayer, abilityId);
    if (err !== null) return this.refuseOrder(err);
    // Spy / Charge Gold and Lumber have no aim (SimWorld.NEUTRAL_INSTANT_CODES): the press IS
    // the order, sent at the building's own spot, and nothing is left armed.
    if (SimWorld.NEUTRAL_INSTANT_CODES.has(found.ab.code)) {
      const shop = this.sim.units.get(shopId);
      if (shop) this.execute(this.localPlayer, { c: "neutralcast", shopId, abilityId, x: shop.x, y: shop.y });
      return false;
    }
    this.armedCast = { code: found.ab.code, target: "point", area: 0, shopId, abilityId };
    this.orderMode = "cast";
    return true;
  }

  /** Spend an armed neutral press (armNeutralCast) at a world point. Refusals keep it armed. */
  private fireNeutralCast(cast: { shopId?: number; abilityId?: string }, x: number, y: number): boolean {
    const shopId = cast.shopId ?? 0;
    const abilityId = cast.abilityId ?? "";
    const err = this.sim.neutralCastRefusal(shopId, this.localPlayer, abilityId) ?? (this.sim.inPlayableArea(x, y) ? null : "Outofbounds");
    if (err !== null) return this.refuseOrder(err);
    this.orderMode = null;
    this.armedCast = null;
    this.execute(this.localPlayer, { c: "neutralcast", shopId, abilityId, x, y });
    return true;
  }

  armCast(code: string, target: "unit" | "point", area = 0): boolean {
    const err = this.castUseRefusal(code);
    if (err !== null) {
      this.refuseOrder(err);
      return false;
    }
    // `area` arrives already zeroed for the point spells that arm with NO circle — a
    // directional wave's `Area` is its width at the caster rather than a radius at the
    // cursor, Far Sight's is a radius of REVEALED MAP that catches no units (see
    // `aoeCursorRadius`/`NO_AOE_CURSOR` for which, and why). The guard is repeated here
    // because `armedCast.area` is what every piece of AoE aiming feedback keys off, and a
    // caller that hands over a raw `Area1` must not be able to conjure a circle the real
    // client does not draw.
    this.armedCast = { code, target, area: NO_AOE_CURSOR.has(code) ? 0 : area };
    this.orderMode = "cast";
    return true;
  }

  /** Refuse the armed order: tell the player why and LEAVE IT ARMED. WC3 doesn't spend
   *  your click on a target it won't accept — the reticle stays up so the next click can
   *  aim properly, and only Escape/right-click disarms. */
  private refuseOrder(errorKey: string): boolean {
    this.onRefuse?.(errorKey);
    return false;
  }

  /** Say why an attack order nobody took was refused, when the sim has a line for it: the
   *  TOWER's — it cannot walk to what you pointed at, so a target outside its range answers
   *  "Target is outside range." rather than eating the click — the target's KIND or its Spell
   *  Immunity against a magic attack (a Phoenix on a Phoenix), and the INVULNERABLE target's,
   *  which only a deliberate Attack command hears (`commanded`; see attackRefusal). The target
   *  itself may be in the selection and is not asked: it sat the order out.
   *  Only consulted once the order has already failed for everyone, so a mixed selection that
   *  DID attack never hears it. Returns whether something was said. */
  private refuseAttackTarget(targetId: number, commanded = false): boolean {
    for (const id of this.orderees) {
      if (id === targetId) continue;
      const err = this.sim.attackRefusal(id, targetId, commanded);
      if (err) {
        this.refuseOrder(err);
        return true;
      }
    }
    return false;
  }

  /** Cast a no-target ability (Thunder Clap, Divine Shield, Avatar) immediately.
   *
   *  There is no target click coming, so THIS click is the cast and the refusal belongs
   *  here — the armed path already asks `castRefusal` before it spends the click, and this
   *  one never did: a Chemical Rage with no mana was silently eaten. The command card
   *  greys such a button rather than disabling it precisely because WC3 answers the press
   *  with "Not enough mana." (issue #98), so the answer has to actually arrive.
   *
   *  `queued` (Shift held) puts it on the END of each caster's queue, as Shift does for every other
   *  order: a Mountain King told to walk somewhere and then Shift + Thunder Clap claps when he gets
   *  there. Shift was dropped here, so every ability with no target went off at once and the order
   *  before it was lost. */
  castNoTarget(code: string, queued = false): void {
    const err = this.castRefusal(code, 0);
    if (err !== null) {
      this.refuseOrder(err);
      return;
    }
    this.castFromSelection(code, 0, 0, 0, queued, false);
  }

  // --- inventory (hero items) ----------------------------------------------

  /** The primary selected hero's 6 inventory slots for the HUD (null = empty). An
   *  empty array means the selection has no inventory (not a hero).
   *
   *  A SHOP in the selection shows its PATRON's pockets instead — the unit of OURS that
   *  takes delivery there (`shopBuyer`, the one the overhead arrow is on), so the player sees
   *  what room it has before buying. The real client does exactly this and draws every one
   *  of them DISABLED: the DIS* twin, a tooltip that is the item's name and nothing else, and
   *  no press, drag or move — the pockets belong to a unit that is not in the selection.
   *  `shopBuyer` is asked for the LOCAL player only, so two players' heroes at one counter
   *  each see their own (the nomination map is per player, and derived on every client). */
  inventorySlots(): Array<{ itemId: string; icon: string; name: string; desc: string; charges: number; cooldownLeft: number; cooldownFrac: number; usable: boolean; pawnable: boolean; sellGold: number; sellLumber: number; disabled: boolean; patronView: boolean } | null> {
    const id = this.primary;
    let u = id !== null ? this.sim.units.get(id) : undefined;
    let patronView = false;
    if (u && !u.inventory.length) {
      const patron = this.sim.shopBuyer(u.id, this.localPlayer);
      if (patron) {
        u = patron;
        patronView = true;
      }
    }
    if (!u || !u.inventory.length) return [];
    // SOMEBODY ELSE's hero — a team-mate's or an enemy's. Its pockets are shown the way a
    // shop's patron's are and for the same reason (they belong to a unit we do not command):
    // the DIS* twin, no press, no drag, no move. Unlike the patron's they keep the item's own
    // Ubertip, so a hover still says what the thing does. An ALLY's also keep the cooldown sweep
    // (the developer's rule): whether a team-mate's Healing Scroll is ready is what you plan the
    // fight around. An enemy's show none — that is knowledge the game does not hand over.
    // `Units\MiscGame.txt` names the switch for the enemy half — `DisplayEnemyInventory`, 1 in
    // The Frozen Throne and 0 in Reign of Chaos, where an opponent's hero shows no pockets at
    // all. (Widened for the reason `DisplayBuildingStatus` is, below.)
    const foreign = !patronView && !this.controls(u.id);
    const ally = foreign && this.localAlly(u.owner);
    if (foreign && !ally && gameNum("DisplayEnemyInventory") === 0) return [];
    // Stunned or asleep, the whole row is unavailable — the sim's own lock (itemsLocked), read
    // once for the six, so the buttons wear their DIS* art exactly as the command card's do.
    const disabled = patronView || foreign || this.sim.itemsLockedFor(u.id);
    return u.inventory.map((held) => {
      if (!held) return null;
      const def = this.items.get(held.itemId);
      const total = held.cooldownTotal ?? (def ? this.itemActiveCooldown(held) : 0);
      const sweep = {
        cooldownLeft: held.cooldownLeft,
        cooldownFrac: total > 0 ? Math.max(0, Math.min(1, held.cooldownLeft / total)) : 0,
      };
      if (patronView) {
        return {
          itemId: held.itemId, disabled, patronView, icon: def?.icon ?? "", name: def?.name ?? held.itemId, desc: "",
          charges: held.charges, cooldownLeft: 0, cooldownFrac: 0, usable: false, pawnable: false, sellGold: 0, sellLumber: 0,
        };
      }
      if (foreign) {
        return {
          itemId: held.itemId, disabled, patronView: true,
          icon: this.itemTextEdits.get(held.id)?.icon ?? def?.icon ?? "", name: def?.name ?? held.itemId,
          desc: def ? this.tipText(this.itemTooltips.get(held.id) ?? def.description) : "",
          charges: held.charges, ...(ally ? sweep : { cooldownLeft: 0, cooldownFrac: 0 }), usable: false, pawnable: false, sellGold: 0, sellLumber: 0,
        };
      }
      return {
        itemId: held.itemId,
        disabled,
        patronView,
        icon: this.itemTextEdits.get(held.id)?.icon ?? def?.icon ?? "", // BlzSetItemIconPath
        name: def?.name ?? held.itemId,
        // The item's own Ubertip, with its <ID,Field> value references filled in — the
        // same text the HUD shows for the item lying on the ground.
        desc: def ? this.tipText(this.itemTooltips.get(held.id) ?? def.description) : "",
        charges: held.charges,
        ...sweep,
        usable: def?.usable ?? false,
        // `ipaw` — whether a shop will buy it back. Drives the tooltip's grey ITEM_PAWN_TOOLTIP
        // hint, which is the only place the game ever tells you that dropping an item onto a
        // shop sells it (SimWorld.pawnItem is the thing it is talking about).
        pawnable: this.sim.itemPawnable(held.itemId, held.id),
        // …and what that sale PAYS, which the game prints on the tooltip's cost row above the
        // hint. The sim's own price (SimWorld.pawnPrice), so the line cannot quote a number the
        // shop will not pay.
        ...(() => {
          const p = this.sim.pawnPrice(held.itemId, held.charges, held.id);
          return { sellGold: p.gold, sellLumber: p.lumber };
        })(),
      };
    });
  }

  /** The active-use cooldown of an item (its usable ability's cool1), for the HUD sweep — read
   *  off THIS item's own ability list and rows (SimWorld.itemAbilitiesOf). */
  private itemActiveCooldown(held: HeldItem): number {
    let cd = 0;
    for (const aid of this.sim.itemAbilitiesOf(held)) {
      const ad = this.sim.itemAbilityDefOf(held.id, aid);
      if (ad) cd = Math.max(cd, ad.levelData[0]?.cooldown ?? 0);
    }
    return cd;
  }

  /** Left-click an inventory slot. If a move/drop is armed (right-click), this click
   *  completes it as a slot-to-slot move/swap. Otherwise it's a USE: fire a
   *  self-target consumable now, or arm a point-target one (blink) for a ground click.
   *  Left-click on a passive item does nothing (dropping/moving is right-click).
   *  `queued` (Shift held) puts the use behind what the hero is doing, as for a spell. */
  useInventorySlot(slot: number, queued = false): void {
    const id = this.primary;
    if (id === null || !this.controls(id)) return;
    // Complete an armed move by dropping the carried item into this slot (swap).
    if (this.orderMode === "item" && this.armedItem?.mode === "move") {
      const from = this.armedItem.slot;
      this.armedItem = null;
      this.orderMode = null;
      if (from !== slot) this.execute(this.localPlayer, { c: "swapitem", unitId: id, from, to: slot });
      return;
    }
    const u = this.sim.units.get(id);
    const held = u?.inventory[slot];
    if (!u || !held) return;
    // AN INVENTORY BUTTON IS A TARGET while an item is being aimed, for an item whose ability
    // may be aimed at items at all — its row's own Targets Allowed (`aimsAtItems`). The click
    // names the item in that pocket, the armed one's own included, which is what a DOUBLE-CLICK
    // is: two presses of one button, the second landing on the item itself. What that MEANS is
    // the map's to say. DotA's Scroll of Town Portal (`A137`, a Channel whose targets list
    // `item`) is the case: its trigger reads `GetSpellTargetItem` and sends the hero to his
    // fountain — where the self-cast below named a spot under his feet, which the same trigger
    // resolves to the nearest structure. A stock item names no `item` and never comes here.
    if (this.orderMode === "item" && this.armedItem && (this.armedItem.mode === "usepoint" || this.armedItem.mode === "useunit")) {
      const armed = this.armedItem;
      const armedDef = armed.abilityId ? this.abilities.get(armed.abilityId) : undefined;
      if (armedDef && this.sim.aimsAtItems(armedDef)) {
        this.armedItem = null;
        this.orderMode = null;
        if (!this.execute(this.localPlayer, { c: "useitem", unitId: id, slot: armed.slot, targetId: 0, x: u.x, y: u.y, itemId: held.id, queued })) this.refuseOrder("Targetunit");
        return;
      }
    }
    const def = this.items.get(held.itemId);
    if (!def?.usable) return; // passive item — left-click is a no-op (right-click to move/drop)
    // A cooling-down item is answered ON THE PRESS — both from the button and from its numpad
    // key, which funnel through here — with the game's own "This item is cooling down." and
    // the error sound. Nothing is armed: WC3 does not let you walk a targeting cursor around
    // for an item that was never going to fire, and the click you eventually spend on it
    // would only be thrown away.
    const notReady = this.sim.itemReadyError(id, slot);
    if (notReady !== null) {
      this.refuseOrder(notReady);
      return;
    }
    // How the item is AIMED is its ability's own `target` (KNOWN_ABILITIES): a point for
    // Kelen's Dagger, a unit for the staves, nothing at all for a potion — which is the
    // overwhelming majority and fires on this very click.
    //
    // The whole DEF is kept, not just its `target`, because a point aim has a second half:
    // the ability's own `Area1` says whether the click picks a SPOT or an AREA, and an item
    // that names an area is aimed like the spell it is (see aoeCursorRadius).
    const aimed = this.sim.itemAbilitiesOf(held).map((aid) => this.sim.itemAbilityDefOf(held.id, aid)).find((a) => a?.target === "point" || a?.target === "unit");
    const aim = aimed?.target;
    // DOUBLE-CLICK — a second press of an item that is already armed fires it on the user
    // rather than waiting for a target. Reached from the button and from the numpad hotkey
    // alike, because both funnel through here, which is what makes it "double click OR press
    // the hotkey twice".
    //
    // The Scroll of Town Portal is what this is for, and Blizzard's own page says what it does:
    // *"You can also double click on the Town Portal Scroll which will automatically select the
    // highest (allied) Town Hall as a transport destination"* — and, more plainly, *"Don't
    // double click on your Town Portal unless you want to go back to your Hall."*
    // (classic.battle.net/war3/basics/townportalscrolls.shtml). Ours takes the hall nearest the hero,
    // and the order names that hall, as the original's does.
    //
    // A UNIT-aimed item self-casts instead, which is the same gesture doing the same thing; if
    // the item may not be aimed at its own bearer the sim says so and the cursor stays armed,
    // so nothing is spent on a click that was never going to fire.
    if (this.orderMode === "item" && this.armedItem?.slot === slot &&
        (this.armedItem.mode === "usepoint" || this.armedItem.mode === "useunit")) {
      const portal = this.abilities.get(this.armedItem.abilityId ?? "")?.code === TOWN_PORTAL_CODE;
      const selfTarget = this.armedItem.mode === "useunit" ? id : portal ? this.sim.nearestHall(u.owner, u.x, u.y)?.id ?? 0 : 0;
      const err = this.sim.itemUseError(id, slot, selfTarget);
      if (err !== null) {
        this.refuseOrder(err);
        return;
      }
      this.armedItem = null;
      this.orderMode = null;
      this.execute(this.localPlayer, { c: "useitem", unitId: id, slot, targetId: selfTarget, x: u.x, y: u.y, queued });
      return;
    }
    if (aim && aimed) {
      this.armedItem = { slot, mode: aim === "point" ? "usepoint" : "useunit", abilityId: aimed.id, area: this.aimArea(aimed) };
      this.orderMode = "item";
      return;
    }
    // self/instant consumable — fire immediately …unless the sim would refuse it, in which case
    // the player is TOLD. The aimed paths above already ask `itemUseError` before spending the
    // click; the instant one did not, and the Rod of Necromancy is the item that made it
    // matter: it is Raise Dead with no target (docs/items.md), so a press with no body within
    // its `Rng1` = 600 was refused inside `useItem` — correctly, charge kept — and the button
    // simply did nothing, over and over, with no "There are no usable corpses nearby." to say
    // why. Same line, same query the sim refuses on (corpseRefusal), so the two cannot drift.
    const refusal = this.sim.itemUseError(id, slot, 0);
    if (refusal !== null) {
      this.refuseOrder(refusal);
      return;
    }
    this.execute(this.localPlayer, { c: "useitem", unitId: id, slot, targetId: 0, x: u.x, y: u.y, queued });
  }

  /** The "Tiny" building item in `slot` of the unit in command, as the structure it would
   *  raise — what the HUD puts on the cursor in place of an aiming reticle (issue #190). Null
   *  for any other item; "refused" when it is one but cannot be used now (cooling down, a
   *  stunned hero), which has already been said out loud in the game's own words. */
  itemBuildFor(slot: number): { unitId: number; typeId: string } | "refused" | null {
    const id = this.primary;
    if (id === null || !this.controls(id)) return null;
    const typeId = this.sim.itemBuildTypeId(id, slot);
    if (!typeId) return null;
    const notReady = this.sim.itemReadyError(id, slot);
    if (notReady !== null) {
      this.refuseOrder(notReady);
      return "refused";
    }
    this.armedItem = null;
    this.orderMode = null;
    return { unitId: id, typeId };
  }

  /** Right-click an inventory slot: enter "target to move" mode. The next click
   *  resolves it — another inventory slot (move/swap), open ground (drop, walking
   *  into range first), or an allied hero (give). */
  moveInventorySlot(slot: number, queued = false): void {
    const id = this.primary;
    if (id === null || !this.controls(id) || !this.sim.units.get(id)?.inventory[slot]) return;
    if (this.sim.itemsLockedFor(id)) return; // stunned or asleep: nothing in the pockets may move
    // SHIFT on the right-click that picks the item up is the queue modifier for the drop it
    // ends in — the gesture is "shift-right-click the Mantle, click the ground", and Shift has
    // usually been let go by the second click. Shift on that click counts as well.
    this.armedItem = { slot, mode: "move", queued };
    this.orderMode = "item";
  }

  /** Learn (or rank up) a hero ability on the primary-selected hero (own only). */
  learnSkill(abilityId: string): boolean {
    return this.primary !== null && this.execute(this.localPlayer, { c: "learnskill", unitId: this.primary, abilityId });
  }

  /** Toggle an autocast ability (Heal, Slow, …) on the whole own selection. */
  toggleAutocast(code: string): void {
    for (const id of this.orderees) this.execute(this.localPlayer, { c: "autocast", unitId: id, code });
  }

  /** The primary-selected unit's live sim state (for the command card + HUD). */
  /** Is this unit the one a Mass Teleport / Staff of Teleportation is aimed at, for the wait?
   *  Its command card is empty until the party arrives (SimWorld.isTeleportTarget). */
  isTeleportTarget(id: number): boolean {
    return this.sim.isTeleportTarget(id);
  }

  /** …and the caster of one, whose card stays live (SimWorld.isStaffCaster). */
  isStaffCaster(id: number): boolean {
    return this.sim.isStaffCaster(id);
  }

  selectedSimUnit(): SimUnit | null {
    return this.primary !== null ? (this.sim.units.get(this.primary) ?? null) : null;
  }

  /** Order-feedback arrows (Confirmation.mdx) at a destination: green for a
   *  move/patrol, red for an attack-move. Drained + rendered by the host.
   *
   *  Stood on the SURFACE (`surfaceZ`: the floor, a bridge's deck or the WATER, whichever is
   *  highest), not on the floor alone: a ship's destination is out at sea, and arrows planted
   *  on the sea bed were drawn under the water plane, so a move or an attack-move given to a
   *  Transport Ship or a Frigate showed no feedback at all. */
  private orderArrows: Array<{ x: number; y: number; z: number; color: [number, number, number] }> = [];
  private queueArrow(x: number, y: number, color: [number, number, number]): void {
    this.orderArrows.push({ x, y, z: this.surfaceZ(x, y), color });
  }
  drainOrderArrows(): Array<{ x: number; y: number; z: number; color: [number, number, number] }> {
    if (!this.orderArrows.length) return this.orderArrows;
    const out = this.orderArrows;
    this.orderArrows = [];
    return out;
  }

  /** Stop halts the selection AND clears their shift-queues (WC3: Stop wipes the
   *  action queue), so a stopped unit doesn't resume a queued order.
   *
   *  Through `order()` like Hold, for the same Phase C reason (docs/multiplayer.md).
   *  `issueOrder` does the queue-clearing itself, and exempts stop from the cast-lock guard
   *  so it keeps its one special power: aborting a wind-up that has started but not fired.
   *
   *  `queued` (Shift held) does none of that: the Stop goes on the END of the queue, as every
   *  other shift-order does, and the unit stands down once it has finished what is before it. */
  stopSelected(queued = false): void {
    for (const id of this.orderees) this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "stop" }, queued });
  }

  /** Hold Position on the selection: each unit plants where it stands and attacks
   *  only enemies that walk into its weapon range, never chasing (WC3 Hold). Like
   *  Stop, it wipes the shift-queue so the unit doesn't resume a queued order.
   *
   *  Goes through `order()` like every other player order (Phase C, docs/multiplayer.md):
   *  hold was the one order already expressible as a `QueuedOrder` that still reached the
   *  sim by hand, which would have made it silently host-only once commands go on the wire.
   *  `issueOrder` clears the queue itself, so the only thing lost is the hand-rolled
   *  `clearQueue` — and losing it fixes a bug: it used to drop a channeling unit's queue
   *  for a Hold that `issueHold`'s own castLocked guard then refused ("don't even drop the
   *  queue for an ignored order", world.ts).
   *
   *  `queued` (Shift held): planted where its queue leaves it — walk there, THEN hold. */
  holdSelected(queued = false): void {
    for (const id of this.orderees) this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "hold" }, queued });
  }

  /** Order the selected workers to repair a damaged friendly building or mechanical unit —
   *  ours or an ally's (SimWorld.repairRefusal decides, at the authority). WC3 rates: 35% of
   *  the build cost and 150% of the build time to go 1 HP→full. */
  private repairAt(picked: number | null, queued = false, skip?: ReadonlySet<number>): boolean {
    if (picked === null) return false;
    // Repair aimed at one of our own buildings still going up is POWERBUILDING it — the
    // Peasant joins the construction exactly as a right-click on the site does ("Repair"
    // is how a Human player sends a second Peasant onto a Town Hall). The authority's
    // repair order only takes a FINISHED, damaged building, so without this the R-click
    // on a scaffold was refused outright.
    const site = this.sim.units.get(picked);
    if (site?.building && site.building.constructionLeft > 0 && site.owner === this.localPlayer && !skip?.size) {
      return this.resumeBuildAt(picked, queued);
    }
    let any = false;
    for (const id of this.orderees) {
      if (skip?.has(id)) continue; // already given this click's other meaning (orderOnBuilding)
      if (this.execute(this.localPlayer, { c: "repair", unitId: id, buildingId: picked, queued })) any = true;
    }
    return any;
  }


  /** Send the selection's workers onto one of our own buildings still going up: they resume
   *  it, or — for a Human site that already has a builder — powerbuild it alongside
   *  (SimWorld.assignBuilder / tickBuildings). Fanned around the footprint (distinct
   *  approach points, against the wall: a builder hammers from Repair's 50 of it) so they ring the whole structure instead of all
   *  walking onto the one centre point and shoving — WC3 builders spread over a structure.
   *  Shared by the right-click on the site and the Repair button aimed at it. */
  private resumeBuildAt(picked: number, queued: boolean): boolean {
    const target = this.sim.units.get(picked);
    if (!target) return false;
    const workers = [...this.orderees].filter((id) => this.sim.mayWorkOn(id, picked)); // of its own race
    const spread = ringTargets(this.knownField(), workers, target.x, target.y, target.radius);
    let any = false;
    for (const id of workers) {
      const p = spread.get(id);
      if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "buildresume", buildingId: picked, ax: p?.[0], ay: p?.[1] }, queued })) any = true;
    }
    return any;
  }

  selectedInfo(): SelectionInfo | null {
    if (this.infoHeld && this.infoMemo !== undefined) return this.infoMemo;
    const info = this.selectedInfoNow();
    if (this.infoHeld) this.infoMemo = info;
    return info;
  }

  private selectedInfoNow(): SelectionInfo | null {
    if (this.selectedMine !== null) return this.mineInfo(this.selectedMine);
    if (this.selectedItem !== null) return this.itemInfo(this.selectedItem);
    if (this.primary === null) return null;
    return this.infoFor(this.primary);
  }

  /**
   * Hold `selectedInfo` for the frame's interface pass (issue #391). A full `infoFor` is a
   * few hundred fields' worth of derived stats, and one frame asked for it three and four times
   * over — the HUD, the portrait, the command card, a hovered tooltip — about a world that does
   * not move in between. While held the first answer is the answer; released, every call is
   * fresh again, so a click handler between frames (which may have just changed the selection
   * or the stash) never reads the frame's copy. The renderer opens and closes it around the
   * HUD pass and nowhere else, which is the only window this is true of.
   */
  holdSelectionInfo(on: boolean): void {
    this.infoHeld = on;
    this.infoMemo = undefined;
  }
  private infoHeld = false;
  private infoMemo: SelectionInfo | null | undefined = undefined;

  /** `selectedInfo()?.id` without building the info — the HUD asks it every frame only to see
   *  whether the selection CHANGED (#391). The same ids, synthetic ones included: a mine is
   *  `-1000 - id`, a ground item `-2000 - id`, and a selection whose thing is gone is null. */
  selectionKey(): number | null {
    if (this.selectedMine !== null) return this.sim.mines.has(this.selectedMine) ? -1000 - this.selectedMine : null;
    if (this.selectedItem !== null) return this.sim.items.has(this.selectedItem) ? -2000 - this.selectedItem : null;
    if (this.primary === null) return null;
    return this.frameUnit(this.primary) ? this.primary : null;
  }

  /**
   * What the info panel shows of the selection, as a number that changes when it does: WHO is
   * selected, and what the building in focus has in its queue. The panel is otherwise redrawn a few
   * times a second, so a unit shift-clicked out of the group, or a Footman just ordered, stood
   * there (or did not) for up to a quarter of a second after the click.
   */
  panelStamp(): number {
    let h = this.selected.size;
    const mix = (n: number): void => { h = (Math.imul(h, 31) + n) | 0; };
    for (const id of this.selected) mix(id);
    const queue = this.primary === null ? undefined : this.sim.units.get(this.primary)?.building?.queue;
    for (const job of queue ?? []) for (let i = 0; i < job.unitId.length; i++) mix(job.unitId.charCodeAt(i));
    mix(queue?.length ?? 0);
    return h;
  }

  /** Selection info for a ground item: its name + description + model (for the HUD
   *  portrait), with the combat/attribute stats blanked out. */
  private itemInfo(itemId: number): SelectionInfo | null {
    const it = this.sim.items.get(itemId);
    if (!it) return null;
    const def = this.items.get(it.itemId);
    return {
      id: -2000 - itemId, // synthetic, negative — never clashes with a unit/mine id
      typeId: it.itemId, race: "", name: def?.name || it.itemId, owner: -1,
      hp: 0, maxHp: 0, mana: 0, maxMana: 0, armor: 0, armorBonus: 0, invulnerable: false, damageMin: 0, damageMax: 0, damageBonus: 0,
      attackType: AttackType.None, armorType: ArmorType.Unknown, attackUpgrade: -1, armorUpgrade: -1, attackUpgradeName: "", armorUpgradeName: "", rank: null, armorTotal: 0, attackRange: 0, attackCooldown: 0, moveSpeed: 0, isHero: false, isIllusion: false, altModel: false, properName: "", level: 0, xp: 0, xpThis: 0, xpNext: 0, xpShown: false, skillPoints: 0, strength: 0,
      agility: 0, intelligence: 0, strengthBonus: 0, agilityBonus: 0, intelligenceBonus: 0, primaryAttr: PrimaryAttribute.None,
      model: def?.model ?? "", isWorker: false, isBuilding: false,
      underConstruction: false, buildProgress: 0, trainProgress: 0, secondsLeft: 0, queueLength: 0, soleJob: false, queueOwned: false,
      queue: [], icon: def?.icon ?? "", builderId: 0, builderIcon: "", carryGold: 0, carryLumber: 0,
      isMine: false, goldRemaining: -1,
      // The info panel prints the item's short `Description`, not the Ubertip a shop button raises.
      isItem: true, description: def ? this.tipText(def.summary) : "",
      isSummon: false, summonLabel: "", isRaised: false, summonSecondsLeft: 0, summonFrac: 0, timedFormLabel: "", timedFormSecondsLeft: 0, timedFormFrac: 0, hexLabel: "", hexSecondsLeft: 0, hexFrac: 0, buffs: [], cargo: [], cargoSlots: 0, cargoDevour: false,
    };
  }

  /** Fill an item tooltip's `<ID,Field>` value references — a Potion of Healing's "<AIh1,DataA1>"
   *  heal, Dust of Appearance's "<dust,uses>" charges. One resolver for every tooltip surface
   *  (src/data/tipRefs.ts); the shop card runs the same text through the same code. */
  private tipText(text: string, self?: AbilityDef, level = 1): string {
    return resolveTipRefs(text, { abilities: this.abilities, items: this.items, units: this.registry, upgrades: this.upgrades }, { self, level });
  }

  /** The gold left in the mine a unit HOLDS — an Entangled Gold Mine (`SimUnit.mineId`) or a
   *  Haunted one (the mine's `entangledBy`, which both kinds set) — or -1 for every other unit. */
  private heldMineGold(id: number): number {
    const mid = this.sim.units.get(id)?.mineId ?? 0;
    const own = mid ? this.sim.mines.get(mid) : undefined;
    if (own) return own.gold;
    for (const m of this.sim.mines.values()) if (m.entangledBy === id) return m.gold;
    return -1;
  }

  /** Selection info for a gold mine (name + remaining gold + its model). */
  private mineInfo(mineId: number): SelectionInfo | null {
    const m = this.sim.mines.get(mineId);
    if (!m) return null;
    const def = this.registry.get("ngol");
    return {
      id: -1000 - mineId, // synthetic, negative — never clashes with a unit id
      typeId: "ngol", race: "", name: def?.name || "Gold Mine", owner: -1,
      hp: 0, maxHp: 0, mana: 0, maxMana: 0, armor: 0, armorBonus: 0, invulnerable: true, damageMin: 0, damageMax: 0, damageBonus: 0,
      // `[ngol] defType = fort` (UnitBalance.slk): the panel's Armor row wears the stone art.
      attackType: AttackType.None, armorType: def?.armorType ?? ArmorType.Fort, attackUpgrade: -1, armorUpgrade: -1, attackUpgradeName: "", armorUpgradeName: "", rank: null, armorTotal: 0, attackRange: 0, attackCooldown: 0, moveSpeed: 0, isHero: false, isIllusion: false, altModel: false, properName: "", level: 0, xp: 0, xpThis: 0, xpNext: 0, xpShown: false, skillPoints: 0, strength: 0,
      agility: 0, intelligence: 0, strengthBonus: 0, agilityBonus: 0, intelligenceBonus: 0, primaryAttr: PrimaryAttribute.None,
      model: def?.model ?? "", isWorker: false, isBuilding: false,
      underConstruction: false, buildProgress: 0, trainProgress: 0, secondsLeft: 0, queueLength: 0, soleJob: false, queueOwned: false,
      queue: [], icon: def?.icon ?? "", builderId: 0, builderIcon: "", carryGold: 0, carryLumber: 0,
      isMine: true, goldRemaining: m.gold,
      isItem: false, description: "",
      isSummon: false, summonLabel: "", isRaised: false, summonSecondsLeft: 0, summonFrac: 0, timedFormLabel: "", timedFormSecondsLeft: 0, timedFormFrac: 0, hexLabel: "", hexSecondsLeft: 0, hexFrac: 0, buffs: [], cargo: [], cargoSlots: 0, cargoDevour: false,
    };
  }

  /**
   * The worker hidden INSIDE a structure that is going up, or 0.
   *
   * Only an Orc peon is ever in there — `buildsFromInside` in the sim is the race test, and
   * the point of asking here is exactly that: a peasant hammering away outside can be clicked
   * on the terrain, and a peon in the wall cannot be reached at all until the build ends. So
   * the panel of the thing it is inside carries its button.
   *
   * Read off the RENDER records rather than the building's `builderIds`, because a client is
   * drawing a snapshot and the snapshot carries the worker (its owner is still told about its
   * own off-field units) but not the site's builder list. Only ever asked for one selected
   * structure that is still under construction, so the walk is over entries once a frame.
   */
  private builderInside(buildingId: number): number {
    for (const e of this.entries) {
      const u = this.frameUnit(e.simId);
      // YOUR peon only. You may click an enemy's half-built structure, and the worker sealed
      // inside it is one of the things the fog is hiding — a button naming it would be telling
      // you a peon is in there and handing you a click on an off-field unit. (A client is
      // never sent it in the first place; the host has to refuse it here.)
      if (u?.insideBuild && u.constructing === buildingId && u.owner === this.localPlayer) return e.simId;
    }
    return 0;
  }

  /** Which of the info panel's two icons this unit TYPE carries an upgrade readout for — the
   *  corner box in the art and the 0/1/2/3 printed in it.
   *
   *  A box belongs to a unit that some `class = melee|ranged` (damage) or `class = armor`
   *  (armour) research REACHES, which in the stock game means a race's own trained units. It
   *  is read straight off the type's `upgrades` column in UnitBalance.slk: a Footman lists
   *  Rhme and Rhar and carries both boxes, a Guard Tower lists only Masonry and carries the
   *  armour box alone, and a Peasant (Rhlh, Rguv), a Wisp (Reuv), a hero (Archmage: none), a
   *  creep and a gold mine list none of the three and carry neither.
   *
   *  A BUILDING has neither, even though Masonry (`Rhac`, class `armor`) reaches it and does
   *  raise its armour. The readout is a feature of the UNIT panel and of no other: the game
   *  draws a building with `InfoPanelBuildingDetail.fdf`, whose whole contents are a name, a
   *  description, an armour label/value, supply, the build timer and the queue backdrop —
   *  there is not one `IconBackdrop`/`IconValue` pair in the file, while `InfoPanelUnitDetail`
   *  has four. A building's armour icon is ours to begin with; the corner number is not.
   *
   *  Answered here rather than sent per-unit in the snapshot because it is unit-TYPE data that
   *  both sides already hold — unlike the LEVEL, which is the owner's research and rides on
   *  the unit so that clicking an enemy still scouts it. Cached: fixed per type, asked every
   *  frame the panel draws. */
  private upgradeBoxCache = new Map<string, { attack: boolean; armor: boolean; attackId: string; armorId: string; casterId: string }>();
  private upgradeBoxes(typeId: string): { attack: boolean; armor: boolean; attackId: string; armorId: string; casterId: string } {
    const hit = this.upgradeBoxCache.get(typeId);
    if (hit) return hit;
    // The ids ride along for the hover slabs' "Upgrade:" line, which names the research.
    const boxes = { attack: false, armor: false, attackId: "", armorId: "", casterId: "" };
    const def = this.registry.get(typeId);
    if (def?.isBuilding) {
      this.upgradeBoxCache.set(typeId, boxes);
      return boxes;
    }
    for (const upId of def?.upgradesUsed ?? []) {
      const cls = this.upgrades.get(upId)?.className;
      if (cls === "melee" || cls === "ranged") {
        boxes.attack = true;
        boxes.attackId ||= upId;
      } else if (cls === "armor") {
        boxes.armor = true;
        boxes.armorId ||= upId;
      } else if (cls === "caster") {
        boxes.casterId ||= upId;
      }
    }
    this.upgradeBoxCache.set(typeId, boxes);
    return boxes;
  }

  /**
   * A caster's RANK — the info panel's Rank card and its slab, or null for anything that is not
   * one (HudSelection.rank). Which types are is the data's own answer: `Casterupgradeart`, the
   * card's icon, is stated by the trainable casters and nothing else (UnitDef.casterUpgradeArt).
   * The name and the spell list are the type's at that level; the research is named as the
   * Damage and Armor slabs name theirs, which is what the 1.30.4 client prints — "Priest Adept
   * Training - Level 0" on an Initiate.
   */
  private rankOf(typeId: string, level: number): SelectionInfo["rank"] {
    const def = this.registry.get(typeId);
    if (!def?.casterUpgradeArt) return null;
    const at = (list: string[] | undefined): string => list?.[Math.min(level, list.length - 1)] ?? "";
    const id = this.upgradeBoxes(typeId).casterId;
    return {
      level,
      art: def.casterUpgradeArt,
      name: at(def.casterUpgradeNames),
      upgrade: id ? this.upgrades.name(id, level) : "",
      spells: this.tipText(at(def.casterUpgradeTips)),
    };
  }

  /**
   * The TIMED ALTERNATE FORM a unit is standing in — what it currently is, and how long the
   * form lasts — or null.
   *
   * DERIVED rather than carried: the unit's own ability list crosses the wire whole and both
   * sides hold the ability registry, so the form is simply whichever of this unit's abilities
   * names its CURRENT type as its alternate form. That is the same pair of columns
   * `SimWorld.morphToggle` reads (UnitID1 first, DataB second — see `altFormOf`), asked from
   * the other end, and it is per-RANK for the one ability that needs it: Chemical Rage names a
   * different ogre per level (`Nalm`/`Nal2`/`Nal3`), so matching on the type finds the rank the
   * hero actually raged at and therefore the right duration.
   *
   * The NAME is the unit's own — `hmil` is "Militia", which is what the clock is counting down
   * — not the ability's ("Call to Arms" is the press, not the state). The same choice
   * `[Bmil] Bufftip = Militia` makes.
   */
  private timedFormOf(id: number): { name: string; total: number } | null {
    // The ability LIST is not on `RenderUnit` (the panel's own read), but it is on the sim
    // record — and on a client the applier fills those records straight from the payload, so
    // this is the same question with the same answer on both sides.
    const u = this.sim.units.get(id);
    if (!u) return null;
    for (const ab of u.abilities) {
      if (ab.level < 1) continue;
      const def = this.abilities.get(ab.id);
      const lvl = def?.levelData[Math.min(ab.level, def.levelData.length) - 1];
      if (!lvl || (lvl.summon || lvl.dataStr[1] || "") !== u.typeId) continue;
      const total = lvl.heroDuration;
      if (total <= 0) continue; // an untimed form (Burrow, a rooted Ancient) has no bar
      return { name: this.registry.get(u.typeId)?.name || u.typeId, total };
    }
    return null;
  }

  /**
   * The HEXED bar: what a `hex` buff (Hex, Polymorph) is counting down, or null.
   *
   * Read off the buff rather than off `SimUnit.hexed`, because the bar needs the CLOCK and the
   * buff is what carries it — `timeLeft` against the `total` the last cast put on it
   * (SimBuff.total). A unit can wear only one: both spells share one buff `group`, so a
   * Polymorph on a hexed unit refreshes rather than stacking.
   *
   * The LABEL is the state, not the spell. The game's own rows say it in as many words —
   * `[BOhx] Buffubertip` = "This unit is Hexed; it has been transformed into a critter."
   * (Units\OrcAbilityStrings.txt), `[Bply]` = "This unit is Polymorphed; it is transformed
   * into a sheep." (HumanAbilityStrings.txt) — while their `Bufftip`s name the ABILITY ("Hex",
   * "Polymorph"), which is what the Status row beside this bar already shows.
   */
  private hexBarOf(u: RenderUnit): { label: string; left: number; frac: number } | null {
    const b = u.buffs.find((x) => x.kind === "hex");
    if (!b || !Number.isFinite(b.timeLeft) || b.timeLeft <= 0) return null;
    const total = Number.isFinite(b.total) && b.total > 0 ? b.total : b.timeLeft;
    return { label: HEX_BAR_LABEL[b.buffId] ?? HEX_BAR_LABEL.BOhx, left: b.timeLeft, frac: Math.max(0, Math.min(1, b.timeLeft / total)) };
  }

  private infoFor(id: number): SelectionInfo | null {
    // The authority's numbers, not our own prediction of them (item 10c-2c-3). A panel is
    // drawn at a fixed place in the HUD rather than over the terrain, so this could wait for
    // its own slice — but "how much health does my hero actually have" is exactly the question
    // a client must not answer for itself, and now it does not. The panel steps at the
    // snapshot's 10 Hz rather than the frame's 60; that IS the rate at which the host knows.
    const u = this.frameUnit(id);
    if (!u) return null;
    // A unit with NO model has no render entry — no body to draw — but it is still a unit you
    // can select (a script's SelectUnit, a control group, the idle-worker button), and WC3
    // gives it a panel and a card like any other: the standard invisible dummy is exactly such
    // a unit (RtsController.seedModellessPlaced). Everything the panel wants from the entry is
    // the TYPE's, so without one it reads the type row instead.
    const e = this.byId.get(id);
    const typeId = e?.typeId ?? this.sim.units.get(id)?.typeId;
    if (!typeId) return null;
    const w = u.weapon;
    const b = u.building;
    const q = b?.queue ?? [];
    const def = this.registry.get(typeId);
    const upgradeBoxes = this.upgradeBoxes(typeId);
    const builderId = b && b.constructionLeft > 0 ? this.builderInside(id) : 0;
    // Its own side's to read, like a summon's clock: an enemy's Militia is just a Militia.
    const form = u.altFormLeft > 0 && this.readsSideOf(u.owner) ? this.timedFormOf(id) : null;
    const hex = this.readsSideOf(u.owner) ? this.hexBarOf(u) : null;
    /**
     * May this viewer read the building's STATUS — what it is making, and how many seconds
     * are left on it?
     *
     * `Units\MiscGame.txt` answers it and names it: **`DisplayBuildingStatus=0`**, sitting
     * next to `DisplayEnemyInventory=1`, which is the same question about a hero's items
     * answered the other way. So an enemy's queue and its construction timer are not merely
     * something we forgot to hide — the game has a switch for them and it is off.
     *
     * Masked HERE, at the panel, rather than redacted on the wire, and the reason is that the
     * two facts are not equally secret: the SCAFFOLDING is public (you can see a half-built
     * Barracks from across the map, and the renderer drives that animation off the very same
     * `constructionLeft`), while the NUMBER under it is the owner's. Redacting the field would
     * take the visual with it. This is the one place either becomes a readout.
     *
     * `readsSideOf` is the ally gate rather than plain ownership: a team-mate's Barracks shows
     * you what it is training, which is what shared vision is for — and an OBSERVER is an ally
     * of everybody (see the method), so a watcher reads every player's queue rather than none
     * of them. Watching a match and being told nothing of what either side is building is the
     * one reading that makes observer mode pointless.
     */
    // (Widened: the constant is `as const` 0, so TypeScript would call the comparison dead.
    //  It is read rather than folded away because it is the game's switch, not our policy —
    //  a mod that turns it on turns this on.)
    const status = gameNum("DisplayBuildingStatus") !== 0 || this.readsSideOf(u.owner);
    // A swallowed unit still being digested (SimWorld.tickDevour) — the console's meal pocket.
    const mealId = this.sim.units.get(id)?.devouring ?? 0;
    const mealUnit = mealId > 0 ? this.sim.units.get(mealId) : undefined;
    const meal = mealUnit && mealUnit.hp > 0 && mealUnit.devouredBy === id ? mealUnit : undefined;
    // A DESTRUCTIBLE's life is not told: the original prints nothing under a barrel's portrait.
    // An empty pool is how every readout already says "no such pool" (a unit without mana).
    const noLife = !!this.sim.units.get(id)?.targetKey;
    return {
      id,
      typeId,
      race: e?.race ?? def?.race ?? "",
      name: this.sim.units.get(id)?.nameOverride ?? e?.name ?? def?.name ?? typeId, // BlzSetUnitName first
      owner: u.owner,
      hp: noLife ? 0 : u.hp,
      maxHp: noLife ? 0 : u.maxHp,
      mana: u.mana,
      maxMana: u.maxMana,
      // Split base vs the green buff/aura "+N" (WC3 stat display). Base damage
      // range = the weapon roll minus the buff portion.
      armor: Math.round(u.armor - u.bonusArmor),
      armorBonus: Math.round(u.bonusArmor),
      invulnerable: u.invulnerable, // red "Invulnerable" line under the armour value (issue #26)
      damageMin: w ? Math.round(w.damage - u.bonusDamage) + w.dice : 0,
      damageMax: w ? Math.round(w.damage - u.bonusDamage) + w.dice * w.sides : 0,
      damageBonus: Math.round(u.bonusDamage),
      // The SLOT in hand, not the type's summary: a Mountain Giant swinging a War Club has put
      // his Normal slot down and picked up the dormant Siege one (SimWorld.grabTree — "gives the
      // Mountain Giant Siege damage"), and the console says so until the last strike. Every
      // other unit's live weapon is the same first enabled slot `syncPrimaryWeapon` summarises.
      attackType: (w?.attackType as AttackType | undefined) || (def?.attackType ?? AttackType.None),
      // The class in FORCE, not the type's: Reinforced Burrows / Reinforced Defenses (`rart`)
      // make a Burrow or a tower Fortified, and an uprooted Ancient walks Heavy — the icon and
      // the "Armor Type:" line follow the damage table's column (Rorb's Ubertip: "Upgrades
      // Burrows and Watch Towers so that they have Fortified armor").
      armorType: (u.armorType as ArmorType) || (def?.armorType ?? ArmorType.Unknown),
      // -1 = this type has no research of that class at all, so the panel draws the boxless
      // icon and prints nothing (see upgradeBoxes). A 0 means "researchable, not yet".
      attackUpgrade: upgradeBoxes.attack ? u.attackUpgrade : -1,
      armorUpgrade: upgradeBoxes.armor ? u.armorUpgrade : -1,
      attackUpgradeName: upgradeBoxes.attack ? this.upgrades.name(upgradeBoxes.attackId, u.attackUpgrade) : "",
      rank: this.rankOf(typeId, u.casterUpgrade),
      armorUpgradeName: upgradeBoxes.armor ? this.upgrades.name(upgradeBoxes.armorId, u.armorUpgrade) : "",
      armorTotal: u.armor,
      attackRange: w?.range ?? 0,
      attackCooldown: w?.cooldown ?? 0,
      moveSpeed: u.speed,
      isHero: u.isHero,
      properName: u.properName,
      // Heroes carry their LIVE level/attributes on the sim unit (they grow with
      // XP); non-heroes fall back to the data-def values.
      level: u.isHero ? u.level : (def?.level ?? 0),
      xp: u.xp,
      xpThis: u.isHero ? xpToReachLevel(u.level) : 0,
      xpNext: u.isHero ? xpToReachLevel(u.level + 1) : 0,
      xpShown: u.isHero && this.readsSideOf(u.owner),
      skillPoints: u.skillPoints,
      // Split base attribute vs the item "+N": the shown number is the natural
      // attribute (growth), the bonus is the item contribution (green/red in the HUD).
      strength: u.isHero ? u.str - u.bonusStr : (def?.strength ?? 0),
      agility: u.isHero ? u.agi - u.bonusAgi : (def?.agility ?? 0),
      intelligence: u.isHero ? u.int - u.bonusInt : (def?.intelligence ?? 0),
      strengthBonus: u.isHero ? u.bonusStr : 0,
      agilityBonus: u.isHero ? u.bonusAgi : 0,
      intelligenceBonus: u.isHero ? u.bonusInt : 0,
      primaryAttr: def?.primaryAttr ?? PrimaryAttribute.None,
      model: e?.modelPath ?? "", // no body, no bust
      altModel: u.altModel,
      isWorker: !!u.worker,
      isBuilding: !!b,
      underConstruction: status && !!b && b.constructionLeft > 0,
      buildProgress: status && b && b.buildTimeTotal > 0 ? 1 - b.constructionLeft / b.buildTimeTotal : 1,
      trainProgress: status && q.length && q[0].buildTime > 0 ? 1 - q[0].timeLeft / q[0].buildTime : 0,
      secondsLeft: !status ? 0 : b && b.constructionLeft > 0 ? b.constructionLeft : q.length ? q[0].timeLeft : 0,
      queueLength: status ? q.length : 0,
      soleJob: status && !!q[0]?.rite,
      queueOwned: this.authority.manages(this.localPlayer, id), // ours, or run for an ally under full shared control (#397)
      ally: b ? this.allyPanelOf(id, u.owner) : null,
      // A queue slot may hold a unit, a research or a structure upgrade — pull each one's icon
      // from the registry that owns it. Research uses the icon of the LEVEL being researched
      // (Steel Forged Swords has its own art), which is why the level rides on the job.
      queue: (status ? q : []).map((j) => ({
        // `level` is optional on `RenderBuildJob` because only a research slot carries one;
        // the `?? 0` is unreachable for `kind === "research"` and is here so the flattened
        // shape needs no cast back to the union it came from.
        icon: (j.kind === "research" ? this.upgrades.icon(j.unitId, j.level ?? 0) : this.registry.get(j.unitId)?.icon) ?? "",
        name: (j.kind === "research" ? this.upgrades.name(j.unitId, j.level ?? 0) : this.registry.get(j.unitId)?.name) ?? j.unitId,
        kind: j.kind,
        // What the queue slot's hover slab says under the name: the same `Ubertip` the card's
        // button showed when the job was bought (the research's at the LEVEL in the queue).
        desc: this.tipText((j.kind === "research" ? this.upgrades.uberTip(j.unitId, j.level ?? 0) : this.registry.get(j.unitId)?.description) ?? ""),
      })),
      icon: def?.icon ?? "",
      builderId,
      builderIcon: builderId ? (this.registry.get(this.byId.get(builderId)?.typeId ?? "")?.icon ?? "") : "",
      carryGold: u.worker?.carryGold ?? 0,
      carryLumber: u.worker?.carryLumber ?? 0,
      isMine: false,
      // An Entangled / Haunted Gold Mine is a UNIT standing on a SimMine, and its panel reads
      // that mine's gold the way the plain mine's does (-1 = holds no mine).
      goldRemaining: this.heldMineGold(id),
      isItem: false,
      description: "",
      // The "Summoned Unit" timer bar. A Mirror Image illusion is a summon and shows one —
      // but only to the side that owns it, their allies and a WATCHER. Click an ENEMY's image
      // and it must look like an ordinary Blademaster: a timer bar over one of four identical
      // heroes would hand the opponent the answer the ability exists to hide. An observer is
      // nobody's opponent, so it is told (`readsSideOf`), exactly as a team-mate is.
      // Already viewpoint-resolved on the wire — item 5 masks the illusion bit AND the whole
      // summon triple with it, so an enemy's payload reports an ordinary hero with no expiry.
      // A client re-applying the viewpoint here would be a client deciding for itself which
      // units are illusions; on the sim path the local viewpoint is still what knows.
      // A REAL summon's clock is its own side's to read as well (the developer's rule): click an
      // enemy's Water Elemental, or a creep's, and it is a plain unit with no bar — how long it
      // has left is for its owner, their allies and a watcher. Its clock is masked on the wire
      // by the same rule (snapshot.ts `readsClock`).
      // …and a unit a SCRIPT put on a clock (`UnitApplyTimedLife`) shows the same bar without
      // being a summon — `isSummon` is what Dispel and the XP factor read, and that stays false.
      // Only to its own side too: jassdoc's "progress bar in its UI" is about a unit of the
      // player's own, and Founders of the North's wedding guests (Neutral Passive, 30 seconds of
      // 'BTLF') show none in the original (a user's report).
      // …and so does a body Animate Dead raised, which since 1.35.0 is no summon either (nothing
      // dispels it) and whose bar went with the flag.
      isSummon: (u.isSummon || u.timedLifeBuff !== "" || !!u.raisedBy) && u.summonLeft > 0 && this.readsSideOf(u.owner),
      isIllusion: u.isIllusion && (this.snapshot.active || this.readsSideOf(u.owner)), // same viewpoint rule as the tint

      summonSecondsLeft: Math.max(0, Math.ceil(u.summonLeft)),
      // A script's clock is labelled with the buff it named — `[Btlf] Bufftip=Timed Life`
      // (NeutralAbilityStrings.txt) for the generic one — read from the table, not typed here.
      summonLabel: (u.raisedBy && this.abilities.get(u.raisedBy)?.name) || this.clockLabel(u.timedLifeBuff) || "Summoned Unit",
      isRaised: u.raisedBy !== "",
      summonFrac: u.summonMax > 0 ? Math.max(0, Math.min(1, u.summonLeft / u.summonMax)) : 0,
      // …and the same bar for a TIMED ALTERNATE FORM, which is the same fact about the unit:
      // a clock is running and it will be something else when it stops. See timedFormOf. The same side reads it too.
      timedFormLabel: form?.name ?? "",
      timedFormSecondsLeft: form ? Math.max(0, Math.ceil(u.altFormLeft)) : 0,
      timedFormFrac: form && form.total > 0 ? Math.max(0, Math.min(1, u.altFormLeft / form.total)) : 0,
      // …and once more for a HEX, read by the critter's own side like the two clocks above (the
      // developer's rule): an enemy, the caster included, sees the critter and no countdown.
      hexLabel: hex?.label ?? "",
      hexSecondsLeft: hex ? Math.max(0, Math.ceil(hex.left)) : 0,
      hexFrac: hex?.frac ?? 0,
      buffs: this.statusBuffsFor(u),
      // The cargo panel: whoever is inside, in boarding order, with the seats each takes.
      // Read by the OWNER'S side only — `garrison` is on the wire for allies as well (a
      // Burrow lists its crew to a team-mate), and an enemy's hold shows nothing of what it
      // carries, exactly as the game's does.
      //
      // A DEVOURING unit shows its MEAL the same way — one pocket, centred in the panel, with
      // the swallowed unit's icon, a health bar that runs down as it is digested, a red wash and
      // its own tooltip on hover (the developer's reference shot of the real client). `Advc`
      // "Cargo Hold (Devour)" is literally a one-seat hold, so it is this panel. Shown to the
      // eater's side, and to the meal's: its owner selecting the Kodo is watching its own unit
      // be eaten (snapshot.ts visibilityFor sends the prey to both).
      cargo: meal
        ? [this.cargoEntry(meal)]
        : this.readsSideOf(u.owner)
          ? u.garrison.flatMap((pid) => {
              const p = this.sim.units.get(pid);
              return p ? [this.cargoEntry(p)] : [];
            })
          : [],
      cargoSlots: meal ? 1 : u.garrisonCap,
      cargoDevour: !!meal,
    };
  }

  /** One pocket of the cargo panel: a passenger aboard a hold, or a meal in a Kodo's belly. The
   *  name and the Ubertip are the TYPE's (a map's BlzSetUnitName first, as the panel's title
   *  reads it) — what the meal pocket's hover slab says. */
  private cargoEntry(p: SimUnit): HudSelectionCargo {
    const def = this.registry.get(p.typeId);
    return {
      simId: p.id,
      icon: def?.icon ?? "",
      // The greyed twin (`CommandButtonsDisabled\DIS<basename>`, disabledIconPath) — what a
      // MEAL's pocket wears: the unit is out of the fight, and the original draws it with the
      // same texture swap an unavailable button makes.
      disIcon: def?.icon ? disabledIconPath(def.icon) : null,
      hpFrac: p.maxHp > 0 ? Math.max(0, Math.min(1, p.hp / p.maxHp)) : 1,
      size: Math.max(1, p.cargoSize),
      name: p.nameOverride ?? def?.name ?? p.typeId,
      desc: def ? this.tipText(def.description) : "",
    };
  }

  /** The words over a unit's life bar: the name of the buff its clock runs under (`[BNin] Bufftip` =
   *  "Infernal", `[BFig]` = "Summoned Unit", `[Btlf]` = "Timed Life"), or "" where the row names
   *  none — `BuffDef.name` answers its own id then. */
  private clockLabel(buffId: string): string {
    const name = buffId ? this.abilities.buff(buffId)?.name ?? "" : "";
    return name === buffId ? "" : name;
  }

  /** Active buffs/auras/debuffs on a unit, resolved to the icon + name + tooltip the info
   *  panel's **Status** line shows, in the order they landed.
   *
   *  One rule, and it is the data's: **a Status entry is a BUFF ROW with art.** The row is the
   *  buff's own, never the ability's — `Bfro` is what Slow, Frost Attack and every orb of frost
   *  hang, and its Bufftip is "Slowed", the state the unit is in, where the ability is called
   *  "Slow". Everything that applies a buff names its row (`SimBuff.buffId`, filled in by
   *  World.applySpellEffect for any handler that doesn't say otherwise), and the few states the
   *  engine itself owns rather than an ability fall back to its rows (KIND_BUFF_ROW).
   *
   *  A row with no `Buffart` is one the game does not put on the info card, and the data says
   *  so out loud — the drain's six caster/target rows are written `//Buffart=` under the
   *  comment "This buff isn't ever visible on the info card" (Units\HumanAbilityFunc.txt), and
   *  22 of the 188 rows are like that. Those are skipped, as are the buffs of abilities that
   *  define none at all (Avatar, Robo-Goblin: a morph is not a buff). Nothing else is invented
   *  to fill the gap — a row of icons with a placeholder in it is not a row of icons.
   *
   *  One WC3 buff is often several of ours — an Inner Fire is an armour buff AND a damage buff,
   *  a Slow Poison a dot AND a slow — so entries de-dupe on the row: one state, one icon.
   *
   *  Its polarity rides along (`hostile`): the game titles a positive buff's tooltip GREEN and a
   *  negative one's RED (Spirit Link against Curse, read off the 1.30.4 client), and no file
   *  says which a buff is — SimBuff.hostile is where that is decided. */
  private statusBuffsFor(u: RenderUnit): Array<{ icon: string; name: string; tip: string; hostile: boolean; level: number }> {
    if (!u.buffs.length) return [];
    const out: Array<{ icon: string; name: string; tip: string; hostile: boolean; level: number }> = [];
    const seen = new Set<string>();
    for (const b of u.buffs) {
      const row = this.abilities.buff(b.buffId || KIND_BUFF_ROW[b.kind] || "");
      if (!row?.icon || seen.has(row.id)) continue;
      seen.add(row.id);
      out.push({ icon: row.icon, name: row.name, tip: this.tipText(row.tip), hostile: !!b.hostile, level: b.level ?? 0 });
    }
    return out;
  }

  /** Owner of the primary selected unit (for build/train ownership checks). */
  selectedOwner(): number | null {
    if (this.primary === null) return null;
    return this.sim.units.get(this.primary)?.owner ?? null;
  }

  /** The primary (leader) selected unit id — drives the HUD and build placement. */
  get selectedId(): number | null {
    return this.primary;
  }

  /** Is this body SWIMMING — an amphibious type (`movetp` = "amph") on the ground, over water
   *  too deep to wade (`PathingGrid.deepWater`)? Only the amphibious ever get there: the sim
   *  keeps every other walker out of it (PathDomain `amphibious`). */
  private swimming(e: Entry, u: RenderUnit): boolean {
    if (u.flying || u.building) return false;
    const grid = this.sim.grid;
    if (!grid) return false;
    const [cx, cy] = grid.worldToCell(u.x, u.y);
    if (!grid.deepWater(cx, cy)) return false;
    return this.registry.get(e.typeId)?.moveType === MoveType.Amphibious;
  }

  /** Terrain height at a world point (for placing ground-hugging ghosts). */
  /** Where a unit's body STANDS before its fly height: the ground — or, for a floating unit,
   *  whichever is higher of the ground and the water surface (`makeWaterSampler`). The max
   *  keeps a ship honest in the shallows, where the beach rises above the water plane. */
  private standZ(e: Entry, x: number, y: number): number {
    const ground = this.groundOrDeck(x, y) + (e.over ?? 0);
    return e.floats || e.swims ? Math.max(ground, this.waterAt(x, y)) : ground;
  }

  /**
   * The FLOOR at a world point: the terrain, or a walkable destructible's deck where one is
   * over it — a bridge, a stone ramp, one of the invisible platforms a mapmaker builds an
   * upper storey out of (`DestructableData.walkable`; render/walkableHeight.ts).
   *
   * Always a MAX with the ground, which is the reference's own shape
   * (`Math.max(getWalkableRenderHeight(x, y), terrain.getGroundHeight(x, y))`): the bridge
   * wins over the streambed it spans, and a unit that steps off the end of it is back on the
   * grass in the same step with nothing to say when the deck stops.
   */
  private groundOrDeck(x: number, y: number): number {
    const ground = this.heightAt(x, y);
    const deck = this.walkableAt(x, y);
    return deck > ground ? deck : ground;
  }

  /** The deck at (x, y) when there IS one over the terrain, else undefined — the question a
   *  ground DECAL asks, as against `groundOrDeck`'s "how high is the floor". */
  private deckUnder(x: number, y: number): number | undefined {
    const deck = this.walkableAt(x, y);
    return deck > this.heightAt(x, y) ? deck : undefined;
  }

  /** The walkable-surface sampler — installed by the map scene once the map's bridges are
   *  known. Nothing anywhere until then, and on the great majority of maps forever. */
  private walkableAt: HeightSampler = () => -Infinity;
  setWalkableSampler(sampler: HeightSampler): void {
    this.walkableAt = sampler;
    this.floorEpoch++; // the decks are (re)built before this is handed over
  }

  /** What flyers ride over, and how much a given one is riding over now: whatever is drawn at a
   *  flyer's height without being a child of its model adds it (a bolt's end, a missile's). */
  readonly flyOver = new FlyOver();
  overOf(simId: number): number {
    return this.byId.get(simId)?.over ?? 0;
  }

  /** A deck is moving (a Volcano's cone rising or sinking): nobody's kept floor holds this frame. */
  floorMoved(): void {
    this.floorEpoch++;
  }
  /** The floor at a point — `groundOrDeck` for the scene: what a point effect, a buff's ground
   *  art, an item or a text tag stands on (docs/walkable-destructibles.md, Brown Elevator). */
  floorAt(x: number, y: number): number {
    return this.groundOrDeck(x, y);
  }

  /**
   * Is the ground within `pad` of this point on ground the camera draws? Installed by the map
   * scene off its terrain cull (render/terrainCull.ts `overlaps`); null — "everything is" —
   * until then and wherever there is no cull. A cheap way to say "this is nowhere near the
   * screen" for the passes that walk every unit on the map to draw something over a few of
   * them. It answers for the LAST frame's camera, since the units are synced before the frame
   * is drawn, which is what the pad is for.
   */
  groundSeen: ((x: number, y: number, pad: number) => boolean) | null = null;

  /** Which FLOOR the entries' kept heights were read off (Entry.floorZ). The terrain's heights
   *  never change in a match — the TerrainDeform natives are no-ops here (jass/natives/weather.ts)
   *  — and the walkable decks are built once and handed over through `setWalkableSampler`, so
   *  that hand-over moves it, and so does a deck that rises (`floorMoved`). Anything else that
   *  ever moves the ground under a standing unit bumps this. */
  private floorEpoch = 0;

  /** How far above the GROUND a flash ring round this unit sits — its fly height, plus the
   *  water it floats on (`flashRing` adds the ground itself). */
  private liftOver(e: Entry | undefined, x: number, y: number): number {
    return e ? this.standZ(e, x, y) - this.heightAt(x, y) + e.moveHeight : 0;
  }

  /** The water surface sampler — set once the terrain is known (`setWaterSampler`); flat
   *  ground until then, so nothing floats anywhere before a map is loaded. */
  private waterAt: HeightSampler = () => -Infinity;
  setWaterSampler(sampler: HeightSampler): void {
    this.waterAt = sampler;
  }

  groundHeightAt(x: number, y: number): number {
    return this.heightAt(x, y);
  }

  /** `GetLocationZ`'s SURFACE: the highest of the terrain, a walkable destructable's deck and
   *  the water — "the current surface elevation … This includes the terrain (hills or water)
   *  and walkable destructables" (jassbot, GetLocationZ). */
  surfaceZ(x: number, y: number): number {
    return Math.max(this.groundOrDeck(x, y), this.waterAt(x, y));
  }

  /** Convert a CSS click to a world ground point (for build placement). */
  groundPoint(cssX: number, cssY: number): [number, number] | null {
    const dpr = this.dpr();
    this.screen[0] = cssX * dpr;
    this.screen[1] = cssY * dpr;
    this.host.camera.screenToWorldRay(this.ray, this.screen, this.host.viewport());
    return this.groundHit();
  }

  /** Time of day for the HUD clock: game-hour + day/night flag. */
  timeOfDay(): { hour: number; isDay: boolean; eclipse: boolean } {
    return { hour: this.sim.timeOfDay, isDay: this.sim.isDay, eclipse: this.sim.eclipse };
  }

  /** The REAL click volumes of every drawn body — for the debug collider overlay. These are
   *  the model's OWN collision shapes wherever it carries any (which is what the cursor is
   *  actually tested against; see pickAt), so what the overlay draws is the thing being hit
   *  rather than a stand-in for it. Pathing & LOS obstruction are read straight off the
   *  grid/vision map by the renderer, and are a different system entirely. */
  debugUnitColliders(): PickVolume[] {
    const out: PickVolume[] = [];
    for (const e of this.entries) {
      const u = this.frameUnit(e.simId);
      if (!u || e.hidden) continue;
      this.pickVolumes(e, u, out);
    }
    return out;
  }

  /** CLICK/selection colliders for every ground item — drawn (radius ITEM_PICK_RADIUS)
   *  by the debug overlay so the pickable area an item exposes is visible (it's why an
   *  item dropped by a gold mine can be hard to hit: its ring, not the mine's, must be
   *  clicked). Kept separate from unit colliders since items aren't sim units. */
  debugItemColliders(): Array<{ x: number; y: number; z: number; radius: number }> {
    const out: Array<{ x: number; y: number; z: number; radius: number }> = [];
    for (const it of this.sim.items.values()) {
      out.push({ x: it.x, y: it.y, z: this.heightAt(it.x, it.y), radius: ITEM_PICK_RADIUS });
    }
    return out;
  }

  /** Remaining route for every moving unit — current position followed by the
   *  waypoints it still has to reach — for the "Show Pathing" debug overlay. The
   *  path shrinks as the unit consumes waypoints and vanishes when it settles, so
   *  a line drawn from this traces the unit until it finishes moving. */
  debugUnitPaths(): UnitRoutes {
    const out: Array<Array<[number, number]>> = [];
    for (const [, u] of this.sim.units) {
      if (!u.moving || u.waypoint >= u.path.length) continue;
      const pts: Array<[number, number]> = [[u.x, u.y]];
      for (let i = u.waypoint; i < u.path.length; i++) pts.push([u.path[i][0], u.path[i][1]]);
      out.push(pts);
    }
    return out;
  }

  /**
   * Which of the three selection-circle colours a unit wears, from the LOCAL player's seat —
   * see RingInfo.allegiance for the data. Green is what you OWN and nothing else: an ally's
   * unit is somebody else's, and WC3 rings it the same neutral yellow it rings a shop, a
   * critter or a gold mine with. (Everything hostile, creeps included, is red.)
   *
   * This was `owner === local || team === teamOf(local)` — green for the whole team, which is
   * indistinguishable from correct in a melee game you are playing alone and wrong the moment
   * anyone is allied to you. A campaign is the plain case: Terror of the Tides' chapter one
   * puts the Watchers, the Villagers and the Prisoners on your force, and every one of them
   * lit up green as though you had built it.
   */
  private ringAllegiance(u: { id?: number; neutralSlot?: number; owner: number; neutralPassive: boolean; critterGuise?: boolean }): RingInfo["allegiance"] {
    if (u.owner === this.localPlayer) return "own";
    // An ally's unit we COMMAND (shared control, issue #397) rings friend-green like our own —
    // the real client's shared hero wears the green ring (the developer's screenshot).
    if (u.id !== undefined && u.owner >= 0 && this.controls(u.id)) return "own";
    if (this.guised(u) || this.sim.neutralPlayers.has(u.owner)) return "neutral";
    if (u.neutralPassive) return this.passiveFoe(u) ? "enemy" : "neutral";
    if (u.owner >= 0 && this.localAlly(u.owner)) return "neutral";
    return "enemy";
  }

  /** Has the map's script turned this Neutral Passive unit's player against the LOCAL one — a town
   *  guard on Player(15) who hunts an outlaw? `SimWorld.hostile`'s own rule, asked for a player. */
  private passiveFoe(u: { owner: number; neutralPassive: boolean; neutralSlot?: number }): boolean {
    if (!u.neutralPassive || this.observing) return false;
    const slot = jassOwnerOf(u);
    return this.sim.passiveWritten(this.localPlayer, slot) && this.sim.passivePlayers(this.localPlayer, slot) === false;
  }

  /** The circle round one unit, wherever it is drawn: selected, hovered, boxed or indicated. */
  private ringRound(e: Entry, u: RenderUnit): RingInfo {
    return { x: this.bodyX(e, u), y: this.bodyY(e, u), z: this.standZ(e, u.x, u.y) + e.moveHeight, deck: this.ringInTheAir(e, u) ?? this.deckUnder(u.x, u.y), radius: e.selRadius, owner: u.owner, team: u.team, sizeToRadius: !!u.building, allegiance: this.ringAllegiance(u), isBuilding: !!u.building };
  }

  /** The world height an air unit's circle floats at, or undefined for one that lies on the ground.
   *  `Units\UnitUI.slk` `selZ` ("Art - Selection Circle - Height") says how high: 230 on every
   *  flyer that has one, a hair under the 240 most of them fly at, and 0 on everything that walks.
   *  It rides up and down with the body — over a wood, off the ground as a Destroyer lifts, and down
   *  to the ground with one a net has landed. */
  private ringInTheAir(e: Entry, u: RenderUnit): number | undefined {
    const def = this.registry.get(e.typeId);
    if (!def?.selZ || e.moveHeight <= 0) return undefined;
    const up = def.selZ + e.moveHeight - lift(def.moveHeight) + (e.over ?? 0);
    return this.standZ(e, u.x, u.y) + Math.max(up, 0);
  }

  /** Ground-circle info for every selected unit (the renderer draws each ring as
   *  a flat model on the terrain so geometry occludes it). */
  selectionRings(): RingInfo[] {
    const out: RingInfo[] = [];
    for (const id of this.selected) {
      const u = this.frameUnit(id); // the ring sits under the MODEL, so it reads the model's record
      const e = this.byId.get(id);
      // Nothing to ring for a unit that is off the field — an Orc peon inside the structure it
      // is raising stays SELECTED (applyVisibility), and its parked-at-the-centre coordinates
      // are not a place it can be said to be standing.
      if (u && isOffField(u)) continue;
      // Buildings get a ring sized to their footprint (a constant tiny ring is
      // hidden under the model); units keep the constant ring. Neutral Passive
      // entities ring yellow.
      if (u && e) out.push({ ...this.ringRound(e, u), dashed: this.allyDrives(id) });
    }
    if (this.selectedMine !== null) {
      const m = this.sim.mines.get(this.selectedMine);
      // A gold mine is Neutral PASSIVE (yellow ring), not hostile (red).
      if (m) out.push({ x: m.x, y: m.y, z: this.heightAt(m.x, m.y), radius: m.radius * MINE_RING_SCALE, owner: -1, team: -2, sizeToRadius: true, allegiance: "neutral" });
    }
    if (this.selectedItem !== null) {
      const it = this.sim.items.get(this.selectedItem);
      // A ground item rings yellow (neutral), like a mine — sized to the item.
      if (it) out.push({ x: it.x, y: it.y, z: this.groundOrDeck(it.x, it.y), deck: this.deckUnder(it.x, it.y), radius: ITEM_RING_RADIUS, owner: -1, team: -2, sizeToRadius: true, allegiance: "neutral" });
    }
    return out;
  }

  /** The ring an INDICATOR blinks round one unit (UnitAddIndicator — a transmission's speaker):
   *  the unit's own selection ring, where the unit stands NOW, so a speaker walking while it
   *  talks carries the blink with it. Null for a unit that is gone or off the field. */
  indicatorRing(id: number): RingInfo | null {
    const u = this.frameUnit(id);
    const e = this.byId.get(id);
    if (!u || !e || isOffField(u)) return null;
    return this.ringRound(e, u);
  }

  /**
   * The circles "Show range indicators" lays on the ground (game/rangeIndicator.ts): how far the
   * ability or the item under the cursor reaches from whoever would use it — or, with nothing
   * hovered, the one that is ARMED.
   *
   * One circle, round the unit the card belongs to. A group's aimed spell goes to whichever of it
   * is nearest the click (castFromSelection), but a ring round each of eight Sorceresses is a page
   * of green; the card is the primary's and so is its range.
   */
  rangeRings(hovered: Ranged | null): RangeRing[] {
    const aimed = hovered ?? this.armedReach();
    // A shop's own ability is measured from the shop, whoever pressed it (armedCast.shopId).
    const shopId = hovered || this.orderMode !== "cast" ? undefined : this.armedCast?.shopId;
    const id = shopId ?? this.primary;
    const u = id !== null ? this.sim.units.get(id) : undefined;
    // Somebody else's pockets say what a thing does, never where it would land.
    if (!aimed || !u || (!shopId && !this.controls(u.id))) return [];
    const weaponRange = u.weapons.reduce((r: number, w) => (w.enabled ? Math.max(r, w.range) : r), 0);
    const ring = (radius: number): RangeRing[] => {
      const at = radius > 0 ? this.indicatorRing(u.id) : null;
      return at ? [{ key: `range-${u.id}`, x: at.x, y: at.y, radius }] : [];
    };
    if ("attack" in aimed) {
      // The weapon's own range, researches in it (Long Rifles), from the hull as the sim measures a
      // blow. With a slot for the ground and one for the air, the longer; Attack Ground is the gun's.
      const range = aimed.attack === "attackground" ? this.sim.groundWeapon(u)?.range ?? 0 : weaponRange;
      return ring(range > 0 ? range + u.radius : 0);
    }
    let defs: Array<{ def: AbilityDef; rank: number }>;
    let pressed = false;
    if ("slot" in aimed) {
      const held = u.inventory[aimed.slot];
      pressed = !!held && !!this.items.get(held.itemId)?.usable;
      defs = !held ? [] : this.sim.itemAbilitiesOf(held).flatMap((aid: string) => {
        const def = this.sim.itemAbilityDefOf(held.id, aid);
        return def ? [{ def, rank: 1 }] : [];
      });
    } else defs = [aimed];
    if (defs.some((d) => d.def.code === TOWN_PORTAL_CODE)) return this.portalHalls();
    const bearer = { radius: u.radius, weaponRange };
    return ring(defs.reduce((r: number, d) => Math.max(r, abilityReach(d.def, d.rank, bearer, pressed)), 0));
  }

  /** What is being aimed right now, as `rangeRings` takes it: an armed Attack, an armed spell or an
   *  armed item (not one merely picked up to be moved or dropped, which reaches nowhere). */
  private armedReach(): Ranged | null {
    if (this.orderMode === "attack" || this.orderMode === "attackground") return { attack: this.orderMode };
    if (this.orderMode === "item" && this.armedItem && this.armedItem.mode !== "move") return { slot: this.armedItem.slot };
    const cast = this.orderMode === "cast" ? this.armedCast : null;
    if (!cast) return null;
    if (cast.shopId) {
      const def = this.abilities.get(cast.abilityId ?? cast.code);
      return def ? { def, rank: 1 } : null;
    }
    const sheet = this.primary !== null ? this.sim.units.get(this.primary)?.abilities : undefined;
    const ab = sheet?.find((a) => a.id === cast.code && a.level >= 1) ?? sheet?.find((a) => a.code === cast.code && a.level >= 1);
    const def = ab && (ab.def ?? this.abilities.get(ab.as ?? ab.id));
    return ab && def ? { def, rank: ab.level } : null;
  }

  /** A Scroll of Town Portal reaches the whole map, so what it shows is WHERE it may be aimed, and so
   *  where the army can land: a circle round each finished town hall the scroll takes, the player's
   *  own and an ally's (SimWorld.nearestHall). It goes on the minimap too. The circle is wider than
   *  the default view, and the hero holding the scroll is usually on the other side of the map, so on
   *  the ground alone the player would hover it and see nothing. */
  private portalHalls(): RangeRing[] {
    const out: RangeRing[] = [];
    for (const b of this.sim.units.values()) {
      if (b.owner !== this.localPlayer && !this.alliances.coAllied(this.localPlayer, b.owner)) continue;
      if (!this.sim.isStandingHall(b)) continue;
      const at = this.indicatorRing(b.id);
      if (at) out.push({ key: `range-${b.id}`, x: at.x, y: at.y, radius: TOWN_PORTAL_AIM, onMinimap: true });
    }
    return out;
  }

  /** Ground-circles for the units currently inside the live drag-box, so the player previews
   *  the pick before releasing. Each wears its OWN allegiance colour (`ringAllegiance`) —
   *  green for yours, red or yellow for the single foreign body a box may take. */
  previewRings(): RingInfo[] {
    const out: RingInfo[] = [];
    for (const id of this.previewIds) {
      const u = this.frameUnit(id);
      const e = this.byId.get(id);
      if (u && e) out.push(this.ringRound(e, u));
    }
    return out;
  }

  /** Ground-circle for the hovered unit or gold mine (skipped if it's already
   *  selected). A hovered mine gets a neutral (yellow) ring, exactly like a
   *  selected one. */
  hoverRing(): RingInfo | null {
    if (this.hovered !== null && !this.selected.has(this.hovered)) {
      const u = this.frameUnit(this.hovered);
      const e = this.byId.get(this.hovered);
      if (u && e) return this.ringRound(e, u);
    }
    if (this.hoveredMine !== null && this.hoveredMine !== this.selectedMine) {
      const m = this.sim.mines.get(this.hoveredMine);
      if (m) return { x: m.x, y: m.y, z: this.heightAt(m.x, m.y), radius: m.radius * MINE_RING_SCALE, owner: -1, team: -2, sizeToRadius: true, allegiance: "neutral" };
    }
    if (this.hoveredItem !== null && this.hoveredItem !== this.selectedItem) {
      const it = this.sim.items.get(this.hoveredItem);
      if (it) return { x: it.x, y: it.y, z: this.heightAt(it.x, it.y), radius: ITEM_RING_RADIUS, owner: -1, team: -2, sizeToRadius: true, allegiance: "neutral" };
    }
    return null;
  }

  /** Ids of the units an armed point-AoE spell would affect if cast at world (wx,wy)
   *  — its valid targets, so the renderer can green-tint their meshes while aiming
   *  (issue #20). Delegates to the sim's own area-effect predicate (targs1), so the
   *  highlight matches who the cast actually hits, friendly fire included. Empty
   *  unless a point-target spell with an area (or Attack Ground) is armed. */
  aoeTargetIds(wx: number, wy: number): number[] {
    const aoe = this.armedAoe();
    if (!aoe) return [];
    if (aoe.shell) return this.sim.groundShellTargets(aoe.shell, wx, wy);
    const caster = this.primary !== null ? this.sim.units.get(this.primary) : undefined;
    if (!caster) return [];
    if (aoe.ward) {
      // A ward's aura is the WARD's, not the caster's: the Hero who drops it stands in its
      // circle like anybody else (no `self` exclusion — casterId 0), and a friendly aura goes to
      // the ward's own side alone, so the `neutral` in Aoar's flags lights no critter
      // (SimWorld.applyAuras' `alliedAura`).
      return this.sim.areaEffectTargets(0, caster.team, aoe.flags, wx, wy, aoe.area).filter((id) => !this.sim.units.get(id)?.neutralPassive);
    }
    return this.sim.areaEffectTargets(caster.id, caster.team, aoe.flags, wx, wy, aoe.area);
  }

  /** Positions of the trees an armed AoE would destroy at (wx,wy) — drives the green
   *  tree highlight, mirroring aoeTargetIds for units. Non-empty only for a point AoE
   *  whose targs1 lists `tree` (Flame Strike), so trees light up green exactly when the
   *  cast would fell them — or for a shell whose `splashTargs` does. */
  aoeTreePoints(wx: number, wy: number): Array<{ x: number; y: number }> {
    const aoe = this.armedAoe();
    if (aoe?.shell) return this.sim.groundShellTrees(aoe.shell, wx, wy).map((t) => ({ x: t.x, y: t.y }));
    if (!aoe || !aoe.flags.includes("tree")) return [];
    return this.sim.treesInArea(wx, wy, aoe.area).map((t) => ({ x: t.x, y: t.y }));
  }

  /** Set which units are highlighted as valid AoE-spell targets (green mesh tint,
   *  applied in applyFogTint). Called each frame while aiming; empty clears it. */
  setAoeHighlight(ids: Iterable<number>): void {
    this.aoeHighlight = new Set(ids);
  }

  /**
   * The Birth clip of the tier this building is upgrading INTO, resolved against the body
   * already standing here.
   *
   * A tiered building is one model carrying every tier as sequences (HumanTower.mdx is the
   * Scout, Guard, Cannon AND Arcane towers; uzg1/uzg2 share the Ziggurat's), and which clips
   * a tier may see is decided by its `Animprops` — so the target's birth is a clip this
   * instance already has, just named with the target's tier tokens ("Birth Upgrade First").
   * Reading it through findBirthFields with the TARGET's props is the whole trick.
   *
   * A pair that genuinely changes model file has nothing here to play, and says so with -1:
   * there is no new body until the morph lands, so it keeps the old "queue is busy" pose.
   */
  private upgradeBirthFor(e: Entry, toTypeId: string): { seq: number; start: number; end: number } {
    if (e.upgradeBirth?.toTypeId === toTypeId) return e.upgradeBirth;
    const def = this.registry.get(toTypeId);
    const f =
      def && def.model === e.modelPath
        ? findBirthFields(e.unit.instance.model.sequences, def.animProps)
        : { birthSeq: -1, birthStart: 0, birthEnd: 0 };
    e.upgradeBirth = { toTypeId, seq: f.birthSeq, start: f.birthStart, end: f.birthEnd };
    return e.upgradeBirth;
  }

  /** How far up `e` is drawn while `key` rises on it, which has got to `to`. */
  private risen(e: Entry, key: string, to: number): number {
    return e.rise?.key === key ? e.rise.shown : to;
  }

  /** Re-pin under-construction buildings' Birth frame to construction progress
   *  AFTER the renderer's animation update — otherwise mdx-m3-viewer's per-frame
   *  frame advance creeps the birth forward, so a HALTED construction still
   *  looked like it was building. Called each frame post-update; this makes the
   *  birth freeze when paused and resume exactly with progress. A tier upgrade is
   *  scrubbed the same way, and creeps the same way if it isn't re-pinned here.
   *
   *  This is also where a rise is moved on between the steps its progress comes in (`glideRise`),
   *  being the one place that runs every drawn frame; `dt` is the frame's own seconds of game. */
  repinConstructionFrames(dt: number): void {
    for (const e of this.entries) {
      // The SAME record the entry sync scrubbed this frame (item 10c-2c-4). Reading the sim
      // here while the sync read the snapshot would set the birth frame twice per frame from
      // two different progresses — a building that visibly stutters between two states of
      // construction on a client, and only on a client.
      const u = this.frameUnit(e.simId);
      if (!u?.building || e.frozen) {
        e.rise = undefined; // a fogged building is a still picture (applyFogFreeze)
        continue;
      }
      if (u.building.constructionLeft > 0) {
        if (e.birthSeq < 0) continue;
        e.rise = glideRise(e.rise, "", 1 - u.building.constructionLeft / u.building.buildTimeTotal, dt);
        e.unit.instance.frame = e.birthStart + e.rise.shown * (e.birthEnd - e.birthStart);
        continue;
      }
      const job = u.building.queue[0];
      if (job?.kind !== "upgrade") {
        e.rise = undefined;
        continue;
      }
      e.rise = glideRise(e.rise, job.unitId, upgradeProgress(job), dt);
      const pose = this.upgradePose(e, job);
      if (pose && e.curSeq === pose.seq) e.unit.instance.frame = pose.frame;
    }
  }

  /**
   * What a building's body shows while it upgrades: the target tier's Birth scrubbed to the
   * timer (upgradeBirthFor), or — for a Tree of Life — its work clip HELD on its first frame.
   *
   * TreeofLife.mdx is one file for all three trees and authors no per-tier Birth at all, so
   * there is nothing of the tree itself to scrub. The upgrade is drawn by the `[Atol]` "tree of
   * life upgrade ability" instead (Units\NightElfAbilityFunc.txt: TreeofLifeUpgradeTargetArt on
   * the origin and TreeofLifeUpgradeTargetArtHand in each hand — worn by MapViewerScene's
   * collectTreeUpgradeFx), and the tree stands still inside that art on frame 0 of
   * "stand birth alternate work upgrade first second". The model says the two belong together:
   * that clip spans 9000–12333, exactly the art's own "Birth Upgrade First".
   *
   * Keyed on the ABILITY in the type's `abilList`, never on the type id, so a map's own tree
   * carrying an `Atol` clone upgrades the same way. Null keeps the ordinary picker ("queue is
   * busy").
   */
  private upgradePose(e: Entry, job: RenderBuildJob): { seq: number; frame: number } | null {
    const b = this.upgradeBirthFor(e, job.unitId);
    if (b.seq >= 0) return { seq: b.seq, frame: b.start + this.risen(e, job.unitId, upgradeProgress(job)) * (b.end - b.start) };
    const work = e.anims.standWork;
    // The TYPE's list, not the unit's: `Atol` is presentation only, so the sim never seats it.
    const own = this.registry.get(e.typeId)?.abilities ?? [];
    if (work < 0 || !own.some((id) => this.abilities.get(id)?.code === TREE_UPGRADE_ABILITY)) return null;
    const iv = e.unit.instance.model?.sequences?.[work]?.interval;
    return { seq: work, frame: iv ? iv[0] : 0 };
  }

  /** The rally flags of the primary selected UNIT-PRODUCING building, first to last: one, or one
   *  more for each that was shift-queued behind it. Towers/farms/etc. don't produce units, so
   *  they have none; nor has an uprooted Ancient, nor a building nobody has planted one for —
   *  WC3 shows no flag until you set one. */
  rallyFlags(): Array<{ x: number; y: number; z: number; owner: number }> {
    if (this.primary === null) return [];
    const bu = this.sim.units.get(this.primary);
    const b = this.sim.rallyOf(this.primary); // a building's, or a Pocket Factory's own
    if (!bu || !b || !this.sim.acceptsRally(this.primary)) return [];
    return rallyLegs(b).map((leg) => ({ ...this.rallyFlagAt(leg), owner: bu.owner }));
  }

  /** Where one rally flag is drawn. */
  private rallyFlagAt(leg: RallyLeg): { x: number; y: number; z: number } {
    // For a mine/tree/unit rally, put the flag on the live target (a followed
    // unit may have moved); fall back to the stored point if it's gone.
    let { x, y } = leg;
    if (leg.kind === "unit") {
      const t = this.sim.units.get(leg.targetId);
      const e = this.byId.get(leg.targetId);
      if (t) { x = this.drawnX(t); y = this.drawnY(t); }
      const top = t?.building && e ? this.overheadOf(e, t) : null;
      // From the ground under the BUILDING, not under the point its top leans out over.
      if (top) return { x: x + top[0], y: y + top[1], z: this.groundOrDeck(x, y) + top[2] };
    } else if (leg.kind === "tree") {
      const t = this.sim.trees.get(leg.targetId);
      if (t) { x = t.x; y = t.y; }
    } else if (leg.kind === "mine") {
      const m = this.sim.mines.get(leg.targetId);
      if (m) { x = m.x; y = m.y; }
    }
    // The flag carries a team-colour slot (the rally-flag models' texture replaceableId 1 —
    // human, orc and night elf; the undead banner is bone and has none), so it must be
    // tinted with the OWNING player's colour — not left on the default slot 0, which is
    // red (issue #86).
    //
    // …and it is LIFTED when it is planted ON something. A flag stands on the ground, which
    // is the right answer for a point rally and the wrong one for a target: on a tree it is
    // inside the trunk, on a building inside the wall, and from most camera angles it is not
    // there at all. See rallyLift for how far.
    return { x, y, z: this.groundOrDeck(x, y) + this.rallyLift(leg.kind, leg.targetId) };
  }

  /** Where a building's own "Overhead Ref" stands, in world units off its base: the point the
   *  game hangs an overhead effect from, which every stock building names just over its roof (a
   *  Farm's at 149, a Town Hall's at 352, a Necropolis's at 478). The model at REST and at its
   *  full size, so a flag there does not ride the building's animation or its construction. A
   *  two-form model has a second one for its other form ("Overhead Alternate Ref"). Null for a
   *  model with none. */
  private overheadOf(e: Entry, u: SimUnit): [number, number, number] | null {
    let best: ArrayLike<number> | undefined;
    for (const a of Array.from(e.unit.instance.model.attachments ?? [])) {
      if (!a.pivot || !/^overhead\b/i.test(a.name)) continue;
      const alternate = /\balternate\b/i.test(a.name);
      if (!best || alternate === !!u.altModel) best = a.pivot;
    }
    if (!best) return null;
    const s = e.baseScale || 1;
    const c = Math.cos(u.bodyFacing), n = Math.sin(u.bodyFacing);
    return [(best[0] * c - best[1] * n) * s, (best[0] * n + best[1] * c) * s, best[2] * s];
  }

  /** How far a rally flag stands off the ground, by what it was planted on. A plain point
   *  rally is flat on the terrain, as it should be; everything else is a flag ON a thing.
   *  A tree gets the canopy lift its queue flag already uses, so the two agree; a mine its own
   *  roof, or that of the building raised over it. */
  private rallyLift(kind: RallyKind, targetId: number): number {
    if (kind === "tree") return TREE_FLAG_HEIGHT;
    if (kind === "mine") {
      const cover = this.sim.mines.get(targetId)?.entangledBy ?? 0;
      const u = this.sim.units.get(cover);
      const e = this.byId.get(cover);
      return (u && e && this.overheadOf(e, u)?.[2]) || MINE_FLAG_HEIGHT;
    }
    if (kind !== "unit") return 0;
    const t = this.sim.units.get(targetId);
    if (!t) return 0;
    // A rally on a flying unit rides at its altitude — the flag marks where the thing IS —
    // and on ANY unit it stands up at its head rather than between its feet, where a body
    // walking over it hides it (a rally on a hero is the flag you most want to find).
    if (!t.building) {
      const e = this.byId.get(targetId);
      return e ? e.moveHeight + this.headHeight(e) : 0;
    }
    return RALLY_TARGET_LIFT;
  }

  /** Roughly how high a unit's head is above its feet: twice the centre height of its Stand
   *  sequence's bounding sphere (the MDX carries one per sequence; a body standing on its own
   *  origin has its centre at half its height), scaled as it is drawn, and taken a little under
   *  the top so a flag reads as ON the head rather than hovering over it. Clamped, with a flat
   *  fallback for a body whose bounds are missing or degenerate. */
  private headHeight(e: Entry): number {
    const seqs = e.unit.instance.model.sequences as ReadonlyArray<{ name: string; bounds?: { z?: number } }>;
    const stand = seqs.find((q) => /^stand/i.test(q.name)) ?? seqs[0];
    const centre = stand?.bounds?.z ?? 0;
    const h = centre > 1 ? 2 * centre * (e.baseScale || 1) * RALLY_HEAD_FRACTION : RALLY_HEAD_FALLBACK;
    return Math.min(RALLY_HEAD_MAX, Math.max(RALLY_HEAD_MIN, h));
  }

  /** World positions of every SELECTED unit's shift-queued orders, for the small
   *  queue flags (rendered only while the owner is selected). A queued lumber
   *  harvest flags the tree top; other orders flag the ground point/target. */
  queueMarkers(): Array<{ x: number; y: number; z: number; owner: number }> {
    const out: Array<{ x: number; y: number; z: number; owner: number }> = [];
    for (const id of this.selected) {
      const u = this.sim.units.get(id);
      if (!u) continue;
      for (const o of u.orderQueue) {
        // One that only waits for a spell to go off (SimWorld.keepOrder) is run a moment later: a
        // flag there would blink. Behind a channel it waits as long as any queued order.
        if (o.held && !this.sim.holdsChannel(id)) continue;
        const m = this.markerFor(o);
        // Same flag model as the rally point, so the same team-colour rule applies:
        // it belongs to the unit that queued the order (issue #86).
        if (m) out.push({ ...m, owner: u.owner });
      }
    }
    return out;
  }

  /** World position (with height) of a queued order's target, or null if its
   *  target has since vanished. Lumber harvests sit atop the tree. */
  private markerFor(o: QueuedOrder): { x: number; y: number; z: number } | null {
    switch (o.kind) {
      case "move":
      case "attackmove":
      case "attackground":
      case "patrol":
      case "buildnew":
        return { x: o.x, y: o.y, z: this.heightAt(o.x, o.y) };
      case "hold":
      case "stop":
      case "useitem":
      case "garrison":
      case "getitem":
      case "sellitem":
      case "giveitem":
      case "returnresources":
      case "rally": // (a newborn on its way round its building's flags: they are the building's to show)
        return null; // none of these has a destination/target to draw a marker for — the
        // depot a Return Goods walks to is picked at the moment it runs, not at the click
      case "attack":
      case "follow": {
        const t = this.sim.units.get(o.targetId);
        return t ? { x: t.x, y: t.y, z: this.heightAt(t.x, t.y) } : null;
      }
      case "buildresume":
      case "repair": {
        const b = this.sim.units.get(o.buildingId);
        return b ? { x: b.x, y: b.y, z: this.heightAt(b.x, b.y) } : null;
      }
      case "drink": {
        const w = this.sim.units.get(o.wellId);
        return w ? { x: w.x, y: w.y, z: this.heightAt(w.x, w.y) } : null;
      }
      case "cast": {
        // Where the spell is aimed: the target's own position for a unit-target one, the point
        // for the rest. A self cast (no target, no point) marks nothing — there is nowhere to
        // put a flag for "and then Avatar".
        const t = o.targetId ? this.sim.units.get(o.targetId) : undefined;
        if (t) return { x: t.x, y: t.y, z: this.heightAt(t.x, t.y) };
        return o.x || o.y ? { x: o.x, y: o.y, z: this.heightAt(o.x, o.y) } : null;
      }
      case "rootat":
      case "dropitem":
        return { x: o.x, y: o.y, z: this.heightAt(o.x, o.y) };
      case "attacktree": {
        const t = this.sim.trees.get(o.treeId);
        return t ? { x: t.x, y: t.y, z: this.heightAt(t.x, t.y) + TREE_FLAG_HEIGHT } : null;
      }
      case "attackitem": {
        const it = this.sim.items.get(o.itemId);
        return it ? { x: it.x, y: it.y, z: this.heightAt(it.x, it.y) } : null;
      }
      case "entangleat": {
        const m = this.sim.mines.get(o.mineId);
        return m ? { x: m.x, y: m.y, z: this.heightAt(m.x, m.y) } : null;
      }
      case "harvest": {
        if (o.res === "lumber") {
          const t = this.sim.trees.get(o.nodeId);
          return t ? { x: t.x, y: t.y, z: this.heightAt(t.x, t.y) + TREE_FLAG_HEIGHT } : null;
        }
        const m = this.sim.mines.get(o.nodeId);
        return m ? { x: m.x, y: m.y, z: this.heightAt(m.x, m.y) } : null;
      }
    }
  }

  /** Where the primary selected unit / mine is DRAWN: what a portrait click centres the camera on and
   *  a HELD portrait rides. Asked of the sim instead, the camera moved 20 times a second under a body
   *  that glides between, and the picture shook: in a campaign, whose rules run on the page. */
  selectedPosition(): [number, number] | null {
    if (this.selectedMine !== null) {
      const m = this.sim.mines.get(this.selectedMine);
      return m ? [m.x, m.y] : null;
    }
    if (this.primary === null) return null;
    const u = this.sim.units.get(this.primary);
    return u ? [this.drawnX(u), this.drawnY(u)] : null;
  }

  /** Direct access to the headless sim (map wiring: trees/mines/stash). */
  /**
   * READ-ONLY view of the world, for everything the renderer needs in order to draw.
   * `SimWorld` satisfies it structurally; the maps are `ReadonlyMap`, so a consumer that
   * tries to edit the authoritative world stops compiling. See game/simView.ts.
   */
  get simView(): SimView {
    return this.sim;
  }

  /**
   * Attach a LAN match's end of the wire (docs/multiplayer.md Phase E item 10b/10b-note).
   *
   * Called once, after `startMelee`/`startCustom`, so the world it will snapshot already
   * exists. In single-player this is never called and `driveMatchLink` is a no-op — the local
   * player's behaviour is unchanged either way, which is the whole of sequencing B: the client
   * keeps simulating, and the link only sends (host) or compares-and-logs (client) alongside.
   */
  attachMatchLink(setup: MatchLinkSetup): void {
    const link = new MatchLink(setup.channel, setup.localPlayer, setup.seats, setup.hostPeer);
    this.matchLink = link;
    this.matchLinkIsHost = setup.isHost;
    link.onDialog = this.remoteDialog; // set before the link existed, in either order
    link.onMapScreen = (msg) => this.onMapScreen?.(msg);
    link.onPlayerBack = (player) => this.onPlayerBack?.(player);
    link.onMapFrame = (player, frame, event) => this.onMapFrame?.(player, frame, event);
    link.onMapArrow = (player, event, meta, down) => this.onMapArrow?.(player, event, meta, down);
    // Chat, both directions: on the host a client's request, already stamped with a real
    // sender; on a client the host's ruling that we were meant to hear this. Both end up at
    // the same renderer callback, which routes (host) or just shows it (client).
    link.onChatSaid = (line) => this.onChatSaid?.(line);
    link.onSignal = (from, x, y) => this.onSignalHeard?.(from, x, y);
    link.onVoice = (from, data) => this.onVoiceHeard?.(from, data);
    // The pause, both ways round: on the host a player's request to judge, on a client the
    // ruling to obey. Neither is state this controller keeps — the pause belongs to the
    // renderer, which owns the world's clock — so both are passed straight through.
    link.onPauseAsked = (player, on) => this.onPauseAsked?.(player, on);
    link.onPauseRuled = (msg) => this.onPauseRuled?.(msg.on, msg.by, msg.left, msg.denied === true);
    // "Waiting for players..." — the host's countdown for a dropped player, obeyed the same way.
    link.onSuspend = (msg) => this.onSuspend?.(msg);
    // The score table for a client leaving mid-match (issue #199): asked of the host, answered
    // by the renderer, which owns the seat facts the table is built with.
    link.onScoresAsked = (player) => this.onScoresAsked?.(player);
    link.onScores = (scores) => this.onScores?.(scores);
    // The match's replay, sent by the host when the game ends (issue #158).
    link.onReplay = (bytes) => this.onReplay?.(bytes);
    // …and each client's input track on its way to the host's recording (game/inputTrack.ts).
    link.onInputs = (player, scheme, samples, id) => this.onInputs?.(player, scheme, samples, id);
    if (setup.isHost) {
      // The host is the only party that judges an arriving command. `CommandRouter` resolves
      // the relay's `from` stamp — which no client can forge — to a slot, and a command whose
      // sender holds no seat is dropped (item 9). Then the SAME `Authority.execute` a local
      // action goes through, so a peer's order is judged by exactly the rule the host's own is.
      const router = new CommandRouter(setup.seats);
      link.onCommand = (from, msg) => {
        const judged = router.receive(from, msg);
        if (!accepted(judged)) {
          if (import.meta.env.DEV) console.info(`[sync] host dropped a command from peer ${from}: ${judged}`);
          return;
        }
        const ok = this.authority.execute(judged.player, judged.cmd);
        // A refused remote command used to be invisible from the client's chair — its local
        // charge undone by the next snapshot, the queued job never echoing back: a silent
        // cancel with no voice ("training instantly canceled", twice reported). The client is
        // now TOLD, with the coarse cause the host can re-derive, and its HUD refuses in the
        // game's own words. The dev console still names the exact command for a bug report.
        if (!ok) {
          link.sendRefusal(from, this.refusalReason(judged.player, judged.cmd));
          if (import.meta.env.DEV) console.info(`[sync] host REFUSED p${judged.player} ${JSON.stringify(judged.cmd)}`);
        } else {
          // Owe the commanding client a snapshot NOW (item 9d): the cadence wait is half of
          // its order-to-motion latency, and the payload that carries the command's first
          // consequences is the one worth not sitting on. A selection has none (it is only
          // counted — game/apm.ts), so it leaves the cadence alone.
          if (judged.cmd.c !== "select") link.expedite(from);
        }
      };
    } else {
      // Client: the authority refused one of our commands — surface it through the same
      // refuse pathway a local refusal uses (the gold line + error sound).
      link.onRefusal = (msg) => this.onRefuse?.(msg.key);
      link.askMapScreen();
    }
  }
  private matchLinkIsHost = false;

  /** Client: the host's word on what the map has on OUR screen (game/mapScreen.ts). */
  onMapScreen: ((msg: MapScreenMessage) => void) | null = null;
  /** Host: a player who had dropped is back. */
  onPlayerBack: ((player: number) => void) | null = null;
  /** Host: a player elsewhere did something to one of the map's own frames. */
  onMapFrame: ((player: number, frame: number, event: number) => void) | null = null;
  /** Client: …and that is us. */
  sendMapFrame(frame: number, event: number): void {
    if (this.matchLink && !this.matchLinkIsHost) this.matchLink.sendMapFrame(frame, event);
  }
  /** Host: a player elsewhere pressed an arrow key, or let go of one. */
  onMapArrow: ((player: number, event: number, meta: number, down: boolean) => void) | null = null;
  /** Client: …and that is us. */
  sendMapArrow(event: number, meta: number, down: boolean): void {
    if (this.matchLink && !this.matchLinkIsHost) this.matchLink.sendMapArrow(event, meta, down);
  }

  /** A chat line arrived over the wire. The renderer fills this in; see mapViewer.deliverChat. */
  onChatSaid: ((line: ChatLine) => void) | null = null;
  /** A minimap signal arriving over the wire (matchLink `signal` / `signals`) — the chat
   *  split: on the host a client asking to signal, on a client the host's routed ruling. */
  onSignalHeard: ((from: number, x: number, y: number) => void) | null = null;
  /** A slice of voice arriving over the wire (matchLink `vox` / `voxs`, issue #133) — the chat
   *  split: on the host a client talking, on a client the host's routed ruling. */
  onVoiceHeard: ((from: number, data: string) => void) | null = null;

  /**
   * A line was said, and these are the players who HEARD it — the routing
   * `MapViewerScene.deliverChat` has already done, handed straight on rather than re-derived.
   *
   * The one way a computer takes anything in from outside its own eyes, and the recipient list
   * is what keeps that honest: a Computer+ player reads exactly the lines `chatRecipients`
   * addressed to it and nothing else, so "help" typed to your OTHER ally is a message this one
   * never saw (src/ai/plus/teamchat.ts). Authority-side only, like everything else the AI runs
   * on — `deliverChat` is not reached on a frozen client.
   */
  heardChat(line: ChatLine, heard: readonly number[]): void {
    this.computerPlus?.heard(line, heard);
    this.candyWar?.heard(line, heard);
    this.warChasers?.heard(line, heard);
    this.miniDota?.heard(line, heard);
    this.legionTd?.heard(line, heard);
    this.balance?.heard(line, heard);
  }

  /** HOST: a client asked for the match to stop or start again (already stamped with a real
   *  sender). The renderer rules on it — see mapViewer.rulePause. */
  onPauseAsked: ((player: number, on: boolean) => void) | null = null;

  /** CLIENT: the host ruled. See mapViewer.takePauseRuling. */
  onPauseRuled: ((on: boolean, by: number, left: number, denied: boolean) => void) | null = null;

  /** CLIENT: who the host is waiting for. See mapViewer.takeSuspend. */
  onSuspend: ((msg: SuspendMessage) => void) | null = null;

  /** HOST: a client is leaving and wants the score table (MatchLink `scorereq`). */
  onScoresAsked: ((player: number) => void) | null = null;
  /** CLIENT: the host's score table arrived. */
  onScores: ((scores: ScoreTable) => void) | null = null;

  /** CLIENT: ask the host for the score table. False when there is no host to ask. */
  askForScores(): boolean {
    if (!this.matchLink || this.matchLinkIsHost) return false;
    this.matchLink.askForScores();
    return true;
  }

  /** HOST: answer a client's ask. */
  sendScores(player: number, scores: ScoreTable): void {
    if (this.matchLink && this.matchLinkIsHost) this.matchLink.sendScores(player, scores);
  }

  /** Which of `players` have eyes on this unit right now, one bit per player slot — the replay
   *  state track's fog bits (game/replayState.ts): what each player KNEW, not what was true. */
  seenByMask(unitId: number, players: readonly number[]): number {
    let mask = 0;
    for (const p of players) if (this.viewpoints.unitVisibleTo(p, unitId)) mask |= 1 << p;
    return mask;
  }

  /** HOST: a batch of a client's input track arrived (MatchLink `inputs`). */
  onInputs: ((player: number, scheme: string, samples: unknown[], id?: string) => void) | null = null;

  /** CLIENT: send the host a batch of our own input track, with our anonymous install id. False
   *  when there is no host. */
  sendInputs(scheme: string, samples: unknown[], id?: string): boolean {
    if (!this.matchLink || this.matchLinkIsHost) return false;
    this.matchLink.sendInputs(scheme, samples, id);
    return true;
  }

  /** CLIENT: the replay the host sent at the end of the game (MatchLink `replaypart`). */
  onReplay: ((bytes: Uint8Array) => void) | null = null;

  /** HOST of a LAN match with its wire still up — the one machine that hands out the replay. */
  get hostsLanMatch(): boolean {
    return !!this.matchLink && this.matchLinkIsHost;
  }

  /** HOST: hand every peer the replay. False when there is nobody to hand it to. */
  sendReplay(bytes: Uint8Array): boolean {
    if (!this.matchLink || !this.matchLinkIsHost) return false;
    this.matchLink.sendReplay(bytes);
    return true;
  }

  /** Is a LAN match's wire attached? The renderer's background pump keys on this: a
   *  networked match must keep simulating when its window is hidden (the authority owes
   *  the room snapshots), where single-player keeps the browser's natural pause. */
  get networked(): boolean {
    return this.matchLink !== null;
  }

  /** The wire itself, for traffic that is neither a command nor a snapshot — chat is the
   *  first of those (`askToSay`/`relaySaid`). Null in a single-player match, which is why
   *  every caller has to cope with there being no wire at all. */
  get matchLinkHandle(): MatchLink | null {
    return this.matchLink;
  }

  /** Option 2 (docs/multiplayer.md): is this machine a client whose `SimWorld` is a record
   *  store the snapshot writes? True from the moment the wire attaches — the local sim
   *  never steps again; until the first payload lands the records simply hold what the
   *  map-script init seeded, which the first application then corrects. */
  get frozenClient(): boolean {
    return this.matchLink !== null && !this.matchLinkIsHost;
  }

  /** The payload object last written into the records, so a payload is applied exactly once
   *  (`MatchLink.latest()` hands back the same object until a new one lands). */
  private lastApplied: WorldSnapshot | null = null;

  /** Write one payload into the record store (see `snapshotApply.ts` for the semantics).
   *  Creation goes through `addSimUnit` under the HOST's id — the def seeds the ~90
   *  sim-internal fields the wire does not carry, and the reserved id is the whole point:
   *  a client allocates no ids of its own, so none can collide (playtest bugs 5/6). */
  private applySnapshot(snap: WorldSnapshot): void {
    // An older host stamps no count: treat everything sent as heard, so nothing is ever held.
    this.commandsAcked = snap.ack ?? this.commandsSent;
    // …and what it had not heard yet, it is told (predictions.ts).
    if (!this.awaitingAck) this.predictions.forget();
    snap = this.predictions.amend(snap, this.commandsAcked);
    // A watcher's lane (issue #168): kept as sent, read by `observerView` — it describes other
    // players' ledgers, which this client's own ledgers are not the place for.
    if (snap.watched) this.watchedLane = new Map(snap.watched.map((w) => [w.player, w]));
    // …and a player's team-mates' banks, for an allied building's panel (allyPanelOf).
    if (snap.allies) {
      this.allyLane = new Map(snap.allies.map((a) => [a.player, a]));
      // …written into the record store as well, because under FULL shared control this client
      // spends a team-mate's bank, and its authority prices that against the ledger (#397).
      for (const a of snap.allies) {
        const stash = this.sim.stashOf(a.player);
        stash.gold = a.gold;
        stash.lumber = a.lumber;
      }
    }
    this.applyControlLane(snap);
    // Who each shop would hand this player's next purchase to: the local authority refuses a `buyitem`
    // without one, and the overhead arrow and the greyed wares both read it.
    this.sim.receiveShopBuyers(snap.recipient, snap.shopBuyers ?? []);
    const res = applyWorldSnapshot(this.sim, snap, (s) => {
      const def = this.registry.get(s.typeId);
      if (!def) return null;
      this.addSimUnit(def, s.x, s.y, s.facing, s.owner, s.team, 0, s.id);
      return this.sim.units.get(s.id) ?? null;
    });
    // Every LIVE pose in the payload goes into the pose buffer under the host time it was built
    // at: the applier has just written where each unit IS, and `tickPoses` rewrites the records
    // every step with where the frame should DRAW it. A unit the payload no longer carries live —
    // fogged, dead, or kept only as a remembered stub — has its poses dropped, so a remembered
    // building is drawn where it was remembered rather than where it last stood.
    this.poses.arrive(snap.time);
    const live = this.poseLive;
    live.clear();
    for (const s of snap.units) {
      if (s.remembered) continue;
      live.add(s.id);
      // Our OWN units skip the buffer when they set off from rest (poseInterp.ts): that start is
      // the delay between a click and the unit moving, and the one the player is waiting on.
      this.poses.push(s.id, snap.time, s.x, s.y, s.facing, s.flyHeight, s.owner === this.localPlayer);
    }
    this.poses.retain((id) => live.has(id));
    // Bodies owed (item 2c): entries for `removed` retire through the ordinary removal
    // drain (`removeUnit` queued them); entries for `created` are owed to the renderer,
    // which grows a model over the existing record exactly like a script spawn.
    this.snapshotSpawns.push(...res.created);
    this.snapshotItemSpawns.push(...res.createdItems);
    const itemDeaths = this.matchLink?.takeItemDeaths();
    for (const id of res.removedItems) this.snapshotItemRemovals.push({ id, died: !!itemDeaths?.has(id) });
    this.snapshotProjSpawns.push(...res.createdProjectiles);
    this.snapshotProjImpacts.push(...res.removedProjectiles);
    // Impacts are drained by the FRAME only (updateProjectiles — a hidden window plays no
    // bursts), so cap what a long-hidden client can accumulate before refocus flushes it.
    if (this.snapshotProjImpacts.length > 256) this.snapshotProjImpacts.splice(0, this.snapshotProjImpacts.length - 256);
    // Each missile's aim fallback: the target's position when the payload was built, for
    // flights whose target is not in OUR payload (ducked into fog, died). Rebuilt per apply —
    // the set is tiny and the previous aims are stale by definition.
    this.projAim.clear();
    // Guarded like `fx` below: a payload without the field (an older host, a hand-fed
    // harness snapshot) must degrade to "no missiles", not wedge every tick from here on —
    // applySnapshot throwing before `lastApplied` is set re-throws on the SAME payload
    // forever, and the client freezes with a live wire.
    for (const p of snap.projectiles ?? []) this.projAim.set(p.id, { x: p.tx, y: p.ty });
    // The interval's spell/ability presentation, into the SAME renderer queues the sim's
    // drains fill where the sim steps — the renderer never learns which world it is in.
    // Taken from the LINK's accumulator rather than off `snap`: events ride exactly one
    // payload each, and a client frame slower than the 60 Hz wire skips payloads — the
    // accumulator collected from every payload RECEIVED, this applied one included.
    const fx = this.matchLink?.takeFx();
    if (fx) {
      this.fxEffects.push(...fx.effects);
      this.fxSplats.push(...fx.splats);
      this.fxLightnings.push(...(fx.lightnings ?? []));
      this.fxLightningStops.push(...(fx.lightningStops ?? []));
      this.fxCastStarts.push(...fx.castStarts);
      this.disarmOnCast(fx.castStarts);
      this.fxCastFires.push(...fx.castFires);
      this.fxCombatTexts.push(...(fx.texts ?? []));
      this.fxTreeHits.push(...fx.treeHits);
      this.fxPickups.push(...fx.pickups);
      this.fxMirrors.push(...fx.mirrors);
      this.playNoises(fx.noises);
    }
    // Which absences are DEATHS: consumed by the removal drain this same tick (`tick`),
    // which routes them through `onDeath` — collapse animation, death cry, corpse —
    // instead of the silent fog retire. Accumulated like fx (a skipped payload's death
    // must still collapse), and the clear() stays safe: a dead unit is absent from every
    // LATER payload too, so an accumulated death's removal lands with this very apply and
    // the drain consumes the id before the next one could clear it.
    this.pendingWireDeaths.clear();
    for (const d of this.matchLink?.takeDeaths() ?? []) this.pendingWireDeaths.set(d.id, { spell: d.spell, collapse: d.collapse });
    // …and the trees it saw come down, into the same renderer queue a local felling fills.
    for (const id of this.matchLink?.takeFelledTrees() ?? []) this.sim.fellTree(id);
    for (const id of this.matchLink?.takeBlightedTrees() ?? []) this.sim.setTreeBlighted(id);
    // …and the engine's announcements that are ours to hear (WorldSnapshot.notices).
    const notices = this.matchLink?.takeNotices();
    if (notices) this.sim.receiveNotices(notices);
    // …and the fog the host's combat is lending our side right now (WorldSnapshot.reveals).
    this.sim.setClientReveals(snap.reveals?.attack ?? [], snap.reveals?.death ?? [], snap.reveals?.item ?? []);
    // …and the channels running in our sight (WorldSnapshot.live).
    this.sim.setClientLiveViews(snap.live?.fields ?? [], snap.live?.teleports ?? []);
    // A gold mine the payload no longer lists has run dry (every live one is always sent —
    // snapshot.ts). Collapsed once OUR eyes are on it rather than the moment it goes, for the
    // fog's reason: a mine emptied in the dark stands in memory until somebody looks. An empty
    // list is a hand-fed payload, not a map with every mine gone at once.
    // …and one a SCRIPT took off the map just goes, as it does where the script runs.
    for (const id of snap.goneMines ?? []) this.sim.forgetMine(id);
    if (snap.mines.length) {
      const listed = new Set(snap.mines.map((m) => m.id));
      for (const m of [...this.sim.mines.values()]) {
        if (!listed.has(m.id) && !this.local.fogBlocksAt(m)) this.sim.dropMine(m.id);
      }
      // …and one we have NO record of is a mine a script raised on the host mid-game
      // (SimWorld.addScriptMine) — the map's own are loaded identically on every machine.
      for (const m of snap.mines) if (!this.sim.mines.has(m.id)) this.sim.adoptMine(m);
    }
    // Records whose type changed in place (Scout Tower → Arcane Tower): the renderer owes
    // each the other model, exactly the host's own morph drain shape.
    this.snapshotMorphs.push(...res.morphed);
    for (const m of res.morphed) {
      const u = this.sim.units.get(m.id);
      if (u) this.sim.retypeRecord(u);
    }
    // …and records that changed hands are owed their new owner's colour (ApplyResult.recoloured).
    for (const c of res.recoloured) this.setUnitTeamColor(c.id, this.playerColor(c.owner));
  }

  /** Payload-declared deaths awaiting this tick's removal drain (client), and the death
   *  positions the wire owes recipients (host). */
  private readonly pendingWireDeaths = new Map<number, { spell?: boolean; collapse?: boolean }>();
  private wireDeaths: WireDeath[] = [];
  private takeWireDeaths(): WireDeath[] {
    if (!this.wireDeaths.length) return this.wireDeaths;
    // One the script has taken the body of since (playDeathCries) is not told as a death: its
    // absence alone puts the model away on the other machine, with no cry and no corpse. (A mine
    // that ran dry never had a body to take: SimWorld.takeMineCollapse.)
    const out = this.wireDeaths.filter((d) => d.collapse || !this.sim.bodyTaken(d.id));
    this.wireDeaths = [];
    return out;
  }

  /** Applier-detected in-place type swaps, for the renderer's `remodelUnit`. */
  private snapshotMorphs: Array<{ id: number; to: string }> = [];
  drainSnapshotMorphs(): Array<{ id: number; to: string }> {
    if (!this.snapshotMorphs.length) return this.snapshotMorphs;
    const out = this.snapshotMorphs;
    this.snapshotMorphs = [];
    return out;
  }

  /** Where a frozen client DRAWS each unit between payloads (docs/multiplayer.md "Snapshot
   *  cadence"): a short per-unit history of the host's poses, played back a measured delay
   *  behind the newest — src/game/poseInterp.ts says why the glide this replaced, restarted on
   *  every arrival, stuttered at 20 Hz. What the applier writes is the unit's pose AT THE
   *  SNAPSHOT, and drawing that verbatim renders the match at the cadence, which the walk-clip
   *  gate (displacement smoothed against `speed * dt`) also reads as standing. So the RECORD
   *  pose is rewritten every step, and every consumer — models, bars, picking, the walk gate,
   *  the camera — inherits the motion, because they all read the records. Public for the dev
   *  heartbeat and the live harness (`jitter`, `delay`). */
  readonly poses = new PoseInterpolator(SNAPSHOT_INTERVAL);
  private readonly poseOut: PoseOut = { x: 0, y: 0, f: 0, h: 0, gliding: false };
  private readonly poseLive = new Set<number>();
  /** Units still sliding toward the newest pose the host sent. The clip picker counts them as
   *  moving (`walkingOn`): a payload's `moving` flag lands the moment it arrives and the pose a
   *  delay later, and a unit that started its swing on the flag would skate the rest of the way
   *  into range mid-swing. Always empty on the host. */
  private readonly poseGliding = new Set<number>();

  /** Advance the pose clock and write the drawn pose into the records. Runs only on a frozen
   *  client, from `tick`, after any fresh payload has been pushed into the buffer. */
  private tickPoses(dt: number): void {
    this.poses.advance(dt);
    this.poseGliding.clear();
    const out = this.poseOut;
    for (const u of this.sim.units.values()) {
      if (!this.poses.sample(u.id, out)) continue;
      u.x = out.x;
      u.y = out.y;
      u.facing = u.bodyFacing = out.f;
      u.flyHeight = out.h;
      if (out.gliding) this.poseGliding.add(u.id);
    }
  }

  /** Is this unit on the move as the frame should SHOW it: the sim's own flag, or — on a frozen
   *  client — still gliding the last of a walk the host has already finished (`poseGliding`). */
  private walkingOn(u: { readonly moving: boolean }, simId: number): boolean {
    return u.moving || this.poseGliding.has(simId);
  }

  /** Records the applier created since the last drain — a client's trained peon, a
   *  scouted enemy building coming back into view. The renderer gives each a body
   *  (item 2c); the record already exists under the HOST's id. */
  private snapshotSpawns: UnitSnapshot[] = [];
  drainSnapshotSpawns(): UnitSnapshot[] {
    if (!this.snapshotSpawns.length) return this.snapshotSpawns;
    const out = this.snapshotSpawns;
    this.snapshotSpawns = [];
    return out;
  }

  /** Ground items the applier created/removed — same 2c contract, for item models. */
  private snapshotItemSpawns: GroundItemSnapshot[] = [];
  private snapshotItemRemovals: Array<{ id: number; died: boolean }> = [];
  drainSnapshotItemSpawns(): GroundItemSnapshot[] {
    if (!this.snapshotItemSpawns.length) return this.snapshotItemSpawns;
    const out = this.snapshotItemSpawns;
    this.snapshotItemSpawns = [];
    return out;
  }
  drainSnapshotItemRemovals(): Array<{ id: number; died: boolean }> {
    if (!this.snapshotItemRemovals.length) return this.snapshotItemRemovals;
    const out = this.snapshotItemRemovals;
    this.snapshotItemRemovals = [];
    return out;
  }

  /** Missiles the applier created/removed — the renderer plays the launch sound and streams
   *  the model for a spawn, and plays the impact burst where a vanished one last was. */
  private snapshotProjSpawns: ProjectileSnapshot[] = [];
  private snapshotProjImpacts: Array<{ id: number; x: number; y: number; z: number }> = [];
  private readonly projAim = new Map<number, { x: number; y: number }>();

  /** Where a missile is headed as a frozen client knows it — the payload's aim (`projAim`) —
   *  for the renderer to point a shell with no unit at the end of it. Undefined on the host,
   *  whose sim record says so itself. */
  projectileAim(id: number): { x: number; y: number } | undefined {
    return this.projAim.get(id);
  }
  drainSnapshotProjSpawns(): ProjectileSnapshot[] {
    if (!this.snapshotProjSpawns.length) return this.snapshotProjSpawns;
    const out = this.snapshotProjSpawns;
    this.snapshotProjSpawns = [];
    return out;
  }
  drainSnapshotProjImpacts(): Array<{ id: number; x: number; y: number; z: number }> {
    if (!this.snapshotProjImpacts.length) return this.snapshotProjImpacts;
    const out = this.snapshotProjImpacts;
    this.snapshotProjImpacts = [];
    return out;
  }

  /** The renderer-facing spell/ability presentation queues (see the fork in `tick`): filled
   *  from the sim's drains where the sim steps, from the payload's `fx` on a frozen client.
   *  Capped so a hidden window (rAF stopped, pump stepping the sim) cannot grow them without
   *  bound — flushing stale bursts on refocus would be worse than dropping them. */
  private fxEffects: SimSpellEffect[] = [];
  private fxSplats: Array<{ splatId: string; x: number; y: number }> = [];
  private fxLightnings: SimLightning[] = [];
  private fxLightningStops: string[] = [];
  private fxCastStarts: Array<{ casterId: number; code: string; abilityId: string; hold: number; loop: boolean; tx: number; ty: number; targetId: number; warnArt: string }> = [];
  private fxCastFires: FxSnapshot["castFires"] = [];
  private fxCombatTexts: CombatText[] = [];
  private fxTreeHits: FxSnapshot["treeHits"] = [];
  private fxPickups: Array<{ unitId: number; art: string; soundLabel: string }> = [];
  private fxMirrors: FxSnapshot["mirrors"] = [];
  private wireFx: FxSnapshot = emptyFx();
  /**
   * **Nothing that HAPPENS in the fog may be shown or heard.** The eyes-on-the-spot test every
   * presentation drain below runs before it hands the renderer an event.
   *
   * This is the LOCAL half of a rule the wire has enforced since it existed: `MatchLink.tickHost`
   * filters these queues per recipient (`viewer.fogBlocksAt`), so a remote client has never been
   * sent an opponent's spell burst out of unscouted ground. The machine holding the authority —
   * a single-player match, or the host's own seat — read the same queues straight out of the sim
   * and was shown everything: every Storm Bolt, every Blizzard, every crit number in the whole
   * match, wherever it happened. The two now ask the same question, so the host and its clients
   * see one match.
   *
   * Two of the queues are deliberately NOT filtered here and say why at their own drain: a
   * lightning bolt is judged per frame at both of its ends, and a lightning STOP is a tag
   * rather than a place.
   *
   * An event with NO position to test (a cast start whose caster died in the same tick) is let
   * through: absence of a point is not evidence the point was hidden.
   */
  private fxShown(p: { x: number; y: number } | undefined): boolean {
    return !p || !this.local.fogBlocksAt(p);
  }
  /** Where a spell effect actually IS: riding its target unit if it was given one (the effect
   *  follows the unit, and so must the fog test), else the point the sim stamped. */
  private fxEffectAt(e: { x: number; y: number; targetId: number }): { x: number; y: number } {
    return (e.targetId ? this.sim.units.get(e.targetId) : undefined) ?? e;
  }
  drainFxEffects(): typeof this.fxEffects {
    if (this.fxEffects.length > 400) this.fxEffects.splice(0, this.fxEffects.length - 400);
    if (!this.fxEffects.length) return this.fxEffects;
    // A `global` effect (a reveal's marker, SimSpellEffect.global) is everybody's, fog or no fog,
    // and a `team` one (the Inferno's meteor) is its caster's side's.
    // The same door as the wire's (MatchLink.tickHost): only a STAMPED effect passes on its team.
    const out = this.fxEffects.filter((e) => e.global || (e.team !== undefined && e.team === this.localTeam) || this.fxShown(this.fxEffectAt(e)));
    this.fxEffects = [];
    return out;
  }
  drainFxSplats(): typeof this.fxSplats {
    if (!this.fxSplats.length) return this.fxSplats;
    const out = this.fxSplats.filter((s) => this.fxShown(s));
    this.fxSplats = [];
    return out;
  }
  drainFxLightnings(): SimLightning[] {
    if (this.fxLightnings.length > 400) this.fxLightnings.splice(0, this.fxLightnings.length - 400);
    if (!this.fxLightnings.length) return this.fxLightnings;
    // NOT fogged HERE — a bolt is the one presentation event that lives for seconds and moves
    // with both of its ends, so it is judged every frame instead of once at birth, and the
    // renderer already does it (mapViewer.renderLightning: seen if EITHER end is, because a
    // bolt reaching out of the fog into your army is a bolt you watch land). Dropping it at
    // this door would silently overrule that rule with a worse one.
    const out = this.fxLightnings;
    this.fxLightnings = [];
    return out;
  }
  drainFxLightningStops(): string[] {
    if (!this.fxLightningStops.length) return this.fxLightningStops;
    // NOT fogged — a stop is a tag, not a place, and one that never arrives leaves a bolt
    // strung across the world for the rest of the match. (The wire passes them whole too.)
    const out = this.fxLightningStops;
    this.fxLightningStops = [];
    return out;
  }
  /**
   * A cast start is the one event here with TWO places in it, and they are not the same place:
   * the wind-up gesture happens at the CASTER, while a delayed-strike spell's "beware" art is
   * dropped on the GROUND IT IS AIMED AT, which may be your own army. So the event survives if
   * either end is visible, and the renderer then tests each half against its own end — the
   * gesture and the thrown sphere against the caster, the warn art against the strike point.
   * A hero shelling your line from unscouted ground is exactly the case: you never see him
   * wind up, and the circle still lands under your feet where you can read it.
   */
  drainFxCastStarts(): typeof this.fxCastStarts {
    if (!this.fxCastStarts.length) return this.fxCastStarts;
    const out = this.fxCastStarts.filter((c) => this.fxShown(this.sim.units.get(c.casterId)) || (!!c.warnArt && this.fxShown({ x: c.tx, y: c.ty })));
    this.fxCastStarts = [];
    return out;
  }
  drainFxCastFires(): typeof this.fxCastFires {
    if (!this.fxCastFires.length) return this.fxCastFires;
    const out = this.fxCastFires.filter((c) => this.fxShown(this.sim.units.get(c.casterId) ?? c));
    this.fxCastFires = [];
    return out;
  }
  drainFxCombatTexts(): CombatText[] {
    if (this.fxCombatTexts.length > 200) this.fxCombatTexts.splice(0, this.fxCombatTexts.length - 200);
    if (!this.fxCombatTexts.length) return this.fxCombatTexts;
    const out = this.fxCombatTexts.filter((t) => this.fxShown(t));
    this.fxCombatTexts = [];
    return out;
  }
  /** The three the renderer judges for itself, at the tree, the taker and the caster. */
  drainFxTreeHits(): typeof this.fxTreeHits {
    if (!this.fxTreeHits.length) return this.fxTreeHits;
    const out = this.fxTreeHits.slice(-400);
    this.fxTreeHits = [];
    return out;
  }
  drainFxPickups(): typeof this.fxPickups {
    if (!this.fxPickups.length) return this.fxPickups;
    const out = this.fxPickups.slice(-400);
    this.fxPickups = [];
    return out;
  }
  drainFxMirrors(): typeof this.fxMirrors {
    if (!this.fxMirrors.length) return this.fxMirrors;
    const out = this.fxMirrors.slice(-400);
    this.fxMirrors = [];
    return out;
  }
  /** Hand the wire its buffered presentation events (`HostSources.drainFx`). Swap-and-return
   *  so the ~60 Hz caller allocates only when something actually happened. */
  private takeWireFx(): FxSnapshot {
    const out = this.wireFx;
    if (fxIsEmpty(out)) return out;
    this.wireFx = emptyFx();
    return out;
  }

  /** Advance a frozen client's missiles between payloads with the sim's own homing step
   *  (`tickProjectiles`, minus everything that deals damage): straight at the target's
   *  record — or the payload's aim fallback when the target was not sent — height taken
   *  from the same curve the host flies (sim/missile.ts). The next payload overwrites with the host's
   *  truth, so this is display, not simulation: it exists so an arrow flies at the frame
   *  rate instead of hopping at the wire's cadence. Holds at the aim point when it gets
   *  there early — the payload, never the client, says when a missile is done. */
  private tickClientProjectiles(dt: number): void {
    for (const p of this.sim.projectiles.values()) {
      const t = this.sim.units.get(p.targetId) ?? this.projAim.get(p.id);
      if (!t) continue;
      const dx = t.x - p.x;
      const dy = t.y - p.y;
      const dist = Math.hypot(dx, dy);
      const step = p.speed * dt;
      if (dist <= step) continue; // arrived (as far as we know) — hold for the payload's verdict
      p.x += (dx / dist) * step;
      p.y += (dy / dist) * step;
      flyHeight(p, dist - step); // the host's own arithmetic (sim/missile.ts), arc and all
    }
  }

  /**
   * Host: hand a remote player the dialog its own script will never raise (item F7).
   *
   * Returns whether it went anywhere, so the caller can tell "relayed" from "that player is
   * the host, or a computer" and not bookkeep a send that never happened. A no-op in single
   * player and on a client, where `matchLink` is null or we are not the authority.
   */
  relayDialog(player: number, msg: DialogMessage): boolean {
    if (!this.matchLink || !this.matchLinkIsHost) return false;
    return this.matchLink.sendDialog(player, msg);
  }

  /** Host: the map's own screen, as one other player has it. False if it went nowhere. */
  relayMapScreen(player: number, msg: MapScreenMessage): boolean {
    return !!this.matchLink && this.matchLinkIsHost && this.matchLink.sendMapScreen(player, msg);
  }

  /**
   * The coarse `commandstrings.txt [Errors]` voice for a purchase the authority just refused —
   * what a remote player is TOLD (item 9c). Re-derived rather than threaded out of
   * `Authority.execute` (which answers only yes/no) because the three causes a player can act
   * on — gold, lumber, food — are cheap reads, and everything subtler ("does this building
   * even train that?") is a modified client's problem, not a message. Empty string = the
   * interface error beep alone, which is still an answer.
   */
  private refusalReason(player: number, cmd: Command): string {
    let def: UnitDef | undefined;
    let food = false;
    switch (cmd.c) {
      case "train":
        def = this.registry.get(cmd.unitId);
        // A unit the supply has no room for is refused into an EMPTY queue (Authority.execute);
        // behind another job it queues and waits at the head instead.
        // A hire (a shop's shelf) has no later turn, so it is always tested.
        {
          const b = this.sim.units.get(cmd.buildingId);
          food = !b?.building?.queue.length || this.sim.isShopUnit(cmd.buildingId);
        }
        break;
      case "build":
        def = this.registry.get(cmd.defId);
        break;
      case "upgradebuilding":
        def = this.registry.get(cmd.toTypeId);
        break;
      default:
        return "";
    }
    if (!def) return "";
    const stash = this.authority.stashFor(player);
    if (stash.gold < def.goldCost) return "Nogold";
    if (stash.lumber < def.lumberCost) return "Nolumber";
    if (food) {
      const err = this.foodRefusal(player, def.foodUsed);
      if (err) return err;
    }
    return "";
  }

  /** The match is over on this machine — end the wire (Phase G item 1). Safe to call twice. */
  endMatchWire(): void {
    this.matchLink?.endMatch();
  }

  /** Client: the authority raised a dialog for us. Set by whoever owns the dialog UI. */
  set onRemoteDialog(fn: (msg: DialogMessage) => void) {
    this.remoteDialog = fn;
    if (this.matchLink) this.matchLink.onDialog = fn;
  }
  private remoteDialog: (msg: DialogMessage) => void = () => {};

  /** Once a tick: the host emits a snapshot per recipient; a client diffs the newest arrival
   *  against what it simulated and logs where they disagree. Nothing here changes what is
   *  DRAWN — that is item 10c. */
  private driveMatchLink(dt: number): void {
    const link = this.matchLink;
    if (!link) return;
    this.matchTime += dt;
    let drift = 0;
    if (this.matchLinkIsHost) {
      link.tickHost(dt, this.sim, {
        // `Viewpoint` satisfies `SnapshotViewer` (pinned by snapshot-viewer-conformance.ts),
        // and `viewerSeats` already pairs each with its player.
        viewers: () => this.viewpoints.viewerSeats(),
        ghostsFor: (p) => this.ghosts.ghostsFor(p),
        commandsApplied: () => this.authority.applied,
        creepCampsFor: (p) => this.creepCamps(this.viewpoints.viewpointFor(p)),
        drainFx: () => this.takeWireFx(),
        drainDeaths: () => this.takeWireDeaths(),
        drainItemDeaths: () => this.sim.drainItemDeathsForWire(),
        drainFelledTrees: () => this.sim.drainFelledForWire(),
        drainBlightedTrees: () => this.sim.drainBlightedForWire(),
        drainNotices: () => this.sim.drainNoticesForWire(),
        coAllied: (a, b) => this.playersAreCoAllied(a, b),
        revealsFor: (p) => {
          const vp = this.viewpoints.viewpointFor(p);
          return {
            attack: [...this.sim.activeAttackReveals()].filter((r) => r.team === vp.team),
            death: [...this.sim.activeDeathReveals()].filter((r) => vp.revealsForOwner(r.owner, r.team)),
            item: [...this.sim.activeItemReveals()].filter((r) => vp.revealsForOwner(r.owner, r.team)).map(wireItemReveal),
          };
        },
        liveViewsFor: (p) => {
          const vp = this.viewpoints.viewpointFor(p);
          // A field is where it is aimed; a teleport is seen if either END is — the hero
          // leaving, or the hall the swirl opens over.
          const seen = (id: number): boolean => {
            const u = this.sim.units.get(id);
            return !!u && !vp.fogBlocksAt(u);
          };
          return {
            fields: this.sim.activeSpellFields().filter((f) => !vp.fogBlocksAt(f)),
            teleports: this.sim.activeTeleports().filter((t) => seen(t.casterId) || (t.destId > 0 && seen(t.destId))),
          };
        },
        watchedFor: (p) => this.watchedFor(p),
        alliesFor: (p) => this.alliesFor(p),
        controlFor: (p) => this.controlFor(p),
      }, this.matchTime);
    } else if (link.latest()) {
      // Client: compare the authority's newest view against our own, for OUR seat — while that
      // still means anything. `compare` refuses once a command has landed on either side (F5):
      // the local sim is a prediction fed only OUR input, so from then on a difference reports
      // the missing inputs, not a bug.
      // Once a second and only of a payload not looked at yet: it builds this machine's own payload
      // of the whole world to hold against the host's, which on every step was a fifth of a
      // client's time in a 450-unit fight nobody had given an order in.
      const newest = link.latest();
      this.compareIn -= dt;
      if (this.compareIn > 0 || newest === this.compared) {
        this.matchLinkHeartbeat(link, 0);
        return;
      }
      this.compareIn = 1;
      this.compared = newest;
      const findings = link.compare(this.sim, this.local, this.ghosts.ghostsFor(this.localPlayer), this.authority.applied);
      drift = findings.length;
      if (drift) {
        // A drift log, not an error: sequencing B expects disagreement and wants it named. One
        // grouped line per tick, so a desynced match does not scroll the console to uselessness.
        console.warn(`[sync] ${drift} divergence(s):`, link.describe().join(" | "));
      } else if (link.comparisonStopped && !this.saidComparisonStopped) {
        // Said ONCE, and said at all: a detector that just went quiet reads as a detector that
        // is finding nothing, which is the comfortable reading and the wrong one.
        this.saidComparisonStopped = true;
        console.info("[sync] divergence checking stopped: a command has been applied, so the local sim and the authority are no longer running the same inputs (docs/multiplayer.md F5).");
      }
    }
    this.matchLinkHeartbeat(link, drift);
  }

  /** CLIENT: seconds until the next `MatchLink.compare`, and the payload the last one read. */
  private compareIn = 0;
  private compared: WorldSnapshot | null = null;

  /** The match's ping for the metrics strip: the slowest link this machine is on, null before
   *  the first echo, and `undefined` in single player — where there is no wire to measure and
   *  the strip prints no ping at all. */
  pingMs(): number | null | undefined {
    return this.matchLink ? this.matchLink.pingMs() : undefined;
  }

  /** The LOCAL player's actions per minute, for the metrics strip's `/apm` readout. Counted by
   *  the same rule as the observer HUD's column (game/apm.ts: every command the authority
   *  accepts). The authority's own meter answers everywhere it steps the match; a LAN CLIENT's
   *  sim never steps (`sim.elapsed` stays put), so there the commands this machine sent are
   *  counted on a meter of their own against the host's clock (`matchSeconds`). */
  localApm(): number {
    return this.frozenClient
      ? this.clientApm.apm(this.localPlayer, this.matchSeconds())
      : this.authority.actions.apm(this.localPlayer, this.sim.elapsed);
  }

  /** A LAN client's own actions, for `localApm` — the wire's, never saved (a save is single-player). */
  private readonly clientApm = new ApmMeter();
  /**
   * The local player SELECTED something — a click, a drag box, a portrait or a grid icon, Tab,
   * F1–F3, F8, Ctrl+F, or a control group set, added to or recalled. An action for APM like any
   * order (game/apm.ts), so it goes to the authority as the `select` command: it changes nothing
   * there, but that is the one door every seat's actions are counted at, it crosses the wire to
   * a LAN host (whose observer HUD prints this player's APM), and a replay records it.
   * A watcher's clicks are nobody's actions.
   */
  selectionAction(): void {
    if (this.observing) return;
    this.execute(this.localPlayer, { c: "select" });
  }

  /** The one-time notice that the drift comparison has ended (item F5) has been printed. */
  private saidComparisonStopped = false;
  private hbAccum = 0;
  /** A once-a-second dev line proving the pipe is alive — sent/received counts and current
   *  drift. Dev-only (`import.meta.env.DEV` is folded to false in a build, so this whole method
   *  and the counters it reads drop out), because it exists to make the two-client LAN harness
   *  WATCHABLE (docs/multiplayer.md item 10b-harness); a silent [sync] is indistinguishable
   *  from a dead one. */
  private matchLinkHeartbeat(link: MatchLink, drift: number): void {
    if (!import.meta.env.DEV) return;
    this.hbAccum += 1;
    if (this.hbAccum < (this.matchLinkIsHost ? MATCH_HZ : CLIENT_HZ)) return; // ~1 s
    this.hbAccum = 0;
    const role = this.matchLinkIsHost ? "host" : "client";
    console.info(`[sync] ${role}: sent ${link.sent}, received ${link.received}, stale ${link.stale}, drift ${drift}`);
  }

  /**
   * The whole authoritative world. What remains of this escape hatch is the JASS
   * `EngineHooks` — natives that MUTATE the world (`SetUnitOwner`, `AddHeroXP`,
   * `CreateItem`), which are authority-side work that happens to be wired up inside the
   * renderer — plus a handful of setup calls. Every plain lookup now goes through
   * `simView` instead. Narrowing the rest means moving those hooks onto `Authority`,
   * which is the remaining half of Phase B item 7.
   */
  get simWorld(): SimWorld {
    return this.sim;
  }

  /** Each Computer+ seat's concession reading — the dev tools' concede readout. Empty with no
   *  Computer+ seat, and on a client (the AI runs where the authority does). */
  computerPlusConcede(): ConcedeReading[] {
    return this.computerPlus?.concedeReport() ?? [];
  }

  /** …and each Computer+ seat's build, mode and target — the match log's (src/game/matchLog.ts). */
  computerPlusLog(): PlusLogReading[] {
    return this.computerPlus?.logReport() ?? [];
  }

  /**
   * The non-presentation half of the JASS `EngineHooks` table (docs/multiplayer.md Phase E
   * item 1/1b) — every native whose answer comes from the world or the authority.
   *
   * This exists so the renderer does not have to reach for `simWorld` or for `authority` to
   * build a hook table. `authority` is PRIVATE and stays private: handing it out would open
   * exactly the escape hatch `simWorld` already is, one layer up, and `execute()` would stop
   * being the only door. Composing here is what lets both stay shut — the controller holds
   * both halves already, so it is the one place that can hand over a finished table without
   * handing over the pieces.
   *
   * A headless host builds the same two factories directly and injects its own presentation
   * entries (or none), which is the whole point of the split.
   *
   * `teamOf` is passed in rather than read here because the slot→team seating is the LOBBY's and
   * this controller does not hold it — see `simHooks`. The two dual-writer natives it feeds
   * (`SetUnitOwner`, `SetUnitFlyHeight`) come back with their WORLD half only; a caller that also
   * has models re-declares them over this table and calls back into these entries.
   */
  worldHooks(teamOf: (player: number) => number): Partial<EngineHooks> {
    return {
      ...simHooks(this.sim, teamOf),
      ...authorityHooks({
        stashFor: (o) => this.authority.stashFor(o),
        foodFor: (o) => this.authority.foodFor(o),
        setPlayerResource: (p, r, v) => this.authority.setPlayerResource(p, r, v),
        // PLAYER_STATE_RESOURCE_FOOD_CAP / _FOOD_CAP_CEILING — a custom map states its own
        // supply cap the same way it states its gold (issue #127). See Authority.foodCapAdjust.
        setFoodCap: (p, v) => this.authority.setFoodCap(p, v),
        setFoodUsed: (p, v) => this.authority.setFoodUsed(p, v),
        setFoodCapCeiling: (p, v) => this.authority.setFoodCapCeiling(p, v),
        foodCapCeilingOf: (p) => this.authority.foodCapCeilingOf(p),
        // PLAYER_STATE_RESOURCE_HERO_TOKENS — the free-hero allowance, which the melee opening
        // grants through SetPlayerState like any other starting resource.
        heroTokensFor: (p) => this.authority.heroTokensFor(p),
        setHeroTokens: (p, v) => this.authority.setHeroTokens(p, v),
        // PLAYER_STATE_GIVES_BOUNTY — straight onto the sim, which pays the bounty (awardBounty).
        setGivesBounty: (p, on) => this.sim.setGivesBounty(p, on),
        givesBounty: (p) => this.sim.givesBounty(p, teamOf(p)),
        // PLAYER_STATE_NO_CREEP_SLEEP — straight onto the sim, which reads it in tickCreep.
        setNoCreepSleep: (p, on) => this.sim.setNoCreepSleep(p, on),
        creepSleepDisabled: (p) => this.sim.creepSleepDisabled(p),
        // PLAYER_STATE_OBSERVER — a script-made observer's eyes (setScriptObserver).
        setPlayerObserver: (p, on) => this.setScriptObserver(p, on),
        // PLAYER_STATE_*_UPKEEP_RATE and *_GATHERED — the sim keeps both (upkeepRate, gatheredOf).
        upkeepRate: (p, res) => this.sim.upkeepRate(p, res),
        setUpkeepRate: (p, res, v) => this.sim.setUpkeepRate(p, res, v),
        gatheredOf: (p) => this.sim.gatheredOf(p),
        setGathered: (p, res, v) => this.sim.setGathered(p, res, v),
        currentOrderId: (id) => this.authority.currentOrderId(id),
        issueUnitOrder: (id, oid, o, k, x, y, t) => this.authority.issueUnitOrder(id, oid, o, k, x, y, t),
        issueItemOrder: (id, oid, o, itemId) => this.authority.issueItemOrder(id, oid, o, itemId),
        issueTreeOrder: (id, oid, o, x, y) => this.authority.issueTreeOrder(id, oid, o, x, y),
        issueNeutralOrder: (p, shop, oid, k) => this.authority.issueNeutralOrder(p, shop, oid, k),
        // The mine handle is a JASS fiction (MINE_ID_BASE), so it is resolved here, on the
        // side of the seam that holds both the world and the fiction's own decoder.
        entangleInstant: (id, mineHandle) => {
          const mine = mineHandle ? mineForScript(this.sim, mineHandle) : undefined;
          return this.sim.issueEntangleInstant(id, mine?.id ?? 0);
        },
        issueMineOrder: (id, oid, o, mineHandle) => {
          const mine = mineForScript(this.sim, mineHandle);
          return !!mine && this.authority.issueMineOrder(id, oid, o, mine.id);
        },
        // CreateUnit needs the CONTROLLER, not the authority object: resolving placement reads
        // the pathing grid and the footprint reader, and attaching a body needs the spawn queue.
        createScriptUnit: (p, t, x, y, f) => this.createScriptUnit(p, t, x, y, f, teamOf),
        // …and RestoreUnit, which is a create with the cached unit's own state put back on
        // top of it. Beside CreateUnit because it IS one (see restoreScriptUnit).
        restoreScriptUnit: (stored, p, x, y, f) => this.restoreScriptUnit(stored, p, x, y, f, teamOf),
      }),
      ...visionHooks(this.viewpoints, this.alliances),
      ...rosterHooks(this.sim, this.registry, teamOf),
      // `StartMeleeAI` — the map's Melee Initialization trigger seating a computer player.
      // Here rather than in a sub-module because the brains are the CONTROLLER's: they issue
      // their orders through `execute`, the same door a click goes through.
      startMeleeAI: (player, script) => this.startMeleeAIFor(player, script),
      commandAi: (player, command, data) => {
        this.scriptAi?.command(player, command, data);
        this.meleeAi?.command(player, command, data);
      },
      // A chapter's `StartCampaignAI(p, "o03_blue.ai")` — the same seat, the same runner.
      startCampaignAI: (player, script) => this.startMeleeAIFor(player, script),
      guardPosition: (unitId, op) => this.scriptAi?.guardPosition(unitId, op),
      removeAllGuardPositions: (player) => this.scriptAi?.ignoreAllGuardPositions(player),
      pauseCompAi: (player, pause) => {
        this.meleeAi?.setPaused(player, pause);
        this.scriptAi?.setPaused(player, pause);
        this.computerPlus?.setPaused(player, pause);
      },
      // The `BlzSetAbility…` / `BlzSetItemExtendedTooltip` words and art (docs/map-compatibility.md
      // pass 9). PRESENTATION, and composed here rather than in `simHooks` on purpose: a map sets a
      // tooltip for one player inside a `GetLocalPlayer` block (Test of Faith Reborn rewrites its
      // draft buttons per player), and the world-writing guard refuses every `simHooks` entry
      // there. An ability's words are written into the registry's per-MAP overlay — a clone, not
      // the row, so nothing leaks into the next map (`clearCustom`) or into the install's table.
      abilityText: (abilId, rank, extended) => {
        // "Supports Unit/Item/Ability/Tech Codes" (jassdoc): Mini Dota's hero picker describes the
        // hero by its unit id. The `<ID,Field>` references come back filled in: that map, like
        // every user of the HeroInfo library, prints the answer on a frame as it is.
        const def = this.abilities.get(abilId);
        if (def) return this.tipText((extended ? def.uberTips : def.tips)[rank] ?? "", def, rank + 1);
        const unit = this.registry.get(abilId);
        if (unit) return this.tipText(extended ? unit.description : unit.tip);
        const item = this.items.get(abilId);
        if (item) return this.tipText(extended ? item.description : item.tip);
        return this.tipText((extended ? this.upgrades.uberTip(abilId, rank + 1) : this.upgrades.tip(abilId, rank + 1)) ?? "");
      },
      setAbilityText: (abilId, rank, text, extended) => {
        const def = this.abilities.get(abilId);
        if (!def || rank < 0) return;
        const clone = { ...def, tips: [...def.tips], uberTips: [...def.uberTips] };
        (extended ? clone.uberTips : clone.tips)[rank] = text;
        this.abilities.setCustom(abilId, clone);
        this.abilityEdits.set(abilId, clone); // …and kept for a saved game (abilityEdits)
      },
      // Any object with an Art field answers, not only an ability: Test of Balance fills its
      // scoreboard's hero column with `BlzGetAbilityIcon(GetUnitTypeId(u))` (AddHero), and a
      // unit TYPE id is what it hands over.
      abilityIcon: (id) => this.abilities.get(id)?.icon || this.registry.get(id)?.icon || this.items.get(id)?.icon || "",
      setAbilityIcon: (abilId, path) => {
        const def = this.abilities.get(abilId);
        if (def) {
          const clone = { ...def, icon: path };
          this.abilities.setCustom(abilId, clone);
          this.abilityEdits.set(abilId, clone);
        }
      },
      // …and ONE item's long description, which is not the type's: two Claws of Attack can say
      // different things. Keyed on the item's entity id, like `SetItemDroppable`'s override.
      setItemExtendedTooltip: (itemId, text) => void this.itemTooltips.set(itemId, text),
      // The rest of one item's words and its icon (BlzGet/SetItem…, issue #313). The Ubertip
      // is the same store `BlzSetItemExtendedTooltip` writes, so the two spellings agree.
      itemText: (itemId, field) => {
        if (field === "ubertip" && this.itemTooltips.has(itemId)) return this.itemTooltips.get(itemId);
        const own = field === "ubertip" ? undefined : this.itemTextEdits.get(itemId)?.[field];
        if (own !== undefined) return own;
        const typeId = this.sim.itemSnapshot(itemId)?.typeId;
        const def = typeId ? this.items.get(typeId) : undefined;
        if (!def) return undefined;
        switch (field) {
          case "name": return def.name;
          // The words come back with their `<AIfs,DataA1>` numbers filled in, as an ability's
          // do: W3Champions' loot table prints an item's Ubertip exactly as it was handed it.
          case "tooltip": return this.tipText(def.tip);
          case "description": return this.tipText(def.summary); // ItemStrings "Description", the one-liner
          case "ubertip": return this.tipText(def.description);
          case "icon": return def.icon;
        }
      },
      setItemText: (itemId, field, text) => {
        if (field === "ubertip") return void this.itemTooltips.set(itemId, text);
        const own = this.itemTextEdits.get(itemId) ?? {};
        own[field] = text;
        this.itemTextEdits.set(itemId, own);
      },
      // An ability's ART by `effecttype` (common.j 871–877): the field, and the `index`th entry
      // of it. Only Targetart is a real list in our rows; the others have one model each.
      abilityArt: (abilId, effectType, index) => {
        const def = this.abilities.get(abilId);
        if (!def) return "";
        const lists: string[][] = [
          [def.effectArt], def.targetArts.length ? def.targetArts : [def.targetArt], [def.casterArt],
          [def.specialArt], [def.areaArt], [def.missileArt], def.lightning,
        ];
        return lists[effectType]?.[Math.max(0, index)] ?? "";
      },
      // …and its SOUND label by `soundtype` (0 EFFECT, 1 EFFECT_LOOPED).
      abilitySound: (abilId, soundType) => {
        const def = this.abilities.get(abilId);
        // The row's own label, else its effect object's (Blizzard's wave and bed are on `XHbz`).
        return def ? (soundType === 1 ? def.effectSoundLooped || def.fxLoopSound : def.effectSound || def.fxSound) : "";
      },
      // The three FACES of an ability's button (natives/abilityInfo.ts). The "activated" face
      // is the row's `Un*` columns — the twin a toggled ability shows — and has one tooltip for
      // every rank, as the learn-skill page has, so the rank is read for the plain face only.
      abilityFace: (abilId, face, field, rank) => {
        const def = this.abilities.get(abilId);
        if (!def) return undefined;
        if (face === "activated") {
          return field === "tip" ? def.unTip : field === "ubertip" ? def.unUberTip : field === "icon" ? def.unIcon
            : field === "x" ? def.unButtonX : def.unButtonY;
        }
        if (face === "research") {
          return field === "tip" ? this.tipText(def.researchTip, def) : field === "ubertip" ? this.tipText(def.researchUberTip, def) : field === "icon" ? def.icon
            : field === "x" ? def.learnX : def.learnY;
        }
        return field === "tip" ? def.tips[rank] : field === "ubertip" ? def.uberTips[rank] : field === "icon" ? def.icon
          : field === "x" ? def.buttonX : def.buttonY;
      },
      setAbilityFace: (abilId, face, field, _rank, value) => {
        const def = this.abilities.get(abilId);
        if (!def) return;
        const clone = { ...def };
        const text = String(value), cell = Number(value);
        if (face === "activated") {
          if (field === "tip") clone.unTip = text;
          else if (field === "ubertip") clone.unUberTip = text;
          else if (field === "icon") clone.unIcon = text;
          else if (field === "x") clone.unButtonX = cell;
          else clone.unButtonY = cell;
        } else if (face === "research") {
          if (field === "tip") clone.researchTip = text;
          else if (field === "ubertip") clone.researchUberTip = text;
          else if (field === "x") clone.learnX = cell;
          else if (field === "y") clone.learnY = cell;
        } else if (field === "x") clone.buttonX = cell;
        else if (field === "y") clone.buttonY = cell;
        else return; // the plain face's words and icon are BlzSetAbilityTooltip/Icon's (above)
        this.abilities.setCustom(abilId, clone);
        this.abilityEdits.set(abilId, clone); // kept for a saved game, as the tooltips are
      },
      // The 1.32 order queue and its two readers (natives/later.ts).
      queueUnitOrder: (id, oid, o, k, x, y, t) => this.authority.queueUnitOrder(id, oid, o, k, x, y, t),
      unitOrderCount: (id) => this.authority.unitOrderCount(id),
      clearUnitOrders: (id, onlyQueued) => this.authority.clearUnitOrders(id, onlyQueued),
      // BlzGetUnitAnimationDuration(ByIndex) — off the model's own sequence interval.
      unitAnimationDuration: (id, animation) => this.unitAnimationDuration(id, animation),
      // IssueBuildOrder — through the build command's own gates (Authority.issueBuildOrder),
      // and the GROUND's first: a site the building cannot stand on is not an order the worker
      // is given at all, so the native answers false and the worker keeps what it was doing.
      // Accepted, it walked over, was refused on arrival — "Unable to build there." said to the
      // PLAYER for an order the player never gave — and had already replaced the order it was
      // carrying out: Human04's skipped opening builds the town itself, then teleports the
      // peasants into the very rects whose enter triggers order the same buildings, and two of
      // the three stood idle beside the gold mine the script had just sent them to.
      issueBuildOrder: (peonId, typeId, x, y) => !this.siteBlocked?.(typeId, x, y) && this.authority.issueBuildOrder(peonId, typeId, x, y),
      // ReviveHero — the controller's, because a revival needs a body spawned and, for a hero
      // queued at an altar, the player's own cancel command (reviveHeroByScript).
      reviveHero: (heroId, x, y, eyeCandy) => this.reviveHeroByScript(heroId, x, y, eyeCandy),
    };
  }

  /**
   * Apply a player command. THE choke point (docs/multiplayer.md Phase C).
   *
   * The rule itself now lives in `Authority.execute` — this is the client's door to it, and
   * the only reason it is still here is that 37 call sites in this file and in the renderer
   * emit commands through the controller they already hold. When the wire exists, a peer's
   * command reaches the same `Authority.execute` without passing through this object at all,
   * which is the point of having moved it.
   */
  /** Tap every command offered to the authority — the replay recorder (game/replay.ts). */
  setCommandTap(tap: ((player: number, cmd: Command) => ((took: boolean) => void) | undefined) | null): void {
    this.authority.onCommand = tap;
  }

  /**
   * Hand a REPLAY's recorded command back to the authority (issue #158). Straight to
   * `Authority.execute`, as a LAN peer's is: what was recorded is what reached that door, after
   * this controller's own adjustments (`channelSpared`) had already been made, and nothing here
   * may forward it anywhere.
   */
  executeReplay(player: number, cmd: Command): boolean {
    return this.authority.execute(player, cmd);
  }

  execute(player: number, cmd: Command): boolean {
    // A channeller given an order AS PART OF A GROUP keeps channelling (developer request): an
    // Archmage raining Blizzard among five Footmen the player moves does not drop the storm to
    // walk with them. Decided here because only the controller knows what the order was ISSUED
    // to; the flag rides on the command, so the host's authority defers it exactly as ours does.
    if (player === this.localPlayer && this.channelSpared(cmd)) {
      if (cmd.c === "order") cmd = { ...cmd, group: true };
      // The group's other right-click doors (pick up that item, board that burrow, drink from
      // that well) have no queued form to wait in, so the channeller simply sits them out.
      else return false;
    }
    if (player === this.localPlayer) this.onLocalCommand?.(cmd);
    const told = this.frozenClient && player === this.localPlayer ? this.predictions.watch(this.sim, cmd, player, [player, ...(this.allyLane?.keys() ?? [])]) : null;
    const applied = this.authority.execute(player, cmd);
    // On a CLIENT, forward the local player's accepted commands to the host's authoritative
    // sim (item 9b). We still applied it locally just above — sequencing B keeps the client
    // simulating as a prediction — but the host is where it counts, and its snapshot carries
    // the result back. The host itself sends nothing: it IS the authority, and its own
    // `execute` above already reached the real sim. Gated on the local player because triggers
    // and the renderer emit commands too, and only a human's own input crosses the wire.
    if (applied && this.matchLink && !this.matchLinkIsHost && player === this.localPlayer) {
      if (this.frozenClient) this.clientApm.note(player, this.matchSeconds(), gestureKey());
      if (!this.awaitingAck) this.ackWaitSince = performance.now();
      this.commandsSent++;
      this.sentTotal++;
      told?.(this.commandsSent);
      this.sim.drainMorphs(); // a new shape is the host's to announce (predictions.ts)
      // …and so is a unit hired on the spot: the host makes it, and says it is ready.
      this.sim.drainTrained();
      this.sim.drainTrainedNotices();
      // The bank as WE now believe it, held on the readout until the host has heard us.
      const stash = this.stashFor(player);
      this.sentStash = { gold: stash.gold, lumber: stash.lumber };
      this.matchLink.sendCommand(cmd);
    }
    return applied;
  }

  /** Client side: our commands sent to the host, and the host's count of them off the newest
   *  APPLIED payload (WorldSnapshot.ack). */
  private commandsSent = 0;
  private commandsAcked = 0;
  private ackWaitSince = 0;
  private sentStash: { gold: number; lumber: number } | null = null;
  private sentTotal = 0;
  /** What those commands changed here, kept through the payloads that had not heard them. */
  private readonly predictions = new Predictions();

  /** Bumped by every command sent to the host and never rebased — so a caller can tell
   *  whether something it just did went down the wire. */
  get sendSeq(): number {
    return this.sentTotal;
  }

  /**
   * Does the world we last applied predate one of our own commands? While it does, the HUD
   * holds what the command predicted (the card, the gold) rather than let a payload that
   * crossed the click on the wire undo it for a round trip — see WorldSnapshot.ack.
   *
   * A command lost on the wire (a dropped link, then a rejoin) is never heard, so the wait
   * gives up after `ACK_PATIENCE_MS` and REBASES on the host's count: from then on the next
   * command is measured from what the host actually has, instead of every later click holding
   * the card for the full patience.
   */
  get awaitingAck(): boolean {
    if (this.commandsSent <= this.commandsAcked) return false;
    if (performance.now() - this.ackWaitSince <= ACK_PATIENCE_MS) return true;
    this.commandsSent = this.commandsAcked;
    return false;
  }

  /** The gold and lumber to SHOW: our prediction while a command is unanswered, else the bank. */
  shownStash(player: number): { gold: number; lumber: number } {
    if (player === this.localPlayer && this.sentStash && this.awaitingAck) return this.sentStash;
    return this.stashFor(player);
  }

  /**
   * Does this command reach a unit holding a channel (SimWorld.holdsChannel) as one of a GROUP
   * — the orderees hold it and at least one unit that is not channelling? A selection of
   * nothing but channellers is the player talking to them, and a SHIFT-queued order never
   * interrupted anything to begin with. A CAST is not spared: it is a button on the caster's
   * own card, pressed at him — re-aiming a Blizzard among the Footmen is exactly that.
   */
  private channelSpared(cmd: Command): boolean {
    let id: number;
    switch (cmd.c) {
      case "order":
        if (cmd.queued) return false;
        id = cmd.unitId;
        break;
      case "getitem":
      case "garrison":
      case "drink":
        id = cmd.unitId;
        break;
      default:
        return false;
    }
    const ids = this.orderees;
    if (ids.size < 2 || !ids.has(id) || !this.sim.holdsChannel(id)) return false;
    for (const other of ids) if (!this.sim.holdsChannel(other)) return true;
    return false;
  }

  /** @see Authority.stashFor — a frozen copy; the renderer may read, never spend. */
  stashFor(owner: number): Readonly<{ gold: number; lumber: number }> {
    return this.authority.stashFor(owner);
  }

  /** @see Authority.countOwned */
  countOwned(owner: number, typeId: string): number {
    return this.authority.countOwned(owner, typeId);
  }

  /** @see Authority.foodFor */
  foodFor(owner: number): { used: number; made: number } {
    return this.authority.foodFor(owner);
  }

  /** @see Authority.hasFood */
  hasFood(owner: number, need: number): boolean {
    return this.authority.hasFood(owner, need);
  }

  /** @see Authority.foodCapCeilingOf — the most food this player's buildings can ever make
   *  (100 in melee, MISC_ENGINE.FoodCeiling). */
  foodCeilingOf(owner: number): number {
    return this.authority.foodCapCeilingOf(owner);
  }

  /**
   * Why a unit worth `need` food cannot be queued for this player, or "" when it can. Two
   * different lines, both `Units\CommandStrings.txt [Errors]`: `Nofood` ("Build more Farms to
   * continue unit production.", race-indexed) while more supply would help, and `Maxsupply`
   * ("Unable to create unit due to maximum food limit.") once the cap already sits at the
   * ceiling and no Farm can raise it.
   */
  foodRefusal(owner: number, need: number): "" | "Nofood" | "Maxsupply" {
    if (need <= 0) return "";
    if (this.authority.hasFood(owner, need)) return "";
    return this.authority.foodFor(owner).made >= this.authority.foodCapCeilingOf(owner) ? "Maxsupply" : "Nofood";
  }

  /** @see Authority.setMapFoodCeiling — the map's own `war3mapMisc.txt` `[Misc] FoodCeiling`. */
  setMapFoodCeiling(value: number | null): void {
    this.authority.setMapFoodCeiling(value);
  }

  /** @see Authority.typeCapReached */
  typeCapReached(player: number, typeId: string, census?: Map<string, number>): boolean {
    return this.authority.typeCapReached(player, typeId, census);
  }

  /** @see Authority.heroCensus — the command card draws the hero buttons from the same roster
   *  the authority gates them on, so there is one answer to "have I got this hero already". */
  heroCensus(player: number): Map<string, number> {
    return this.authority.heroCensus(player);
  }

  /** @see Authority.setHeroTokens — the melee opening's free-hero grant, which on the scripted
   *  path arrives as `SetPlayerState(…, PLAYER_STATE_RESOURCE_HERO_TOKENS, …)` instead. */
  setHeroTokens(player: number, value: number): void {
    this.authority.setHeroTokens(player, value);
  }

  /** @see Authority.hasFreeHero */
  hasFreeHero(player: number): boolean {
    return this.authority.hasFreeHero(player);
  }


  /** Debug cheats (the bottom-right buttons, or their typed twins in chat): top up the
   *  local player's economy, God mode, or set the clock. Returns the resulting on/off state
   *  of a toggle ("fastbuild", "godmode"); false for the one-shots.
   *
   *  SINGLE PLAYER ONLY: a networked match refuses every cheat here, whoever asks — the
   *  panel and the chat both gate on it too, and this is the last door.
   *
   *  `n` is the number a typed code carries (an amount, an hour); the panel's buttons send none. */
  cheat(kind: CheatKind, player = this.localPlayer, n?: number): boolean {
    if (this.networked && !this.alone) return false;
    if (this.askRules) {
      // The world is the rules thread's, so the cheat is too. A SWITCH is thrown here as well: the
      // panel wants its new state back now, and both ends start with every one of them off.
      this.askRules("cheat", kind, player, n);
      if (!MIRRORED_CHEATS.has(kind)) return false;
    }
    // A cheat changes the match, so a replay carries it (game/replay.ts) — for the player who
    // typed it, which on playback is not the machine's own seat.
    this.onCheat?.(player, kind, n);
    const flip = (players: Set<number>): boolean => {
      if (!players.delete(player)) players.add(player);
      return players.has(player);
    };
    if (kind === "godmode") {
      // `whosyourdaddy` — invulnerable, one-hit kills (SimWorld.godPlayers).
      return flip(this.sim.godPlayers);
    }
    // The rest of the original's switches (data/cheats.ts says which code is which).
    if (kind === "mana") return flip(this.sim.manaPlayers);
    if (kind === "nocooldown") return flip(this.sim.readyPlayers);
    if (kind === "nofoodlimit") return flip(this.authority.noFoodLimit);
    if (kind === "notech") return this.sim.tech ? flip(this.sim.tech.noRequirements) : false;
    if (kind === "warpten") return (this.sim.warpTen = !this.sim.warpTen);
    if (kind === "fastresearch") return (this.sim.fastResearch = !this.sim.fastResearch);
    if (kind === "fastdecay") return (this.sim.fastDecay = !this.sim.fastDecay);
    if (kind === "holdclock") return (this.sim.clockHeld = !this.sim.clockHeld);
    if (kind === "clock") {
      this.sim.timeOfDay = (n ?? 0) % dataNum("DayHours");
      return false;
    }
    if (kind === "victory" || kind === "defeat") {
      this.onEndCheat?.(player, kind === "victory");
      return false;
    }
    // `itvexesme` / `strengthandhonor`: the script's IsNoVictoryCheat / IsNoDefeatCheat, which
    // Blizzard.j's MeleeDoDefeat and CustomDefeatBJ ask before ending a game. The game keeps ONE
    // switch for the match, not one per player — a single-player cheat has one player.
    if (kind === "novictory") return (this.noVictory = !this.noVictory);
    if (kind === "nodefeat") return (this.noDefeat = !this.noDefeat);
    if (kind === "controlall") {
      // OURS, a dev cheat with no twin in the original: every computer stops thinking, and
      // `player` gets FULL shared control (Authority.controlOf) over every unit of every player
      // seat — enemies' included, so their workers build, their buildings train on their own
      // banks and their heroes cast and use their items — and sees the whole map. Neutral
      // Hostile keeps its camps' AI and Neutral Passive its shops: neither is a seat.
      const on = this.controlAllPlayer !== player;
      this.controlAllPlayer = on ? player : null;
      if (player === this.localPlayer) this.setLocalRevealAll(on);
      else if (this.alone) this.revealAllTo(player, on);
      return on;
    }
    if (kind === "day" || kind === "night") {
      // `riseandshine` / `lightsout`: wind the clock to the morning or the evening — the
      // game's own Dawn and Dusk hours (UI\MiscData.txt [Misc], 6.00 and 18.00), the exact
      // moment each half of the day begins.
      this.sim.timeOfDay = dataNum(kind === "day" ? "Dawn" : "Dusk");
      return false;
    }
    if (kind === "fastbuild") {
      this.sim.fastBuild = !this.sim.fastBuild; // builds/trains complete in ~1s
      return this.sim.fastBuild;
    }
    if (kind === "upgrades") {
      // `sharpandshiny`: every upgrade in the game, at its last level (SimWorld.researchAll).
      this.sim.researchAll(player);
      return false;
    }
    if (kind === "food") {
      this.authority.addFoodBonus(player, 100);
    } else {
      const stash = this.sim.stashOf(player);
      if (kind === "gold") stash.gold += n ?? 5000;
      else stash.lumber += n ?? 5000;
    }
    return false;
  }

  /** Debug cheats acting on the current selection: refill HP or MP to full, clear every
   *  ability (and item) cooldown, or KILL it, on each selected living unit. A kill is the
   *  sim's own `killUnit` (JASS KillUnit: the Death clip, a corpse, drops, a building's
   *  collapse), whoever owns it — an enemy or a creep selected by a click is fair game. */
  /** A CORRECTION from a translated replay's original (game/replayFix.ts): applied, and handed
   *  to the recorder like a cheat, so the `.o3r` replays it without the converter. Refused in a
   *  networked match, as every cheat is. */
  fix(player: number, f: Fix): boolean {
    if (this.networked) return false;
    this.onFix?.(player, f);
    return applyFix(this, player, f);
  }

  cheatSelected(kind: "hp" | "mp" | "cooldown" | "kill", ids: readonly number[] = [...this.selected]): void {
    if (this.networked && !this.alone) return;
    if (this.askRules) return this.askRules("cheatsel", kind, ids);
    this.onCheatSelected?.(kind, ids);
    // A copy: a death takes the body out of the selection while we walk it.
    for (const id of ids) {
      const u = this.sim.units.get(id);
      if (!u || u.hp <= 0) continue;
      if (kind === "kill") this.sim.killUnit(id);
      else if (kind === "hp") u.hp = u.maxHp;
      else if (kind === "mp") u.mana = u.maxMana;
      else {
        for (const ab of u.abilities) ab.cooldownLeft = 0;
        for (const it of u.inventory) if (it) it.cooldownLeft = 0;
      }
    }
  }

  /** Minimap dots: world positions + owners of living units the local team can
   *  see. Your own units always show; fogged enemies and creeps are dropped so the
   *  minimap hides their movements exactly like the main view.
   *
   *  Neutral PASSIVE units never dot the minimap. Critters, murloc huts and the
   *  shops alike are furniture: the ones worth finding already carry a glyph of
   *  their own (minimapIcons), and the rest would only speckle the map. Creeps do
   *  get a dot once visible — and their camp marker steps aside for it. */
  dots(vp: Viewpoint = this.local): MinimapDot[] {
    // On a CLIENT, draw the authority's answer, not our own prediction (item 10c). A received
    // snapshot is already AoI-filtered for this seat, so `dotsFromSnapshot` re-applies no fog —
    // it draws what it was sent. Through the SAME `SnapshotIndex` the frame reads (item
    // 10c-2c-3): two independent readers of "have I been sent a world?" is how the minimap and
    // the models end up disagreeing about which tick they are drawing.
    // `owner` on a dot is read for one thing only — what COLOUR to paint it — so it carries
    // the player's colour rather than its slot (see playerColor).
    const dots = this.snapshot.active ? dotsFromSnapshot(this.snapshot.units) : minimapDots(this.sim, vp);
    // …and the friend-or-foe TONE on top of it, which is not a player colour at all: your own
    // units are white on your own minimap in every mode, and from mode 2 up everyone else is
    // the `[FogOfWar]` teal or red (allyColor.ts). Only for the LOCAL viewpoint — the mode is
    // this seat's display setting, and asking for somebody else's dots (a test, an observer)
    // must not come back wearing our white.
    if (vp === this.local) for (const d of dots) d.tone = this.minimapTone(d.owner);
    // `owner` leaves here as a COLOUR SLOT, which is what the HUD paints the dot with: a
    // player's own (SetPlayerColor can move it), or — for a watcher, whose dots carry no tone
    // — the team colour its filter gives them.
    //
    // A NEUTRAL IS NOT A SLOT and is left exactly as it arrived. Both neutrals reach us as
    // owner -1, which the HUD reads as "paint this `FogColorCreepNormal`" — the game's own
    // dark blue #000032 for every unowned unit (data/gameplayConstants.ts MINIMAP). Sent
    // through `dotColor` it came back as `playerColor(-1)`, i.e. the install's BLACK neutral
    // team-colour swatch (24 on 1.30.4, 12 on an older install) — a real number, ≥ 0, which
    // the HUD then took modulo the twelve player colours and drew RED. So the creeps' dots
    // went red the moment anything filled `playerColors` (any lobby that seats a colour) and
    // on every observer's minimap. The swatch is right where it is asked for — a creep's
    // team-coloured PARTS are black — and it was never a minimap-palette index.
    if (this.playerColors.size || this.observing) for (const d of dots) if (d.owner >= 0) d.owner = this.dotColor(d.owner);
    return dots;
  }

  /** The creep-camp clustering + markers, cached. @see minimapView.CreepCamps — it reads
   *  `sim.units`, so it answers for a viewpoint whose client rendered nothing. */
  private readonly creepCampView: CreepCamps;

  /** Creep-camp difficulty markers for the minimap: camp centre + fixed combined
   *  level. Only a viewpoint the MATCH handed the whole map to gets any (issue #71 —
   *  the lobby's `explored`/`revealall` modes); under normal fog a camp is worth no
   *  dot, discovered or not. The marker is a stand-in for creeps you cannot see, so
   *  it yields the moment any of them is: exactly then `dots()` starts drawing that
   *  creep, and the two must never show at once. Gone for good once every creep in
   *  the camp is dead AND this viewpoint has been there to see it — a camp cleared inside
   *  the fog keeps its marker until these eyes are on the empty ground, or the minimap
   *  reports an opponent's creeping. @see minimapView.CreepCamps.markers */
  creepCamps(vp: Viewpoint = this.local): Array<{ x: number; y: number; level: number }> {
    // A frozen client paints the AUTHORITY's markers: its record store holds only the creeps
    // it was sent, so clustering it would report every unscouted camp as cleared — which is
    // exactly what the July playtest saw (no camp dots but the gold mines).
    if (this.frozenClient) return this.lastApplied?.creepCamps ?? [];
    if (!this.seeded) return []; // seeding is the client's; nothing to cluster yet
    return this.creepCampView.markers(vp);
  }

  /** Persistent minimap glyphs (gold mines, icon-bearing neutral buildings). EXPLORED-gated:
   *  a glyph appears when the black mask lifts off its tile and stays for good after (issue
   *  #71), off the same grid the minimap veils itself with — on a client, that client's own.
   *  @see minimapView.minimapIcons. */
  minimapIcons(vp: Viewpoint = this.local): MinimapGlyph[] {
    return minimapIcons(this.sim, this.registry, vp);
  }

  /** True if the local player may command this unit: their own, or an ally's they have been
   *  granted shared control of (issue #397, `Authority.controlOf`). Enemy/neutral/creep units
   *  can be single-selected to inspect, but never take orders. */
  private controls(id: number): boolean {
    return this.authority.commands(this.localPlayer, id);
  }

  /** May the local player give this unit an order? Public twin of `controls` for the HUD. */
  localCommands(id: number): boolean {
    return this.controls(id);
  }

  /** May the local player run this unit's ECONOMY (build with it, train in it) — its own, or
   *  an ally's under FULL shared control (`Authority.manages`)? */
  localManages(id: number): boolean {
    return this.authority.manages(this.localPlayer, id);
  }

  /** The player whose tech, food and bank the command card of `id` is priced against: the
   *  unit's OWNER when we command it through shared control (an ally's base is run on the
   *  ally's gold, issue #397), else ourselves. */
  cardPlayerFor(id: number | null): number {
    if (id === null) return this.localPlayer;
    const u = this.sim.units.get(id);
    return u && u.owner >= 0 && u.owner !== this.localPlayer && this.controls(id) ? u.owner : this.localPlayer;
  }

  /** True if the selection holds at least one unit the local player controls. */
  private hasControllable(): boolean {
    for (const id of this.orderees) if (this.controls(id)) return true;
    return false;
  }

  /** One of the local player's own units that a shop could deliver to: it has an inventory, and is
   *  not a Mirror Image, whose slots are a picture (docs/illusions.md). */
  private isOwnCarrier(id: number): boolean {
    const u = this.sim.units.get(id);
    return !!u && u.owner === this.localPlayer && u.inventory.length > 0 && !u.isIllusion;
  }

  /** With a shop selected, a right-click on one of our carriers — its body or its portrait —
   *  nominates it as the buyer (the `shopbuyer` command the Select User button sends). Answers
   *  whether the click was spent. One too far from the counter is refused with the shop's own
   *  line, unless the building has a rally point for the click to set instead. */
  private pickShopBuyer(picked: number | null): boolean {
    const shopId = this.primary;
    if (picked === null || shopId === null || picked === shopId || !this.isOwnCarrier(picked) || !this.sim.shopSelectsUser(shopId)) return false;
    if (this.execute(this.localPlayer, { c: "shopbuyer", shopId, unitId: picked })) {
      const u = this.sim.units.get(picked)!;
      const e = this.byId.get(picked);
      this.flashRing(u.x, u.y, e?.selRadius ?? u.radius, FLASH_GREEN, false, this.liftOver(e, u.x, u.y), picked);
      return true;
    }
    if (this.controls(shopId) && this.sim.acceptsRally(shopId)) return false;
    this.refuseOrder("Neednearbypatron");
    return true;
  }

  /** Players who have already had their free first hero. Authority-side state: the melee
   *  freebie is worth a hero's full price, so who has spent it is not the client's to say. */
  /** Right-click: order the whole selection. Attack a hostile under the cursor;
   *  workers resume a friendly build or harvest a resource; else move to ground.
   *  `queued` (Shift held) appends to each unit's order queue instead of replacing. */
  moveAt(cssX: number, cssY: number, queued = false): void {
    // …but a SHOP is asked first, since a neutral one is nobody's to command: right-clicking one
    // of our own carriers makes it the buyer, the Select User button without the button.
    if (this.primary !== null && this.sim.shopSelectsUser(this.primary) && this.pickShopBuyer(this.pickAt(cssX, cssY, (id) => this.isOwnCarrier(id)))) return;
    if (this.selected.size === 0 || !this.hasControllable()) return; // can't command enemy/neutral units
    const prim = this.primary !== null ? this.sim.units.get(this.primary) : undefined;
    // A selected unit-producing building: right-click sets its (smart) rally point. An UPROOTED
    // Ancient is deliberately not one — it is a unit while it walks, so a right-click has to
    // reach the ordinary move below (see SimWorld.acceptsRally).
    // …except a PLANTED Tree of Life whose roots hold no mine yet, right-clicked onto a free
    // gold mine: that is the expansion order, not a rally. In reach it entangles where it
    // stands; out of reach it uproots, walks to a site in reach, plants and entangles
    // (SimWorld.issueEntangleAt). A Tree that already has its Entangled Gold Mine rallies.
    if (this.primary !== null && this.sim.acceptsRally(this.primary)) {
      const g = this.groundPoint(cssX, cssY);
      const mine = g ? this.minePickAt(g[0], g[1], 320).mine : null;
      if (mine && !queued) { // (shift is one more flag)
        let any = false;
        for (const id of this.orderees) {
          const t = this.sim.units.get(id);
          if (!t || t.uprooted || !t.abilities.some((a) => a.code === "Aent" && a.level >= 1) || this.sim.holdsEntangledMine(t)) continue;
          if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "entangleat", mineId: mine.id }, queued: false })) any = true;
        }
        if (any) {
          this.flashTarget(mine.x, mine.y, mine.radius * MINE_RING_SCALE);
          return;
        }
      }
      const r = this.resolveRally(cssX, cssY);
      if (r) this.plantRally(r, queued);
      return;
    }
    // A smart order has nothing to say to the one unit it is given to, so that unit does not stand
    // in front of what it overlaps, and an enemy in the heap is taken before ours (pickAt).
    const picked = this.pickAt(cssX, cssY, (id) => !this.onlyOrderee(id), true, "order") ?? this.mineCoverAt(cssX, cssY);
    // A PLANTED BUILDING with no rally point to set has almost nothing a right-click can mean,
    // and the one thing it does mean is an attack — for the buildings the data gave a weapon
    // you are allowed to aim (UnitWeapons `showUI`: every tower, the Orc Burrow, the Ancient
    // Protector), pointing it at a target is exactly the Attack button without the button.
    // Everything else is NOTHING: a building goes nowhere, so a click on the terrain is not a
    // quiet move order, not a facing change and not a green ground arrow.
    //
    // The Ancient Protector is what made this visible — it is the one "tower" that carries a
    // walker's speed while it is rooted (SimWorld.canPursue), and it pivoted to face every
    // click on the ground. An UPROOTED Ancient is not planted and falls through to the
    // ordinary unit orders below, which is the whole point of having pulled itself up.
    if (this.selectionIsPlanted()) {
      this.buildingRightClick(picked, queued);
      return;
    }
    // Right-click directly on a ground item → send the selected hero(es) to pick it
    // up. Checked BEFORE the unit-order logic (and with the same tight pick radius as
    // hover/selection) so a unit standing on or near the item — friend OR foe — can't
    // intercept the click into a "follow" or an attack and leave the item on the ground.
    // The hover gives the item the same priority (hoverAt), so the slab over it names what
    // this click does. A left click is the other way round: the unit is selected (selectAt).
    // A selection with no inventory to carry it falls through to the ordinary orders.
    //
    // The order goes to the ACTIVE unit alone (the focused subgroup's portrait unit), never to
    // the group (issue #172): with two heroes selected and the focused one's bag full, handing
    // the item to whichever OTHER hero had room swallowed the "Inventory is full." refusal the
    // player was owed — an item is picked up by the hero you are looking at, or by nobody.
    {
      const g = this.groundPoint(cssX, cssY);
      const gitem = g ? this.itemAt(g[0], g[1], ITEM_PICK_RADIUS) : null;
      const id = this.primary;
      const u = id !== null && this.orderees.has(id) ? this.sim.units.get(id) : undefined;
      if (gitem && id !== null && this.controls(id) && u?.inventory.length) {
        // A Mirror Image's six slots are a picture (docs/illusions.md): it picks up nothing,
        // and the game has the line for it — [Errors] `Illusionscantpickup` "Illusions cannot
        // pick up items." Answered at the click, so the copy does not walk over to the item
        // and stand on it saying nothing (issue #299).
        if (u.isIllusion) {
          this.refuseOrder("Illusionscantpickup");
          return;
        }
        const ok = this.execute(this.localPlayer, { c: "getitem", unitId: id, itemId: gitem.id });
        if (ok) {
          this.ack(false); // going to pick something up is a move, never the attack quote
          // Yellow (neutral) twin-blink at the item's own hover/selection ring size.
          this.flashRing(gitem.x, gitem.y, ITEM_RING_RADIUS, FLASH_YELLOW, true);
          return;
        }
      }
    }
    // A right-click on an ENEMY that nothing in the selection has a weapon for — Footmen on a
    // Gryphon Rider, a Flying Machine on a Grunt or a Barracks — is refused with the kind's own
    // line (SimWorld.attackRefusal: [Errors] `Noair`/`Noground`/`Nostructure`), exactly as the
    // Attack command is, rather than turned into a walk at the ground under it. Asked before the
    // acknowledgement, so a refused click gets the error and not the unit's attack quote.
    if (picked !== null && this.refuseUnhittable(picked)) return;
    // Acknowledge the order with the focused unit's voice — attack quote if it
    // targets a hostile unit, otherwise the move quote.
    {
      const t = picked !== null ? this.sim.units.get(picked) : undefined;
      this.ack(!!(t && prim && !t.building && this.sim.hostile(prim, t)));
    }
    if (picked !== null && !this.selected.has(picked)) {
      const target = this.sim.units.get(picked);
      if (target) {
        const selR = this.byId.get(picked)?.selRadius ?? target.radius;
        const lift = this.byId.get(picked)?.moveHeight ?? 0; // air targets: flash at altitude
        const enemy = prim ? this.sim.hostile(prim, target) : false;
        if (enemy && !target.building) {
          // Hostile UNIT: attack + red flash (constant ring, matching its hover).
          let any = false;
          for (const id of this.orderees) if (this.strike(id, picked, queued)) any = true;
          if (any) {
            this.flashRing(target.x, target.y, selR, FLASH_RED, false, lift, picked);
            return;
          }
          if (this.refuseAttackTarget(picked)) return; // a tower, pointed past its range
        } else if (target.targetKey) {
          // A DESTRUCTIBLE: right-clicking a gate or a crate attacks it. It is never hostile
          // (neutral-passive is what keeps anything from auto-acquiring it), so the order is
          // FORCED — the same "attack that anyway" a force-attack command issues. Red flash,
          // because breaking it is what the click means.
          let any = false;
          for (const id of this.orderees) if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "attack", targetId: picked, force: true, solo: this.soloOrder() }, queued: queued })) any = true;
          if (any) {
            this.flashRing(target.x, target.y, selR, FLASH_RED, false, lift, picked);
            return;
          }
        } else if (target.building) {
          // ANY building: flash its footprint circle instead of a ground arrow —
          // red for hostile, green for own, yellow for allied/neutral — and issue
          // the fitting order (attack / resume construction / repair / move).
          this.orderOnBuilding(target, picked, enemy, selR, queued);
          return;
        } else {
          // A TRANSPORT under the cursor — a Zeppelin, a ship — takes the selection ABOARD:
          // the units walk to it and, if it has nothing better to do, it comes to them
          // (SimWorld.issueGarrison). Own or an ally's: the hold's `targs` say "friend". A
          // full one falls through to the follow below, which is what the click otherwise
          // means.
          if (!enemy && this.sim.isTransport(target) && this.boardTransport(target, picked)) {
            this.flashRing(target.x, target.y, selR, FLASH_GREEN, false, lift, picked);
            return;
          }
          // …and the other way round: a transport SELECTED and a friendly ground unit
          // clicked is the transport's own Load — it goes to pick the unit up while the unit
          // walks to meet it. Only for units the player controls (it is an order to both).
          if (!enemy && this.selectionHasTransport() && this.loadInto(picked)) {
            this.flashRing(target.x, target.y, selR, FLASH_GREEN, false, lift, picked);
            return;
          }
          // A damaged MECHANICAL unit of ours or an ally's — a Siege Engine, a Glaive Thrower,
          // a Flying Machine — is what a worker's right-click MENDS, as it mends a building:
          // "Repairs mechanical units and structures" ([Ahrp] Ubertip; [Errors] `Targetrepair`).
          // The workers repair and everyone else follows it as below. Each is asked through the
          // authority, which refuses what the row refuses (an enemy, a Wisp's own limits).
          const menders = new Set<number>();
          if (!enemy && target.mechanical && target.hp < target.maxHp) {
            for (const id of this.orderees) {
              if (id === picked || !this.sim.units.get(id)?.worker) continue;
              if (this.execute(this.localPlayer, { c: "repair", unitId: id, buildingId: picked, queued })) menders.add(id);
            }
          }
          // Friendly / neutral UNIT: FOLLOW it (move-follow, no auto-acquire) — for
          // marshalling large forces or scouting a unit you can't attack (WC3). Everybody
          // follows the unit itself and stands once within its FollowRange (SimWorld.tickFollow);
          // the slots round it a group used to be fanned into were ours and not the game's.
          const followers = [...this.orderees].filter((id) => id !== picked && !menders.has(id));
          let any = false;
          for (const id of followers) {
            if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "follow", targetId: picked }, queued: queued })) any = true;
          }
          if (any || menders.size) {
            this.flashRing(target.x, target.y, selR, FLASH_GREEN, false, lift, picked); // green follow / repair confirm
            return;
          }
        }
      }
    }
    // screenToWorldRay/unproject expects window coords with a TOP-LEFT origin
    // (Y-down) — the opposite of worldToScreen (Y-up) used by selection.
    const dpr = this.dpr();
    this.screen[0] = cssX * dpr;
    this.screen[1] = cssY * dpr;
    this.host.camera.screenToWorldRay(this.ray, this.screen, this.host.viewport());
    const hit = this.groundHit();
    if (!hit) return;
    // (A ground item under the cursor was already handled up top, before unit orders.)
    // Workers in the selection right-clicking a resource start harvesting.
    // Generous pick radii: mines are 4×4 tiles, and clicking a tree canopy
    // lands the ground ray well behind the trunk.
    // …and you cannot mine what you have never seen. A covered mine was its building, above.
    const mine = this.minePickAt(hit[0], hit[1], 320).mine;
    if (mine) {
      // An UPROOTED Tree of Life right-clicked onto a free mine goes and TAKES it — the night
      // elf expansion in one click. It is not a harvest and no wisp is involved: the tree
      // walks to a spot from which Entangle reaches the mine and throws its roots out as it
      // plants (SimWorld.issueEntangleAt). Asked first, because a Tree of Life is not a worker
      // and would otherwise fall straight through to a plain move and stand beside the rock.
      // (A PLANTED tree with no mine yet took this click above, before the rally point.)
      const trees = [...this.orderees].filter((id) => {
        const t = this.sim.units.get(id);
        return !!t?.uprooted && t.abilities.some((a) => a.code === "Aent" && a.level >= 1);
      });
      if (trees.length) {
        let any = false;
        for (const id of trees) if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "entangleat", mineId: mine.id }, queued })) any = true;
        if (any) {
          this.flashTarget(mine.x, mine.y, mine.radius * MINE_RING_SCALE);
          return;
        }
      }
      if (this.sendToMine(mine, prim, queued)) return;
    }
    const treeHit = this.treePickPoint() ?? hit; // raised plane → clicking up the tree still hits
    const tree = this.sim.nearestTree(treeHit[0], treeHit[1], 140);
    if (tree) {
      // A MOUNTAIN GIANT right-clicked onto a tree PICKS IT UP — the same War Club cast its
      // button would make, by another door: "Mountain Giants will grab a tree if you select a
      // Mountain Giant and right-click on a tree" (Liquipedia, Mountain Giant). It is an AIMED
      // spell, so it goes through castFromSelection and ONE Giant takes it — the nearest one
      // with empty hands (SimWorld.clubInHand refuses the rest at castError), and the next
      // click hands the next tree to the next Giant. A Giant already swinging a club, or a
      // group with nobody free, falls through to the harvest/move below unchanged. Workers in
      // the same selection still go to the trees, as their own right-click would send them.
      if (this.castFromSelection("Agra", 0, tree.x, tree.y, queued)) {
        this.flashTree(tree);
        this.sendToTrees(tree, queued);
        return;
      }
      // An UPROOTED Ancient right-clicked onto a tree EATS it. `Aeat` is the walking card's
      // button and nothing else's (UPROOTED_ONLY in mapViewer.ts — a planted Ancient's bottom
      // row belongs to its upgrades), and it is used by walking up to a tree, so the trunk
      // under the cursor is the whole order. Aimed at a POINT, because a tree is not a unit in
      // this sim: the cast fells the nearest one the Ancient can reach to the spot it names
      // (spells.ts `Aeat`), and `Rng1` = 32 means the tree it is touching — so the cast order
      // walks it over there first (tickCast), exactly as any other out-of-range spell does.
      //
      // Asked before the harvest below because an Ancient is not a worker and would otherwise
      // fall through to a plain move and stand beside the trunk doing nothing — the same shape
      // of bug the Tree of Life's right-click on a gold mine had.
      const eaters = [...this.orderees].filter((id) => {
        const a = this.sim.units.get(id);
        return !!a?.uprooted && a.abilities.some((ab) => ab.code === "Aeat" && ab.level >= 1);
      });
      if (eaters.length) {
        // Aimed at the TRUNK, and shift-queueable like any other order — four shift-clicks are
        // four trees, eaten in the order they were clicked. (The standing-off distance a tree's
        // own pathing block forces is the sim's business: SimWorld.aimedBlockRadius.)
        let any = false;
        for (const id of eaters) {
          if (this.execute(this.localPlayer, { c: "cast", unitId: id, code: "Aeat", targetId: 0, x: tree.x, y: tree.y, queued })) any = true;
        }
        if (any) {
          this.flashTarget(tree.x, tree.y, 76); // the same ring a harvest click on a trunk flashes
          this.treePulses.push({ x: tree.x, y: tree.y });
          return;
        }
      }
      if (this.sendToTrees(tree, queued)) return;
    }
    // …and the arrow only if somebody is actually going: `groupMove` reports whether any unit
    // took the order, and a selection that can't walk must not stamp a destination it will
    // never reach on the ground (see queueArrow).
    if (this.groupMove(hit[0], hit[1], queued)) this.queueArrow(hit[0], hit[1], MOVE_ARROW); // green move-order feedback
  }

  /**
   * Send the selection's gold workers at a mine — the shared body of a right-click on the
   * rock and of an armed Gather click on it. Returns whether anybody took the order.
   *
   * Fan the group around the mine's rim (distinct approach points) so they don't all path to
   * the one entry point and pile up while they wait their turn — a mine takes one worker at a
   * time. Nearest-slot keeps each worker on the side it walked up from; after the first trip
   * the sim re-forms the usual mine→hall line (mineApproach), so this only cleans up the
   * approach, with a little extra breathing room so they don't bunch on one side (kept
   * modest — miners must still land within entry reach).
   *
   * A mine wrapped in ROOTS is not mined, it is MANNED — there is no shaft to walk into and a
   * wisp has no pick — so the click means the crew, and it means it while the roots are still
   * closing (patch 1.10). A HAUNTED one needs nothing extra: the order is the same harvest
   * order, and it is the mine's own state that decides whether the worker walks into a shaft
   * or kneels outside it.
   */
  private sendToMine(mine: SimMine, prim: SimUnit | undefined, queued: boolean): boolean {
    const host = mine.entangledBy > 0 ? this.sim.units.get(mine.entangledBy) : undefined;
    if (host && host.garrisonCap > 0 && prim && !this.sim.hostile(prim, host)) {
      if (this.manHold(host, host.id)) {
        this.flashRing(host.x, host.y, this.byId.get(host.id)?.selRadius ?? host.radius, FLASH_GREEN, true, 0, host.id);
        return true;
      }
    }
    const workers = [...this.orderees].filter((id) => !!this.sim.units.get(id)?.worker?.gold);
    const spread = ringTargets(this.knownField(), workers, mine.x, mine.y, mine.radius, MINE_APPROACH_SPREAD);
    let any = false;
    for (const id of workers) {
      const p = spread.get(id);
      if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "harvest", res: "gold", nodeId: mine.id, ax: p?.[0], ay: p?.[1] }, queued })) any = true;
    }
    if (any) this.flashTarget(mine.x, mine.y, mine.radius * MINE_RING_SCALE); // match the mine's hover/selection ring
    return any;
  }

  /**
   * Send the selection's lumber workers at a trunk — the shared body of a right-click on a
   * tree and of an armed Gather click on one. Returns whether anybody took the order.
   *
   * Spread the group across nearby trees so they don't all crowd the one clicked trunk and
   * shove each other: pull the N nearest trees to the click (N = worker count), then hand each
   * worker the least-crowded candidate, breaking ties by which is closest to it.
   */
  private sendToTrees(tree: { id: number; x: number; y: number }, queued: boolean): boolean {
    const workers: number[] = [];
    for (const id of this.orderees) {
      if (this.sim.units.get(id)?.worker?.lumber) workers.push(id);
    }
    if (!workers.length) return false;
    const trees = this.sim.nearestTrees(tree.x, tree.y, 220, workers.length);
    const load = new Map<number, number>(trees.map((t) => [t.id, 0]));
    let any = false;
    const targeted = new Set<number>();
    for (const id of workers) {
      const w = this.sim.units.get(id)!;
      // fill each tree once (load dominates) before doubling up; nearest wins ties.
      let best = trees[0];
      let bestScore = Infinity;
      for (const t of trees) {
        const score = load.get(t.id)! * 1e6 + Math.hypot(t.x - w.x, t.y - w.y);
        if (score < bestScore) {
          bestScore = score;
          best = t;
        }
      }
      if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "harvest", res: "lumber", nodeId: best.id }, queued })) {
        load.set(best.id, load.get(best.id)! + 1);
        targeted.add(best.id);
        any = true;
      }
    }
    if (any) {
      this.flashTarget(tree.x, tree.y, 76); // a bigger ring around the clicked tree
      for (const t of trees) if (targeted.has(t.id)) this.treePulses.push({ x: t.x, y: t.y });
    }
    return any;
  }

  /**
   * The armed GATHER cursor's click (the harvest row's `Art` face — see isHarvestCode).
   *
   * The same two nodes a right-click would find, and NOTHING else: a Gather aimed at an enemy
   * is not an attack and a Gather aimed at bare ground is not a move. Either is refused with the
   * worker's own line and stays armed (SimWorld.gatherRefusal), asked of the ACTIVE unit: an
   * Acolyte leading a Peasant is told "Must haunt gold mine first." at a mine the Peasant could
   * work, and neither goes (1.30.4). Answers whether the command was spent. Clicking a mine's
   * BUILDING is clicking the mine, because the building covers the rock — that is the same
   * redirection `orderOnBuilding` makes for a right-click on a Haunted Gold Mine.
   */
  private harvestAt(cssX: number, cssY: number, queued: boolean): boolean {
    const prim = this.primary !== null ? this.sim.units.get(this.primary) ?? undefined : undefined;
    const picked = this.pickAt(cssX, cssY) ?? this.mineCoverAt(cssX, cssY);
    const target = picked !== null ? this.sim.units.get(picked) : undefined;
    let mine = target?.mineId ? this.sim.mines.get(target.mineId) ?? null : null;
    const hit = this.groundPoint(cssX, cssY);
    if (!mine && hit) mine = this.mineAt(hit[0], hit[1], 320); // …and you cannot mine what you have never seen
    const treeHit = this.treePickPoint() ?? hit; // raised plane → clicking up the tree still hits
    const tree = treeHit ? this.sim.nearestTree(treeHit[0], treeHit[1], 140) : null;
    const id = prim?.id ?? 0;
    const noMine = this.sim.gatherRefusal(id, mine && { res: "gold", nodeId: mine.id });
    // A trunk beside a rock this worker cannot use is still a trunk.
    const noTree = tree ? this.sim.gatherRefusal(id, { res: "lumber", nodeId: tree.id }) : noMine;
    if (noMine !== null && noTree !== null) return this.refuseOrder(noMine);
    this.orderMode = null;
    if (noMine === null && mine && this.sendToMine(mine, prim, queued)) this.ack(false);
    else if (noTree === null && tree && this.sendToTrees(tree, queued)) this.ack(false);
    return true;
  }

  /** An armed Attack clicked on a tree: order every orderee that may strike one at it (see
   *  SimWorld.issueAttackTree). Returns whether anybody took the order; when somebody did but
   *  not everybody, the rest are sent on the attack-move to the trunk's spot instead.
   *
   *  Who may is UnitWeapons.slk's `targs` and nothing else: beside the Ghoul and the workers,
   *  the Mountain Giant (`[emtg] targs1/targs2` both list `tree` — his fists and his War Club)
   *  and the Infernal (`[ninf] targs1 = ground,structure,debris,item,ward,tree`) knock trees
   *  down with their ordinary weapon. */
  private attackTreeAt(cssX: number, cssY: number, queued: boolean): boolean {
    const hit = this.groundPoint(cssX, cssY);
    const treeHit = this.treePickPoint() ?? hit; // raised plane → clicking up the tree still hits
    const tree = treeHit ? this.sim.nearestTree(treeHit[0], treeHit[1], 140) : null;
    if (!tree) return false;
    const rest: number[] = [];
    let any = false;
    for (const id of this.orderees) {
      const u = this.sim.units.get(id);
      if (u && this.sim.weaponVsTree(u) && this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "attacktree", treeId: tree.id }, queued })) any = true;
      // …or SHELLS it: a Mortar Team, a Demolisher and a Meat Wagon name `tree` in the Targets
      // Allowed of their ARTILLERY slot, and a shot at a tree is a shot at the ground it
      // stands on — Attack Ground at the trunk, over when the tree is (issueAttackGround).
      else if (u && this.sim.groundWeapon(u)?.targets.includes("tree") && this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "attackground", x: tree.x, y: tree.y, treeId: tree.id }, queued })) any = true;
      else rest.push(id);
    }
    if (!any) return false;
    for (const id of rest) this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "attackmove", x: tree.x, y: tree.y }, queued });
    // A TREE is a destructible, not an enemy, so the click flashes the tree target's own YELLOW
    // ring and pulses the trunk (flashTree) — the same mark War Club's grab and a harvest click
    // leave on it, never the red ring a hostile unit gets (developer's spec, from the real client).
    this.flashTree(tree);
    return true;
  }

  /** An armed Attack clicked on a ground ITEM: order every orderee whose weapon may strike one
   *  at it (SimWorld.issueAttackItem). Returns whether anybody took the order; the rest of a
   *  mixed group are sent on the attack-move to the item's spot, as at a tree (attackTreeAt). */
  private attackItemAt(cssX: number, cssY: number, queued: boolean): boolean {
    const g = this.groundPoint(cssX, cssY);
    const it = g ? this.itemAt(g[0], g[1], ITEM_PICK_RADIUS) : null;
    if (!it) return false;
    const rest: number[] = [];
    let any = false;
    for (const id of this.orderees) {
      const u = this.sim.units.get(id);
      if (u && this.sim.weaponVsItem(u) && this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "attackitem", itemId: it.id }, queued })) any = true;
      else rest.push(id);
    }
    if (!any) return false;
    for (const id of rest) this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "attackmove", x: it.x, y: it.y }, queued });
    this.flashAttack(it.x, it.y, ITEM_RING_RADIUS);
    return true;
  }

  /** The Gather row's OTHER face: take what the selection is carrying to the nearest depot.
   *  Returns whether anybody had a load to carry, so the caller can fall back to arming the
   *  gather cursor for the workers that are empty-handed. */
  returnResourcesSelected(): boolean {
    // (With nobody laden the button is Gather, though a worker on the loop would take this one.)
    const laden = (id: number): boolean => {
      const w = this.sim.units.get(id)?.worker;
      return !!w && (w.carryGold > 0 || w.carryLumber > 0);
    };
    if (![...this.orderees].some(laden)) return false;
    let any = false;
    for (const id of this.orderees) {
      if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "returnresources" }, queued: false })) any = true;
    }
    if (any) this.ack(false);
    return any;
  }

  /** One unit's answer to a right-click on an ENEMY unit or building: the attack — or, for a Goblin
   *  Sapper, whose only strike it is, Kaboom! on that target (SimWorld.strikesByDetonating). A smart
   *  order is every unit's own, so each Sapper of a group goes, where the Kaboom button sends one. */
  private strike(id: number, targetId: number, queued: boolean): boolean {
    const u = this.sim.units.get(id);
    if (u && this.sim.strikesByDetonating(u)) return this.execute(this.localPlayer, { c: "cast", unitId: id, code: "Asds", targetId, x: 0, y: 0, queued });
    return this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "attack", targetId, solo: this.soloOrder() }, queued });
  }

  /** The right-click half of the Attack command's kind refusal: a HOSTILE unit or building
   *  (never a destructible, which a right-click force-attacks by its own rule, nor anything
   *  of our own) that NO orderee has an enabled weapon for. One member that can hit it and
   *  the click is an ordinary attack — the rest of a mixed group is not worth a line. Says
   *  why and returns true when refused. */
  private refuseUnhittable(picked: number): boolean {
    if (this.selected.has(picked)) return false;
    const t = this.sim.units.get(picked);
    const prim = this.primary !== null ? this.sim.units.get(this.primary) : undefined;
    if (!t || !prim || t.targetKey || !this.sim.hostile(prim, t)) return false;
    let err: string | null = null;
    for (const id of this.orderees) {
      const u = this.sim.units.get(id);
      if (!u || id === picked) continue;
      if (this.sim.weaponVs(u, t)) return false; // somebody can strike it: an ordinary attack
      if (this.sim.strikesByDetonating(u)) {
        const no = this.sim.castError(id, "Asds", picked, 0, 0); // a Sapper's strike is his Kaboom (strike)
        if (no === null) return false;
        err ??= no;
        continue;
      }
      err ??= this.sim.attackRefusal(id, picked);
    }
    if (!err) return false;
    this.refuseOrder(err);
    return true;
  }

  /** Is every unit in the selection a PLANTED building — nothing in it that could take a
   *  ground order if we gave it one? Asked of the whole selection rather than of the focused
   *  unit alone, so a tower swept up with a group of soldiers doesn't silence the group's
   *  right-click: the soldiers still walk, and the tower still ignores it. */
  private selectionIsPlanted(): boolean {
    for (const id of this.orderees) {
      const u = this.sim.units.get(id);
      if (u && (!u.building || u.uprooted)) return false;
    }
    return true;
  }

  /** The whole of a planted building's right-click: shoot whatever is under the cursor when
   *  that is something it may be aimed at, and otherwise do nothing at all.
   *
   *  A hostile unit or building is attacked. A DESTRUCTIBLE is FORCE-attacked, the same "break
   *  that anyway" a right-click on a gate means for a unit — it is neutral-passive, so nothing
   *  would ever auto-acquire it. Anything friendly is not an order at all. Out of range is the
   *  one refusal the player is told about ([Errors] `Notinrange`), because a tower cannot go
   *  and close the distance itself — which is the same answer the Attack button gives. */
  private buildingRightClick(picked: number | null, queued: boolean): void {
    if (picked === null || this.selected.has(picked)) return;
    const target = this.sim.units.get(picked);
    const prim = this.primary !== null ? this.sim.units.get(this.primary) : undefined;
    if (!target || !prim) return;
    const destructible = !!target.targetKey;
    if (!destructible && !this.sim.hostile(prim, target)) return;
    let any = false;
    for (const id of this.orderees) if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "attack", targetId: picked, force: destructible, solo: this.soloOrder() }, queued })) any = true;
    if (any) {
      const e = this.byId.get(picked);
      this.flashRing(target.x, target.y, e?.selRadius ?? target.radius, FLASH_RED, !!target.building, this.liftOver(e, target.x, target.y), picked);
      return;
    }
    this.refuseAttackTarget(picked); // "Target is outside range." — the tower cannot come to it
  }

  /** Plant a rally flag with every selected building that takes one, `queued` behind the flags it
   *  has already (shift). Answers whether anybody took it. */
  private plantRally(r: { x: number; y: number; kind: RallyKind; targetId: number }, queued: boolean): boolean {
    let any = false;
    for (const id of this.orderees) {
      if (this.execute(this.localPlayer, { c: "rally", unitId: id, x: r.x, y: r.y, kind: r.kind, targetId: r.targetId, queued })) any = true;
    }
    if (!any) return false;
    this.rallyFeedback(r);
    this.sounds?.playUi("RallyPointPlace");
    return true;
  }

  /** Resolve where a rally right-click points: a unit or a building under the cursor (followed,
   *  walked up to), a gold mine or tree (produced workers harvest it), else a ground point. */
  private resolveRally(cssX: number, cssY: number): { x: number; y: number; kind: RallyKind; targetId: number } | null {
    const picked = this.pickAt(cssX, cssY);
    if (picked !== null) {
      const t = this.sim.units.get(picked);
      // A Haunted or Entangled Gold Mine IS the mine it stands on (minePickAt), so a flag
      // planted on the building is a flag on the gold — finished or still rising, since a
      // worker rallied onto a rising one walks over and waits for it (issueGoldWork).
      const covered = t?.building && t.mineId ? this.sim.mines.get(t.mineId) : undefined;
      if (covered && covered.entangledBy === picked && this.rallyCanHarvest("gold")) {
        return { x: covered.x, y: covered.y, kind: "mine", targetId: covered.id };
      }
      // A BUILDING is rallied ON as a unit is, not at the ground under the cursor: the flag stands
      // on top of it and what is trained walks up to its nearest side. (The real client's Set Rally
      // Point reticle tints over a building as over a unit: docs/selection.md, "reticle's colour".)
      if (t) return { x: t.x, y: t.y, kind: "unit", targetId: picked };
    }
    const hit = this.groundPoint(cssX, cssY);
    if (!hit) return null;
    const mine = this.mineAt(hit[0], hit[1], 320);
    // A mine is a building too, so it takes the flag whoever is trained here; only a worker works it.
    if (mine) return { x: mine.x, y: mine.y, kind: "mine", targetId: mine.id };
    const treeHit = this.treePickPoint() ?? hit; // raised plane → clicking up the tree still hits
    const tree = this.sim.nearestTree(treeHit[0], treeHit[1], 140);
    if (tree && this.rallyCanHarvest("lumber")) return { x: tree.x, y: tree.y, kind: "tree", targetId: tree.id };
    return { x: hit[0], y: hit[1], kind: "point", targetId: 0 };
  }

  /**
   * May the building whose rally point is being set aim it at a RESOURCE — a tree, a gold
   * mine — at all?
   *
   * Only if something it trains could work one. (Of a mine this now decides only whether a
   * building raised OVER it is rallied to as gold or as the building it is — resolveRally.) A
   * smart rally is a standing harvest order
   * handed to whoever comes out (SimWorld.sendToRally), so a building that produces nobody who can
   * take it has no business accepting the click: the flag would sit on a tree promising
   * something, and every unit trained under it would walk over and stand there.
   *
   * The undead are what make it obvious, because the race splits the two resources between
   * two units and two buildings. `[unpl] Trains=uaco` — an Acolyte has `Aaha`, which is gold
   * and nothing else (docs/undead.md §4) — so a Necropolis may be rallied to a mine and not
   * to a tree, while `[usep] Trains=ugho,…` gives the Crypt the Ghoul and its `Ahrl`, so the
   * Crypt is the undead building that may. Every altar, barracks and workshop in the game
   * fails both halves, which is the same answer for all four races.
   *
   * Read off the `Trains` list and the harvest ABILITY each trainee carries rather than off a
   * list of building ids (workerProfileFor, data/races.ts) — the same rule that decides what
   * a worker IS, so a custom map's own builder is covered by it too.
   */
  private rallyCanHarvest(kind: "gold" | "lumber"): boolean {
    if (this.primary === null) return false;
    const typeId = this.byId.get(this.primary)?.typeId;
    if (!typeId) return false;
    for (const uid of this.tech.trains(typeId)) {
      const d = this.registry.get(uid);
      if (!d) continue;
      const p = workerProfileFor(uid, d.abilities.map((id) => this.abilities.get(id)?.code ?? id));
      if (p && (kind === "gold" ? p.gold : p.lumber)) return true;
    }
    return false;
  }

  /** The tree a click aimed AT one names: the raised tree plane, then the nearest trunk. */
  private treeAimAt(cssX: number, cssY: number): { x: number; y: number } | null {
    const g = this.groundHitAt(cssX, cssY);
    const tp = g ? (this.treePickPoint() ?? g) : null;
    return tp ? this.sim.nearestTree(tp[0], tp[1], 140) : null;
  }

  /** "That tree": the ring round the trunk and the trunk's own yellow pulse, as a harvest click. */
  private flashTree(tree: { x: number; y: number }): void {
    this.flashTarget(tree.x, tree.y, 76);
    this.treePulses.push({ x: tree.x, y: tree.y });
  }

  /** Feedback for a rally point: a tree/mine rally flashes the same yellow ring
   *  (and, for a tree, the yellow colorize pulse) as sending a worker to gather it.
   *
   *  One on open GROUND plays the green arrows of a move order once, under the flag
   *  (maintainer's request). One on a unit or a building shows only the race's own rally FLAG
   *  (`RallyIndicatorDst`, mapViewer), which stands there while the building is selected. */
  private rallyFeedback(r: { x: number; y: number; kind: RallyKind; targetId: number }): void {
    if (r.kind === "tree") {
      this.flashTarget(r.x, r.y, 76);
      this.treePulses.push({ x: r.x, y: r.y });
    } else if (r.kind === "mine") {
      const mine = this.sim.mines.get(r.targetId);
      this.flashTarget(r.x, r.y, mine ? mine.radius * MINE_RING_SCALE : 76);
    } else if (r.kind === "point") {
      this.queueArrow(r.x, r.y, MOVE_ARROW);
    }
  }

  /** Is this click an order to ONE unit — the player had it solo-selected — rather than an
   *  order handed to a group? It rides along on the attack orders below because a caster
   *  obeys a solo order that a group order lets its autocast override (see
   *  SimUnit.attackSolo). `except` is the unit under the cursor at a force-attack site: the
   *  loops there skip it, so it is not one of the recipients being counted. */
  /** Is `id` the ONLY unit this order would go to — an attack aimed at the one unit giving it?
   *  WC3 answers that with [Errors] `Notself`, "Unable to target self.", and keeps the order armed. */
  private onlyOrderee(id: number): boolean {
    const o = this.orderees;
    return o.size === 1 && o.has(id);
  }

  private soloOrder(except?: number): boolean {
    let n = 0;
    for (const id of this.orderees) if (id !== except) n++;
    return n === 1;
  }

  /** Right-clicked a building: issue the fitting order and flash its footprint
   *  circle (no ground arrow). Hostile → attack + red; own → resume/repair (if a
   *  worker) else move, green; allied/neutral → move, yellow. */
  private orderOnBuilding(target: SimUnit, picked: number, enemy: boolean, selR: number, queued: boolean): void {
    if (enemy) {
      for (const id of this.orderees) this.strike(id, picked, queued);
      this.flashRing(target.x, target.y, selR, FLASH_RED);
      return;
    }
    const prim = this.primary !== null ? this.sim.units.get(this.primary) : undefined;
    const own = prim ? target.owner === prim.owner : false;
    // A damaged building a worker may MEND: ours or an ALLY's — Repair's rows say `friend`,
    // which is an ally's too, and Renew's Ubertip names "allied buildings" (SimWorld.
    // repairRefusal, issue #382). The authority asks the row again, so an allied Ancient is
    // still turned away from a Peasant.
    const mendable = (own || (!!prim && this.sim.allied(prim, target))) && target.hp < target.maxHp
      && !(target.building && target.building.constructionLeft > 0);
    // A Moon Well is the one friendly building you right-click to USE. Every selected unit
    // that a well can do something for is sent to drink from it — its own or an ALLY'S, which
    // is the point of the ability's `friend` targeting and of night elf team play. Units the
    // well cannot serve (a Glaive Thrower — `targs1` says `organic`) and units with nothing
    // to gain simply keep their orders, and if that leaves nobody the click falls through to
    // the ordinary walk-up below.
    if (this.sim.isReplenisher(picked)) {
      // …except a WORKER sent at a damaged one, which is mending it. That is what a right-click
      // on a hurt own building has always meant, and a wisp is organic enough to drink, so the
      // two orders would otherwise collide on exactly the case that matters (a well taking
      // fire). Both can happen at once in a mixed selection: the workers repair, the rest drink.
      const mending = mendable;
      let any = false;
      for (const id of this.orderees) {
        if (mending && this.sim.units.get(id)?.worker) continue;
        if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "drink", wellId: picked }, queued })) any = true;
      }
      if (mending && this.repairAt(picked, queued)) any = true; // issueRepair refuses non-workers
      if (any) {
        this.ack(false); // the drinkers answer, as they do for any move order
        this.flashRing(target.x, target.y, selR, FLASH_GREEN);
        return;
      }
    }
    // A SACRIFICIAL PIT is the other friendly building a right-click USES, the Moon Well's
    // twin: an Acolyte sent at our own pit is sacrificed in it — the Acolyte's own Sacrifice
    // (`Alam`, "Target a Sacrificial Pit…"), which the sim hands to the pit and the Acolyte
    // walks in for. One Acolyte, since a pit takes one at a time (`Pitalreadysacrificing`);
    // anyone else in the selection, and anything that is not an Acolyte, keeps its orders, and
    // if that leaves nobody (the research of `usap` aside, the pit busy) the click falls through
    // to the ordinary walk-up below.
    if (own && target.abilities.some((a) => a.code === "Asac")) {
      let sent = false;
      for (const id of this.orderees) {
        if (!this.sim.units.get(id)?.abilities.some((a) => a.code === "Alam")) continue;
        if (this.sim.castError(id, "Alam", picked, 0, 0) !== null) continue;
        if (this.execute(this.localPlayer, { c: "cast", unitId: id, code: "Alam", targetId: picked, x: 0, y: 0, queued })) {
          sent = true;
          break;
        }
      }
      if (sent) {
        this.ack(false);
        this.flashRing(target.x, target.y, selR, FLASH_GREEN);
        return;
      }
    }
    // Own (or an ally's) HAUNTED GOLD MINE: the building covers the rock, so a right-click
    // meaning "go and mine" lands on it rather than on the mine. Aim the order at the mine
    // UNDERNEATH — that is what an Acolyte harvests (SimWorld.tickRingHarvest) — and let
    // anything that is not a ring miner fall through to the ordinary walk-up. Mirrors the
    // Entangled Gold Mine's branch below, where the same click means the crew instead — and
    // like it, the click means it while the building is still RISING: the Acolytes walk up
    // and wait at the ring, and kneel the moment it stands (SimWorld.tickRingHarvest). Asked
    // before the resume branch, which an Undead structure has no use for (nobody builds it).
    if (!enemy && target.mineId && this.sim.hauntedMine(target.mineId, true)) {
      let any = false;
      for (const id of this.orderees) {
        if (!this.sim.units.get(id)?.worker?.minesInRing) continue;
        if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "harvest", res: "gold", nodeId: target.mineId }, queued })) any = true;
      }
      if (any) {
        this.flashRing(target.x, target.y, selR, FLASH_GREEN);
        return;
      }
    }
    // Own Orc Burrow (built, with room): peons in the selection climb inside to man it.
    // Only send as many as can fit; the rest keep their orders.
    //
    // An Entangled Gold Mine still closing its roots counts as open for this: nobody can
    // BUILD it (it raises itself, see BuildingState.selfBuilds), so a right-click on it with
    // wisps can only mean the crew. They walk over and stand at the door — patch 1.10,
    // "Wisps rallied to an incomplete Entangled Gold Mine will automatically begin to mine
    // once the structure is completed" (tickGarrison). Every other half-built structure falls
    // through to the resume/assist branch below, which is what a right-click on one means.
    const entangling = !!target.building?.selfBuilds;
    if (own && target.garrisonCap > 0 && (!target.building || target.building.constructionLeft <= 0 || entangling)) {
      if (this.manHold(target, picked)) {
        this.flashRing(target.x, target.y, selR, FLASH_GREEN);
        return;
      }
    }
    // Own DEPOT, with workers in the selection carrying what it takes: they drop the load at
    // THIS building — not at whichever depot is nearest — and walk straight back to the tree
    // or mine they were working (SimWorld.issueReturnResources, handed the depot). That is the
    // right-click's meaning for a laden worker; without it the click was a plain walk-up, and
    // the worker stood beside the hall holding its ten gold. Only the carriers are taken: the
    // rest of the selection is still ordered below, as though they had been clicked alone.
    const carriers = new Set<number>();
    if (own && target.building && target.building.constructionLeft <= 0 && (target.depotGold || target.depotLumber)) {
      for (const id of this.orderees) {
        const w = this.sim.units.get(id)?.worker;
        if (!w || !((w.carryGold > 0 && target.depotGold) || (w.carryLumber > 0 && target.depotLumber))) continue;
        if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "returnresources", depotId: picked }, queued })) carriers.add(id);
      }
    }
    let handled = false;
    if (own && target.building && target.building.constructionLeft > 0) {
      handled = this.resumeBuildAt(picked, queued);
    } else if (mendable) {
      handled = this.repairAt(picked, queued, carriers); // own or allied damaged building: workers repair
    }
    if (!handled && carriers.size < this.orderees.size) this.groupMoveTo(target, picked, queued, carriers); // walk up to it (no arrow)
    this.flashRing(target.x, target.y, selR, own ? FLASH_GREEN : FLASH_YELLOW);
  }

  /**
   * Send the selection's workers into a cargo hold — an Orc Burrow's peons, an Entangled Gold
   * Mine's crew — and no more of them than it has room for.
   *
   * The cap is the point. `Aenc` `Car1` = 5 and a burrow's `Abun` is 4, so a right-click with
   * eight wisps selected must put five to work and leave the other three doing what they were
   * doing: ordered in regardless they would all walk over, wait out the mine's 60 seconds of
   * roots, and then be turned away at the door by the three who got there first (tickGarrison
   * stands a passenger down when the hold fills while it walks). Whoever is already inside is
   * counted, so topping a half-crewed mine up sends exactly the missing wisps.
   *
   * Returns whether anybody took the order, so the caller can fall through to the ordinary
   * walk-up when the hold is full.
   */
  private manHold(host: SimUnit, hostId: number): boolean {
    const room = host.garrisonCap - host.garrison.length;
    if (room <= 0) return false;
    const workers = [...this.orderees].filter((id) => !!this.sim.units.get(id)?.worker).slice(0, room);
    let any = false;
    for (const id of workers) if (this.execute(this.localPlayer, { c: "garrison", unitId: id, buildingId: hostId })) any = true;
    return any;
  }

  /** The field as a formation is laid out on it: over the ground the player KNOWS. Slots that part
   *  round a base in the fog say it is there (SimWorld.groundKnownTo). */
  private knownField(): FormationWorld {
    return { units: this.sim.units, grid: this.sim.groundKnownTo(this.localPlayer) };
  }

  /** Issue a formation move for the whole selection to a ground point (or queue
   *  each unit's slot move when Shift is held). */
  private groupMove(tx: number, ty: number, queued = false): boolean {
    const targets = groupTargets(this.knownField(), [...this.orderees], tx, ty);
    let any = false;
    for (const [id, [x, y]] of targets) if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "move", x, y }, queued: queued })) any = true;
    return any; // …did anyone actually take it? The ground arrow hangs off this
  }

  /** Move the whole selection AT a unit or building: everyone is given the target itself,
   *  and each walks up to it and stops as close as it can get, by the fastest route.
   *
   *  At a unit that can walk this IS a follow, and the order a surround is made of
   *  (SimWorld.issueMove → issueFollow, docs/surrounds.md).
   *
   *  Deliberately NOT groupMove: a formation fan spreads distinct slots evenly AROUND the
   *  destination, which is right for a patch of ground and wrong for a thing — it hands
   *  some of the group a slot on the far side and they hike round the building to reach a
   *  spot no better than the one they were standing next to. Aimed at the target itself,
   *  each unit stops on the side it approached from and the group packs in from there. */
  private groupMoveTo(target: SimUnit, targetId: number, queued = false, skip?: ReadonlySet<number>): void {
    for (const id of this.orderees) {
      if (skip?.has(id)) continue;
      this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "move", x: target.x, y: target.y, targetId }, queued: queued });
    }
  }

  /** Attack-move the whole selection to a ground point. Same destination logic as
   *  groupMove — each unit gets a DISTINCT formation slot around the point so they
   *  spread out there instead of cramming on one tile — but issued as attack-move, so
   *  each unit fights the nearest enemy in its path and resumes to its slot afterwards. */
  private groupAttackMove(tx: number, ty: number, queued = false): boolean {
    const targets = groupTargets(this.knownField(), [...this.orderees], tx, ty);
    let any = false;
    for (const [id, [x, y]] of targets) if (this.execute(this.localPlayer, { c: "order", unitId: id, order: { kind: "attackmove", x, y }, queued: queued })) any = true;
    return any;
  }

  /** Queue a target-circle flash — the renderer draws it as a flat ground circle
   *  (a twin-blink, like the selection ring / gold-mine flash), tinted per the
   *  caller. `big` MUST match how the target's hover/selection ring is sized so the
   *  order flash is the SAME size as hovering it: units use the constant ring
   *  (big=false), buildings/mines/trees size to their footprint radius (big=true). */
  private flashRing(x: number, y: number, radius: number, color: [number, number, number], big = true, lift = 0, unitId?: number): void {
    // `lift` floats the flash to an air target's altitude so it hugs the flyer
    // instead of blinking on the ground beneath it (matches its selection ring).
    // `unitId` is the BODY the order was aimed at: the renderer moves the flash with it for
    // as long as it blinks (indicatorRing), so a ring confirming an attack on, or a follow of,
    // a unit on the move stays round that unit rather than on the ground it was clicked at.
    this.flashRequests.push({ x, y, z: this.heightAt(x, y) + lift, radius, color, sizeToRadius: big, unitId });
  }
  private flashTarget(x: number, y: number, radius: number): void {
    this.flashRing(x, y, radius, FLASH_YELLOW); // yellow harvest-target flash (mine/tree → sized)
  }
  private flashAttack(x: number, y: number, radius: number, lift = 0, unitId?: number): void {
    this.flashRing(x, y, radius, FLASH_RED, false, lift, unitId); // red attack-target flash on a unit → constant ring
  }

  /** Trees to pulse yellow since the last drain (renderer tints the doodad). */
  drainTreePulses(): Array<{ x: number; y: number }> {
    if (!this.treePulses.length) return this.treePulses;
    const out = this.treePulses;
    this.treePulses = [];
    return out;
  }

  /** Harvest-flash requests since the last drain (renderer renders + times them). */
  drainFlashes(): Array<{ x: number; y: number; z: number; radius: number; color: [number, number, number]; sizeToRadius: boolean; unitId?: number }> {
    if (!this.flashRequests.length) return this.flashRequests;
    const out = this.flashRequests;
    this.flashRequests = [];
    return out;
  }

  /**
   * Does this body carry LOCUST (`Aloc`, "Locust")? The ability every custom map's dummy caster
   * wears, and one with no data columns at all: what it does is an engine rule. The install's
   * `Units\UnitAbilities.slk` puts it on exactly the Locust Swarm's `uloc` (spells.ts), and
   * hiveworkshop 325292 lists the rest — "unselectable and untargetable … You can't order unit
   * to target hidden or locust unit". So the body is DRAWN (a dummy's effect model is the point
   * of it) and nothing else: no click, hover, drag box or health bar. Read off the TYPE's
   * abilList and off the sim unit (a script's `UnitAddAbility(u, 'Aloc')`, SimUnit.locust).
   * Bleach vs One Piece is the case that showed it: its "DUMMY GROUND" casters and the
   * twenty-four invisible "Non-Bankai/Senkei Condition" markers at the hero-pick circles were
   * hoverable, selectable and floated bars.
   */
  private isLocust(e: Entry): boolean {
    // The sim unit's flag when there is one: it starts as the TYPE's abilList says and a
    // script may take it OFF (the hide/remove/show trick, SimWorld.removeAbility), which a
    // second look at the type would undo. The type alone only for a body with no sim unit.
    const u = this.sim.units.get(e.simId);
    if (u) return u.locust;
    return !!this.registry.get(e.typeId)?.abilities.includes("Aloc");
  }

  /** The missile arts thrown by LOCUST unit types (`Aloc` in the abilList — in the stock game
   *  exactly `uloc`'s LocustMissile), lowercased and without extension. Built on first ask. */
  private swarmArts: Set<string> | null = null;
  /** When each swarm missile's launch / impact noise was last let through (swarmSoundDue). */
  private readonly swarmSoundAt = new Map<string, number>();

  /**
   * May a LOCUST's missile make its noise now? A Locust Swarm is twenty units biting about once
   * a second each, and the game's own data gives every bite two sounds (LocustMissile.mdx keys
   * `MLSL`/`MLSH`, which AnimLookups maps to the Banshee's launch and hit). Asked for twenty
   * times a second, each request cut the copy already playing and started it again — a
   * stutter, not a swarm. So the swarm's bites are heard as a patter: one launch and one hit
   * per SWARM_SOUND_GAP, whoever threw them. The gap is OURS — the engine's own voice limits
   * are what do this in the game, and no file states them.
   *
   * Keyed on the ART rather than on the thrower, because a missile's spawn record does not say
   * who threw it and a LAN client's copy says even less; true for anything that is not a
   * locust's missile.
   */
  swarmSoundDue(art: string, kind: "launch" | "impact"): boolean {
    const norm = (a: string): string => a.toLowerCase().replace(/\.(mdl|mdx)$/, "");
    if (!this.swarmArts) {
      this.swarmArts = new Set();
      for (const d of this.registry.all()) if (d.missileArt && d.abilities.includes("Aloc")) this.swarmArts.add(norm(d.missileArt));
    }
    const key = norm(art);
    if (!this.swarmArts.has(key)) return true;
    const now = performance.now();
    const last = this.swarmSoundAt.get(key + kind) ?? -Infinity;
    if (now - last < SWARM_SOUND_GAP_MS) return false;
    this.swarmSoundAt.set(key + kind, now);
    return true;
  }

  /**
   * Sim id of the unit under the cursor — Warcraft III's own selection hit test.
   *
   * The click ray is cast against the model's OWN collision shapes (the invisible
   * `COLLISIONSHAPE` spheres and boxes the artist put in the model's node hierarchy), not
   * against a disc we invent around the unit. That is the mechanism the original uses, and
   * it is why a custom model missing those nodes is famously impossible to click
   * (hiveworkshop 156930) — see render/modelCollision.ts for the shapes, and
   * `pickVolumes` for what a model that carries none is clickable by instead.
   *
   * NEAREST HIT WINS, and that subsumes the units-beat-buildings tie-break this used to
   * need: whichever body the ray reaches first is the one drawn in front of the other, so a
   * footman standing over a town hall is picked by being where the player can see him.
   * A hit BEHIND the terrain is dropped, so a unit over the lip of a cliff is not clickable
   * through the cliff.
   *
   * `enemiesFirst` puts an enemy before ours and our allies' where they overlap: the hover, the
   * right-click and the Attack order ask for it (pickTier). A left click does not, because it
   * SELECTS, and the unit you want to select in a melee is your own.
   *
   * `ordering` is a click that gives an ORDER, and it alone reaches into explored fog
   * (fogOrderable): "order" is the right-click and the armed Attack, "aim" a spell or an item.
   */
  private pickAt(cssX: number, cssY: number, prefer: ((id: number) => boolean) | null = null, enemiesFirst = false, ordering: FogReach = null): number | null {
    const dpr = this.dpr();
    this.screen[0] = cssX * dpr;
    this.screen[1] = cssY * dpr;
    this.host.camera.screenToWorldRay(this.ray, this.screen, this.host.viewport());
    const ground = this.groundHit();
    const ox = this.ray[0], oy = this.ray[1], oz = this.ray[2];
    const dx = this.ray[3] - ox, dy = this.ray[4] - oy, dz = this.ray[5] - oz;
    // Anything the ray reaches only AFTER the terrain is behind a hill and cannot be clicked.
    // With a body's thickness of slack on it: the ground march is a 256-step bisection, and a
    // building's slab lies ON the terrain it stands on, so a hit level with the ground is on
    // the ground rather than under it.
    const tGround = ground ? this.groundT + PICK_GROUND_SLACK / Math.hypot(dx, dy, dz) : Infinity;
    // Slack, in WORLD units, sized off how much world one screen pixel covers where the
    // click landed. OURS, not the game's: a collision sphere is an exact volume and a mouse
    // is not, and a few pixels of give is the difference between clicking a Wisp at full
    // zoom-out and stabbing at it. Measured at the ground point's depth once per pick
    // rather than per candidate — everything clickable is near it by construction.
    const pad = ground ? PICK_PAD_PX * this.worldPerPixel(ground[0], ground[1]) : 0;
    // A UNIT beats a BUILDING wherever their volumes overlap under the cursor, whichever the ray
    // meets first: a Footman standing against a Barracks is the thing you meant, and a building's
    // footprint slab reaches out past its walls to swallow whoever is beside it. The nearest of
    // each is kept, and a building is only answered when no unit was hit at all.
    //
    // …and what may be AIMED AT beats what may not (`prefer`), ahead of both: with an order armed
    // that the body in front cannot take, the click belongs to the one standing behind it. The
    // caster is the standing case — a hero in a melee overlaps whoever he is fighting, and a
    // Storm Bolt clicked on the two of them can only ever have meant the other one.
    let best: number | null = null;
    let bestTier = Infinity;
    let bestT = Infinity;
    for (const e of this.entries) {
      // The cursor must hit the unit WHERE IT IS DRAWN, so this reads the frame's render
      // record: picking off the sim while the model came from the snapshot would put the
      // clickable volume somewhere the player cannot see it (item 10c-2c-4).
      const u = this.frameUnit(e.simId);
      if (u === undefined) continue; // gone from the sim, or never sent to this client
      // `hidden` is "no model on screen"; the memory test is "no eyes on it" — and an explored
      // enemy BUILDING is drawn but unseen, so the second one is what keeps the cursor from
      // grabbing a shop across the map (issue #62). Every click, hover, order and spell target
      // comes through here, so gating the pick gates all of them at once.
      if (e.hidden || (this.drawnFromMemory(e.simId) && !(ordering && this.fogOrderable(e.simId, ordering)))) continue;
      // A LOCUST unit (`Aloc`) is drawn and nothing more: no click, hover, order or spell may
      // land on it (see isLocust).
      if (this.isLocust(e)) continue;
      // Cheap reject before the volumes are built: nothing further from the click's ground
      // point than PICK_WORLD_MAX has a body that could reach the cursor.
      if (ground && Math.hypot(u.x - ground[0], u.y - ground[1]) > PICK_WORLD_MAX) continue;
      this.volumes.length = 0;
      this.pickVolumes(e, u, this.volumes);
      let hitT = Infinity;
      for (const v of this.volumes) {
        const t = rayVolume(v, ox, oy, oz, dx, dy, dz, pad);
        if (t < 0 || t > tGround) continue;
        hitT = Math.min(hitT, t);
      }
      if (hitT === Infinity) continue;
      const tier = pickTier(!!prefer && !prefer(e.simId), !!u.building, enemiesFirst && !this.enemyUnderCursor(e.simId));
      if (tier > bestTier || (tier === bestTier && hitT >= bestT)) continue;
      bestTier = tier;
      bestT = hitT;
      best = e.simId;
    }
    return best;
  }

  /** May an attack be ordered onto this body although no eyes are on it? A DESTRUCTIBLE's alone,
   *  on ground we have explored: a barrel is scenery, as a tree is, and an order aimed into fogged
   *  forest is taken too. So a string of barrels past a hero's sight can be shift-queued, while the
   *  hover and the plain left click still find nothing there (the developer's rule, 2026-12-22).
   *
   *  …and any order at all, a spell's included, at the map's own FURNITURE — a neutral building,
   *  drawn wherever the ground is explored (Viewpoint.fogHides). On the real client a Pearl Reef is
   *  right-clicked, or has Gather Pearls aimed at it, by night and from the far side of the map,
   *  though it shows no name under the cursor (reported from Founders of the North). A PLAYER's
   *  remembered building stays out of reach (issue #62). */
  private fogOrderable(id: number, reach: "order" | "aim"): boolean {
    const u = this.sim.units.get(id);
    if (!u || !this.local.hasExplored(u)) return false;
    return u.targetKey ? reach === "order" : u.neutralPassive && u.building !== null;
  }

  /** Is this body an ENEMY to the click about to be made — hostile to the unit the order would go
   *  to, which is the question `moveAt` asks before it attacks, or to the local player when nothing
   *  of ours is selected to ask. A shop, a critter and whatever passes for one are nobody's enemy, until the
   *  map's script makes them one (SimWorld.hostile). */
  private enemyUnderCursor(id: number): boolean {
    const u = this.sim.units.get(id);
    if (!u || this.ringAllegiance(u) === "own" || this.guised(u)) return false;
    return this.foeToUs(u);
  }

  /** Is this body an enemy, as the player at THIS screen has it: of the unit their order would go to,
   *  or of the player when nothing they command is selected. A selection that is somebody else's is
   *  only being LOOKED at and is never asked: to a creep every creep is a friend and to a shop
   *  everybody is, so a click on either turned the hand green over the very units whose ring under
   *  it stayed red (reported with videos). A WATCHER commands nobody, so their own it always is. */
  private foeToUs(u: SimUnit): boolean {
    const prim = this.primary !== null && !this.observing && this.controls(this.primary) ? this.sim.units.get(this.primary) : undefined;
    return prim ? this.sim.hostile(prim, u) : this.ringAllegiance(u) === "enemy";
  }

  /** What the ARMED order may be aimed at, for a pick that prefers it (pickAt) — or null when
   *  nothing is armed, or the order takes whatever is under the cursor.
   *
   *  Each is the question the click itself is about to be asked, so the pick and the refusal
   *  cannot disagree; a refusal that has nothing to do with the target (no mana, cooling down)
   *  answers the same for every body and leaves the pick as it was. */
  private aimPrefers(): ((id: number) => boolean) | null {
    switch (this.orderMode) {
      case "cast": {
        const cast = this.armedCast;
        if (!cast || cast.target !== "unit") return null;
        return (id) => this.castRefusal(cast.code, id) === null;
      }
      case "item": {
        const item = this.armedItem;
        const user = this.primary;
        if (!item || user === null) return null;
        if (item.mode === "useunit") return (id) => this.sim.itemUseError(user, item.slot, id, true) === null;
        return item.mode === "move" ? (id) => id !== user : null; // handed over — never to its own carrier
      }
      case "attack":
        // Not itself alone (`Notself`), and somebody in the group can actually strike it.
        return (id) => {
          if (this.onlyOrderee(id)) return false;
          for (const o of this.orderees) if (o !== id && this.sim.attackRefusal(o, id, true) === null) return true;
          return false;
        };
      case "move":
      case "repair":
        return (id) => !this.onlyOrderee(id);
      case "load":
        return (id) => id !== this.armedLoad?.hostId && this.controls(id);
      default:
        return null;
    }
  }

  /**
   * Which of `candidates` the cursor is on — the same ray, the same ground cut-off and the same
   * pixel slack as `pickAt`, against models that are not units: a script's TRACKABLES
   * (`CreateTrackable`, MapViewerScene.trackableAt). Each is tested by its model's own collision
   * shapes and, for a model with none, by its bounding sphere where the instance stands. The
   * nearest hit wins; `key` of the winner, or null.
   */
  pickModelsAt(
    cssX: number,
    cssY: number,
    candidates: ReadonlyArray<{ key: number; inst: CollisionHost & { worldLocation: ArrayLike<number>; worldScale: ArrayLike<number>; model: { bounds?: { x: number; y: number; z: number; r: number } } } }>,
  ): number | null {
    if (!candidates.length) return null;
    const dpr = this.dpr();
    this.screen[0] = cssX * dpr;
    this.screen[1] = cssY * dpr;
    this.host.camera.screenToWorldRay(this.ray, this.screen, this.host.viewport());
    const ground = this.groundHit();
    const ox = this.ray[0], oy = this.ray[1], oz = this.ray[2];
    const dx = this.ray[3] - ox, dy = this.ray[4] - oy, dz = this.ray[5] - oz;
    const tGround = ground ? this.groundT + PICK_GROUND_SLACK / Math.hypot(dx, dy, dz) : Infinity;
    const pad = ground ? PICK_PAD_PX * this.worldPerPixel(ground[0], ground[1]) : 0;
    let best: number | null = null;
    let bestT = Infinity;
    for (const c of candidates) {
      this.volumes.length = 0;
      if (modelPickVolumes(c.inst, this.volumes) === 0) {
        const b = c.inst.model.bounds;
        const s = Math.max(c.inst.worldScale[0], c.inst.worldScale[1], c.inst.worldScale[2]);
        if (!b || b.r <= 0) continue;
        const l = c.inst.worldLocation;
        this.volumes.push({ kind: "sphere", x: l[0] + b.x * s, y: l[1] + b.y * s, z: l[2] + b.z * s, r: b.r * s });
      }
      for (const v of this.volumes) {
        const t = rayVolume(v, ox, oy, oz, dx, dy, dz, pad);
        if (t < 0 || t > tGround || t >= bestT) continue;
        bestT = t;
        best = c.key;
      }
    }
    return best;
  }

  /**
   * The world-space volumes this body is clicked by, appended to `out`.
   *
   * The model's own collision shapes when it has any — 440 of the 530 models the install's
   * `UnitUI.slk` names do. The other 89 are nearly all BUILDINGS (the Orc Barracks, Great
   * Hall, Spirit Lodge, Voodoo Lounge and Troll Burrow among them), and a building with no
   * shape still has to be clickable, so it falls back on the thing it does state exactly:
   * its own FOOTPRINT, extruded to the height of the model's bounding sphere. A shapeless
   * MOBILE unit (the wards, the Locust, a Skink) keeps the sphere the pick used to use for
   * everything, so nothing that was clickable before stops being so.
   */
  private pickVolumes(e: Entry, u: RenderUnit, out: PickVolume[]): void {
    const inst = e.unit.instance;
    // A hexed unit keeps its OWN hitbox: the critter is a picture over it, and a Tauren turned
    // into a frog is no harder to click than the Tauren was. So not the critter's shapes — the
    // sphere below, sized off the unit's own ring and hull.
    const from = out.length;
    if (!e.skinPath && modelPickVolumes(inst, out) > 0) {
      // A body riding a carrier is DRAWN in the air and CLICKED where it stands: the shapes
      // are read off the model where it is drawn and carried back onto its standing pose.
      if (e.ride && e.standLoc && e.standQuat) {
        rebaseVolumes(out, from, inst.localLocation, inst.localRotation, e.standLoc, e.standQuat);
      }
      return;
    }
    const baseZ = this.standZ(e, u.x, u.y) + e.moveHeight;
    if (u.building && (e.footHalfW > 0 || e.footHalfH > 0)) {
      out.push({
        kind: "box",
        x: u.x, y: u.y, z: baseZ + BUILDING_SLAB / 2,
        ax: [1, 0, 0], ay: [0, 1, 0], az: [0, 0, 1],
        hx: e.footHalfW, hy: e.footHalfH, hz: BUILDING_SLAB / 2,
      });
      return;
    }
    out.push({
      kind: "sphere",
      x: u.x, y: u.y,
      z: baseZ + (u.building ? Math.max(e.selRadius * 0.45, 24) : Math.max(e.selRadius * 1.2, 60)),
      r: Math.max(u.radius, e.selRadius, 64),
    });
  }

  /** World units one CSS pixel spans at (wx, wy) on the ground — the conversion the pick
   *  slack and nothing else needs. Projects a 100-unit stick and measures it on screen. */
  private worldPerPixel(wx: number, wy: number): number {
    const viewport = this.host.viewport();
    this.world[0] = wx;
    this.world[1] = wy;
    this.world[2] = this.heightAt(wx, wy);
    this.host.camera.worldToScreen(this.screen, this.world, viewport);
    this.world2.set(this.world);
    this.world2[0] = wx + 100;
    this.host.camera.worldToScreen(this.screen2, this.world2, viewport);
    const px = Math.hypot(this.screen2[0] - this.screen[0], this.screen2[1] - this.screen[1]) / this.dpr();
    return px > 1e-3 ? 100 / px : 0;
  }

  /** Where the ray in `this.ray` first meets the terrain. Also records the ray PARAMETER of
   *  that hit in `groundT`, which is what lets the pick reject a body behind a cliff. */
  /**
   * Where the click ray meets the FLOOR — the terrain, or a bridge's deck where one is over it.
   *
   * The surface it marches against is `groundOrDeck`, not the terrain, and that is the whole of
   * what makes a bridge clickable. A bridge spans a gap: the streambed under Strahnbrad's is
   * **279 world units** below the planks. March against the terrain alone and the ray sails
   * straight through the deck the player is looking at and lands in the water some way past it
   * — so a right-click on the middle of the bridge ordered the unit to a spot it could not
   * stand on, which is both halves of the report (the click "not registering where you
   * clicked", and the crossing that then never happened because the destination was in the
   * river). Everything that DRAWS on the floor already asked `groundOrDeck`
   * (docs/walkable-destructibles.md); what reads the floor back off the screen did not.
   *
   * Costs nothing where there are no bridges: `walkableAt` is a constant `-Infinity` until a
   * map installs a sampler, and the sampler itself returns on an empty list.
   *
   * The WATER is the same kind of surface (`surfaceZ`, which is GetLocationZ's own reading):
   * the player is looking at the water plane, not at the sea bed under it. Marched against the
   * bed, a right-click on deep water went through the surface and landed where the ray met the
   * bottom — over two hundred units past the cursor on The Broken Isles' channel, where the
   * bed is 155 below the water — so a ship sailed somewhere beyond the click and its order
   * arrows, stood on the surface at that spot, came up well above the cursor.
   */
  private groundHit(): [number, number] | null {
    this.groundT = Infinity;
    const r = this.ray;
    const nx = r[0], ny = r[1], nz = r[2];
    const dx = r[3] - nx, dy = r[4] - ny, dz = r[5] - nz;
    const at = (t: number): number =>
      nz + dz * t - this.surfaceZ(nx + dx * t, ny + dy * t);
    const steps = 256;
    let prev = at(0);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const cur = at(t);
      if (prev > 0 && cur <= 0) {
        let lo = (i - 1) / steps;
        let hi = t;
        for (let k = 0; k < 16; k++) {
          const mid = (lo + hi) / 2;
          if (at(mid) > 0) lo = mid;
          else hi = mid;
        }
        const t2 = (lo + hi) / 2;
        this.groundT = t2;
        return [nx + dx * t2, ny + dy * t2];
      }
      prev = cur;
    }
    return null;
  }

  /** Pick point for TREES: where the click ray crosses a horizontal plane raised
   *  TREE_COLLIDER_HEIGHT above the terrain, instead of the terrain itself. A tree
   *  is tall, so clicking up its trunk/canopy sends the ground ray well behind the
   *  trunk; sampling the ray higher lands it back near the trunk's XY, giving trees
   *  a taller click collider. Falls back to the ground hit if the ray is level. */
  private treePickPoint(): [number, number] | null {
    const g = this.groundHit();
    if (!g) return null;
    const r = this.ray;
    const dz = r[5] - r[2];
    if (Math.abs(dz) < 1e-6) return g; // level ray → no useful raise
    const planeZ = this.heightAt(g[0], g[1]) + TREE_COLLIDER_HEIGHT;
    const t = (planeZ - r[2]) / dz;
    return [r[0] + (r[3] - r[0]) * t, r[1] + (r[4] - r[1]) * t];
  }

  /** Voice Control on (its numbering) or off (null): the name tags over our own units. */
  setVoiceLabels(labels: VoiceLabels | null): void {
    this.voiceLabels = labels;
    if (!labels) this.overlays.syncVoiceLabels([]);
  }

  /**
   * Voice Control's name tags — "Fiend 4" over each unit and building of OURS that is drawn, so
   * it can be said (game/voiceLabels.ts). Only ours: a tag is a handle for selecting, and only
   * our own bodies can be selected by name. Hidden with the rest of the interface in a cinematic.
   */
  private updateVoiceLabels(): void {
    const labels = this.voiceLabels;
    if (!labels) return;
    const own: SimUnit[] = [];
    for (const u of this.simView.units.values()) if (u.owner === this.localPlayer && u.hp > 0) own.push(u);
    labels.update(own);
    const specs: VoiceLabelSpec[] = [];
    if (this.interfaceShown) {
      for (const e of this.entries) {
        const u = this.frameUnit(e.simId);
        if (!u || e.hidden || u.owner !== this.localPlayer || u.hp <= 0) continue;
        const name = this.registry.get(e.typeId)?.name;
        if (!name) continue;
        specs.push({
          x: this.bodyX(e, u),
          y: this.bodyY(e, u),
          z: this.standZ(e, u.x, u.y) + e.moveHeight + (e.ride ? e.ride.off[2] : 0),
          top: this.barTopOf(e),
          selRadius: e.selRadius,
          name,
          n: labels.shown(e.simId),
          selected: this.selected.has(e.simId),
        });
      }
    }
    this.overlays.syncVoiceLabels(specs);
  }

  /** The status bars `updateHealthBars` last built — kept so `reprojectBars` can put them
   *  under the camera of the frame actually drawn. */
  private barSpecs: BarSpec[] = [];

  /**
   * Put the status bars where THIS frame's camera sees their units. The specs are built in
   * `syncEntries`, which runs only on a frame that retired a sim step and before the scene
   * moves its camera — so a pan left the bars standing where the last camera had them, a frame
   * behind every frame and several behind on frames with no step (or a paused game), sliding
   * after their units. The projection is cheap and `syncBars` writes only what changed.
   */
  reprojectBars(): void {
    this.overlays.syncBars(this.barSpecs);
  }

  /** How far above its drawn base a unit's status bar floats, in WORLD units: the top of its
   *  model's Stand extents × its current scale (render/modelExtents.ts) — one height whatever
   *  it is playing, as the real client holds it.
   *  0 when the model says nothing, and the overlay falls back on the selection radius. */
  private barTopOf(e: Entry): number {
    const path = e.skinPath || e.modelPath;
    if (!path || !this.host.modelTops) return 0;
    const tops = this.host.modelTops(path);
    return tops ? tops * (e.curScale || 1) : 0;
  }

  /** A phone: the bars are drawn into the world's WebGL frame (render/barGl.ts). */
  useGlBars(gl: WebGLRenderingContext): void {
    this.overlays.useGl(gl);
  }

  /** …and drawn, once the world is (mapViewer's frame, after the weather). */
  renderGlBars(): void {
    this.overlays.renderGl();
  }

  /** Draw a floating HP bar above every visible unit each frame (always-on),
   *  reusing a pool of DOM elements. Off-screen / hidden units release theirs. */
  /**
   * Which units get a floating status bar this frame, and what it reads. The DOM and
   * the projection belong to `WorldOverlays`; what is on the map, and whether this
   * viewer may see it, is this object's question — so the filtering stays here and
   * the answer crosses as plain data.
   */
  private updateHealthBars(): void {
    this.pruneSelection();
    const specs: BarSpec[] = [];
    // A cinematic takes the WHOLE interface, not just the console. `ShowInterface(false)` is
    // the letterbox, and what it hides is everything the player normally reads off the
    // screen — the floating health and mana bars and the hero level badge included. They are
    // drawn in the world layer rather than in the HUD, so hiding the HUD left them stranded
    // over a scene that is meant to look like a film: bars over every Watcher through
    // Maiev's opening lines. Same switch, honoured in the one place that builds them.
    if (!this.interfaceShown) {
      this.barSpecs = specs;
      this.overlays.syncBars(specs);
      return;
    }
    // "Bars Visibility:" (issue #401, once the game's "Always show Health Bars" checkbox — issue
    // #141). The game's own HEALTH_BARS_INFO describes ALT as INVERTING the row for as long as it
    // is held (see `altHeld`): under `always` it hides every bar, under `off` it shows every bar.
    // Under "Only damaged or missing mana" (ours) it HIDES every bar — the developer's rule
    // (2026-12-16): it is a way of showing bars, so ALT takes them away as it does under `always`.
    //
    // Under `off` the one under the CURSOR is still drawn, and in full: a bar is how you read a
    // body you are pointing at. Same `hovered` the ring and the tooltip use, so the three agree.
    // Under "Only damaged" the cursor changes nothing — the bar answers only to what the body
    // has lost (the developer's rule, 2026-12-16).
    const visibility = healthBarsVisibility();
    if (visibility === "damaged" && this.altHeld) {
      this.barSpecs = specs;
      this.overlays.syncBars(specs);
      return;
    }
    const showAll = visibility === "always" ? !this.altHeld : visibility === "off" ? this.altHeld : false;
    const onlyMissing = visibility === "damaged";
    // "Use special hero status bars" (PR #488): off, a hero wears the plain bar every other unit
    // does — no panel, no level square — and so the panel's exception below does not apply.
    const heroPanels = heroStatusBars();
    for (const e of this.entries) {
      const hovered = !onlyMissing && e.simId === this.hovered;
      if (!showAll && !onlyMissing && !hovered) continue;
      // Same source as the model this bar floats over — that is the whole of item 10c-2c-2's
      // atomicity requirement. A bar drawn at the sim's position over a model drawn at the
      // snapshot's would track a unit it is not attached to.
      const u = this.frameUnit(e.simId);
      if (!u || e.hidden) continue; // no model on screen (worker in a mine, unexplored fog)
      // …nor is it anywhere near the screen (groundSeen): `syncBars` projects every spec and
      // drops the ones off screen anyway, but by then each had been built — a floor lookup, an
      // ability row and an object apiece, for every unit on the map, every frame.
      if (this.groundSeen && !this.groundSeen(u.x, u.y, BAR_GROUND_PAD)) continue;
      // Critters (Sheep, Pig, Raccoon, Rabbit — 15 hp of neutral-passive wildlife) DO carry a
      // bar in WC3, like every other unit on the field (issue #100). Skipping everything
      // neutral-passive-and-not-a-building was a guess, and nothing in the unit tables backs
      // it: UnitMetaData's only "hide a bar" field is `uhhb` hideHeroBar, which is about the
      // HERO interface icon, not the floating status bar. So no unit type opts out here.
      // A bar is a LIVE reading, so it needs live eyes: a structure the fog has swallowed keeps
      // its image (fogHides leaves the last thing you saw standing there) but loses its bar,
      // exactly as WC3 does — otherwise you could watch an enemy tower's health from across the
      // map without ever scouting it. Same test the cursor uses (issue #62). On a client the
      // payload already said so — `remembered` — and its hp is redacted to 0 anyway, so drawing
      // one would show a full-empty bar over every scouted building.
      if (this.drawnFromMemory(e.simId)) continue;
      if (this.isLocust(e)) continue; // a Locust unit never carries a bar (see isLocust)
      if (u.diving) continue; // …nor a Batrider diving at his target (SimUnit.diving), for either side
      // Nor does a DESTRUCTIBLE — a barrel, a cage, a gate — under any "Bars Visibility:" setting
      // or the cursor: the original draws none over them (the developer's rule, 2026-12-22; the
      // panel keeps its number to itself as well, see infoFor).
      if (this.sim.units.get(e.simId)?.targetKey) continue;
      // An INVULNERABLE Neutral Passive building floats no bar at all — a shop, a tavern, a
      // Fountain of Health, a waygate (`Avul` "Invulnerable (Neutral)", SimUnit.baseInvulnerable).
      // A bar is how you read a body you can hurt, and nobody can hurt these; the developer's
      // rule (2026-09-15), under the cursor as well as under every "Bars Visibility:" setting.
      // The same holds for a PLAYER's building whose TYPE is invulnerable — the Circle of
      // Power (`ncop`/`ncp2`/`ncp3`, `Units\UnitAbilities.slk` abilList = `Avul`), which hero
      // maps hand each player as the spot they pick from (Bleach vs One Piece seats twelve
      // between its taverns, and the original draws no bar over any of them). Keyed on the
      // type's own `Avul` (what `SimUnit.baseInvulnerable` is seeded from), so a player's
      // building a SCRIPT has made invulnerable keeps its bar.
      if (u.building && ((u.neutralPassive && u.invulnerable) || this.registry.get(e.typeId)?.abilities.includes("Avul"))) continue;
      // "Only damaged or missing mana": each bar answers for itself — a health bar over a body
      // that has LOST health, a mana bar over one that has SPENT mana, both when both, and
      // nothing at all when neither. A HERO wearing its panel is the exception: the panel is one
      // piece (level, health, mana), so either loss shows the WHOLE of it — the developer's rule
      // (2026-12-16); half a hero panel read as a broken one. A hero on the plain bar follows
      // the per-bar rule. The tiny tolerance is float noise, not a threshold: regeneration lands
      // on the maximum and is clamped there.
      const hpMissing = u.hp < u.maxHp - 1e-6;
      const manaMissing = u.maxMana > 0 && u.mana < u.maxMana - 1e-6;
      if (onlyMissing && !hpMissing && !manaMissing) continue;
      const panel = heroPanels && e.isHero;
      const filtered = onlyMissing && !panel;
      const row = this.allyAbilityRow(u, e.typeId);
      specs.push({
        x: this.bodyX(e, u),
        y: this.bodyY(e, u),
        // The unit's drawn base — for air units, their altitude, and for a body riding a
        // carrier (Cyclone) the height it has been carried up to…
        z: this.standZ(e, u.x, u.y) + e.moveHeight + (e.ride ? e.ride.off[2] : 0),
        // …and the bar floats at the top of its MODEL's Stand extents, scaled with the body
        // (render/modelExtents.ts — how the game places it, and it does not move with the clip).
        top: this.barTopOf(e),
        selRadius: e.selRadius,
        selScale: e.selRadius / SEL_RADIUS_PER_SCALE,
        hpFrac: u.maxHp > 0 ? Math.max(0, Math.min(1, u.hp / u.maxHp)) : 0,
        hpShown: !filtered || hpMissing,
        manaFrac: u.maxMana > 0 ? Math.max(0, Math.min(1, u.mana / u.maxMana)) : null,
        manaShown: !filtered || manaMissing,
        // Read the LIVE level from the sim unit (u.level) — e.level is the spawn-time
        // level and doesn't track level-ups.
        level: panel && u.level > 0 ? u.level : null,
        isHero: e.isHero,
        // Who is INSIDE it — the Orc Burrow's peons and the Entangled Gold Mine's wisps. WC3
        // shows the hold as a row of slots under the health bar, and only while something is
        // in there: an empty burrow floats an ordinary bar like any other building. The slot
        // count is the hold's own capacity (`Abun`/`Aenc` Data — SimUnit.garrisonCap), so the
        // mine gets five and a burrow gets what its row says — and what fills it is SEATS taken
        // (a Demolisher two, a Siege Engine four), as the hold itself counts.
        garrison: u.garrisonCap > 0 && u.garrison.length > 0
          ? { filled: Math.min(u.garrisonCap, u.garrison.reduce((n, pid) => n + (this.simView.units.get(pid)?.cargoSize ?? 1), 0)), slots: u.garrisonCap }
          : null,
        // What the BODY is wearing this frame, so a Team Colored bar matches the unit it
        // floats over — the Ally Color Mode and any `SetUnitColor`/`SetPlayerColor` included,
        // because `unitColor` is the one call the model's own tint goes through too. A
        // neutral has no slot at all, and the two neutral PLAYERS are told apart there:
        // -1 Neutral Hostile, -2 Neutral Passive (see BarSpec.colorSlot).
        colorSlot: this.guised(u) ? -2 // a Mechanical Critter wears Neutral Passive's bar to the enemy
          : u.owner < 0
          ? (u.neutralPassive ? -2 : -1)
          : this.unitColor(u.owner, e.colorOverride),
        // …and what an ALLY's hero has to hand. Nothing for anything else, which is almost
        // every bar on the field.
        abilities: row?.list ?? null,
        abilitySig: row?.sig ?? "",
      });
      if (this.lerpOn) e.barSpec = specs[specs.length - 1]; // moved with its body (interpolate)
    }
    this.barSpecs = specs;
    this.overlays.syncBars(specs);
  }

  /**
   * The worker count floated over every gold mine this side is working — `5/5` across an
   * Entangled or a Haunted Gold Mine, `3` across a classic one with three Peasants on it.
   *
   * Three rules, and each is a rule the bars already follow. It is a reading of YOUR side's
   * economy: only the local player's and their allies' workers are counted (`readsSideOf` —
   * a watcher reads everybody's), and a crewed mine of the enemy's floats nothing, not even
   * the denominator, because how full their mine is is what scouting is for. It needs EYES:
   * a mine in the fog floats none (as its hover and its left click do: `mineSeenAt`), though with a worker of yours on it you have them. And on a client it is the
   * authority's answer (`MineSnapshot.crew`, computed per recipient by the same
   * `mineCrewFor`), because the harvest targets it is counted from were never sent.
   *
   * The label is drawn in the tooltip's dress (worldOverlays.ts `CrewLabel`), which is how
   * the game prints it.
   */
  private updateMineCrews(): void {
    const specs: CrewLabelSpec[] = [];
    if (this.interfaceShown) {
      for (const m of this.sim.mines.values()) {
        if (m.gold <= 0) {
          this.crewedMines.delete(m.id); // a dry mine has no crew to be short of
          continue;
        }
        if (this.local.fogBlocksAt(m)) continue; // a live reading needs eyes on the mine
        let crew = this.snapshot.active ? this.snapshot.mineCrew(m.id) : this.sim.mineCrewFor(m, this.crewSide);
        // A classic mine whose last worker has been pulled off it answers null (it counts only
        // workers still ON the mine — SimWorld.mineCrewFor), and a label that simply vanished
        // there would never read `0/5`, the one reading that says the crew is gone rather than
        // that nobody ever mined here. So a mine this side HAS crewed keeps its denominator.
        if (crew) this.crewedMines.set(m.id, crew.cap);
        else if (this.crewedMines.has(m.id)) crew = { count: 0, cap: this.crewedMines.get(m.id)! };
        if (!crew) continue;
        specs.push({
          x: m.x,
          y: m.y,
          z: this.heightAt(m.x, m.y),
          radius: m.radius,
          text: crew.cap > 0 ? `${crew.count}/${crew.cap}` : String(crew.count),
          full: crew.cap > 0 && crew.count >= crew.cap,
          over: crew.cap > 0 && crew.count > crew.cap,
        });
      }
    }
    this.overlays.syncCrewLabels(specs);
  }

  /** Mines this side has had a crew on, and that crew's cap — so a mine whose last worker has
   *  left reads `0/5` rather than nothing (see updateMineCrews). */
  private readonly crewedMines = new Map<number, number>();

  /** `readsSideOf`, as the predicate `mineCrewFor` takes — one closure, not one per frame. */
  private readonly crewSide = (owner: number): boolean => this.readsSideOf(owner);

  /**
   * The discreet row of spell icons floated over an ALLIED hero's health bar, or null.
   *
   * WC3 itself draws no such row — the original tells you nothing about an ally's spellbook —
   * so this is OpenWar3's, and the three rules it follows are chosen to keep it from becoming
   * a second command card:
   *
   *  • **Only an ally's, and only a hero's.** Your own hero's spells are already on your
   *    command card the moment you click it, and an enemy's are not yours to read: a row over
   *    a hostile Blademaster would hand you his cooldowns, which no amount of scouting does in
   *    the original. Everything already visible-gated by the caller (a bar is a LIVE reading —
   *    a hero the fog has swallowed has neither bar nor row).
   *  • **Learned spells only.** A hero carries every one of its four rows from birth at rank 0
   *    (`buildAbilitiesFor` — `heroAbilities` come in unlearned), and rank 0 is "not picked".
   *    Its INNATE abilities are not spells at all — a hero's `abilList` is Inventory and kin —
   *    so the row is what the LEARN PAGE is: the type's own `heroAbilList` (`SimWorld.learnable`).
   *    The `hero=1` column of AbilityData.slk says the same thing in the stock table and is
   *    still honoured (a hero spell a script ADDED is in no type's list), but it cannot be the
   *    only test — it is an editor column the game never needs, so a map optimizer drops it
   *    whole: DotA 6.77b ships 5606 ability rows and not one `hero` cell, and no hero on that
   *    map wore a row at all.
   *  • **Why it can't be cast is drawn as the CARD draws it.** The two facts are the two the
   *    command card already shows, so the row shows them the same way and the player learns
   *    one language: a cooldown is the clockwise wedge with its seconds printed in it, and
   *    "short of mana" is the deep blue wash (`CommandCardIcon.setColor`). Neither is a greyed
   *    DIS* twin — that art means "unavailable", which is a different word, and it can say
   *    neither how long is left nor which of the two is the matter.
   */
  private allyAbilityRow(u: RenderUnit, typeId: string): { list: BarAbility[]; sig: string } | null {
    const icon = this.iconUrl;
    if (!icon || !u.isHero) return null;
    // Neutral heroes (a Tavern's, a creep camp's) are nobody's ally; your own is on your card.
    if (u.owner < 0 || u.owner === this.localPlayer || !this.localAlly(u.owner)) return null;
    const learnable = this.registry.get(typeId)?.heroAbilities;
    let list: BarAbility[] | null = null;
    let sig = "";
    for (const ab of u.abilities) {
      if (ab.level < 1) continue; // never picked — the row shows nothing at all for it
      const def = this.abilities.get(ab.id);
      if (!def || !def.icon || !(def.isHero || learnable?.includes(ab.id))) continue;
      const lvl = def.levelData[Math.min(ab.level, def.levelData.length) - 1];
      // The two things that stop a press, and the only two the row draws: the clock, and the
      // mana this RANK costs (a rank 3 Blizzard is not a rank 1 one). Read exactly as the
      // command card reads them (mapViewer pushAbilityButtons), the FRACTION included — a
      // sweep needs the rank's own `cooldown` to know how much of itself is still to run.
      const onCd = ab.cooldownLeft > 0;
      const noMana = lvl !== undefined && u.mana < lvl.cost;
      (list ??= []).push({
        icon: icon(def.icon),
        level: ab.level,
        cooldownLeft: onCd ? ab.cooldownLeft : 0,
        cooldownFrac: onCd && lvl !== undefined && lvl.cooldown > 0
          ? Math.max(0, Math.min(1, ab.cooldownLeft / lvl.cooldown))
          : 0,
        noMana,
      });
      // Short, and built from the ID rather than from the icon: see BarSpec.abilitySig. The
      // cooldown is NOT in it — it has its own per-frame pass in the overlay.
      sig += `${ab.id}${ab.level}${noMana ? "-" : "+"},`;
    }
    return list ? { list, sig } : null;
  }

  /** What the hover slab should say for whatever the cursor is over — the ordered,
   *  coloured lines plus the world point to float them above — or null when nothing
   *  hovered warrants a tooltip. The WC3 rules (verified against the real client's
   *  mouseover shots):
   *    • another player's unit → the owner's name (red enemy / gold ally); a hero
   *      adds its given name + "Level N". A slot NOBODY is in has no owner line: Test of
   *      Balance gives most of its monsters to Player(21..23), which its w3i never lists, and
   *      the original names no one over them ("the unit of "Empty" player then it doesn't show
   *      you name of the player", Hive Workshop 290932).
   *    • your own unit → nothing, UNLESS it's a hero: its name alone, no level (the
   *      developer's call; the level is on its hero icon and the info panel).
   *    • a neutral-hostile creep → its name + "Level N".
   *    • a neutral-passive prop (shop, critter, neutral building) → its name only.
   *    • a gold mine → "Gold Mine" + "Gold: N"; a ground item → its name. */
  private computeHoverTip(): { x: number; y: number; z: number; radius: number; top?: number; lines: HoverLine[] } | null {
    // Read, never retyped (docs/tooltips.md): `GlobalStrings.fdf` INFOPANEL_LEVEL "Level %u" and
    // `InfoPanelStrings.fdf` COLON_GOLD "Gold:" — the info panel's own two strings (hud.ts).
    const levelLine = (n: number): string => (this.uiString?.("INFOPANEL_LEVEL", "Level %u") ?? "Level %u").replace("%u", String(n));
    const goldLine = (n: number): string => `${this.uiString?.("COLON_GOLD", "Gold:") ?? "Gold:"} ${n}`;
    if (this.hovered !== null) {
      // The slab floats over the unit, so it reads the same record the model does.
      const u = this.frameUnit(this.hovered);
      const e = this.byId.get(this.hovered);
      if (!u || !e || e.hidden || this.drawnFromMemory(this.hovered)) return null;
      const lines: HoverLine[] = [];
      // A Haunted or Entangled Gold Mine is the gold mine now — the rock under it is no longer
      // a thing the cursor can find (minePickAt) — so its slab carries the mine's "Gold: N".
      const gold = this.coverGold(this.hovered);
      const guised = this.guised(u); // a Mechanical Critter, to the enemy: a critter, name only
      if (u.owner < 0 || guised) {
        // Neutral. A passive prop is name only; a hostile creep also shows its level.
        lines.push({ text: e.name, color: HOVER_TEXT });
        if (!u.neutralPassive && !guised) {
          const lvl = u.isHero ? u.level : (this.registry.get(e.typeId)?.level ?? 0);
          if (lvl > 0) lines.push({ text: levelLine(lvl), color: HOVER_TEXT });
        }
      } else if (u.owner === this.localPlayer) {
        // Your own units wear no owner line; only a hero (its name) and a covered gold
        // mine (name + gold) are worth a slab.
        if (!u.isHero && gold === null) return null;
        lines.push({ text: u.properName || e.name, color: HOVER_TEXT });
      } else {
        // Another player's unit: the owner's name, coloured by diplomacy to us — GREEN when it
        // has shared control of its units with us (issue #397). Only a slot somebody is IN has a
        // name here (`playerNames` is the match's seats), and an empty one draws no owner line.
        const shared = this.controls(this.hovered);
        const ally = this.localAlly(u.owner);
        if (this.playerNames.has(u.owner)) {
          lines.push({ text: this.playerLabel(u.owner), color: shared ? HOVER_OWNER_SHARED : ally ? HOVER_OWNER_ALLY : HOVER_OWNER_ENEMY });
        }
        if (u.isHero) {
          // A hero we command is named by its CLASS ("Blademaster"), not its given name — the
          // developer's call (issue #397): the given name is on the info panel's title.
          lines.push({ text: shared ? e.name : u.properName || e.name, color: HOVER_TEXT });
          lines.push({ text: levelLine(u.level), color: HOVER_TEXT });
        }
      }
      if (gold !== null) lines.push({ text: goldLine(gold), color: HOVER_TEXT });
      if (!lines.length) return null;
      return { x: u.x, y: u.y, z: this.standZ(e, u.x, u.y) + e.moveHeight, radius: e.selRadius, top: this.barTopOf(e), lines };
    }
    if (this.hoveredMine !== null) {
      const m = this.sim.mines.get(this.hoveredMine);
      if (!m || this.local.fogBlocksAt(m)) return null;
      const name = this.registry.get("ngol")?.name || "Gold Mine";
      return {
        x: m.x, y: m.y, z: this.heightAt(m.x, m.y), radius: 64,
        lines: [{ text: name, color: HOVER_TEXT }, { text: goldLine(m.gold), color: HOVER_TEXT }],
      };
    }
    if (this.hoveredItem !== null) {
      const it = this.sim.items.get(this.hoveredItem);
      if (!it || this.fogBlocksItem(it)) return null;
      const name = this.items.get(it.itemId)?.name || it.itemId;
      return { x: it.x, y: it.y, z: this.heightAt(it.x, it.y), radius: 32, lines: [{ text: name, color: HOVER_TEXT }] };
    }
    return null;
  }

  private dpr(): number {
    return this.host.canvas.width / this.host.canvas.clientWidth || 1;
  }
}

// Flight altitude = the unit's real UnitData `moveheight` (Movement - Height),
// verified against the real game data: 240 for most fliers, 280 (Gryphon/Chimaera),
// 325 (Dragons), 150 (Gargoyle); hover units (Abomination/Lich/Ghost) sit at
// 30–50. No fudge — this is the authentic Z the game floats each unit at.
function lift(moveHeight: number): number {
  return moveHeight > 0 ? moveHeight : 0;
}

/**
 * A unit type's "Art - Tinting Color" (UnitUI red/green/blue) as an RGBA base colour, or
 * `undefined` for an untinted type.
 *
 * `undefined` is not the same as white here: an Entry with no `baseColor` makes applyFogTint
 * sample the instance's own colour the first time it fogs it, which is the behaviour every
 * untinted unit has always had. Only a type that actually states a tint states one.
 */
function tintColor(def: UnitDef): Float32Array | undefined {
  const [r, g, b] = def.tint;
  return r === 1 && g === 1 && b === 1 ? undefined : new Float32Array([r, g, b, 1]);
}

// How far along a tier upgrade is, 0..1 — the playhead of the target's Birth clip while the
// building rises into its next form. A job with no recorded build time (a debug fast-build,
// a job restored without one) reads as finished rather than NaN.
function upgradeProgress(job: RenderBuildJob): number {
  if (!(job.buildTime > 0)) return 1;
  return Math.min(1, Math.max(0, 1 - job.timeLeft / job.buildTime));
}

/** A rising building's drawn progress: from where it was to the newest it was told, over the time
 *  the last two tellings were apart. `key` is what is rising: "" the building itself, else the tier it becomes. */
interface Rise {
  key: string;
  from: number;
  to: number;
  shown: number;
  t: number;
  span: number;
}
/** The longest a rise is glided over (seconds): past it the clock had stopped — a builder who walked
 *  off, a connection that stalled — and the building carries on from where it stands. Ours. */
const RISE_SPAN = 0.25;

/** One drawn frame of `dt` seconds of a rise that now stands at `to`. The progress is only told 20
 *  times a second (game/simRate.ts), and drawn as told a Birth clip moved at 20 frames a second. */
export function glideRise(r: Rise | undefined, key: string, to: number, dt: number): Rise {
  // Begun, begun again, or put back (a script's progress): there is nothing to glide from.
  if (!r || r.key !== key || to < r.to) return { key, from: to, to, shown: to, t: 0, span: 0 };
  r.t += dt;
  r.shown = r.span > 0 ? r.from + (r.to - r.from) * Math.min(1, r.t / r.span) : r.to;
  if (to > r.to) {
    r.from = r.shown;
    r.to = to;
    r.span = Math.min(RISE_SPAN, r.t);
    r.t = 0;
  }
  return r;
}

// A unit's weapon from its registry stats; null when it can't attack.
// Quaternion for a rotation `angle` about +Z, written into `out`.
/** The per-frame placement switch (placeInstance). On, unless a live A/B turns it off to go back
 *  to `setLocation` + `setRotation` — it changes what drawing a unit COSTS and never where it is
 *  drawn (docs/perf-research.md). */
export const PlaceInstance = { skipUnchanged: true };

/** The kept floor height (Entry.floorZ). On, unless a live A/B turns it off to sample the floor
 *  under every unit every frame again — it changes what placing a unit costs, never where. */
/** How fast a flyer closes on the height the trees under it ask for, per second. Ours. */
const FLY_OVER_CATCH = 5;

export const FloorCache = { enabled: true };

/** How far from drawn ground a unit may stand and still be asked for a status bar
 *  (RtsController.groundSeen). OURS: a bar floats over its unit, so a flyer whose ground point
 *  is just under the bottom edge still has its bar on screen — 350 units of fly height lean
 *  about 250 up the screen at the game camera's pitch — and the camera may have panned since
 *  the cull was taken. The cull's own blocks are 1024 wide on top of this. */
const BAR_GROUND_PAD = 768;

/**
 * Put a unit's model at `loc`, turned to `quat` — the placement syncEntries makes for every unit
 * every frame.
 *
 * It was `setLocation` then `setRotation`, and in mdx-m3-viewer each of those runs the whole of
 * `recalculateTransformation`: a matrix compose, the same recursion into every instance attached
 * to this one (buff art, a carried flag) and a re-file in the scene grid. So every unit paid it
 * TWICE a frame, and a building or a unit standing still paid it for a transform that had not
 * changed at all.
 *
 * Both halves are exact. ONE `setTransformation` ends in the same state as the two calls: the
 * rotation moves neither a root instance's world location nor its world scale, which are all the
 * grid re-file reads, so the first call's re-file already put it where the second would. And an
 * UNCHANGED transform recalculates to exactly what is there: everything the recalculation writes
 * is a function of the local location, rotation and scale (a unit's instance has no parent), and
 * every writer of those in the viewer and in our code goes through a setter that recalculates —
 * so "the local vectors hold these numbers" means "the matrices were computed from them". The
 * compare is Float32 against Float32, the precision the vectors are stored in, so a value that
 * rounds to what is stored is what the setter would have stored.
 */
function placeInstance(inst: Instance, loc: Float32Array, quat: Float32Array): void {
  const l = inst.localLocation, r = inst.localRotation, sc = inst.localScale;
  // An instance with instances parented to IT is recalculated in full whatever happened: the
  // recursion into them raises their `forced` too. (A unit's buff art and attachments hang off
  // its BONES, so in practice this is nobody — none in a 287-unit fight.)
  if (!inst.setTransformation || !sc || !PlaceInstance.skipUnchanged || inst.children?.length) {
    inst.setLocation(loc);
    inst.setRotation(quat);
    return;
  }
  if (l[0] === loc[0] && l[1] === loc[1] && l[2] === loc[2] &&
      r[0] === quat[0] && r[1] === quat[1] && r[2] === quat[2] && r[3] === quat[3]) {
    // …but the recalculation had a SIDE EFFECT that is not a transform, and it has to be kept:
    // the viewer's override raises `forced`, so every unit re-sampled every animation channel
    // every frame. Leaving a still unit unforced is NOT the same picture — at the end of one of
    // the patch's cross-fades, a channel the new clip holds constant keeps the last BLENDED
    // value unless a forced pass rewrites it (measured: 1.2 units on a Priest's root, 8 in world
    // space; see docs/perf-research.md row 14). The recalculation is skipped; the flag is not.
    inst.forced = true;
    return;
  }
  inst.setTransformation(loc, quat, sc);
}

function setZQuat(out: Float32Array, angle: number): void {
  const half = angle / 2;
  out[0] = 0;
  out[1] = 0;
  out[2] = Math.sin(half);
  out[3] = Math.cos(half);
}

// The facing in a body's quaternion, leaning or not (render/slopeLean.ts).
function quatToZ(q: Float32Array): number {
  return Math.atan2(2 * (q[3] * q[2] + q[0] * q[1]), 1 - 2 * (q[1] * q[1] + q[2] * q[2]));
}

/** The weapon-target class a destructible def carries (see destructibleUnitDef): the
 *  `targ:<targType>` marker it stores in `classification`, which is the one field a UnitDef has
 *  spare for something no unit SLK column describes. "" for an ordinary unit. */
function destructibleTargetKey(def: UnitDef): string {
  const tag = def.classification.find((c) => c.startsWith("targ:"));
  return tag ? tag.slice(5) : "";
}
