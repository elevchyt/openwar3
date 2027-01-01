// In-game HUD (plan §10.1b — reference screenshot 2026-07-02). Structurally
// faithful DOM shell: top bar (menu buttons, clock, resources + upkeep) and the
// bottom console (minimap, portrait/info, inventory, command card). Skinned
// with CSS placeholders; real BLP icons and the map's own minimap image are
// used when available (asset-resolver philosophy: authentic when present).

import { ArmorType, AttackType, PrimaryAttribute } from "../data/enums";
import {
  ALLY_DOT_COLOR, armorDamageReduction, attackSpeedRung, campMarker, ENEMY_DOT_COLOR, gameNum, INFO_PANEL, moveSpeedRung,
  NEUTRAL_DOT_COLOR, SELF_DOT_COLOR, upkeepBandIndex, upkeepBands,
} from "../data/gameplayConstants";
import type { AbilityDef } from "../data/abilities";
import type { MinimapPing } from "../jass/runtime";
import { escapeHtml, wc3StripMarkup, wc3ToHtml } from "./wc3Text";
import { DevToolsDrawer } from "./devTools";

import { CHAT_MAX_LENGTH, sanitizeChat, type ChatTarget } from "../game/chat";
import type { CheatKind, HeroBarEntry } from "../game/rts";
import type { ConcedeReading } from "../ai/plus";
import { allyButtonSkin, type AllyColorMode } from "../game/allyColor";
import type { MinimapDot, MinimapGlyph } from "../game/minimapView";
import { CAMP_FILES, CAMP_MODELS, CAMP_SIDE, campBeside, campSvg, MarkerSprites, ownMarker } from "./minimapMarkers";
import { CONSOLE_BAND_H, type ConsoleResources } from "./consoleUi";
import { stockRect, type StockLayout, type StockPlacement, type StockText, type StockWidget, type SystemColumn } from "../jass/index";
import { VoiceHud, type VoiceEntry } from "./voiceHud";
import { UI_HEIGHT, UI_WIDTH } from "./fdf/layout";
import { MinimapModel } from "./minimapModel";
import { gamepadPaired, isHovered } from "./gamepad";
import { setGameTip } from "./gameTip";
import { HERO_LEVEL_FX_OVERHANG, HeroLevelFx } from "./heroLevelFx";
import { MODAL_FX_OVERHANG, ModalButtonFx } from "./modalButtonFx";
import { QuestButtonFx } from "./questButtonFx";
import { anyModalOpen, glueModalOpen } from "./modal";
import { ObserverHud, OBS, clock as matchClockText, type ObserverSeat } from "./observerHud";
import { REPLAY_SPEEDS } from "./replayPanel";
import { clickBeforeTouch, touchControlsOn } from "./touchControls";
import { perfLog } from "../dev/perfLog";
import { mobilePerf, perfFlag } from "../render/mobilePerf";
import { ARMY_ICON, CHAT_ICON, LEFT_CLICK_ICON, RIGHT_CLICK_ICON, TOWN_ICON } from "./touchIcons";
import { matchHost } from "./gamepad";

/** "Select Unit"'s own button (`Units\NeutralAbilityFunc.txt`), the touch layer's Army face. */
import { chordLabel, generalBindings, isStockChord, rekeyed } from "../data/generalBinds";
import { DOUBLE_TAP_MS, gridCommandKey, gridCommandSlot, gridHotkeys, gridInventoryKey, gridInventorySlot, hotkeyMode, hotkeysOnButtons } from "../data/hotkeys";
import { runningSweep, SweepClock } from "./cooldownSweep";
import { hudScale, onHudLayoutChange } from "./hudLayout";
import { TEAM_COLORS } from "../vfs/derivedArt";

/** Which upkeep band a food count falls in: 0 none, 1 low, 2 high — at the bands of this match
 *  (gameplayConstants `upkeepBands`: the edition's, or the map's war3mapMisc.txt). Shared with
 *  the message the game prints when a player crosses one (`Upkeeplevel`, see
 *  MapViewerScene.noteUpkeep) so the label and the line can never disagree. */
export function upkeepBand(foodUsed: number): 0 | 1 | 2 {
  return Math.min(2, upkeepBandIndex(foodUsed)) as 0 | 1 | 2;
}

/** The resource bar's four readouts, as `ConsoleUi` reports a hover over one. */
export type ResourceKind = "gold" | "lumber" | "supply" | "upkeep";

/** GlobalStrings' printf: `%d` and `%s` in order, `%%` a literal percent. */
function printf(fmt: string, args: Array<string | number>): string {
  let i = 0;
  return fmt.replace(/%%|%[sd]/g, (m) => (m === "%%" ? "%" : String(args[i++] ?? "")));
}

/** The day/night clock as `TIME_OF_DAY_TOOLTIP`'s `%s` prints it: game hours as `H:MM`, the hour
 *  unpadded and the minutes padded ("8:18" on the real 1.30.4 client, issue #245). */
export function clockText(hour: number): string {
  const total = Math.floor((((hour % 24) + 24) % 24) * 60);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** The band's label, as the resource bar prints it: `UPKEEP_NONE`/`_LOW`/`_HIGH`, which carry
 *  their OWN colour (GlobalStrings.fdf 1025-1027 — green, yellow, red), read by key so a map's
 *  war3mapSkin.txt can rename them (Test of Balance: Balanced / Average / Not Balanced). The
 *  fallbacks are the file's own text, for a HUD with no install behind it. */
export const UPKEEP_KEY = ["UPKEEP_NONE", "UPKEEP_LOW", "UPKEEP_HIGH"] as const;
const UPKEEP_FALLBACK = ["|Cff00ff00No Upkeep", "|Cffffff00Low Upkeep", "|Cffff0000High Upkeep"] as const;

export type OrderMode = "move" | "attack" | null;

/** One command-card button (order, build, or train). */
export interface CommandButton {
  id: string; // "move" | "stop" | "attack" | "build" | "cancel" | "build:htow" | "train:hfoo"
  icon: string | null; // data URL
  /** The art to draw INSTEAD of `icon` while the button is `disabled` — the icon's own
   *  `CommandButtonsDisabled\DIS*` twin (see MapViewerScene.disabledArt). It is a different
   *  texture, not a filter: the twin is drawn desaturated AND with the gold button frame
   *  removed, which is how the original says "you can't press this". Only set when the
   *  button is unavailable, and null when the icon ships no twin — the button then falls
   *  back to desaturating the live art. */
  disabledIcon?: string | null;
  name: string;
  hotkey: string;
  /** The tooltip TITLE as the game itself writes it (UnitStrings/AbilityStrings
   *  `Tip`), WC3 markup intact: "Train |cffffcc00P|reasant". Absent for the
   *  hand-written orders (Move/Stop/…), which fall back to name + hotkey. */
  tip?: string;
  desc: string; // tooltip body (Ubertip), WC3 markup intact
  gold: number;
  lumber: number;
  food: number;
  mana?: number; // spell mana cost — shown on the cost row with the game's mana icon
  col: number; // 0–3
  row: number; // 0–2
  /** What this button reaches with, for "Show range indicators" (game/rangeIndicator.ts): the
   *  ability and the rank it shows, or the weapon of an Attack. Absent on any other button. */
  ranged?: { def: AbilityDef; rank: number } | { attack: "attack" | "attackground" };
  /** UNAVAILABLE the way WC3 means it: a prerequisite isn't there (no Barracks yet,
   *  three Heroes already, the Hero level the next rank wants), so the engine swaps
   *  in the icon's desaturated `DISBTN*` art and the button stops being a button —
   *  no click, no hotkey, no click sound. Nothing is said out loud either, because
   *  Units\commandstrings.txt [Errors] has no line for "requirements not met": the
   *  yellow "Requires: …" in the tooltip is the whole explanation.
   *
   *  A PRICE is deliberately NOT this — see `cantAfford`. */
  disabled: boolean;
  /** A FULL button you just can't pay for this second (gold, lumber, food, mana, an empty
   *  shelf, no patron in range). It looks exactly like one you can afford, because that is
   *  what it is: the thing is unlocked and the button is live. WC3 takes the click and
   *  answers it with the refusal every player knows — "Not enough gold." in the worker's
   *  own voice, which is an [Errors] line precisely BECAUSE the button stays live. The
   *  price is shown where a price belongs: the tooltip reddens the number you're short of.
   *
   *  So this draws nothing, and it must never eat the press. Grey art means UNAVAILABLE
   *  (`disabled`), and saying that about a Barracks you're 40 gold from is just wrong. */
  cantAfford?: boolean;
  /** A shop's ware with no customer at the counter: drawn in the greyed art like an unavailable one,
   *  yet live, key and count and all, because its click is answered ("A valid patron must be nearby."). */
  noPatron?: boolean;
  /** The one price WC3 DOES draw: a spell whose mana cost is above the caster's current
   *  mana. The engine multiplies the icon by a deep blue (Warsmash reads the same tint off
   *  the original: `CommandCardIcon.setColor(0.3, 0.5, 1, 1)` when `mana < manaCost`), so
   *  the whole card tells you at a glance which spells are out of reach. It is a TINT on
   *  the art, not the greyed DIS* swap — the spell is learned and ready, it just isn't
   *  paid for.
   *
   *  The button stays live: the click still earns "Not enough mana." out loud. What it no
   *  longer does is arm a target (see RTS.armCast) — WC3 refuses at the press, so you
   *  never pick a target for a cast that can't happen (issue #110). */
  noMana?: boolean;
  /** A passive ability (Critical Strike, an aura): an INDICATOR that the unit has
   *  the thing, not an order. It shows in full colour — it is working right now —
   *  but it takes no press at all: no sink, no click sound, no hotkey. Learning one
   *  is a different button on the learn page, and that one is pressable. */
  passive?: boolean;
  /** Pressing it plays NO click: a skill on the hero's learn page that cannot be learned now
   *  (the developer's rule). Every other greyed button still clicks — see commandClick — and
   *  a `passive` one never does. */
  silent?: boolean;
  /** THE current command of the selected unit — the one button wearing the green
   *  active border. At most one button in a card ever has this set. */
  active: boolean;
  /** The button is STANDING ON, and wears WC3's `UI-ModalButtonOn.mdx` sparkle to say so
   *  (see ui/modalButtonFx.ts). Two things say it in the original and they share the model:
   *  an autocast toggled on — a persistent setting, not the current order, which is why it
   *  can never be `active` — and a hero's learn-skill button with a point left to spend. */
  modal?: boolean;
  /** What a RIGHT-click on this button runs instead of `id`. An autocastable ability is the
   *  one button in WC3 that answers to both buttons: left casts it now, right flips whether
   *  the unit casts it by itself (issue #106). Absent on everything else. */
  altId?: string;
  cooldown?: number; // how long the ability goes down for, seconds (0/undefined = none) — the tooltip's corner
  cooldownLeft?: number; // seconds remaining on the ability's cooldown (0/undefined = ready)
  cooldownFrac?: number; // remaining fraction 0..1 (drives the radial sweep)
  count?: number; // corner badge (0/undefined = none) — e.g. a hero's unspent skill points
}

/** One hero inventory slot (null = empty). */
export interface HudInvSlot {
  icon: string | null; // data URL
  name: string;
  desc: string;
  charges: number; // remaining charges (0 = no badge)
  cooldownLeft: number; // seconds remaining (0 = ready)
  cooldownFrac: number; // remaining fraction 0..1 (radial sweep)
  usable: boolean; // has an active effect (potion/scroll) vs a passive stat item
  /** `ItemData` **ipaw** — a shop will buy it back, so the tooltip carries the game's grey
   *  "Drop item on shop to sell" line. A quest item or a campaign artifact does not. */
  pawnable: boolean;
  /** What a shop pays for it (`PawnItemRate` of its price) — the tooltip's gold/lumber row. */
  sellGold: number;
  sellLumber: number;
  /** The carrier is stunned or asleep: the pocket is unavailable and `icon` is already the
   *  DIS* twin (the same texture swap the command card makes). Nothing in it may be pressed,
   *  dragged or moved until the carrier can act again. */
  disabled: boolean;
  /** A pocket to LOOK at: a shop's patron's (the unit of ours that takes delivery there) while
   *  the SHOP is selected, or somebody else's hero's — an ally's or an enemy's. Always
   *  `disabled` as well, and the pocket takes no press, drag or move. The tooltip is the
   *  item's name and, for a foreign hero's, its description (`desc`; a patron's is empty) —
   *  never a hotkey, a price or a use hint, which are all things only the carrier's owner
   *  can act on. */
  patronView?: boolean;
}

export interface HudSelection {
  id: number;
  name: string;
  /** The model the portrait busts; "" for a unit with none (an invisible dummy) — no bust. */
  model?: string;
  hp: number;
  maxHp: number;
  mana: number;
  maxMana: number;
  armor: number; // base armour
  armorBonus: number; // green "+N" from buffs/auras
  invulnerable: boolean; // immune to damage — shows red "Invulnerable" under the armour value (issue #26)
  damageMin: number; // base damage range
  damageMax: number;
  damageBonus: number; // green "+N" attack damage
  attackType: AttackType;
  armorType: ArmorType;
  attackUpgrade: number; // level of the owner's melee/ranged research; NEGATIVE = none reaches this unit
  armorUpgrade: number; // level of the owner's armour research; NEGATIVE = none reaches this unit
  attackUpgradeName: string; // that research's name at the owner's level ("" = none) — the slab's "Upgrade:" line
  armorUpgradeName: string;
  /** A CASTER's rank (Initiate / Adept / Master), null for everything else: the owner's training
   *  level, the card's art, the rank's name, the research's, and the spells it has so far. */
  rank: { level: number; art: string; name: string; upgrade: string; spells: string } | null;
  armorTotal: number; // live armour, UNROUNDED — the Armor slab's "Damage Reduction"
  attackRange: number; // live weapon reach — "Range: Melee" at MeleeRangeMax or less
  attackCooldown: number; // live seconds between swings — the "Speed:" rung
  moveSpeed: number; // live move speed — the "Move Speed:" rung (0 = never moves: no line)
  isHero: boolean;
  properName: string; // hero's given name ("Painkiller"); "" for non-heroes
  level: number;
  xp: number; // hero current experience
  xpThis: number; // XP threshold for the current level
  xpNext: number; // XP threshold for the next level
  xpShown: boolean; // this viewer may read the hero's experience (never an enemy's)
  skillPoints: number; // unspent hero skill points
  strength: number; // base attribute (without item bonus)
  agility: number;
  intelligence: number;
  strengthBonus: number; // item contribution (green "+N" / red "-N")
  agilityBonus: number;
  intelligenceBonus: number;
  primaryAttr: PrimaryAttribute;
  carryGold: number;
  carryLumber: number;
  isBuilding: boolean;
  underConstruction: boolean;
  buildProgress: number; // 0..1
  trainProgress: number; // 0..1 (unit currently training)
  secondsLeft: number; // seconds left on the active job (for the progress label)
  queueLength: number;
  soleJob: boolean; // a building's only job (a Sacrificial Pit's Shade): no numbered queue slots
  queueOwned: boolean; // the local player's own queue (an ally's is shown, not cancellable)
  /** A team-mate's building: its owner's name, bank and food, drawn where a hero's
   *  attributes go and INSTEAD of the queue (`SimpleInfoPanelIconAlly`). Null/absent otherwise. */
  ally?: { name: string; gold: number; lumber: number; foodUsed: number; foodMax: number } | null;
  /** The queue, head first: each job's icon, name and `BuildJob` kind (unit / research /
   *  upgrade / revive — which verb the observer's readout words it with). */
  queue: Array<{ icon: string; name: string; kind: string; desc: string }>;
  icon: string; // the selected thing's own command icon (BLP path)
  builderId: number; // the worker hidden INSIDE this structure while it goes up (0 = none)
  builderIcon: string; // that worker's icon (BLP path) — the button under the building's icon
  isMine: boolean; // selected gold mine
  /** Gold left in the selected mine — the mine itself (`isMine`), or the one an Entangled /
   *  Haunted Gold Mine stands on. -1 for anything that holds no mine. */
  goldRemaining: number;
  isItem: boolean; // selected ground item (show name + description instead of stats)
  description: string; // item description (shown when isItem)
  isSummon: boolean; // temporary summon — show the "Summoned Unit" timer bar
  summonLabel: string; // the bar's words: "Summoned Unit", or the raising ability's name ("Animate Dead")
  summonSecondsLeft: number; // seconds until it expires
  summonFrac: number; // remaining fraction of its lifetime (bar fill)
  /** A unit standing in a TIMED ALTERNATE FORM wears the same expiry bar, because it is the
   *  same fact about it: a clock is running and it will not be this when the clock stops. Call
   *  to Arms is the melee case — `[Amil]` HeroDur1 = 40 seconds of Militia — and Chemical Rage
   *  and Metamorphosis are the two hero ones. Empty label = no bar; it names what the unit
   *  currently IS ("Militia"), which is what the clock is counting down. */
  timedFormLabel: string;
  timedFormSecondsLeft: number;
  timedFormFrac: number;
  /** A HEXED (or Polymorphed) unit wears it too, and is the one case that OUTRANKS the hero
   *  bar — see the branch below. "" = not hexed; the label names the state ("Hexed",
   *  "Polymorphed"). */
  hexLabel: string;
  hexSecondsLeft: number;
  hexFrac: number;
  /** Active auras/buffs/debuffs, as the info panel's Status row shows them: the BUFF's
   *  own icon, name and tooltip body (`Buffart`/`Bufftip`/`Buffubertip`), and whether it is a
   *  NEGATIVE one (SimBuff.hostile), which titles its tooltip red rather than green. `level` is
   *  the rank it was laid at, 0 for an ability with only one — the slab's "Level:" line. */
  buffs: Array<{ icon: string; name: string; tip: string; hostile: boolean; level: number }>;
  /** Who is ABOARD a cargo hold — a Zeppelin's passengers, a Burrow's peons — for the cargo
   *  panel that replaces the stat lines while anybody is in there (docs/transports.md). Each
   *  entry is one passenger; `size` is the SEATS it takes (a Demolisher spans two slots, the
   *  second drawn dimmed). Empty for everything with nobody inside. */
  cargo: Array<{ simId: number; icon: string; disIcon: string | null; hpFrac: number; size: number; name: string; desc: string }>;
  /** The hold's capacity — how many slots the panel draws (8 for a Zeppelin, 10 for a ship). */
  cargoSlots: number;
  /** The one entry is a Kodo Beast's MEAL (Devour), not a passenger: one centred pocket, washed
   *  red while it is digested, no unload click, and its own name + Ubertip on hover. */
  cargoDevour: boolean;
}

/** One row of the dev drawer's spawn catalogue (HudDriver.spawnCatalog). `group` is the race
 *  for a unit and the item class for an item; `campaign` marks the types a melee game never
 *  has (UnitUI `campaign`, an item's Campaign class). */
export interface SpawnEntry {
  id: string;
  name: string;
  kind: "hero" | "unit" | "building" | "item";
  group: string;
  icon: string;
  campaign: boolean;
  /** A campaign hero's own name ("Uther"), which is what tells its nine Paladins apart. */
  properName?: string;
}

/** An owner the dev drawer can spawn for (HudDriver.spawnOwners). */
export interface SpawnOwner {
  player: number;
  name: string;
  color: string;
  /** The lobby team, 0-based; null for the two neutral players. */
  team: number | null;
  you: boolean;
}

export interface SpawnRequest {
  typeId: string;
  kind: SpawnEntry["kind"];
  owner: number;
  count: number;
  level: number;
  learnAll: boolean;
  at: [number, number] | null;
}

/**
 * Blight on the minimap (issue #212). The minimap's terrain is a PICTURE (war3mapMap.blp, or
 * whatever `BlzChangeMinimapTerrainTex` put there), drawn once by the World Editor — so it cannot
 * know about ground that rots during a match, and the real client paints blight OVER it: a
 * mapmaker who replaced the picture with art of their own still found every blighted patch
 * drawn on top of it, and no edit to the image or the blight texture moved it
 * (hiveworkshop.com/threads/minimap-question.318604). So this is a layer of its own, between
 * the picture and the fog.
 *
 * `corners` is the TERRAIN's blight, corner by corner on the w3e lattice — what the ground is
 * wearing, not what the sim says — which makes it terrain memory for free: mapViewer.syncBlight
 * only repaints a corner the local player can see, so blight grown in the fog appears on the
 * minimap exactly when it appears on the ground ("when scouted"). `version` moves whenever any
 * corner does; `color` is the tileset's own blight texture, averaged.
 */
export interface MinimapBlight {
  version: number;
  columns: number;
  rows: number;
  corners: Uint8Array;
  color: readonly [number, number, number];
  /** The window of TILES the minimap shows (its playable area, `mapBounds`): the first
   *  column and row, and how many of each. The lattice above is the whole terrain grid. */
  tileX: number;
  tileY: number;
  tileCols: number;
  tileRows: number;
}

export interface HudDriver {
  /** `EnableUserControl` — false while a cinematic owns the input (7.24). The console's own
   *  keys stand down with it: a control group recalled or a hero selected mid-cinematic is
   *  the same interaction as clicking one, and the script is composing the shot. */
  controlEnabled(): boolean;
  resources(): { gold: number; lumber: number; foodUsed: number; foodMax: number };
  selection(): HudSelection | null;
  /** `selection()?.id` without building the selection — what the frame asks to see whether it
   *  CHANGED (issue #391). Optional: a driver without it is asked `selection()` instead. */
  selectionId?(): number | null;
  /** A number that changes with who is selected and with what is in the queue of the building in
   *  focus (RtsController.panelStamp), so the panel can follow a click on the next frame. */
  panelStamp?(): number;
  /** Minimap dots: world positions + owning player (for colour), and the friend-or-foe
   *  `tone` that overrides that colour on the local player's own minimap — white for their
   *  own units in every mode, teal/red for allies and enemies once an Ally Color Mode is on
   *  (game/allyColor.ts). */
  dots(): MinimapDot[];
  /** Ally Color Mode — which of the three the local player is in (game/allyColor.ts). The
   *  button right of the minimap wears its face; Alt-A and a click cycle it. */
  allyColorMode(): AllyColorMode;
  /** Cycle it, and report where it landed (so the button can redress itself at once). */
  cycleAllyColorMode(): AllyColorMode;
  /** …unless the map has taken the button away (`EnableMinimapFilterButtons`), in which
   *  case it wears the greyed face and neither the click nor Alt-A answers. */
  allyColorButtonEnabled(): boolean;
  /** …and the same for the creep-display button, `EnableMinimapFilterButtons`'s second switch. */
  creepButtonEnabled(): boolean;
  /** A `UI\FrameDef\GlobalStrings.fdf` string by key, with a literal to fall back on when
   *  no install is mounted. (The game writes the minimap buttons' tooltips in it.) */
  uiString(key: string, fallback: string): string;
  /** Is this machine WATCHING the match rather than playing in it (MeleeConfig.observer)? The
   *  Auto Camera checkbox is an observer's alone. */
  isObserver(): boolean;
  /** The observer's Auto Camera (game/autoCamera.ts): whether it is on, and the switch. */
  autoCamera(): boolean;
  /** WATCHING A REPLAY: the replay panel's controls (issue #158, ui/replayPanel.ts). Null in a
   *  live match. */
  replayControls(): import("./replayPanel").ReplayControls | null;
  setAutoCamera(on: boolean): void;
  /** The observer HUD (issue #168, ui/observerHud.ts): every watched seat — its bank, food,
   *  APM, heroes, production, army and upgrades — in seat order. Empty for a player. */
  observerSeats(): ObserverSeat[];
  /** Seconds of match played, for the clock under the medallion (the observer's, and a
   *  player's outside a campaign). */
  matchSeconds(): number;
  /** This match is a campaign CHAPTER (MeleeConfig.campaign) — the one kind of game that gets
   *  no match clock under the medallion. */
  isCampaign(): boolean;
  /** The observer HUD's Menu and Chat buttons — the same doors F10 and F12 open. */
  openConsolePanel(panel: "menu" | "chat"): void;
  /** Select this unit (any player's — a watcher may look at anything) and centre on it. */
  observerFocus(simId: number): void;
  /** Creep-camp difficulty markers: camp centre + combined creep level (the HUD
   *  colours and sizes it per `UI\MiscData.txt` [Minimap]). Fixed map data. */
  creepCamps(): Array<{ x: number; y: number; level: number }>;
  /** Persistent map glyphs — gold mines and the neutral buildings that carry a
   *  minimap icon — as a world position and the BLP to stamp there. */
  minimapIcons(): MinimapGlyph[];
  /** Does this match wear our own markers (ui/minimapMarkers.ts)? A melee map does. */
  ownMarkers(): boolean;
  /** Does the running MAP carry a file of its own at this interface path? */
  mapShips(path: string): boolean;
  /** The icons the map's own script put on the minimap (`CreateMinimapIcon`), as models. */
  scriptMinimapIcons(): Array<{ x: number; y: number; model: string; colour: string }>;
  /** World rect the minimap shows — the map's PLAYABLE AREA, which is what its picture
   *  (war3mapMap.blp) is rendered of: [originX, originY, width, height]. */
  mapBounds(): [number, number, number, number];
  /** Fog-of-war state at a world point: 0 unexplored, 1 explored, 2 visible. */
  fogAt(wx: number, wy: number): number;
  /** `fogAt` for every point of a lattice at once — `out[j * xs.length + i]` for
   *  (`xs[i]`, `ys[j]`). Optional: a driver without it is asked point by point. */
  fogStates?(xs: Float64Array, ys: Float64Array, out: Uint8Array): void;
  /** The ground the viewport is looking at, as a world rect: the minimap's white camera
   *  box (issue #112). Origin + size, so it shrinks as the view zooms in. */
  cameraRect(): { x: number; y: number; w: number; h: number };
  panTo(wx: number, wy: number): void;
  /** A click on the minimap, resolved to a world point (issue #64): a right-click moves
   *  the selection there (or cancels an armed order), and an armed attack-move / patrol /
   *  rally lands at that point on a left-click. A spell is never aimed at the minimap.
   *  "ordered" → it became a command (clear the armed highlight, do NOT pan); "ignored" →
   *  consumed, armed order still stands; "none" → not a command (left-click pans). */
  minimapClick(wx: number, wy: number, right: boolean, queued: boolean): "ordered" | "ignored" | "none";
  /** Alt-click on the minimap: mark a spot for your allies (a ping and a sound, no line).
   *  The binding is ours — no data file names a key for it. */
  minimapPing(wx: number, wy: number): void;
  /** Arm the Minimap Signal's target: the next left-click on the world or the minimap spends it. */
  armSignal(): void;
  /** Portrait clicked: snap the camera to the selected unit; `lock` follows it. */
  focusSelected(lock: boolean): void;
  setOrderMode(mode: OrderMode): void;
  stopSelected(): void;
  /** Icons for a multi-unit selection grid (empty for a single unit / mine). */
  selectionIcons(): Array<{ simId: number; icon: string; hpFrac: number; manaFrac: number; focused: boolean; owner: number; illusion: boolean; raised: boolean }>;
  /** Grid icon click: focus the unit's sub-group (like Tab), or (if that group is
   *  already focused) drill down to just this one unit. */
  selectGridUnit(simId: number): void;
  /** Ctrl-click a grid icon: keep only that unit's sub-group, dropping the rest of the selection. */
  selectGridType(simId: number): void;
  /** Shift-click a grid icon: remove just that unit from the current selection. */
  deselectUnit(simId: number): void;
  /** Select ONLY this unit (used internally once a focused sub-group is drilled into). */
  selectSingle(simId: number): void;
  /** If a spell, an attack or a rally point is armed, apply it to this grid unit; true if consumed,
   *  `"armed"` if it was and shift keeps the button armed for the next (`queued`). */
  tryTargetArmedAt(simId: number, queued: boolean): boolean | "armed";
  /** The same, aimed at the hero behind hero-bar button `index` — a hero is targetable
   *  through its portrait exactly as a unit is through its grid icon. */
  tryTargetArmedAtHero(index: number, queued: boolean): boolean | "armed";
  /** The same, aimed at the unit the 3D portrait shows (self-casts: Inner Fire on the Priest,
   *  a Healing Salve on its own hero). `"refused"` stays armed; `null` = nothing was aimed. */
  tryTargetArmedAtPortrait(): "spent" | "refused" | null;
  /** Cycle focus to the next (or, reversed, previous) sub-group (Tab / Shift+Tab). */
  cycleFocus(reverse: boolean): void;
  /** Select + centre on the next idle worker (idle-worker badge / F8 / ~). */
  cycleIdleWorker(): void;
  /** Select the next of the player's town centers and look at it (Backspace, UI\\HelpStrings.txt). */
  cycleTownHall(): void;
  /** How many local workers are currently idle (badge count). */
  idleWorkerCount(): number;
  /** Icon (BLP path) of the local player's worker, for the idle-worker button. */
  workerIcon(): string | null;
  /** "-" — select the player's whole ARMY: every own unit that is not a worker, not a
   *  harvesting Ghoul or Shredder and not a transport (issue #131). False when there is
   *  none, so an empty grab leaves the current selection alone. `jump` (double-tap) also
   *  centres the camera, exactly as a control-group digit does. */
  selectAllArmy(jump: boolean): boolean;
  /** Ctrl+N — bind the current selection to control group N ("0".."9"). */
  assignControlGroup(key: string): void;
  /** Shift+N — append the current selection to control group N. */
  appendControlGroup(key: string): void;
  /** N — recall control group N; `jump` (double-tap) also centres the camera. False when
   *  the group is empty: nothing was selected, so nothing may be followed either. */
  recallControlGroup(key: string, jump: boolean): boolean;
  /** F1/F2/F3 — select hero `index`; `jump` (double-tap) also centres the camera. False when
   *  the player has no such hero. */
  selectHero(index: number, jump: boolean): boolean;
  /** Shift+F1/F2/F3, or a shift-click on its portrait — ADD hero `index` to the current
   *  selection (the selection, not a control group). False when the player has no such hero. */
  addHeroToSelection(index: number): boolean;
  /** Hold the key down on that double-tap (a hero key or a control-group digit) and the
   *  camera RIDES the recalled selection until the key comes back up — WC3's hold-to-follow. */
  followSelection(on: boolean): void;
  /** Ctrl+C — toggle a camera LOCK onto the selected friendly unit: unlike the hold-to-follow
   *  above it stays on after the key comes up, and rides that one unit (not the selection, so
   *  you may go on clicking elsewhere) until it is pressed again, the unit dies, or the player
   *  takes the camera by hand. False when nothing lockable is selected — an enemy's unit is
   *  not lockable (see RtsController.cameraLockTarget) — and when the press turned a lock OFF. */
  toggleCameraLock(): boolean;
  /** The hero bar's buttons: the local player's living heroes in hire order, the order
   *  F1/F2/F3 also count in. */
  heroBar(): HeroBarEntry[];
  /** Right-click a hero's button: rally a selected production building onto that hero, or —
   *  with anything else selected — send it to follow the hero, exactly as a right-click on
   *  its body in the world does. `queued` is shift. False when the click means nothing. */
  rightClickHero(index: number, queued: boolean): boolean;
  /** Give an inventory item to the hero behind button `index` — `slot` when the gesture was a
   *  drag out of the inventory grid, omitted to spend the item the player has already picked
   *  up with a right-click. False when there is nothing to give. */
  dropItemOnHero(index: number, slot?: number): boolean;
  /** The same hand-over aimed at a unit named through the GROUP GRID (issue #145): the icon
   *  stands in for the body, exactly as it does for an armed spell. False when there is nothing
   *  to give or that unit has no pockets — the click then keeps its ordinary meaning. */
  dropItemOnUnit(simId: number, slot?: number): boolean;
  /** Command-card buttons for the current selection (empty = no card). */
  commandCard(): CommandButton[];
  /** Which page of the card is up — "root", or a submenu (the build list, the hero's skill
   *  page). The gamepad's selector starts over when it turns (issue #162). */
  cardPage(): string;
  /** Run a command-card button by id. `clicked`: the card already played the button's click
   *  at the PRESS (`commandClick`), so the release must not play it a second time. `queued`:
   *  Shift was held — Stop and Hold Position go behind the units' orders instead of replacing them. */
  runCommand(id: string, clicked?: boolean, queued?: boolean): void;
  /** The command card's button click — UISounds.slk `InterfaceClick`, Sound\Interface\MouseClick1.wav —
   *  played the moment a mouse button goes DOWN on a command button, whatever the button is
   *  (save a `silent` or a `passive` one). */
  commandClick(): void;
  /** The primary selected hero's 6 inventory slots (null = empty; [] = no inventory). */
  inventory(): Array<HudInvSlot | null>;
  /** Left-click / numpad an inventory slot: use it (or arm its drop/give targeting). */
  useInventory(slot: number, /** by the mouse, so an armed order is aimed AT the item */ clicked?: boolean): void;
  /** Does a LEFT press on this pocket do anything now (use its item, set a carried one down, name
   *  it as an aimed order's target)? One that does not — Gloves of Haste — never sinks. */
  pocketTakesPress(slot: number): boolean;
  /** Right-click an inventory slot: arm its drop/give targeting. */
  /** `queued`: Shift was held — the drop this pick-up ends in goes behind the unit's orders. */
  moveInventory(slot: number, queued?: boolean): void;
  /** Click a passenger's slot in the cargo panel: put that one off where the hold stands.
   *  False when it cannot be put down there (a Zeppelin over water) — nothing happens. */
  unloadCargo(hostId: number, passengerId: number): boolean;
  /** Data URL for a resource icon, or null to use the text fallback. */
  icon(kind: "gold" | "lumber" | "supply"): string | null;
  /** Data URL for a command button icon (e.g. "BTNMove"), or null. */
  commandIcon(name: string): string | null;
  /** Data URL for an arbitrary BLP path (e.g. a unit's command icon), or null. */
  blpUrl(path: string): string | null;
  /** The greyed `CommandButtonsDisabled\DIS*` twin of a decoded icon (a data URL `blpUrl` or
   *  the card handed out), or the same URL when the icon ships none. */
  dimmedArt(url: string): string;
  /** The world is STOPPED, for any reason (a player's pause, the map's `PauseGame`, a panel in
   *  single player, a dropped player) — every button on the console wears its DIS* art. */
  worldPaused(): boolean;
  /** The same icon washed blue for an illusion's grid slot, or dark red for a raised body's. */
  washedIconUrl(path: string, wash: "illusion" | "raised"): string | null;
  /** An arbitrary BLP decoded to a canvas, for chrome that needs pixel work — the
   *  tooltip border ships as an 8-tile strip that has to be re-sliced. Null if the
   *  file isn't in the mounted archives. */
  blpCanvas(path: string): HTMLCanvasElement | null;
  /** A file's raw bytes out of the mounted archives (the minimap's MDX models), or null. */
  modelBytes(path: string): Uint8Array | null;
  /** Current game time for the clock (hour 0–24, day/night flag). */
  /** The chat entry line's prompt for a target — the game's own `COLON_MESSAGE_*` string
   *  ("To All:", "To Allies:", or plain "Message:" in a single-player match). */
  chatPrompt(target: ChatTarget): string;

  /** A line the local player typed and sent. */
  sendChat(text: string, target: ChatTarget): void;

  /** Has the local player anyone to address as "Allies"? Decides whether the entry line has
   *  two modes to Tab between or only one (see `defaultChatTarget`). */
  chatHasAllies(): boolean;
  /** May the chat entry line open at all? False while WATCHING A REPLAY: the match it shows is
   *  over and its players are recorded inputs, so there is nobody for a line to reach. */
  chatAllowed(): boolean;

  /** Push the resource readout to the FDF top bar (ui/consoleUi.ts), which owns that text now. */
  setResources(next: ConsoleResources): void;

  dayNight(): { hour: number; isDay: boolean };
  /** Take over the top-bar clock slot with the race's real TimeIndicator model, sizing
   *  and driving it from the host's own render loop. False → use the atlas fallback. */
  mountClock(slot: HTMLElement): boolean;
  /** The map's own minimap image (war3mapMap.blp), if decodable. */
  minimapImage(): HTMLCanvasElement | null;
  /** The blight the minimap paints over that image (issue #212) — see `MinimapBlight`. Null
   *  before a map is up. Asked at the dots' own cadence, so it must be cheap when nothing moved. */
  minimapBlight?(): MinimapBlight | null;
  /** Is the console's real chrome on screen? True once an install is mounted, in which case
   *  ui/consoleUi.ts is drawing `ConsoleUI.fdf` and the HUD's widgets go in its sockets;
   *  false with no install, and the HUD draws its own placeholder strip instead. */
  consoleSkinned(): boolean;
  /** Resolve a `UI\war3skins.txt` skin KEY to its texture path, against the local player's
   *  race — the same lookup the FDF's `DecorateFileNames` does (ui/fdf/library.ts). The HUD
   *  names the console's widget art by key so that the four races' consoles differ where the
   *  game says they differ (the inventory cover) and share where it says they share (the
   *  queue border and the bars, which every race takes from `[Default]`). */
  skinPath(key: string): string;
  /** Debug cheat: top up gold/lumber/food, toggle fast build/train or God mode, or set
   *  the clock to day/night. Returns the resulting on/off state (only meaningful for the
   *  toggles, "fastbuild" and "godmode"). */
  cheat(kind: CheatKind): boolean;
  /** The SIM SPEED cheat: set the multiplier on the Game Speed (1 = off), or read it with no
   *  argument. Answers the factor in force — refused (unchanged) outside single player. */
  speedBoost(factor?: number): number;
  /** The seed the match's random streams were started from — the lobby's, a job's, or the one
   *  rolled for it — or null before a match has begun. Shown (and copied) by the dev tools. */
  matchSeed(): number | null;
  /** May the dev tools act at all? SINGLE PLAYER ONLY — one human seat and no wire. A LAN or
   *  online match answers false for its whole length, and the panel can then neither be shown
   *  nor pressed. */
  cheatsAllowed(): boolean;
  /** Debug cheat on the current selection: refill HP/MP to full, clear every
   *  ability + item cooldown, or kill/destroy each selected unit or building. */
  cheatSelected(kind: "hp" | "mp" | "cooldown" | "kill"): void;
  /** Toggle the debug collider overlay (click/pathing/fog obstruction). Returns the
   *  resulting on/off state so the caller can show/hide the legend. */
  toggleColliders(): boolean;
  /** Toggle the "Show Pathing" overlay (pathing grid + moving units' routes).
   *  Returns the resulting on/off state so the caller can show/hide the legend. */
  togglePathing(): boolean;
  /** Toggle the "Show Regions" overlay (the map's named gg_rct_* trigger regions,
   *  outlined with a name label inside each). Returns the resulting on/off state. */
  toggleRegions(): boolean;
  /** Each Computer+ seat's concession reading (ai/plus `concedeReport`), for the dev drawer's
   *  "Show Concede" overlay. Empty when no seat is Computer+. */
  concedeReadings(): ConcedeReading[];
  /** Everything the dev drawer's Spawn tab can make (ui/devTools.ts): every unit, hero and
   *  building type in the registry and every item type, the map's own included. */
  spawnCatalog(): SpawnEntry[];
  /** Who a spawned unit can belong to: every seat in the match, then Neutral Hostile and
   *  Neutral Passive — each with its colour and team. */
  spawnOwners(): SpawnOwner[];
  /** How many living units of each type are on the map right now, by type id. */
  spawnCounts(): Map<string, number>;
  /** Debug: make `count` of a unit/hero/building for `owner`, or drop `count` items, at the
   *  camera centre or at the world point `at`. A hero is raised to `level`, and with
   *  `learnAll` every skill goes to its top rank and the mana bar is filled. */
  spawnTest(req: SpawnRequest): void;
  /** Arm (or with null, disarm) click-to-place: the next left-clicks on the map hand their
   *  ground point to `onPlace` under the armed reticle, until a right-click (which calls
   *  `onCancel`) or another arm. */
  armDevPlace(onPlace: ((x: number, y: number) => void) | null, onCancel?: () => void): void;
}

/**
 * One socket of the minimap's BUTTON COLUMN — the small squares the console art punches to
 * the right of the minimap, counted from the top (0-based).
 *
 * Measured off `<Race>UITile01` with the same "transparent OR near-black" scan CONSOLE_ZONES
 * below was: four holes 42 texels wide (x 311…352) and 37 tall, on a 44-texel pitch (rows
 * 226, 270, 314, 358), with a ROUND socket under them at row 411 — five buttons in all, and
 * `UI\war3skins.txt` names exactly five: the signal (ping), terrain, ally-colour, creep-camp
 * and formation buttons. They run down the column in that order, which is also the order
 * `UI\MiscUI.txt` [Hotkeys] lists their keys in (MinimapSignal G, MinimapTerrain T,
 * MinimapColors A, MinimapCreeps R, FormationToggle F): the four squares are the signal, the
 * terrain, the ally colour and the creeps, and the round socket is the formation toggle's.
 *
 * Times the tile's own 1 texel = 0.0005 world, y counted UP from row 512 — the same reading
 * every rect in CONSOLE_ZONES is (see its block comment for why the scan is not alpha alone).
 */
function minimapButtonSocket(index: number): { x: number; y: number; w: number; h: number } {
  const top = 226 + 44 * index; // first socket's top row, then the column's pitch
  return { x: 311 * 0.0005, y: (512 - (top + 37)) * 0.0005, w: 42 * 0.0005, h: 37 * 0.0005 };
}

/**
 * Where each widget goes in the console — the sockets the art leaves for it.
 *
 * These are the FDF's own coordinates, in the 0.8 × 0.6 space `ConsoleUI.fdf` is written in:
 * `x`/`w` measured from the console's left edge, `y`/`h` measured UP from the bottom of the
 * screen, the way every SetPoint in the file is. They are not guesses and not tuned by eye —
 * each rect is read straight off the decoded `<Race>UITile0*.blp` tiles, and they come out the
 * same for all four races because the four tile sets are drawn to one template.
 *
 * The tiles map to the band at exactly **1 texel = 0.0005 world** (tile 01/03/04 draw v
 * 0.3125…1 — texel rows 160…511 — into 0.176; tile 02 draws v 0.4140625…1 into 0.15; both are
 * 2000 texels per world unit, and the widths are 512 texels into 0.256). So a socket's rect
 * is `texel × 0.0005`, with y counted up from row 512.
 *
 * **A socket's window is NOT its transparent run.** The art punches its holes through as
 * `ALPHAKEY` transparency, but the TOP of several of them is painted opaque BLACK instead —
 * the minimap's window is transparent only from row 276 while the black it sits in starts at
 * row 220, and the command card's first cell row is black from row 245 and only turns
 * transparent at 276. Both read as one unbroken black window on screen, because the flat
 * black laid in behind the console (ui/consoleUi.ts `backing`) is the same colour as the
 * paint. Scanning for alpha alone undershoots the minimap by a third of its height and eats
 * the command card's whole first row (issues #90, #91); the scan that gives these numbers is
 * "transparent OR near-black", which is what actually reads as a hole.
 *
 *   minimap    texels x 19…296, rows 220…497 — a SQUARE window (0.139 × 0.139). A map whose
 *              playable area is not square letterboxes inside it, exactly as Blizzard's own
 *              `war3mapMap.blp` is a 256 × 256 square with the map letterboxed into it.
 *   portrait   the arch, x 431(tile01)…68(tile02), rows 289…448 — and BELOW it two more
 *              sections of the same socket, cut off by the art's own gold dividers at rows
 *              449…455 and 479…484. Those two are the HP and mana readouts (issue #92).
 *   command    texels x 209…549 (running on into tile 04), rows 245…499: four columns of 80
 *              and three rows of 81, on a pitch of 87 × 87 — square cells, which is the whole
 *              reason the console is held at 4:3 (ui/consoleUi.ts).
 *
 * The one thing the art cannot tell us is the inventory, whose six slots are painted dark
 * rather than cut out — but it DOES paint a gold frame around each pocket, and those frames
 * are as good as a cut socket: the block below is the box their gold centres bound (measured
 * on a 2560-wide window, where the frames sit on a 90 × 87-px pitch with each cell 77.5 px
 * square, so the six of them span 167.5 × 251.5). The gutters are INVENTORY_GAP.
 *
 * The `info` socket is the one place we are on our own: it is a single wide hole with no
 * internal divisions, so what goes IN it — the name, the XP bar, the stat lines, the build
 * queue — is laid out from `SimpleInfoPanel.fdf`'s relative anchors rather than from any
 * rect the art could give us. (The other deviation, holding the whole console at 4:3, is
 * `CONSOLE_OVERRIDES` in ui/consoleUi.ts.)
 */
const CONSOLE_ZONES = {
  minimap: { x: 0.0095, y: 0.0070, w: 0.1390, h: 0.1390 },
  /** The Minimap Signal button, the FIRST socket of the minimap's button column. */
  signal: minimapButtonSocket(0),
  /** Toggle Minimap Terrain, the SECOND (`UI\TipStrings.txt` Tip11: "…the Toggle Minimap
   *  Terrain button to the right of the minimap"). */
  terrain: minimapButtonSocket(1),
  /** The Ally Color Mode button, in the THIRD socket of the minimap's button column
   *  (`UI\TipStrings.txt` Tip12: "…the Toggle Minimap Ally Colors button to the right of
   *  the minimap"). See `minimapButtonSocket`. */
  allyColor: minimapButtonSocket(2),
  /** Toggle Minimap Creep Display, the FOURTH. */
  creep: minimapButtonSocket(3),
  portrait: { x: 0.2157, y: 0.0320, w: 0.0747, h: 0.0795 },
  /** The first strip under the arch — the unit's hit points. */
  portraitHp: { x: 0.2157, y: 0.0165, w: 0.0747, h: 0.0115 },
  /** The second strip — mana. Left empty by the art when the unit has none. */
  portraitMana: { x: 0.2157, y: 0.0020, w: 0.0747, h: 0.0115 },
  info: { x: 0.3022, y: 0.0000, w: 0.2017, h: 0.1150 },
  inventory: { x: 0.5133, y: 0.0033, w: 0.0743, h: 0.1116 },
  /** The stone PLAQUE the art paints above the six frames — empty in the texture, because the
   *  engine writes `InfoPanelStrings.fdf` INVENTORY ("Inventory") onto it at MiscUI's
   *  [FontHeights] Inventory. Measured off its gold rim the way the slots were. */
  inventoryTitle: { x: 0.5133, y: 0.1195, w: 0.0743, h: 0.0095 },
  command: { x: 0.6165, y: 0.0060, w: 0.1705, h: 0.1275 },
} as const;

/** The command card's gaps, as fractions of the card — the art's own 8-texel column gutters
 *  in 341 and 6-texel row gutters in 255. Expressed here rather than in CSS so the grid and
 *  the rect it fills come from one measurement. */
const COMMAND_GAP = { col: 8 / 341, row: 6 / 255 } as const;

/** The inventory's gutters, the same way: what the art leaves BETWEEN its six painted frames,
 *  as a fraction of the block they span (12.5 of 167.5 across, 9.5 of 251.5 down — the two
 *  differ because the art's own do). Cells then come out square without being told to, which
 *  is the check that the block above was measured right. */
const INVENTORY_GAP = { col: 12.5 / 167.5, row: 9.5 / 251.5 } as const;

/**
 * Where the inventory COVER goes — the crest the console wears in place of the six slots
 * when the selection has no inventory at all.
 *
 * Not a socket, so it is not one of the zones above: the cover is a whole texture, most of it
 * transparent, laid over that corner of the console. It REPEATS the wood, the studs and the iron
 * rail of the console tiles under it, so it has to land on them to the texel or they jump each
 * time it comes and goes. It is drawn at the tiles' own 0.0005 a texel (256 × 512 → 0.128 × 0.256),
 * and slid over `<Race>UITile02`/`03` one texel at a time it matches at 944 texels in, bottoms
 * level, for all four races. (A rect fitted to a screenshot, 1 % small, was the jump.) It stands
 * taller than the band; the overhang is the texture's transparent top third.
 */
const CONSOLE_INVENTORY_COVER = { x: 0.472, y: 0, w: 0.128, h: 0.256 } as const;

/** Is the keystroke going into a text field rather than at the game? */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

/** An FDF console rect → a percentage box of the console element, which is itself exactly the
 *  file's 0.8 × `CONSOLE_BAND_H`. The y flip is the FDF's bottom-up axis becoming CSS's
 *  top-down one; nothing else changes, so a percentage here IS an FDF coordinate. */
type Zone = { x: number; y: number; w: number; h: number };

/** `place`, inside a box other than the console's own — both in the same 0.8 × 0.6 space. */
function placeRect(el: HTMLElement, r: Zone, box: Zone): void {
  el.classList.add("hud-stock-placed");
  el.style.position = "absolute";
  el.style.right = el.style.bottom = el.style.transform = "";
  el.style.left = `${((r.x - box.x) / box.w) * 100}%`;
  el.style.top = `${((box.y + box.h - (r.y + r.h)) / box.h) * 100}%`;
  el.style.width = `${(r.w / box.w) * 100}%`;
  el.style.height = `${(r.h / box.h) * 100}%`;
}

/** Pin an element by the EDGES a script gave its frame, and no others: a piece with a top-left
 *  corner and no size keeps the size it draws at (compat/stockFrames.ts `StockPlacement`). */
function placeEdges(el: HTMLElement, p: StockPlacement, box: Zone): void {
  const s = el.style;
  el.classList.add("hud-stock-placed");
  s.position = "absolute";
  s.left = s.right = s.top = s.bottom = s.width = s.height = "";
  let tx = "0";
  let ty = "0";
  const pct = (v: number): string => `${v * 100}%`;
  if (p.left !== undefined && p.right !== undefined) s.width = pct((p.right - p.left) / box.w);
  if (p.top !== undefined && p.bottom !== undefined) s.height = pct((p.top - p.bottom) / box.h);
  if (p.left !== undefined) s.left = pct((p.left - box.x) / box.w);
  else if (p.right !== undefined) s.right = pct((box.x + box.w - p.right) / box.w);
  else if (p.cx !== undefined) { s.left = pct((p.cx - box.x) / box.w); tx = "-50%"; }
  if (p.top !== undefined) s.top = pct((box.y + box.h - p.top) / box.h);
  else if (p.bottom !== undefined) s.bottom = pct((p.bottom - box.y) / box.h);
  else if (p.cy !== undefined) { s.top = pct((box.y + box.h - p.cy) / box.h); ty = "-50%"; }
  s.transform = tx !== "0" || ty !== "0" ? `translate(${tx}, ${ty})` : "";
  s.opacity = p.alpha < 1 ? String(p.alpha) : "";
}

function place(el: HTMLElement, zone: { x: number; y: number; w: number; h: number }): void {
  el.classList.add("hud-zone");
  // Inline position so it wins over any component rule (e.g. .hud-command's
  // position:relative, which otherwise knocked the command card out of its zone).
  el.style.position = "absolute";
  el.style.left = `${(zone.x / UI_WIDTH) * 100}%`;
  el.style.top = `${((CONSOLE_BAND_H - (zone.y + zone.h)) / CONSOLE_BAND_H) * 100}%`;
  el.style.width = `${(zone.w / UI_WIDTH) * 100}%`;
  el.style.height = `${(zone.h / CONSOLE_BAND_H) * 100}%`;
}

// WC3 player colors by slot. Exported: a cinematic's speaker name is drawn in the colour of
// the player who owns the speaking unit (SetCinematicScene takes a playercolor), and that has
// to be the same palette the minimap dots use.
export const PLAYER_COLORS = [
  "#ff0303", "#0042ff", "#1ce6b9", "#540081", "#fffc01", "#fe8a0e",
  "#20c000", "#e55bb0", "#959697", "#7ebff1", "#106246", "#4e2a04",
];

/** …and the twelve 1.29 added behind them: what a LOBBY row wears, where a map may seat up to
 *  24 (`TeamColor12…23.blp`, vfs/derivedArt.ts). Kept apart from PLAYER_COLORS because a match's
 *  own readers hand that one an OWNER, and 12–15 are the neutrals there. */
export const SEAT_COLORS: readonly string[] = [
  ...PLAYER_COLORS,
  ...Array.from({ length: 12 }, (_, i) => `#${TEAM_COLORS[12 + i].map((v) => v.toString(16).padStart(2, "0")).join("")}`),
];

// Marker sizes, as a fraction of the minimap widget's side. Measured off the real
// client (its minimap is ~249px wide): a weak camp's dot spans ~3.2% of that,
// a gold-mine or house glyph ~4.5%. Ours draw ~1.4× those fractions — the client
// paints at native resolution, while this canvas is only MINIMAP_SIZE across and is
// then scaled up into the console frame, so the client's fractions come out mushy.
const CAMP_DOT = 0.045; // weak-camp diameter (× MinimapMiddleCampScale from level 10)
const MAP_GLYPH = 0.065; // gold-mine / neutral-building glyph side
// A unit's square and a building's, read off the real client's own minimap (250 px a side, a
// Peasant 4 of them and a Town Hall 8): unlike the markers above these are drawn at the client's
// fractions, on a canvas with the screen's own pixels (`drawDots`). One size for both, 5 of 168,
// made five Peasants beside a Town Hall read as six buildings.
const UNIT_DOT = (4 / 250) * 168; // in the minimap's own units (MINIMAP_SIZE a side)
const BUILDING_DOT = 2 * UNIT_DOT;
// The hero marker (`MinimapHero`) is drawn at TWICE the size its model is authored at. OURS, the
// developer's pick: at the model's own scale a hero's diamond is barely larger than a unit dot on
// a canvas this small (see the note above on the client painting at native resolution), and a
// hero is the one thing on the minimap a player most needs to find at a glance.
const HERO_MARKER_SCALE = 2;
// A camp dot and a gold-mine glyph are routinely placed on top of one another (a mine
// with its guards is the commonest camp on any melee map), and at minimap scale the one
// on top simply hides the other. So a marker that TOUCHES another is drawn translucent —
// both of them, since neither is the more important — and each goes back to full opacity
// the moment its neighbour is gone (the camp marker disappears when the camp is cleared).
const MARKER_CROWD_ALPHA = 0.6;
// Every camp dot and map glyph carries a thin black rim, as the real client's minimap art
// does: the markers sit over terrain of every colour and an orange camp on orange rock or
// a gold glyph on desert reads as nothing without one.
const MARKER_OUTLINE = 1; // rim thickness, in dots-canvas pixels
const GLYPH_RIM_PAD = MARKER_OUTLINE + 1; // slack around a cached silhouette, so no stamp clips

// Console + tooltip chrome, straight out of the archives. Blizzard only ships the
// "Human" variant of these widget textures — every race's console draws them (same
// as the infocard-* icons below), so the path is not race-qualified.
//
//  · human-activebutton.blp   the green glow border a command button wears while it
//                             is highlighted or armed (issue #50). Solid black in the
//                             middle, so it composites additively (`screen`) over the
//                             icon and only the rim lights up.
//  · human-tooltip-*.blp      the tooltip slab: a flat translucent slate fill and a
//                             gold border shipped as an 8-tile 128×16 strip.
//  · ToolTip*Icon.blp         the cost-row icons (this is why they exist — they are
//                             NOT the top-bar resource icons).
const ACTIVE_BUTTON = "UI\\Widgets\\Console\\Human\\CommandButton\\human-activebutton.blp";
const TOOLTIP_BORDER = "UI\\Widgets\\ToolTips\\Human\\human-tooltip-border.blp";
const TOOLTIP_BACKGROUND = "UI\\Widgets\\ToolTips\\Human\\human-tooltip-background.blp";
/** `war3skins.txt` [Default] GoldIcon / LumberIcon / SupplyIcon — the three textures
 *  `SimpleInfoPanelIconAlly` names for a team-mate's resources (and the resource bar's own). */
const ALLY_RESOURCE_ICON = {
  gold: "UI\\Feedback\\Resources\\ResourceGold.blp",
  lumber: "UI\\Feedback\\Resources\\ResourceLumber.blp",
  supply: "UI\\Feedback\\Resources\\ResourceSupply.blp",
} as const;

const TOOLTIP_COST_ICON = {
  gold: "UI\\Widgets\\ToolTips\\Human\\ToolTipGoldIcon.blp",
  lumber: "UI\\Widgets\\ToolTips\\Human\\ToolTipLumberIcon.blp",
  supply: "UI\\Widgets\\ToolTips\\Human\\ToolTipSupplyIcon.blp",
  mana: "UI\\Widgets\\ToolTips\\Human\\ToolTipManaIcon.blp",
} as const;

// The floating status bar over a unit (issue #79). It is NOT the HPBarConsoleSmall model
// its folder name suggests — that pill-shaped thing is never drawn over a unit. The bar is
// a SIMPLESTATUSBAR frame, and war3skins.txt names its one texture: `SimpleHpBarConsole` (and
// `SimpleManaBarConsole`, same file) = UI\Feedback\HpBarConsole\human-healthbar-fill.blp.
//
// That texture is a 128×16 grey slab — a bright top row over a flat body over a darker
// bottom, with a faint barrel shade across its width. The engine multiplies it by the bar's
// colour and drops it inside a plain black frame; everything else is that frame showing
// through. Measured off the real client (Warcraft III/Screenshots, 1424×720): a
// peasant's bar is 5 rows of fill inside a 1px top/bottom, 2px left/right black border, and
// its pixels come back 0,255,0 / 0,151,0 / … — the texture's own 255 / 151 / … rows times a
// PURE green. Hence the tints below.
const STATBAR_FILL = "UI\\Feedback\\HPBarConsole\\human-healthbar-fill.blp";

/**
 * The hero bar in the screen's top-left corner (issue #95) — one button per hero you own,
 * stacked downward in hire order, each with an HP and a mana bar under it.
 *
 * **It has no FDF.** `CGameUI` builds and places it in code: there is no HeroBar frame in any
 * `UI\FrameDef\` file, which is also what the community finds when it tries to move the
 * buttons (hiveworkshop "How to move top left hero buttons (ORIGIN_FRAME_HERO_BUTTON)" —
 * they stick to the left of the bar and distribute down it, and 7 is the most it holds).
 * So the geometry below is measured off a screenshot of the real client rather than read
 * out of a file: the reference image on issue #95, whose one button comes out
 *
 *     button   69 × 68 px, 3 px in from the screen's left edge
 *     bars     72 × 17 px starting 1 px under it — 1 px black frame, a 6 px HP bar,
 *              a 2 px gap, a 6 px mana bar
 *
 * Those are pixels at **1080p**, which is what the shot has to be: the vertical pitch they
 * imply (85 px) has to fit the bar's seven slots between the top strip and the middle of the
 * screen, and only a 1080-tall capture does (595 px = 55% of the height; at 720 the seventh
 * hero would be down in the console). Expressed here as a fraction of the 0.6-tall UI space
 * so the bar scales with the window like the rest of the console.
 *
 * The one number NOT in that shot is the gap between two buttons — it holds a single hero.
 * The stack gap below is eyeballed to keep the stack reading as separate buttons.
 *
 * **One slot, one number.** The icon and the bars under it are the SAME width — they share
 * the slot, so their edges line up — and every other length in the widget (bar heights, the
 * frame bevel, the stack pitch) is a fraction of that one width, written out in `style.css`
 * against the measured 72 px. So `HERO_BAR.slot` is the only knob: change it and the whole
 * hero bar scales as a piece. The reference bars are 72 px wide and its button 68; we draw
 * the slot at 76 so the portrait reads a little bigger than the real client's (a deliberate,
 * developer-asked deviation — the one place this widget departs from the shot).
 */
const HERO_PX = UI_HEIGHT / 1080; // one screen pixel of the reference capture, in world units
const HERO_BAR = {
  left: 3 * HERO_PX,
  top: 0.032 + 2 * HERO_PX, // clear of the upper button bar's strip (ConsoleUI.fdf: 0.032 tall)
  slot: 76 * HERO_PX, // icon width = bars width = the slot; everything else scales off it
  max: 7, // the most buttons the real bar holds
} as const;

/** The Auto Camera checkbox's sizes, all `ObserverPanel.fdf`'s own: the SIMPLECHECKBOX is
 *  0.02 square, its string sits 0.005 to its right, and `ObserverPanelStringTemplate` sets
 *  MasterFont at 0.008. */
const AUTO_CAMERA_BOX = { box: 0.02, gap: 0.005, font: 0.008 } as const;

/** The one texture `UI\Feedback\Autocast\UI-ModalButtonOn.mdx` draws — the spark its four
 *  corner emitters chase around a button that is standing ON. See ui/modalButtonFx.ts, which
 *  is where the rest of that model lives. */
const MODAL_SPARK = "Textures\\HeroLevel-Particle.blp";

/** The second texture `UI\Buttons\HeroLevel\HeroLevel.mdx` draws — the soft ring its one
 *  quad wears around a portrait whose hero has a skill point waiting. The model's OTHER
 *  texture is the spark above, the same file both models emit. See ui/heroLevelFx.ts. */
const HERO_LEVEL_RING = "UI\\Buttons\\HeroLevel\\HeroLevel-Border.blp";

// The console's own widget art, named by `UI\war3skins.txt` KEY rather than by path so the
// per-race entries take effect (the inventory cover is the one the four races differ on).
// These are the keys the engine's SIMPLESTATUSBAR / backdrop frames use, out of the same
// table `DecorateFileNames` reads:
//
//   BuildQueueBackdrop            human-unitqueue-border.blp    the whole training-queue
//                                                               widget: one big slot for the
//                                                               unit in progress and six
//                                                               numbered ones for the queue
//   SimpleXpBarBorder / …Console  human-xpbar-border.blp        the hero XP bar — a gold
//                                 human-bigbar-fill.blp         frame over a grey fill the
//                                                               engine tints
//   SimpleProgressBar*            the SAME two files            the timed-life / summon bar
//   SimpleBuildTimeIndicator(Border)                            the build/train progress bar;
//                                 human-buildprogressbar-*.blp  its fill ships already gold
//   ConsoleInventoryCoverTexture  <Race>UITile-InventoryCover   the crest over the 2×3 when
//                                                               the selection has no inventory
//   ConsoleInventoryNoCapacity    <race>-inventory-slotfiller   one opaque 64×64 plug per
//                                                               pocket past the inventory's
//                                                               "Item Capacity" (a 2-slot
//                                                               backpack shows its top row)
//   CommandButtonNumberOverlay    human-button-lvls-overlay.blp the boxed number in an
//                                                               icon's corner — see countBadge
const CONSOLE_ART = {
  queueBorder: "BuildQueueBackdrop",
  bigBarBorder: "SimpleXpBarBorder",
  bigBarFill: "SimpleXpBarConsole",
  buildBarBorder: "SimpleBuildTimeIndicatorBorder",
  buildBarFill: "SimpleBuildTimeIndicator",
  inventoryCover: "ConsoleInventoryCoverTexture",
  inventoryNoCapacity: "ConsoleInventoryNoCapacity",
  numberOverlay: "CommandButtonNumberOverlay",
  /** `CargoBackdrop` — `human-transport-slot.blp`, ONE gold-framed 64×64 pocket, drawn once
   *  per seat of a cargo hold (the panel's slots are the engine's own layout, not the FDF's:
   *  `SimpleInfoPanelCargoDetail` carries only the name and description strings). */
  cargoSlot: "CargoBackdrop",
} as const;

/** What the engine tints `human-bigbar-fill.blp` with, read off the models that draw the
 *  same bars in 3D: `XpBarConsole.mdx`'s geoset colour for the hero XP bar, `TimerBar.mdx`'s
 *  for the timed-life one a summon counts down on. (The build bar needs no entry — its own
 *  fill texture ships gold rather than grey.) */
const BIGBAR_TINT = {
  xp: [139, 0, 131],
  timer: [65, 130, 210],
} as const;

/** The colour each bar multiplies the fill texture by. Green is measured (see above), so
 *  yellow and red are the engine's matching primaries. Mana is NOT a tint: see MANA_ROWS. */
const STATBAR_TINT = {
  green: [0, 255, 0],
  yellow: [255, 255, 0],
  red: [255, 0, 0],
  /** …and the slab UNTINTED, for the Team Colored bars (issue #141). A player's colour is not
   *  one of four fixed tints — it is whatever slot the body is wearing this frame — so that
   *  multiply cannot be baked here and is done by the stylesheet instead
   *  (`background-blend-mode: multiply` over an inline `background-color`, which is the same
   *  arithmetic this function performs). What it needs from here is the grey slab itself,
   *  point-sampled to STATBAR_ROWS like its four tinted twins. */
  plain: [255, 255, 255],
} as const;

/**
 * The mana bars, row by row, read off a screenshot of the real client the developer supplied
 * (2026-12-16, 1920×1080, a Shadow Hunter at 184/255). No file holds them:
 * ManaBarConsoleSmall.mdx's geoset colour is (0.0627, 0, 0.9020), a violet, in 1.30.4 and in
 * Reforged 3.0.1 alike, and the console's `SimpleManaBarConsole` art is grey, tinted by the
 * engine's code. Nor can our grey slab be TINTED into them — a multiply only darkens, and lifted
 * far enough to reach the body it bleached the lit top row — so each bar is baked as its own
 * measured rows (flat across: the client's are). The floating bar's fill is 4 rows there, the
 * hero icon's 5, and the icon's is a darker cyan, so they are two fills.
 */
const MANA_ROWS = {
  /** Over a unit in the world (and the observer's and the selection icons' bars). */
  mana: [[49, 157, 205], [0, 137, 210], [0, 139, 202], [25, 130, 174]],
  /** Under a hero's icon at the top left. */
  "mana-icon": [[33, 117, 161], [0, 104, 158], [0, 101, 149], [7, 97, 135], [31, 93, 113]],
} as const;

/** One bar fill painted straight from measured rows — see MANA_ROWS. */
function bakeRows(rows: readonly (readonly number[])[], w = 64): string {
  const out = document.createElement("canvas");
  out.width = w;
  out.height = rows.length;
  const ctx = out.getContext("2d")!;
  rows.forEach(([r, g, b], y) => {
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fillRect(0, y, w, 1);
  });
  return out.toDataURL();
}

/** Multi-selection grid tiers (issue #109). WC3's own selection stops at 12 units and draws
 *  them as one row of large icons; OpenWar3 lifts the cap, so instead of refusing units the
 *  grid steps down a tier every 12: the columns go up, the icons and their bars shrink, and the
 *  same panel space holds four times as many. Past the last tier the final visible slot carries
 *  a "+N" badge counting the units that aren't drawn. `cols` is what the CSS grid uses; `bar` is
 *  the FILL height (px) of one of the two stat bars under an icon, which has to come down with
 *  the icon or a 12-column icon would be more bar than art. The largest tier's 5 is STATBAR_ROWS
 *  — the number of fill rows the client shows in a bar floating over a unit — so a big group
 *  icon's bar is the same art at the same size as the one over that unit's head. `big` and `small` are the
 *  focused icon and the others, in percent of a column. All ours: the original's first tier is 95 and
 *  75, and its icons stood too small and too far apart (the developer's call). */
const SEL_GRID_TIERS = [
  { max: 12, cols: 6, bar: 5, gap: 4, big: 102, small: 90 },
  { max: 24, cols: 8, bar: 4, gap: 3, big: 100, small: 86 },
  { max: 36, cols: 10, bar: 3, gap: 2, big: 104, small: 92 },
  { max: 48, cols: 12, bar: 2, gap: 2, big: 104, small: 92 },
] as const;
/** How many icons the grid can ever draw — the largest tier. Everything past this is a "+N". */
const SEL_GRID_MAX = SEL_GRID_TIERS[SEL_GRID_TIERS.length - 1].max;

// The tooltip border strip is 8 square tiles laid out left-to-right, in the order
// the engine's BACKDROP frames name them (UI\FrameDef\Glue\BattleNetChatActionMenu.fdf
// draws the identical bnet-tooltip-border with BackdropCornerFlags "UL|UR|BL|BR|T|L|B|R"):
// left, right, top, bottom, then the four corners. The two horizontal edges are
// stored as VERTICAL bars and the engine rotates them a quarter-turn clockwise —
// re-slice the strip into a 3×3 nine-patch CSS can drive with `border-image`.
/**
 * The on-screen message area — the engine's **WorldFrameUnitMessage**, which `UI\MiscUI.txt`
 * [FontHeights] describes in its own words as "small text that is used for in-game trigger
 * based dialog": what `DisplayTextToPlayer` / `DisplayTimedTextToPlayer` write, and what
 * `ClearTextMessages` wipes. It is NOT the upper-left corner — that was our guess, and it is
 * wrong; every number below is either the game's own or measured off a shot of the real
 * client (Azure Glade Tower Defense's welcome message, 16:9), and all of them are fractions
 * of the 0.6-tall UI space so the block scales with the frame like the console does.
 *
 * Three of the four `WorldFrame*Message` frames are separate things; keep them straight:
 * `WorldFrameMessage` is the one gold line above the console (`showError`), `WorldFrameTop-
 * Message` is the big upkeep text under the clock, and this one is the trigger dialog.
 *
 * `left` is measured from the left edge of the file's 0.8-wide box, not from the screen —
 * in the 16:9 shot the text sits 0.184 of a UI space in from the screen's edge, which is
 * 0.05 in from where the centred 0.8 box begins (the same box the console is held in).
 *
 * `bottom` is the bottom of the BLOCK, not of the first line: the stack is pinned there and
 * grows UPWARD, newest line at the bottom. That is what keeps the chat entry line at one
 * fixed spot in the real game no matter how much has been said, which it plainly does.
 */
const MSG_AREA = {
  // Both offsets carry a small deliberate nudge on top of the measurement — the developer
  // asked for the block a little higher and a little further right than the shot puts it.
  // The measured values are 0.05 / 0.255; keep them here so the nudge stays legible as one.
  left: 0.07, // from the 0.8 box's left edge (measured 0.05, +0.02 right)
  bottom: 0.285, // above the bottom of the frame (measured 0.255, +0.03 up)
  width: 0.5, // where a long line wraps (the shot wraps between 0.491 and 0.517)
} as const;

/**
 * The in-game CHAT display — a **different frame from the message area above**, and that is
 * the whole point of this block.
 *
 * The engine says so twice over. `Game.dll` has `.\CChatDisplay.cpp` sitting next to
 * `.\CMessageFrame.cpp` (docs/reverse-engineering/game-dll-thread.md), and the frame natives
 * expose the two separately: `ORIGIN_FRAME_CHAT_MSG` is what a map hides to silence player
 * chat while trigger text keeps coming (hiveworkshop "Hiding ingame chat", thread 321746),
 * and `ORIGIN_FRAME_UNIT_MSG` is the trigger dialog. We had chat and trigger text sharing one
 * DOM column, so a line of chat SHOVED the map's own messages up the screen — which the real
 * client never does, because the two stacks do not know about each other.
 *
 * Where it goes: down the game frame's LEFT edge, resting just above the idle-worker button,
 * and — like the message area — pinned by its BOTTOM so the stack grows upward and the newest
 * line stays at one fixed spot. No file states this position: like the hero bar and the chat
 * entry line, the chat display is one of `CGameUI`'s programmatic frames and no .fdf declares
 * it. So this is the developer's call rather than a measurement, written here as two numbers
 * so it can be moved in one place if a capture of the real client ever settles it.
 *
 * It may well overlap the message area once both stacks are deep, and that is fine — they are
 * two frames drawn over the same world, not two halves of one column. What must never happen
 * again is one of them MOVING the other.
 *
 * `left` is measured from the SCREEN's left edge (not the 0.8 box's), because hard left is the
 * point of it. It is far enough left to run down the hero bar's own column (which ends at
 * `HERO_BAR.left + HERO_BAR.slot` ≈ 0.044) — asked for, and the same trade as the overlap
 * with the message area: a hero's portrait may end up behind a line of chat.
 */
/** Where the dev tools drawer (ui/devTools.ts) hangs: from just under the resource bar down to
 *  just above the console band, so it never covers the command card. Ours, not the game's. */
const DEV_TOOLS_AREA = { top: 0.032, bottom: CONSOLE_BAND_H + 0.006 } as const;

const VOICE_AREA = {
  right: 0.012,
  /** Just above the console band's top edge, so the plates float over the world beside the
   *  command card rather than covering a button. */
  bottom: CONSOLE_BAND_H + 0.012,
  width: 0.26,
  plate: 0.026,
  gap: 0.004,
} as const;

const CHAT_AREA = {
  left: 0.022, // hard against the frame's edge, hero bar or no hero bar
  /** Clear of the idle-worker button — the one thing standing in this strip. `style.css` hangs
   *  it 42 px above the minimap socket and draws it 68 px tall (1080p pixels, the same unit the
   *  hero bar is stated in), and the socket's own top is where `ConsoleUI.fdf` puts it; the
   *  90 px on top of that is how far above the button the lowest line of chat rides. */
  bottom: CONSOLE_ZONES.minimap.y + CONSOLE_ZONES.minimap.h + (42 + 68 + 90) * HERO_PX,
  width: 0.42, // where a long line wraps
} as const;

/**
 * `UI\MiscUI.txt` **[FontHeights]**, by its own keys — the sizes for the frames the engine
 * builds in code rather than out of a .fdf, which is why they are in a text file at all
 * ("To change the font height of a frame created in the FrameDef files, you will need to
 * look in the appropriate .fdf file"). Every one is a fraction of the 0.6-tall UI space, so
 * each becomes a length off --stage-h and none of them is a pixel count.
 *
 * The TOOLTIP block is why that sentence in the file matters: **no .fdf declares the command
 * tooltip at all** (docs/tooltips.md). It is one of `CGameUI`'s programmatic frames, so these
 * three keys are the only place the game states its type sizes — and it states all three the
 * SAME, which is the shape of the real slab: the name line is not drawn larger than the body.
 */
const FONT_HEIGHTS = {
  /** "single line of error text that appears above the console" — the gold refusal line. */
  WorldFrameMessage: 0.015,
  /** "large upkeep text that appears below the time of day indicator" (`showUpkeep`). */
  WorldFrameTopMessage: 0.024,
  /** "small text that is used for in-game trigger based dialog" — the message area. */
  WorldFrameUnitMessage: 0.015,
  /** "in-game chat text" — what a received chat line is drawn at, in that same area. */
  WorldFrameChatMessage: 0.013,
  /** "chat edit bar text" — the line being typed. */
  ChatEditBar: 0.013,
  /** "tooltip name (first line)" — a command button's `Tip`. */
  ToolTipName: 0.011,
  /** "tooltip description and ubertip" — the body. Same size as the name. */
  ToolTipDesc: 0.011,
  /** "tooltip cost value" — the gold/lumber/food/mana numbers. Same size again, which is
   *  what sizes the cost ICONS too: in the real client a `ToolTip*Icon` is the height of the
   *  digit beside it, not the 32-texel art at its own resolution. */
  ToolTipCost: 0.011,
  /** The WORLD hover slab's three pieces — "player name on unit tooltip", "unit name on unit
   *  tooltip", "description text on unit tooltip". All 0.011 as well, so one length serves
   *  every line of it (`.uht-line`); they are listed apart here because the game lists them
   *  apart, and a localized or modded install may pull them apart again. */
  UnitTipPlayerName: 0.011,
  UnitTipUnitName: 0.011,
  UnitTipDesc: 0.011,
  /** "'Inventory' text above your inventory". */
  Inventory: 0.011,
} as const;

/**
 * The tooltip SLAB's geometry — in the same 0.6-tall UI space as its type, because a pixel
 * count here is only right on one monitor. The frame is programmatic, so no file states these
 * for the tooltip itself; what settles them is the ART plus the one FDF that dresses the
 * IDENTICAL strip, `Glue/BattleNetChatActionMenu.fdf`'s ActionMenuBackdrop.
 *
 * `human-tooltip-border.blp` is a **128×16 strip of eight 16×16 tiles**, and reading its alpha
 * is what makes the numbers below make sense:
 *
 *   • tiles 0/2 are a plain vertical stroke at texels 1–4 (`.+##+.`), 1/3 the same at 9–12 —
 *     UNIFORM along the run, so the edges are TILED rather than stretched (the two are
 *     pixel-identical for this art, but tiling is what the engine does with a BackdropEdgeFile
 *     and what the rest of our nine-patches do);
 *   • tiles 4–7 are the corners, each a rounded arc drawn inside the same 16 texels.
 *
 * So only 4 of the band's 16 texels carry ink and only 2 of those are opaque — which is why
 * the real client's frame reads as a THIN gold rule even though the nine-patch is wide.
 *
 * `band` is **fitted to the real client's pixels**. It was first read off the arc against the
 * type (~0.55 em, 0.0067), which drew the rule visibly THINNER than the original: a 1.30.4 shot
 * at 2000×1500 (issue #245's Time of Day slab) fits the tile's own alpha/colour profile at
 * **1.6 px per texel on all three edges it shows** — a 3-pixel gold rule between two dark ones —
 * and ours, re-rendered at candidate bands and fitted the same way, lands there at 0.0093 (the
 * fit reads 1.52 at 0.0089 and 1.65 at 0.0096). So the band is ~0.84 em, not 0.55. The bnet
 * twin's `BackdropCornerSize 0.016` is 1.7× that and was tried — it draws a fat rounded frame
 * nothing like the reference. Which figures: that frame dresses a 0.18 × 0.2 CONTEXT MENU, and
 * 0.016 is exactly the tile at 1:1 on a 600-tall screen, so it is the art's own resolution
 * rather than a statement about the tooltip. The tooltip draws the same tile smaller.
 */
const TOOLTIP_BOX = {
  /** The band — the tile's 16 texels drawn at this height, so the gold is an eighth of it and
   *  the ink a quarter. Fitted to the real client's pixels (above): 1.6 px/texel at 1500 tall. */
  band: 0.0093,
  /** `BackdropBackgroundInsets` in spirit — how far inside the frame's OUTER edge the fill
   *  starts, so the fill underlaps the band's inner half. A third of the band, as the bnet
   *  twin's 0.005-against-0.016 is, and as the same 1.30.4 shot shows: the slate starts just
   *  under the inner dark texel, with the map darkened between it and the gold. */
  bgInset: 0.003,
  /** Text inset from the FILL's edge. The bnet twin anchors its first label 0.0095 in from the
   *  frame corner; the reference shot's text clears the stroke by about the stroke's own width
   *  again, which is what this is. */
  pad: 0.005,
  /**
   * Where a line WRAPS, in ems of the tooltip's own type.
   *
   * Read off the reference shot of the real client rather than guessed: an Ancient of War's
   * Ubertip breaks after "Keeper of primary assault troops. Trains Archers," — 48 characters —
   * where ours broke at 35. Stated in ems (not in UI units) because that IS the relationship
   * the shot shows: the box is as wide as the text it has to fit, so it tracks ToolTipDesc and
   * cannot drift out of step with it. The number itself is OURS; the shot is what it matches.
   *
   * 24 honoured that break and was still a word short for the info panel's slabs, which share
   * this box: four more breaks off the real client pin it tighter. Measured in Friz Quadrata
   * against ToolTipDesc, the CONTENT (this less both `pad`s, 0.9 em) must fit "Hero attacks do
   * reduced damage to Fortified armor." whole (24.3 em) and "Heroes take reduced damage from
   * Piercing, Magic," (24.0), and must break "Normal attacks do extra damage against Medium" before
   * "armor," (26.4) and "…Magic," before "Siege" (26.9). 26.25 sits in the middle of that window.
   */
  wrapEm: 26.25,
  /** …and a floor, so a one-word tip ("Cancel") isn't a tall sliver. Ours. */
  minEm: 13,
} as const;

/** A length stated in the game's 0.6-tall UI space, as CSS that scales with the game frame
 *  (--stage-h IS that 0.6) rather than a pixel count that only holds on one monitor. */
const uiPx = (v: number): string => `calc(var(--stage-h) * ${v / UI_HEIGHT})`;
/** …and a height above the frame's bottom that is really a height above the CONSOLE: it comes down
 *  with the console's top edge when "HUD Scale" draws it smaller (`--console-drop`, style.css). */
const overConsole = (v: number): string => `calc(var(--stage-h) * ${v / UI_HEIGHT} - var(--console-drop, 0px))`;

/**
 * The chat ENTRY line — the box the player types into, prompted "Message:" / "To All:".
 *
 * It is not part of the message column, which is what we had assumed: in the real client it
 * is a box of its own, **centred** on the frame and sitting on the console's top edge, while
 * the messages stay over on the left. Measured off a shot of the real client (a single-player
 * match, so the prompt is `COLON_MESSAGE_SINGLEPLAYER`), scaled by the minimap socket the
 * console art punches (CONSOLE_ZONES.minimap, 0.139 wide) and expressed in the same 0.6-tall
 * UI space as everything else here:
 *
 *   • 0.4 wide — exactly half the console's 0.8 — with its edges landing on 0.201 and 0.603
 *     of that box, i.e. centred to within a measuring error.
 *   • its bottom edge at 0.142, which is where the console's MIDDLE slice stops being drawn
 *     (ConsoleUI.fdf gives that slice `Height 0.15`, and its top texels fade out) — so the
 *     box rests on the console rather than floating over it.
 *
 * The art is the tooltip backdrop: `war3skins.txt` has no chat-edit-box key at all, and the
 * frame is one of `CGameUI`'s programmatic ones (no .fdf declares it), so it borrows
 * `ToolTipBorder` + `ToolTipBackground` — `human-tooltip-border.blp` and its background twin.
 * Despite the name those are not per-race: both keys live in war3skins' **[Default]** section
 * and no race section overrides them, so every race types into the human frame.
 */
const CHAT_BAR = {
  width: 0.4,
  height: 0.029,
  bottom: 0.142,
  padX: 0.004, // the prompt's inset from the frame (measured: 6px of a 1532 px/unit shot)
} as const;

// On-screen message log tuning.
const MSG_MAX = 16; // max lines kept on screen at once (WC3 scrolls the oldest off)
// The chat display holds fewer: it starts low on the screen (CHAT_AREA) and grows up, so a
// deep stack climbs towards the top of the frame instead of scrolling off it.
const CHAT_MAX = 8;
const MSG_DEFAULT_SECS = 12; // how long an untimed DisplayTextToPlayer line lingers
// How long an expiring chat line takes to fade away once its time is up. OURS: the chat display
// lets a line go gradually rather than blinking it off, and no file states for how long (there
// is no FDF for CChatDisplay — see CHAT_AREA). Kept in step with `.hud-chatline.fading`.
const CHAT_FADE_SECS = 1;
const ERROR_SECS = 2.5; // how long the gold command-error line above the console holds
/**
 * The big upkeep line under the clock (`showUpkeep`) — MiscUI.txt [FontHeights]
 * `WorldFrameTopMessage`, "large upkeep text that appears below the time of day indicator".
 * Like the tooltip, it is a programmatic frame: the type size is the file's, the rest is not.
 * `top` is MEASURED off a shot of the real 1.30.4 client at 4:3 (the "Low Upkeep" line's centre
 * sits 0.062 of the 0.6-tall UI space down from the top, so a 0.024 line box starts at 0.050);
 * `secs` — how long it holds before fading — is OURS, nothing states it.
 */
const TOP_MESSAGE = { top: 0.05, secs: 3 } as const;

/** Escape HTML, then translate WC3 text colour codes to spans: `|cAARRGGBB…|r`
 *  wraps a coloured run (alpha ignored), `|n`/`|N` is a line break, `||` a literal
 *  pipe. Anything malformed is left as text. Any spans left open are closed. */
function formatColorCodes(text: string): string {
  const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  let out = "";
  let open = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "|" && i + 1 < text.length) {
      const n = text[i + 1];
      if (n === "|") { out += "|"; i += 1; continue; }
      if (n === "n" || n === "N") { out += "<br>"; i += 1; continue; }
      if (n === "r" || n === "R") { if (open > 0) { out += "</span>"; open--; } i += 1; continue; }
      if ((n === "c" || n === "C") && i + 9 < text.length) {
        const hex = text.slice(i + 2, i + 10);
        if (/^[0-9a-fA-F]{8}$/.test(hex)) {
          out += `<span style="color:#${hex.slice(2)}">`;
          open++;
          i += 9;
          continue;
        }
      }
    }
    out += esc(ch);
  }
  while (open-- > 0) out += "</span>";
  return out;
}

/**
 * The tooltip slab's dress as custom properties, for a hover hint OUTSIDE a match (issue #156:
 * the Options screen's hotkey editor button). In a match `GameHud.applyWidgetSkin` lifts the
 * same art and geometry to `:root`; the menus have no HUD, so `setGameTipSkin` (ui/gameTip.ts)
 * puts these on the slab itself instead. Same border strip, same fill, same band and type —
 * the "Cancel" slab and this one are one tooltip. Null without an install to read the art from.
 */
export function tooltipSkinVars(blpCanvas: (path: string) => HTMLCanvasElement | null): Record<string, string> | null {
  const strip = blpCanvas(TOOLTIP_BORDER);
  const border = strip ? sliceTooltipBorder(strip) : null;
  const bg = blpCanvas(TOOLTIP_BACKGROUND);
  const fill = bg ? tooltipFill(bg) : null;
  if (!border || !fill) return null;
  return {
    "--hud-tooltip-border": `url(${border})`,
    "--hud-tooltip-fill": fill,
    "--tt-band": uiPx(TOOLTIP_BOX.band),
    "--tt-bg-inset": uiPx(TOOLTIP_BOX.bgInset),
    "--tt-pad": uiPx(TOOLTIP_BOX.pad),
    "--font-UnitTipDesc": uiPx(FONT_HEIGHTS.UnitTipDesc),
  };
}

const BORDER_TILE = 16;
function sliceTooltipBorder(strip: HTMLCanvasElement): string | null {
  if (strip.width < BORDER_TILE * 8 || strip.height < BORDER_TILE) return null;
  const out = document.createElement("canvas");
  out.width = out.height = BORDER_TILE * 3;
  const ctx = out.getContext("2d")!;
  const tile = (index: number, dx: number, dy: number, rotate = false): void => {
    ctx.save();
    ctx.translate(dx, dy);
    if (rotate) {
      ctx.translate(BORDER_TILE, 0); // quarter-turn clockwise about the tile's centre
      ctx.rotate(Math.PI / 2);
    }
    ctx.drawImage(strip, index * BORDER_TILE, 0, BORDER_TILE, BORDER_TILE, 0, 0, BORDER_TILE, BORDER_TILE);
    ctx.restore();
  };
  tile(4, 0, 0); // upper-left        tile(2, top)        tile(5, upper-right)
  tile(2, BORDER_TILE, 0, true);
  tile(5, BORDER_TILE * 2, 0);
  tile(0, 0, BORDER_TILE); // left     (centre stays clear) tile(1, right)
  tile(1, BORDER_TILE * 2, BORDER_TILE);
  tile(6, 0, BORDER_TILE * 2); // bottom-left  tile(3, bottom)  tile(7, bottom-right)
  tile(3, BORDER_TILE, BORDER_TILE * 2, true);
  tile(7, BORDER_TILE * 2, BORDER_TILE * 2);
  return out.toDataURL();
}

/** An ability's whole cooldown as its tooltip prints it: "8s", "7.9s", "180s". One decimal at
 *  most, and only when it says something, since a map's percentage off a cooldown is rarely whole. */
const cooldownText = (s: number): string => `${Math.max(0.1, Math.round(s * 10) / 10)}s`;

/** The number on a cooldown sweep — an ability's, an item's, or a shop ware's restock. WC3
 *  counts them all down in WHOLE seconds, and rounds UP, so a fresh 20s cooldown reads "20"
 *  and the last tick reads "1" (never "0.4"). One rule for every sweep on the HUD. */
function cdSeconds(secondsLeft: number): string {
  return String(Math.ceil(secondsLeft));
}

/**
 * A count badge: the boxed number WC3 stamps into the bottom-right corner of an icon
 * whenever that icon stands for a QUANTITY of something — an item's charges, a shop's stock,
 * a mercenary camp's, the unspent skill points on the hero-bar portrait and on the
 * learn-skill button that opens the ability list.
 *
 * The box is the game's own art, and it is one art for all of them: `UI\war3skins.txt`
 *
 *     CommandButtonNumberOverlay=UI\Widgets\Console\Human\CommandButton\human-button-lvls-overlay.blp
 *
 * a 32×32 texture whose opaque part is a gold frame around a translucent black fill, inset
 * 3-4 texels from every edge — the frame's own padding is what holds it off the icon's
 * corner, so nothing here offsets it. Named by KEY rather than by path, like the rest of
 * `CONSOLE_ART`, so a skin's override applies.
 *
 * **Its size is a texel count, not a taste call.** The overlay is 32 texels square and the
 * command button it sits on is 64, so drawn at its own resolution the box is exactly HALF
 * the button — which is what `.hud-count-badge` is written as. Its opaque frame is then
 * 26/64 across and 24/64 tall, and its centre lands dead in the middle of the box, which is
 * why the numeral is simply centred in it.
 *
 * The inner span is what carries the number: the box has to be able to hide itself when
 * there is nothing to count (an empty gold frame is not something the game ever draws), and
 * a bare `textContent` write on the box would take its background with it. Use `setCount`.
 */
function countBadge(): HTMLSpanElement {
  const box = document.createElement("span");
  box.className = "hud-count-badge";
  box.hidden = true;
  box.appendChild(document.createElement("span"));
  return box;
}

/** Put `text` in a `countBadge`, hiding the whole box when there is nothing to say. */
function setCount(box: HTMLElement, text: string): void {
  // Written only when it CHANGES: the hero bar and the idle-worker badge call this every frame,
  // and assigning `textContent` replaces the text node even with the same string — a DOM
  // mutation, and a style pass, per badge per frame for nothing.
  const label = box.firstElementChild!;
  if (label.textContent !== text) label.textContent = text;
  const hide = text === "";
  if (box.hidden !== hide) box.hidden = hide;
}

/** Past this, a pool prints as the CURRENT value alone. See `poolReadout`. */
const POOL_PAIR_MAX = 9999;

/**
 * WC3 tints every health readout green→yellow→red by fraction, at these two thresholds
 * (render/worldOverlays.ts holds the same rule for the floating bars, where a TEAM-coloured
 * bar is a third state this has nothing to say about).
 *
 * One function for every place the console draws a health level — the hero bar, the group
 * grid, a transport's cargo pockets and the HP number under the portrait — because they are
 * one rule and four copies of a ternary is four chances for them to stop agreeing.
 */
function barState(frac: number): "green" | "yellow" | "red" {
  return frac > 0.6 ? "green" : frac > 0.3 ? "yellow" : "red";
}

/**
 * One of the two numbers under the portrait — hit points, or mana.
 *
 * The strips the console art cuts out below the arch (issue #92) are only as wide as the arch
 * itself, which is about seven glyphs at the size the game draws them in. "current / max" fits
 * every melee pool there is (the deepest in the game is the Castle's 2200 HP), so that is the
 * form the readout wears. A custom map's 1500000-HP boss does not fit: the pair wrapped onto a
 * second line and spilled down over the mana strip (issue #99). Past four digits we drop the
 * "/ max" half and print the current value alone — the half that moves, and the half a player
 * is reading. Gated on `max`, not on `cur`, so a unit at full and the same unit at a sliver
 * read the same way instead of the label changing shape as it takes damage.
 *
 * `cur` comes in already rounded, because the two pools round opposite ways: HP ceils (a unit
 * with anything left alive never reads "0") and mana floors (a spell you cannot afford yet
 * never reads as affordable).
 */
function poolReadout(cur: number, max: number): string {
  if (max <= 0) return "";
  // The CEILING is a derived float and the client never prints a fraction of one: Masonry's
  // `rhpo` is +10% of the base pool, so the Arcane Vault's 485 becomes a real 533.5. So it is
  // rounded for the readout — and `cur` is clamped to what that rounding shows, because it
  // arrives CEILED and would otherwise print a point OVER a maximum the unit is sitting
  // exactly on. (The float noise the same step used to leave behind — 1500 x 1.1 =
  // 1650.0000000000002, printed in full — is gone at the source; see SimWorld.snapPool.)
  const cap = Math.round(max);
  const shown = Math.min(cur, cap);
  return cap > POOL_PAIR_MAX ? String(shown) : `${shown} / ${cap}`;
}

/** How many rows of fill the client shows inside the frame, and so how many the slab is
 *  point-sampled down to here. Its 16 rows are two of white over twelve of flat grey over
 *  two dark ones; squeezed into a 5px bar by a smooth resize, the white pair averages away
 *  and the bar loses the lit top edge the client has. Sampling instead of blending keeps it
 *  — 255 / 151 / 151 / 152 / 91, against the client's measured 255 / 151 / 151 / 151 / 142. */
const STATBAR_ROWS = 5;

/**
 * Multiply a grey bar-fill texture by one bar colour — the whole of what the engine does to
 * every bar it draws, from the slabs floating over units to the hero's XP bar.
 *
 * `rows` is how tall to bake it. Only the floating status bar needs it: its slab is squeezed
 * into five screen pixels, and a smooth resize there averages the white top pair away (see
 * STATBAR_ROWS). Everything else keeps the texture's own height.
 */
function bakeStatBarFill(fill: HTMLCanvasElement, tint: readonly number[], rows = fill.height): string {
  const w = fill.width;
  const out = document.createElement("canvas");
  out.width = w;
  out.height = rows;
  const ctx = out.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(fill, 0, 0, w, rows);
  const img = ctx.getImageData(0, 0, w, rows);
  for (let i = 0; i < img.data.length; i += 4) {
    for (let k = 0; k < 3; k++) img.data[i + k] = (img.data[i + k] * tint[k]) / 255;
  }
  ctx.putImageData(img, 0, 0);
  return out.toDataURL();
}

/** How opaque the tooltip slate is drawn. OURS, and deliberately above the texture's own
 *  195/255 (0.765): the developer's call (2026-11-13) — with our brighter, not-yet-fixed-function
 *  map behind it (docs/lighting.md) the BLP's alpha let too much terrain through every slab, hint
 *  and observer panel. The COLOUR stays the texture's. See docs/tooltips.md. */
const TOOLTIP_FILL_ALPHA = 0.9;

/** The tooltip fill is a flat colour stored as a 64×64 texture — read its one pixel
 *  rather than hardcoding it. (Measured: rgba(24, 34, 49, 195).) Its alpha is replaced
 *  by TOOLTIP_FILL_ALPHA, never lowered below the texture's own. */
function tooltipFill(bg: HTMLCanvasElement): string | null {
  const p = bg.getContext("2d")!.getImageData(0, 0, 1, 1).data;
  const alpha = Math.max(p[3] / 255, TOOLTIP_FILL_ALPHA);
  return `rgba(${p[0]}, ${p[1]}, ${p[2]}, ${alpha.toFixed(3)})`;
}

/** Crop war3mapMap.blp down to the map itself.
 *
 *  The World Editor always writes a SQUARE minimap image (256×256 in every stock
 *  melee map) with the map's PLAYABLE AREA contain-fitted into it and the leftover
 *  margins left fully transparent. Verified against the real maps: (2)BootyBay's
 *  playable area is 160×72 tiles (its grid 192×96), and its alpha goes solid at
 *  y=70 = (256 − 256·72/160) / 2; (2)PlunderIsle's is 84×116 and goes solid at
 *  x=35. So the margins are exactly the letterbox, and cropping them leaves a canvas
 *  whose aspect equals the playable area's — which lets the dots canvas and the
 *  click→pan mapping share one rect with the picture (`HudDriver.mapBounds`). */
function cropMinimapLetterbox(src: HTMLCanvasElement, aspect: number): HTMLCanvasElement {
  const sw = aspect >= 1 ? src.width : Math.round(src.width * aspect);
  const sh = aspect >= 1 ? Math.round(src.height / aspect) : src.height;
  if (sw >= src.width && sh >= src.height) return src; // square map: no letterbox
  const out = document.createElement("canvas");
  out.width = sw;
  out.height = sh;
  const sx = (src.width - sw) / 2, sy = (src.height - sh) / 2;
  out.getContext("2d")!.drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
  return out;
}

// WC3 maps the 2×3 inventory onto the numpad's matching 2×3 block: 7/8 top, 4/5
// middle, 1/2 bottom. Drives both the hotkeys and the tooltip's "(NumPad 7)" hint.
const INVENTORY_NUMPAD: readonly number[] = [7, 8, 4, 5, 1, 2];

/** The drag payload an inventory slot puts on the clipboard when it is dragged out of the
 *  pockets — the slot index, and nothing else; where it is DROPPED decides what happens. A
 *  custom MIME type rather than "text/plain" so a stray drag from elsewhere in the page (a
 *  chat selection) can never be mistaken for an item. */
const INV_DRAG_TYPE = "application/x-openwar3-item-slot";

const MINIMAP_SIZE = 168; // px along the minimap canvas's LONGEST side
/** Dots-canvas pixels to one UI unit — the unit the minimap's MODELS are authored in (ui/minimapModel.ts).
 *  The canvas's longest side spans the console's minimap socket, which is square. */
const MINIMAP_PX_PER_UNIT = MINIMAP_SIZE / CONSOLE_ZONES.minimap.w;
const DOTS_PERIOD = 100; // ms between minimap dot redraws
const TEXT_PERIOD = 250; // ms between resource/info text refreshes

/** The minimap fog's one-call lattice read (GameHud.paintFog). On, unless a live A/B turns it off
 *  to ask the driver pixel by pixel as it used to — it changes what a redraw COSTS and never
 *  what it paints (docs/perf-research.md). */
export const MinimapFogGrid = { enabled: true };

export class GameHud {
  private root: HTMLDivElement;
  private selName!: HTMLDivElement;
  private selSub!: HTMLDivElement; // "Level N" (heroes)
  private xpBar!: HTMLDivElement; // hero XP / summon-timer track
  private xpFill!: HTMLDivElement;
  private xpText!: HTMLDivElement; // "Level N  into/span" or "Summoned Unit (Ns)" — inside the bar
  private selStats!: HTMLDivElement;
  private attackStat!: StatBlock;
  private rankStat!: StatBlock; // a caster's "Rank:" card, in the hero attributes' place
  /** The mine's "Gold:" row — `infocard-gold.blp` over COLON_GOLD, a Damage/Armor-shaped
   *  block shown only for a gold mine (and an Entangled / Haunted one with nobody inside). */
  private goldStat!: StatBlock;
  private armorStat!: StatBlock;
  private attrIconEl!: HTMLDivElement; // single icon (the hero's primary attribute)
  private attrLines!: HTMLDivElement;
  private allyBox!: HTMLDivElement; // a team-mate's building: its owner's resources
  private allyTitle!: HTMLDivElement;
  private allyRows: Partial<Record<"gold" | "lumber" | "supply", { icon: HTMLDivElement; value: HTMLSpanElement }>> = {};
  private allyUpkeep!: HTMLDivElement;
  private strLine!: HTMLDivElement;
  private agiLine!: HTMLDivElement;
  private intLine!: HTMLDivElement;
  private selStatus!: HTMLDivElement; // buff/aura/debuff status icons row
  private selStatusLabel!: HTMLDivElement; // its "Status:" lead (COLON_STATUS)
  private selStatusSlots: HTMLDivElement[] = [];
  private selHpText!: HTMLDivElement;
  private selMpText!: HTMLDivElement;
  private selCarry!: HTMLDivElement;
  private selDesc!: HTMLDivElement; // item description shown when a ground item is selected
  private selGrid!: HTMLDivElement; // multi-selection icon grid
  private selGridSlots: HTMLButtonElement[] = [];
  private selGridBars: Array<{
    art: HTMLDivElement;
    hp: HTMLDivElement;
    manaTrack: HTMLDivElement;
    mana: HTMLDivElement;
    more: HTMLSpanElement;
  }> = [];
  // Construction / training progress display.
  private progressWrap!: HTMLDivElement;
  private statusIcon!: HTMLDivElement;
  private builderBtn!: HTMLButtonElement; // the peon inside a structure under construction
  private statusLabel!: HTMLDivElement;
  private progressFill!: HTMLDivElement;
  private queueRow!: HTMLDivElement;
  private queueSlots: HTMLDivElement[] = [];
  private queueTrainable = false; // status icon shows a training job (not construction)
  private queueCancellable = false; // …and the queue is the local player's own, so a click cancels it
  // The cargo panel: one pocket per seat of the selected hold, rebuilt when the seat count
  // changes and refreshed in place every frame (docs/transports.md).
  private cargoGrid!: HTMLDivElement;
  private cargoPockets: Array<{ slot: HTMLButtonElement; art: HTMLDivElement; track: HTMLDivElement; fill: HTMLDivElement }> = [];
  private cargoHostId = 0; // the hold the pockets were last built for
  private cargoMeal: { name: string; desc: string } | null = null; // a Devour meal's pocket, or none
  private cargoMealHover = false;
  private portrait!: HTMLDivElement;
  private portraitCanvasEl!: HTMLCanvasElement;
  /** A transmission's speaker is in the portrait (mapViewer `consoleTalk`), so the bust is shown
   *  even with nothing selected. */
  private portraitForced = false;
  private dotsCanvas!: HTMLCanvasElement;
  private fogCanvas!: HTMLCanvasElement;
  private marksCanvas!: HTMLCanvasElement;
  private marksKey = ""; // what the marker layer was last painted with
  private marksReady = 0; // bumped as a marker's art lands, so the layer repaints with it
  private readonly markerSprites = new MarkerSprites(() => void this.marksReady++);
  private minimapCssWidth = 0; // the map picture's width on screen (`fitMinimap`)
  // Minimap frame (the console zone) and the map picture contain-fitted inside it.
  private minimapBox?: HTMLDivElement;
  private minimapView?: HTMLDivElement;
  private minimapResize?: ResizeObserver;
  private minimapAspect = 1; // map width / height
  private hudTurn = 0; // a phone's alternating card / bag+heroes refresh (frame())
  private mmW = MINIMAP_SIZE; // dots-canvas backing store, sized to the map's aspect
  private mmH = MINIMAP_SIZE;
  private camRect?: HTMLDivElement; // the white camera box over the map picture (#112)
  private minimapDrag: number | null = null; // pointerId of a held left-press dragging the camera
  /** The Ally Color Mode button in the socket right of the minimap (buildAllyColorButton).
   *  Absent with no install mounted: the socket is part of the console ART. */
  /** The minimap's button column, each with the socket it sits in (see minimapButtonSocket). */
  private minimapButtonZones: Array<[HTMLButtonElement, { x: number; y: number; w: number; h: number }]> = [];
  private idleWorkerBadge!: HTMLButtonElement;
  private idleWorkerCount!: HTMLSpanElement;
  /** The hero bar's seven slots (issue #95), built once and shown per living hero. */
  private heroSlots: Array<{
    slot: HTMLDivElement;
    btn: HTMLButtonElement;
    fx: HTMLCanvasElement;
    points: HTMLSpanElement;
    bars: HTMLDivElement;
    hp: HTMLDivElement;
    mana: HTMLDivElement;
    hpFill: HTMLDivElement;
    manaFill: HTMLDivElement;
    /** What refreshHeroBar last wrote, so an unchanged frame writes nothing. */
    lastArt?: string | null;
    lastHp?: number;
    lastMana?: number;
  }> = [];
  private idleIconSet = false; // worker icon lazily applied once
  /** The console was last dressed for a STOPPED world (`worldPaused`): every button's art is
   *  its DIS* twin. Kept so the toggle can drop the caches that would otherwise hold the art. */
  private pauseArt = false;
  private cmdTooltip!: HTMLDivElement; // the ONE tooltip slab, above the command card
  private invHover = -1; // inventory slot under the cursor (-1 = none), so its tooltip can refresh
  /** Command-card slot under the cursor (-1 = none), so its tooltip can refresh IN PLACE: the
   *  cost row reddens and un-reddens with the stash and the "Requires:" line comes and goes
   *  while the cursor sits still, and `pointerenter` fires only when it moves. */
  private cmdHover = -1;
  private cmdNow: CommandButton[] = []; // the card as last read off the driver
  /** The gamepad's command-card selector (issue #162): the slot it is on (-1 = none), whether
   *  the D-pad currently owns X (`padLive` — the left stick takes it back), what it was last
   *  reset for (the selection and the card page), and what was last painted. */
  private padSlot = -1;
  private padLive = false;
  private padKey = "";
  private padPainted = "";
  /** What the slab was last given, so a per-frame re-show writes the DOM only on a change —
   *  every writer goes through `setTooltip`, or the memo would lie about what is on screen. */
  private tooltipHtml = "";
  private buffHover = -1; // Status-line slot under the cursor, so an expiring buff drops its tooltip
  /** Which info-panel ICON is under the cursor — Damage, Armor or the hero's primary attribute —
   *  so its slab re-reads the live numbers (a buff lands, a level comes in) while it is up. */
  private statHover: StatTip | null = null;
  /** Which training-queue icon is under the cursor — 0 the job in progress (the status icon),
   *  1..6 the queue slots — so its slab follows the queue as jobs finish and shift up. */
  private queueHover = -1;
  private queueTipped = false; // the status icon currently answers "Cancel" (a training job, not a building)
  private cmdSlots: HTMLButtonElement[] = [];
  private cmdLabels: HTMLSpanElement[] = []; // per-slot fallback text (icon-less buttons)
  private cmdCdOverlay: HTMLDivElement[] = []; // per-slot radial cooldown sweep
  private cmdCdText: HTMLSpanElement[] = []; // per-slot cooldown seconds count
  private cmdSweeps = Array.from({ length: 12 }, () => new SweepClock()); // …and where each sweep is drawn between the rules' steps
  private cmdCount: HTMLSpanElement[] = []; // per-slot corner count badge (skill points)
  private cmdHotkey: HTMLSpanElement[] = []; // per-slot corner key box ("Show hotkeys on command buttons")
  /** What the card was last DRAWN from — every field the drawing reads, slot by slot — and
   *  the printed-hotkey mode it was drawn under; "" forces a redraw (see refreshCommandCard). */
  private cmdKey = "";
  private cmdShown: CardFace[] = [];
  // Hero inventory: 6 slot buttons (2×3) with icon, charge badge, cooldown sweep.
  private invSlots: HTMLButtonElement[] = [];
  private invCount: HTMLSpanElement[] = []; // per-slot charge count badge
  private invHotkey: HTMLSpanElement[] = []; // …and the key that uses it
  private invCdOverlay: HTMLDivElement[] = []; // per-slot radial cooldown sweep
  private invCdText: HTMLSpanElement[] = []; // per-slot cooldown seconds count
  private invSweeps = Array.from({ length: 6 }, () => new SweepClock());
  /** Seconds of GAME time the frames have come to: what a cooldown sweep is drawn on. */
  private gameClock = 0;
  private invKey = "";
  /** The `UI-ModalButtonOn.mdx` sparkle, simulated once and blitted onto every lit button. */
  private modalFx!: ModalButtonFx;
  /** …and `HeroLevel.mdx`, the hero bar's own — a different model for a different job
   *  (war3skins `HeroBarPointModel` vs `CommandButtonAutocast`). See ui/heroLevelFx.ts. */
  private heroLevelFx!: HeroLevelFx;
  private cmdFx: HTMLCanvasElement[] = []; // per command slot, shown while the button is on
  /** The crest drawn over the six slots when the selection has no inventory. */
  private invCover!: HTMLDivElement;
  /** "Inventory" on the console art's plaque — only while there IS an inventory to title. */
  private invTitle: HTMLDivElement | null = null;
  private dotsT = 0;
  private textT = TEXT_PERIOD; // render immediately on first frame
  private lastSelId: number | null = null; // force a text refresh when selection changes
  private lastPanelStamp = 0; // …and when the group or the production queue does
  // On-screen message area (the "Game - Display text" trigger action target) — the map's own
  // lines, oldest scrolling off the top. Chat is NOT in here; see chatLog.
  private msgLog!: HTMLDivElement;
  // The in-game chat display (CChatDisplay / ORIGIN_FRAME_CHAT_MSG) — its own stack in its own
  // corner, so a line of chat never moves the map's messages. See CHAT_AREA.
  private chatLog!: HTMLDivElement;
  /** The voice plates (issue #133), down the right edge over the console. */
  private readonly voice = new VoiceHud();
  // The chat entry line under the message column (WC3 draws this one in engine code, not FDF).
  private chatBar!: HTMLDivElement;
  private chatPromptEl!: HTMLSpanElement;
  private chatInput!: HTMLInputElement;
  private chatTarget: ChatTarget = { scope: "all" };
  /** The sparks round the console's Quests button (ui/questButtonFx.ts). The canvas is ours;
   *  the console strip parks it on its button (`questGlow`). */
  private questFx!: QuestButtonFx;
  /** Who plain Enter talks to, once somebody has SAID so with a Tab in the entry line. Null
   *  until then, which is not the same as "all": with nothing chosen the audience follows the alliances, and a
   *  player who has allies is addressing them by default (`defaultChatTarget`). */
  private chatDefault: ChatTarget | null = null;
  private msgTimers = new Set<number>(); // pending auto-remove timeouts, cleared on dispose
  private chatTimers = new Set<number>(); // the same, for the chat display's own lines
  /** How to re-draw each chat line still on screen — see `refreshChatColors`. Weak, so a
   *  line that has expired or scrolled off takes its entry with it. */
  private chatRenders = new WeakMap<HTMLDivElement, () => string>();
  // The gold error line just above the console (WC3's SimpleMessage frame).
  private errLine!: HTMLDivElement;
  private errTimer = 0;
  private topLine!: HTMLDivElement;
  private topTimer = 0;

  constructor(parent: HTMLElement, private driver: HudDriver) {
    this.root = document.createElement("div");
    this.root.className = "hud";
    // The sparkle every "standing on" button wears — an autocast toggled on, a hero with a
    // skill point waiting. Built before the console and the hero bar because both hang their
    // overlays off it, and told once where its texture is.
    this.modalFx = new ModalButtonFx(driver.blpCanvas(MODAL_SPARK));
    this.questFx = new QuestButtonFx(driver.blpCanvas(MODAL_SPARK)); // the same spark texture
    // …and how far past a button's edge that effect reaches, so the stylesheet can inset the
    // overlay by the model's own geometry instead of a number typed twice.
    this.root.style.setProperty("--modal-fx-overhang", `${(MODAL_FX_OVERHANG * 100).toFixed(3)}%`);
    // The hero bar's indicator is a MODEL OF ITS OWN, not the same sparkle scaled: a pulsing
    // gold ring around the portrait with sparks spilling off all four of its edges. Same two
    // steps — build it with its textures, hand its overhang to the stylesheet.
    this.heroLevelFx = new HeroLevelFx(driver.blpCanvas(MODAL_SPARK), driver.blpCanvas(HERO_LEVEL_RING));
    // Unitless, not a percentage: the overlay is a SIBLING of the portrait rather than a child
    // of it (it draws behind), so it has no percentage box of its own to be inset from and the
    // stylesheet multiplies this by `--hero-btn` instead.
    this.root.style.setProperty("--herolevel-fx-overhang", HERO_LEVEL_FX_OVERHANG.toFixed(5));
    // The font heights `UI\MiscUI.txt` states for the frames the engine builds in code, handed
    // to the stylesheet as lengths (FONT_HEIGHTS). On `:root` rather than on the HUD root for
    // the same reason the tooltip's ART is (applyWidgetSkin): the world-space hover slab lives
    // in ui/stage.ts's world layer, a separate DOM subtree, and reads UnitTip* from here.
    for (const [key, height] of Object.entries(FONT_HEIGHTS)) {
      document.documentElement.style.setProperty(`--font-${key}`, uiPx(height));
    }
    // The tooltip slab's own geometry, in that same UI space (TOOLTIP_BOX) — and on `:root`
    // for the same reason, since the hover slab wears the same frame and the same inset.
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--tt-band", uiPx(TOOLTIP_BOX.band));
    rootStyle.setProperty("--tt-bg-inset", uiPx(TOOLTIP_BOX.bgInset));
    rootStyle.setProperty("--tt-pad", uiPx(TOOLTIP_BOX.pad));
    rootStyle.setProperty("--tt-wrap", `calc(var(--font-ToolTipDesc) * ${TOOLTIP_BOX.wrapEm})`);
    rootStyle.setProperty("--tt-min", `calc(var(--font-ToolTipDesc) * ${TOOLTIP_BOX.minEm})`);
    const skin = driver.consoleSkinned();
    this.root.append(
      this.buildConsole(skin),
      this.buildHeroBar(),
      this.buildAutoCameraBox(),
      // The dev tools. Built in every match but SHOWN only in single player (`cheatsAllowed`,
      // re-asked every frame — the LAN wire is attached after the HUD is built), and only once
      // asked for: typing `/dev` in chat toggles them (toggleDevTools), and the dev
      // server opens with them up when `?dev` is on the URL (the switch devBoot.ts reads).
      this.buildCheatPanel(),
      this.buildMessageLog(),
      this.buildChatLog(),
      this.buildVoice(),
      this.buildErrorLine(),
      this.buildTopMessage(),
    );
    // The chat line stands over the dialogs (z 6–7), which it may be typed across (`mayTalk`), so
    // it cannot live in `root`: that is one stacking layer under all of them, and the F10 menu
    // covered the words as they were typed.
    this.chatLayer.className = "hud-chat-layer";
    this.chatLayer.append(this.buildChatBar());
    parent.append(this.root, this.chatLayer);
    this.applyWidgetSkin();
    // A WATCHER gets the observer HUD in place of the console (issue #168). It adopts the three
    // pieces of the console it keeps — the minimap, the option buttons beside it and the Auto
    // Camera box — and the stylesheet hides the rest (`.hud-observer`).
    if (driver.isObserver()) {
      const minimap = this.root.querySelector<HTMLElement>(".hud-minimap");
      if (minimap && this.autoCamBox) {
        this.root.classList.add("hud-observer");
        this.observerHud = new ObserverHud(this.root, driver, {
          minimap,
          minimapButtons: this.minimapButtonZones.map(([b]) => b),
          autoCamera: this.autoCamBox.root,
        });
      }
    } else {
      // A touch screen's buttons (docs/android.md) — a player's only: a watcher has no town,
      // no army and nothing to order.
      if (touchControlsOn()) this.buildTouchButtons(this.root);
      // A PLAYER gets the observer's match clock too, in the same place under the medallion —
      // in every game but a campaign chapter (a mission is not a match against the clock).
      // The clock is ours, not the 1.30.4 console's: the observer HUD's (issue #168), shared.
      this.matchClock = document.createElement("div");
      this.matchClock.className = "hud-match-clock";
      this.matchClock.style.top = uiPx(OBS.time);
      this.matchClock.style.fontSize = uiPx(OBS.score.font);
      this.matchClock.hidden = true;
      this.root.appendChild(this.matchClock);
    }
    // A console button is PRESSED, never FOCUSED. The browser hands keyboard focus to any
    // button on mousedown and then answers Enter by clicking the focused one — so the Allies
    // button, clicked once, re-opened its panel every time the player pressed Enter to chat,
    // and the chat line never came up. WC3's console has no focus ring and no such thing as
    // "the current button": every key means what it means. Refusing the mousedown's default
    // is what keeps focus where it was (the click itself still fires — only the default
    // action, the focus move, is declined), and it does the same for the numpad/hotkey
    // twins, which never went through the mouse at all. Text fields are the one exception,
    // and they are the one thing left out: typing into the Allies gift boxes IS focus.
    //
    // Asked of the whole DOCUMENT for as long as there is a match, not of this root: the four
    // buttons along the top (Quests, Menu, Allies, Chat), the panels they open and a map's own
    // frames are FrameDef frames mounted outside it, each a `role="button"` that answers Enter
    // and Space itself (ui/fdf/render.ts wireButton) — so Menu, clicked and closed, took the next
    // Enter for itself and opened again in place of the chat line.
    document.addEventListener("mousedown", this.refuseFocus, true);
    window.addEventListener("keydown", this.onChatKey, true);
    window.addEventListener("keydown", this.onKey);
    // Keyup and blur are NOT gated the way `onKey` is (hidden console, open dialog, typing):
    // whatever swallows the press, a hold that has already begun must always be released.
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.endFollow);
    this.unwatchPress = watchPress();
  }

  /** Takes the console's press watcher back off `window` — see `watchPress`. */
  private unwatchPress: () => void = () => {};

  /** Hand the real console/tooltip textures to the stylesheet as custom properties.
   *  Each is optional: without a mounted install the CSS keeps its own placeholder
   *  chrome, so the `.skinned` classes gate every rule that needs the art. */
  private applyWidgetSkin(): void {
    const active = this.driver.blpUrl(ACTIVE_BUTTON);
    if (active) {
      this.root.style.setProperty("--hud-activebutton", `url(${active})`);
      this.root.classList.add("hud-activebutton-skinned");
    }
    const strip = this.driver.blpCanvas(TOOLTIP_BORDER);
    const border = strip ? sliceTooltipBorder(strip) : null;
    const bg = this.driver.blpCanvas(TOOLTIP_BACKGROUND);
    const fill = bg ? tooltipFill(bg) : null;
    if (border && fill) {
      // Lift these to :root (not just the HUD root) so the world-space hover slab —
      // which lives in ui/stage.ts's world layer, a separate DOM subtree — is skinned
      // by the same nine-patch as the command-card tooltip. The body class gates the
      // hover slab's `.skinned` look purely in CSS, so rts.ts needn't know about art.
      document.documentElement.style.setProperty("--hud-tooltip-border", `url(${border})`);
      document.documentElement.style.setProperty("--hud-tooltip-fill", fill);
      document.body.classList.add("hud-tooltip-skinned");
      this.cmdTooltip.classList.add("skinned");
    }
    this.applyStatBarSkin();
    this.applyConsoleWidgetSkin();
  }

  /** Hand the console's widget art to the stylesheet: the training-queue border, the two
   *  progress-bar frames, the tinted big-bar fills and the inventory cover. All of it is
   *  named by war3skins KEY (`CONSOLE_ART`) so the race sections apply. */
  private applyConsoleWidgetSkin(): void {
    const url = (key: string): string | null => this.driver.blpUrl(this.driver.skinPath(key));
    const queue = url(CONSOLE_ART.queueBorder);
    const barBorder = url(CONSOLE_ART.bigBarBorder);
    const barFill = this.driver.blpCanvas(this.driver.skinPath(CONSOLE_ART.bigBarFill));
    if (!queue || !barBorder || !barFill) return; // no install: the CSS placeholders stand
    const root = document.documentElement.style;
    root.setProperty("--hud-queue-border", `url(${queue})`);
    root.setProperty("--hud-bigbar-border", `url(${barBorder})`);
    // The big-bar fill ships grey, for the engine to multiply by whichever bar is using it —
    // the same trick the floating status bars use, so it bakes the same way.
    for (const [name, tint] of Object.entries(BIGBAR_TINT)) {
      root.setProperty(`--hud-bigbar-${name}`, `url(${bakeStatBarFill(barFill, tint)})`);
    }
    const buildBorder = url(CONSOLE_ART.buildBarBorder);
    const buildFill = url(CONSOLE_ART.buildBarFill);
    if (buildBorder && buildFill) {
      root.setProperty("--hud-buildbar-border", `url(${buildBorder})`);
      root.setProperty("--hud-buildbar-fill", `url(${buildFill})`);
    }
    const cover = url(CONSOLE_ART.inventoryCover);
    if (cover) root.setProperty("--hud-inventory-cover", `url(${cover})`);
    const noCapacity = url(CONSOLE_ART.inventoryNoCapacity);
    if (noCapacity) root.setProperty("--hud-inventory-nocap", `url(${noCapacity})`);
    const cargo = url(CONSOLE_ART.cargoSlot);
    if (cargo) root.setProperty("--hud-cargo-slot", `url(${cargo})`);
    // The boxed number an icon wears in its corner (see countBadge). On :root and gated by a
    // class of its own rather than by `hud-widget-skinned`, because the badge is worn by the
    // HERO BAR too — which is not in the console, and is on screen with no console at all
    // during a cinematic.
    const number = url(CONSOLE_ART.numberOverlay);
    if (number) {
      root.setProperty("--hud-number-overlay", `url(${number})`);
      document.body.classList.add("hud-number-skinned");
    }
    document.body.classList.add("hud-widget-skinned");
  }

  /** Tint the status-bar slab once per bar colour and hand the four to the stylesheet.
   *  Lifted to `:root` for the same reason the tooltip's art is: the bars live in the world
   *  layer (ui/stage.ts), a DOM subtree the HUD does not own, and render/worldOverlays.ts
   *  should not have to know about art. */
  private applyStatBarSkin(): void {
    const fill = this.driver.blpCanvas(STATBAR_FILL);
    if (!fill) return; // no install mounted: the CSS placeholder bar stands
    const root = document.documentElement.style;
    for (const [state, tint] of Object.entries(STATBAR_TINT)) {
      root.setProperty(`--statbar-${state}`, `url(${bakeStatBarFill(fill, tint, STATBAR_ROWS)})`);
    }
    for (const [name, rows] of Object.entries(MANA_ROWS)) root.setProperty(`--statbar-${name}`, `url(${bakeRows(rows)})`);
    document.body.classList.add("hud-statbar-skinned");
  }

  /** One cost-row entry: the game's own tooltip icon plus the amount, turning red
   *  when the player can't currently pay it (WC3 tints the number, not the icon). */
  private costItem(kind: keyof typeof TOOLTIP_COST_ICON, value: number, available: number): string {
    if (!value) return "";
    const url = this.driver.blpUrl(TOOLTIP_COST_ICON[kind]);
    const icon = url ? `<img class="tt-cost-icon" src="${url}" alt="${kind}">` : "";
    const short = value > available ? " short" : "";
    return `<span class="tt-cost-item${short}">${icon}${value}</span>`;
  }

  dispose(): void {
    this.offHudLayout?.();
    for (const v of ["--hud-scale", "--console-drop"]) document.documentElement.style.removeProperty(v);
    this.touchAbort?.abort();
    this.observerHud?.dispose();
    this.devTools?.dispose();
    window.removeEventListener("keydown", this.onChatKey, true);
    window.removeEventListener("keydown", this.onKey);
    document.removeEventListener("mousedown", this.refuseFocus, true);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.endFollow);
    this.unwatchPress();
    this.minimapResize?.disconnect();
    for (const id of this.msgTimers) clearTimeout(id);
    this.msgTimers.clear();
    for (const id of this.chatTimers) clearTimeout(id);
    this.chatTimers.clear();
    clearTimeout(this.errTimer);
    this.root.remove();
    this.chatLayer.remove();
    // Removing the root is not enough: the skin classes and the art behind them were written
    // to `document.body` / `:root` (see applyTooltipSkin and its neighbours), because the
    // pieces they style — the world-layer hover slab, the floating status bars — are not in
    // this subtree. Those two elements outlive the match, so the HUD has to un-skin them, and
    // the blob URLs the properties hold are revoked with the scene right after this.
    document.body.classList.remove(
      "hud-tooltip-skinned", "hud-widget-skinned", "hud-statbar-skinned", "order-armed",
    );
    // …and so are the MiscUI font heights and the slab geometry, for the same reason: the
    // hover slab's type is sized from `:root`, so those live there too (`--font-` / `--tt-`).
    const root = document.documentElement.style;
    const OURS = ["--hud-", "--statbar-", "--font-", "--tt-"];
    for (const prop of [...root].filter((p) => OURS.some((prefix) => p.startsWith(prefix)))) {
      root.removeProperty(prop);
    }
  }

  /**
   * Take the interface off the screen (`ShowInterface(false)`, the letterbox) — all of it but
   * the MESSAGE column. A line the map prints is not part of the console: the game goes on
   * showing `DisplayTimedTextToPlayer` text under the bars, and a map's opening cinematic is
   * very often narrated that way and no other. Founders of the North's whole introduction and
   * tutorial are `DisplayTimedTextToForce` lines printed inside `CinematicModeBJ(true)`; with
   * the root hidden outright they were written into a column nobody could see, and the first
   * line a player read was the one printed after the bars lifted.
   */
  hide(): void {
    this.off = true;
    this.root.classList.add("hud-off");
    this.chatLayer.hidden = true;
  }

  show(): void {
    this.off = false;
    this.root.classList.remove("hud-off");
    this.chatLayer.hidden = false;
  }
  /** `hide()` is in force: nothing of the HUD but the message column is on screen. */
  private off = false;

  /** An armed order was executed (or cancelled) — release the button state. */
  clearOrderMode(): void {
    this.setArmed(false);
  }

  /** One drawn frame: `dtMs` of the player's time, `worldMs` of the world's (0 while it is stopped). */
  frame(dtMs: number, worldMs: number): void {
    this.gameClock += worldMs / 1000;
    if (this.off) return;
    this.syncCheatPanel();
    // A stopped world greys the WHOLE console — the command card, the pockets, the hero
    // portraits, the selection and the queue all wear their DIS* art until it moves again —
    // so the edge drops every cache that is holding live art and forces the throttled panel.
    const pausedNow = this.driver.worldPaused();
    if (pausedNow !== this.pauseArt) {
      this.pauseArt = pausedNow;
      this.cmdKey = "";
      this.invKey = "";
      this.idleIconSet = false;
      this.textT = TEXT_PERIOD;
    }
    this.dotsT += dtMs;
    this.textT += dtMs;
    // Refresh the info panel immediately when the selection changes, so the
    // construction/training display never lingers from the previous selection.
    // …and the moment the GROUP or the production queue does (`panelStamp`): the focused unit is the
    // same one after another has been shift-clicked out, and after a Footman has been ordered.
    const selId = this.selectionId();
    const stamp = this.driver.panelStamp?.() ?? 0;
    if (selId !== this.lastSelId || stamp !== this.lastPanelStamp) {
      this.lastSelId = selId;
      this.lastPanelStamp = stamp;
      this.textT = TEXT_PERIOD;
    }
    if (this.textT >= TEXT_PERIOD && !perfFlag("notexts")) {
      this.textT = 0;
      perfLog.begin("ui.hud.texts");
      this.updateTexts();
      perfLog.end("ui.hud.texts");
      this.refreshStatTooltip(); // at the panel's own rate: it reads the numbers the panel just drew
      this.refreshQueueTooltip(); // …and so does the queue's: a finished job shifts the slots under the cursor
      this.refreshMealTooltip(); // …and a Devour meal's, whose health runs down and which can be digested under it
      if (this.clockTip) this.showClockTip(true); // …and the medallion's, whose clock runs under a still cursor
    }
    // A live ping PULSES, so while one is up the minimap redraws every frame instead of at
    // the 10 Hz the static dots are content with.
    if (this.agePings(dtMs / 1000)) this.dotsT = Infinity;
    // A phone redraws the dots at 5 Hz (render/mobilePerf.ts): a redraw is ~2 ms there.
    if (this.dotsT >= (mobilePerf() ? 2 * DOTS_PERIOD : DOTS_PERIOD) && !perfFlag("nominimap")) {
      this.dotsT = 0;
      perfLog.begin("ui.hud.minimap");
      this.drawDots();
      perfLog.end("ui.hud.minimap");
    }
    this.updateCameraRect(); // every frame, unthrottled: the box IS the camera's motion
    // A phone refreshes the card on one frame and the bag and hero bar on the next — each at
    // 30 Hz (render/mobilePerf.ts). A press is never late for it: a button acts on its own event.
    const turn = perfFlag("nocard") ? 2 : mobilePerf() ? ++this.hudTurn % 2 : -1;
    if (turn !== 1 && turn !== 2) {
      perfLog.begin("ui.hud.card");
      this.refreshCommandCard();
      this.syncPadCard();
      perfLog.end("ui.hud.card");
    }
    if (turn !== 0 && turn !== 2) {
      perfLog.begin("ui.hud.inventory");
      this.refreshInventory();
      perfLog.end("ui.hud.inventory");
      perfLog.begin("ui.hud.heroes");
      this.refreshHeroBar();
      perfLog.end("ui.hud.heroes");
    }
    this.refreshAutoCameraBox();
    this.observerHud?.frame(dtMs);
    if (this.matchClock) {
      const off = this.driver.isCampaign();
      if (this.matchClock.hidden !== off) this.matchClock.hidden = off;
      const time = off ? "" : matchClockText(this.driver.matchSeconds());
      if (this.matchClock.textContent !== time) this.matchClock.textContent = time;
    }
    this.updateIdleWorkers();
    // Last: the two refreshes above are what say which buttons are lit, and the effect is
    // simulated once for all of them (see ModalButtonFx).
    if (perfFlag("nofx")) return;
    // A phone draws the sparkles at 20 Hz, handed the frames' time (render/mobilePerf.ts): each
    // lit button is a canvas cleared and redrawn, ~2 ms a frame there for a hero's level-up ring.
    this.fxOwed += dtMs;
    if (mobilePerf() && this.hudTurn % 3 !== 0) return;
    const owed = this.fxOwed;
    this.fxOwed = 0;
    this.modalFx.tick(owed);
    // …and the hero portrait's level-up sparkle at 10 Hz: its field is drawn and copied onto the
    // portrait, ~2.5 ms each time on a Galaxy A51, and it is up for as long as a point is unspent.
    this.heroFxOwed += owed;
    if (!mobilePerf() || this.hudTurn % 6 === 0) {
      this.heroLevelFx.tick(this.heroFxOwed);
      this.heroFxOwed = 0;
    }
    this.questFx.tick(owed);
  }
  private fxOwed = 0;
  private heroFxOwed = 0;

  /** Redraw the selection-dependent panels right now rather than on the next
   *  animation frame. A control-group or hero hotkey should read as instant: the
   *  selection changed inside this keydown, so the portrait, stats and command
   *  card can follow it in the same tick instead of trailing the sim by a frame.
   *  Priming `lastSelId` keeps frame() from redoing the work a moment later. */
  private refreshSelectionNow(): void {
    if (this.off) return;
    this.lastSelId = this.selectionId();
    this.lastPanelStamp = this.driver.panelStamp?.() ?? 0;
    this.textT = 0;
    this.updateTexts();
    this.refreshCommandCard();
    this.refreshInventory();
    this.refreshHeroBar(); // a hero picked by hotkey shows its bars in the same tick as the card
  }

  /** A BUTTON's art as the console should draw it now: the decoded icon, or — while the world
   *  is stopped — its DIS* twin (`pauseArt`). Every button-art site goes through here, so a
   *  pause greys all of them or none. Not the info panel's damage/armour icons or the buffs:
   *  those are pictures, not buttons. */
  private art(url: string | null): string | null {
    return url && this.pauseArt ? this.driver.dimmedArt(url) : url;
  }

  /** Show/hide the idle-worker button and update its count; apply the race worker
   *  icon once it's known. */
  private updateIdleWorkers(): void {
    const n = this.driver.idleWorkerCount();
    this.idleWorkerBadge.hidden = n === 0;
    if (n === 0) return;
    setCount(this.idleWorkerCount, String(n));
    if (!this.idleIconSet) {
      const path = this.driver.workerIcon();
      const url = this.art(path ? this.driver.blpUrl(path) : null);
      if (url) {
        this.idleWorkerBadge.style.backgroundImage = `url(${url})`;
        this.idleIconSet = true;
      }
    }
  }

  // --- the touch layer's buttons (docs/android.md) ------------------------------------------
  //
  // A phone has no keyboard and no right button, so the things a hand does on them most often
  // get a button of their own. They are OURS — WC3 has no such buttons — and so is their art
  // (ui/touchIcons.ts, drawn for the project and picked by the developer). Placement is the
  // developer's too: Town over Army at the far left, the lower level with the idle-worker
  // button; Left Click then Right Click at the same height at the far right, half as large again
  // as the others; Chat in the console's bottom-right corner, over its frame.
  //
  //  - TOWN walks the player's buildings one press at a time: the main hall, the altar, the unit
  //    producers, the upgrade buildings, the shops — the gamepad's L2 cycle (rts.ts
  //    `buildingRank`), camera and all. Any OTHER action in between (a touch anywhere else, a
  //    key) starts it again at the hall.
  //  - ARMY is the "-" key: every own unit that is army, a second press inside the double-tap
  //    window jumps the camera to it.
  //  - LEFT CLICK and RIGHT CLICK click where the drawn cursor stood before the finger came down
  //    on the button (ui/touchControls.ts `clickBeforeTouch`) — the cursor sits where the player
  //    last touched (a single tap on a gold mine leaves it there without selecting the mine),
  //    and tapping the button moved it onto the button.
  //  - CHAT opens the chat line, or puts it away (F12's Enter, the gamepad's L3+R3); the phone's
  //    own keyboard follows the field's focus, and the line rides at the top of the screen while
  //    it is open, clear of that keyboard (style.css `.hud-chatbar`).

  private touchTown: HTMLButtonElement | null = null;
  private touchAbort: AbortController | null = null;
  /** Something else was done since the Town button's last press: the next one starts at the hall. */
  private townRestart = true;

  private buildTouchButtons(root: HTMLElement): void {
    const button = (box: HTMLElement, cls: string, icon: string): HTMLButtonElement => {
      const b = document.createElement("button");
      b.className = `hud-iconbtn hud-touch-btn ${cls}`;
      b.style.backgroundImage = `url("${icon}")`;
      b.addEventListener("pointerdown", (e) => e.stopPropagation()); // never a world click
      box.appendChild(b);
      return b;
    };
    const group = (cls: string): HTMLDivElement => {
      const box = document.createElement("div");
      box.className = `hud-touch-buttons ${cls}`;
      root.appendChild(box);
      return box;
    };
    const left = group("hud-touch-left");
    this.touchTown = button(left, "hud-touch-town", TOWN_ICON);
    const army = button(left, "hud-touch-army", ARMY_ICON);
    const clicks = group("hud-touch-right");
    const leftClick = button(clicks, "hud-touch-lclick", LEFT_CLICK_ICON);
    const right = button(clicks, "hud-touch-rclick", RIGHT_CLICK_ICON);
    const chat = button(group("hud-touch-corner"), "hud-touch-chat", CHAT_ICON);
    onPress(this.touchTown, () => {
      const host = matchHost();
      if (!host?.canAct()) return;
      host.cycleBuilding(this.townRestart);
      this.townRestart = false;
      this.refreshSelectionNow();
    });
    onPress(army, (e) => {
      if (!this.acceptsInput()) return;
      // A double TAP says so (`detail`, ui/touchControls.ts): its two presses reach this handler
      // further apart than a keyboard's when the match is drawing slowly.
      const again = this.tapAgain("-") || e.detail >= 2;
      this.driver.selectAllArmy(again);
      this.refreshSelectionNow();
    });
    onPress(leftClick, () => {
      if (this.acceptsInput()) clickBeforeTouch(0);
    });
    onPress(right, () => {
      if (this.acceptsInput()) clickBeforeTouch(2);
    });
    onPress(chat, () => {
      this.padToggleChat();
    });
    // "Another action" is any other press or key. Read on the way DOWN, before the action itself
    // runs, so the Town button's own press is the only one that leaves the cycle where it was.
    this.touchAbort = new AbortController();
    const interrupt = (e: Event): void => {
      if (!(e.target instanceof Node) || !this.touchTown?.contains(e.target)) this.townRestart = true;
    };
    window.addEventListener("pointerdown", interrupt, { capture: true, signal: this.touchAbort.signal });
    window.addEventListener("keydown", interrupt, { capture: true, signal: this.touchAbort.signal });
  }

  private lastTapKey = ""; // for double-tap detection (control-group / hero camera jump)
  private lastTapAt = 0;

  /** The hero key / control-group digit currently HELD after its double-tap, whose
   *  camera-follow ends when it comes back up (see `holdFollow`). */
  private followKey: string | null = null;

  /** The identity a held hotkey is remembered by. Digits go by `code` (Digit1…) for the
   *  same reason the recall below does — with Shift down `key` is the shifted symbol, and
   *  the keyup for a key pressed unshifted can still arrive shifted. */
  private static followToken(e: KeyboardEvent): string {
    return e.code.startsWith("Digit") ? e.code : e.key;
  }

  /** Begin WC3's hold-to-follow: the double-tap already centred the camera on the group,
   *  and while the key stays down the camera rides it. */
  private holdFollow(token: string): void {
    this.followKey = token;
    this.driver.followSelection(true);
  }

  /** Let go of the followed group (keyup, or the window losing the keyboard mid-hold —
   *  no keyup ever arrives for that, and the camera would stay stuck to the group). */
  private endFollow = (): void => {
    if (this.followKey === null) return;
    this.followKey = null;
    this.driver.followSelection(false);
  };

  /** A button in a match takes the press and never the keyboard (see the constructor). */
  private refuseFocus = (e: MouseEvent): void => {
    const el = e.target as HTMLElement | null;
    if (el?.closest?.('button, [role="button"]') && !isTyping(el)) e.preventDefault();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (this.followKey === GameHud.followToken(e)) this.endFollow();
  };

  /** True when `key` repeats the previous key within the double-tap window. */
  private tapAgain(key: string): boolean {
    const now = performance.now();
    const again = key === this.lastTapKey && now - this.lastTapAt < DOUBLE_TAP_MS;
    this.lastTapKey = key;
    this.lastTapAt = now;
    return again;
  }

  private onKey = (e: KeyboardEvent): void => {
    if (this.off) return;
    // TALKING is not a command, so Enter is asked about ahead of every gate below: players chat
    // through a pause (a map counts on it: Warhammer: Eternal Strife calls PauseGame(true) and
    // waits for each player to TYPE the race they want) and over an open dialog (`mayTalk`).
    //
    // Enter opens the chat entry line to the default audience, Shift+Enter to everyone and
    // Ctrl+Enter to your allies — the game's own three send keys (UI\HelpStrings.txt:
    // 'Activate message prompt to "All" players', and GlobalStrings.fdf UPPER_BUTTON_CHAT_UBER,
    // "SHIFT-ENTER: Send message to Everyone"). The modifiers OVERRIDE the default, which in a
    // team game is the allies. They are read here rather than left to a modal picker because
    // that is the binding: there is no "switch target" step in the middle.
    //
    // An Enter somebody already answered (a dialog's own focused button) is not a second thing.
    if (e.key === "Enter") {
      if (!e.repeat && !e.defaultPrevented && !isTyping(e.target) && this.mayTalk()) this.openChatByKey(e);
      return;
    }
    // A cinematic owns the keyboard too. The letterbox usually hides the console (so the line
    // above already caught it), but EnableUserControl(false) and ShowInterface(false) are
    // different natives — a transmission during ordinary play leaves the console up while the
    // script still holds control.
    if (!this.driver.controlEnabled()) return;
    if (document.body.classList.contains("game-menu-open")) return; // F10 menu is modal
    // …and a STOPPED match has no commands to give: control groups and the command card's
    // letters stand down until it is running again. Set by mapViewer.syncPauseUi, and
    // deliberately NOT set for a pause that is only a panel being open — the scrim test below
    // is what covers those.
    if (document.body.classList.contains("game-paused")) return;
    // So is every other dialog — the Allies and Messaging panels, a script's own, and OpenWar3's
    // own (the update prompt). The two flags above do not cover them (`game-menu-open` is the F10
    // panel's alone, and `game-paused` is deliberately not set for a pause that is only a panel
    // being open); what they ALL put up is a modal scrim, and that is the thing to ask about.
    if (anyModalOpen()) return;
    // Typing into an in-game field is TYPING, not commanding. The Allies dialog's gift
    // boxes are the first of these, and without this every
    // digit of "200" also recalls a control group and every letter fires a command-card
    // hotkey. The FDF screens' own accelerators already stand down the same way.
    if (isTyping(e.target)) return;
    // Held keys auto-repeat ~30×/s. None of the hotkeys below are hold-to-repeat
    // commands (camera panning reads its own key set), and letting them repeat
    // both spams selection voice lines and makes every held key look like a
    // double-tap, snapping the camera to the group.
    // A HELD Tab still has to be swallowed, though: the browser's own default for every
    // repeat is to walk focus to the next element, and returning before the Tab branch's
    // preventDefault below let a held Tab tour every focusable control on the page.
    if (e.repeat) {
      if (e.key === "Tab") e.preventDefault();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault(); // Tab cycles the focused sub-group; Shift+Tab reverses
      this.driver.cycleFocus(e.shiftKey);
      this.refreshSelectionNow();
      return;
    }
    if (e.key === "Escape") {
      this.driver.runCommand("cancel");
      return;
    }
    // F8 / ` (tilde) select and cycle through idle workers (WC3).
    if (e.key === "F8" || e.key === "`" || e.key === "~") {
      e.preventDefault();
      this.driver.cycleIdleWorker();
      this.refreshSelectionNow();
      return;
    }
    if (e.key === "Backspace") {
      e.preventDefault();
      this.driver.cycleTownHall();
      this.refreshSelectionNow();
      return;
    }
    // WATCHING A REPLAY: the game's own replay keys, as `REPLAY_TOOLTIP_*` name them — Pause
    // pauses, "+" and "-" step the speed (ui/replayPanel.ts). A watcher has no army for "-".
    const replay = this.driver.replayControls();
    if (replay && (e.key === "Pause" || e.key === "+" || e.key === "=" || e.key === "-")) {
      e.preventDefault();
      const st = replay.state();
      if (e.key === "Pause") replay.setPaused(!st.paused);
      else {
        const i = Math.max(0, REPLAY_SPEEDS.indexOf(st.speed as (typeof REPLAY_SPEEDS)[number]));
        const next = REPLAY_SPEEDS[Math.max(0, Math.min(REPLAY_SPEEDS.length - 1, i + (e.key === "-" ? -1 : 1)))];
        replay.setSpeed(next);
      }
      return;
    }
    // "-" selects the whole army (issue #131). Read off `e.key` rather than `e.code`, so the
    // numpad's minus is the same key and no keyboard layout can move it. Placed above the
    // command card below because a card hotkey is a LETTER — nothing can shadow this.
    // It is a control group the game keeps for you, and it behaves like one: a double tap
    // recalls AND jumps the camera to the army, and holding that second tap rides it.
    if (e.key === "-") {
      e.preventDefault();
      const again = this.tapAgain("-");
      if (this.driver.selectAllArmy(again) && again) this.holdFollow(GameHud.followToken(e));
      this.refreshSelectionNow();
      return;
    }
    // Hero hotkeys F1-F5 (UI\HelpStrings.txt "F1 - F5"): select the hero (double-tap centres the camera, and holding
    // that second tap down keeps the camera on him as he moves).
    if (/^F[1-5]$/.test(e.key)) {
      e.preventDefault();
      // SHIFT adds the hero to what is already selected — a shift-click on its body, made from
      // the keyboard. It moves no camera and starts no double-tap.
      if (e.shiftKey) {
        this.driver.addHeroToSelection(Number(e.key[1]) - 1);
        this.refreshSelectionNow();
        return;
      }
      const again = this.tapAgain(e.key);
      // Only a hero who is actually THERE may be followed — F3 with two heroes selects
      // nothing, and must not leave the camera riding whatever was already selected.
      if (this.driver.selectHero(Number(e.key[1]) - 1, again) && again) this.holdFollow(GameHud.followToken(e));
      this.refreshSelectionNow();
      return;
    }
    // Control groups on the number row 1-0: Ctrl assigns, Shift appends, a plain
    // tap recalls, a double tap recalls + jumps the camera to the group. Key off
    // `e.code` (Digit1…) — with Shift held, `e.key` is the shifted symbol ("!"),
    // which is why Shift+N was silently doing nothing.
    const digit = /^Digit([0-9])$/.exec(e.code);
    if (digit) {
      e.preventDefault();
      const n = digit[1];
      if (e.ctrlKey || e.metaKey) this.driver.assignControlGroup(n);
      else if (e.shiftKey) this.driver.appendControlGroup(n);
      else {
        const again = this.tapAgain(n);
        // …and likewise an empty group recalls nothing, so there is nothing to ride.
        if (this.driver.recallControlGroup(n, again) && again) this.holdFollow(GameHud.followToken(e));
      }
      this.refreshSelectionNow();
      return;
    }
    // NumPad maps to the 2×3 inventory grid (INVENTORY_NUMPAD). Which PHYSICAL key that is
    // comes from `e.code` (Numpad7), so no layout can move it. Whether it is an item hotkey
    // at all comes from `e.key`: the game's own Tip50 (UI\TipStrings.txt) says the slots
    // answer the keypad "when |Cfffed312Num Lock|r is turned on", and with the lock ON the OS
    // sends the DIGIT while with it OFF it sends the arrow/Home/End the same key doubles as —
    // which is a camera pan (mapViewer reads "arrowup"/"arrowleft"/…), exactly as in WC3.
    // Read that off the keystroke rather than getModifierState("NumLock"), which a keyboard
    // with no numpad at all cannot answer meaningfully.
    const numpad = /^Numpad([0-9])$/.exec(e.code);
    const slot = numpad && e.key === numpad[1] ? INVENTORY_NUMPAD.indexOf(Number(numpad[1])) : -1;
    if (slot >= 0) {
      e.preventDefault();
      this.driver.useInventory(slot);
      return;
    }
    // Ctrl+C locks the camera onto the selected friendly unit and keeps it there — a toggle,
    // not a hold (the driver says what releases it). Keyed off `e.code` so no keyboard layout
    // can move the key, and `preventDefault` because Ctrl+C is the browser's own copy. Read
    // here, above the command card's letters, so a card with a "C" on it (Cripple, Coil,
    // Cyclone) cannot eat it — the same precedence Alt-A takes below.
    // Alt+C is the same key's other half (UI\MiscUI.txt [Hotkeys] UnitCenter, "Ctrl-C and Alt-C").
    if ((e.ctrlKey || e.metaKey || e.altKey) && e.code === "KeyC") {
      e.preventDefault();
      this.driver.toggleCameraLock();
      return;
    }
    // Any other Ctrl + letter may not reach the browser: Ctrl is held while an order is given to
    // send it to the active sub-group alone (`UI\HelpStrings.txt`), so Ctrl+R is an order on a
    // card with an R on it and would otherwise RELOAD the page, and lose the match. (Ctrl+W/T/N
    // are the browser's in a windowed tab and no page can take them; the desktop app has no such
    // keys, and fullscreen locks them — mapViewer `setupKeyboardLock`. Ctrl+Shift chords and F5
    // are left alone.)
    if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && /^Key[A-Z]$/.test(e.code)) e.preventDefault();
    // Alt-A cycles the Ally Color Mode — the game's own binding, printed in the button's
    // tooltip ("Set Ally Color Mode (|Cfffed312Alt-A|R)", GlobalStrings.fdf). Read before the
    // command card's letters so a unit whose card has an "A" on it cannot eat it, and
    // `preventDefault` because Alt+letter is a menu accelerator in the browser.
    if (e.altKey && e.code === "KeyA") {
      e.preventDefault();
      if (this.driver.allyColorButtonEnabled()) {
        this.driver.cycleAllyColorMode();
        this.refreshAllyColorButton();
      }
      return;
    }
    // …and the column's other three: `UI\MiscUI.txt` [Hotkeys] MinimapSignal='G' (Alt-G),
    // MinimapTerrain='T' (Alt-T) and MinimapCreeps='R' (Alt-R), each printed in its tooltip.
    if (e.altKey && (e.code === "KeyG" || e.code === "KeyT" || e.code === "KeyR")) {
      e.preventDefault();
      if (e.code === "KeyG") this.armSignal();
      else if (e.code === "KeyT") this.toggleMinimapTerrain();
      else if (this.driver.creepButtonEnabled()) this.toggleMinimapCreeps();
      return;
    }
    // The rest of that file's chords (Alt-S, Ctrl-M…) are the scene's, `menuKey`.
    if (isStockChord(e)) return;
    // GRID hotkeys (Options → Gameplay → "Hotkeys:", issue #142): the key is the button's PLACE
    // on the card rather than a letter the data gave it, so it is matched on the slot index and
    // read off `e.code` — QWER is the card's top row whatever the layout prints on those four
    // keys (data/hotkeys.ts). The POCKETS move with the card and are asked first: the two sets
    // of letters do not overlap, but an inventory key is the more specific claim, the same way
    // round as the numpad block read further up this handler.
    //
    // The legacy letters stand DOWN entirely here — that is what choosing a scheme means — but
    // everything above this point (Escape, the control groups, the numpad pockets, Alt-A and
    // its column) is a binding of its own and is untouched by the row.
    if (gridHotkeys()) {
      const pocket = gridInventorySlot(e.code);
      if (pocket >= 0) {
        e.preventDefault();
        this.driver.useInventory(pocket);
        return;
      }
      const slot = gridCommandSlot(e.code);
      if (slot < 0) return;
      const c = this.driver.commandCard().find((b) => b.row * 4 + b.col === slot && !b.disabled && !b.passive);
      if (c) this.pressCard(c, e.shiftKey);
      return;
    }
    // Trigger the command whose hotkey matches the pressed key. A passive isn't a
    // command, so its letter isn't taken — it can't shadow a real order sharing it.
    // Neither is an unavailable one (a greyed DISBTN button has no hotkey in WC3
    // either). One you merely can't afford DOES answer its key — and gets told why.
    const key = e.key.toUpperCase();
    const cmd = this.driver.commandCard().find((c) => c.hotkey === key && !c.disabled && !c.passive);
    if (cmd) this.pressCard(cmd, e.shiftKey);
  };

  /** Run a card button off its hotkey. */
  private pressCard(c: CommandButton, queued: boolean): void {
    this.driver.runCommand(c.id, false, queued);
  }

  /** Reflect the armed order state on the body (crosshair cursor). */
  setArmed(armed: boolean): void {
    document.body.classList.toggle("order-armed", armed);
  }

  // --- construction ---------------------------------------------------------

  // The console's CHROME used to be built here. All of it is the game's own frames now — both
  // bands of the console art, the Quests/Menu/Allies/Chat buttons and the resource readout come
  // from ConsoleUI/UpperButtonBar/ResourceBar.fdf, and the day/night medallion hangs in the gap
  // between them. See ui/consoleUi.ts. What stays here is what goes IN the console's sockets.

  /** The canvas inside the portrait frame — the host renders the selected
   *  unit's animated portrait model into it. */
  portraitCanvas(): HTMLCanvasElement {
    return this.portraitCanvasEl;
  }

  /** Nobody in the arch: no hand over it, and no bust. The canvas is told by itself because it is
   *  not in there: it hangs under the console's art (ConsoleUi.mountPortrait). */
  private setPortraitEmpty(empty: boolean): void {
    this.portrait.classList.toggle("empty", empty);
    this.portraitCanvasEl.classList.toggle("empty", empty);
  }

  /** Keep the portrait on screen for a speaker who is not the selection — a transmission during
   *  ordinary play puts its bust here (mapViewer `consoleTransmission`). */
  setPortraitForced(on: boolean): void {
    this.portraitForced = on;
    this.setPortraitEmpty(!on && !this.driver.selection());
    // The numbers under the portrait are the SELECTION's life and mana, and the bust above them
    // is somebody else's for as long as the line lasts — so they go with it (the developer's
    // rule, 2026-09-15), and come back when the portrait does.
    for (const el of [this.selHpText, this.selMpText]) el.style.visibility = on ? "hidden" : "";
  }

  /** The five widgets that hang in the console art's sockets — kept so a map's script can move
   *  them (`applyStockLayout`). Null for the placeholder console, which has no sockets. */
  private consoleParts: { minimap: HTMLElement; portraitWrap: HTMLElement; infoText: HTMLElement; inventory: HTMLElement; command: HTMLElement } | null = null;

  /** Every socket widget where the console ART leaves room for it (CONSOLE_ZONES). */
  private placeConsoleSockets(): void {
    const parts = this.consoleParts;
    if (!parts) return;
    place(parts.minimap, CONSOLE_ZONES.minimap);
    for (const [btn, zone] of this.minimapButtonZones) place(btn, zone);
    place(parts.portraitWrap, CONSOLE_ZONES.portrait);
    place(this.selHpText, CONSOLE_ZONES.portraitHp);
    place(this.selMpText, CONSOLE_ZONES.portraitMana);
    place(parts.infoText, CONSOLE_ZONES.info);
    place(parts.inventory, CONSOLE_ZONES.inventory);
    place(parts.command, CONSOLE_ZONES.command);
  }

  // --- a map's own arrangement of the console (compat/stockFrames.ts) -------------------

  private stock: StockLayout | null = null;
  /** The class line a hero's XP bar carries, for a map that hides the bar and shows the line. */
  private stockClassLine = "";

  /** What one of the console's readouts says now — `BlzFrameGetText` on a stock frame. */
  stockText(which: StockText): string {
    switch (which) {
      case "hp": return this.selHpText.textContent ?? "";
      case "mana": return this.selMpText.textContent ?? "";
      case "name": return this.selName.textContent ?? "";
      case "class": return this.stockClassLine || (this.selSub.textContent ?? "");
    }
  }

  /**
   * Lay the console out the way the map's script has: each piece hidden, shown or moved as the
   * script left its stock frame (compat/stockFrames.ts says which frame is which piece and how
   * "shown" is decided). Null, or a layout no script has touched, puts everything back in the
   * console art's own sockets.
   *
   * A MOVED piece is placed by the edges the script pinned and nothing else — a command button
   * the script scaled to 0.77 and gave a top-left corner is our own cell × 0.77 from that
   * corner — in the console's own box, which is the 0.8-wide 4:3 box the frame API measures in.
   * Three readings that are ours, each from the recording of the real client:
   *
   *  · The PORTRAIT is not drawn once a script has moved it. The engine renders the bust UNDER
   *    every frame, and a custom HUD tucks it behind a panel of its own (Gaias: behind the name
   *    banner); our console stacks above the map's frames, so drawing it would cover that panel.
   *  · The portrait's two NUMBERS go with it unless the script placed them — it keeps them
   *    "visible" only to read them (`stockText`).
   *  · A text piece the script laid over a frame of its own (`worn`) is not drawn twice.
   */
  applyStockLayout(layout: StockLayout | null): void {
    const parts = this.consoleParts;
    if (!parts) return;
    const L = layout?.active ? layout : null;
    if (!L && !this.stock) return;
    this.stock = L;
    const BOX = { x: 0, y: 0, w: UI_WIDTH, h: CONSOLE_BAND_H };
    const gone = (el: HTMLElement | null | undefined, hidden: boolean): void => void el?.classList.toggle("hud-stock-hidden", hidden);
    const unplace = (el: HTMLElement): void => {
      if (!el.classList.contains("hud-stock-placed")) return;
      el.classList.remove("hud-stock-placed");
      for (const k of ["position", "left", "right", "top", "bottom", "width", "height", "transform", "opacity"] as const) el.style[k] = "";
    };
    const cells = <T extends HTMLElement>(root: HTMLElement, slots: T[], zone: Zone, cols: number, rows: number, gap: { col: number; row: number }, name: (i: number) => StockWidget, bar: StockWidget): void => {
      const free = !!L && slots.some((_, i) => L.of(name(i)).moved);
      root.classList.toggle("hud-stock-free", free);
      if (free) place(root, BOX);
      const w = (zone.w * (1 - (cols - 1) * gap.col)) / cols;
      const h = (zone.h * (1 - (rows - 1) * gap.row)) / rows;
      slots.forEach((slot, i) => {
        const p = L?.of(name(i));
        gone(slot, !!p && !p.shown);
        if (!free || !p) return void unplace(slot);
        const col = i % cols;
        const row = Math.floor(i / cols);
        // Unmoved in a card that has been taken apart: its own cell, where it always was.
        const home = { x: zone.x + col * (w + zone.w * gap.col), y: zone.y + zone.h - row * (h + zone.h * gap.row) - h, w, h };
        placeRect(slot, p.moved ? stockRect(p, w, h) : home, BOX);
        slot.style.opacity = p.alpha < 1 ? String(p.alpha) : "";
      });
      if (L && !L.of(bar).shown && !free) gone(root, true);
      else gone(root, false);
    };

    if (!L) this.placeConsoleSockets();
    cells(parts.command, this.cmdSlots, CONSOLE_ZONES.command, 4, 3, COMMAND_GAP, (i) => `command${i}`, "commandBar");
    const grid = parts.inventory.querySelector<HTMLElement>(".hud-inv-grid");
    cells(parts.inventory, this.invSlots, CONSOLE_ZONES.inventory, 2, 3, INVENTORY_GAP, (i) => `item${i}`, "inventoryBar");
    if (grid) grid.classList.toggle("hud-stock-free", parts.inventory.classList.contains("hud-stock-free"));
    const cover = L?.of("inventoryCover");
    gone(this.invCover, !!cover && (!cover.shown || cover.alpha === 0));
    gone(this.invTitle, !!L && (!L.of("consoleBottom").shown || !L.of("inventoryBar").shown));

    const minimap = L?.of("minimap");
    gone(parts.minimap, !!minimap && !minimap.shown);
    if (minimap?.moved) place(parts.minimap, stockRect(minimap, CONSOLE_ZONES.minimap.w, CONSOLE_ZONES.minimap.h));
    else if (L) place(parts.minimap, CONSOLE_ZONES.minimap);
    for (const [btn] of this.minimapButtonZones) gone(btn, !!L && !L.of("minimapButtons").shown);

    const portrait = L?.of("portrait");
    for (const el of [parts.portraitWrap, this.portraitCanvasEl]) gone(el, !!portrait && (!portrait.shown || portrait.moved));
    for (const [el, widget, zone] of [[this.selHpText, "hpText", CONSOLE_ZONES.portraitHp], [this.selMpText, "manaText", CONSOLE_ZONES.portraitMana]] as const) {
      const p = L?.of(widget);
      gone(el, !!p && (!p.shown || (!p.moved && !!portrait?.moved)));
      if (p?.moved) place(el, stockRect(p, zone.w, zone.h));
      else if (L) place(el, zone);
    }
    gone(this.heroBarEl, !!L && !L.of("heroBar").shown);

    // The info panel: taken apart as soon as the script moves the panel or any one piece of it.
    const INFO = CONSOLE_ZONES.info;
    const pieces: Array<[HTMLElement, StockWidget]> = [
      [this.selName, "name"], [this.selSub, "class"], [this.attackStat.row, "attack"], [this.armorStat.row, "armor"],
      [this.attrIconEl, "heroIcon"], [this.attrLines, "heroStats"], [this.xpBar, "xpBar"], [this.progressWrap, "progress"],
      [this.selStatus, "buffBar"],
    ];
    const panel = L?.of("infoPanel");
    const apart = !!L && (!!panel?.moved || !panel?.shown || pieces.some(([, w]) => L.of(w).moved));
    parts.infoText.classList.toggle("hud-stock-free", apart);
    this.stockClassOn = false;
    for (const [el, widget] of pieces) {
      const p = L?.of(widget);
      gone(el, !!p && (!p.shown || p.alpha === 0 || !!p.worn));
      if (!apart || !p?.moved) {
        unplace(el);
        continue;
      }
      placeEdges(el, p, INFO);
      if (widget === "class") this.stockClassOn = true;
    }
    // "The class line hangs under the name": a piece anchored to another piece, solved off the
    // PLACEMENT of that piece rather than off its element — the name is usually `worn` (the
    // map draws it), so our element for it has no box at all.
    const cls = L?.of("class");
    const under = cls?.under;
    if (apart && cls?.shown && !cls.moved && under?.widget === "name" && L!.of("name").moved) {
      const r = stockRect(L!.of("name"), INFO.w, 0.012);
      const at = (point: number, rect: { x: number; y: number; w: number; h: number }): [number, number] => {
        const col = point % 3;
        const row = Math.floor(point / 3);
        return [rect.x + (rect.w * col) / 2, rect.y + rect.h - (rect.h * row) / 2];
      };
      const [ax, ay] = at(under.relativePoint, r);
      const x = ax + under.x;
      const y = ay + under.y;
      const col = under.point % 3;
      const row = Math.floor(under.point / 3);
      const p: StockPlacement = {
        shown: true, alpha: cls.alpha, scale: cls.scale, moved: true,
        ...(col === 0 ? { left: x } : col === 1 ? { cx: x } : { right: x }),
        ...(row === 0 ? { top: y } : row === 1 ? { cy: y } : { bottom: y }),
      };
      gone(this.selSub, false);
      placeEdges(this.selSub, p, INFO);
      this.stockClassOn = true;
    }
    gone(this.selStatusLabel, !!L && L.of("buffLabel").text === "");
    this.placeSystemColumn(L?.system ?? null, parts.command.parentElement!);
    gone(this.matchClock, !!L && !L.of("consoleTop").shown);
  }
  /** A map hung the Quests / Menu / Allies / Log buttons somewhere of its own (`SystemColumn`):
   *  four plain squares wearing the faces its script painted, doing what the bar's did. */
  onSystemButton: ((panel: "quests" | "menu" | "allies" | "chat") => void) | null = null;
  private systemColumn: HTMLElement[] = [];
  private systemKey = "";
  private placeSystemColumn(col: SystemColumn | null, host: HTMLElement): void {
    const key = col ? JSON.stringify(col) : "";
    if (key === this.systemKey) return;
    this.systemKey = key;
    for (const el of this.systemColumn) el.remove();
    this.systemColumn = [];
    if (!col) return;
    const BOX = { x: 0, y: 0, w: UI_WIDTH, h: CONSOLE_BAND_H };
    (["quests", "menu", "allies", "chat"] as const).forEach((panel, i) => {
      const el = document.createElement("div");
      el.className = "hud-stock-sys";
      const url = col.faces[i] ? this.driver.blpUrl(col.faces[i]) : null;
      if (url) el.style.backgroundImage = `url(${url})`;
      placeRect(el, { x: col.cx - col.width / 2, y: col.top - i * col.pitch - col.height, w: col.width, h: col.height }, BOX);
      el.addEventListener("click", () => this.onSystemButton?.(panel));
      host.appendChild(el);
      this.systemColumn.push(el);
    });
  }

  /** The script has put the class line on screen by itself (see the hero branch of the panel). */
  private stockClassOn = false;

  private offHudLayout: (() => void) | null = null;

  private buildConsole(skinned: boolean): HTMLDivElement {
    // Visual background rectangle for the PLACEHOLDER console — the strip the HUD draws for
    // itself when there is no install. With one mounted, the black behind the console's
    // cut-outs is laid in under the art by ui/consoleUi.ts, which is the only place it can
    // go: the HUD stacks over that art and a rect here would cover it.
    const bg = document.createElement("div");
    bg.className = "hud-console-background";

    const console_ = document.createElement("div");
    console_.className = "hud-console";
    const minimap = this.buildMinimap();
    const { portraitWrap, infoText } = this.buildInfoPanel(skinned);
    const inventory = this.buildInventory(skinned);
    const command = this.buildCommandCard();
    this.consoleParts = skinned ? { minimap, portraitWrap, infoText, inventory, command } : null;
    console_.append(minimap, portraitWrap, infoText, inventory, command);
    // The minimap's button column is punched through the console ART, so the button only
    // exists when that art is on screen; the placeholder strip has nowhere to put it.
    if (skinned) {
      // The minimap's button column, top to bottom (see minimapButtonSocket).
      this.minimapButtonZones = [
        [this.buildSignalButton(), CONSOLE_ZONES.signal],
        [this.buildTerrainButton(), CONSOLE_ZONES.terrain],
        [this.buildAllyColorButton(), CONSOLE_ZONES.allyColor],
        [this.buildCreepButton(), CONSOLE_ZONES.creep],
      ];
      for (const [btn] of this.minimapButtonZones) console_.append(btn);
    }
    if (skinned) console_.append(this.selHpText, this.selMpText);
    // The crest that replaces the six slots when the selection carries nothing: over them, and UNDER
    // the info panel, which it reaches across. The game's own is see-through there; a mod's need not
    // be (Kenshin Classic+'s is a solid tile, and it cut the training bar and the queue in half).
    this.invCover = document.createElement("div");
    this.invCover.className = "hud-inventory-cover";
    this.invCover.hidden = true;
    if (skinned) console_.append(this.invCover, infoText);
    if (skinned) {
      // The plaque's word. The art leaves the plaque blank and the engine letters it, so it is
      // ours to draw — and it goes with the six pockets: under the crest there is no plaque.
      this.invTitle = document.createElement("div");
      this.invTitle.className = "hud-inv-title hud-inv-plaque";
      this.invTitle.hidden = true;
      console_.append(this.invTitle);
    }
    if (skinned) {
      // The chrome itself is ui/consoleUi.ts's FDF screen, drawn UNDER this element; all this
      // one does is give the widgets the same box to be a percentage of. That box is the
      // file's own: 0.8 wide × CONSOLE_BAND_H tall of the 0.6-tall UI space, held at 4:3 and
      // centred exactly as the FDF screen holds it (fdf/render.ts centreBox).
      //
      // The two sizes go on the HUD ROOT, not on the console: --console-h is what anything
      // that must sit clear of the console — the error line, the chat column — reads to know
      // where the console's top edge is. Set it here and only the console could see it.
      console_.classList.add("hud-console-skinned");
      this.root.style.setProperty("--console-h", `calc(var(--stage-h) * ${CONSOLE_BAND_H / UI_HEIGHT})`);
      this.root.style.setProperty("--console-w", `calc(var(--stage-h) * ${UI_WIDTH / UI_HEIGHT})`);
      this.root.classList.add("hud-skinned-console");
      // "HUD Scale" (ui/hudLayout.ts), live: one factor, and style.css does the rest. On the
      // document, because the chat line that rests on the console has a layer of its own.
      const page = document.documentElement.style;
      const scaled = (): void => {
        page.setProperty("--hud-scale", String(hudScale()));
        page.setProperty("--console-drop", uiPx(CONSOLE_BAND_H * (1 - hudScale())));
      };
      scaled();
      this.offHudLayout = onHudLayoutChange(scaled);

      this.placeConsoleSockets();
      // The card's cells are the art's own: four columns and three rows on a 87 × 87-texel
      // pitch, so the grid is 1fr each with the gutters the art leaves between them. In
      // percentages, so they hold at any window size.
      command.style.columnGap = `${COMMAND_GAP.col * 100}%`;
      command.style.rowGap = `${COMMAND_GAP.row * 100}%`;
      if (this.invTitle) {
        place(this.invTitle, CONSOLE_ZONES.inventoryTitle);
        this.invTitle.classList.remove("hud-zone"); // a caption: the clicks go to the console
        this.invTitle.style.pointerEvents = "none";
      }
      place(this.invCover, CONSOLE_INVENTORY_COVER);
      this.invCover.classList.remove("hud-zone"); // decoration: it must not eat the clicks
      this.invCover.style.pointerEvents = "none";
    }

    // Wrapper holds the background and the real console; DOM order ensures the
    // background sits behind the console element.
    const wrapper = document.createElement("div");
    wrapper.append(...(skinned ? [console_] : [bg, console_]));
    return wrapper as unknown as HTMLDivElement;
  }

  /** Flip the dev tools panel (the chat's `/dev`). Returns the new state; the
   *  panel only actually shows while `cheatsAllowed` holds (frame). */
  toggleDevTools(): boolean {
    this.devToolsOn = !this.devToolsOn;
    this.syncCheatPanel();
    return this.devToolsOn;
  }

  /** Light a toggle's button when it was flipped from somewhere else (a typed cheat). */
  markCheat(kind: CheatKind, on: boolean): void {
    this.devTools?.markCheat(kind, on);
  }

  /** Show the panel exactly when it is asked for AND the match is single player. */
  private syncCheatPanel(): void {
    this.devTools?.setShown(this.devToolsOn && this.driver.cheatsAllowed());
  }

  /** The dev tools drawer (ui/devTools.ts): Spawn / Cheats / Overlays, docked down the
   *  right edge between the resource bar and the console. */
  private buildCheatPanel(): HTMLDivElement {
    this.devTools = new DevToolsDrawer(this.driver);
    const root = this.devTools.root;
    root.style.top = uiPx(DEV_TOOLS_AREA.top);
    root.style.bottom = overConsole(DEV_TOOLS_AREA.bottom);
    return root;
  }

  /**
   * The message column (`WorldFrameUnitMessage`, see MSG_AREA for where it sits and why):
   * the lines the MAP has shown — trigger dialog, quest updates, the engine's own reports.
   * Player chat is not in here: it has a display of its own (buildChatLog / CHAT_AREA).
   */
  private buildMessageLog(): HTMLDivElement {
    const column = document.createElement("div");
    column.className = "hud-msgcol";
    // Every length the block uses, as a fraction of the game's 0.6-tall UI space mapped onto
    // --stage-h — so the text is the size the engine's font height asks for at any window
    // size, rather than a pixel count that is right on one monitor. `left` is measured from
    // the centre because the 0.8 box is what it is anchored to (MSG_AREA).
    column.style.left = `calc(50% - ${uiPx(UI_WIDTH / 2 - MSG_AREA.left)})`;
    column.style.bottom = overConsole(MSG_AREA.bottom);
    column.style.width = uiPx(MSG_AREA.width);

    this.msgLog = document.createElement("div");
    this.msgLog.className = "hud-msglog";
    column.append(this.msgLog);
    return column;
  }

  /**
   * The chat display (`ORIGIN_FRAME_CHAT_MSG` / `CChatDisplay`, see CHAT_AREA): what players
   * say, in its own column down the frame's left edge. Its independence from the message
   * column is the feature — neither stack can push the other around.
   */
  private buildChatLog(): HTMLDivElement {
    const column = document.createElement("div");
    column.className = "hud-chatcol";
    // Anchored to the frame's own left edge — this column is the one thing on screen measured
    // from there rather than from the centred 0.8 box, because hard left is what it is. Pinned
    // by its bottom, like the message column: the stack grows upward, newest line last.
    column.style.left = uiPx(CHAT_AREA.left);
    column.style.bottom = overConsole(CHAT_AREA.bottom);
    column.style.width = uiPx(CHAT_AREA.width);

    this.chatLog = document.createElement("div");
    this.chatLog.className = "hud-chatlog";
    column.append(this.chatLog);
    return column;
  }

  /**
   * The voice plates (issue #133): who is talking, stacked upward from just above the
   * console's top edge, hard against the frame's RIGHT edge — the side the command card is on.
   * Like the chat column it is measured from the screen edge and not from the centred 0.8 box.
   */
  private buildVoice(): HTMLDivElement {
    const el = this.voice.el;
    el.style.right = uiPx(VOICE_AREA.right);
    el.style.bottom = overConsole(VOICE_AREA.bottom);
    el.style.width = uiPx(VOICE_AREA.width);
    el.style.setProperty("--voice-h", uiPx(VOICE_AREA.plate));
    el.style.setProperty("--voice-gap", uiPx(VOICE_AREA.gap));
    return el;
  }

  /** Show these players as talking, top to bottom in the order they started (≤ 4). */
  setVoice(entries: readonly VoiceEntry[]): void {
    this.voice.update(entries);
  }

  /**
   * The chat ENTRY line: the box the player types into, centred on the console's top edge
   * (CHAT_BAR). It is NOT in any .fdf — WC3 draws it from `Game.dll` (CGameUI) like the
   * command card and the minimap, so there is no frame to mount, and its backdrop is the
   * tooltip's. Its WORDS are the game's, though: `chatPrompt` resolves the `COLON_MESSAGE_*`
   * GlobalStrings for whichever target is armed.
   */
  private buildChatBar(): HTMLDivElement {
    this.chatBar = document.createElement("div");
    this.chatBar.className = "hud-chatbar";
    this.chatBar.hidden = true;
    this.chatBar.style.width = uiPx(CHAT_BAR.width);
    this.chatBar.style.height = uiPx(CHAT_BAR.height);
    this.chatBar.style.bottom = overConsole(CHAT_BAR.bottom);
    this.chatBar.style.setProperty("--chat-pad", uiPx(CHAT_BAR.padX));
    this.chatPromptEl = document.createElement("span");
    this.chatPromptEl.className = "hud-chat-prompt";
    this.chatInput = document.createElement("input");
    this.chatInput.type = "text";
    this.chatInput.className = "hud-chat-input";
    this.chatInput.maxLength = CHAT_MAX_LENGTH;
    this.chatInput.autocomplete = "off";
    this.chatInput.spellcheck = false;
    this.chatBar.append(this.chatPromptEl, this.chatInput);

    // The entry line answers its own keys. It has to: the HUD's hotkeys stand down while a
    // field has focus (isTyping), which is the whole point — otherwise every letter typed
    // would also fire a command-card hotkey. `onChatKey` is on the WINDOW, capturing, and not on
    // the field: the line may be open over a dialog, and every dialog takes its Escape there
    // (EscMenu.onEscape and its siblings, added when the panel shows, so after this one). Heard
    // on the field, Escape would have closed the panel and left the line up.
    // An open entry line CANNOT be unfocused. Clicking the map, a command button or anything
    // else does not abandon what was typed — only Escape (throw it away) and Enter (send it)
    // close the line, so a stray click mid-sentence costs nothing. The focus is taken back
    // after the blur has finished dispatching, which is the point a browser will accept it.
    this.chatInput.addEventListener("blur", () => {
      if (this.chatBar.hidden) return; // closeChat() hides FIRST, so its own blur lands here
      setTimeout(() => {
        if (!this.chatBar.hidden) this.chatInput.focus();
      }, 0);
    });
    return this.chatBar;
  }

  private readonly chatLayer = document.createElement("div");

  /** The entry line's own keys, ahead of everything else on the page (see buildChatBar). */
  private onChatKey = (e: KeyboardEvent): void => {
    if (e.target !== this.chatInput || this.chatBar.hidden) return;
    if (e.key === "Enter") this.sendChat();
    else if (e.key === "Escape") this.closeChat();
    // Tab belongs to the entry line while the entry line is up: it switches audience. Outside
    // it, the same key cycles the selection's sub-group — hence the stop, and preventDefault so
    // the browser doesn't walk focus to the next element instead.
    else if (e.key === "Tab") this.toggleChatTarget();
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  /**
   * May the chat line be opened now? A stopped match is no bar, and neither is one of the game's
   * own dialogs: the F10 menu, Allies, the Quest Log, a script's, "Victory!" (the developer's
   * request). With a dialog up the script's hold on the console is no bar either, because the
   * end of a match is exactly that: Blizzard.j calls `EnableUserUI(false)` and raises the dialog,
   * and that is when everybody says "gg".
   *
   * A GLUE box over the match (the hotkey editor, the save-replay prompt, an update) keeps Enter:
   * it is that box's own key.
   */
  private mayTalk(): boolean {
    if (this.off || glueModalOpen()) return false;
    return anyModalOpen() || this.driver.controlEnabled();
  }

  /**
   * Who plain Enter talks to right now.
   *
   * Nobody having chosen, the alliances choose: a player WITH allies is talking to them —
   * that is who you are playing with, and it is the audience you want by default — and a
   * player with none has only one audience there is to have. An explicit choice (F12, or a
   * Tab in the entry line) stands, but is still clamped: an allied target you were left
   * holding when the last ally dropped is no target at all.
   */
  private defaultChatTarget(): ChatTarget {
    return this.clampChatTarget(this.chatDefault ?? { scope: this.driver.chatHasAllies() ? "allies" : "all" });
  }

  /** "To Allies" with nobody allied is not a thing the entry line can be — fall back to All. */
  private clampChatTarget(target: ChatTarget): ChatTarget {
    return target.scope === "allies" && !this.driver.chatHasAllies() ? { scope: "all" } : target;
  }

  /** Enter, with whatever modifier picks the audience. */
  private openChatByKey(e: KeyboardEvent): void {
    e.preventDefault();
    this.openChat(e.ctrlKey ? { scope: "allies" } : e.shiftKey ? { scope: "all" } : this.defaultChatTarget());
  }

  /** Open the chat entry line addressed at `target` (Enter → the default, Shift+Enter → all, Ctrl+Enter → allies). */
  openChat(target: ChatTarget): void {
    if (!this.driver.chatAllowed()) return; // a replay (HudDriver.chatAllowed)
    this.chatTarget = this.clampChatTarget(target);
    this.chatPromptEl.textContent = this.driver.chatPrompt(this.chatTarget);
    this.chatBar.hidden = false;
    this.chatInput.value = "";
    this.chatInput.focus();
  }

  get chatOpen(): boolean {
    return !this.chatBar.hidden;
  }

  /**
   * The touch layer's minimap (ui/touchControls.ts): the world point under a finger on the map
   * picture, or null when the finger is not on it. `clamped` takes a finger that STARTED on the
   * minimap and has since slid off it to the nearest edge, as a held mouse drag is. A finger
   * DRAGGED on the minimap only moves the view; a tap there is an ordinary click.
   */
  minimapWorldAt(clientX: number, clientY: number, clamped = false): [number, number] | null {
    const view = this.minimapView;
    if (!view || !view.isConnected || this.off) return null;
    const rect = view.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    let u = (clientX - rect.left) / rect.width;
    let v = (clientY - rect.top) / rect.height;
    if (!clamped) {
      if (u < 0 || u > 1 || v < 0 || v > 1) return null;
      // Only where the minimap is what the finger touches, not a dialog or button over it.
      const top = document.elementsFromPoint(clientX, clientY).find((el) => el.id !== "gamepad-veil" && !el.classList.contains("gamepad-cursor"));
      if (!top || !view.contains(top)) return null;
    }
    u = Math.max(0, Math.min(1, u));
    v = Math.max(0, Math.min(1, v));
    const [ox, oy, w, h] = this.driver.mapBounds();
    return [ox + u * w, oy + (1 - v) * h];
  }

  /**
   * The gamepad's L3+R3 (issue #162): open the chat line at the default audience, as Enter does
   * and behind the same gates, or put an open one away UNSENT, as Escape does. Returns the field
   * when it opened it, so the pad can put its keyboard up over it — null otherwise.
   */
  padToggleChat(): HTMLInputElement | null {
    if (this.chatOpen) {
      this.closeChat();
      return null;
    }
    if (!this.mayTalk() || !this.driver.chatAllowed()) return null;
    this.openChat(this.defaultChatTarget());
    return this.chatInput;
  }

  /** The Quests button's flash (FlashQuestDialogButton): on when the script announced
   *  something, off the moment the log is opened — as in the game. */
  flashQuests(on: boolean): void {
    this.questFx.set(on);
  }

  /** The glow's canvas, for the console strip to hang on its Quests button at every build. */
  questGlow(): HTMLElement {
    return this.questFx.element;
  }

  /**
   * Tab, while typing: switch the line between the two audiences everyone always has — the
   * game's own pair, "To All:" and "To Allies:". With no allies there is no second mode, so
   * Tab is nothing and the line stays where it is.
   *
   * The switch STICKS: it is the mode you are now in, so the next Enter opens there too.
   * What was typed is kept — you are changing who hears the sentence, not abandoning it.
   */
  private toggleChatTarget(): void {
    if (!this.driver.chatHasAllies()) return;
    this.chatTarget = { scope: this.chatTarget.scope === "allies" ? "all" : "allies" };
    this.chatDefault = this.chatTarget;
    this.chatPromptEl.textContent = this.driver.chatPrompt(this.chatTarget);
  }

  private closeChat(): void {
    if (this.chatBar.hidden) return;
    this.chatBar.hidden = true;
    this.chatInput.value = "";
    this.chatInput.blur();
  }

  /** Send what was typed and close. An empty line is not a message — it just closes, which
   *  is how the game treats Enter-Enter with nothing in between. */
  private sendChat(): void {
    const text = sanitizeChat(this.chatInput.value);
    const target = this.chatTarget;
    this.closeChat();
    if (text) this.driver.sendChat(text, target);
  }

  /** Show one on-screen message line (DisplayTextToPlayer & the timed variant).
   *  `duration` is seconds for the timed action, or < 0 for the untimed one — which
   *  in WC3 lingers, so we give it a generous default and let it scroll off. WC3
   *  colour codes (`|cAARRGGBB…|r`, `|n`) are honoured. Newest line sits at the
   *  bottom; we keep the last MSG_MAX so the stack can't grow without bound. */
  showMessage(text: string, duration: number): void {
    this.pushLine(this.msgLog, this.msgTimers, "hud-msgline", MSG_MAX, text, duration);
  }

  /**
   * A line in the message area that STAYS and is rewritten in place until the caller takes it
   * down with `null` — a countdown, which a stack of fresh lines a second apart would bury the
   * log under ("Joiner has lost connection (Time to reconnect 87s...)"). Keyed by the caller.
   */
  setStickyMessage(key: string, text: string | null): void {
    let line = this.stickyLines.get(key);
    if (text === null) {
      line?.remove();
      this.stickyLines.delete(key);
      return;
    }
    // A full log may have pushed it off the top; it comes back as the newest line.
    if (!line || !line.isConnected) {
      line = document.createElement("div");
      line.className = "hud-msgline";
      this.msgLog.append(line);
      this.stickyLines.set(key, line);
    }
    const html = formatColorCodes(text);
    if (line.innerHTML !== html) line.innerHTML = html;
  }
  private readonly stickyLines = new Map<string, HTMLDivElement>();

  /** Show one line of player chat. It goes to the CHAT display, never to the message area —
   *  two frames in the engine (CChatDisplay vs CMessageFrame, ORIGIN_FRAME_CHAT_MSG vs
   *  ORIGIN_FRAME_UNIT_MSG), so what a player says cannot shove the map's own text around.
   *  MiscUI sizes them apart too: WorldFrameChatMessage (0.013) against the message area's
   *  WorldFrameUnitMessage (0.015). */
  showChatMessage(render: () => string, duration: number): void {
    const line = this.pushLine(this.chatLog, this.chatTimers, "hud-chatline", CHAT_MAX, render(), duration, CHAT_FADE_SECS);
    if (line) this.chatRenders.set(line, render);
  }

  /**
   * Re-draw the chat lines still on screen.
   *
   * A speaker's name wears the colour their units wear in the world (mapViewer.renderChat),
   * and the ally-colour filter can move that colour — Alt-A while somebody's line is still
   * up must not leave the name in the colour it was said in. The line is re-rendered rather
   * than patched: what it reads as is the caller's to say, not ours.
   */
  refreshChatColors(): void {
    for (const el of [...this.chatLog.children]) {
      const render = this.chatRenders.get(el as HTMLDivElement);
      if (render) (el as HTMLDivElement).innerHTML = formatColorCodes(render());
    }
  }

  /** One line into one of the two stacks: newest at the bottom, oldest scrolled off past
   *  `max`, and removed again on its own timer. WC3 colour codes are honoured. Returns the
   *  element, so a caller that can re-render it later (see `showChatMessage`) can hold it.
   *  With a `fadeSecs`, a line whose time is up is faded out over that long (the `fading`
   *  class) and only then removed; one scrolled off past `max` still goes at once. */
  private pushLine(
    log: HTMLDivElement,
    timers: Set<number>,
    cls: string,
    max: number,
    text: string,
    duration: number,
    fadeSecs = 0,
  ): HTMLDivElement | null {
    if (!text) return null;
    const line = document.createElement("div");
    line.className = cls;
    line.innerHTML = formatColorCodes(text);
    log.append(line);
    while (log.childElementCount > max) log.firstElementChild?.remove();
    const secs = duration >= 0 ? duration : MSG_DEFAULT_SECS;
    const id = window.setTimeout(() => {
      timers.delete(id);
      if (fadeSecs <= 0 || !line.isConnected) {
        line.remove();
        return;
      }
      line.style.setProperty("--fade-secs", `${fadeSecs}s`);
      line.classList.add("fading");
      const gone = window.setTimeout(() => {
        line.remove();
        timers.delete(gone);
      }, fadeSecs * 1000);
      timers.add(gone);
    }, Math.max(0.5, secs) * 1000);
    timers.add(id);
    return line;
  }

  /** The single gold line the engine flashes above the console when a command is
   *  refused ("Not enough gold.", "Build more Farms…"). It is NOT the message log:
   *  WC3 keeps one centred line here, replaced — never stacked — by the next error. */
  private buildErrorLine(): HTMLDivElement {
    this.errLine = document.createElement("div");
    this.errLine.className = "hud-error";
    return this.errLine;
  }

  /** Show one command error. Re-showing restarts the timer and replaces the text,
   *  so mashing an unaffordable button holds one steady line rather than a stack. */
  showError(text: string): void {
    if (!text) return;
    clearTimeout(this.errTimer);
    this.errLine.textContent = text;
    this.errLine.classList.remove("hud-error-on");
    void this.errLine.offsetWidth; // restart the fade-in animation on a repeat error
    this.errLine.classList.add("hud-error-on");
    this.errTimer = window.setTimeout(() => this.errLine.classList.remove("hud-error-on"), ERROR_SECS * 1000);
  }

  /** The engine's `WorldFrameTopMessage`: one large centred line under the time-of-day
   *  indicator, replaced — never stacked — by the next. Its one tenant is the upkeep band. */
  private buildTopMessage(): HTMLDivElement {
    this.topLine = document.createElement("div");
    this.topLine.className = "hud-top-message";
    return this.topLine;
  }

  /** Crossing an upkeep bracket: the real client prints the band's OWN label — the same
   *  `UPKEEP_NONE`/`_LOW`/`_HIGH` string the resource bar shows, colour code and all, so a
   *  map's war3mapSkin.txt rename reaches it too — large, under the clock (TOP_MESSAGE). */
  showUpkeep(band: 0 | 1 | 2): boolean {
    if (this.driver.isObserver()) return false; // a watcher has no food and no upkeep
    clearTimeout(this.topTimer);
    // Our match clock (not the 1.30.4 console's) sits under the medallion too, right where the
    // real line starts; with it up, the line drops just clear of it rather than over it.
    const clock = this.matchClock && !this.matchClock.hidden ? OBS.time + OBS.score.font * 1.3 : 0;
    this.topLine.style.top = uiPx(Math.max(TOP_MESSAGE.top, clock));
    this.topLine.innerHTML = wc3ToHtml(this.driver.uiString(UPKEEP_KEY[band], UPKEEP_FALLBACK[band]));
    this.topLine.classList.remove("hud-top-message-on");
    void this.topLine.offsetWidth; // restart the fade on a quick second crossing
    this.topLine.classList.add("hud-top-message-on");
    this.topTimer = window.setTimeout(() => this.topLine.classList.remove("hud-top-message-on"), TOP_MESSAGE.secs * 1000);
    return true;
  }

  /** Clear every on-screen message (the ClearTextMessages action). The chat display is left
   *  alone: it is a separate frame the action does not name, and a map wiping its own text
   *  has no business deleting what the players said to each other. */
  clearMessages(): void {
    for (const id of this.msgTimers) clearTimeout(id);
    this.msgTimers.clear();
    this.msgLog.replaceChildren();
  }

  /** `BlzChangeMinimapTerrainTex` — the map swaps the minimap's terrain picture for art of its
   *  own. Cropped and letterboxed exactly as the picture `buildMinimap` reads at start is, and
   *  hidden with it by the terrain toggle. Before the HUD is built there is nothing to swap: the
   *  driver hands the new picture to `buildMinimap` itself. */
  setMinimapImage(image: HTMLCanvasElement): void {
    if (!this.minimapView) return;
    const cropped = cropMinimapLetterbox(image, this.minimapAspect);
    cropped.className = "hud-minimap-img";
    cropped.hidden = !this.minimapTerrainShown;
    if (this.minimapImg) this.minimapImg.replaceWith(cropped);
    else this.minimapView.insertBefore(cropped, this.blightCanvas ?? this.dotsCanvas ?? null);
    this.minimapImg = cropped;
  }

  /** The world rect the minimap frames has moved — a script's `SetCameraBounds`, which the
   *  minimap follows (world/terrain.ts `scriptMinimapFrame`). The dots, the camera box, the fog
   *  and a click all read `driver.mapBounds()` as they draw, so what is left is everything
   *  sized to its ASPECT once at build: the canvases, the picture's letterbox and the fitted
   *  view. A frame of the same shape (Test of Faith's arenas: square map, square arenas)
   *  changes none of them, and the next dots pass redraws on the new frame by itself. */
  refreshMinimapFrame(): void {
    if (!this.minimapView) return;
    const aspect = this.frameAspect();
    if (Math.abs(aspect - this.minimapAspect) < 1e-6) return;
    this.setMinimapAspect(aspect);
    if (this.dotsCanvas) {
      this.fogCanvas.width = this.mmW;
      this.fogCanvas.height = this.mmH;
    }
    this.fogImage = null; // sized mmW × mmH
    this.fogTurn = 0; // the resized veil canvas is blank: repaint it on the next redraw
    const image = this.driver.minimapImage();
    if (image) this.setMinimapImage(image);
    this.fitMinimap();
  }

  private frameAspect(): number {
    const [, , mapW, mapH] = this.driver.mapBounds();
    return mapW > 0 && mapH > 0 ? mapW / mapH : 1;
  }

  private setMinimapAspect(aspect: number): void {
    this.minimapAspect = aspect;
    this.mmW = aspect >= 1 ? MINIMAP_SIZE : Math.round(MINIMAP_SIZE * aspect);
    this.mmH = aspect >= 1 ? Math.round(MINIMAP_SIZE / aspect) : MINIMAP_SIZE;
  }

  private buildMinimap(): HTMLDivElement {
    const box = document.createElement("div");
    box.className = "hud-minimap";
    this.minimapBox = box;

    // The map's aspect drives everything below: the picture, the dots canvas and
    // the click→pan mapping all live on one rect — the map contain-fitted into the
    // frame and centred, so a square map fills the frame and a 3:4 map pillarboxes
    // rather than stretching (issue #42).
    const aspect = this.frameAspect();
    this.setMinimapAspect(aspect);

    const view = document.createElement("div");
    view.className = "hud-minimap-view";
    this.minimapView = view;
    box.appendChild(view);

    const image = this.driver.minimapImage();
    if (image) {
      const cropped = cropMinimapLetterbox(image, aspect);
      cropped.className = "hud-minimap-img";
      cropped.hidden = !this.minimapTerrainShown;
      this.minimapImg = cropped;
      view.appendChild(cropped);
    }
    // Blight sits on the picture and under the fog (MinimapBlight). Built here and sized on
    // its first paint, because its resolution is the TERRAIN's, not the widget's.
    this.blightCanvas = document.createElement("canvas");
    this.blightCanvas.className = "hud-minimap-blight";
    this.blightCanvas.hidden = true;
    view.appendChild(this.blightCanvas);
    // Three layers over it: the fog veil, the map's markers, and what moves. The markers have
    // one of their own because they hold still — it is repainted only when one changes, so it
    // can afford the screen's own resolution (`drawMapMarkers`).
    this.fogCanvas = document.createElement("canvas");
    this.fogCanvas.className = "hud-minimap-dots";
    this.fogCanvas.width = this.mmW;
    this.fogCanvas.height = this.mmH;
    view.appendChild(this.fogCanvas);
    this.marksCanvas = document.createElement("canvas");
    this.marksCanvas.className = "hud-minimap-dots";
    this.marksKey = "";
    view.appendChild(this.marksCanvas);
    this.dotsCanvas = document.createElement("canvas");
    this.dotsCanvas.className = "hud-minimap-dots";
    view.appendChild(this.dotsCanvas);

    // The camera box (issue #112): a white hairline rectangle over the map picture marking the
    // ground the viewport is looking at. A DOM box rather than another figure on the dots canvas
    // — that canvas redraws at DOTS_PERIOD (10 Hz), and a box that lags the view by up to a
    // tenth of a second while you drag it is the one thing this widget must not do. Sized in
    // PERCENTAGES of the map picture, so it is proportional to the map (a rect covering a fifth
    // of a 96×96 map covers a tenth of a 192×192 one) and needs no re-fit when the frame resizes.
    // Its own wrapper clips it: near a map edge the view spills past the terrain, and the
    // overhang must stop at the picture rather than run out over the console art.
    const camClip = document.createElement("div");
    camClip.className = "hud-minimap-camclip";
    this.camRect = document.createElement("div");
    this.camRect.className = "hud-minimap-cam";
    camClip.appendChild(this.camRect);
    view.appendChild(camClip);

    // The frame is sized in percentages of the console art, so its pixel size moves
    // with the window; re-fit the view whenever it does.
    this.fitMinimap();
    this.minimapResize = new ResizeObserver(() => this.fitMinimap());
    this.minimapResize.observe(box);

    // Pointer → world point on the map picture. Clamped to the map, because a drag holds the
    // pointer captured and it may well leave the minimap while the button is still down.
    const worldAt = (e: PointerEvent): [number, number] => {
      const rect = view.getBoundingClientRect();
      const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      const [ox, oy, w, h] = this.driver.mapBounds();
      return [ox + u * w, oy + (1 - v) * h]; // minimap is north-up
    };
    view.addEventListener("pointerdown", (e) => {
      if (e.button === 1) return; // middle button: nothing on the minimap
      const [wx, wy] = worldAt(e);
      // Alt-click marks the spot for the team before anything else looks at the click — a
      // ping is not an order, and must not be read as one.
      if (e.altKey && e.button === 0) {
        this.driver.minimapPing(wx, wy);
        return;
      }
      // The minimap takes orders too (issue #64): right-click moves, an armed order aims.
      const r = this.driver.minimapClick(wx, wy, e.button === 2, e.shiftKey);
      if (r === "ordered") this.clearOrderMode();
      if (r !== "none") return;
      this.driver.panTo(wx, wy); // plain left-click: jump the camera there
      // …and it can be HELD: the camera keeps following the pointer until the button comes up
      // (issue #112), which is how WC3 sweeps the view across a map. Only the plain left-press
      // drags — a ping, an order and a right-click have all returned above, and each of those
      // is a one-shot gesture in the real game too.
      this.minimapDrag = e.pointerId;
      view.setPointerCapture(e.pointerId);
    });
    view.addEventListener("pointermove", (e) => {
      if (this.minimapDrag !== e.pointerId) return;
      const [wx, wy] = worldAt(e);
      this.driver.panTo(wx, wy);
    });
    const endDrag = (e: PointerEvent): void => {
      if (this.minimapDrag !== e.pointerId) return;
      this.minimapDrag = null;
      if (view.hasPointerCapture(e.pointerId)) view.releasePointerCapture(e.pointerId);
    };
    view.addEventListener("pointerup", endDrag);
    view.addEventListener("pointercancel", endDrag);
    // Idle-worker button — the race's own worker button above the minimap, with an idle count
    // at the bottom-right. Click (or F8 / ~) selects and cycles through workers doing nothing.
    // Hidden when there are none.
    //
    // The art is war3skins' `IdlePeon` for the local race (BTNPeasant / BTNPeon / BTNWisp /
    // BTNAcolyte) and nothing else: a command button in WC3 carries its gold frame IN the
    // texture, so a border of our own around it is a second frame. It sinks under the press
    // exactly as a hero-bar button does — same `onPress`, same `.pressed`.
    //
    // Its words are the game's too: `IDLE_PEON` "Idle Workers (F8)" over `IDLE_PEON_DESC`
    // (GlobalStrings.fdf 525-526) — both of which, with the icon, a map's war3mapSkin.txt may
    // rewrite (Test of Balance renames all three "Traits").
    this.idleWorkerBadge = document.createElement("button");
    this.idleWorkerBadge.className = "hud-idle-worker hud-iconbtn";
    this.idleWorkerBadge.onpointerenter = () => {
      const t = this.driver.uiString("IDLE_PEON", "Idle Workers (|Cfffed312F8|R)");
      const b = this.driver.uiString("IDLE_PEON_DESC", "One or more workers aren't earning their keep.");
      this.setTooltip(`<div class="hud-tooltip-title">${wc3ToHtml(t)}</div><div class="hud-tooltip-desc">${wc3ToHtml(b)}</div>`);
    };
    this.idleWorkerBadge.onpointerleave = () => {
      this.cmdTooltip.hidden = true;
    };
    this.idleWorkerBadge.hidden = true;
    // Its count wears the same boxed badge every other count in the game does (countBadge).
    this.idleWorkerCount = countBadge();
    this.idleWorkerCount.classList.add("hud-idle-count");
    this.idleWorkerBadge.appendChild(this.idleWorkerCount);
    this.idleWorkerBadge.addEventListener("pointerdown", (e) => e.stopPropagation()); // never a minimap ping
    onPress(this.idleWorkerBadge, () => this.driver.cycleIdleWorker());
    box.appendChild(this.idleWorkerBadge);
    return box;
  }

  /**
   * The Ally Color Mode button — the third socket in the column right of the minimap.
   *
   * One button, three faces: it shows the mode it is IN — the crossed axes for player colours
   * (mode 1), the pauldron for the filtered minimap (mode 2), the pauldron and its lens for
   * the filtered world too (mode 3) — and a click steps to the next one, exactly as Alt-A
   * does. Held down it wears that same face's `-down` twin, which is what the art ships a
   * TRIPLE per mode for (`MiniMapAllyButton{Off,Inactive,Active}{Enabled,Pushed,Disabled}` in
   * `UI\war3skins.txt`). See game/allyColor.ts for the whole table.
   *
   * The art is the game's own and carries its whole look — the gold rim included — so there
   * is no border of ours around it, the same rule every command button follows. Named by
   * war3skins KEY rather than by path, which is also what lets the four races share one
   * button honestly: the keys sit in the file's [Default] section because Blizzard only ever
   * drew the Human one.
   */
  private buildAllyColorButton(): HTMLButtonElement {
    const { btn, refresh } = this.buildMinimapButton({
      cls: "hud-minimap-ally",
      skin: (press) => allyButtonSkin(this.driver.allyColorMode(), press),
      enabled: () => this.driver.allyColorButtonEnabled(),
      press: () => this.driver.cycleAllyColorMode(), // the face IS the mode, so it changes under the cursor
      // `|Cff…` runs in the body are what paint "Allies" teal and "Enemies" red in the text.
      tooltip: ["MINIMAPALLYCOLORTOOLTIP", "Set Ally Color Mode (|Cfffed312Alt-A|R)", "This option cycles through three different unit color modes."],
    });
    this.allyColorRefresh = refresh;
    return btn;
  }
  private allyColorRefresh: (() => void) | null = null;

  /** Redress the button for the mode it is now in — after a click, Alt-A, or a script's
   *  `SetAllyColorFilterState` / `EnableMinimapFilterButtons`. Public because the mode can
   *  change from outside the HUD entirely (mapViewer wires both). */
  refreshAllyColorButton(): void {
    this.allyColorRefresh?.();
  }

  /** …and the same for the creep button, which `EnableMinimapFilterButtons` also reaches. */
  refreshCreepButton(): void {
    this.creepRefresh?.();
  }
  private creepRefresh: (() => void) | null = null;

  /**
   * The Minimap Signal button — the FIRST socket of the column. Pressed (or Alt-G) it arms a
   * target: the next left-click on the game world or on the minimap puts a signal there for the
   * player's allies ("Targeting a position on the minimap or in the game world will display a
   * signal at that location on your allies' minimaps", MINIMAPSIGNALTOOLTIP_UBER). Alt+left-click
   * does the same with no reticle at all. One face, `MiniMapSignalButton{Enabled,Pushed,Disabled}`.
   */
  private buildSignalButton(): HTMLButtonElement {
    return this.buildMinimapButton({
      cls: "hud-minimap-signal",
      skin: (press) => `MiniMapSignalButton${press}`,
      enabled: () => true,
      press: () => this.armSignal(),
      tooltip: [
        "MINIMAPSIGNALTOOLTIP",
        "Minimap Signal (|Cfffed312Alt-G|R)",
        "This option will allow you to send a minimap signal notification to all your allies.",
      ],
    }).btn;
  }

  /** Arm the Minimap Signal's target — the button and Alt-G. */
  private armSignal(): void {
    this.driver.armSignal();
    this.setArmed(true);
  }

  /**
   * Toggle Minimap Terrain — the SECOND socket. Whether the map's picture is drawn under the
   * dots ("You can use this feature if you are having difficulty seeing units on top of the
   * terrain", MINIMAPTERRAINTOOLTIP_UBER). Its face is the state it is in: `…TerrainButtonActive…`
   * while the terrain shows, `…Inactive…` while it is hidden.
   */
  private buildTerrainButton(): HTMLButtonElement {
    const { btn, refresh } = this.buildMinimapButton({
      cls: "hud-minimap-terrain",
      skin: (press) => `MiniMapTerrainButton${this.minimapTerrainShown ? "Active" : "Inactive"}${press}`,
      enabled: () => true,
      press: () => this.toggleMinimapTerrain(),
      tooltip: [
        "MINIMAPTERRAINTOOLTIP",
        "Toggle Minimap Terrain (|Cfffed312Alt-T|R)",
        "This option will toggle the display of the terrain on the minimap.",
      ],
    });
    this.terrainRefresh = refresh;
    return btn;
  }

  /** Whether the minimap draws the map's picture (Toggle Minimap Terrain). */
  private minimapTerrainShown = true;
  private minimapImg: HTMLElement | null = null; // the map's picture, which that toggle hides
  private terrainRefresh: (() => void) | null = null;

  private toggleMinimapTerrain(): void {
    this.minimapTerrainShown = !this.minimapTerrainShown;
    if (this.minimapImg) this.minimapImg.hidden = !this.minimapTerrainShown;
    this.blightVersion = -1; // repaint (or hide) the blight with the terrain it belongs to
    this.terrainRefresh?.();
  }

  /**
   * Toggle Minimap Creep Display — the FOURTH socket, under the Ally Color Mode button. Whether
   * the creep camp indicators are drawn (MINIMAPCREEPCOLORTOOLTIP_UBER: "the glowing circles on
   * the minimap which denote the location of creep camps"). `…CreepButtonActive…` while they
   * show, `…Inactive…` while they are hidden, and greyed when the map takes the button away —
   * `EnableMinimapFilterButtons`'s SECOND argument is this button, as its first is the ally one.
   */
  private buildCreepButton(): HTMLButtonElement {
    const { btn, refresh } = this.buildMinimapButton({
      cls: "hud-minimap-creep",
      skin: (press) => `MiniMapCreepButton${this.minimapCreepsShown ? "Active" : "Inactive"}${press}`,
      enabled: () => this.driver.creepButtonEnabled(),
      press: () => this.toggleMinimapCreeps(),
      tooltip: [
        "MINIMAPCREEPCOLORTOOLTIP",
        "Toggle Minimap Creep Display (|Cfffed312Alt-R|R)",
        "This option will toggle the display of the creep camp indicators on the minimap.",
      ],
    });
    this.creepRefresh = refresh;
    return btn;
  }

  /** Whether the minimap draws the creep camp indicators (Toggle Minimap Creep Display). */
  private minimapCreepsShown = true;

  private toggleMinimapCreeps(): void {
    this.minimapCreepsShown = !this.minimapCreepsShown;
    this.dotsT = DOTS_PERIOD; // the markers are on the dots canvas: redraw it now, not in 100 ms
    this.creepRefresh?.();
  }

  /**
   * One button of the minimap's column, and everything the four have in common.
   *
   * The art is the game's own and carries its whole look — the gold rim included — so there is
   * no border of ours around it, the same rule every command button follows. Named by war3skins
   * KEY rather than by path, which is also what lets the four races share one button honestly:
   * the keys sit in the file's [Default] section because Blizzard only ever drew the Human ones.
   * Held down it wears the face's `…Pushed` twin, and a button the map has taken away wears its
   * own `…Disabled` one — never a filter of ours over a live face.
   *
   * The press: `onPress` gives it the same sink-and-release every other console button has. A
   * disabled button is bound all the same and simply does nothing — the same discipline the
   * upper button bar follows, so a button that comes back does not need re-binding. The tooltip
   * is the game's own two strings, `KEY` over `KEY_UBER`, in the slab every HUD tooltip uses.
   */
  private buildMinimapButton(opts: {
    cls: string;
    skin: (press: "Enabled" | "Pushed" | "Disabled") => string;
    enabled: () => boolean;
    press: () => void;
    tooltip: [key: string, title: string, body: string];
  }): { btn: HTMLButtonElement; refresh: () => void } {
    const btn = document.createElement("button");
    btn.className = `hud-minimap-btn ${opts.cls} hud-iconbtn`;
    const paint = (press: "Enabled" | "Pushed" | "Disabled"): void => {
      const url = this.driver.blpUrl(this.driver.skinPath(opts.skin(press)));
      btn.style.backgroundImage = url ? `url(${url})` : "";
      btn.classList.toggle("disabled", press === "Disabled");
    };
    const refresh = (): void => paint(opts.enabled() ? "Enabled" : "Disabled");
    onPress(btn, () => {
      if (!opts.enabled()) return;
      opts.press();
      refresh();
    });
    btn.oncontextmenu = (e) => e.preventDefault();
    btn.addEventListener("pointerdown", (e) => {
      if (e.button === 0 && opts.enabled()) paint("Pushed");
    });
    btn.addEventListener("pointerup", refresh);
    btn.onpointerenter = () => {
      const [key, title, body] = opts.tooltip;
      const t = rekeyed(this.driver.uiString(key, title));
      const b = this.driver.uiString(`${key}_UBER`, body);
      this.setTooltip(`<div class="hud-tooltip-title">${wc3ToHtml(t)}</div><div class="hud-tooltip-desc">${wc3ToHtml(b)}</div>`);
    };
    btn.onpointerleave = () => {
      this.cmdTooltip.hidden = true;
      refresh(); // a press dragged off the button never got its pointerup
    };
    refresh();
    return { btn, refresh };
  }

  /**
   * AUTO CAMERA (issue #167) — an observer's checkbox. Built here and ADOPTED by the observer
   * HUD (issue #168, ui/observerHud.ts), which parks it above its selection panel; the place
   * this sets is only where it stands if that HUD could not be built (no install mounted).
   *
   * Everything about it is the game's own observer panel (`UI\FrameDef\UI\ObserverPanel.fdf`
   * `ObserverCameraCheckBox`): a SIMPLECHECKBOX 0.02 square wearing `ReplayCheckBoxNormal` /
   * `…Pressed` / `…Check` (war3skins — the EscMenu checkbox art, per race), its label the
   * `REPLAY_CAMERA` string, which GlobalStrings spells "Auto Camera", in
   * `ObserverPanelStringTemplate` (MasterFont 0.008, gold 0.99/0.827/0.0705, a black drop
   * shadow), 0.005 to the right of the box. Only its PLACE is the issue's rather than the file's
   * (which parks the panel low, beside the console). What it does is game/autoCamera.ts.
   */
  /** The observer HUD, for a watcher only (issue #168). */
  private observerHud: ObserverHud | null = null;
  /** The dev tools panel (buildCheatPanel), and whether the player has asked for it — on by
   *  default only on the dev server with `?dev` on the URL. Shown when both this and
   *  `cheatsAllowed` hold. */
  private devTools: DevToolsDrawer | null = null;
  private devToolsOn = import.meta.env.DEV && new URLSearchParams(location.search).has("dev");
  /** The match clock under the medallion, for a player (a watcher's is the observer HUD's). */
  private matchClock: HTMLDivElement | null = null;
  private autoCamBox: { root: HTMLElement; box: HTMLElement; check: HTMLElement; paint: (pressed: boolean) => void } | null = null;
  private buildAutoCameraBox(): HTMLElement {
    const root = document.createElement("div");
    root.className = "hud-autocam";
    root.hidden = true;
    root.style.setProperty("--autocam-left", uiPx(HERO_BAR.left));
    root.style.setProperty("--autocam-top", uiPx(HERO_BAR.top));
    root.style.setProperty("--autocam-box", uiPx(AUTO_CAMERA_BOX.box));
    root.style.setProperty("--autocam-gap", uiPx(AUTO_CAMERA_BOX.gap));
    root.style.setProperty("--autocam-font", uiPx(AUTO_CAMERA_BOX.font));
    const box = document.createElement("button");
    box.className = "hud-autocam-box hud-iconbtn";
    const check = document.createElement("div");
    check.className = "hud-autocam-check";
    box.appendChild(check);
    const label = document.createElement("span");
    label.className = "hud-autocam-label";
    label.textContent = this.driver.uiString("REPLAY_CAMERA", "Auto Camera");
    root.append(box, label);
    const paint = (pressed: boolean): void => {
      const face = this.driver.blpUrl(this.driver.skinPath(pressed ? "ReplayCheckBoxPressed" : "ReplayCheckBoxNormal"));
      box.style.backgroundImage = face ? `url(${face})` : "";
      const tick = this.driver.blpUrl(this.driver.skinPath("ReplayCheckBoxCheck"));
      check.style.backgroundImage = tick ? `url(${tick})` : "";
      check.hidden = !this.driver.autoCamera();
    };
    // The LABEL is part of the control, as a checkbox's text is in the game's own panels.
    const toggle = (): void => {
      this.driver.setAutoCamera(!this.driver.autoCamera());
      paint(false);
    };
    onPress(box, toggle);
    label.addEventListener("pointerdown", (e) => { if (e.button === 0) { e.preventDefault(); toggle(); } });
    box.addEventListener("pointerdown", (e) => { if (e.button === 0) paint(true); });
    box.addEventListener("pointerup", () => paint(false));
    box.onpointerleave = () => paint(false);
    box.oncontextmenu = (e) => e.preventDefault();
    this.autoCamBox = { root, box, check, paint };
    paint(false);
    return root;
  }

  /** Shown only to an observer, and kept in step with the switch (a hotkey or a script may
   *  have moved it since the last click). */
  private refreshAutoCameraBox(): void {
    const a = this.autoCamBox;
    if (!a) return;
    const show = this.driver.isObserver();
    if (a.root.hidden === show) a.root.hidden = !show;
    if (show) {
      const on = this.driver.autoCamera();
      if (a.check.hidden === on) a.check.hidden = !on;
    }
  }

  /**
   * The hero bar: up to seven buttons hanging down the screen's top-left corner.
   *
   * Built once, at full count, and shown/hidden per hero — the bar is a fixed ladder of slots
   * in the real game (the buttons distribute down it and never re-arrange), so nothing here
   * is re-created as heroes are hired or die.
   */
  private heroBarEl: HTMLElement | null = null;
  private buildHeroBar(): HTMLDivElement {
    const bar = document.createElement("div");
    bar.className = "hud-herobar";
    this.heroBarEl = bar;
    // Every size the bar uses, handed to the stylesheet as a length so the whole thing scales
    // with the game's box (the 0.6-tall UI space maps to --stage-h) instead of the window.
    bar.style.setProperty("--hero-left", uiPx(HERO_BAR.left));
    bar.style.setProperty("--hero-top", uiPx(HERO_BAR.top));
    bar.style.setProperty("--hero-slot", uiPx(HERO_BAR.slot)); // the widget's ONE size (see HERO_BAR)
    for (let i = 0; i < HERO_BAR.max; i++) {
      const slot = document.createElement("div");
      slot.className = "hud-hero-slot";
      slot.hidden = true;
      const btn = document.createElement("button");
      btn.className = "hud-hero-btn";
      // Unspent skill points: `HeroLevel.mdx` over the portrait of the hero that has one
      // waiting (ui/heroLevelFx.ts — war3skins names it `HeroBarPointModel`, which is this
      // button and nothing else), plus the count itself in the bottom-right corner, which is
      // what issue #95 asks for.
      const fx = this.heroLevelFx.makeOverlay();
      const points = countBadge(); // unspent skill points, bottom-right
      btn.append(points);
      const bars = document.createElement("div");
      bars.className = "hud-hero-bars";
      const hp = document.createElement("div");
      hp.className = "hud-hero-bar";
      const hpFill = document.createElement("div");
      hpFill.className = "hud-hero-fill";
      hp.appendChild(hpFill);
      const mana = document.createElement("div");
      mana.className = "hud-hero-bar";
      const manaFill = document.createElement("div");
      manaFill.className = "hud-hero-fill mana";
      mana.appendChild(manaFill);
      bars.append(hp, mana);
      // The effect goes in BEFORE the portrait and outside it, so it draws BEHIND: the button
      // paints an opaque icon over its own box, and what is left of the model is the part that
      // reaches past the portrait's edge — which is the whole of what the model is for. Two
      // positioned siblings with no z-index paint in tree order, so the order of this one line
      // is the entire mechanism.
      slot.append(fx, btn, bars);
      bar.appendChild(slot);
      this.heroSlots.push({ slot, btn, fx, points, bars, hp, mana, hpFill, manaFill });
      // A click selects that hero, a double-click also jumps the camera to it — the mouse
      // half of F1/F2/F3, which count in this same order. Bound through `onPress` so the
      // button sinks under the press exactly as a command-card button does.
      //
      // …unless something is AIMED. A hero's button stands in for the hero, so anything the
      // player is holding over the map is spent on it here too, in the order the console
      // spends them:
      //
      //  • an armed SPELL, ITEM or ATTACK targets the hero (`tryTargetArmedAtHero`, the same
      //    door the group grid's icons use). This is what the portraits are for: the hero a
      //    Heal or a Staff of Preservation is meant for is very often the one body on the map
      //    you cannot see.
      //  • an item PICKED UP out of the inventory (right-click, `mode: "move"`) is handed
      //    over, exactly as clicking that hero's body on the map does.
      //
      // The two cannot both be true — one is an item being USED, the other an item being
      // GIVEN — and only a refusal of both falls through to selecting.
      //
      // Right-click is the button's OTHER meaning (`alt`): the order a right-click on this
      // hero's BODY in the world would give — rally a selected production building onto it,
      // or send the selection to follow it — without having to find the body, which is very
      // often off screen. With something armed it DISARMS instead, as a right-click does
      // everywhere else.
      //
      // It goes through `onPress` for the same reason the left button does, and it is the
      // same lesson the autocast buttons already learned: hung off `contextmenu` the portrait
      // never MOVED under the right press, because the browser fires that at whichever end of
      // the click the platform chose rather than at the press. Bound here, the portrait sinks
      // under the press and the order leaves on the release, so it can be backed out of by
      // sliding off it. `contextmenu` is left doing the one thing it is for — the menu.
      onPress(
        btn,
        (e) => {
          const aimed = this.driver.tryTargetArmedAtHero(i, e.shiftKey);
          if (aimed) {
            if (aimed !== "armed") this.clearOrderMode();
            return;
          }
          if (this.driver.dropItemOnHero(i)) {
            this.setArmed(false);
            this.refreshSelectionNow();
            return;
          }
          // Ctrl+click needs no branch of its own: it keeps the clicked icon's sub-group
          // (`selectGridType`), and a hero is a sub-group of one, which is this selection.
          // SHIFT adds the hero to what is already selected, as Shift+F1 and a shift-click on
          // its body do — the selection, never a control group.
          if (e.shiftKey) this.driver.addHeroToSelection(i);
          else this.driver.selectHero(i, false);
          this.refreshSelectionNow();
        },
        (e) => {
          if (this.driver.rightClickHero(i, e.shiftKey)) this.clearOrderMode();
        },
      );
      // A shift double-click is two ADDS: re-selecting here would throw the group away.
      btn.addEventListener("dblclick", (e) => {
        if (!e.shiftKey) this.driver.selectHero(i, true);
      });
      btn.oncontextmenu = (e) => e.preventDefault();
      // …and the drag half of handing an item over: drop an inventory icon on the portrait.
      // preventDefault on dragover is what marks the button as a drop target at all.
      btn.addEventListener("dragover", (e) => {
        if (e.dataTransfer?.types.includes(INV_DRAG_TYPE)) e.preventDefault();
      });
      btn.addEventListener("drop", (e) => {
        e.preventDefault();
        const raw = e.dataTransfer?.getData(INV_DRAG_TYPE) ?? "";
        const slot = Number(raw);
        if (raw === "" || !Number.isInteger(slot)) return; // not one of ours — `Number("")` is 0
        this.driver.dropItemOnHero(i, slot);
        this.refreshSelectionNow();
      });
    }
    return bar;
  }

  /**
   * `SetReservedLocalHeroButtons(n)` — leave the top `n` places of the hero bar EMPTY, so the
   * player's own heroes start below them (a map that draws something of its own in that corner,
   * or keeps the first places for heroes an ally shares). The places are spacers the size of a
   * slot, put in ahead of the real ones: the heroes keep their order, their F-keys and their
   * click indices, and simply hang lower. Capped at the bar's own seven.
   */
  setReservedHeroSlots(count: number): void {
    const bar = this.heroSlots[0]?.slot.parentElement;
    if (!bar) return;
    for (const old of bar.querySelectorAll(".hud-hero-reserved")) old.remove();
    const n = Math.max(0, Math.min(HERO_BAR.max, Math.floor(count)));
    for (let i = 0; i < n; i++) {
      const spacer = document.createElement("div");
      spacer.className = "hud-hero-reserved";
      bar.prepend(spacer);
    }
  }

  /** Push the current heroes onto the bar's slots. Called every frame: seven slots of
   *  bar widths is cheaper than working out whether anything moved. */
  private refreshHeroBar(): void {
    const heroes = this.driver.heroBar();
    for (let i = 0; i < this.heroSlots.length; i++) {
      const s = this.heroSlots[i];
      const h: HeroBarEntry | undefined = heroes[i];
      if (!h) {
        s.slot.hidden = true;
        continue;
      }
      s.slot.hidden = false;
      // A DEAD hero keeps its slot and wears the icon's own greyed twin — the same texture
      // swap a command button makes, and for the same reason (see disabledIconPath): the twin
      // is desaturated AND frameless, and losing the gold frame is most of what reads as
      // "you can't press this". Falls back to the live art for the icons that ship no twin.
      const art = h.dead ? (h.disabledIcon ?? h.icon) : h.icon;
      const url = this.art(art ? this.driver.blpUrl(art) : null);
      // Every frame, so only what CHANGED is written: an inline style is re-parsed on every
      // assignment, and a data-URL `url(…)` is tens of kilobytes of string to parse.
      if (s.lastArt !== url) {
        s.lastArt = url;
        s.btn.style.backgroundImage = url ? `url(${url})` : "";
      }
      const deadFlag = h.dead ? "1" : "";
      if (s.slot.dataset.dead !== deadFlag) s.slot.dataset.dead = deadFlag;
      // Its bars are gone with it — the whole CONTAINER, not the two bars inside it. A corpse
      // has no health to report (a bar sitting at zero reads as a hero about to die rather
      // than one already dead), and the frame the bars sit in is painted, so hiding only its
      // contents leaves an empty black box hanging under the portrait.
      s.bars.hidden = h.dead;
      s.hp.hidden = h.dead;
      s.mana.hidden = h.dead || h.manaFrac < 0; // a hero with no pool shows no mana bar
      if (!h.dead) {
        const hpFrac = Math.max(0, Math.min(1, h.hpFrac));
        const manaFrac = Math.max(0, Math.min(1, h.manaFrac));
        if (s.lastHp !== hpFrac) {
          s.lastHp = hpFrac;
          s.hpFill.style.width = `${hpFrac * 100}%`;
          // WC3 tints every status bar green→yellow→red by fraction, the hero bar's included.
          s.hpFill.dataset.state = barState(hpFrac);
        }
        if (s.lastMana !== manaFrac) {
          s.lastMana = manaFrac;
          s.manaFill.style.width = `${manaFrac * 100}%`;
        }
      }
      // The revival countdown stands where the skill-point badge does — they cannot both be
      // true (a dead hero spends nothing), so one element says whichever is.
      const reviving = h.dead && h.reviveSecondsLeft > 0;
      s.fx.hidden = h.skillPoints <= 0;
      // …and only ONE of them wears the box. The count badge means "this many of a thing you
      // have" (see countBadge); a revival is a clock, and WC3 boxes no clock, so the
      // countdown keeps the bare numeral this slot used to draw for both.
      s.points.classList.toggle("plain", reviving);
      setCount(s.points, reviving ? String(h.reviveSecondsLeft) : h.skillPoints > 0 ? String(h.skillPoints) : "");
    }
  }

  /** Park the camera box over the ground the viewport is looking at (issue #112).
   *
   *  Everything is a percentage of the map picture, which is what makes the box carry both of
   *  the things it has to say without a single constant: it is proportional to the MAP (the
   *  same view is a small box on a big map) and it shrinks as the view ZOOMS IN, because the
   *  world rect the driver hands back is smaller. North-up, like everything else here, so the
   *  rect's TOP edge is its maximum world y. */
  private updateCameraRect(): void {
    const el = this.camRect;
    if (!el) return;
    const [ox, oy, w, h] = this.driver.mapBounds();
    const r = this.driver.cameraRect();
    if (w <= 0 || h <= 0 || !(r.w > 0) || !(r.h > 0)) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    el.style.left = `${((r.x - ox) / w) * 100}%`;
    el.style.top = `${(1 - (r.y + r.h - oy) / h) * 100}%`;
    el.style.width = `${(r.w / w) * 100}%`;
    el.style.height = `${(r.h / h) * 100}%`;
  }

  /** Contain-fit the map picture inside the minimap frame and centre it: scale it up
   *  until one axis touches the frame, never stretching the other past its aspect.
   *  CSS can't express this (`aspect-ratio` loses to an explicit width/height once
   *  max-width/max-height clamp), so the rect is measured here. */
  private fitMinimap(): void {
    const box = this.minimapBox, view = this.minimapView;
    if (!box || !view) return;
    const bw = box.clientWidth, bh = box.clientHeight;
    if (bw <= 0 || bh <= 0) return; // frame not laid out yet (e.g. HUD hidden)
    let w = bw, h = bw / this.minimapAspect;
    if (h > bh) { h = bh; w = bh * this.minimapAspect; }
    view.style.width = `${w}px`;
    view.style.height = `${h}px`;
    this.minimapCssWidth = w;
  }

  private buildInfoPanel(skinned: boolean): { portraitWrap: HTMLDivElement; infoText: HTMLDivElement } {
    // Portrait: an animated 3D bust (the _portrait.mdx model) with the HP and
    // mana values as plain coloured numbers beneath it — exactly like the
    // original console (no bars under the portrait).
    this.portrait = document.createElement("div");
    this.portrait.className = "hud-portrait";
    this.portraitCanvasEl = document.createElement("canvas");
    this.portraitCanvasEl.className = "hud-portrait-canvas";
    this.portrait.appendChild(this.portraitCanvasEl);
    // Clicking the portrait snaps the camera to the unit; holding locks onto it.
    //
    // …unless something is AIMED. The portrait stands in for the unit it shows, as a hero-bar
    // button and a group-grid icon do, so an armed spell, item or attack is spent on that unit
    // (`tryTargetArmedAtPortrait`) — the self-cast. Neither a use nor a refusal also moves the
    // camera, and the release of an aimed press must not either, hence `aimed`.
    let aimed = false;
    this.portrait.addEventListener("pointerdown", (e) => {
      aimed = false;
      if (e.button === 0) {
        const r = this.driver.tryTargetArmedAtPortrait();
        if (r !== null) {
          aimed = true;
          if (r === "spent") this.clearOrderMode();
          return;
        }
      }
      this.portrait.setPointerCapture(e.pointerId);
      this.driver.focusSelected(true);
    });
    this.portrait.addEventListener("pointerup", () => {
      if (aimed) {
        aimed = false;
        return;
      }
      this.driver.focusSelected(false);
    });

    this.selHpText = document.createElement("div");
    this.selHpText.className = "hud-hp-value";
    this.selMpText = document.createElement("div");
    this.selMpText.className = "hud-mp-value";

    const portraitWrap = document.createElement("div");
    portraitWrap.className = "hud-portrait-wrap";
    portraitWrap.append(this.portrait);
    // With the console art up, the two numbers are NOT the portrait's neighbours — they are
    // the two strips the art cuts out of the SAME socket, under the arch and under each
    // other, each behind its own gold divider (issue #92). They get their own zones, placed
    // by buildConsole. Without an install there is no art to line up with, so the placeholder
    // console keeps them stacked on a plate under the bust.
    if (!skinned) {
      const values = document.createElement("div");
      values.className = "hud-portrait-values";
      values.append(this.selHpText, this.selMpText);
      portraitWrap.append(values);
    }

    // Info panel: dark rounded backdrop with the unit's name and its
    // damage / armor stats, like the original console detail area.
    const infoText = document.createElement("div");
    infoText.className = "hud-info-text";
    this.selName = document.createElement("div");
    this.selName.className = "hud-sel-name";

    // Construction / training progress: an icon of what's being made, a gold
    // status label, a progress bar, and the training queue slots (WC3 layout).
    this.progressWrap = document.createElement("div");
    this.progressWrap.className = "hud-progress-wrap";
    this.progressWrap.hidden = true;
    const statusLine = document.createElement("div");
    statusLine.className = "hud-status-line";
    this.statusIcon = document.createElement("div");
    this.statusIcon.className = "hud-status-icon";
    // Clicking the in-progress icon cancels the unit currently training (queue
    // slot 0) — only when it's a training job, never a building under construction. The
    // "Cancel" hint at the cursor is set with the job (updateTexts), for the same reason.
    this.statusIcon.onclick = () => {
      if (this.queueCancellable) this.driver.runCommand("cancelqueue:0");
    };
    this.bindQueueTooltip(this.statusIcon, 0);
    // The builder's button, under the building's own icon. An Orc peon builds from INSIDE the
    // structure, so while it is up there is no peon on the terrain to click — this is how you
    // get it back (and queue orders on it) without cancelling the build. `InfoPanelBuildingDetail.fdf`
    // defines no such frame — the panel there is name/description/armour/supply, the build
    // timer and the queue backdrop — so this button is ours rather than the original's.
    this.builderBtn = document.createElement("button");
    this.builderBtn.className = "hud-status-builder hud-iconbtn";
    setGameTip(this.builderBtn, "Select the worker building this");
    this.builderBtn.hidden = true;
    onPress(this.builderBtn, () => {
      const id = this.driver.selection()?.builderId ?? 0;
      if (!id) return;
      this.driver.selectSingle(id);
      this.refreshSelectionNow();
    });
    // Both icons live in one column so the placeholder console stacks them; with the console
    // art up they are each placed against the queue widget's own slots instead (style.css).
    const iconCol = document.createElement("div");
    iconCol.className = "hud-status-icons";
    iconCol.append(this.statusIcon, this.builderBtn);
    this.statusLabel = document.createElement("div");
    this.statusLabel.className = "hud-status-label";
    statusLine.append(iconCol, this.statusLabel);
    const track = document.createElement("div");
    track.className = "hud-progress";
    this.progressFill = document.createElement("div");
    this.progressFill.className = "hud-progress-fill";
    track.appendChild(this.progressFill);
    this.queueRow = document.createElement("div");
    this.queueRow.className = "hud-queue";
    for (let i = 0; i < 6; i++) {
      const slot = document.createElement("div");
      slot.className = "hud-queue-slot";
      // Queue slots hold positions 2..7 → queue indices 1..6. Clicking a filled
      // slot cancels that unit and refunds it.
      slot.onclick = () => {
        if (this.queueCancellable && slot.classList.contains("filled")) this.driver.runCommand(`cancelqueue:${i + 1}`);
      };
      this.bindQueueTooltip(slot, i + 1);
      this.queueSlots.push(slot);
      this.queueRow.appendChild(slot);
    }
    this.progressWrap.append(statusLine, track, this.queueRow);

    // Sub-line (hero level) and the stat rows: attack/armor with their type
    // icons, and hero STR/AGI/INT with attribute icons — all real WC3 infocard
    // BLPs from the game data.
    this.selSub = document.createElement("div");
    this.selSub.className = "hud-sel-sub";
    // Hero XP / summon-timer bar with the label INSIDE it (level + experience, or
    // "Summoned Unit (Ns)"). Fill sits behind the centred text.
    this.xpBar = document.createElement("div");
    this.xpBar.className = "hud-xpbar";
    this.xpBar.hidden = true;
    this.xpFill = document.createElement("div");
    this.xpFill.className = "hud-xpbar-fill";
    this.xpText = document.createElement("div");
    this.xpText.className = "hud-xpbar-text";
    this.xpBar.append(this.xpFill, this.xpText);
    this.selStats = document.createElement("div");
    this.selStats.className = "hud-sel-stats";
    // Left column: Damage + Armor blocks (icon + "Label:" over the value). Right
    // column: ONE primary-attribute icon beside the three attribute value lines. The labels
    // are written per frame (refreshPanelLabels): the string table loads after the HUD.
    this.goldStat = makeStatBlock();
    this.goldStat.row.hidden = true;
    this.attackStat = makeStatBlock();
    this.armorStat = makeStatBlock();
    const leftCol = document.createElement("div");
    leftCol.className = "hud-stat-col";
    leftCol.append(this.goldStat.row, this.attackStat.row, this.armorStat.row);
    this.attrIconEl = document.createElement("div");
    this.attrIconEl.className = "hud-stat-icon hud-attr-primary-icon";
    this.attrLines = document.createElement("div");
    this.attrLines.className = "hud-attr-lines";
    this.strLine = document.createElement("div");
    this.agiLine = document.createElement("div");
    this.intLine = document.createElement("div");
    this.attrLines.append(this.strLine, this.agiLine, this.intLine);
    const rightCol = document.createElement("div");
    rightCol.className = "hud-attr-col";
    // A team-mate's building: `SimpleInfoPanel.fdf` SimpleInfoPanelIconAlly — the owner over
    // three icon+value rows (GoldIcon / LumberIcon / SupplyIcon, the resource bar's own art)
    // and the upkeep band. It takes the attributes' place; the two never show together.
    this.allyBox = document.createElement("div");
    this.allyBox.className = "hud-ally-res";
    this.allyBox.hidden = true;
    this.allyTitle = document.createElement("div");
    this.allyTitle.className = "hud-stat-label";
    this.allyBox.appendChild(this.allyTitle);
    for (const kind of ["gold", "lumber", "supply"] as const) {
      const row = document.createElement("div");
      row.className = "hud-ally-row";
      const icon = document.createElement("div");
      icon.className = "hud-ally-icon";
      const value = document.createElement("span");
      row.append(icon, value);
      this.allyBox.appendChild(row);
      this.allyRows[kind] = { icon, value };
    }
    this.allyUpkeep = document.createElement("div");
    this.allyUpkeep.className = "hud-ally-upkeep";
    this.allyBox.appendChild(this.allyUpkeep);
    // A CASTER's rank: `SimpleInfoPanel.fdf` SimpleInfoPanelIconRank, the same block as Damage
    // and Armor (icon, COLON_RANK over the name, the level in the icon's corner box), pinned
    // where a hero's attributes go. No stock unit is both.
    this.rankStat = makeStatBlock();
    this.rankStat.row.hidden = true;
    rightCol.append(this.rankStat.row, this.attrIconEl, this.attrLines, this.allyBox);
    this.bindStatTooltip(this.attackStat.icon, "attack");
    this.bindStatTooltip(this.armorStat.icon, "armor");
    this.bindStatTooltip(this.attrIconEl, "attributes");
    this.bindStatTooltip(this.rankStat.icon, "rank");
    const cols = document.createElement("div");
    cols.className = "hud-stat-cols";
    cols.append(leftCol, rightCol);
    this.selStats.append(cols);
    // Buff / aura / debuff icons, on their own line under the stat blocks and led by the
    // game's own label — `UI\FrameDef\InfoPanelStrings.fdf` COLON_STATUS "Status:", written
    // in the gold the other info-panel labels use (SimpleInfoPanelLabelTextTemplate,
    // FontColor 0.99 0.827 0.0705). The icons are the buffs' own `Buffart` BLPs and sit at
    // roughly two thirds the size of a Damage/Armor icon, as they do in the real console.
    this.selStatus = document.createElement("div");
    this.selStatus.className = "hud-sel-status";
    this.selStatus.hidden = true;
    const statusLabel = document.createElement("div");
    statusLabel.className = "hud-buff-label";
    this.selStatusLabel = statusLabel; // worded per frame (refreshPanelLabels)
    const statusIcons = document.createElement("div");
    statusIcons.className = "hud-buff-icons";
    for (let i = 0; i < 8; i++) {
      const slot = document.createElement("div");
      slot.className = "hud-buff-icon";
      slot.hidden = true;
      this.selStatusSlots.push(slot);
      statusIcons.appendChild(slot);
    }
    this.selStatus.append(statusLabel, statusIcons);
    this.selStats.append(this.selStatus);
    this.selCarry = document.createElement("div");
    this.selCarry.className = "hud-sel-carry";
    // Item description: shown (in place of the stat block) when a ground item is selected.
    this.selDesc = document.createElement("div");
    this.selDesc.className = "hud-sel-desc";
    this.selDesc.hidden = true;
    // Multi-selection grid: unit icons (grouped by type), each with an HP bar and — when
    // the unit has a pool — a mana bar under it; the focused sub-group is highlighted.
    // Clicking focuses that group. The selection itself is uncapped (issue #109), so the
    // grid steps down a tier every 12 units and the last slot carries a "+N" badge for
    // whatever doesn't fit.
    this.selGrid = document.createElement("div");
    this.selGrid.className = "hud-sel-grid";
    this.selGrid.hidden = true;
    for (let i = 0; i < SEL_GRID_MAX; i++) {
      const slot = document.createElement("button");
      slot.className = "hud-sel-icon";
      // Art on top, then the bars UNDER it — HP first, mana below it — rather than laid
      // over the picture. Each bar is the same thing the world draws over a unit: the black
      // frame with the game's own `human-healthbar-fill.blp` slab inside it (see
      // STATBAR_FILL / applyStatBarSkin), so a group icon and the unit it stands for wear
      // the same art.
      const art = document.createElement("div");
      art.className = "hud-sel-icon-art";
      const more = document.createElement("span");
      more.className = "hud-sel-icon-more";
      more.hidden = true;
      art.appendChild(more);
      const hpTrack = document.createElement("div");
      hpTrack.className = "hud-sel-icon-track";
      const hp = document.createElement("div");
      hp.className = "hud-sel-icon-fill";
      hpTrack.appendChild(hp);
      const manaTrack = document.createElement("div");
      manaTrack.className = "hud-sel-icon-track";
      manaTrack.hidden = true; // no pool, no bar — the icon is just that much shorter
      const mana = document.createElement("div");
      mana.className = "hud-sel-icon-fill mana";
      manaTrack.appendChild(mana);
      slot.append(art, hpTrack, manaTrack);
      this.selGridSlots.push(slot);
      this.selGridBars.push({ art, hp, manaTrack, mana, more });
      this.selGrid.appendChild(slot);
    }
    // The cargo panel — a Zeppelin's eight pockets, a ship's ten, a Burrow's four — in place
    // of the stat lines while anybody is aboard. Its pockets are built per hold (renderCargo),
    // since the count is the hold's own capacity.
    this.cargoGrid = document.createElement("div");
    this.cargoGrid.className = "hud-cargo";
    this.cargoGrid.hidden = true;
    infoText.append(this.selName, this.selSub, this.xpBar, this.progressWrap, this.selStats, this.selDesc, this.selCarry, this.selGrid, this.cargoGrid);
    return { portraitWrap, infoText };
  }

  private buildInventory(skinned: boolean): HTMLDivElement {
    const inv = document.createElement("div");
    inv.className = "hud-inventory";
    if (!skinned) {
      // The console art draws its own inventory title.
      const title = document.createElement("div");
      title.className = "hud-inv-title";
      title.textContent = "Inventory";
      inv.appendChild(title);
    }
    const grid = document.createElement("div");
    grid.className = "hud-inv-grid";
    if (skinned) {
      // The six pockets are the art's six painted frames, divided the way its gutters do —
      // the same rule the command card lives under, and for the same reason: an icon that
      // does not sit ON its frame reads as a misprint. (This grid used to be a flat 4px gap
      // on a pitch of its own, which walked every slot but the middle row off the art.)
      grid.style.columnGap = `${INVENTORY_GAP.col * 100}%`;
      grid.style.rowGap = `${INVENTORY_GAP.row * 100}%`;
    }
    // 6 inventory slot buttons (2×3), each with a persistent icon background, a
    // charge-count badge and a radial cooldown overlay (kept as children so a
    // per-frame refresh never wipes them). Left-click uses/arms; right-click drops.
    this.invSlots = [];
    this.invCount = [];
    this.invHotkey = [];
    this.invCdOverlay = [];
    this.invCdText = [];
    for (let i = 0; i < 6; i++) {
      const btn = document.createElement("button");
      btn.className = "hud-slot hud-inv-slot empty";
      // NOT `disabled` — an empty slot must still take a click, because that's how
      // you move a carried item INTO it. `.empty` styles it as inert instead.
      const cd = document.createElement("div");
      cd.className = "hud-cmd-cd";
      cd.hidden = true;
      const cdText = document.createElement("span");
      cdText.className = "hud-cmd-cd-text";
      cd.appendChild(cdText);
      const count = countBadge();
      // The key that uses it, in the command card's own box (refreshInventory).
      const hotkey = countBadge();
      hotkey.classList.add("hud-hotkey-badge");
      btn.append(cd, hotkey, count);
      // Both meanings through `onPress`, so the pocket sinks under EITHER button and the
      // item leaves on the release — the same reason the hero bar's portraits and the
      // autocast buttons do it, and the same bug when they did not: a right-click hung off
      // `contextmenu` fires at whichever end of the click the platform chose, so the slot
      // never moved. `contextmenu` keeps the menu off it and nothing else.
      //
      // A LEFT press on an item that cannot be used (Gloves of Haste) is not a button press: the
      // pocket stays put and says nothing. The right button still picks it up, and sinks it.
      onPress(
        btn,
        () => this.driver.useInventory(i, true),
        (e) => this.driver.moveInventory(i, e.shiftKey),
        null,
        (button) => button !== 0 || this.driver.pocketTakesPress(i),
      );
      btn.oncontextmenu = (e) => e.preventDefault();
      // Drag an item OUT of the pocket and onto another hero's button in the top-left bar to
      // hand it over. The slot index is the whole payload; where it lands decides what
      // happens (see the hero bar's `drop`). Only a slot holding something can be dragged —
      // `refreshInventory` sets `draggable` per slot as items come and go.
      btn.addEventListener("dragstart", (e) => {
        if (!e.dataTransfer) return;
        e.dataTransfer.setData(INV_DRAG_TYPE, String(i));
        e.dataTransfer.effectAllowed = "move";
      });
      // A slot with no item shows nothing (WC3 doesn't tooltip an empty pocket).
      btn.onpointerenter = () => this.showItemTooltip(i);
      btn.onpointerleave = () => {
        this.invHover = -1;
        this.cmdTooltip.hidden = true;
      };
      grid.appendChild(btn);
      this.invSlots.push(btn);
      this.invCount.push(count);
      this.invHotkey.push(hotkey);
      this.invCdOverlay.push(cd);
      this.invCdText.push(cdText);
    }
    inv.appendChild(grid);
    return inv;
  }

  /** Item tooltip for inventory slot `i`. Every HUD tooltip — ability, order,
   *  build, item — is the SAME slab in the SAME place, above the command card, so
   *  the eye never has to hunt for it. An empty slot shows nothing.
   *
   *  Title and footer are the game's own FORMAT STRINGS, taken from the table rather than
   *  transcribed — `GlobalStrings.fdf` ITEM_NAME_HOTKEY "%s (|cfffed312NumPad %u|r)" and, for
   *  anything with an active effect, ITEM_USE_TOOLTIP "|CFFFED312Left-Click to Use|R". They
   *  were typed out here as literals, which is the same bug twice: a localized install said
   *  "Left-Click to Use" in English, and our copy of the markup was free to drift from the
   *  file's (it had, in the case). The remaining charges live on the slot's corner badge, as
   *  in WC3 — not in the name.
   *
   *  The third of the file's item lines, ITEM_PAWN_TOOLTIP "|cff808080Drop item on shop to
   *  sell|R", was missing altogether — and it is the ONLY place the game ever tells you that
   *  dropping an item onto a shop sells it, which is a thing our sim has done all along
   *  (SimWorld.pawnItem). It is grey rather than gold because it is an affordance and not an
   *  instruction, and it is gated on the item's own `ipaw`: a quest item cannot be pawned, so
   *  offering does not apply to it. */
  private showItemTooltip(i: number): void {
    this.invHover = i;
    const s = this.driver.inventory()[i] ?? null;
    if (!s) {
      this.cmdTooltip.hidden = true;
      return;
    }
    // A shop's patron's pocket: the name and nothing else — no hotkey, no price, no sell or
    // use hint and no description. The pocket is not ours to press from here. Another
    // player's hero's is the same slab with what the item DOES under the name.
    if (s.patronView) {
      const what = s.desc ? `<div class="hud-tooltip-desc">${wc3ToHtml(s.desc)}</div>` : "";
      this.setTooltip(`<div class="hud-tooltip-title">${wc3ToHtml(s.name)}</div>${what}`);
      return;
    }
    // "%s (…NumPad %u…)" — fill the file's own two slots, in its own order. Under GRID hotkeys
    // (issue #142) the slot answers a LETTER as well, and that is the key the hand on the card
    // is next to — so the hint names it instead. The shape is the file's own (name, then the
    // key in parentheses, gilded in its gold); the string is ours, because 1.30.4 shipped no
    // grid and so has no format for one.
    // An item nothing can be done with has no key to name, here or on its slot.
    const nameFmt = !s.usable ? "%s" : gridHotkeys()
      ? `%s (|cfffed312${gridInventoryKey(i)}|r)`
      : this.driver.uiString("ITEM_NAME_HOTKEY", "%s (|cfffed312NumPad %u|r)");
    // The key first: the player's own where they gave the pocket one (data/generalBinds.ts).
    const title = wc3ToHtml(rekeyed(nameFmt.replace("%u", String(INVENTORY_NUMPAD[i]))).replace("%s", () => s.name));
    const desc = s.desc ? `<div class="hud-tooltip-desc">${wc3ToHtml(s.desc)}</div>` : "";
    const useText = this.driver.uiString("ITEM_USE_TOOLTIP", "|CFFFED312Left-Click to Use|R");
    const use = s.usable ? `<div class="hud-tooltip-desc">${wc3ToHtml(useText)}</div>` : "";
    const pawnText = this.driver.uiString("ITEM_PAWN_TOOLTIP", "|cff808080Drop item on shop to sell|R");
    const pawn = s.pawnable ? `<div class="hud-tooltip-desc">${wc3ToHtml(pawnText)}</div>` : "";
    // What a shop PAYS for it, on the same cost row a command button's price sits on and in the
    // same ToolTip*Icon glyphs — the real client prints it right under the name. It is money
    // coming IN, so it is never drawn short (the Infinity), whatever the bank holds.
    const sale = s.pawnable ? this.costItem("gold", s.sellGold, Infinity) + this.costItem("lumber", s.sellLumber, Infinity) : "";
    const cost = sale ? `<div class="hud-tooltip-cost">${sale}</div>` : "";
    // The client's order: name, price, the sell hint, the use hint, and then what it does.
    this.setTooltip(`<div class="hud-tooltip-title">${title}</div>${cost}${pawn}${use}${desc}`);
  }

  /**
   * A team-mate's resources beside their building (`SimpleInfoPanelIconAlly`).
   *
   * The title is the owner's NAME alone. The FDF's default text for that string is
   * `ALLY_RESOURCES` ("Resources (%s)"), but the engine writes the name over it — the
   * developer's shots of the real client read "Computer (Normal)" and nothing else. The
   * upkeep line is the resource bar's own `UPKEEP_*` string for the OWNER's food, colour code
   * and all, and the food figure turns red over the cap exactly as ours does.
   */
  private renderAlly(a: NonNullable<HudSelection["ally"]>): void {
    this.allyBox.hidden = false;
    this.allyTitle.textContent = a.name;
    const set = (kind: "gold" | "lumber" | "supply", html: string): void => {
      const row = this.allyRows[kind];
      if (!row) return;
      const url = this.driver.blpUrl(ALLY_RESOURCE_ICON[kind]);
      const bg = url ? `url(${url})` : "";
      if (row.icon.style.backgroundImage !== bg) row.icon.style.backgroundImage = bg;
      if (row.value.innerHTML !== html) row.value.innerHTML = html;
    };
    set("gold", String(a.gold));
    set("lumber", String(a.lumber));
    set("supply", a.foodUsed > a.foodMax ? wc3ToHtml(`|cffff0000${a.foodUsed}/${a.foodMax}|r`) : `${a.foodUsed}/${a.foodMax}`);
    const band = upkeepBand(a.foodUsed);
    const upkeep = wc3ToHtml(this.driver.uiString(UPKEEP_KEY[band], UPKEEP_FALLBACK[band]));
    if (this.allyUpkeep.innerHTML !== upkeep) this.allyUpkeep.innerHTML = upkeep;
  }

  /** Rebuild the hero inventory slots from the driver's current inventory. Cheap
   *  enough to run each frame; only touches the DOM when a slot changed. */
  private refreshInventory(): void {
    const inv = this.driver.inventory();
    // No inventory at all (rts.inventorySlots() returns nothing for a unit that has no
    // pockets, which in melee means everything but a hero) — the console wears its crest
    // instead, exactly as the real client does.
    this.invCover.hidden = inv.length > 0;
    if (this.invTitle) {
      this.invTitle.hidden = inv.length === 0;
      // Asked every frame because the string table loads after the HUD is built.
      const word = this.driver.uiString("INVENTORY", "Inventory");
      if (this.invTitle.textContent !== word) this.invTitle.textContent = word;
    }
    // Cooldown sweep every frame (cheap; the diff key ignores cooldown).
    for (let i = 0; i < this.invSlots.length; i++) {
      const s = inv[i] ?? null;
      const cd = this.invCdOverlay[i];
      if (s && s.cooldownLeft > 0) {
        cd.hidden = false;
        cd.style.background = runningSweep(this.invSweeps[i], s.cooldownLeft, s.cooldownFrac, this.gameClock);
        this.invCdText[i].textContent = cdSeconds(s.cooldownLeft);
      } else {
        cd.hidden = true;
      }
    }
    const printKeys = hotkeysOnButtons();
    const keys = this.invSlots.map((_, i) => (printKeys ? pocketKey(i) : ""));
    const key = `${keys.join()}|` + inv.map((s) => (s ? `${s.icon ? 1 : 0}:${s.name}:${s.charges}:${s.disabled ? 1 : 0}:${s.patronView ? 1 : 0}:${s.usable ? 1 : 0}` : "-")).join("|");
    if (key === this.invKey) return;
    this.invKey = key;
    for (let i = 0; i < this.invSlots.length; i++) {
      const btn = this.invSlots[i];
      const s = inv[i] ?? null;
      // A pocket past the inventory's "Item Capacity" (a 2-slot backpack, the Pack Mule's
      // four) is not a pocket at all: war3skins' `ConsoleInventoryNoCapacity` plugs it with
      // the race's slot filler, and it takes no click, no drop and no tooltip. Only when
      // there IS an inventory — with none, the cover stands over all six.
      btn.classList.toggle("no-capacity", inv.length > 0 && i >= inv.length);
      if (!s) {
        btn.classList.add("empty");
        btn.style.backgroundImage = "";
        btn.draggable = false; // nothing in the pocket to drag onto a hero's portrait
        setCount(this.invCount[i], "");
        setCount(this.invHotkey[i], "");
        continue;
      }
      btn.classList.remove("empty");
      btn.classList.toggle("disabled", s.disabled);
      btn.classList.toggle("patron-view", !!s.patronView);
      const icon = this.art(s.icon);
      btn.style.backgroundImage = icon ? `url(${icon})` : "";
      btn.draggable = !s.disabled; // a stunned hero's gear stays in its pockets, as does a patron's
      setCount(this.invCount[i], s.charges > 0 ? String(s.charges) : "");
      // Only an item that can be USED has a key to print: on the 1.30.4 client a pocket holding a
      // potion or a Sundering Blade wears its letter and one holding a passive item wears none.
      const k = s.usable && !s.disabled && !s.patronView ? keys[i] : "";
      setCount(this.invHotkey[i], k);
      this.invHotkey[i].classList.toggle("long", k.length > 1);
    }
    // The slot under the cursor just changed (a charge spent, the item swapped or
    // used up) — re-render its tooltip in place rather than leave a stale one.
    if (this.invHover >= 0) this.showItemTooltip(this.invHover);
  }

  private buildCommandCard(): HTMLDivElement {
    const card = document.createElement("div");
    card.className = "hud-command";
    // Tooltip shown above the card on hover (name + hotkey + cost + description).
    this.cmdTooltip = document.createElement("div");
    this.cmdTooltip.className = "hud-tooltip";
    this.cmdTooltip.hidden = true;
    card.appendChild(this.cmdTooltip);
    // 12 fixed slots (4×3); contents are filled per selection each frame. Each
    // slot carries a persistent fallback-text label + a radial cooldown overlay
    // (kept as children so a card rebuild never wipes them).
    this.cmdSlots = [];
    this.cmdLabels = [];
    this.cmdCdOverlay = [];
    this.cmdCdText = [];
    this.cmdCount = [];
    this.cmdHotkey = [];
    this.cmdFx = [];
    for (let i = 0; i < 12; i++) {
      const btn = document.createElement("button");
      btn.className = "hud-slot hud-cmd";
      btn.disabled = true;
      const label = document.createElement("span");
      label.className = "hud-cmd-label";
      const cd = document.createElement("div");
      cd.className = "hud-cmd-cd";
      cd.hidden = true;
      const cdText = document.createElement("span");
      cdText.className = "hud-cmd-cd-text";
      cd.appendChild(cdText);
      // Corner count badge — the shop's stock, the mercenary camp's, the learn-skill
      // button's unspent points. A persistent child so a card rebuild never wipes it, like
      // the label/cooldown nodes.
      const count = countBadge();
      // …and the button's KEY, in the same box (Options → Gameplay → "Show hotkeys on action
      // buttons"). A second box rather than the count's, because a shop's button has both.
      const hotkey = countBadge();
      hotkey.classList.add("hud-hotkey-badge");
      // …and the "standing on" sparkle, likewise persistent. Last child so it draws over the
      // icon and the cooldown sweep, exactly as the model does over the button in the game.
      const fx = this.modalFx.makeOverlay();
      btn.append(label, cd, hotkey, count, fx);
      this.cmdFx.push(fx);
      card.appendChild(btn);
      this.cmdSlots.push(btn);
      this.cmdLabels.push(label);
      this.cmdCdOverlay.push(cd);
      this.cmdCdText.push(cdText);
      this.cmdCount.push(count);
      this.cmdHotkey.push(hotkey);
    }
    return card;
  }

  /** Where the minimap, or a command or inventory button, is on screen, by the name a map's script
   *  finds it under (`CommandButton_3`, compat/stockFrames.ts), for the frames a map pins to one. */
  consolePiece(name: string): DOMRect | null {
    if (name === "MiniMapFrame" || name === "Minimap") return this.consoleParts?.minimap.getBoundingClientRect() ?? null;
    const m = /^(Command|Inventory)Button_(\d+)$/.exec(name);
    const el = m && (m[1] === "Command" ? this.cmdSlots : this.invSlots)[Number(m[2])];
    return el ? el.getBoundingClientRect() : null;
  }

  /** Rebuild the command-card buttons from the driver's current command list.
   *  Cheap enough to run each frame; skips work when nothing changed. */
  private refreshCommandCard(): void {
    const cmds = this.driver.commandCard();
    this.cmdNow = cmds;
    this.updateCooldownOverlays(cmds); // every frame (cheap) — cmdKey ignores cooldown
    // `desc` is part of the key: a button can keep every other property and still have new
    // TEXT — a tavern hero stays greyed while its yellow "Requires:" line goes from "Altar of
    // Storms, Stronghold" to "Stronghold" the moment the altar goes up. Leave it out and the
    // tooltip keeps showing the requirement the player has just met.
    // The printed keys hang off two options rather than off the buttons, so the options are in
    // the key too: `applyHotkeyOptions` switching either has to re-dress a card that did not change.
    const printKeys = hotkeysOnButtons();
    // The TITLE and the ICON can change under an unchanged id too, since a map may rewrite an
    // ability's words and art mid-match (`BlzSetAbilityTooltip` / `BlzSetAbilityIcon`, pass 9 of
    // docs/map-compatibility.md) — left out, the button kept Slow's art after the map had given
    // it Storm Bolt's. The titles are short and go in the key; the icon is a DATA URL, kilobytes
    // per button on a key rebuilt every frame, so it is compared per slot instead — the cached
    // string for an unchanged icon is the same string, and that comparison costs nothing.
    //
    // Compared FIELD BY FIELD against what was last drawn rather than joined into one key: the
    // join built a string of every button's whole Ubertip every frame only to find it equal
    // (issue #391). A string compare of two equal strings is the same answer with nothing
    // allocated, and the icon is no longer the odd one out.
    const key = printKeys ? hotkeyMode() : "-";
    if (key === this.cmdKey && sameCard(this.cmdShown, cmds)) {
      this.refreshCmdTooltip(cmds); // every frame: the stash moves without the card changing
      return;
    }
    this.cmdKey = key;
    this.cmdShown = cmds.map(cardFace);
    for (let i = 0; i < this.cmdSlots.length; i++) {
      const btn = this.cmdSlots[i];
      btn.disabled = true;
      btn.style.backgroundImage = "";
      btn.classList.remove("armed", "modal", "dis-art", "unavailable", "passive", "no-mana");
      this.cmdFx[i].hidden = true;
      this.cmdLabels[i].textContent = "";
      setCount(this.cmdCount[i], "");
      setCount(this.cmdHotkey[i], "");
      onPress(btn, null);
      btn.onpointerenter = null;
      btn.onpointerleave = null;
    }
    for (const c of cmds) {
      const idx = c.row * 4 + c.col;
      const btn = this.cmdSlots[idx];
      if (!btn) continue;
      btn.disabled = false;
      btn.classList.toggle("armed", c.active);
      // The sparkle reaches a little past the icon (the model's emitters walk the button's own
      // edge), so a lit slot stops clipping its children for as long as it is lit.
      btn.classList.toggle("modal", !!c.modal);
      this.cmdFx[idx].hidden = !c.modal;
      // Only ONE of the two unavailable states shows at all. `disabled` — a prerequisite
      // is missing — is a texture swap in the original, not a tint: the engine draws the
      // icon's `CommandButtonsDisabled\DIS*` twin, desaturated and with no gold button
      // frame. `.dis-art` says that art is on screen so the CSS leaves it alone; without a
      // twin the stylesheet desaturates the live art instead, off `.unavailable`.
      //
      // `cantAfford` draws NOTHING. A price is not a lock: the thing is unlocked, the
      // button takes the click, and the click is what earns "Not enough gold." — which is
      // the answer, said out loud. The only mark WC3 puts on the screen for it is the
      // reddened cost number in the tooltip (showTooltip's `short`).
      //
      // MANA is the exception, and it is a third state rather than either of these: the
      // icon is multiplied by a deep blue (`.no-mana`) while the button stays live. Only
      // the ART is tinted, so it rides with `dis-art`/`unavailable` rather than replacing
      // them — a DIS* swap already means something else and wins the tile.
      //
      // A STOPPED world greys every button the same way (`art`), live ones included.
      const paused = !c.disabled && !c.noPatron && c.icon ? this.art(c.icon) : null;
      const disArt = c.disabled || c.noPatron ? c.disabledIcon ?? null : paused !== c.icon ? paused : null;
      btn.classList.toggle("dis-art", !!disArt);
      btn.classList.toggle("unavailable", c.disabled || !!c.noPatron);
      btn.classList.toggle("passive", !!c.passive);
      // The tint is a multiply over the ICON, so it needs one there: a button falling back
      // to its 4-letter name has no art to darken and would just turn into a blue tile.
      btn.classList.toggle("no-mana", !!c.noMana && !disArt && !c.disabled && !!c.icon);
      if (disArt || c.icon) btn.style.backgroundImage = `url(${disArt ?? c.icon})`;
      else this.cmdLabels[idx].textContent = wc3StripMarkup(c.name).slice(0, 4); // 4 chars of NAME, not of "|cff…"

      if (c.count && c.count > 0) setCount(this.cmdCount[idx], String(c.count));
      // The key that presses it. A passive takes no press and neither does a greyed-out
      // (`disabled`) button, so neither has a key to print — the key handler skips both for the
      // same reason. A button you merely cannot AFFORD does answer its key, so it keeps it. The
      // key always takes the top-left corner, so it never collides with a count below it.
      if (printKeys && !c.passive && !c.disabled) {
        const k = printedKey(c);
        setCount(this.cmdHotkey[idx], k);
        this.cmdHotkey[idx].classList.toggle("long", k.length > 1);
      }
      // A passive takes no press — it's an indicator, so it never sinks and never
      // fires. Nor does an UNAVAILABLE button: WC3's greyed DISBTN state is inert,
      // and letting the click through is how a Barracks you have no Great Hall for
      // still got built (issue #98). Both keep their tooltip: reading what Critical
      // Strike does, or which building the Guard Tower is waiting on, is the whole
      // reason the button is on the card at all. A `cantAfford` button is NOT inert —
      // its click is what earns the "Not enough gold." line.
      //
      // The RIGHT button is bound through the same call, because on the one kind of button
      // that has a second meaning it is the same kind of gesture: an autocast toggle sinks
      // under the press and flips when you let go (issue #106). `contextmenu` still fires on
      // a right-press and still has to be swallowed, or the browser's menu opens over the
      // card and eats the release that was going to confirm it.
      const inert = c.passive || c.disabled;
      onPress(
        btn,
        inert ? null : (e) => this.driver.runCommand(c.id, true, e.shiftKey),
        inert || !c.altId ? null : () => this.driver.runCommand(c.altId!, true),
        // A button clicks the moment it is pressed — a greyed one included, which takes no order
        // but is still a button the player pressed (the developer's rule). A PASSIVE is not one
        // and makes no sound, as in the original; nor does a `silent` button. Played on the PRESS
        // rather than the release that fires the order, so the release passes `clicked`.
        c.silent || c.passive ? null : () => this.driver.commandClick(),
      );
      btn.oncontextmenu = (e) => e.preventDefault();
      btn.onpointerenter = () => {
        this.cmdHover = idx;
        this.showTooltip(c);
      };
      btn.onpointerleave = () => {
        if (this.cmdHover === idx) this.cmdHover = -1;
        this.cmdTooltip.hidden = true;
      };
    }
    // The card changed under a still cursor. The button under it is the SAME element (the
    // twelve slots are built once and only re-dressed), so no `pointerenter` is coming — the
    // slab has to be re-shown here, against what the slot holds NOW: a button gone red-to-white
    // as the gold came in, a greyed one just unlocked, or nothing at all (a building was
    // cancelled and its buttons vanished — a removed button never fires `pointerleave`, so
    // hiding it here is the only thing that keeps the slab from lingering over the empty slot).
    //
    // …and a button may have LANDED under it: a cursor resting on an empty slot when F1 or a
    // control group brings up a card. The enter went by while the slot was bare, so the slot is
    // asked instead — here, where the card has changed, and not every frame. Only a slot with a
    // button is taken: an empty one has no slab, and naming it could take down another owner's.
    if (this.cmdHover < 0 && !this.padLive) {
      const under = cmds.find((c) => {
        const btn = this.cmdSlots[c.row * 4 + c.col];
        return !!btn && isHovered(btn);
      });
      if (under) this.cmdHover = under.row * 4 + under.col;
    }
    this.refreshCmdTooltip(cmds);
  }

  // --- the gamepad's command-card selector (issue #162) -----------------------------------
  //
  // The D-pad walks a frame over the 4×3 card and X presses the button under it, so a pad can
  // reach every command without the cursor. Where it STARTS is the issue's rule: a unit's card
  // opens on the bottom-left slot (the row a worker's Build and a soldier's Hold Position live
  // on), a building's — a shop's, a tavern's — on the top-left, which is where their first
  // unit, item or research is. A submenu (the build list, the skill page) opens top-left too,
  // because it is a list of those.

  /** May the player give an order through the console now? Every gate `onKey` asks, in one
   *  place, for the gamepad's actions that have no key to go through `onKey` with. The chat
   *  line has its own, wider question (`mayTalk`). */
  acceptsInput(): boolean {
    if (this.off || !this.driver.controlEnabled()) return false;
    const body = document.body.classList;
    return !body.contains("game-menu-open") && !body.contains("game-paused") && !anyModalOpen();
  }

  /** Move the selector one slot, clamped to the card's edges. */
  padCardMove(dx: number, dy: number): void {
    if (this.padSlot < 0) return;
    const col = Math.min(3, Math.max(0, (this.padSlot % 4) + dx));
    const row = Math.min(2, Math.max(0, Math.floor(this.padSlot / 4) + dy));
    this.padSlot = row * 4 + col;
    this.syncPadCard();
    this.padTooltip(this.driver.commandCard());
  }

  /** Press the button the selector is on, exactly as a click on it would — an unavailable or
   *  passive one takes no press, as it takes no click. False when nothing was pressed. */
  padCardPress(): boolean {
    const c = this.driver.commandCard().find((b) => b.row * 4 + b.col === this.padSlot);
    if (!c || c.disabled || c.passive) return false;
    this.driver.runCommand(c.id);
    this.refreshSelectionNow();
    return true;
  }

  /** The D-pad took X (show the selected button's tooltip), or the left stick took it back. */
  padCardMode(on: boolean): void {
    this.padLive = on;
    this.syncPadCard();
    if (on) this.padTooltip(this.driver.commandCard());
    else if (this.cmdHover < 0 && this.invHover < 0 && this.buffHover < 0 && !this.statHover && this.queueHover < 0) this.cmdTooltip.hidden = true;
  }

  /** Start the selector over when the selection or the card page changes, and paint it. */
  private syncPadCard(): void {
    const sel = gamepadPaired() && !this.off ? this.driver.selection() : null;
    const page = sel ? this.driver.cardPage() : "";
    const key = sel ? `${sel.id}|${page}` : "";
    if (key !== this.padKey) {
      this.padKey = key;
      this.padSlot = !sel ? -1 : page !== "root" || sel.isBuilding ? 0 : 8;
    }
    const paint = `${this.padSlot}|${this.padLive}`;
    if (paint === this.padPainted) return;
    this.padPainted = paint;
    this.cmdSlots.forEach((btn, i) => {
      btn.classList.toggle("pad-sel", i === this.padSlot);
      btn.classList.toggle("pad-live", i === this.padSlot && this.padLive);
    });
  }

  /** The ability button or the pocket the player is READING now — under the cursor, or under the
   *  gamepad's selector while the D-pad has the card — for the range circle (game/rangeIndicator.ts). */
  hoveredReach(): NonNullable<CommandButton["ranged"]> | { slot: number } | null {
    if (this.off) return null;
    if (this.invHover >= 0) return { slot: this.invHover };
    const slot = this.cmdHover >= 0 ? this.cmdHover : this.padLive ? this.padSlot : -1;
    return (slot >= 0 && this.cmdNow.find((b) => b.row * 4 + b.col === slot)?.ranged) || null;
  }

  /** The tooltip of the button the selector is on — or none, over an empty slot. */
  private padTooltip(cmds: CommandButton[]): void {
    if (!this.padLive || this.padSlot < 0) return;
    const c = cmds.find((b) => b.row * 4 + b.col === this.padSlot);
    if (c) this.showTooltip(c);
    else this.cmdTooltip.hidden = true;
  }

  /**
   * Re-show the command tooltip for the slot under the cursor against the card's CURRENT
   * contents, or take it down if that slot has emptied.
   *
   * Called every frame, not only when the card's key changes: the cost row is a reading of the
   * stash (`costItem`'s red is "more than you have"), and a hovered Farm goes from red to white
   * the moment the fifth Peasant drops off its load — without the button changing at all. The
   * slab's DOM is written only when the HTML differs (`setTooltip`), so a still cursor over an
   * unchanging button costs a string compare a frame.
   *
   * `:hover` is asked rather than trusted from the events, because an EMPTIED slot is a
   * disabled button, and a disabled button is told nothing — the cursor can leave it without
   * a `pointerleave` ever arriving, and `cmdHover` would name a slot it is no longer over.
   */
  private refreshCmdTooltip(cmds: CommandButton[]): void {
    if (this.cmdHover < 0) {
      // The gamepad's selector is a hover too, while the D-pad has it — and a still one, so it
      // is re-read against the card every frame for the same reasons (issue #162).
      if (this.padLive && this.padSlot >= 0) this.padTooltip(cmds);
      return;
    }
    const btn = this.cmdSlots[this.cmdHover];
    if (!btn || !isHovered(btn)) {
      this.cmdHover = -1;
      // Another slab owner (an item, a buff) may already have taken over; leave its text up.
      if (this.invHover < 0 && this.buffHover < 0 && !this.statHover && this.queueHover < 0) this.cmdTooltip.hidden = true;
      return;
    }
    const slot = this.cmdHover;
    const c = cmds.find((b) => b.row * 4 + b.col === slot);
    if (c) this.showTooltip(c);
    else this.cmdTooltip.hidden = true; // …and `cmdHover` stands, so a button that lands here later gets its slab
  }

  /**
   * The slab for a hover over the resource bar (reported by `ConsoleUi`; null when it leaves).
   *
   * Every word is GlobalStrings.fdf's, by key, so a map's war3mapSkin.txt reaches it — Test of
   * Balance rewrites the supply and upkeep ones to describe its difficulty counter. The bodies
   * are the engine's `RESOURCE_UBERTIP_*`. The TITLES are ours: GlobalStrings has `GOLD` and
   * `LUMBER` and nothing for supply, so the supply slab is its line alone, and the upkeep slab
   * is titled by the band it is in (the bar's own label) over one `RESOURCE_UBERTIP_UPKEEP_INFO`
   * line per band (the bands `upkeepBands` answers for this match — the sim taxes by the same
   * ones). `|N` in those lines is the game's newline in its other case.
   */
  showResourceTip(kind: ResourceKind | null): void {
    if (!kind) {
      if (this.resourceTip) this.cmdTooltip.hidden = true;
      this.resourceTip = false;
      return;
    }
    const s = (key: string, fallback: string): string => this.driver.uiString(key, fallback);
    const block = (title: string, body: string): string =>
      `${title ? `<div class="hud-tooltip-title">${wc3ToHtml(title)}</div>` : ""}<div class="hud-tooltip-desc">${wc3ToHtml(body)}</div>`;
    let html: string;
    if (kind === "gold") html = block(s("GOLD", "Gold"), s("RESOURCE_UBERTIP_GOLD", "Gold is mined from gold mines."));
    else if (kind === "lumber") html = block(s("LUMBER", "Lumber"), s("RESOURCE_UBERTIP_LUMBER", "Lumber is harvested from trees."));
    else if (kind === "supply") {
      html = block("", s("RESOURCE_UBERTIP_SUPPLY", "The amount of food you are using over the total amount you can currently sustain."));
    } else {
      const band = upkeepBand(this.driver.resources().foodUsed);
      const line = s("RESOURCE_UBERTIP_UPKEEP_INFO", "|N%d-%d Food: %s|R (%d%% income)");
      const lines = upkeepBands().map((b, i) => {
        const k = Math.min(i, 2);
        return printf(line, [b.from, b.to, s(UPKEEP_KEY[k], UPKEEP_FALLBACK[k]), b.income]);
      }).join("");
      html = block(s(UPKEEP_KEY[band], UPKEEP_FALLBACK[band]),
        s("RESOURCE_UBERTIP_UPKEEP", "Upkeep is determined by the amount of food your forces are currently using.") + lines);
    }
    this.resourceTip = true;
    this.clockTip = false;
    this.setTooltip(html);
  }
  /** The slab on display is a resource bar's (so leaving the bar hides it, and nothing else). */
  private resourceTip = false;

  /**
   * The slab for a hover over the day/night medallion (reported by `ConsoleUi`; false when it
   * leaves), drawn where the resource bar's is — the real client raises it over the console's
   * bottom right, not beside the medallion (issue #245, checked against a 1.30.4 screenshot).
   *
   * Both lines are GlobalStrings.fdf's: `TIME_OF_DAY_TOOLTIP` ("Time of Day ( |Cfffed312%s|R )",
   * the `%s` gilded by the string itself) over `TIME_OF_DAY_UBERTIP`. The `%s` is the clock as
   * `H:MM` — the hour unpadded, the minutes padded ("8:18" in that screenshot) — and the slab is
   * re-drawn at the text rate while it is up, since the clock runs under a still cursor.
   */
  showClockTip(on: boolean): void {
    if (!on) {
      if (this.clockTip) this.cmdTooltip.hidden = true;
      this.clockTip = false;
      return;
    }
    this.clockTip = true;
    this.resourceTip = false;
    const s = (key: string, fallback: string): string => this.driver.uiString(key, fallback);
    const title = printf(s("TIME_OF_DAY_TOOLTIP", "Time of Day ( |Cfffed312%s|R )"), [clockText(this.driver.dayNight().hour)]);
    const body = s("TIME_OF_DAY_UBERTIP", "This is the current time of day.|N |NThe time of day can affect visibility of units and the use of some abilities.");
    this.setTooltip(`<div class="hud-tooltip-title">${wc3ToHtml(title)}</div><div class="hud-tooltip-desc">${wc3ToHtml(body)}</div>`);
  }
  /** The slab on display is the medallion's — re-drawn as the clock runs, hidden as it leaves. */
  private clockTip = false;

  /** The ONE write to the tooltip slab. Skips the DOM when the text is what is already there
   *  (the per-frame re-show above), and never skips un-hiding it. */
  private setTooltip(html: string): void {
    if (html !== this.tooltipHtml) {
      this.tooltipHtml = html;
      this.cmdTooltip.innerHTML = html;
    }
    this.cmdTooltip.hidden = false;
  }

  /** Per-frame: draw a clockwise blue radial sweep + a seconds count over any
   *  ability button that's on cooldown (WC3-style). */
  private updateCooldownOverlays(cmds: CommandButton[]): void {
    for (const cd of this.cmdCdOverlay) cd.hidden = true;
    for (const c of cmds) {
      if (!c.cooldownLeft || c.cooldownLeft <= 0) continue;
      const idx = c.row * 4 + c.col;
      const cd = this.cmdCdOverlay[idx];
      if (!cd) continue;
      cd.hidden = false;
      // The revealed (elapsed) wedge grows clockwise from the top; the blue part
      // is what's still on cooldown (cooldownSweep).
      cd.style.background = runningSweep(this.cmdSweeps[idx], c.cooldownLeft, c.cooldownFrac ?? 0, this.gameClock);
      this.cmdCdText[idx].textContent = cdSeconds(c.cooldownLeft);
    }
  }

  /** A command tooltip, built the way the game builds it: the `Tip` string as the
   *  title (its markup already gilds the hotkey letter and prefixes "Train"/"Build"),
   *  then a cost row of ToolTip*Icon glyphs, then the `Ubertip` body with its colour
   *  runs and `|n` breaks intact. Where a button has no game string behind it (the
   *  hand-written Move/Stop/… orders) the name + hotkey stand in. */
  private showTooltip(c: CommandButton): void {
    // The TEXT half is held while the button's words are the same: a hovered button is
    // re-shown every frame (the stash moves under a still cursor), and the markup pass over a
    // whole Ubertip was being redone each time to the same answer (issue #391). The cost row
    // is a handful of short strings and stays live, since it is what moves.
    const grid = gridHotkeys();
    let words = this.tipWords;
    if (!words || words.grid !== grid || words.id !== c.id || words.row !== c.row || words.col !== c.col
      || words.tip !== c.tip || words.name !== c.name || words.hotkey !== c.hotkey || words.desc !== c.desc) {
      const title = grid
        ? gridTitle(c)
        : c.tip ? wc3ToHtml(c.tip) : highlightHotkey(c.id.startsWith("build:") ? `Build ${c.name}` : c.name, c.hotkey);
      words = this.tipWords = {
        grid, id: c.id, row: c.row, col: c.col, tip: c.tip, name: c.name, hotkey: c.hotkey, desc: c.desc,
        title, body: wc3ToHtml(c.desc),
      };
    }
    const { title } = words;
    const r = this.driver.resources();
    const sel = this.driver.selection();
    const costs =
      this.costItem("gold", c.gold, r.gold) +
      this.costItem("lumber", c.lumber, r.lumber) +
      this.costItem("supply", c.food, r.foodMax - r.foodUsed) +
      this.costItem("mana", c.mana ?? 0, sel?.mana ?? 0);
    const cost = costs ? `<div class="hud-tooltip-cost">${costs}</div>` : "";
    // The ability's cooldown, small in the top right corner. OURS: the original prints none.
    const cd = c.cooldown ? `<div class="hud-tooltip-cd">${cooldownText(c.cooldown)}<i></i></div>` : "";
    this.setTooltip(`${cd}<div class="hud-tooltip-title">${title}</div>${cost}<div class="hud-tooltip-desc">${words.body}</div>`);
  }
  /** The last button's tooltip words, as markup — see showTooltip. */
  private tipWords: {
    grid: boolean; id: string; row: number; col: number; tip?: string; name: string; hotkey: string; desc: string;
    title: string; body: string;
  } | null = null;

  /** The selection's id, as cheaply as the driver can answer it (`selectionId`, #391). */
  private selectionId(): number | null {
    return this.driver.selectionId ? this.driver.selectionId() : this.driver.selection()?.id ?? null;
  }

  // --- per-frame updates ----------------------------------------------------

  /** The info panel's fixed labels, read out of `UI\FrameDef\InfoPanelStrings.fdf` (each key
   *  carries its own colon) rather than typed here, so a locale or a map's `war3mapSkin.txt`
   *  rewords them. Asked every frame because the string table loads after the HUD is built;
   *  the DOM is only touched when a word changed. */
  private refreshPanelLabels(): void {
    const put = (el: HTMLElement, key: string, fallback: string): void => {
      const word = this.driver.uiString(key, fallback);
      if (el.textContent !== word) el.textContent = word;
    };
    put(this.goldStat.label, "COLON_GOLD", "Gold:");
    put(this.attackStat.label, "COLON_DAMAGE", "Damage:");
    put(this.armorStat.label, "COLON_ARMOR", "Armor:");
    put(this.rankStat.label, "COLON_RANK", "Rank:");
    put(this.selStatusLabel, "COLON_STATUS", "Status:");
  }

  private updateTexts(): void {
    const r = this.driver.resources();
    // WC3 upkeep brackets: 0–50 none, 51–80 low, 81+ high (upkeepBand).
    const band = upkeepBand(r.foodUsed);
    this.driver.setResources({
      gold: String(Math.floor(r.gold)),
      lumber: String(Math.floor(r.lumber)),
      // Over the cap (a Farm burned down under a 25-food army: 25/20) the game prints the
      // whole figure RED, as it does the High Upkeep label — the same `|cffff0000` code
      // (UPKEEP_HIGH), so the bar's own markup path colours it.
      supply: r.foodUsed > r.foodMax ? `|cffff0000${r.foodUsed}/${r.foodMax}|r` : `${r.foodUsed}/${r.foodMax}`,
      upkeep: this.driver.uiString(UPKEEP_KEY[band], UPKEEP_FALLBACK[band]),
    });
    this.refreshPanelLabels();

    const sel = this.driver.selection();
    // …and so is a unit with no MODEL: there is no bust to draw (an invisible dummy).
    this.setPortraitEmpty((!sel || sel.model === "") && !this.portraitForced);
    if (!sel || this.driver.selectionIcons().length > 0) this.xpBar.hidden = true; // no single hero shown
    if (sel) {
      // A hero is titled by its GIVEN name ("Painkiller"); its class ("Demon Hunter")
      // is what the XP bar spells out below, as "Level 1 Demon Hunter".
      // The NAME carries WC3's own markup and the game draws it: a custom map colours its
      // unit names in the object editor (Candy War's "|cffffaa00Boogie Kid"), and printing the
      // raw string put the code on screen instead of the colour on the name.
      this.selName.innerHTML = wc3ToHtml(sel.isHero && sel.properName ? sel.properName : sel.name);
      this.selHpText.textContent = poolReadout(Math.ceil(sel.hp), sel.maxHp);
      // …and the NUMBER carries the bar's own tint: green→yellow→red as it drains, at the same
      // two thresholds every health bar in the console uses (barState). The readout under the
      // portrait is the one place a player reads health as a number rather than as a length,
      // and a wounded unit's "412 / 1100" said nothing at a glance while the bars all did.
      // Mana keeps its blue — the ramp is what HEALTH means, not what a pool means.
      this.selHpText.dataset.state = barState(sel.maxHp > 0 ? sel.hp / sel.maxHp : 1);
      this.selMpText.textContent = poolReadout(Math.floor(sel.mana), sel.maxMana);
      const icons = this.driver.selectionIcons();
      // A GROUP is titled by nothing: the original's panel is the icons alone.
      this.selName.hidden = icons.length > 0;
      if (icons.length > 0) {
        this.showSelectionGrid(icons);
        return;
      }
      this.selGrid.hidden = true;
      this.selDesc.hidden = true; // only the item branch shows it
      this.cargoGrid.hidden = true; // only the cargo branch shows it
      this.cargoMeal = null; // …and only it names a meal (refreshMealTooltip runs after this pass)
      this.xpBar.hidden = true; // only the hero-stats branch below re-shows it
      // A team-mate's building shows NEITHER its scaffolding clock nor its queue: the real
      // panel keeps the building's own stat blocks and prints the owner's resources beside
      // them (the developer's reference shots — an allied Altar of Elders still going up reads
      // Armor on the left and "Computer (Normal)" 140 / 60 / 7/10 / No Upkeep on the right).
      const constructing = sel.underConstruction && !sel.ally;
      const training = sel.isBuilding && !constructing && sel.queueLength > 0 && !sel.ally;
      this.allyBox.hidden = true; // only the stats branch below re-shows it
      // A team-mate's building shows its queue too, but no slot in it is ours to cancel: no
      // click, no hand cursor and no "Cancel" at the pointer — only the job's own name slab.
      const cancellable = training && sel.queueOwned;
      this.queueTrainable = training; // reset every frame so a stale flag can't fire a cancel
      this.queueCancellable = cancellable;
      if (sel.isItem) {
        // Ground item: show its name (set above) + description instead of any stats.
        this.progressWrap.hidden = true;
        this.selStats.hidden = true;
        this.selSub.textContent = "";
        this.selCarry.hidden = true;
        this.selDesc.hidden = false;
        this.selDesc.innerHTML = wc3ToHtml(sel.description); // Ubertip markup, as in-game
        this.attrIconEl.hidden = true;
        this.attrLines.hidden = true;
        this.rankStat.row.hidden = true;
      } else if (sel.isMine) {
        // Gold mine: the real console's two stat blocks — "Gold:" over the figure beside
        // `infocard-gold.blp`, then "Armor:" over the red INVULNERABLE beside the mine's own
        // armour art (`ngol` defType = fort; the BOXLESS twin, nothing researches a mine's
        // armour). The developer's reference shot of 1.30.4's panel. No damage, no attributes.
        this.progressWrap.hidden = true;
        this.selStats.hidden = false;
        this.selSub.textContent = "";
        this.xpBar.hidden = true;
        this.selCarry.hidden = true;
        this.attackStat.row.hidden = true;
        this.attrIconEl.hidden = true;
        this.attrLines.hidden = true;
        this.rankStat.row.hidden = true;
        this.renderGoldStat(sel.goldRemaining);
        this.armorStat.row.hidden = false;
        this.setIcon(this.armorStat.icon, infocard("armor", sel.armorType, true));
        this.armorStat.level.textContent = "";
        this.armorStat.value.innerHTML = this.armorValueHtml(sel);
        this.renderStatus([]);
        this.selStatus.hidden = true; // the mine's panel is Gold and Armor alone (the reference shot)
      } else if (sel.cargo.length > 0) {
        // A hold with somebody INSIDE: the cargo panel takes the place of the stat lines —
        // the name, then one gold pocket per seat with the passengers' icons and health in
        // them (docs/transports.md; the reference shot on issue #128). The stats come back
        // the moment the last passenger steps off.
        this.progressWrap.hidden = true;
        this.selStats.hidden = true;
        this.selSub.textContent = "";
        this.selCarry.hidden = true;
        this.attrIconEl.hidden = true;
        this.attrLines.hidden = true;
        this.rankStat.row.hidden = true;
        // An Entangled Gold Mine with Wisps inside still says how much gold is left — on the
        // sub-line under its name, in the info panel's gold, "Gold:12450" (the reference shot
        // of the real client), with the crew's pockets taking the stat blocks' place.
        if (sel.goldRemaining >= 0) {
          this.selSub.innerHTML = `<span class="hud-sel-mine-gold">${escapeHtml(this.driver.uiString("COLON_GOLD", "Gold:"))}${sel.goldRemaining}</span>`;
        }
        this.renderCargo(sel);
      } else if (constructing || training) {
        // Progress display replaces the stat lines.
        this.progressWrap.hidden = false;
        // A structure going up trains nothing, so the queue widget's six numbered slots are
        // six lies — and the peon's button sits in the first of them. The backdrop art comes
        // off entirely while it is under construction; what stays is the building's icon, the
        // builder's button under it, and the bar (all three carry their own art).
        // …and so are they on a building whose one job is all it can ever hold: a Sacrificial
        // Pit, selected after a sacrifice, shows the Shade's icon, the bar and Cancel, with no
        // slots under them (the reference shot of the real client).
        this.progressWrap.classList.toggle("constructing", constructing || sel.soleJob);
        this.selStats.hidden = true;
        this.selSub.textContent = "";
        this.selCarry.hidden = true;
        // Label the job and the seconds left on it, e.g. "Training (12s)". A building's queue
        // holds research, hero revival and upgrades as well as units, so name the job the head
        // of the queue actually is — the observer HUD resolves it the same way (renderJob).
        const secs = Math.max(0, Math.ceil(sel.secondsLeft));
        const head = constructing ? null : sel.queue[0] ?? null;
        const verb = constructing ? this.driver.uiString("CONSTRUCTING", "Constructing")
          : head?.kind === "research" ? this.driver.uiString("RESEARCHING", "Researching")
          : head?.kind === "revive" ? this.driver.uiString("REVIVING", "Reviving")
          : head?.kind === "upgrade" ? head.name
          : this.driver.uiString("TRAINING", "Training");
        this.statusLabel.textContent = `${verb} (${secs}s)`;
        const frac = Math.max(0, Math.min(1, constructing ? sel.buildProgress : sel.trainProgress));
        this.progressFill.style.width = `${frac * 100}%`;
        // Status icon: the building (constructing) or the unit being trained.
        // Only a training job's icon is click-to-cancel (construction has its own
        // Cancel button), and only on the local player's own building — queueCancellable (set
        // above) gates the click handler.
        const iconPath = constructing ? sel.icon : sel.queue[0]?.icon ?? sel.icon;
        const url = this.art(iconPath ? this.driver.blpUrl(iconPath) : null);
        this.statusIcon.style.backgroundImage = url ? `url(${url})` : "";
        this.statusIcon.style.visibility = url ? "visible" : "hidden";
        this.statusIcon.classList.toggle("clickable", cancellable);
        if (this.queueTipped !== cancellable) {
          this.queueTipped = cancellable;
          setGameTip(this.statusIcon, cancellable ? this.driver.uiString("CANCEL", "Cancel") : null);
        }
        // The peon walled into the site (Orc only — nothing else builds from inside), as a
        // button that selects it. Its art is the icon's own, frame included, so there is no
        // border of ours around it.
        const bUrl = this.art(sel.builderId && sel.builderIcon ? this.driver.blpUrl(sel.builderIcon) : null);
        this.builderBtn.hidden = !bUrl;
        this.builderBtn.style.backgroundImage = bUrl ? `url(${bUrl})` : "";
        // Queue slots hold positions 2..7 (the current unit is above the bar).
        this.queueRow.hidden = !training || sel.soleJob;
        if (training) {
          const rest = sel.queue.slice(1);
          this.queueSlots.forEach((slot, i) => {
            const q = rest[i];
            const qUrl = this.art(q?.icon ? this.driver.blpUrl(q.icon) : null);
            // A filled slot is a cancel button exactly as the status icon is, and says so at
            // the cursor; an empty one is a number and says nothing, and so does an ally's.
            const tip = !!qUrl && cancellable;
            if (tip !== slot.classList.contains("clickable")) {
              slot.classList.toggle("clickable", tip);
              setGameTip(slot, tip ? this.driver.uiString("CANCEL", "Cancel") : null);
            }
            if (qUrl) {
              slot.style.backgroundImage = `url(${qUrl})`;
              slot.textContent = "";
              slot.classList.add("filled");
            } else {
              slot.style.backgroundImage = "";
              slot.textContent = String(i + 2);
              slot.classList.remove("filled");
            }
          });
        }
      } else {
        // Unit / hero: attack + armor rows with their real WC3 type icons, and
        // STR/AGI/INT with attribute icons for heroes.
        this.progressWrap.hidden = true;
        this.selStats.hidden = false;
        this.selCarry.hidden = false;
        // Hero: level + experience shown INSIDE the purple XP bar; a summon shows
        // a green "Summoned Unit (Ns)" timer bar. The sub-line carries a skill-
        // point nudge for heroes.
        // A summon wins over the hero bar: a Mirror Image illusion IS a hero (it copies the
        // Blademaster exactly), but to its owner it must read as what it is — a temporary
        // copy on a 60s clock — not carry a hero's XP bar. To an ENEMY the same illusion
        // reports isSummon=false (rts.selectedInfo), so it reads as any enemy hero
        // does — the plain class line, no bar — and stays indistinguishable from the real thing.
        if (sel.hexLabel) {
          // HEXED / POLYMORPHED — the same countdown bar, and the ONE case that outranks the
          // hero branch below (a summon, a timed form and a hero all sit under it). Two
          // reasons, and they are the same reason twice: while the clock runs this unit is a
          // critter, and "how many seconds until I have my hero back" is the only number on
          // the panel anybody is reading. The XP bar would be worse than merely displaced —
          // a hexed hero banks NO experience (World.awardKillXp skips it), so a purple bar
          // ticking along beside the fight he is standing in would be telling the player the
          // opposite of what is happening.
          this.selSub.textContent = "";
          this.xpBar.hidden = false;
          this.xpBar.classList.add("summon");
          setGameTip(this.xpBar, null);
          this.xpText.textContent = `${sel.hexLabel} (${sel.hexSecondsLeft}s)`;
          this.xpFill.style.width = `${sel.hexFrac * 100}%`;
        } else if (sel.isHero && sel.level > 0 && !sel.isSummon) {
          const span = sel.xpNext - sel.xpThis;
          const into = Math.max(0, Math.round(sel.xp - sel.xpThis));
          // An ENEMY's experience is not told: the original draws no bar over an enemy hero, only
          // the same words as a plain line under the name (`SimpleClassValue`) — the developer's
          // screenshot of the 1.30.4 client, Test of Balance.
          this.selSub.textContent = ""; // with a bar, level + XP live inside it; no extra label
          this.xpBar.hidden = !sel.xpShown;
          this.xpBar.classList.remove("summon");
          this.stockClassLine = this.driver.uiString("INFOPANEL_LEVEL_CLASS", "Level %u %s").replace("%u", String(sel.level)).replace("%s", sel.name);
          // A map that hid the bar and put the class line on screen itself reads it there.
          if (this.stockClassOn || !sel.xpShown) this.selSub.innerHTML = wc3ToHtml(this.stockClassLine);
          // The bar reads "Level 1 Demon Hunter", as the game writes it — `InfoPanelStrings.fdf`
          // INFOPANEL_LEVEL_CLASS "Level %u %s"; the raw XP numbers are the bar's hover
          // tooltip, not its label.
          const levelFmt = this.driver.uiString("INFOPANEL_LEVEL_CLASS", "Level %u %s");
          this.xpText.innerHTML = wc3ToHtml(levelFmt.replace("%u", String(sel.level)).replace("%s", sel.name));
          setGameTip(this.xpBar, span > 0 ? `Experience: ${into} / ${span}` : "Experience: (max level)");
          this.xpFill.style.width = `${span > 0 ? Math.max(0, Math.min(1, into / span)) * 100 : 100}%`;
        } else if (sel.isSummon) {
          this.selSub.textContent = "";
          this.xpBar.hidden = false;
          this.xpBar.classList.add("summon");
          setGameTip(this.xpBar, null);
          this.xpText.textContent = `${sel.summonLabel} (${sel.summonSecondsLeft}s)`;
          this.xpFill.style.width = `${sel.summonFrac * 100}%`;
        } else if (sel.timedFormLabel) {
          // A TIMED FORM is the same bar for the same reason — a Militia has 40 seconds
          // (`[Amil]` HeroDur1) and then it is a Peasant again, wherever it is standing, and
          // that is the one number a player needs off the panel. Below the hero branch on
          // purpose: a metamorphosed Demon Hunter keeps his XP bar, as in the game.
          this.selSub.textContent = "";
          this.xpBar.hidden = false;
          this.xpBar.classList.add("summon");
          setGameTip(this.xpBar, null);
          this.xpText.textContent = `${sel.timedFormLabel} (${sel.timedFormSecondsLeft}s)`;
          this.xpFill.style.width = `${sel.timedFormFrac * 100}%`;
        } else {
          this.selSub.textContent = "";
          this.xpBar.hidden = true;
        }
        // Damage / Armor: base value + a green "+N" bonus from buffs/auras, and the owner's
        // upgrade LEVEL in the icon's corner box — 0 until the first research, then 1/2/3
        // (issue #113). A NEGATIVE level means no research of that class reaches this unit at
        // all (rts.upgradeBoxes): a hero, a worker, a creep, a gold mine. Those get the
        // BOXLESS art and print nothing, rather than an empty recess or a 0 that could never
        // become a 1. Blizzard drew that case rather than leaving it to us —
        // `infocard-armor-hero.blp`, the icon every hero's armour row uses, is the one armour
        // icon with no corner box, and the one with no `neutral-` twin because it needs none.
        const attackBox = sel.attackUpgrade >= 0;
        const armorBox = sel.armorUpgrade >= 0;
        if (sel.damageMax > 0) {
          this.attackStat.row.hidden = false;
          this.setIcon(this.attackStat.icon, infocard("attack", sel.attackType, !attackBox));
          this.attackStat.level.textContent = attackBox ? String(sel.attackUpgrade) : "";
          this.attackStat.value.innerHTML = `${sel.damageMin} - ${sel.damageMax}${bonusHtml(sel.damageBonus)}`;
        } else {
          this.attackStat.row.hidden = true;
        }
        this.armorStat.row.hidden = false;
        this.setIcon(this.armorStat.icon, infocard("armor", sel.armorType, !armorBox));
        this.armorStat.level.textContent = armorBox ? String(sel.armorUpgrade) : "";
        this.armorStat.value.innerHTML = this.armorValueHtml(sel); // Invulnerable replaces the value
        // An Entangled / Haunted Gold Mine with nobody inside reads as the mine it stands on:
        // its Gold row above its own Armor (the cargo branch above takes over once a Wisp is in).
        if (sel.goldRemaining >= 0) this.renderGoldStat(sel.goldRemaining);
        else this.goldStat.row.hidden = true;
        // Hero attributes: ONE primary-attribute icon beside the three value lines.
        if (sel.isHero) {
          this.attrIconEl.hidden = false;
          this.attrLines.hidden = false;
          const prim = sel.primaryAttr === PrimaryAttribute.Agility ? "agi" : sel.primaryAttr === PrimaryAttribute.Intelligence ? "int" : "str";
          this.setIcon(this.attrIconEl, attrIcon(prim));
          // `InfoPanelStrings.fdf` COLON_STRENGTH / COLON_AGILITY / COLON_INTELLECT.
          const s = (key: string, fallback: string): string => this.driver.uiString(key, fallback);
          this.strLine.innerHTML = attrLineHtml(s("COLON_STRENGTH", "Strength:"), sel.strength, sel.strengthBonus);
          this.agiLine.innerHTML = attrLineHtml(s("COLON_AGILITY", "Agility:"), sel.agility, sel.agilityBonus);
          this.intLine.innerHTML = attrLineHtml(s("COLON_INTELLECT", "Intelligence:"), sel.intelligence, sel.intelligenceBonus);
        } else {
          this.attrIconEl.hidden = true;
          this.attrLines.hidden = true;
        }
        // A caster's Rank card: 0 / 1 / 2 in the box, and the rank's own name beside it.
        this.rankStat.row.hidden = !sel.rank || sel.isHero;
        if (sel.rank) {
          this.setIcon(this.rankStat.icon, sel.rank.art);
          this.rankStat.level.textContent = String(sel.rank.level);
          this.rankStat.value.textContent = sel.rank.name;
        }
        if (sel.ally) this.renderAlly(sel.ally);
        this.renderStatus(sel.buffs);
        this.selCarry.textContent =
          sel.carryGold > 0 ? `Carrying ${sel.carryGold} gold` : sel.carryLumber > 0 ? `Carrying ${sel.carryLumber} lumber` : "";
      }
    } else {
      this.selName.textContent = "";
      this.selSub.textContent = "";
      this.selHpText.textContent = "";
      this.selMpText.textContent = "";
      this.selStats.hidden = true;
      this.selCarry.textContent = "";
      this.progressWrap.hidden = true;
      this.selGrid.hidden = true;
      this.selDesc.hidden = true; // clearing the selection also clears a shown item description
      this.cargoGrid.hidden = true;
    }
  }

  /** Render the multi-selection grid; the focused sub-group is highlighted. */
  private showSelectionGrid(icons: ReturnType<HudDriver["selectionIcons"]>): void {
    this.selGrid.hidden = false;
    this.selStats.hidden = true;
    this.selSub.textContent = "";
    this.progressWrap.hidden = true;
    this.selCarry.hidden = true;
    this.selDesc.hidden = true; // a multi-unit recall (e.g. a control group) replaces a selected item
    this.cargoGrid.hidden = true; // …and a group is not one hold
    // Pick the tier the selection's size falls in and hand the CSS its two numbers; a
    // selection past the last tier stays on it and spends its final slot on the "+N".
    const tier = SEL_GRID_TIERS.find((t) => icons.length <= t.max) ?? SEL_GRID_TIERS[SEL_GRID_TIERS.length - 1];
    this.selGrid.style.setProperty("--sel-cols", String(tier.cols));
    this.selGrid.style.setProperty("--sel-bar", `${tier.bar}px`);
    this.selGrid.style.setProperty("--sel-gap", `${tier.gap}px`);
    this.selGrid.style.setProperty("--sel-big", `${tier.big}%`);
    this.selGrid.style.setProperty("--sel-small", `${tier.small}%`);
    const overflow = Math.max(0, icons.length - SEL_GRID_MAX);
    this.selGridSlots.forEach((slot, i) => {
      const ic = icons[i];
      const bars = this.selGridBars[i];
      if (!ic || i >= tier.max) {
        slot.hidden = true;
        onPress(slot, null);
        slot.ondblclick = null;
        slot.ondragover = null;
        slot.ondrop = null;
        return;
      }
      slot.hidden = false;
      // Paused, an illusion is greyed like its original: the DIS* art has no colour to wash blue.
      const url = !ic.icon ? null : this.pauseArt ? this.art(this.driver.blpUrl(ic.icon)) : ic.illusion || ic.raised ? this.driver.washedIconUrl(ic.icon, ic.illusion ? "illusion" : "raised") : this.driver.blpUrl(ic.icon);
      bars.art.style.backgroundImage = url ? `url(${url})` : "";
      slot.classList.toggle("focused", ic.focused);
      const frac = Math.max(0, Math.min(1, ic.hpFrac));
      // The slab is drawn across the WHOLE track and CLIPPED to the fraction — the same rule
      // the floating bars follow, so the art's shading stays put as the bar drains instead of
      // squashing with it. Clip rather than width because the grid's tracks have no fixed
      // pixel width to bake a background-size from.
      bars.hp.style.clipPath = `inset(0 ${(1 - frac) * 100}% 0 0)`;
      // Green→yellow→red by HP fraction, at WC3's thresholds (see barState). The tint is
      // baked into the fill art, so the state picks an image rather than a colour.
      bars.hp.dataset.state = barState(frac);
      // Mana, under the HP bar, only for a unit that has a pool (issue #109) — the same
      // -1 = "no pool" contract the hero bar uses.
      bars.manaTrack.hidden = ic.manaFrac < 0;
      slot.classList.toggle("no-pool", ic.manaFrac < 0); // …whose place its margin keeps (style.css)
      bars.mana.style.clipPath = `inset(0 ${(1 - Math.max(0, Math.min(1, ic.manaFrac))) * 100}% 0 0)`;
      // Only the very last drawn icon can carry the overflow count.
      const showMore = overflow > 0 && i === SEL_GRID_MAX - 1;
      bars.more.hidden = !showMore;
      if (showMore) bars.more.textContent = `+${overflow}`;
      // A click with a spell/attack armed targets this unit through the console; an item PICKED
      // UP out of the inventory (right-click, `mode: "move"`) is handed over to it, the same two
      // meanings in the same order a hero's portrait gives them (issue #145); Shift+click
      // removes just this unit from the selection; Ctrl+click keeps only this unit's sub-group;
      // otherwise a plain click focuses this unit's
      // sub-group (like Tab), and clicking again (group now focused) drills down to just this
      // unit.
      onPress(slot, (e) => {
        const aimed = this.driver.tryTargetArmedAt(ic.simId, e.shiftKey);
        if (aimed) {
          if (aimed !== "armed") this.clearOrderMode();
          return;
        }
        if (this.driver.dropItemOnUnit(ic.simId)) {
          this.setArmed(false);
          this.refreshSelectionNow();
          return;
        }
        if (e.shiftKey) {
          this.driver.deselectUnit(ic.simId);
          this.refreshSelectionNow();
          return;
        }
        if (e.ctrlKey || e.metaKey) {
          this.driver.selectGridType(ic.simId);
          this.refreshSelectionNow();
          return;
        }
        this.driver.selectGridUnit(ic.simId);
        this.refreshSelectionNow();
      });
      slot.ondblclick = null;
      // …and the DRAG half of it, as the hero bar's buttons have: drop an inventory icon
      // straight onto the unit's icon. preventDefault on dragover is what marks it a target.
      slot.ondragover = (e) => {
        if (e.dataTransfer?.types.includes(INV_DRAG_TYPE)) e.preventDefault();
      };
      slot.ondrop = (e) => {
        e.preventDefault();
        const raw = e.dataTransfer?.getData(INV_DRAG_TYPE) ?? "";
        const n = Number(raw);
        if (raw === "" || !Number.isInteger(n)) return; // not one of ours — `Number("")` is 0
        this.driver.dropItemOnUnit(ic.simId, n);
        this.refreshSelectionNow();
      };
    });
  }

  /**
   * The cargo panel: one pocket per seat of the selected hold, the passengers laid into them
   * in boarding order.
   *
   * A passenger that takes MORE THAN ONE seat (UnitDef.cargoSize — a Demolisher is 2, a Siege
   * Engine 4) spans that many pockets: its icon and health bar in the first, and the same
   * icon and bar, the icon DIMMED, in each one after, so the panel reads "this one is taking two
   * seats" rather than "there are two of these" (issue #128). Clicking any pocket of it puts
   * the whole unit off.
   *
   * The pockets are rebuilt only when the HOLD changes (a Zeppelin's 8 against a ship's 10);
   * every frame otherwise just repaints them, the way the inventory and the group grid are.
   */
  /** The "Gold:" stat block — `UI\Widgets\Console\Human\infocard-gold.blp` (no corner box:
   *  there is no upgrade level to print), COLON_GOLD, and the gold left. */
  private renderGoldStat(gold: number): void {
    this.goldStat.row.hidden = false;
    this.setIcon(this.goldStat.icon, "UI\\Widgets\\Console\\Human\\infocard-gold.blp");
    this.goldStat.level.textContent = "";
    const v = String(gold);
    if (this.goldStat.value.textContent !== v) this.goldStat.value.textContent = v;
  }

  /** The Armor block's value. Invulnerable REPLACES the armour value rather than sitting under
   *  it (issue #26 got this half right). The game keeps it in the same string table as the
   *  panel's other values — `UI\FrameDef\InfoPanelStrings.fdf` INVULNERABLE,
   *  "|Cffff0000Invulnerable|R" — a value-shaped string carrying its own colour, which is what a
   *  field gets substituted with. A number is also the wrong thing to print: an immune unit's
   *  armour does not reduce anything, because nothing is being reduced. */
  private armorValueHtml(sel: HudSelection): string {
    return sel.invulnerable
      ? `<span class="hud-stat-invuln">${wc3ToHtml(this.driver.uiString("INVULNERABLE", "|Cffff0000Invulnerable|R"))}</span>`
      : `${sel.armor}${bonusHtml(sel.armorBonus)}`;
  }

  private renderCargo(sel: HudSelection): void {
    this.cargoGrid.hidden = false;
    const seats = Math.max(sel.cargoSlots, sel.cargo.reduce((n, c) => n + c.size, 0));
    if (this.cargoHostId !== sel.id || this.cargoPockets.length !== seats) {
      this.cargoHostId = sel.id;
      this.cargoGrid.replaceChildren();
      this.cargoPockets = [];
      // Four to a row is the game's own arrangement (the eight of a Zeppelin as 2×4); a
      // ship's ten goes 5 wide so its two rows stay two rows, and the Entangled Gold Mine's
      // five (`Aenc` Car1) stay ONE row rather than four and a straggler. An Orc Burrow's
      // four are a 2×2 SQUARE in the middle of the panel, as the original draws them — at
      // the Zeppelin's pocket size (`.hud-cargo.square`), not stretched to half the panel.
      this.cargoGrid.style.setProperty("--cargo-cols", String(seats === 4 ? 2 : seats === 5 || seats > 8 ? 5 : 4));
      // A hold that is a single row has the panel's height to spare, so its pockets take more
      // of the panel's WIDTH (`.hud-cargo.one-row`) rather than sitting small in the middle.
      this.cargoGrid.classList.toggle("one-row", seats === 5);
      this.cargoGrid.classList.toggle("square", seats === 4);
      for (let i = 0; i < seats; i++) {
        const slot = document.createElement("button");
        slot.className = "hud-cargo-slot";
        const art = document.createElement("div");
        art.className = "hud-cargo-art";
        const track = document.createElement("div");
        track.className = "hud-sel-icon-track hud-cargo-track";
        const fill = document.createElement("div");
        fill.className = "hud-sel-icon-fill";
        track.appendChild(fill);
        slot.append(art, track);
        if (i === 0) this.bindMealTooltip(slot);
        this.cargoGrid.appendChild(slot);
        this.cargoPockets.push({ slot, art, track, fill });
      }
    }
    // A MEAL (Devour): the one pocket is centred under the name, drawn red — the swallowed unit
    // is taking damage the whole time it is in there — and hovering it raises the unit's own
    // slab, name and Ubertip, in the command tooltip's place (the developer's reference shot of
    // the real client: "Gnoll Brute / Light melee unit to bolster your forces. / Attacks land
    // units."). There is no clicking it out: only digestion or the eater's death ends a meal.
    this.cargoGrid.classList.toggle("devour", sel.cargoDevour);
    this.cargoMeal = sel.cargoDevour ? sel.cargo[0] ?? null : null;
    let i = 0;
    for (const c of sel.cargo) {
      // A MEAL wears its icon's greyed DIS* twin under the red wash (the reference shot of the
      // real client), falling back to the live art for an icon that ships no twin.
      const dis = sel.cargoDevour && c.disIcon ? this.driver.blpUrl(c.disIcon) : null;
      const url = dis ?? this.art(c.icon ? this.driver.blpUrl(c.icon) : null);
      for (let k = 0; k < c.size && i < this.cargoPockets.length; k++, i++) {
        const p = this.cargoPockets[i];
        p.slot.classList.add("filled");
        p.slot.classList.toggle("extra", k > 0); // the dimmed continuation of a wide unit
        p.art.style.backgroundImage = url ? `url(${url})` : "";
        p.track.hidden = false; // every seat a wide unit fills carries its bar
        const frac = Math.max(0, Math.min(1, c.hpFrac));
        // Same bar the group grid draws: the slab clipped to the fraction, tinted by state.
        p.fill.style.clipPath = `inset(0 ${(1 - frac) * 100}% 0 0)`;
        p.fill.dataset.state = barState(frac);
        p.slot.classList.toggle("devoured", sel.cargoDevour);
        onPress(
          p.slot,
          sel.cargoDevour
            ? null
            : () => {
                this.driver.unloadCargo(sel.id, c.simId);
                this.refreshSelectionNow();
              },
        );
      }
    }
    for (; i < this.cargoPockets.length; i++) {
      const p = this.cargoPockets[i];
      p.slot.classList.remove("filled", "extra", "devoured");
      p.art.style.backgroundImage = "";
      p.track.hidden = true;
      onPress(p.slot, null);
    }
  }

  private setIcon(el: HTMLDivElement, path: string): void {
    const url = this.driver.blpUrl(path);
    el.style.backgroundImage = url ? `url(${url})` : "";
  }


  /** Hovering a Devour meal's pocket raises the swallowed unit's slab (renderCargo). Bound to
   *  the FIRST cargo pocket, which is the meal's whenever there is one; a passenger's pocket in
   *  a transport raises nothing. */
  private bindMealTooltip(el: HTMLElement): void {
    el.addEventListener("pointerenter", () => {
      this.cargoMealHover = true;
      this.refreshMealTooltip();
    });
    el.addEventListener("pointerleave", () => {
      if (!this.cargoMealHover) return;
      this.cargoMealHover = false;
      this.cmdTooltip.hidden = true;
    });
  }

  /** Re-draw the meal's slab, or take it down once the meal is gone (digested, spat out, or the
   *  selection changed under the pointer — which sends no `pointerleave`, so `:hover` is asked). */
  private refreshMealTooltip(): void {
    if (!this.cargoMealHover) return;
    const el = this.cargoPockets[0]?.slot;
    const meal = this.cargoMeal;
    if (!el || !meal || this.cargoGrid.hidden || !isHovered(el)) {
      this.cargoMealHover = false;
      this.cmdTooltip.hidden = true;
      return;
    }
    const desc = meal.desc ? `<div class="hud-tooltip-desc">${wc3ToHtml(meal.desc)}</div>` : "";
    this.setTooltip(`<div class="hud-tooltip-title">${wc3ToHtml(meal.name)}</div>${desc}`);
  }

  /** Hovering a training-queue icon raises the queued job's own slab in the command tooltip's
   *  place — its name and its `Ubertip`, as its button read when it was bought — under the
   *  "Cancel" hint the icon already shows at the cursor. No cost row: the job is paid for. */
  private bindQueueTooltip(el: HTMLElement, index: number): void {
    el.addEventListener("pointerenter", () => {
      this.queueHover = index;
      this.refreshQueueTooltip();
    });
    el.addEventListener("pointerleave", () => {
      if (this.queueHover !== index) return;
      this.queueHover = -1;
      this.cmdTooltip.hidden = true;
    });
  }

  /** Re-draw the hovered queue icon's slab off the CURRENT queue. A job that finishes moves
   *  every one behind it up a slot, so the slab follows whatever now sits under the cursor; an
   *  emptied slot takes its slab down but keeps the hover, and a panel hidden from under the
   *  pointer (the selection changed) sends no `pointerleave` — `:hover` is asked instead. */
  private refreshQueueTooltip(): void {
    const index = this.queueHover;
    if (index < 0) return;
    const el = index === 0 ? this.statusIcon : this.queueSlots[index - 1];
    if (!el || !isHovered(el) || this.progressWrap.hidden) {
      this.queueHover = -1;
      this.cmdTooltip.hidden = true;
      return;
    }
    const job = this.queueTrainable ? this.driver.selection()?.queue[index] : undefined;
    if (!job) {
      this.cmdTooltip.hidden = true;
      return;
    }
    const desc = job.desc ? `<div class="hud-tooltip-desc">${wc3ToHtml(job.desc)}</div>` : "";
    this.setTooltip(`<div class="hud-tooltip-title">${wc3ToHtml(job.name)}</div>${desc}`);
  }

  /** Hovering an info-panel icon raises its slab in the command tooltip's place. */
  private bindStatTooltip(el: HTMLElement, which: StatTip): void {
    el.addEventListener("pointerenter", () => {
      this.statHover = which;
      this.refreshStatTooltip();
    });
    el.addEventListener("pointerleave", () => {
      if (this.statHover !== which) return;
      this.statHover = null;
      this.cmdTooltip.hidden = true;
    });
  }

  /** Re-draw the hovered icon's slab off the CURRENT selection, or take it down when the icon
   *  has gone — hidden from under the pointer (a multi-select, a building queue) sends no
   *  `pointerleave`, the same trap `refreshCmdTooltip` asks `:hover` about. */
  private refreshStatTooltip(): void {
    const which = this.statHover;
    if (!which) return;
    const el = which === "attack" ? this.attackStat.icon : which === "armor" ? this.armorStat.icon : which === "rank" ? this.rankStat.icon : this.attrIconEl;
    const sel = this.driver.selection();
    const html = sel && isHovered(el) && el.getClientRects().length > 0 ? this.statTooltipHtml(which, sel) : "";
    if (!html) {
      this.statHover = null;
      this.cmdTooltip.hidden = true;
      return;
    }
    this.setTooltip(html);
  }

  /**
   * The info panel's four hover slabs, composed as the game composes them — every word out of
   * `UI\FrameDef\InfoPanelStrings.fdf` (plus `COLON_ARMOR`/`COLON_HERO_ATTRIBUTES` and the speed
   * words, which live in GlobalStrings), the bands out of `UI\MiscData.txt` [InfoPanel]:
   *
   *   Damage: 25 - 35                      Armor: 3
   *   Type: Hero          (grey)           Type: Hero                 (grey)
   *   Range: Melee        (grey)           Damage Reduction: 13%      (grey)
   *   Speed: Average      (grey)           Move Speed: Fast           (grey)
   *   Upgrade: … - Level 0 (grey, if any)  Upgrade: … - Level 0       (grey, if any)
   *   DAMAGETIP_HERO                       ARMORTIP_HERO
   *
   * and the hero's "Hero Attributes:" slab, one block per attribute with the PRIMARY one
   * flagged and carrying the damage line. The per-point numbers are MiscGame's, never retyped.
   *
   * A caster's "Rank:" slab, read off the 1.30.4 client at all three levels (2026-12-14):
   *
   *   Rank:
   *   Name: Master                                          (grey)
   *   Upgrade: Banshee Master Training - Level 2            (grey)
   *   Spells:
   *   - Curse …                                             Casterupgradetip at that level
   *   <blank>
   *   CASTER_UPGRADE_TIP                                    (from Adept up; not on an Initiate)
   */
  private statTooltipHtml(which: StatTip, sel: HudSelection): string {
    const str = (key: string): string => this.driver.uiString(key, "");
    const title = (html: string): string => `<div class="hud-tooltip-title">${html}</div>`;
    const stats = (lines: string[], spaced = false): string =>
      `<div class="hud-tooltip-desc hud-tooltip-stats${spaced ? " spaced" : ""}">${lines.filter(Boolean).map(wc3ToHtml).join("<br>")}</div>`;
    const tip = (key: string): string => {
      const t = str(key);
      return t ? `<div class="hud-tooltip-desc">${wc3ToHtml(t)}</div>` : "";
    };
    const upgrade = (name: string, level: number): string =>
      name ? `${str("COLON_UPGRADE")} ${fdfFormat(str("UPGRADE_TOOLTIP"), name, Math.max(0, level))}` : "";
    if (which === "attack") {
      if (sel.damageMax <= 0) return "";
      const key = ATTACK_STRING_KEY[sel.attackType] ?? "UNKNOWN";
      const range = sel.attackRange <= INFO_PANEL.MeleeRangeMax ? str("MELEE") : String(Math.round(sel.attackRange));
      return (
        title(`${wc3ToHtml(str("COLON_DAMAGE"))} ${sel.damageMin} - ${sel.damageMax}${bonusHtml(sel.damageBonus)}`) +
        stats([
          str(`DAMAGE_${key}`),
          `${str("COLON_RANGE")} ${range}`,
          `${str("COLON_SPEED")} ${str(attackSpeedRung(sel.attackCooldown))}`,
          upgrade(sel.attackUpgradeName, sel.attackUpgrade),
        ]) +
        tip(`DAMAGETIP_${key}`)
      );
    }
    if (which === "armor") {
      const key = ARMOR_STRING_KEY[sel.armorType] ?? "UNKNOWN";
      const value = sel.invulnerable ? wc3ToHtml(str("INVULNERABLE")) : `${sel.armor}${bonusHtml(sel.armorBonus)}`;
      return (
        title(`${wc3ToHtml(str("COLON_ARMOR"))} ${value}`) +
        stats([
          str(`ARMOR_${key}`),
          `${str("COLON_DAMAGE_REDUCTION")} ${Math.round(armorDamageReduction(sel.armorTotal) * 100)}%`,
          sel.moveSpeed > 0 ? `${str("COLON_MOVE_SPEED")} ${str(moveSpeedRung(sel.moveSpeed))}` : "",
          upgrade(sel.armorUpgradeName, sel.armorUpgrade),
        ]) +
        tip(`ARMORTIP_${key}`)
      );
    }
    if (which === "rank") {
      const rank = sel.rank;
      if (!rank) return "";
      const body = [str("COLON_SPELLS"), rank.spells, rank.level > 0 ? `|n${str("CASTER_UPGRADE_TIP")}` : ""];
      return (
        title(wc3ToHtml(str("COLON_RANK"))) +
        // Two spaces after "Name:", as the client's own line has.
        stats([`${str("COLON_NAME")}\u00a0 ${rank.name}`, upgrade(rank.upgrade, rank.level)], true) +
        `<div class="hud-tooltip-desc">${body.filter(Boolean).map(wc3ToHtml).join("<br>")}</div>`
      );
    }
    if (!sel.isHero) return "";
    // One block per attribute, in the panel's own order. The PRIMARY one is flagged and is the
    // one that carries "Each point increases damage" — `StrAttackBonus` is the per-point bonus
    // whichever attribute is primary (World.refreshDerived folds `primaryDelta` the same way).
    const block = (attr: PrimaryAttribute, label: string, own: string[]): string[] => [
      str(label),
      ...(sel.primaryAttr === attr
        ? [` - ${str("PRIMARY_ATTRIBUTE")}`, fdfFormat(str("BONUS_DAMAGE"), gameNum("StrAttackBonus"))]
        : []),
      ...own,
    ];
    const lines = [
      ...block(PrimaryAttribute.Strength, "COLON_STRENGTH", [
        fdfFormat(str("BONUS_HITPOINTS"), gameNum("StrHitPointBonus")),
        str("BONUS_HPREGEN"),
      ]),
      ...block(PrimaryAttribute.Agility, "COLON_AGILITY", [
        // "Every 3 points increase armor by 1" — the FIXED form, since 0.3 a point is a third.
        fdfFormat(str("BONUS_DEFENSE_FIXED"), Math.round(1 / gameNum("AgiDefenseBonus"))),
        str("BONUS_ATTACK_SPEED"),
      ]),
      ...block(PrimaryAttribute.Intelligence, "COLON_INTELLECT", [
        fdfFormat(str("BONUS_MANA"), gameNum("IntManaBonus")),
        str("BONUS_MANAREGEN"),
      ]),
    ];
    // The body opens with an empty line under the title, as the game's does.
    return title(wc3ToHtml(str("COLON_HERO_ATTRIBUTES"))) + `<div class="hud-tooltip-desc hud-tooltip-attrs"><br>${lines.filter(Boolean).map(wc3ToHtml).join("<br>")}</div>`;
  }

  /** Render the active buff / aura / debuff icons on the Status line.
   *
   *  Hovering one tooltips it exactly as the game does — the buff's `Bufftip` as the title
   *  over its `Buffubertip` ("This unit has Bloodlust; its attack rate and movement speed are
   *  increased.") — in the same slab above the command card every other HUD tooltip uses, the
   *  title green for a positive buff and red for a negative one. */
  private renderStatus(buffs: HudSelection["buffs"]): void {
    // The line and its "Status:" lead stand whether or not anything is on it — an own unit,
    // an ally's or an enemy's alike — as the real console's does (the developer's call off
    // 1.30.4; it used to vanish with the last buff).
    this.selStatus.hidden = false;
    for (let i = 0; i < this.selStatusSlots.length; i++) {
      const slot = this.selStatusSlots[i];
      const b = buffs[i];
      if (!b) {
        // A buff that expires under the cursor takes its tooltip with it — the slot is
        // hidden from under the pointer, so no pointerleave is guaranteed to arrive.
        if (this.buffHover === i) {
          this.buffHover = -1;
          this.cmdTooltip.hidden = true;
        }
        slot.hidden = true;
        slot.onpointerenter = null;
        slot.onpointerleave = null;
        continue;
      }
      slot.hidden = false;
      // Always art: a buff the panel has no icon for never reaches this row (rts.ts
      // statusBuffsFor drops it, following the data's own "not visible on the info card").
      const url = this.driver.blpUrl(b.icon);
      slot.style.backgroundImage = url ? `url(${url})` : "";
      slot.title = ""; // the slab below replaces the browser's own tooltip
      slot.onpointerenter = () => {
        this.buffHover = i;
        const desc = b.tip ? `<div class="hud-tooltip-desc">${wc3ToHtml(b.tip)}</div>` : "";
        // The title is GREEN for a positive buff and RED for a negative one — the game's
        // own Status tooltip, read off the 1.30.4 client (Spirit Link / Bloodlust green,
        // Curse / Slow red). The Bufftip carries no colour code; the engine adds it.
        const tone = b.hostile ? "hud-tooltip-buff-negative" : "hud-tooltip-buff-positive";
        // "Level: 2" under it, grey with the number white (COLON_LEVEL_FORMAT carries the
        // white itself), for a buff whose ability has more than one rank — SimBuff.level.
        const word = fdfFormat(this.driver.uiString("COLON_LEVEL_FORMAT", "Level: |CFFFFFFFF%d|R"), b.level);
        const level = b.level > 0 ? `<div class="hud-tooltip-desc hud-tooltip-stats spaced">${wc3ToHtml(word)}</div>` : "";
        this.setTooltip(`<div class="hud-tooltip-title ${tone}">${wc3ToHtml(b.name)}</div>${level}${desc}`);
      };
      slot.onpointerleave = () => {
        this.buffHover = -1;
        this.cmdTooltip.hidden = true;
      };
    }
  }

  private fogImage: ImageData | null = null; // reused fog-of-war mask (mmW × mmH)
  /** paintFog's sample points and the states it last read there — see paintFog. */
  private fogLattice: { key: string; xs: Float64Array; ys: Float64Array; states: Uint8Array } | null = null;
  private mapGlyphs = new Map<string, HTMLImageElement>(); // BLP path → lazy-loaded glyph
  private mapGlyphRims = new Map<string, HTMLCanvasElement>(); // …→ its black silhouette (outline)

  // --- minimap pings (7.24) --------------------------------------------------------
  // PingMinimap / PingMinimapEx: a marker that flashes at a world point for `duration`
  // seconds. WC3 uses one to point at a transmission's speaker (DoTransmissionBasicsXYBJ
  // pings for bj_TRANSMISSION_PING_TIME = 1 s) and every "look here!" a map wants.
  private pings: Array<MinimapPing & { age: number }> = [];

  /** Start a ping. `duration` ≤ 0 is WC3's "use the default", which is 5 seconds. */
  ping(p: MinimapPing): void {
    this.pings.push({ ...p, duration: p.duration > 0 ? p.duration : 5, age: 0 });
  }

  /** Age the live pings; true if any is still up (which forces a minimap redraw). */
  private agePings(dt: number): boolean {
    if (!this.pings.length) return false;
    for (const p of this.pings) p.age += dt;
    this.pings = this.pings.filter((p) => p.age < p.duration);
    return true;
  }

  private drawDots(): void {
    const ctx = this.dotsCanvas.getContext("2d")!;
    // The squares are three or four screen pixels a side, so the canvas has the SCREEN's pixels:
    // drawn at 168 across and stretched, a unit's was a blur between two sizes.
    const k = Math.max(1, (this.minimapCssWidth * (window.devicePixelRatio || 1)) / this.mmW);
    const cw = Math.round(this.mmW * k), ch = Math.round(this.mmH * k);
    if (this.dotsCanvas.width !== cw || this.dotsCanvas.height !== ch) {
      this.dotsCanvas.width = cw;
      this.dotsCanvas.height = ch;
    }
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.clearRect(0, 0, this.mmW + 1, this.mmH + 1);
    const [ox, oy, w, h] = this.driver.mapBounds();
    this.paintBlight();
    // A phone re-reads the veil on every third redraw (~3 Hz; vision itself moves at 10): the whole
    // lattice read and its putImageData were a ~7 ms spike on every redraw a phone made.
    if (!mobilePerf() || this.fogTurn++ % 3 === 0) this.paintFog(this.fogCanvas.getContext("2d")!, ox, oy, w, h); // black/grey fog under the markers (own units always shown)
    // Camp dots and map glyphs ride ON TOP of the fog veil, at full brightness and
    // whatever the fog says — the real client paints them from the opening frame.
    this.drawMapMarkers(ox, oy, w, h);
    // Unit dots last, so a creep's dot sits over whatever it is standing on. Neutral
    // passives are absent from dots() — a glyph, or nothing, marks those.
    const unitPx = Math.max(2, Math.round(UNIT_DOT * k)), housePx = Math.max(3, Math.round(BUILDING_DOT * k));
    const heroModel = this.minimapModel("hero");
    const heroes: Array<{ x: number; y: number; colour: string }> = [];
    for (const dot of this.driver.dots()) {
      const p = this.toMini(dot.x, dot.y, ox, oy, w, h);
      if (!p) continue;
      // The friend-or-foe tone wins over the player colour when there is one: your own units
      // are `FogColorPlayer` white on your own minimap in EVERY mode, and an ally/enemy takes
      // the minimap's own teal/red from mode 2 up. All three are the game's own [FogOfWar]
      // palette, the same section the neutral dot below already comes from.
      const colour =
        dot.tone === "self"
          ? SELF_DOT_COLOR
          : dot.tone === "ally"
            ? ALLY_DOT_COLOR
            : dot.tone === "enemy"
              ? ENEMY_DOT_COLOR
              : dot.owner >= 0
                ? SEAT_COLORS[dot.owner % SEAT_COLORS.length] // a COLOUR by now (RtsController.dotColor)
                : NEUTRAL_DOT_COLOR;
      // A hero is not a dot: it is `MinimapHero`, drawn after every plain dot so an army
      // standing on it cannot bury it.
      if (dot.hero && heroModel) {
        heroes.push({ x: p[0], y: p[1], colour });
        continue;
      }
      ctx.fillStyle = colour;
      const px = dot.building ? housePx : unitPx; // whole pixels, on whole pixels: a hard-edged square
      ctx.fillRect(Math.round(p[0] * k - px / 2) / k, Math.round(p[1] * k - px / 2) / k, px / k, px / k);
    }
    for (const hero of heroes) heroModel!.draw(ctx, hero.x, hero.y, MINIMAP_PX_PER_UNIT * HERO_MARKER_SCALE, "Stand", 0, 0, hero.colour);
    this.drawPings(ctx, ox, oy, w, h); // over everything: a ping is meant to be seen
  }

  /**
   * The minimap's two models (ui/minimapModel.ts), loaded on first use off the paths
   * `UI\war3skins.txt` gives them — `MinimapHero` and `MinimapIndicator`, which name the `.mdl`
   * the World Editor saw; the archives hold the `.mdx`. Null when the install has no such file,
   * and the caller draws its placeholder.
   */
  private minimapModel(kind: "hero" | "ping"): MinimapModel | null {
    const cached = this.minimapModels.get(kind);
    if (cached !== undefined) return cached;
    const path = this.driver.skinPath(kind === "hero" ? "MinimapHero" : "MinimapIndicator").replace(/\.mdl$/i, ".mdx");
    const bytes = /\.mdx$/i.test(path) ? this.driver.modelBytes(path) : null;
    let model: MinimapModel | null = null;
    try {
      // The hero marker's one texture slot is `MinimapHeroTexture` (ui/minimapModel.ts) — read
      // through the driver, which asks the running map's archive before the install.
      const bound = kind === "hero" ? this.driver.skinPath("MinimapHeroTexture") : "";
      model = bytes ? new MinimapModel(bytes, (p) => this.driver.blpCanvas(p), () => (bound ? this.driver.blpCanvas(bound) : null)) : null;
    } catch (err) {
      console.warn(`[OpenWar3] couldn't read ${path}:`, err);
    }
    this.minimapModels.set(kind, model);
    return model;
  }
  private minimapModels = new Map<"hero" | "ping", MinimapModel | null>();
  /** The model a script named for a minimap icon; null when nothing in the map or the install has
   *  it (the `.mdl` a script may write is the `.mdx` the archives hold). */
  private scriptIconModel(path: string): MinimapModel | null {
    const cached = this.scriptIconModels.get(path);
    if (cached !== undefined) return cached;
    let model: MinimapModel | null = null;
    try {
      const bytes = this.driver.modelBytes(path.replace(/\//g, "\\").replace(/\.mdl$/i, ".mdx"));
      model = bytes ? new MinimapModel(bytes, (p) => this.driver.blpCanvas(p)) : null;
    } catch (err) {
      console.warn(`[OpenWar3] couldn't read ${path}:`, err);
    }
    this.scriptIconModels.set(path, model);
    return model;
  }
  private scriptIconModels = new Map<string, MinimapModel | null>();

  /**
   * A ping is `MinimapIndicator` (`UI\Minimap\Minimap-Ping.mdx`) played through: its Birth, its
   * Stand looped for as long as the ping lasts, and its Death over the last of it. The model
   * carries two sets of the three, and which one plays is the ping's kind: a script's plain
   * `PingMinimap` plays the arrows converging on a ring; the LOUDER ping — `PingMinimapEx`'s
   * `extraEffects`, and a player's own alt-click signal, which raises one — plays the
   * "AllyPing" set, the exclamation mark and its wide echo. Tinted in the ping's colour.
   *
   * Without the model (an install that lacks it) the old placeholder stands: a ring that
   * expands and fades once per PING_PULSE, doubled for the louder ping.
   */
  private drawPings(ctx: CanvasRenderingContext2D, ox: number, oy: number, w: number, h: number): void {
    const model = this.minimapModel("ping");
    const PING_PULSE = 0.5; // seconds per expand-and-fade cycle
    const PING_R = 0.06 * MINIMAP_SIZE; // the ring's full radius, in dots-canvas pixels
    for (const p of this.pings) {
      const c = this.toMini(p.x, p.y, ox, oy, w, h);
      if (!c) continue;
      if (model && this.drawPingModel(model, ctx, c, p)) continue;
      const ring = (phase: number): void => {
        const t = ((p.age / PING_PULSE + phase) % 1 + 1) % 1;
        ctx.beginPath();
        ctx.arc(c[0], c[1], PING_R * t, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${p.r}, ${p.g}, ${p.b}, ${1 - t})`;
        ctx.lineWidth = 2;
        ctx.stroke();
      };
      ring(0);
      if (p.extraEffects) ring(0.5);
      ctx.beginPath();
      ctx.arc(c[0], c[1], 2, 0, Math.PI * 2);
      ctx.fillStyle = `rgb(${p.r}, ${p.g}, ${p.b})`;
      ctx.fill();
    }
  }

  /** One ping through the model's Birth → Stand (looped) → Death. False if the model lacks the
   *  sequences, and the placeholder is drawn instead. */
  private drawPingModel(model: MinimapModel, ctx: CanvasRenderingContext2D, at: [number, number], p: MinimapPing & { age: number }): boolean {
    const set = p.extraEffects ? "AllyPing " : "";
    const birth = model.sequence(`${set}Birth`), stand = model.sequence(`${set}Stand`), death = model.sequence(`${set}Death`);
    if (!birth || !stand || !death) return false;
    const ms = p.age * 1000;
    const birthLen = birth.end - birth.start, standLen = Math.max(1, stand.end - stand.start), deathLen = death.end - death.start;
    const colour = `rgb(${p.r}, ${p.g}, ${p.b})`;
    const draw = (seq: string, t: number): void => model.draw(ctx, at[0], at[1], MINIMAP_PX_PER_UNIT, seq, t, ms, colour);
    const dying = p.duration * 1000 - deathLen;
    if (ms >= dying && ms >= birthLen) draw(`${set}Death`, ms - Math.max(dying, birthLen));
    else if (ms < birthLen) draw(`${set}Birth`, ms);
    else draw(`${set}Stand`, (ms - birthLen) % standLen);
    return true;
  }

  /** World point → minimap canvas pixel (north-up), or null if off-map. */
  private toMini(x: number, y: number, ox: number, oy: number, w: number, h: number): [number, number] | null {
    const u = (x - ox) / w, v = 1 - (y - oy) / h;
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    return [u * this.mmW, v * this.mmH];
  }

  /** The map's own markers: creep-camp difficulty dots and the gold-mine / neutral-building
   *  glyphs. They are laid out in ONE pass because they land on top of one another — a camp dot
   *  is a flat ellipse coloured and sized by the camp's combined level exactly as
   *  `UI\MiscData.txt` [Minimap] prescribes (green below level 10, orange to 19, red beyond,
   *  and 1.3× wide from 10 up), and the creeps guarding a gold mine have their centroid ON the
   *  mine, so the camp's dot and the mine's glyph are very nearly concentric.
   *
   *  Two rules keep such a pair readable. A camp and a glyph that TOUCH are both drawn at
   *  `MARKER_CROWD_ALPHA`, so each shows through the other — and only a MIXED pair: two camps
   *  or two glyphs are the same kind of marker twice, where fading both says nothing and only
   *  costs contrast. And the camp dots go on TOP, because a camp dot is a plain disc SMALLER
   *  than a glyph: under the glyph it is covered entirely and 60 % of nothing is still nothing,
   *  while over it the glyph's ring and its rim read around and through the disc.
   *
   *  On a MELEE map the art is our own (ui/minimapMarkers.ts) wherever the map has none, and the
   *  layer is painted at the SCREEN's resolution so a letter can be read; any other map keeps the
   *  game's art at the dots canvas's own. Either way it is repainted only when a marker, its art
   *  or the layer's size has changed. */
  private drawMapMarkers(ox: number, oy: number, w: number, h: number): void {
    const own = this.driver.ownMarkers();
    const scale = own ? Math.max(1, (this.minimapCssWidth * (window.devicePixelRatio || 1)) / this.mmW) : 1;
    const s = MAP_GLYPH * MINIMAP_SIZE; // a stock glyph's side, in the dots canvas's pixel space
    const scripted = this.driver.scriptMinimapIcons();
    type Art = { key: string; sprite: HTMLCanvasElement | null; img?: HTMLImageElement; model?: string };
    type Marker = Art & { x: number; y: number; r: number; color: string; crowded: boolean };
    const camps: Marker[] = [], glyphs: Marker[] = [];
    const campModels = own && CAMP_FILES.some((f) => this.mapShips(f)); // the map's own camp art
    // Toggle Minimap Creep Display hides the camp indicators and nothing else — the glyphs stay.
    for (const camp of this.minimapCreepsShown ? this.driver.creepCamps() : []) {
      const p = this.toMini(camp.x, camp.y, ox, oy, w, h);
      if (!p) continue;
      const { color, scale: wide } = campMarker(camp.level);
      const side = (own ? CAMP_SIDE : CAMP_DOT) * MINIMAP_SIZE * wide;
      const art: Art = { key: `camp${color}${wide}`, sprite: null };
      if (campModels) art.model = wide > 1 ? CAMP_MODELS.large : CAMP_MODELS.small;
      else if (own) art.sprite = this.markerSprites.get(art.key, campSvg(color), side * scale, scale);
      camps.push({ ...art, x: p[0], y: p[1], r: side / 2, color, crowded: false });
    }
    for (const g of this.driver.minimapIcons()) {
      const p = this.toMini(g.x, g.y, ox, oy, w, h);
      if (!p) continue;
      const mine = own ? ownMarker(g, scripted, (path) => this.mapShips(path)) : null;
      if (mine) {
        const side = mine.side * MINIMAP_SIZE;
        const sprite = this.markerSprites.get(mine.key, mine.svg, side * scale, scale);
        if (sprite) glyphs.push({ key: mine.key, sprite, x: p[0], y: p[1], r: side / 2, color: "", crowded: false });
        continue;
      }
      const img = this.mapGlyph(g.icon);
      if (!img?.complete || img.naturalWidth === 0) continue;
      glyphs.push({ key: g.icon, sprite: null, img, x: p[0], y: p[1], r: s / 2, color: "", crowded: false });
    }

    if (own) for (const c of camps) Object.assign(c, campBeside(c, glyphs, this.mmW, this.mmH));

    const width = Math.round(this.mmW * scale), height = Math.round(this.mmH * scale);
    const at = (m: { x: number; y: number }): string => `${m.x.toFixed(2)},${m.y.toFixed(2)}`;
    const key = `${width}x${height};${this.marksReady};` + [
      ...glyphs.map((g) => g.key + at(g)), ...camps.map((c) => c.key + at(c)),
      ...scripted.map((i) => `${i.model}${i.colour}${i.x},${i.y}`), `${ox},${oy},${w},${h}`,
    ].join("|");
    if (key === this.marksKey) return;
    this.marksKey = key;

    // Which markers are crowded: a camp and a glyph touch when the distance between their
    // centres is less than the sum of their radii. Only the mixed pairs are asked.
    // Ours are never faded: a camp has stepped off what it guards instead (`campBeside`).
    for (const c of own ? [] : camps) {
      for (const g of glyphs) {
        const dx = c.x - g.x, dy = c.y - g.y, reach = c.r + g.r;
        if (dx * dx + dy * dy < reach * reach) { c.crowded = true; g.crowded = true; }
      }
    }
    const canvas = this.marksCanvas;
    canvas.width = width; // …which also clears it
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    /** A bitmap of ours goes down pixel for pixel, on whole pixels, so it stays sharp. */
    const blit = (m: Marker, sprite: HTMLCanvasElement): void => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(sprite, Math.round(m.x * scale - sprite.width / 2), Math.round(m.y * scale - sprite.height / 2));
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
    };
    for (const g of glyphs) {
      ctx.globalAlpha = g.crowded ? MARKER_CROWD_ALPHA : 1;
      if (g.sprite) {
        blit(g, g.sprite);
        continue;
      }
      const x = g.x - s / 2, y = g.y - s / 2;
      const rim = this.glyphOutline(g.key, g.img!, s);
      // The rim is the glyph's own silhouette stamped at eight one-pixel offsets — the art is
      // a shape with holes in it, so a box or a circle behind it would not follow the outline.
      for (let dx = -MARKER_OUTLINE; dx <= MARKER_OUTLINE; dx += MARKER_OUTLINE) {
        for (let dy = -MARKER_OUTLINE; dy <= MARKER_OUTLINE; dy += MARKER_OUTLINE) {
          if (dx === 0 && dy === 0) continue;
          ctx.drawImage(rim, x - GLYPH_RIM_PAD + dx, y - GLYPH_RIM_PAD + dy);
        }
      }
      ctx.drawImage(g.img!, x, y, s, s);
    }
    ctx.globalAlpha = 1;
    // The script's own icons go over the stock glyphs: such a map marks a tavern by laying its
    // tankard on top of the house the game draws there.
    for (const i of scripted) {
      const p = this.toMini(i.x, i.y, ox, oy, w, h);
      if (p) this.scriptIconModel(i.model)?.draw(ctx, p[0], p[1], MINIMAP_PX_PER_UNIT, "Stand", 0, 0, i.colour);
    }
    for (const c of camps) {
      ctx.globalAlpha = c.crowded ? MARKER_CROWD_ALPHA : 1;
      const model = c.model ? this.scriptIconModel(c.model) : null;
      if (c.sprite) blit(c, c.sprite);
      else if (model) model.draw(ctx, c.x, c.y, MINIMAP_PX_PER_UNIT, "Stand", 0, 0, c.color);
      else if (!own || campModels) {
        ctx.beginPath();
        ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
        ctx.fillStyle = c.color;
        ctx.fill();
        ctx.lineWidth = MARKER_OUTLINE;
        ctx.strokeStyle = "#000";
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  /** `driver.mapShips`, remembered: the archive is searched once per file and match. */
  private mapShips(path: string): boolean {
    let ships = this.shipped.get(path);
    if (ships === undefined) this.shipped.set(path, (ships = this.driver.mapShips(path)));
    return ships;
  }
  private readonly shipped = new Map<string, boolean>();

  /** A glyph's black silhouette, cached per icon path: the art drawn into an offscreen canvas
   *  and then filled black through `source-in`, which keeps the art's own alpha shape. Padded
   *  by `GLYPH_RIM_PAD` so the offset stamps above have room and nothing is clipped. */
  private glyphOutline(icon: string, img: HTMLImageElement, s: number): HTMLCanvasElement {
    const cached = this.mapGlyphRims.get(icon);
    if (cached) return cached;
    const side = Math.ceil(s) + GLYPH_RIM_PAD * 2;
    const c = document.createElement("canvas");
    c.width = side;
    c.height = side;
    const g = c.getContext("2d")!;
    g.drawImage(img, GLYPH_RIM_PAD, GLYPH_RIM_PAD, s, s);
    g.globalCompositeOperation = "source-in";
    g.fillStyle = "#000";
    g.fillRect(0, 0, side, side);
    this.mapGlyphRims.set(icon, c);
    return c;
  }

  /** Lazily fetch + cache a minimap glyph as a drawable image. */
  private mapGlyph(path: string): HTMLImageElement | null {
    const cached = this.mapGlyphs.get(path);
    if (cached) return cached;
    const url = this.driver.blpUrl(path);
    if (!url) return null; // asset missing — retry next frame, the archive may still be mounting
    const img = new Image();
    img.src = url;
    this.mapGlyphs.set(path, img);
    return img;
  }

  /**
   * Repaint the blight layer when the terrain's blight has moved (MinimapBlight).
   *
   * One pixel per TILE, its alpha the share of the tile's four corners that are blighted, and
   * the canvas stretched over the map by CSS with smoothing ON — so the browser's own bilinear
   * filter feathers the edge across a tile exactly as the ground shader blends a blighted corner
   * into its neighbours, and a pixel centre lands on a tile centre with no half-cell drift.
   * Hidden with the terrain picture (Alt-T), because blight is a fact about the terrain.
   */
  private paintBlight(): void {
    const c = this.blightCanvas;
    if (!c) return;
    const b = this.driver.minimapBlight?.() ?? null;
    if (!b || !this.minimapTerrainShown) {
      c.hidden = true;
      this.blightVersion = -1;
      return;
    }
    if (b.version === this.blightVersion) return;
    this.blightVersion = b.version;
    // Only the tiles the picture covers (the playable area), clipped to the lattice.
    const x0 = Math.max(0, b.tileX), y0 = Math.max(0, b.tileY);
    const tw = Math.min(b.columns - 1 - x0, b.tileCols), th = Math.min(b.rows - 1 - y0, b.tileRows);
    if (tw <= 0 || th <= 0) {
      c.hidden = true;
      return;
    }
    if (c.width !== tw || c.height !== th) {
      c.width = tw;
      c.height = th;
    }
    const ctx = c.getContext("2d")!;
    const img = ctx.createImageData(tw, th);
    const px = img.data, k = b.corners, [r, g, bl] = b.color;
    let any = false;
    for (let ty = 0; ty < th; ty++) {
      // Canvas rows run north → south; the lattice's run south → north (the minimap is north-up).
      const row = y0 + th - 1 - ty;
      for (let tx = 0; tx < tw; tx++) {
        const i = row * b.columns + x0 + tx;
        const n = k[i] + k[i + 1] + k[i + b.columns] + k[i + b.columns + 1];
        if (!n) continue;
        any = true;
        const o = (ty * tw + tx) * 4;
        px[o] = r;
        px[o + 1] = g;
        px[o + 2] = bl;
        px[o + 3] = (n * 255) >> 2;
      }
    }
    ctx.putImageData(img, 0, 0);
    c.hidden = !any;
  }
  private blightCanvas: HTMLCanvasElement | null = null;
  /** The `MinimapBlight.version` the layer was last painted at; -1 forces a repaint. */
  private blightVersion = -1;

  private fogTurn = 0; // a phone's minimap redraws since the veil was last re-read

  /** Paint the fog-of-war mask onto the minimap: unexplored is opaque black (hiding
   *  the terrain image behind), explored is a translucent grey veil (terrain shown,
   *  dimmed), and currently-visible is left clear. Written straight into an ImageData
   *  so it costs one putImageData per redraw (throttled to DOTS_PERIOD). */
  private paintFog(ctx: CanvasRenderingContext2D, ox: number, oy: number, w: number, h: number): void {
    const img = (this.fogImage ??= ctx.createImageData(this.mmW, this.mmH));
    const px = img.data;
    if (MinimapFogGrid.enabled && this.driver.fogStates) {
      // The whole lattice in one ask (HudDriver.fogStates), at the very points the loop below
      // samples — each pixel's world point is a fact about the map and the minimap's size, so
      // it is worked out once per shape rather than per pixel per redraw.
      const key = `${ox},${oy},${w},${h},${this.mmW},${this.mmH}`;
      let g = this.fogLattice;
      if (!g || g.key !== key) {
        const xs = new Float64Array(this.mmW), ys = new Float64Array(this.mmH);
        for (let x = 0; x < this.mmW; x++) xs[x] = ox + (x / this.mmW) * w;
        for (let py = 0; py < this.mmH; py++) ys[py] = oy + (1 - py / this.mmH) * h; // minimap is north-up (v inverted)
        g = this.fogLattice = { key, xs, ys, states: new Uint8Array(this.mmW * this.mmH) };
      }
      this.driver.fogStates(g.xs, g.ys, g.states);
      const states = g.states;
      for (let i = 0, n = states.length; i < n; i++) {
        const state = states[i];
        px[i * 4 + 3] = state === 0 ? 255 : state === 1 ? 140 : 0; // black / grey veil / clear
      }
      ctx.putImageData(img, 0, 0);
      return;
    }
    for (let py = 0; py < this.mmH; py++) {
      const wy = oy + (1 - py / this.mmH) * h; // minimap is north-up (v inverted)
      for (let x = 0; x < this.mmW; x++) {
        const wx = ox + (x / this.mmW) * w;
        const state = this.driver.fogAt(wx, wy);
        const a = state === 0 ? 255 : state === 1 ? 140 : 0; // black / grey veil / clear
        px[(py * this.mmW + x) * 4 + 3] = a; // RGB stay 0 → the veil is black
      }
    }
    ctx.putImageData(img, 0, 0);
  }
}

interface StatBlock { row: HTMLDivElement; icon: HTMLDivElement; level: HTMLDivElement; label: HTMLDivElement; value: HTMLDivElement; }

/** A stat block: [icon] then "Label:" over the value line (WC3 info panel). The label is
 *  worded by the HUD's refreshPanelLabels, off the game's own string table. */
function makeStatBlock(): StatBlock {
  const row = document.createElement("div");
  row.className = "hud-stat-block";
  const icon = document.createElement("div");
  icon.className = "hud-stat-icon";
  // The upgrade level, printed INSIDE the icon's own bottom-right box — the art carries an
  // empty recess there and the game fills it with a number (`IconValue1..4`, anchored CENTER
  // on the icon's BOTTOMRIGHT in `InfoPanelUnitDetail.fdf`, white and centred per
  // InfoPanelAttributeTextTemplate). It is a child of the icon so it rides any resize of it.
  const level = document.createElement("div");
  level.className = "hud-stat-level";
  icon.appendChild(level);
  const text = document.createElement("div");
  text.className = "hud-stat-text";
  const lab = document.createElement("div");
  lab.className = "hud-stat-label";
  const value = document.createElement("div");
  value.className = "hud-stat-value";
  text.append(lab, value);
  row.append(icon, text);
  return { row, icon, level, label: lab, value };
}
type StatTip = "attack" | "armor" | "attributes" | "rank";

/** The `InfoPanelStrings.fdf` suffix for each attack type (`DAMAGE_*`, `DAMAGETIP_*`). There is
 *  no SPELLS row in the file, so Spells reads as Magic — the same stand-in the icon makes. */
const ATTACK_STRING_KEY: Partial<Record<AttackType, string>> = {
  [AttackType.Normal]: "NORMAL",
  [AttackType.Pierce]: "PIERCE",
  [AttackType.Siege]: "SIEGE",
  [AttackType.Magic]: "MAGIC",
  [AttackType.Chaos]: "CHAOS",
  [AttackType.Hero]: "HERO",
  [AttackType.Spells]: "MAGIC",
};
/** …and for each armour type (`ARMOR_*`, `ARMORTIP_*`). The file's names are the SLK's
 *  (`SMALL`, `LARGE`, `FORT`); only the words inside them are the renamed ones. */
const ARMOR_STRING_KEY: Partial<Record<ArmorType, string>> = {
  [ArmorType.None]: "NONE",
  [ArmorType.Small]: "SMALL",
  [ArmorType.Medium]: "MEDIUM",
  [ArmorType.Large]: "LARGE",
  [ArmorType.Fort]: "FORT",
  [ArmorType.Normal]: "NORMAL",
  [ArmorType.Hero]: "HERO",
  [ArmorType.Divine]: "DIVINE",
};

/** Fill a printf-style game string's `%d` / `%s` slots in order ("%s - Level %d"). */
function fdfFormat(template: string, ...args: Array<string | number>): string {
  let i = 0;
  return template.replace(/%[ds]/g, () => String(args[i++] ?? ""));
}

// A bonus span from buffs/auras/items: green "+N" when positive, red "-N" when
// negative (WC3 shows debuffed stats in red), empty when there's none.
function bonusHtml(bonus: number): string {
  if (bonus > 0) return ` <span class="stat-bonus">+${bonus}</span>`;
  if (bonus < 0) return ` <span class="stat-penalty">${bonus}</span>`; // `bonus` already carries the minus
  return "";
}
// An attribute block: a gold "Strength:" with the white value "34 +9" UNDER it, the item
// contribution as a green "+N" (red "-N" if the total is negative). Label over value is the
// same shape the Damage and Armor blocks use, so the panel's two columns read alike rather
// than one running its label and value together on a line. All three are identical; the
// primary attribute is named by the ICON beside them, not by the text.
/** `label` is the game's own string, colon included (COLON_STRENGTH "Strength:"). */
function attrLineHtml(label: string, value: number, bonus: number): string {
  return `<span class="hud-attr-line"><span class="attr-name">${wc3ToHtml(label)}</span><span class="attr-value">${value}${bonusHtml(bonus)}</span></span>`;
}

// WC3 infocard type icons (real BLPs under UI\Widgets\Console\Human\). Attack/
// armor types map onto the melee/piercing/… and small/medium/… icon set.
// Info-card art suffixes for each attack/armor type. WC3 ships one icon fewer than
// there are types on each side (UI\Widgets\Console\Human): the Spells attack reuses
// the Magic art, and Normal armour has no icon at all — no stock unit carries it. A
// weaponless unit, or one with no defType, falls back to melee / unarmored.
const ATTACK_ICON: Partial<Record<AttackType, string>> = {
  [AttackType.Normal]: "melee",
  [AttackType.Pierce]: "piercing",
  [AttackType.Siege]: "siege",
  [AttackType.Magic]: "magic",
  [AttackType.Chaos]: "chaos",
  [AttackType.Hero]: "hero",
  [AttackType.Spells]: "magic",
};
const ARMOR_ICON: Partial<Record<ArmorType, string>> = {
  [ArmorType.Small]: "small",
  [ArmorType.Medium]: "medium",
  [ArmorType.Large]: "large",
  [ArmorType.Fort]: "fortified",
  [ArmorType.Hero]: "hero",
  [ArmorType.Divine]: "divine",
  [ArmorType.None]: "unarmored",
};
/** The armour icons that have no `neutral-` twin in the archive.
 *
 *  `hero` needs none: it is the ONE armour icon Blizzard drew without a corner box in the
 *  first place, which is the art itself saying that a hero's armour has no upgrade level to
 *  print — a hero is touched by no `class = armor` research. That absence is the reason the
 *  boxless-twin argument holds; every other armour icon carries the box AND ships a twin.
 *  `divine` carries a box and has no twin, so it falls back to its own art rather than to a
 *  file that is not in the archive. */
const NO_BOXLESS_ARMOR_TWIN = new Set(["hero", "divine"]);

/** An info-card icon path.
 *
 *  `boxless` picks the art with no corner recess — the parallel `infocard-neutral-*` set,
 *  which is pixel-for-pixel the same icon minus the box the upgrade level is printed in. WC3
 *  ships it for the case where there is no level to report, exactly as it ships a `DIS*` twin
 *  rather than desaturating a live icon. Ask for it whenever nothing will be written in the
 *  box, or the panel shows an empty recess where a number ought to be. */
function infocard(kind: "attack", type: AttackType, boxless?: boolean): string;
function infocard(kind: "armor", type: ArmorType, boxless?: boolean): string;
function infocard(kind: "attack" | "armor", type: AttackType | ArmorType, boxless = false): string {
  const suffix =
    kind === "attack"
      ? (ATTACK_ICON[type as AttackType] ?? "melee")
      : (ARMOR_ICON[type as ArmorType] ?? "unarmored");
  const twin = boxless && !(kind === "armor" && NO_BOXLESS_ARMOR_TWIN.has(suffix));
  return `UI\\Widgets\\Console\\Human\\infocard-${twin ? "neutral-" : ""}${kind}-${suffix}.blp`;
}
function attrIcon(kind: "str" | "agi" | "int"): string {
  return `UI\\Widgets\\Console\\Human\\infocard-heroattributes-${kind}.blp`;
}

/** The console button currently held down, if any. Kept here rather than as per-element
 *  state so that a card rebuild mid-hold (onPress is re-bound every time the command list
 *  changes) can't lose track of the press. */
let pressedEl: HTMLElement | null = null;
/** Which mouse button began that press — 0 (left) or 2 (right). Only the button that started
 *  it can finish it: with both down, letting go of one must not fire the other's meaning. */
let pressedButton = 0;

/** Watch for the release that ENDS a console-button press, for the length of one console.
 *
 *  A release (or a cancelled pointer — a touch turning into a scroll, the window losing
 *  focus) that didn't land on the held button drops the press. The button's own handler runs
 *  first, at the target, so by the time these fire a confirmed press has already cleared
 *  itself. They hang on `window`, which outlives the match, so this hands back the detacher
 *  rather than registering once and forever: a dead console must not still be reading the
 *  page's pointer events, and `pressedEl` must not keep a button of it alive. */
function watchPress(): () => void {
  const drop = (): void => setPressed(null);
  window.addEventListener("pointerup", drop);
  window.addEventListener("pointercancel", drop);
  return () => {
    window.removeEventListener("pointerup", drop);
    window.removeEventListener("pointercancel", drop);
    setPressed(null);
  };
}

/** `sink`: show the press. One that would do nothing is still tracked, but the button stays put. */
function setPressed(el: HTMLElement | null, sink = true): void {
  if (pressedEl === el) return;
  pressedEl?.classList.remove("pressed");
  pressedEl = el;
  if (sink) pressedEl?.classList.add("pressed");
}

/** Bind a console button to fire on RELEASE over the button, with the press itself
 *  only sinking the icon (see `.pressed` in style.css). We don't use a DOM `click`:
 *  that needs the press AND the release on the same element, so a fast click that
 *  drifts a pixel onto the frame art beside the button is swallowed — half of issue
 *  #44 — whereas here the press is ours the moment it lands and only the release
 *  point is checked. Let go anywhere else and the press is abandoned (the standard
 *  way to back out of a misclick), which `watchPress` above handles.
 *  preventDefault keeps the press from focusing the button, so a later Space/Enter
 *  can't re-fire it. Pass null to unbind a slot.
 *
 *  `alt` is the RIGHT button's meaning, and it is a press in exactly the same sense: an
 *  autocast button sinks under a right-press and flips on the release, so the toggle can be
 *  backed out of by sliding off it, just like an order. It used to hang off `contextmenu`
 *  instead, which is neither — the browser fires that at the press (and on some platforms at
 *  the release), so the flip happened at whichever end of the click the platform chose and
 *  the button never moved. The menu itself is still suppressed at the call site; that is all
 *  `contextmenu` is for.
 *
 *  `sinks` is asked at each press whether the button should move under it (absent = always). */
function onPress(
  el: HTMLElement,
  fn: ((e: PointerEvent) => void) | null,
  alt: ((e: PointerEvent) => void) | null = null,
  down: (() => void) | null = null,
  sinks: ((button: number) => boolean) | null = null,
): void {
  if (!fn && !alt) {
    el.onpointerup = null;
    if (pressedEl === el) setPressed(null); // the slot's command went away mid-hold
    // An inert button takes no press, but may still answer one (`down` — the command card's click).
    el.onpointerdown = down ? (e) => { if (e.button === 0) down(); } : null;
    return;
  }
  const forButton = (b: number): ((e: PointerEvent) => void) | null => (b === 0 ? fn : b === 2 ? alt : null);
  el.onpointerdown = (e) => {
    if (e.button === 0 || forButton(e.button)) down?.();
    if (!forButton(e.button)) return; // a button with no meaning here takes no press
    e.preventDefault();
    pressedButton = e.button;
    setPressed(el, !sinks || sinks(e.button));
  };
  el.onpointerup = (e) => {
    // Released on a button we never pressed, or with the other mouse button.
    if (pressedEl !== el || e.button !== pressedButton) return;
    e.preventDefault();
    setPressed(null);
    forButton(e.button)?.(e);
  };
}

/**
 * A command button's tooltip title under GRID hotkeys (issue #142).
 *
 * The legacy title gilds the button's key INSIDE its name, because that is where the key came
 * from — the ability's `Hotkey` column is a letter of the word ("|cffffcc00M|rove"). A grid key
 * is a fact about the card's SHAPE and is nowhere in the name, so the gilding is stripped (it
 * would now point at a key that does nothing) and the real key is printed after it, in the
 * parentheses and the gold the game's own ITEM_NAME_HOTKEY uses for exactly this.
 *
 * Colour codes are stripped from the WHOLE title rather than just the first pair: a Tip string
 * is one line with one highlight in it, and a map that coloured more of its own is still saying
 * "this letter" with all of it.
 */
/**
 * The key a command button's corner box prints — whatever the active scheme presses it with.
 * Under GRID that is the slot's letter; under legacy and custom it is the button's own
 * `hotkey`, which for the engine's Cancel is a NAMED key (`Hotkey=27`, VK_ESCAPE —
 * data/commandStrings.ts) and is shortened to what a keycap says.
 */
/** The key printed on pocket `i`: the grid's letter, or the keypad's digit, or the player's own. */
function pocketKey(i: number): string {
  if (gridHotkeys()) return gridInventoryKey(i);
  const own = generalBindings()?.get(`pocket${i}`);
  return own ? chordLabel(own).replace(/^Num (?=\d)/, "") : String(INVENTORY_NUMPAD[i]);
}

function printedKey(c: CommandButton): string {
  if (gridHotkeys()) return gridCommandKey(c.row, c.col);
  const k = c.hotkey;
  if (!k || k === " ") return "";
  return KEYCAP[k] ?? (k.length === 1 ? k.toUpperCase() : k);
}

const KEYCAP: Record<string, string> = {
  Escape: "Esc", Backspace: "Bksp", Enter: "Ent", Delete: "Del",
  ArrowLeft: "\u2190", ArrowUp: "\u2191", ArrowRight: "\u2192", ArrowDown: "\u2193",
};

function gridTitle(c: CommandButton): string {
  const raw = c.tip || (c.id.startsWith("build:") ? `Build ${c.name}` : c.name);
  const plain = raw.replace(/\|[cC][0-9a-fA-F]{8}/g, "").replace(/\|[rR]/g, "");
  const key = gridCommandKey(c.row, c.col);
  return wc3ToHtml(key ? `${plain} (|cfffed312${key}|r)` : plain);
}

// Highlight the hotkey letter (first occurrence, case-insensitive) in gold inside
// the title, e.g. "Build <b>A</b>ltar of Kings" — the WC3 tooltip convention. Only
// needed for the buttons with no game `Tip` string behind them; a real Tip already
// carries `|cffffcc00`…`|r` around the letter.
function highlightHotkey(name: string, hotkey: string): string {
  // A name that carries its own markup is drawn AS the map wrote it — its colour is the
  // stronger signal than our hotkey bolding, and the two cannot be composed without mapping
  // offsets through the codes.
  if (/\|[cCrRnN]/.test(name)) return wc3ToHtml(name);
  if (!hotkey || hotkey.length !== 1) return escapeHtml(name);
  const idx = name.toUpperCase().indexOf(hotkey.toUpperCase());
  if (idx < 0) return escapeHtml(name);
  return escapeHtml(name.slice(0, idx)) + `<b>${escapeHtml(name[idx])}</b>` + escapeHtml(name.slice(idx + 1));
}

/** The fields of a command button that its DRAWING reads (refreshCommandCard) — kept per slot
 *  so the next frame's card can be compared without joining every Ubertip into a key (#391).
 *  `desc` is in it because a button keeps every other property while its "Requires:" line
 *  shrinks, and `icon` because a map can re-art an ability under an unchanged id. */
type CardFace = Pick<CommandButton, "id" | "row" | "col" | "hotkey" | "disabled" | "active" | "name" | "desc" | "icon">
  & { cantAfford: boolean; noPatron: boolean; noMana: boolean; modal: boolean; count: number; tip: string };

function cardFace(c: CommandButton): CardFace {
  return {
    id: c.id, row: c.row, col: c.col, hotkey: c.hotkey, disabled: c.disabled, active: c.active,
    name: c.name, desc: c.desc, icon: c.icon,
    cantAfford: !!c.cantAfford, noPatron: !!c.noPatron, noMana: !!c.noMana, modal: !!c.modal, count: c.count ?? 0, tip: c.tip ?? "",
  };
}

function sameCard(shown: readonly CardFace[], cmds: readonly CommandButton[]): boolean {
  if (shown.length !== cmds.length) return false;
  for (let i = 0; i < cmds.length; i++) {
    const a = shown[i];
    const c = cmds[i];
    if (
      a.id !== c.id || a.row !== c.row || a.col !== c.col || a.hotkey !== c.hotkey || a.disabled !== c.disabled
      || a.active !== c.active || a.cantAfford !== !!c.cantAfford || a.noPatron !== !!c.noPatron || a.noMana !== !!c.noMana || a.modal !== !!c.modal
      || a.count !== (c.count ?? 0) || a.name !== c.name || a.tip !== (c.tip ?? "") || a.desc !== c.desc || a.icon !== c.icon
    ) return false;
  }
  return true;
}
