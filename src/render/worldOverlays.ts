import { worldLayer } from "../ui/stage";
import { wc3ToHtml } from "../ui/wc3Text";
import type { Options } from "../data/options";
import { cooldownSweep } from "../ui/cooldownSweep";
import { BarGl } from "./barGl";
import { perfFlag } from "./mobilePerf";

// The floating world overlays: a status bar above every visible unit, and the hover
// slab under the cursor. Both are DOM, both live in the world layer (ui/stage.ts),
// and both are pure CLIENT (docs/multiplayer.md Phase B) — one machine's screen,
// never game state.
//
// This owns the DOM and the projection only. WHICH units get a bar, and WHAT the
// hover slab says, are questions about the world and about who is looking, so they
// stay with the controller and arrive here as plain data.

/** One line of a hover tooltip: its text and the colour WC3 draws it in. */
export interface HoverLine {
  text: string;
  color: string;
}

/**
 * One learned spell in the row floated over an ALLIED hero's health bar.
 *
 * Why it can't be cast right now is drawn exactly as the command card draws it, because they
 * are the same two facts and the player already reads them there (ui/hud.ts):
 *
 *  • **On cooldown** → the clockwise dark wedge over the art, with the seconds left printed
 *    in it. Not a greyed twin: the sweep is the one that says *how long*.
 *  • **Short of mana** → the deep blue wash, the art multiplied by (0.3, 0.5, 1.0) — the tint
 *    the engine itself uses (`CommandCardIcon.setColor` when `unit.getMana() < manaCost`).
 *
 * The icon is always the LIVE art, then, and the two states are drawn OVER it.
 */
export interface BarAbility {
  icon: string | null; // decoded icon URL (the live art — never the greyed twin)
  level: number; // current rank — the pips (three at most)
  cooldownLeft: number; // seconds remaining (0 = ready) — the number printed in the sweep
  cooldownFrac: number; // remaining fraction 0..1 — how much of the wedge is still dark
  noMana: boolean; // its caster cannot pay this rank's cost — the blue wash
}

/** One unit's status bar, as the controller sees it: where it floats in the world
 *  and what the bars read. Presentation (tint, width, the level badge) is decided
 *  here, from these numbers. */
export interface BarSpec {
  x: number;
  y: number;
  z: number; // the unit's drawn base — for air units, their altitude
  /** How far above `z` the bar floats, in world units: the top of the model's extents for the
   *  Stand sequence, one height whatever it plays (render/modelExtents.ts). 0 → unknown, and the bar is lifted off the
   *  selection radius instead. */
  top?: number;
  selRadius: number; // world-space selection radius; the fallback float height
  /** UnitUI `scale` (Selection Scale) — sets the bar's LENGTH (see syncBars). */
  selScale?: number;
  hpFrac: number; // 0..1
  /** false → the HEALTH bar is not drawn: "Bars Visibility: Only damaged or missing mana" over
   *  a body at full health that has spent mana (issue #401). Its PLACE is kept (it is made
   *  invisible, not removed), so the mana bar under it never moves: when the body is then hurt
   *  the health bar appears ABOVE the mana bar rather than pushing it down. */
  hpShown: boolean;
  manaFrac: number | null; // null → no mana bar (the unit has no mana pool)
  /** false → the mana bar is not drawn but keeps its place, exactly as `hpShown` (a body that
   *  has lost health but not spent mana, under "Only damaged or missing mana"). */
  manaShown: boolean;
  level: number | null; // null → no hero level badge
  isHero: boolean; // heroes get a wider bar
  /** Occupancy of a building/transport that holds units — the segmented bar WC3 floats under
   *  the health bar of an Orc Burrow with peons in it or an Entangled Gold Mine with wisps in
   *  it. `slots` is the cargo hold's own capacity (5 for the mine, 4 for a burrow), so the
   *  bar has as many divisions as the thing has room for. null → nothing aboard, no bar. */
  garrison: { filled: number; slots: number } | null;
  /** The player-colour SLOT this unit's body is wearing right now — `RtsController.unitColor`,
   *  so the Ally Color Mode is already folded in and a bar re-colours with the unit it floats
   *  over. **A NEGATIVE is a NEUTRAL**, which is not a slot at all: -1 is Neutral Hostile (a
   *  creep) and -2 is Neutral Passive (a shop, a tavern, a critter). Both wear the same black
   *  swatch (render/teamColor.ts `neutralTeamColor`) and a black bar reads as an empty one, so
   *  each is given a colour of its own here. Only the "Team Colored" style looks at this. */
  colorSlot: number;
  /** An ALLIED hero's learned spells, in the order the hero carries them — the discreet row
   *  of small icons floated over the bar so you can read what your teammate has to hand.
   *  null for everything else: your own hero's spells are already on your command card, and
   *  an enemy's are not yours to read (rts.ts allyAbilityRow). */
  abilities: readonly BarAbility[] | null;
  /** One short string that changes exactly when that row's STRUCTURE must — the ability, its
   *  rank and whether its caster can pay for it, per entry. Built where the row is, out of
   *  ability IDS: the icons themselves are multi-kilobyte data URLs, and joining those every
   *  frame to notice that nothing had changed would cost more than the row does.
   *
   *  The COOLDOWN is deliberately not in it. A sweep moves every frame by definition, so it is
   *  drawn by its own per-frame pass (as the command card's is — `updateCooldownOverlays`),
   *  and folding it in here would rebuild the row's icons sixty times a second. */
  abilitySig: string;
}

/**
 * The worker count floated over a gold mine — `3/5` over a classic mine and over a crewed
 * Entangled or Haunted Gold Mine alike — as the controller has already read it for the local
 * side (rts.ts updateMineCrews, off `SimWorld.mineCrewFor` or the payload's `MineSnapshot.crew`).
 * WHOSE workers count and whether there are eyes on the mine are decided there; this is only
 * where it floats and what it says.
 */
export interface CrewLabelSpec {
  x: number;
  y: number;
  z: number;
  radius: number; // the mine's world radius — sets how far up its body the label sits
  text: string;
  /** The crew is at its cap (`5/5`). The game prints a full crew in GOLD and a short one in
   *  white — the one glance that says "this mine is saturated, send the next worker to the
   *  trees" — so the label carries the fact and the stylesheet carries the colour. */
  full: boolean;
  /** More workers on it than it can take (`8/5`): the COUNT is printed red, the cap keeps the
   *  full crew's colour. Ours — the game prints no such warning — and it says the same thing
   *  the line of waiting Peasants does: the extra ones are earning nothing here. */
  over?: boolean;
}

/**
 * Voice Control's name tag over a unit or building of ours — "Fiend 4", "Farm 2", "Altar of
 * Darkness" — so a body can be SAID ("select fiend 4"). Ours: the game names nothing over a unit.
 * The numbering is game/voiceLabels.ts's; this is only where the tag floats.
 */
export interface VoiceLabelSpec {
  x: number;
  y: number;
  z: number;
  selRadius: number; // as a bar's: the tag rides just above where the unit's bar floats
  /** As `BarSpec.top`. */
  top?: number;
  name: string;
  /** The label number, or null when it is the only one of its kind. */
  n: number | null;
  /** Is it selected — drawn brighter, so the player sees which "Fiend 4" they now hold. */
  selected: boolean;
}

/** Where the hover slab floats and what it says. */
export interface HoverTip {
  x: number;
  y: number;
  z: number;
  radius: number;
  /** As `BarSpec.top`: where the unit's bar floats, which the slab sits just above. */
  top?: number;
  lines: HoverLine[];
}

/** The projection surface. `RtsHost` satisfies this structurally. */
export interface OverlayHost {
  readonly canvas: HTMLCanvasElement;
  readonly camera: {
    worldToScreen(out: Float32Array, v: Float32Array, viewport: Float32Array): Float32Array;
  };
  viewport(): Float32Array;
  /** The point the camera looks at (MapViewerScene.target) — where the bars' scale is measured. */
  focus?(): ArrayLike<number> | null;
  /** One player-colour SLOT as a CSS colour — `render/teamColor.ts`'s `teamColorCss`, which
   *  reads the install's own `TeamColorNN.blp`. Handed in rather than reached for, because a
   *  swatch is a VFS read and neither this module nor the controller opens the archives; null
   *  (or absent) when there is nothing mounted to read, and a team-coloured bar then falls
   *  back to the ordinary green→red one rather than inventing a palette. */
  teamColorCss?(slot: number): string | null;
}

// ---------------------------------------------------------------------------
// The Gameplay panel's two health-bar rows (issue #141)
// ---------------------------------------------------------------------------
//
// The Options screen's model is src/data/options.ts; what its rows MEAN lives with the thing
// they describe, the way the Video panel's do in render/videoQuality.ts. These two describe
// the bars in this file, so they live here.
//
//   "Bars Visibility:"         WHICH bodies float a bar (issue #401). It replaced the
//                              game's "Always show Health Bars" checkbox, whose two states are
//                              its `always` and `off`, and whose GlobalStrings entry documents
//                              ALT: HEALTH_BARS_INFO "This option will always show unit and
//                              building health bars. While this option is enabled, holding
//                              down the ALT key will temporarily hide these health bars."
//                              So ALT is not a second switch — it INVERTS the row for as long
//                              as it is held (RtsController). The third value, `damaged`, is
//                              ours: a health bar only over a body that has lost health and a
//                              mana bar only over one that has spent mana, each on its own
//                              (a hero's whole panel when either). ALT hides every bar under it.
//   "Healthbars:"              Default, or Team Colored (a row of ours — see the option table).
//
// Read live, per frame, so a change on the screen is on the field the moment it is made.

/** How the floating bar is coloured — `healthBarStyle`'s two values. */
export type HealthBarStyle = "default" | "team";

/** Which bodies float a bar — `barsVisibility`'s three values. */
export type BarsVisibility = "off" | "always" | "damaged";

let barsVisibility: BarsVisibility = "always";
let barStyle: HealthBarStyle = "default";
let heroPanels = true;

/** Push the Gameplay panel's health-bar rows onto the overlays. Called at boot with the
 *  committed options and again by the Options screen on every change, exactly as
 *  `applyVideoOptions` is. */
export function applyHealthBarOptions(opts: Options): void {
  const v = opts.barsVisibility;
  barsVisibility = v === "off" || v === "damaged" ? v : "always";
  barStyle = opts.healthBarStyle === "team" ? "team" : "default";
  heroPanels = opts.heroStatusBars !== false;
  // The DOM half of the plain look (the stacked tracks, style.css) is one class on the root
  // rather than a per-bar write, so a change on the Options screen lands on every bar at once.
  if (typeof document !== "undefined") document.documentElement.classList.toggle("plain-statbars", !heroPanels);
}

/** "Use special hero status bars" (PR #488). ON: a hero floats the framed panel — level square,
 *  gold frame, fuller tracks — and an ordinary caster's mana bar sits a small gap under its
 *  health. OFF: every unit, heroes included, wears the same plain bar with its tracks stacked
 *  flush, and "Only damaged or missing mana" answers bar by bar for heroes too. */
export function heroStatusBars(): boolean {
  return heroPanels;
}

/** "Bars Visibility:" — which bodies are to carry a bar. (ALT inverts it; the controller owns
 *  the key, because it is the one that knows what the cursor is over.) */
export function healthBarsVisibility(): BarsVisibility {
  return barsVisibility;
}

/** Which of the two colourings the bars wear. */
export function healthBarStyle(): HealthBarStyle {
  return barStyle;
}

/**
 * What a NEUTRAL's bar is painted in under the Team Colored style.
 *
 * A neutral has no player colour to wear: both neutrals reach the renderer as owner -1 and the
 * swatch behind that owner is the palette's BLACK one (render/teamColor.ts `neutralTeamColor`),
 * which inside a black frame is an empty bar. So these are colours rather than swatches.
 *
 * There are TWO of them, because the engine seats two neutral players and they are not the
 * same side: Neutral Hostile (PLAYER_NEUTRAL_AGGRESSIVE, the creeps) wears the red issue #141
 * names — Reforged's own creep bar — and Neutral Passive (PLAYER_NEUTRAL_PASSIVE, the shops,
 * taverns, fountains and critters) wears the olive of Reforged's. `BarSpec.colorSlot` carries
 * the two apart as -1 and -2, since neither is a palette slot.
 */
const CREEP_BAR_COLOR = "#974b58";
const PASSIVE_BAR_COLOR = "#656b0c";

const MIN_RING_PX = 12; // don't let rings vanish when zoomed far out
const HOVER_OVER_BAR = 14; // px from a bar's middle to the hover slab's foot (half a hero panel and a gap)
const PPU_PROBE = 100; // world units — the step `project` measures a screen scale over
/** The GL bars' fill tints — ui/hud.ts STATBAR_TINT, the colours the DOM slabs are baked in. */
const GREEN_RGB: [number, number, number] = [0, 1, 0];
const YELLOW_RGB: [number, number, number] = [1, 1, 0];
const RED_RGB: [number, number, number] = [1, 0, 0];
/** …and the mana fill's measured rows, top to bottom (ui/hud.ts MANA_ROWS.mana), 0..1. */
const MANA_ROWS_RGB: ReadonlyArray<[number, number, number]> = [
  [49 / 255, 157 / 255, 205 / 255], [0, 137 / 255, 210 / 255], [0, 139 / 255, 202 / 255], [25 / 255, 130 / 255, 174 / 255],
];
/** How far up a gold mine's body its worker count sits, in the mine's own foreshortened
 *  radii: a little above the centre of the pit, where the game prints it (syncCrewLabels). */
const CREW_LABEL_LIFT = 0.45;

// The bar's shape, measured off the real client.
//
// Its HEIGHT is fixed on screen: ~7px of frame at 720 lines (Warcraft III/Screenshots,
// 1424×720), and 11 rows — 7 of fill — at 1080 in the developer's own screenshots
// (2026-12-16), at the default camera and fully zoomed in alike. A Peon's bar and a Great
// Hall's are the same thickness.
//
// Its LENGTH is the unit's Selection Scale (UnitUI `scale` — "Higher selection scale = longer
// health bar", Hive Workshop; Warsmash sizes it off the same field), times the ZOOM. In those
// 1080-line screenshots the fill is ~45px per unit of scale wherever the unit stands — Peon (1)
// 44 at the bottom of the picture, Great Hall (6.6) 298 at the top, Troll Burrow (2.75) 123,
// Altar of Storms (4.5) 202, Tauren Chieftain (2) 90 in the middle — so it is NOT a length in
// the world, which the perspective would draw a third bigger at the bottom than at the top.
// What it does follow is the camera's distance: fully zoomed in, every bar is ×1.43 (the Great
// Hall 426, a Grunt 63), exactly as much as the world under the screen's centre grew. So the
// bar is a world length measured at the camera's FOCUS (`focusPpu`) and drawn at that one
// scale everywhere on the screen: STATBAR_FILL_PER_SCALE world units per unit of scale, which
// puts 45px on a scale-1 unit where our picture matches the screenshot's (our default 2400).
const STATBAR_H_FRAC = 7 / 720; // outer height, as a fraction of the viewport's
const STATBAR_MIN_H = 7; // …never below the client's own 5 rows of fill plus its frame
const STATBAR_FILL_PER_SCALE = 57; // world units of FILL per unit of Selection Scale, at the focus
const STATBAR_DEFAULT_PPU = 0.79; // px per world unit at the focus, 1080 lines, our default camera — the fallback
const STATBAR_MIN_FILL = 12; // px — a critter's bar far off still reads as a bar
const STATBAR_FRAME_W = 4; // the track's 2px black ends (.unit-hpbar-track), outside the fill

// The two bars a unit WITH MANA wears, matched by eye to footage of the original (the 1.30
// client draws them; no file describes them): health over a thinner mana bar, a small gap
// between them. A hero's are a panel — its level in a dark square on the left, the two bars on
// the right, all of it in a gold frame — with both bars a touch fuller than a unit's. Every
// size is a share of the frame-constant bar height, so it scales with the viewport like the
// bar itself; the colours are ours (the gold is the HUD's `--gold`), not the clip's, which
// was a compressed video. See .unit-hpbar.is-hero in style.css. With "Use special hero status
// bars" off (heroStatusBars) there is no panel at all and the two tracks touch.
const MANABAR_SCALE = 0.65; // a unit's mana bar, × the health bar's height
const MANABAR_GAP_SCALE = 1 / 5.5; // the gap above it, never under 2px (1px vanishes over a unit)
const HERO_HP_SCALE = 1.1; // a hero's health bar, × an ordinary one
const HERO_MANA_SCALE = 0.8; // a hero's mana bar, × an ordinary health bar
const HERO_FRAME_SCALE = 1 / 5.5; // the gold frame and its dividers (2px at 1080p, 1px at 720p)
const HERO_LEVEL_W_SCALE = 2.7; // the level square's width
const HERO_LEVEL_FONT_SCALE = 1.7; // the level number's size

// The occupancy bar of a hold, measured off the original (a Zeppelin full of eight, 59px wide):
// one black frame holding the seats, ~2px of it between two of them, tucked right under the
// health bar with a single line of black between the two fills. The CSS says the same.
const SEAT_GAP = 2;
const GARRISON_GAP = -1;

// The ally-hero spell row. Small and quiet on purpose: it is something you read out of the
// corner of your eye while looking at the fight, not a second command card. Sized off the bar
// it hangs over (which is itself sized off the viewport), so it tracks zoom with everything
// else rather than swelling into the screen when you pull the camera back.
const ABIL_ICON_SCALE = 2.2; // × the bar's own height
const ABIL_ICON_MIN = 12;
const ABIL_ICON_MAX = 22;
// The most pips a rank draws. Three is the melee ceiling for an ordinary hero spell (an ultimate has
// one rank); a custom map that raises `levels` past it still shows three — a printed number there
// was taller than the pips and pushed the icon up off the row (the developer, 2026-12-16).
const ABIL_MAX_PIPS = 3;

// A floating status bar drawn above a unit: a hero level badge (left), an HP bar,
// and a mana bar below it (for units with mana). Pooled, one per visible unit, so
// bars are always on screen (WC3's "always show health bars").
//
// One bar is a black frame (the track) with the game's tinted fill slab clipped inside it
// to the fraction — see ui/hud.ts applyStatBarSkin for where the art comes from.
interface HpBar {
  root: HTMLDivElement;
  bars: HTMLDivElement;
  level: HTMLDivElement;
  hpTrack: HTMLDivElement;
  hp: HTMLDivElement;
  manaTrack: HTMLDivElement;
  mana: HTMLDivElement;
  /** The occupancy bar's row: one child track per cargo slot, rebuilt only when the number
   *  of slots changes (a pool slot may be handed to a burrow one frame and a mine the next). */
  garrisonRow: HTMLDivElement;
  /** The ally-hero spell row, floated over the bar. Absolutely positioned against the BARS —
   *  so it starts at the health bar's own left edge, clear of the level badge to its left —
   *  and out of their flow, so growing the row never moves the bar it belongs to (a bar that
   *  jumped as its hero learned a skill would be the one thing on screen you cannot read at
   *  a glance). */
  abilRow: HTMLDivElement;
  /** What this SLOT's DOM was last given, so syncBars can skip writes that change nothing.
   *  It describes the elements, not a unit — a pool slot is handed to whichever unit lands
   *  in it this frame, and the comparison is still exactly right. */
  last: {
    hpFrac: number;
    hpShown: boolean;
    manaShown: boolean;
    state: string;
    manaFrac: number | null;
    level: number | null;
    /** The flat CSS colour a Team Colored bar is wearing, or "" for the ordinary green→red
     *  one. Compared as well as `state`, because the style can change under a bar whose
     *  fraction has not moved (a slot recoloured by the Ally Color Mode, the pulldown itself). */
    teamColor: string;
    /** `filled/slots`, or "" for no bar — one string so the whole row is one comparison. */
    garrison: string;
    /** The ally spell row's signature (BarSpec.abilitySig) — one string so the whole row is
     *  one comparison, and the icons themselves are never compared. */
    abilities: string;
    barW: number;
    barH: number;
    left: number;
    top: number;
    hidden: boolean;
  };
}

/** A status-bar fill's clip for a fraction: the right-hand `1 - frac` of it cut away. */
function clipTo(frac: number): string {
  return `inset(0 ${(1 - frac) * 100}% 0 0)`;
}

function makeHpBar(layer: HTMLElement): HpBar {
  const root = document.createElement("div");
  root.className = "unit-hpbar";
  root.hidden = true;
  const level = document.createElement("div");
  level.className = "unit-hpbar-level";
  const bars = document.createElement("div");
  bars.className = "unit-hpbar-bars";
  const hpTrack = document.createElement("div");
  hpTrack.className = "unit-hpbar-track";
  const hp = document.createElement("div");
  hp.className = "unit-hpbar-fill";
  hpTrack.appendChild(hp);
  const manaTrack = document.createElement("div");
  manaTrack.className = "unit-hpbar-track unit-hpbar-manatrack";
  const mana = document.createElement("div");
  mana.className = "unit-hpbar-fill unit-hpbar-mana";
  manaTrack.appendChild(mana);
  // The occupancy row sits UNDER the health (and mana) bar, in the same column, so a burrow
  // reads top-to-bottom exactly as the game draws it: how hurt it is, then how full it is.
  const garrisonRow = document.createElement("div");
  garrisonRow.className = "unit-hpbar-garrison";
  garrisonRow.hidden = true;
  const abilRow = document.createElement("div");
  abilRow.className = "unit-hpbar-abils";
  abilRow.hidden = true;
  // The spell row hangs off the BARS' left edge, so the first spell sits over the start of the
  // health bar rather than over the level badge beside it. Out of the flow (see HpBar.abilRow),
  // so it displaces nothing.
  bars.append(hpTrack, manaTrack, garrisonRow, abilRow);
  root.append(level, bars);
  // Into the world layer, whose box IS the canvas's — the bar's position is computed in
  // canvas CSS pixels, so parenting it to the window instead offsets every bar by the
  // letterbox (see ui/stage.ts).
  layer.appendChild(root);
  return {
    root, bars, level, hpTrack, hp, manaTrack, mana, garrisonRow, abilRow,
    // NaN/undefined-ish seeds so the first sync writes everything; `hidden` matches the
    // element's actual initial state.
    last: { hpFrac: NaN, hpShown: true, manaShown: true, state: "", teamColor: "\0", manaFrac: NaN, level: NaN, garrison: "\0", abilities: "\0", barW: NaN, barH: NaN, left: NaN, top: NaN, hidden: true },
  };
}

/** One mine's worker-count label. The game draws it in the tooltip's own dress — the
 *  human-tooltip-border strip around the tooltip's slate fill — so it wears the same
 *  nine-patch and fill the command tooltip and the hover slab do (`--hud-tooltip-border`,
 *  `--hud-tooltip-fill`, lifted to `:root` by ui/hud.ts applyWidgetSkin). */
interface CrewLabel {
  root: HTMLDivElement;
  last: { text: string; full: boolean; over: boolean; left: number; top: number; hidden: boolean };
}

/** CSS pixels between the top of a unit's status bar and the bottom of its voice tag. */
const VOICE_TAG_LIFT = 6;

interface VoiceTag {
  root: HTMLDivElement;
  name: HTMLSpanElement;
  num: HTMLSpanElement;
  last: { name: string; n: number | null; selected: boolean; left: number; top: number; hidden: boolean };
}

function makeVoiceTag(layer: HTMLElement): VoiceTag {
  const root = document.createElement("div");
  root.className = "voice-tag";
  root.hidden = true;
  const name = document.createElement("span");
  name.className = "voice-tag-name";
  const num = document.createElement("span");
  num.className = "voice-tag-num";
  root.append(name, num);
  layer.appendChild(root);
  return { root, name, num, last: { name: "\0", n: -1, selected: false, left: NaN, top: NaN, hidden: true } };
}

function makeCrewLabel(layer: HTMLElement): CrewLabel {
  const root = document.createElement("div");
  root.className = "unit-crew-count";
  root.hidden = true;
  layer.appendChild(root);
  return { root, last: { text: "\0", full: false, over: false, left: NaN, top: NaN, hidden: true } };
}

/** The hover slab element, into the same world layer as the HP bars so its position
 *  is written in canvas CSS pixels with no letterbox offset (see ui/stage.ts). Skinned
 *  by the human-tooltip-border nine-patch when a real install is mounted (the vars are
 *  lifted to `:root` by ui/hud.ts applyWidgetSkin); a plain placeholder otherwise. */
function makeHoverTip(layer: HTMLElement): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "unit-hover-tooltip";
  root.hidden = true;
  layer.appendChild(root);
  return root;
}

export class WorldOverlays {
  private hpBars: HpBar[] = []; // pool, one shown per visible unit each frame
  private crewLabels: CrewLabel[] = []; // pool, one shown per worked gold mine on screen
  private voiceTags: VoiceTag[] = []; // pool, one per unit of ours on screen while Voice Control is on
  private hoverTip: HTMLDivElement | null = null;
  private hoverTipSig = ""; // caches the last rendered line set (rebuild the DOM only on change)

  // Scratch buffers for projection (own copies — the controller's are in use elsewhere).
  private world = new Float32Array(3);
  private world2 = new Float32Array(3);
  private screen = new Float32Array(2);
  private screen2 = new Float32Array(2);

  constructor(private host: OverlayHost) {}

  /** A phone's bars drawn into the world's own frame (render/barGl.ts), or null for DOM bars. */
  private glBars: BarGl | null = null;

  /** Draw the bars with WebGL from now on (a phone: render/mobilePerf.ts). */
  useGl(gl: WebGLRenderingContext): void {
    if (this.glBars) return;
    try {
      this.glBars = new BarGl(gl);
    } catch (err) {
      console.warn("[bars] WebGL bars unavailable, keeping DOM bars:", err);
    }
  }

  /** The GL bars this frame collected, into the frame being drawn (after the world). */
  renderGl(): void {
    this.glBars?.render();
  }

  /** A CSS colour (`#rrggbb` or `rgb(r, g, b)`) as 0..1 channels, cached. */
  private rgbCache = new Map<string, [number, number, number]>();
  private rgbOf(css: string): [number, number, number] {
    let c = this.rgbCache.get(css);
    if (c) return c;
    const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(css);
    const fn = /rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/i.exec(css);
    c = hex ? [parseInt(hex[1], 16) / 255, parseInt(hex[2], 16) / 255, parseInt(hex[3], 16) / 255]
      : fn ? [+fn[1] / 255, +fn[2] / 255, +fn[3] / 255] : [0, 1, 0];
    this.rgbCache.set(css, c);
    return c;
  }

  /**
   * One bar into the GL batch, laid out exactly as the DOM bar's box model lays it out (style.css
   * `.unit-hpbar*`): in CSS pixels around the centre (`cx`, `cy`), scaled by `dpr` into the
   * drawing buffer. Tracks are content `h` plus a 1px black frame above and below and 2px at
   * each end; a hero's panel is the level square and the bars in a gold frame `F` wide.
   */
  private glBar(gb: BarGl, s: BarSpec, cx: number, cy: number, barW: number, barH: number, team: string | null, dpr: number): void {
    const hero = s.level !== null;
    const F = hero ? Math.max(1, Math.round(barH * HERO_FRAME_SCALE)) : 0;
    const hpH = hero ? Math.round(barH * HERO_HP_SCALE) : barH;
    const manaH = hero ? Math.round(barH * HERO_MANA_SCALE) : Math.max(3, Math.round(barH * MANABAR_SCALE));
    // Plain bars (heroStatusBars() off) stack their tracks flush — html.plain-statbars in style.css.
    const flush = !heroPanels;
    const manaGap = hero ? F : flush ? 0 : Math.max(2, Math.round(barH * MANABAR_GAP_SCALE));
    const colGap = hero ? F : flush ? 0 : 1;
    // The column: which tracks, each its outer height.
    // An undrawn health or mana bar keeps its room (syncBars: `visibility`, not `hidden`).
    const rows: Array<{ kind: "hp" | "mana" | "garrison"; h: number }> = [{ kind: "hp", h: hpH + 2 }];
    if (s.manaFrac !== null) rows.push({ kind: "mana", h: manaH + 2 });
    if (s.garrison) rows.push({ kind: "garrison", h: barH + 2 });
    if (!hero && !s.hpShown && (s.manaFrac === null || !s.manaShown) && !s.garrison) return;
    let colH = 0;
    const gapOver = (kind: "hp" | "mana" | "garrison"): number => (kind === "mana" ? manaGap : kind === "garrison" ? GARRISON_GAP : colGap);
    rows.forEach((r, i) => (colH += r.h + (i === 0 ? 0 : gapOver(r.kind))));
    const levelW = hero ? Math.round(barH * HERO_LEVEL_W_SCALE) : 0;
    const totalW = hero ? F + levelW + F + barW + F : barW;
    const totalH = hero ? F + colH + F : colH;
    const x0 = cx - totalW / 2;
    const y0 = cy - totalH / 2;
    const X = (v: number): number => Math.round(v * dpr);
    const R = (x: number, y: number, w: number, h: number, r: number, g: number, b: number, r2 = r, g2 = g, b2 = b): void =>
      gb.rect(X(x), X(y), X(x + w) - X(x), X(y + h) - X(y), r, g, b, 1, r2, g2, b2);
    let bx = x0;
    let by = y0;
    if (hero) {
      // The 1px black outline (its box-shadow), the gold panel, the level square and number.
      R(x0 - 1, y0 - 1, totalW + 2, totalH + 2, 0, 0, 0);
      R(x0, y0, totalW, totalH * 0.3, 0xf3 / 255, 0xdc / 255, 0x9a / 255, 0xd8 / 255, 0xb4 / 255, 0x5a / 255);
      R(x0, y0 + totalH * 0.3, totalW, totalH * 0.45, 0xd8 / 255, 0xb4 / 255, 0x5a / 255, 0xa8 / 255, 0x84 / 255, 0x3e / 255);
      R(x0, y0 + totalH * 0.75, totalW, totalH * 0.25, 0xa8 / 255, 0x84 / 255, 0x3e / 255, 0x7a / 255, 0x5c / 255, 0x28 / 255);
      R(x0 + F, y0 + F, levelW, colH, 0x2a / 255, 0x26 / 255, 0x22 / 255);
      gb.number(String(s.level), X(x0 + F + levelW / 2), X(y0 + F + colH / 2), X(Math.round(barH * HERO_LEVEL_FONT_SCALE)));
      bx = x0 + F + levelW + F;
      by = y0 + F;
    }
    rows.forEach((r, i) => {
      if (i > 0) by += gapOver(r.kind);
      if (r.kind === "garrison" && s.garrison) {
        const slots = Math.max(1, Math.round(s.garrison.slots));
        // One track under all of them, a line of it showing between two seats (.unit-hpbar-garrison).
        R(bx, by, barW, r.h, 0, 0, 0);
        const cw = (barW - 4 - (slots - 1) * SEAT_GAP) / slots;
        for (let k = 0; k < slots && k < s.garrison.filled; k++) {
          const sx = bx + 2 + k * (cw + SEAT_GAP);
          gb.fill(X(sx), X(by + 1), X(sx + cw) - X(sx), X(by + r.h - 1) - X(by + 1), 1, 1, 1, 0);
        }
      } else if (r.kind === "mana") {
        if (s.manaShown) {
          // Flat measured rows, not a tinted slab (ui/hud.ts MANA_ROWS), cut to the fraction.
          R(bx, by, barW, r.h, 0, 0, 0);
          const fx = X(bx + 2);
          const fw = Math.round((X(bx + barW - 2) - fx) * Math.max(0, Math.min(1, s.manaFrac ?? 0)));
          const y0 = X(by + 1);
          const y1 = X(by + r.h - 1);
          const n = MANA_ROWS_RGB.length;
          if (fw > 0) {
            for (let k = 0; k < n; k++) {
              const ya = y0 + Math.round(((y1 - y0) * k) / n);
              const yb = y0 + Math.round(((y1 - y0) * (k + 1)) / n);
              const c = MANA_ROWS_RGB[k];
              if (yb > ya) gb.rect(fx, ya, fw, yb - ya, c[0], c[1], c[2]);
            }
          }
        }
      } else if (s.hpShown) {
        R(bx, by, barW, r.h, 0, 0, 0);
        const c = team ? this.rgbOf(team) : s.hpFrac > 0.6 ? GREEN_RGB : s.hpFrac > 0.3 ? YELLOW_RGB : RED_RGB;
        gb.fill(X(bx + 2), X(by + 1), X(bx + barW - 2) - X(bx + 2), X(by + r.h - 1) - X(by + 1), s.hpFrac, c[0], c[1], c[2]);
      }
      by += r.h;
    });
  }

  /**
   * The canvas geometry every projection this frame shares.
   *
   * `clientWidth`/`clientHeight` are LAYOUT reads, and this class writes layout — a bar's
   * `left`/`top`/`width` — between them. Read per unit, as this used to be, each one flushes
   * the style changes the previous unit just made and forces a synchronous reflow, so a
   * 250-unit army paid 250 reflows a frame to learn a number that cannot change mid-frame.
   * Sampled once per `syncBars` instead.
   */
  private frameGeom = { dpr: 1, w: 0, h: 0, clientW: 0, clientH: 0, viewport: new Float32Array(4) as Float32Array };

  /**
   * The canvas's CSS box, refreshed when it CHANGES rather than when it is asked for.
   *
   * `clientWidth`/`clientHeight` are the only layout reads in this file, and an overlay pass is
   * exactly what dirties layout: three passes run back to back every frame (bars, crew labels,
   * the hover slab — see `sim.overlays` in rts.ts), each one sampling the geometry after the
   * previous one wrote a few hundred `transform`s and `width`s. Every sample after the first
   * therefore forced a synchronous reflow of the whole document to learn two numbers that can
   * only change when the WINDOW does. Profiled in a 287-unit fight at 6× CPU throttle,
   * `sampleGeom` was 4.2% of all CPU — none of it arithmetic.
   *
   * A ResizeObserver is what makes the read rare: it fires outside the frame's write phase,
   * where layout is already clean. The canvas ITSELF is swapped from under us when a map loads
   * (`freshMapCanvas`), so the observer follows whichever one is current, and a browser without
   * one (or a headless test) simply reads as before.
   */
  private clientBox = { w: 0, h: 0, el: null as HTMLCanvasElement | null };
  private boxObserver: ResizeObserver | null = null;

  private clientSize(canvas: HTMLCanvasElement): { w: number; h: number } {
    const box = this.clientBox;
    if (box.el !== canvas) {
      box.el = canvas;
      box.w = canvas.clientWidth;
      box.h = canvas.clientHeight;
      if (typeof ResizeObserver !== "undefined") {
        this.boxObserver?.disconnect();
        this.boxObserver = new ResizeObserver(() => {
          // Inside the callback layout is already computed, so this read is the cheap kind.
          box.w = canvas.clientWidth;
          box.h = canvas.clientHeight;
        });
        this.boxObserver.observe(canvas);
      }
    } else if (this.boxObserver === null) {
      box.w = canvas.clientWidth; // no observer to keep it fresh — behave exactly as before
      box.h = canvas.clientHeight;
    }
    return box;
  }

  private sampleGeom(): void {
    const canvas = this.host.canvas;
    const g = this.frameGeom;
    // `width`/`height` are attributes rather than layout, so they stay per pass: the drawing
    // buffer can change with the Resolution rung between frames.
    g.w = canvas.width;
    g.h = canvas.height;
    const box = this.clientSize(canvas);
    g.clientW = box.w;
    g.clientH = box.h;
    g.dpr = g.w / g.clientW || 1;
    g.viewport = this.host.viewport();
  }

  // `project` writes here instead of returning a fresh object: at one bar per unit per frame
  // the allocation is the cost, not the arithmetic.
  private proj = { sx: 0, sy: 0, ry: 0 };

  /**
   * Project a world point plus a point one `radius` "above" it into `this.proj`: the screen
   * position with the foreshortened radius in CSS pixels — how far above the base to float an
   * overlay and how wide to draw it, so both track zoom. False when the point is off-screen
   * (the caller draws nothing, and consumes no pool slot). Reads `frameGeom`, so
   * `sampleGeom()` must have run this frame.
   */
  private project(x: number, y: number, z: number, radius: number): boolean {
    const g = this.frameGeom;
    this.world[0] = x;
    this.world[1] = y;
    this.world[2] = z;
    this.host.camera.worldToScreen(this.screen, this.world, g.viewport);
    const sx = this.screen[0];
    const sy = this.screen[1];
    if (sx < 0 || sx > g.w || sy < 0 || sy > g.h) return false;
    this.world2.set(this.world);
    this.world2[1] = y + radius;
    this.host.camera.worldToScreen(this.screen2, this.world2, g.viewport);
    this.proj.sx = sx;
    this.proj.sy = sy;
    this.proj.ry = Math.max(MIN_RING_PX / 2, Math.hypot(this.screen2[0] - sx, this.screen2[1] - sy) / g.dpr);
    return true;
  }

  /**
   * CSS pixels per world unit at the camera's FOCUS — the one scale every bar this frame is
   * drawn at (see STATBAR_FILL_PER_SCALE: the game sizes a bar off the zoom, not off how deep
   * in the picture the unit stands). Measured across the screen: along world X, and along Y
   * for a camera turned side-on, the longer of the two. 0 when the host has no focus to give.
   */
  private focusPpu(): number {
    const focus = this.host.focus?.();
    if (!focus) return 0;
    const g = this.frameGeom;
    this.world[0] = focus[0];
    this.world[1] = focus[1];
    this.world[2] = focus[2];
    this.host.camera.worldToScreen(this.screen, this.world, g.viewport);
    let best = 0;
    for (let axis = 0; axis < 2; axis++) {
      this.world2.set(this.world);
      this.world2[axis] += PPU_PROBE;
      this.host.camera.worldToScreen(this.screen2, this.world2, g.viewport);
      best = Math.max(best, Math.abs(this.screen2[0] - this.screen[0]));
    }
    return best / PPU_PROBE / g.dpr;
  }

  /** slot → the CSS colour a Team Colored bar wears, or null when there is no swatch to read
   *  (no install mounted) and the bar keeps the ordinary green→red art. Cached: the swatches
   *  never change (render/teamColor.ts), and this is asked once per bar per frame. */
  private colorCache = new Map<number, string | null>();
  private barColor(slot: number): string | null {
    // The two neutrals, told apart — see CREEP_BAR_COLOR / PASSIVE_BAR_COLOR.
    if (slot === -2) return PASSIVE_BAR_COLOR;
    if (slot < 0) return CREEP_BAR_COLOR;
    const hit = this.colorCache.get(slot);
    if (hit !== undefined) return hit;
    const css = this.host.teamColorCss?.(slot) ?? null;
    this.colorCache.set(slot, css);
    return css;
  }

  /**
   * Draw one status bar per spec, in order, and hide the rest of the pool.
   *
   * This runs over every visible unit every frame, so it is written to touch the DOM only
   * where something actually changed. A style assignment is not free even when the value is
   * identical — it re-parses the value and dirties the element — and a 250-unit army meant
   * ~2,500 of them a frame, for bars whose fill and level had not moved since the last one.
   * Each bar therefore remembers what it was last given (`HpBar.last`).
   */
  syncBars(specs: readonly BarSpec[]): void {
    this.sampleGeom();
    const g = this.frameGeom;
    // Frame-constant, not unit-constant: the bar's floor width and its fixed height come from
    // the viewport, which cannot change while this loop runs.
    const barH = Math.max(STATBAR_MIN_H, Math.round(g.clientH * STATBAR_H_FRAC));
    const teamStyle = healthBarStyle() === "team"; // frame-constant: one read, not one per bar
    const abilPx = Math.max(ABIL_ICON_MIN, Math.min(ABIL_ICON_MAX, Math.round(barH * ABIL_ICON_SCALE)));
    // Frame-constant too: the zoom's scale, which every bar's LENGTH is drawn at. With no focus
    // to measure (a host without one), the 1080-line default camera's.
    const ppu = this.focusPpu() || (STATBAR_DEFAULT_PPU * g.clientH) / 1080;

    const gb = this.glBars && !perfFlag("dombars") ? this.glBars : null; // `dombars`: A/B
    this.glBars?.begin(g.w, g.h);
    let n = 0;
    for (const s of specs) {
      // Floats at the top of the model's extents (BarSpec.top) — a point in the WORLD, so the
      // bar stays over the unit's head however the camera is tilted — or, with no extents to
      // go on, one foreshortened selection radius over its base as before.
      const lift = s.top ?? 0;
      if (!this.project(s.x, s.y, s.z + lift, s.selRadius)) continue;
      const p = this.proj;
      // A phone's bar is drawn into the frame (render/barGl.ts) — all but an ally hero's with its
      // spell row, which stays DOM: icons, sweeps and pips are a page's work, and there are few.
      if (gb && !s.abilities?.length) {
        const w = Math.round(Math.max(STATBAR_MIN_FILL, (s.selScale ?? s.selRadius / 36) * STATBAR_FILL_PER_SCALE * ppu)) + STATBAR_FRAME_W;
        const team = teamStyle ? this.barColor(s.colorSlot) : null;
        this.glBar(gb, s, Math.round(p.sx / g.dpr), Math.round((g.h - p.sy) / g.dpr - (lift ? 0 : p.ry + 24)), w, barH, team, g.dpr);
        continue;
      }
      const bar = this.hpBars[n] ?? (this.hpBars[n] = makeHpBar(worldLayer()));
      n++;
      const last = bar.last;

      if (last.hpShown !== s.hpShown) {
        last.hpShown = s.hpShown;
        // `visibility`, never `hidden`: the track keeps its room, so the bar's box — and with it
        // the mana bar's place — is the same whether or not the health bar is drawn (no snap).
        bar.hpTrack.style.visibility = s.hpShown ? "" : "hidden";
      }
      if (last.manaShown !== s.manaShown) {
        last.manaShown = s.manaShown;
        bar.manaTrack.style.visibility = s.manaShown ? "" : "hidden"; // as the health track
      }
      if (last.hpFrac !== s.hpFrac) {
        last.hpFrac = s.hpFrac;
        // The fill stays the bar's full width and is CLIPPED to the fraction (issue #392): the
        // same pixels — its slab is sized to the track, not to the fill — but a clip is a
        // paint, where a `width` lays the bar out again. Measured in a 60-unit fight, A/B
        // interleaved: 37 against 65 ms of layout over 48 s. Small, and free.
        bar.hp.style.clipPath = clipTo(s.hpFrac);
      }
      // WC3 tints the bar green→yellow→red by HP fraction (own, ally, and enemy alike — the
      // original's floating bars aren't team-coloured). The tint is baked into the fill art,
      // so the state picks an image rather than a colour.
      //
      // Under "Team Colored" (issue #141) it is a flat colour instead, and it does NOT move as
      // the bar drains: the bar answers *whose* rather than *how hurt*, and a colour that
      // slid towards red would be saying both at once. The stylesheet takes it from here —
      // `[data-state="team"]` multiplies the game's own untinted slab by this colour, which is
      // exactly what the engine does to the green one.
      const team = teamStyle ? this.barColor(s.colorSlot) : null;
      const state = team ? "team" : s.hpFrac > 0.6 ? "green" : s.hpFrac > 0.3 ? "yellow" : "red";
      if (last.state !== state || last.teamColor !== (team ?? "")) {
        last.state = state;
        last.teamColor = team ?? "";
        bar.hp.dataset.state = state;
        bar.hp.style.backgroundColor = team ?? ""; // "" hands the fill back to the stylesheet
      }
      // Mana bar (units/heroes with a mana pool). WC3 has no mana art of its own — the
      // game builds the bar out of the SAME textures under
      // a blue geoset colour (war3skins.txt points SimpleManaBarConsole at the health
      // fill, and ManaBarConsoleSmall.mdx is HPBarConsoleSmall.mdx in blue), and so do we.
      if (last.manaFrac !== s.manaFrac) {
        last.manaFrac = s.manaFrac;
        if (s.manaFrac !== null) {
          bar.manaTrack.hidden = false;
          bar.mana.style.clipPath = clipTo(s.manaFrac); // as the health fill, above
        } else {
          bar.manaTrack.hidden = true;
        }
      }
      // Occupancy, for the two buildings you garrison: an Orc Burrow full of peons and an
      // Entangled Gold Mine full of wisps. WC3 draws it as the health bar cut into one
      // division per slot — the crew is a COUNT, not a fraction, and the whole point of the
      // bar is being able to see at a glance that four of the five slots are taken.
      const garrison = s.garrison ? `${s.garrison.filled}/${s.garrison.slots}` : "";
      if (last.garrison !== garrison) {
        // Only the number of SLOTS changes the DOM; filling one is a class flip.
        if (!s.garrison) {
          bar.garrisonRow.hidden = true;
        } else {
          const slots = Math.max(1, Math.round(s.garrison.slots));
          if (bar.garrisonRow.childElementCount !== slots) {
            bar.garrisonRow.replaceChildren();
            for (let i = 0; i < slots; i++) {
              const cell = document.createElement("div");
              cell.className = "unit-hpbar-slot";
              const fill = document.createElement("div");
              fill.className = "unit-hpbar-fill";
              // A taken slot is GOLD, never the health bar's green: the two bars sit one above
              // the other and the colour is the only thing that says which is which. It is the
              // same slab the health bar wears at half health (`--statbar-yellow`, the game's
              // own art) rather than a colour of ours — see .unit-hpbar-slot.
              fill.dataset.state = "yellow";
              cell.appendChild(fill);
              bar.garrisonRow.appendChild(cell);
            }
          }
          for (let i = 0; i < slots; i++) {
            const fill = bar.garrisonRow.children[i]?.firstElementChild as HTMLDivElement | null;
            if (fill) fill.hidden = i >= s.garrison.filled;
          }
          bar.garrisonRow.hidden = false;
        }
        last.garrison = garrison;
      }
      // The ally-hero spell row. Everything about WHICH icon is drawn was decided by the
      // controller (an unavailable spell arrives wearing its own DIS* twin — see BarAbility),
      // so this only builds the row and prints the rank.
      if (last.abilities !== s.abilitySig) {
        last.abilities = s.abilitySig;
        const list = s.abilities;
        if (!list || list.length === 0) {
          bar.abilRow.hidden = true;
        } else {
          // The pool hands a slot to whichever unit lands in it, so the row is rebuilt
          // whenever the COUNT changes and only re-dressed when it does not.
          if (bar.abilRow.childElementCount !== list.length) {
            bar.abilRow.replaceChildren();
            for (let i = 0; i < list.length; i++) {
              const cell = document.createElement("div");
              cell.className = "unit-hpbar-abil";
              const art = document.createElement("div");
              art.className = "unit-hpbar-abil-icon";
              // The cooldown sweep lives INSIDE the art, so the blue no-mana wash (which is a
              // blend against the art's own background) never tints the wedge or its number.
              const cd = document.createElement("div");
              cd.className = "unit-hpbar-abil-cd";
              cd.hidden = true;
              const cdText = document.createElement("span");
              cdText.className = "unit-hpbar-abil-cd-text";
              cd.appendChild(cdText);
              art.appendChild(cd);
              // The rank is its own row BENEATH the art rather than a badge on top of it: a
              // dot drawn over the icon reads as part of the icon, and at this size the icon
              // has no spare corner to give it.
              const rank = document.createElement("div");
              rank.className = "unit-hpbar-abil-rank";
              cell.append(art, rank);
              bar.abilRow.appendChild(cell);
            }
          }
          for (let i = 0; i < list.length; i++) {
            const cell = bar.abilRow.children[i] as HTMLDivElement;
            const a = list[i];
            const art = cell.firstElementChild as HTMLDivElement;
            art.style.backgroundImage = a.icon ? `url(${a.icon})` : "none";
            // The wash is a multiply against the ART, so it needs one: a cell whose icon
            // failed to decode would otherwise just be a blue tile (the card guards the same
            // way — `!!c.icon` in refreshCommandCard).
            art.classList.toggle("no-mana", a.noMana && !!a.icon);
            const rank = cell.lastElementChild as HTMLDivElement;
            // Rank: dots, three at most. Elements rather than text because they have to stay
            // legible over any icon, which is a white disc with a dark halo — not a glyph.
            const pips = Math.min(ABIL_MAX_PIPS, Math.max(1, a.level));
            while (rank.childElementCount > pips) rank.lastElementChild!.remove();
            while (rank.childElementCount < pips) {
              const pip = document.createElement("i");
              pip.className = "unit-hpbar-abil-pip";
              rank.appendChild(pip);
            }
          }
          bar.abilRow.hidden = false;
        }
      }
      // …and the cooldowns, every frame, outside the signature above: a sweep that only moved
      // when something else about the row changed would be a stopped clock. Same shape as the
      // command card's own pass (ui/hud.ts updateCooldownOverlays), including the wedge: the
      // REVEALED part grows clockwise from the top and the dark part is what is still to run.
      if (s.abilities) {
        for (let i = 0; i < s.abilities.length; i++) {
          const art = bar.abilRow.children[i]?.firstElementChild;
          const cd = art?.firstElementChild as HTMLDivElement | undefined;
          if (!cd) continue;
          const a = s.abilities[i];
          if (a.cooldownLeft <= 0) {
            if (!cd.hidden) {
              cd.hidden = true;
              cd.dataset.deg = "";
            }
            continue;
          }
          // Whole degrees and whole seconds: neither can be drawn finer than that, and the
          // comparison is what keeps a running cooldown from re-parsing a conic-gradient and
          // a text node on every frame of its own duration.
          const deg = Math.round((1 - a.cooldownFrac) * 360);
          if (cd.dataset.deg !== String(deg)) {
            cd.dataset.deg = String(deg);
            cd.style.background = cooldownSweep(deg);
          }
          const secs = String(Math.ceil(a.cooldownLeft));
          const text = cd.firstElementChild as HTMLSpanElement;
          if (text.textContent !== secs) text.textContent = secs;
          cd.hidden = false;
        }
      }
      // Hero level badge to the left of the bars.
      if (last.level !== s.level) {
        last.level = s.level;
        if (s.level !== null) {
          bar.level.hidden = false;
          bar.level.textContent = String(s.level);
        } else {
          bar.level.hidden = true;
        }
        // A hero's badge and bars are one framed panel, not two pieces side by side (see
        // .unit-hpbar.is-hero) — and a pool slot can pass from a hero to a footman.
        bar.root.classList.toggle("is-hero", s.level !== null);
      }
      if (last.hidden) {
        last.hidden = false;
        bar.root.hidden = false;
      }
      // Bar width tracks the unit/building on-screen size (≈ its footprint), floored at the
      // width the game gives its smallest units. Heroes get a wider one so their HP + mana
      // stand out (no file sizes it, so the share is ours).
      const barW = Math.round(Math.max(STATBAR_MIN_FILL, (s.selScale ?? s.selRadius / 36) * STATBAR_FILL_PER_SCALE * ppu)) + STATBAR_FRAME_W;
      if (last.barW !== barW || last.barH !== barH) {
        last.barW = barW;
        last.barH = barH;
        bar.bars.style.width = `${barW}px`;
        // The fill art is stretched across the WHOLE bar and clipped by the fraction, so its
        // shading stays put as the bar drains instead of squashing along with it.
        bar.bars.style.setProperty("--statbar-w", `${barW}px`);
        // On the root: the spell row hangs inside the bars and the level square beside them,
        // and both inherit from here everything the bar is sized by. Whole pixels, all of
        // it — a fractional bar height smears its one-texel lit top row across two.
        const rs = bar.root.style;
        rs.setProperty("--statbar-h", `${barH}px`);
        rs.setProperty("--manabar-h", `${Math.max(3, Math.round(barH * MANABAR_SCALE))}px`);
        rs.setProperty("--manabar-gap", `${Math.max(2, Math.round(barH * MANABAR_GAP_SCALE))}px`);
        rs.setProperty("--herobar-h", `${Math.round(barH * HERO_HP_SCALE)}px`);
        rs.setProperty("--heromana-h", `${Math.round(barH * HERO_MANA_SCALE)}px`);
        rs.setProperty("--hero-frame", `${Math.max(1, Math.round(barH * HERO_FRAME_SCALE))}px`);
        rs.setProperty("--hero-level-w", `${Math.round(barH * HERO_LEVEL_W_SCALE)}px`);
        rs.setProperty("--hero-level-font", `${Math.round(barH * HERO_LEVEL_FONT_SCALE)}px`);
        rs.setProperty("--abil-size", `${abilPx}px`);
      }
      // gl y-up → css y-down (floats above the unit). Rounded to whole CSS pixels: the bar
      // cannot be drawn at a finer grain than that, and rounding is what lets a unit standing
      // still write nothing at all rather than jitter in the sub-pixel.
      //
      // Written as ONE `transform` rather than as `left`/`top`. Those are layout properties, so
      // moving a bar with them makes the browser lay the page out again — once per bar per
      // frame, for every unit on screen, any time the camera pans. A transform is handled by the
      // compositor instead and lays out nothing. The `translate(-50%, -50%)` is the centring
      // that used to live in the stylesheet: a single transform cannot be written from both
      // ends, so it comes along here (see .unit-hpbar in style.css).
      const left = Math.round(p.sx / g.dpr);
      const top = Math.round((g.h - p.sy) / g.dpr - (lift ? 0 : p.ry + 24));
      if (last.left !== left || last.top !== top) {
        last.left = left;
        last.top = top;
        bar.root.style.transform = `translate(${left}px, ${top}px) translate(-50%, -50%)`;
      }
    }
    for (let k = n; k < this.hpBars.length; k++) {
      const bar = this.hpBars[k];
      if (!bar.last.hidden) {
        bar.last.hidden = true;
        bar.root.hidden = true;
      }
    }
  }

  /**
   * Float one worker-count label per worked gold mine, and hide the rest of the pool. Same
   * pooling and same dirty-cache discipline as the bars, at a fraction of their count.
   *
   * The label sits ON the mine rather than over it — WC3 prints the count across the mine's
   * body, a little above its centre, under the health bar and clear of the "+10" that rises
   * from the same spot — so it is anchored at the base and lifted by a share of the mine's own
   * foreshortened radius, which is what keeps it on the body at every zoom.
   */
  syncCrewLabels(specs: readonly CrewLabelSpec[]): void {
    this.sampleGeom();
    const g = this.frameGeom;
    let n = 0;
    for (const s of specs) {
      if (!this.project(s.x, s.y, s.z, s.radius)) continue;
      const p = this.proj;
      const label = this.crewLabels[n] ?? (this.crewLabels[n] = makeCrewLabel(worldLayer()));
      n++;
      const last = label.last;
      const over = !!s.over;
      if (last.text !== s.text || last.over !== over) {
        last.text = s.text;
        last.over = over;
        const slash = s.text.indexOf("/");
        if (over && slash > 0) {
          // "8/5": the count in its own span, so only it turns red.
          const count = document.createElement("span");
          count.className = "over";
          count.textContent = s.text.slice(0, slash);
          label.root.replaceChildren(count, s.text.slice(slash));
        } else {
          label.root.textContent = s.text;
        }
      }
      if (last.full !== s.full) {
        last.full = s.full;
        label.root.classList.toggle("full", s.full);
      }
      if (last.hidden) {
        last.hidden = false;
        label.root.hidden = false;
      }
      // gl y-up → css y-down, positioned by one transform like the bars (see syncBars).
      const left = Math.round(p.sx / g.dpr);
      const top = Math.round((g.h - p.sy) / g.dpr - p.ry * CREW_LABEL_LIFT);
      if (last.left !== left || last.top !== top) {
        last.left = left;
        last.top = top;
        label.root.style.transform = `translate(${left}px, ${top}px) translate(-50%, -50%)`;
      }
    }
    for (let k = n; k < this.crewLabels.length; k++) {
      const label = this.crewLabels[k];
      if (!label.last.hidden) {
        label.last.hidden = true;
        label.root.hidden = true;
      }
    }
  }

  /**
   * Float Voice Control's name tags (`VoiceLabelSpec`), and hide the rest of the pool. The bars'
   * pooling and dirty cache; the tag sits just above where a unit's status bar floats, whether
   * or not that bar is shown, so the two never overlap.
   */
  syncVoiceLabels(specs: readonly VoiceLabelSpec[]): void {
    this.sampleGeom();
    const g = this.frameGeom;
    let n = 0;
    for (const s of specs) {
      const lift = s.top ?? 0;
      if (!this.project(s.x, s.y, s.z + lift, s.selRadius)) continue;
      const p = this.proj;
      const tag = this.voiceTags[n] ?? (this.voiceTags[n] = makeVoiceTag(worldLayer()));
      n++;
      const last = tag.last;
      if (last.name !== s.name) {
        last.name = s.name;
        tag.name.textContent = s.name;
      }
      if (last.n !== s.n) {
        last.n = s.n;
        tag.num.textContent = s.n === null ? "" : String(s.n);
        tag.num.hidden = s.n === null;
      }
      if (last.selected !== s.selected) {
        last.selected = s.selected;
        tag.root.classList.toggle("selected", s.selected);
      }
      if (last.hidden) {
        last.hidden = false;
        tag.root.hidden = false;
      }
      const left = Math.round(p.sx / g.dpr);
      const top = Math.round((g.h - p.sy) / g.dpr - (lift ? HOVER_OVER_BAR : p.ry + 24) - VOICE_TAG_LIFT);
      if (last.left !== left || last.top !== top) {
        last.left = left;
        last.top = top;
        tag.root.style.transform = `translate(${left}px, ${top}px) translate(-50%, -100%)`;
      }
    }
    for (let k = n; k < this.voiceTags.length; k++) {
      const tag = this.voiceTags[k];
      if (!tag.last.hidden) {
        tag.last.hidden = true;
        tag.root.hidden = true;
      }
    }
  }

  /**
   * Float the hover slab above whatever the cursor is over, tracking it in canvas
   * space like the HP bars. Rebuilds the DOM only when the lines change (cached by
   * `hoverTipSig`); repositions every frame. Anchored bottom-centre a small gap above
   * the unit's HP bar so it only ever grows upward as the text gets taller.
   */
  syncHoverTip(tip: HoverTip | null): void {
    if (!tip) {
      if (this.hoverTip) this.hoverTip.hidden = true;
      this.hoverTipSig = "";
      return;
    }
    if (!this.hoverTip) this.hoverTip = makeHoverTip(worldLayer());
    const root = this.hoverTip;
    const sig = tip.lines.map((l) => `${l.color}${l.text}`).join("");
    if (sig !== this.hoverTipSig) {
      this.hoverTipSig = sig;
      root.replaceChildren();
      for (const l of tip.lines) {
        const div = document.createElement("div");
        div.className = "uht-line";
        div.style.color = l.color; // the line's DEFAULT colour…
        div.innerHTML = wc3ToHtml(l.text); // …which the text's own markup overrides, as in-game
        root.appendChild(div);
      }
    }
    // Project the target's base, and a point one selection-radius above it, exactly
    // as the status bars do — so the slab floats at the same zoom-tracked height.
    // One slab, so this samples the canvas geometry for itself rather than riding syncBars'.
    this.sampleGeom();
    const lift = tip.top ?? 0;
    if (!this.project(tip.x, tip.y, tip.z + lift, tip.radius)) {
      root.hidden = true;
      return;
    }
    const p = this.proj;
    const g = this.frameGeom;
    // Same as the bars: positioned by transform, carrying the centring the stylesheet used to
    // hold. One element rather than two hundred, so this is for consistency rather than cost.
    const x = p.sx / g.dpr;
    // Just above the HP bar: over the bar's middle by HOVER_OVER_BAR, or, with no extents to go
    // on, above where the fallback puts it (ry + 24).
    const y = (g.h - p.sy) / g.dpr - (lift ? HOVER_OVER_BAR : p.ry + 34);
    root.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    root.hidden = false;
  }

  /** Hide every bar without discarding the pool (the game is paused). */
  hideBars(): void {
    for (const b of this.hpBars) {
      b.root.hidden = true;
      b.last.hidden = true; // …and the cache agrees, or syncBars would skip un-hiding them
    }
    for (const l of this.crewLabels) {
      l.root.hidden = true;
      l.last.hidden = true;
    }
  }

  dispose(): void {
    for (const b of this.hpBars) b.root.remove();
    this.hpBars = [];
    for (const l of this.crewLabels) l.root.remove();
    this.crewLabels = [];
    for (const t of this.voiceTags) t.root.remove();
    this.voiceTags = [];
    this.hoverTip?.remove();
    this.hoverTip = null;
  }
}
