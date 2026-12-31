// The in-game console — ALL of it — built from the game's own FrameDef: `ConsoleUI.fdf` for
// the chrome, `UpperButtonBar.fdf` for the Quests/Menu/Allies/Chat buttons and
// `ResourceBar.fdf` for the gold/lumber/supply/upkeep readout.
//
// `ConsoleUI.fdf` is ONE frame carrying two runs of `Texture`, told apart only by their own
// anchors. The top edge is five slices:
//
//     ConsoleTexture01  0.256 wide  Anchor TOPLEFT  0,      0     →  0.000 … 0.256
//     ConsoleTexture02  0.087 wide  Anchor TOPLEFT  0.256,  0     →  0.256 … 0.343
//     ConsoleTexture02  0.053 wide  Anchor TOPRIGHT -0.288, 0     →  0.459 … 0.512
//     ConsoleTexture03  0.256 wide  Anchor TOPRIGHT -0.032, 0     →  0.512 … 0.768
//     ConsoleTexture04  0.032 wide  Anchor TOPRIGHT  0,      0     →  0.768 … 0.800
//
// — two runs of chrome with a deliberate GAP between them (0.343 … 0.459). And the bottom is
// four more (`BOTTOMLEFT`/`BOTTOMRIGHT`, `TexCoord` v 0.3125 … 1), which tile the full 0.8
// with no gap: that band is the console proper — the minimap frame, the portrait arch, the
// inventory and the command card, all drawn as one piece of art with the sockets punched
// through it as transparency. The HUD hangs its widgets in those holes (`CONSOLE_ZONES` in
// ui/hud.ts); the art itself is entirely this file's business.
//
// **Where the two bars go is not in any of those files** — each declares a size and no
// SetPoint, because `CGameUI` places them, exactly as it places the leaderboard. The strip is
// what gives the answer away: the bars are 0.34 and 0.338 wide, one console section each,
// with the gap left for the time-of-day indicator that hangs there. So the buttons sit hard
// left, the resources hard right, and the clock in the hole between them.
//
// **The whole console is held at the 4:3 box it was authored for, centred**, rather than
// stretched to the viewport the way the rest of the FDF layer spreads a menu (fdf/layout.ts
// fitBox). The older MPQ-era client did stretch — measured off the real client at 1424×720, its command
// cells come out 78 × 52.5 px, a 1.49× horizontal smear — and the game stopped doing it: at
// 1.30.4 the console is exactly `height × 4/3` centred (cells 78 × 78, square) with filler
// panels either side. That is the version we follow, and it is also what the art wants, since
// the top strip's five slices are a fixed run with a hole that only stays medallion-sized at
// the proportions they were drawn at. `SIDE_FILLER` below is the leftover width.

import type { DataSource } from "../vfs/types";
import type { Arg, FdfFrame, FdfProp } from "./fdf/parser";
import { type FdfLibrary } from "./fdf/library";
import { UI_HEIGHT, UI_WIDTH } from "./fdf/layout";
import { stageAspect } from "./stage";
import { mountFdfScreen, type FdfScreen } from "./fdf/render";
import { fitLine } from "./fdf/widgets";
import { wc3ToHtml } from "./wc3Text";
import type { ResourceKind } from "./hud";
import { isTopBarPiece, RESOURCE_KINDS, stockRect, type ResourceReadouts } from "../jass/index";
import { parseWar3Skins, skinValue, WAR3SKINS } from "../data/war3skins";
import { decodeGameText } from "../vfs/gameText";
import { blpToCanvas } from "../render/blputil";
import { BAND_ROW, CAP_WIDTH, PANEL_TEXELS, capRace, cutCap, isEndPiece, type CapSide } from "./consoleCaps";
import { GAME_FOLDER } from "../vfs/mods";
import { onGeneralKeysChange, rekeyed } from "../data/generalBinds";
import { HUD_SCALE_MIN, hudScale, hudSidePanels, onHudLayoutChange } from "./hudLayout";

/** The game's own side panels, laid behind a mod's console that has none (`rootFrame`). */
const GAME_WALL = "OW3GameSidePanel";

const CONSOLE_FDF = "UI\\FrameDef\\UI\\ConsoleUI.fdf";
const UPPER_BAR_FDF = "UI\\FrameDef\\UI\\UpperButtonBar.fdf";
const RESOURCE_BAR_FDF = "UI\\FrameDef\\UI\\ResourceBar.fdf";

/** The portrait's own frame, in the FDF's 0.8 × 0.6 space (`mountPortrait` says where from). */
const PORTRAIT_FRAME = { x: 0.2101, y: 0.0308, w: 0.0844, h: 0.09 } as const;

/** The bottom band's height, from `ConsoleUI.fdf`'s own `Height 0.176` — the tallest of its
 *  four bottom slices, which is the one that sets the band. Exported because the HUD sizes the
 *  box it hangs the minimap/portrait/command card in off exactly this (ui/hud.ts). */
export const CONSOLE_BAND_H = 0.176;

/**
 * Where we knowingly do NOT do what `ConsoleUI.fdf` says, in one place so it can be seen and
 * argued with. Everything else about the console is the file's and `war3skins.txt`'s.
 */
const CONSOLE_OVERRIDES = {
  /**
   * Hold the console at the 4:3 box it was drawn for instead of stretching it to the
   * viewport, and fill the leftover width either side.
   *
   * The FDF has no opinion here — it is written in a 0.8 × 0.6 space and something else
   * decides what that maps to. maps 0.8 to the whole screen, which on 16:9 smears every
   * command icon 1.49× wide (measured: 78 × 52.5 px cells). 1.30.4 stopped, and draws filler
   * panels in the gap instead. We follow 1.30.4.
   */
  holdAspect: true,
} as const;

/**
 * How far up the band the console ART reaches — the LOWEST top edge it has anywhere across
 * its width, measured off the decoded tiles (the two ends reach 0.1633, the middle section
 * with the arch and the info panel only 0.1317).
 *
 * It is the height of the flat black the game paints behind the whole console. The art is
 * full of holes — the minimap, the portrait arch, the info panel, the inventory and the
 * command card are all cut out of it as transparency — and no world ever shows through any of
 * them: they read as pure black behind the frame. Taking the lowest edge is what keeps that
 * backing from poking out ABOVE the art at the ends, where the world does show.
 */
const CONSOLE_ART_TOP = 0.1317;

/** The strip's frames are 0.032 tall, but the ART only fills the top 77% of that — measured
 *  off the decoded slice, whose last opaque row is 48 of 64. The remaining quarter is
 *  transparent, so centring the bars in the FRAME hangs them below the chrome you can see. */
const STRIP_ART = 0.032 * (49 / 64);

/** How far down the visible chrome the BUTTON bar sits: centred in the ART, not in the frame.
 *  Its plates are 0.022 tall and are raised chrome of their own — they span the strip rather
 *  than sit in one of its slots, so the art is what they line up against. */
const BAR_TOP = -(STRIP_ART - 0.022) / 2;

/**
 * The row of black slots the strip punches for the readout — the pills the icons and numbers
 * sit IN.
 *
 * Measured off the decoded strip tiles, which draw at the same 1 texel = 0.0005 world as the
 * rest of the console art (ui/hud.ts CONSOLE_ZONES): pure black from texel row 4 through 37,
 * with the stone rim on rows 3 and 38.
 */
const STRIP_SLOT_TOP = 4 * 0.0005;
const STRIP_SLOT_H = 34 * 0.0005;

/** `ResourceBar.fdf` gives every child of the bar the same box — `Anchor …, -0.003125` and
 *  the two templates' `Height 0.01640625` — so the whole readout is one row 0.0164 tall
 *  hanging 0.0031 below the frame's top, inside a frame (0.0218) taller than it. */
const RESOURCE_ROW_TOP = 0.003125;
const RESOURCE_ROW_H = 0.01640625;

/** Where the resource bar hangs: high enough that its ROW lands centred in the strip's slots.
 *  Centring the FRAME the way the button bar is centred is not the same thing — the frame is
 *  0.0054 taller than the row it carries, and hanging it that way left every icon and number
 *  riding 3px low in its slot, with the lumber tree's trunk drawn over the stone below its. */
const RESOURCE_TOP = -(STRIP_SLOT_TOP + (STRIP_SLOT_H - RESOURCE_ROW_H) / 2 - RESOURCE_ROW_TOP);

/** One screen pixel, in world units, at the height the UI is laid out for (0.6 world = the
 *  viewport's height; ~1042 px/world at 625 px tall). Nudges below are expressed through it
 *  so they stay the same visual size at any resolution instead of drifting. */
const PX = 0.6 / 625;

/** The button bar reads a hair right and low against the console art it sits in — the plates
 *  are drawn with their own shadow, so geometric centring is not visual centring. Trimmed by
 *  eye against the chrome: one pixel left, one up. */
const BUTTON_NUDGE_X = -1 * PX;
const BUTTON_NUDGE_Y = 1 * PX;

const s = (v: string): Arg => ({ s: v, n: null, str: true });
const word = (v: string): Arg => ({ s: v, n: null, str: false });
const num = (v: number): Arg => ({ s: String(v), n: v, str: false });
const prop = (key: string, ...args: Arg[]): FdfProp => ({ key, args });

/** The four panels the button bar opens — the same ones F9…F12 open. */
export type ConsolePanel = "quests" | "menu" | "allies" | "chat";

const EMPTY_PANELS: ReadonlySet<ConsolePanel> = new Set();

const BUTTONS: Array<{ frame: string; panel: ConsolePanel }> = [
  { frame: "UpperButtonBarQuestsButton", panel: "quests" },
  { frame: "UpperButtonBarMenuButton", panel: "menu" },
  { frame: "UpperButtonBarAlliesButton", panel: "allies" },
  { frame: "UpperButtonBarChatButton", panel: "chat" },
];

export interface ConsoleUiActions {
  openPanel(panel: ConsolePanel): void;
  /**
   * Which of the four buttons are dead RIGHT NOW — greyed with the FDF's own disabled face
   * (`UpperMenuButtonDisabledBackground` plus each button's `DisabledText` caption) and
   * unclickable with it.
   *
   * The reasons are the host's (a campaign, a modal panel, a script's dialog, a stopped
   * match — see mapViewer.deadPanels); the strip only draws the answer. Asked rather than
   * passed, and re-asked on every build AND every `refreshEnabled`, because the answer moves
   * mid-match and a resize rebuilds every frame from the FDF.
   */
  disabledPanels?(): ReadonlySet<ConsolePanel>;
  /** A caption for the fourth button other than the file's own "Chat (F12)" — `live` for its
   *  normal and moused-over faces, `dead` for the greyed one (the FDF keeps the same pair:
   *  `KEY_CHAT` / `CHAT`). Null: leave the file's. The match answers with the Log's. */
  chatCaption?(): { live: string; dead: string } | null;
  /** The "quest log has news" sparks (ui/questButtonFx.ts), to hang on the Quests button.
   *  Asked on every build, because a resize rebuilds the button it hangs on. */
  questGlow?(): HTMLElement | null;
  /** The selected unit's bust, which hangs UNDER the console's art (`mountPortrait`). */
  portrait?(): HTMLElement | null;
  /** The mouse is over one of the resource bar's four readouts (null: it has left the bar) —
   *  the HUD raises that readout's slab (GameHud.showResourceTip). */
  resourceHover?(kind: ResourceKind | null): void;
  /** The mouse is over the day/night medallion (false: it has left) — the HUD raises
   *  `TIME_OF_DAY_TOOLTIP` in the same slab (GameHud.showClockTip). */
  clockHover?(on: boolean): void;
  /** Put the day/night medallion in the slot the strip leaves for it (render/timeIndicator.ts).
   *  Returns false when there is no install to render the model from. */
  mountClock(slot: HTMLElement): boolean;
}

/** ResourceBar.fdf's own name for each number. */
const READOUT_FRAME: Record<ResourceKind, string> = {
  gold: "ResourceBarGoldText", lumber: "ResourceBarLumberText",
  supply: "ResourceBarSupplyText", upkeep: "ResourceBarUpkeepText",
};

/** What the resource readout shows. Formatted by the caller — the bar only places it. */
export interface ConsoleResources {
  gold: string;
  lumber: string;
  supply: string;
  /** The upkeep label, with its own colour code (hud.ts UPKEEP_KEY). */
  upkeep: string;
}

export class ConsoleUi {
  private screen: FdfScreen | null = null;
  private mounting = false;
  private shown = true;
  private last: ConsoleResources | null = null;

  /** `skin` is the war3skins.txt section the chrome is decorated from — the console art and
   *  the button atlas are per-RACE (`orc-console-buttonstates2.blp`, `OrcUITile01`). */
  constructor(
    private container: HTMLElement,
    private vfs: DataSource,
    private skin: string,
    private actions: ConsoleUiActions,
  ) {
    this.offLayout = onHudLayoutChange(() => this.placeBottom());
    this.offKeys = onGeneralKeysChange(() => this.applyKeys());
    void this.build();
  }
  private readonly offLayout: () => void;
  private readonly offKeys: () => void;

  /** The element the strip is drawn into, so the host can hang the clock in its gap. */
  element(): HTMLElement | null {
    return this.screen?.element ?? null;
  }

  /**
   * The two halves of the strip a MAP's script may take away (compat/frames.ts):
   *
   *  · `BlzHideOriginFrames(true)` hides the game's ORIGIN frames, and of those this strip holds
   *    the system buttons (ORIGIN_FRAME_SYSTEM_BUTTON — Quests/Menu/Allies/Chat). The console art
   *    and the resource bar go with the same call, through `setArtVisible` (compat/stockFrames.ts).
   *  · `ConsoleUIBackdrop` is "additional BACKDROP Blizzard added for the Bottom UI … not hidden
   *    by BlzHideOriginFrames" (same thread) — our flat black behind the bottom console
   *    (`backing`), which a map hides by name: Test of Balance does, around its intro.
   *
   * Both re-applied on every build, since a resize rebuilds the strip.
   */
  setOriginHidden(hidden: boolean): void {
    this.originHidden = hidden;
    this.applyScriptHides();
  }
  setBackdropVisible(on: boolean): void {
    this.backdropShown = on;
    this.applyScriptHides();
  }
  /**
   * The console ART itself, a half at a time: 1.32 named the two bands `ConsoleTopBar` and
   * `ConsoleBottomBar`, and a map with a HUD of its own hides both by name (Gaias Retaliation;
   * compat/stockFrames.ts). The top half takes everything that hangs in it — the resource
   * readout, the four buttons and the day/night medallion — which is what the real client is
   * left showing with that map: nothing along the top edge at all.
   */
  setArtVisible(top: boolean, bottom: boolean): void {
    if (top === this.artTop && bottom === this.artBottom) return;
    this.artTop = top;
    this.artBottom = bottom;
    this.applyScriptHides();
  }
  private artTop = true;
  private artBottom = true;
  private originHidden = false;
  private backdropShown = true;
  private applyScriptHides(screen: FdfScreen | null = this.screen): void {
    if (!screen) return;
    // Which half a piece belongs to is where it IS: the strip is one frame carrying two runs
    // of texture told apart only by their anchors (see the header), and the bars and the clock
    // are hung on it afterwards.
    const root = screen.frame("ConsoleUI") ?? screen.element;
    const box = root.getBoundingClientRect();
    if (box.height > 0) {
      const mid = box.top + box.height / 2;
      for (const el of new Set<Element>([...root.children, ...screen.element.children])) {
        if (el === root || !(el instanceof HTMLElement) || el === this.actions.portrait?.()) continue; // the HUD says when the bust shows
        const r = el.getBoundingClientRect();
        if (!r.width && !r.height) continue;
        el.style.visibility = ((r.top + r.bottom) / 2 < mid ? this.artTop : this.artBottom) ? "" : "hidden";
      }
    }
    const buttons = screen.frame("UpperButtonBarFrame");
    if (buttons) buttons.style.visibility = this.originHidden || !this.artTop ? "hidden" : "";
    for (const el of screen.element.querySelectorAll<HTMLElement>(".console-backing")) el.style.visibility = this.backdropShown && this.artBottom ? "" : "hidden";
  }

  /**
   * A WATCHER's strip (issue #168): nothing but the day/night medallion and the stone bridge it
   * hangs in. The observer HUD (ui/observerHud.ts) has its own Menu and Chat buttons and its own
   * scoreboard, and the bottom console is a player's instrument — so the rest of the art, the
   * resource bar (which would read a watcher's empty bank) and the four buttons all go.
   */
  setObserver(on: boolean): void {
    this.observer = on;
    this.applyObserver();
  }
  private observer = false;
  private applyObserver(screen: FdfScreen | null = this.screen): void {
    screen?.element.classList.toggle("fdf-observer", this.observer);
  }

  setVisible(on: boolean): void {
    this.shown = on;
    const el = this.screen?.element;
    if (el) el.style.display = on ? "" : "none";
    if (on) this.applyScriptHides(); // measured, so it could not be applied while hidden
  }

  /** Re-ask `disabledPanels` and redress the four buttons. Applied in place — a rebuild would
   *  decode the strip's textures again for a state change that is two CSS classes. */
  refreshEnabled(): void {
    this.applyEnabled();
  }

  /** Grey whichever of the four buttons this moment has no use for. Called on every BUILD as
   *  well as on every refresh, because a resize rebuilds every frame from the FDF and hands
   *  them all back enabled. */
  private applyEnabled(screen: FdfScreen | null = this.screen): void {
    if (!screen) return;
    const dead = this.actions.disabledPanels?.() ?? EMPTY_PANELS;
    for (const b of BUTTONS) screen.setEnabled(b.frame, !dead.has(b.panel));
    this.applyChatCaption(screen);
    this.applyKeys(screen);
  }

  /** The words that print a button's key ("F10"), and which of the game's they were. */
  private keyWords = new WeakMap<Text, string>();

  /** Print the player's own key on the four buttons where they gave one (data/generalBinds.ts). */
  private applyKeys(screen: FdfScreen | null = this.screen): void {
    for (const b of BUTTONS) {
      const button = screen?.frame(b.frame);
      if (!button) continue;
      const walk = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
        const stock = this.keyWords.get(n) ?? n.data;
        if (!/^F(9|1[0-2])$/.test(stock)) continue;
        this.keyWords.set(n, stock);
        n.data = rekeyed(`|cffffffff${stock}|r`).slice(10, -2);
      }
    }
  }

  /** Re-word the fourth button where the host says it is something else (`chatCaption`). The
   *  three stacked captions are the same words in three colours (renderSimpleButtonLayers),
   *  so only their text is replaced and the template's font and colour stay. */
  private applyChatCaption(screen: FdfScreen): void {
    const caption = this.actions.chatCaption?.();
    const button = screen.frame("UpperButtonBarChatButton");
    if (!caption || !button) return;
    // Asked again with every `refreshEnabled` (a resize rebuilds the button, and the host's
    // strings may land after the strip's first build), so written only when the answer is news to this button.
    if (button.dataset.caption === caption.live) return;
    button.dataset.caption = caption.live;
    this.keyWords = new WeakMap(); // new words, with the game's key in them again
    for (const label of button.querySelectorAll<HTMLElement>(".fdf-simple-text > span")) {
      const dead = label.parentElement?.classList.contains("fdf-simple-text-dis");
      label.innerHTML = wc3ToHtml(dead ? caption.dead : caption.live);
    }
  }

  /** Hang the quest glow on the Quests button (again — see `questGlow`). Public because the
   *  HUD that owns the glow is built AFTER the strip, and says so when it is. */
  mountQuestGlow(screen: FdfScreen | null = this.screen): void {
    const glow = this.actions.questGlow?.();
    const button = screen?.frame("UpperButtonBarQuestsButton");
    if (glow && button && glow.parentElement !== button) button.appendChild(glow);
  }

  /** Push the current resource figures. Cheap to call every frame: it only writes the four
   *  strings when one of them actually changed. */
  update(next: ConsoleResources): void {
    const prev = this.last;
    // A readout the map's script has written over is the script's until the ENGINE has something
    // new to say there: the game writes a number into its frame when the number changes, not every
    // frame, so whichever wrote last is what is on screen. Risk Europe's turn and seconds stand
    // because nobody on that map has food or upkeep to change.
    let wrote = false;
    for (const kind of RESOURCE_KINDS) {
      if (prev && prev[kind] !== next[kind]) this.script?.[kind]?.engineWrote(next[kind]);
      const text = this.script?.[kind]?.text;
      if (text !== this.wrote[kind]) {
        this.wrote[kind] = text;
        wrote = true;
      }
    }
    if (prev && !wrote && prev.gold === next.gold && prev.lumber === next.lumber
      && prev.supply === next.supply && prev.upkeep === next.upkeep) return;
    this.last = next;
    this.paint();
  }

  /** The resource bar as the map's script has re-dressed it (compat/stockFrames.ts). */
  setScriptResources(script: ResourceReadouts | null): void {
    if (!script && !this.script) return;
    this.script = script;
    this.applyScriptResources();
    this.paint();
  }
  private script: ResourceReadouts | null = null;
  private wrote: Partial<Record<ResourceKind, string>> = {};

  /** Put each readout where the script pinned it, and take away what it hid. Again on every build:
   *  a resize lays the bar out from the file. */
  private applyScriptResources(screen: FdfScreen | null = this.screen): void {
    const bar = screen?.frame("ResourceBarFrame");
    if (!screen || !bar) return;
    const stage = screen.element.getBoundingClientRect();
    const host = bar.getBoundingClientRect();
    // The stage is what the page LAYS OUT; its rects carry the stage's own CSS scale.
    const css = bar.offsetWidth > 0 ? host.width / bar.offsetWidth : 1;
    const k = stage.height / UI_HEIGHT; // screen pixels per world unit
    for (const kind of RESOURCE_KINDS) {
      const s = this.script?.[kind];
      const el = screen.frame(READOUT_FRAME[kind]);
      if (!el) continue;
      el.style.visibility = s?.shown === false ? "hidden" : "";
      const zone = bar.querySelector<HTMLElement>(`.console-resource-hover[data-kind="${kind}"]`);
      if (zone) zone.style.display = s?.hover === false ? "none" : "";
      if (!s?.at) continue;
      const r = stockRect({ shown: true, alpha: 1, scale: 1, moved: true, ...s.at }, el.offsetWidth * css / k, el.offsetHeight * css / k);
      el.style.left = `${(stage.left + stage.width / 2 + (r.x - UI_WIDTH / 2) * k - host.left) / css}px`;
      el.style.top = `${(stage.bottom - (r.y + r.h) * k - host.top) / css}px`;
    }
  }

  /** Where a piece of the top bar is on screen, by its FrameDef name, for the frames a map pins to
   *  one (compat/frames.ts `isTopBarPiece`). */
  pieceBox(name: string): DOMRect | null {
    return isTopBarPiece(name) ? this.screen?.frame(name)?.getBoundingClientRect() ?? null : null;
  }

  /**
   * The four readouts answer the mouse, as the game's own do (hovering one raises its slab).
   *
   * The bar is a SIMPLEFRAME whose icons and strings take no pointer, so each readout gets a
   * zone of its own laid over it: from where the previous one ends to the right edge of its own
   * number — the icon and the figure together, in the file's own positions (read off the frames
   * the renderer just placed, never retyped). Rebuilt with the strip, like everything else here.
   */
  private hoverZones(screen: FdfScreen): void {
    const bar = screen.frame("ResourceBarFrame");
    if (!bar || !this.actions.resourceHover) return;
    let left = 0;
    for (const kind of RESOURCE_KINDS) {
      const el = screen.frame(READOUT_FRAME[kind]);
      if (!el) continue;
      const right = parseFloat(el.style.left) + parseFloat(el.style.width);
      const zone = document.createElement("div");
      zone.className = "console-resource-hover";
      zone.dataset.kind = kind;
      zone.style.left = `${left}px`;
      zone.style.width = `${Math.max(0, right - left)}px`;
      zone.addEventListener("pointerenter", () => this.actions.resourceHover?.(kind));
      zone.addEventListener("pointerleave", () => this.actions.resourceHover?.(null));
      bar.appendChild(zone);
      left = right;
    }
  }

  /** `screen` is passed in rather than read off `this`, because the build hook fires from
   *  inside `mountFdfScreen` — before the field it would read has been assigned. */
  private paint(screen: FdfScreen | null = this.screen): void {
    const r = this.last;
    if (!screen || !r) return;
    // The upkeep's colour is in its string.
    for (const kind of RESOURCE_KINDS) screen.setText(READOUT_FRAME[kind], this.script?.[kind]?.text ?? r[kind]);
    // The upkeep label is the one readout a MAP rewrites (war3mapSkin.txt [FrameDef]
    // `UPKEEP_NONE`…), and its frame is a fixed 0.0758 × 0.0164 box: one line. DotA puts its
    // version there ("v6.77b AI 1.1.7 Fun 2.7c"), which wrapped onto a second line the box
    // has no room for. Same policy as every one-line label: shrink to fit, ellipsis last.
    const upkeep = screen.frame("ResourceBarUpkeepText");
    if (upkeep) fitLine(upkeep);
  }

  /**
   * Hang the day/night medallion in the hole the strip leaves for it.
   *
   * The indicator is a MODEL rather than a frame, so it is not in the FrameDef and something
   * has to place it — and only the strip knows where the hole is. It lives INSIDE this
   * overlay rather than in the HUD for one reason: the game stage is a TRANSFORMED element,
   * so viewport coordinates mean nothing to an absolutely-positioned child of the HUD, and
   * neither `absolute` nor `fixed` there lands on a rect measured out here. Sharing the
   * overlay makes the two the same coordinate space and the question disappears.
   *
   * Rebuilt with the strip, so a resize re-places it.
   */
  private mountClock(screen: FdfScreen | null = this.screen): void {
    const overlay = screen?.element;
    const filler = this.gapFiller(screen);
    if (!overlay || !filler) return;
    filler.classList.add("console-clock-bridge"); // the one piece a watcher's strip keeps
    const gap = filler.getBoundingClientRect();
    const host = overlay.getBoundingClientRect();

    // Re-use the slot across rebuilds. Emptying the overlay DETACHES it but does not destroy
    // it, so appending the same element back moves it — and the medallion's canvas, and the
    // live WebGL context and loaded model with it. Building a fresh one instead would make the
    // host re-read the MDX on every resize, which blanks the indicator for as long as that
    // takes and thrashes badly while a window edge is being dragged.
    const reused = this.clockSlot !== null;
    const slot = this.clockSlot ?? document.createElement("div");
    if (!reused) {
      slot.className = "hud-clock hud-clock-skinned";
      // The slot is click-through (its box overhangs the map either side of the ring), so the
      // hover is taken by a disc over the orb alone, and raises the game's own slab over the
      // console (GameHud.showClockTip) rather than our floating hint.
      const hit = document.createElement("div");
      hit.className = "hud-clock-hit";
      hit.addEventListener("pointerenter", () => this.actions.clockHover?.(true));
      hit.addEventListener("pointerleave", () => this.actions.clockHover?.(false));
      slot.appendChild(hit);
    }
    slot.style.left = `${gap.left - host.left}px`;
    slot.style.top = `${gap.top - host.top}px`;
    slot.style.width = `${gap.width}px`;
    overlay.appendChild(slot);
    if (reused) return;
    if (this.actions.mountClock(slot)) this.clockSlot = slot;
    else slot.remove();
  }

  /** The medallion's slot, kept across rebuilds so its model is loaded once. */
  private clockSlot: HTMLElement | null = null;

  /** The frame that spans the hole — the same rect the medallion wants. */
  private gapFiller(screen: FdfScreen | null = this.screen): HTMLElement | null {
    const el = screen?.element;
    if (!el) return null;
    // The bridge is the only unnamed TEXTURE placed by two opposing SetPoints, so it is the
    // one strip child whose left edge is not the screen's and whose right edge is not either.
    const bars = el.querySelectorAll<HTMLElement>('[data-frame="UpperButtonBarFrame"], [data-frame="ResourceBarFrame"]');
    if (bars.length < 2) return null;
    const leftEnd = bars[0].getBoundingClientRect().right;
    const rightStart = bars[1].getBoundingClientRect().left;
    for (const f of el.querySelectorAll<HTMLElement>(".fdf-frame")) {
      const r = f.getBoundingClientRect();
      if (Math.abs(r.left - leftEnd) < 12 && Math.abs(r.right - rightStart) < 12 && r.width > 8) return f;
    }
    return null;
  }

  dispose(): void {
    this.offLayout();
    this.offKeys();
    this.offKeys?.();
    this.screen?.dispose();
    this.screen = null;
    // The host owns the clock object itself and tears it down with the match; this only
    // drops our hold on its slot, so a new bar builds a new one.
    this.clockSlot?.remove();
    this.clockSlot = null;
  }

  private async build(): Promise<void> {
    if (this.mounting) return;
    this.mounting = true;
    try {
      // Every button binds; which of them ANSWERS is `applyEnabled`'s business. A disabled
      // frame takes no pointer events at all (`.fdf-disabled`), so a bound handler on a grey
      // button is unreachable — and binding unconditionally is what lets the pause turn one
      // off and back on without rebuilding the strip.
      const handlers: Record<string, () => void> = {};
      for (const b of BUTTONS) handlers[b.frame] = () => this.actions.openPanel(b.panel);
      const prev = this.screen;
      const screen = await mountFdfScreen({
        container: this.container,
        vfs: this.vfs,
        fdfPath: CONSOLE_FDF,
        includeFdf: [UPPER_BAR_FDF, RESOURCE_BAR_FDF],
        rootFrame: "ConsoleUI",
        overlayClass: "fdf-ingame fdf-topbar",
        skin: this.skin,
        // Centred at the root's own 0.8×0.6, so the console keeps the proportions it was drawn
        // at and the fillers take the leftover width (see rootFrame + CONSOLE_OVERRIDES).
        centerRoot: CONSOLE_OVERRIDES.holdAspect,
        buildRoot: (lib) => this.rootFrame(lib),
        handlers,
        // A resize REBUILDS the whole screen — the overlay is emptied and every frame is made
        // again — so anything the strip put there by hand has to go back. That is the numbers,
        // and the medallion: left out, the clock's canvas was thrown away on the first resize
        // while the renderer kept drawing into the detached one, and the indicator simply went
        // blank. Both are restored here rather than after the mount, because this is the hook
        // that runs on EVERY build instead of only the first.
        onBuild: (built) => {
          this.backing(built);
          this.mountPortrait(built);
          this.caps(built);
          this.placeBottom(built);
          this.paint(built);
          this.hoverZones(built);
          this.applyScriptResources(built);
          this.mountClock(built);
          this.applyScriptHides(built); // after the clock: it sorts what hangs in each half
          this.applyEnabled(built);
          this.mountQuestGlow(built);
          this.applyObserver(built);
          this.applyKeys(built);
        },
      });
      prev?.dispose();
      this.screen = screen;
      this.setVisible(this.shown);
    } catch (err) {
      console.warn("[topbar] could not mount the FDF strip:", err);
      this.screen = null;
    } finally {
      this.mounting = false;
    }
  }

  /** This skin's console tile path up to its number (`UI\\Console\\Orc\\OrcUITile0`), read off
   *  the one tile every build names, or null when the skin names none. */
  private sideTile(): string | null {
    const bytes = this.vfs.rawBytes(WAR3SKINS);
    if (!bytes) return null;
    const skins = parseWar3Skins(decodeGameText(bytes));
    const tile = skinValue(skins, this.skin, "ConsoleTexture04") ?? skinValue(skins, "Default", "ConsoleTexture04");
    const m = tile ? /^(.*UITile0)4(\.blp)?$/i.exec(tile) : null;
    return m ? m[1] : null;
  }

  /**
   * The whole console: every `Texture` `ConsoleUI` declares — the top strip AND the bottom
   * band — plus the medallion bridge, the two bars anchored to the strip's ends, and the side
   * fillers that carry both bands out to a 16:9 screen's edges.
   */
  private rootFrame(lib: FdfLibrary): FdfFrame {
    const console = lib.resolveRoot("ConsoleUI");
    if (!console) throw new Error('FDF: frame "ConsoleUI" not found');
    const children = console.children.slice();

    // Close the seam behind the medallion. The two runs stop either side of a 0.116-wide
    // hole, and the TimeIndicator model that hangs there does NOT square it off — its frame
    // is an arch, narrower at the top and inset from the canvas it renders into, so bare map
    // showed in two slivers beside it. The file has the piece: `ConsoleTexture02` appears
    // TWICE, once as its left end (TexCoord 0 … 0.34) and once as its right (0.793 … 1), and
    // the middle those two are the ends OF is what belongs between them. It is 0.116 wide and
    // sits entirely UNDER the medallion, so nothing about it reads as stretched.
    children.push({
      type: "TEXTURE",
      name: "",
      inherits: null,
      withChildren: false,
      props: [
        prop("File", s("ConsoleTexture02")),
        prop("TexCoord", num(0.33984375), num(0.79296875), num(0), num(0.125)),
        prop("AlphaMode", s("ALPHAKEY")),
        prop("Height", num(0.032)),
        // Opposing points, so it solves to exactly the hole: the left run ends at
        // 0.256 + 0.087, the right one starts 0.288 + 0.053 in from the right edge.
        prop("SetPoint", word("TOPLEFT"), s("ConsoleUI"), word("TOPLEFT"), num(0.343), num(0)),
        prop("SetPoint", word("TOPRIGHT"), s("ConsoleUI"), word("TOPRIGHT"), num(-0.341), num(0)),
      ],
      children: [],
    });

    // The WIDE console's side panels, for an install from before 1.29 (docs/versions.md). 1.29
    // drew the console for widescreen by adding a tile either side of both bands
    // (`ConsoleTexture05`/`06`); an older `ConsoleUI.fdf` stops at the 4:3 box and the map
    // shows past its ends. The four frames below are 1.30.4's own, to the number; the art is
    // the race's `UITile05`/`06`, which such an install lacks and vfs/derivedArt.ts makes from
    // its `UITile04` — named by PATH, since its war3skins.txt has no key for them either.
    const edge = this.sideTile();
    // Under a mod whose console ends by itself (`isEndPiece`) the wall is the game's own, behind the
    // mod's end pieces: they are what the option leaves, and the wall is what it adds.
    const wall = edge && this.modEnds ? GAME_FOLDER + edge : edge;
    const side = (file: string, h: number, v0: number, v1: number, point: string, dx: number): void => {
        children.push({
          type: "TEXTURE",
          name: file.startsWith(GAME_FOLDER) ? GAME_WALL : "",
          inherits: null,
          withChildren: false,
          props: [
            prop("File", s(file)),
            prop("Width", num(0.256)),
            prop("Height", num(h)),
            prop("TexCoord", num(0), num(1), num(v0), num(v1)),
            prop("AlphaMode", s("ALPHAKEY")),
            prop("Anchor", word(point), num(dx), num(0)),
          ],
          children: [],
        });
    };
    if (edge && !JSON.stringify(console.children).includes("ConsoleTexture05")) {
      side(`${edge}5`, 0.032, 0, 0.125, "TOPLEFT", -0.256);
      side(`${edge}6`, 0.032, 0, 0.125, "TOPRIGHT", 0.256);
      side(`${edge}5`, 0.176, 0.3125, 1, "BOTTOMLEFT", -0.256);
      side(`${edge}6`, 0.176, 0.3125, 1, "BOTTOMRIGHT", 0.256);
    }
    // Past 16:9 (a 21:9 or 32:9 window, which the stage fills — ui/stage.ts) the stage is wider than the two side panels reach
    // (0.8 + 2 × 0.256 = an aspect of 2.19 at 0.6 tall), so the same panels are laid again
    // further out, three more a side — wide enough for 32:9 and past it. Inside 16:9 they are
    // all outside the stage and clipped with it. The panel is a run of masonry, so the copies
    // meet as more of the same wall. The bottom band can be drawn SMALLER ("HUD Scale",
    // `placeBottom`), and then its panels have that much more to fill: as many as the smallest
    // console needs on this stage.
    if (wall) {
      const first = wall === edge ? 2 : 1;
      const at = children.length;
      for (let k = first; k <= 4; k++) {
        side(`${wall}5`, 0.032, 0, 0.125, "TOPLEFT", -0.256 * k);
        side(`${wall}6`, 0.032, 0, 0.125, "TOPRIGHT", 0.256 * k);
      }
      const reach = (UI_HEIGHT * stageAspect()) / 2 / (HUD_SCALE_MIN / 100) - UI_WIDTH / 2;
      for (let k = first; k <= Math.max(4, Math.ceil(reach / 0.256)); k++) {
        side(`${wall}5`, 0.176, 0.3125, 1, "BOTTOMLEFT", -0.256 * k);
        side(`${wall}6`, 0.176, 0.3125, 1, "BOTTOMRIGHT", 0.256 * k);
      }
      if (first === 1) children.unshift(...children.splice(at)); // behind the mod's
    }

    const bar = (name: string, point: "TOPLEFT" | "TOPRIGHT", dx: number, dy: number): void => {
      const frame = lib.resolveRoot(name);
      if (!frame) return;
      children.push({
        ...frame,
        props: [
          ...frame.props.filter((p) => p.key !== "SetPoint"),
          prop("SetPoint", word(point), s("ConsoleUI"), word(point), num(dx), num(dy)),
        ],
      });
    };
    bar("UpperButtonBarFrame", "TOPLEFT", BUTTON_NUDGE_X, BAR_TOP + BUTTON_NUDGE_Y);
    bar("ResourceBarFrame", "TOPRIGHT", 0, RESOURCE_TOP);


    // Give the console the 4:3 box the file was authored for, CENTRED, rather than letting it
    // fill the viewport. The rest of the FDF layer deliberately stretches to the screen's
    // edges (fdf/layout.ts fitBox), and that is right for a menu; it is wrong here, because
    // this art does not tile — pulling the two runs apart to the screen's corners opens a
    // hole in the middle that nothing in the file is meant to cover, and it smears every
    // command icon sideways. Held at its own proportions it sits centred with the fillers
    // either side, the gap between the runs comes out exactly the width of the medallion that
    // hangs in it, and the command card's cells stay square (they are 0.0438 × 0.0437 in the
    // file — square in WORLD units, so only an isotropic fit keeps them square on screen).
    return {
      ...console,
      props: [
        ...console.props.filter((p) => p.key !== "Width" && p.key !== "Height"),
        prop("Width", num(UI_WIDTH)),
        prop("Height", num(UI_HEIGHT)),
      ],
      children,
    };
  }

  /**
   * Lay the flat black in behind the console.
   *
   * It is what every socket the art punches through reads as: no world ever shows through the
   * minimap, the portrait arch, the info panel or the command card, all of which are cut out
   * of the stone as transparency.
   *
   * It stops at the console's own edges. Both bands used to run the full width of the game
   * frame, standing in for the filler panels 1.30.4 draws in the widescreen gap (the older client has no
   * texture for them, so they were left blank) — but a blank black slab either side of the
   * console is not a filler panel, it is a black slab, and it read as one (issue #96). With
   * nothing to put there, the battlefield is the better answer; the console keeps its backing
   * and the gap goes back to being the game.
   *
   * These are children of the ROOT FRAME rather than of the overlay, which is what makes them
   * stop at the console: the root is the 4:3 box `rootFrame` builds and `centerRoot` centres,
   * so `left/right: 0` inside it is exactly the console's span. And they belong to THIS
   * overlay rather than to the HUD, which is not a preference: the HUD is built after the
   * console and stacks over it (render/mapViewer.ts says so), so a black rect put there would
   * cover the stone instead of backing it.
   */
  private backing(screen: FdfScreen): void {
    const root = screen.frame("ConsoleUI") ?? screen.element;
    for (const [cls, h] of [["console-backing", CONSOLE_ART_TOP], ["console-backing-top", STRIP_ART]] as const) {
      const el = document.createElement("div");
      el.className = cls;
      el.style.height = `${(h / UI_HEIGHT) * 100}%`;
      root.prepend(el);
    }
  }

  /**
   * Stand the selected unit's bust between the black backing and the stone, so that each race's
   * own arch cuts it: the engine draws the portrait first and the console over it. In front of the
   * art it needed a rounded rectangle to stand in for the arch, which is straight-sided on the
   * orc's console and leafy on the night elf's. Its clicks stay with the HUD (`.hud-portrait`).
   *
   * The FRAME is wider and taller than the hole on every side. Its centre and size are measured:
   * a bust rendered from its model's own camera and fitted over a screenshot of the 1.30.4 client
   * (Troll Headhunter) gives the middle of the picture, and the scale gives the height once the
   * field of view is known (modelViewer.ts `verticalFov`).
   *
   * Public for the reason `mountQuestGlow` is: the strip may have built before there was a HUD.
   */
  mountPortrait(screen: FdfScreen | null = this.screen): void {
    const root = screen?.frame("ConsoleUI");
    const bust = this.actions.portrait?.();
    if (!root || !bust) return;
    const pct = (v: number, of: number): string => `${(v / of) * 100}%`;
    bust.classList.add("console-portrait");
    bust.style.left = pct(PORTRAIT_FRAME.x, UI_WIDTH);
    bust.style.top = pct(UI_HEIGHT - PORTRAIT_FRAME.y - PORTRAIT_FRAME.h, UI_HEIGHT);
    bust.style.width = pct(PORTRAIT_FRAME.w, UI_WIDTH);
    bust.style.height = pct(PORTRAIT_FRAME.h, UI_HEIGHT);
    this.bandRects.delete(bust); // a rebuild is another size of console
    const backing = root.querySelector(".console-backing");
    if (backing) backing.after(bust);
    else root.prepend(bust);
    if (screen === this.screen) this.placeBottom(screen); // a build places the band itself, next
  }

  /**
   * Hang the console's two END CAPS where its side panels meet it: what finishes it off with
   * "HUD Sidepanels" unticked (ui/consoleCaps.ts, which is where their outlines are drawn). Cut
   * from the very panels this console draws, once per console, and laid over their place;
   * `placeBottom` shows them or the panels.
   */
  private caps(screen: FdfScreen): void {
    const root = screen.frame("ConsoleUI");
    if (!root) return;
    this.capArt ??= this.cutCaps();
    for (const side of ["left", "right"] as const) {
      const art = this.capArt[side];
      if (!art) continue;
      const el = document.createElement("div");
      el.className = "console-cap";
      el.dataset.side = side;
      el.style.width = `${(CAP_WIDTH / UI_WIDTH) * 100}%`;
      el.style.height = `${(CONSOLE_BAND_H / UI_HEIGHT) * 100}%`;
      el.style.left = side === "left" ? `${(-CAP_WIDTH / UI_WIDTH) * 100}%` : "100%";
      el.style.bottom = "0";
      el.style.backgroundImage = `url(${art})`;
      root.append(el);
    }
  }
  private capArt: Partial<Record<CapSide, string>> | null = null;

  /** A mod's console that ends by itself, over a game whose own panels can stand behind it. */
  private get modEnds(): boolean {
    return (this.modEndsFound ??= ((): boolean => {
      const edge = this.sideTile();
      if (!edge || !this.vfs.exists(`${GAME_FOLDER}${edge}5.blp`)) return false;
      const canvas = this.sidePanel(edge, 5);
      const g = canvas?.getContext("2d");
      if (!canvas || !g) return false;
      const top = Math.round((canvas.height * BAND_ROW) / PANEL_TEXELS);
      const px = g.getImageData(0, top, canvas.width, canvas.height - top).data;
      return isEndPiece(px.filter((_, i) => i % 4 === 3), canvas.width, "left");
    })());
  }
  private modEndsFound: boolean | null = null;

  private sidePanel(edge: string, n: 5 | 6): HTMLCanvasElement | null {
    const bytes = this.vfs.rawBytes(`${edge}${n}.blp`);
    return bytes ? blpToCanvas(bytes, { reviveDeadAlpha: true }) : null;
  }

  private cutCaps(): Partial<Record<CapSide, string>> {
    const out: Partial<Record<CapSide, string>> = {};
    const edge = this.sideTile();
    const race = edge ? capRace(edge) : null;
    if (!edge || !race || this.modEnds) return out;
    // Whether the panels are the game's or the ones we drew for an install from before 1.29, told
    // by what `rootFrame` tells it by: such an install's console names no fifth tile.
    const fdf = this.vfs.rawBytes(CONSOLE_FDF);
    const remake = !!fdf && !decodeGameText(fdf).includes("ConsoleTexture05");
    for (const [side, n] of [["left", 5], ["right", 6]] as const) {
      const panel = this.sidePanel(edge, n);
      if (panel) out[side] = cutCap(panel, race, side, remake).toDataURL();
    }
    return out;
  }

  /**
   * Lay the bottom band out at the player's "HUD Scale", and show its side panels or its end caps
   * (ui/hudLayout.ts). Everything that stands in the band is shrunk toward the middle of the
   * screen's bottom edge, which is where the HUD shrinks its half (`.hud-console` in style.css);
   * the top strip is not touched.
   *
   * It moves the boxes the build made rather than scaling them with a CSS transform: a
   * transformed tile is anti-aliased along its edges, and the console's four would show a hairline
   * of map where they meet. Moved, each edge is snapped to a pixel by the browser as it is at full
   * size. So a drag of the slider rebuilds nothing either.
   */
  private placeBottom(screen: FdfScreen | null = this.screen): void {
    const root = screen?.frame("ConsoleUI");
    if (!root) return;
    const W = parseFloat(root.style.width), H = parseFloat(root.style.height);
    if (!(W > 0 && H > 0)) return;
    const s = hudScale();
    const panels = hudSidePanels();
    const capped = !!this.capArt?.left;
    for (const el of root.children) {
      if (!(el instanceof HTMLElement)) continue;
      let r = this.bandRects.get(el);
      if (!r) {
        // As the build placed it. A frame's box is in pixels; ours (the backing, the caps) are
        // percentages of the root, pinned to its bottom.
        const px = (v: string, of: number): number => (v.endsWith("%") ? (parseFloat(v) / 100) * of : parseFloat(v));
        const h = px(el.style.height, H);
        const backing = el.classList.contains("console-backing");
        const ours = backing || el.classList.contains("console-cap");
        r = { left: backing ? 0 : px(el.style.left, W), top: ours ? H - h : px(el.style.top, H), w: backing ? W : px(el.style.width, W), h };
        this.bandRects.set(el, r);
      }
      if (!(r.top >= H / 2)) continue; // the strip along the top (or a piece with no box)
      el.style.left = `${W / 2 + (r.left - W / 2) * s}px`;
      el.style.top = `${H + (r.top - H) * s}px`;
      el.style.width = `${r.w * s}px`;
      el.style.height = `${r.h * s}px`;
      el.style.right = el.style.bottom = "auto";
      const cap = el.classList.contains("console-cap");
      const panel = !cap && (r.left + r.w <= 0.5 || r.left >= W - 0.5);
      if (cap) el.style.display = panels ? "none" : "";
      else if (panel) el.style.display = panels || !(this.modEnds ? el.dataset.frame === GAME_WALL : capped) ? "" : "none";
    }
    if (screen === this.screen) this.applyScriptHides(); // measured, and what was away is back
  }
  /** Where the build put each piece of the bottom band, at full size. */
  private readonly bandRects = new WeakMap<HTMLElement, { left: number; top: number; w: number; h: number }>();
}
