// The game's OWN console frames, as a map's script may move and hide them (docs/map-compatibility.md).
//
// A map built on the 1.32 frame API does not only add panels of its own (compat/frames.ts): a
// full custom HUD takes the stock console APART. Gaias Retaliation hides the console art, lifts
// the twelve command buttons out of their 4 × 3 card into one row, shrinks the inventory, floats
// the minimap, and scatters the info panel's icons around bars of its own — every one of them a
// frame it found by NAME (`CommandButton_7`, `InfoPanelIconBackdrop`) or by origin type and then
// called `BlzFrameSetAbsPoint` / `BlzFrameSetScale` / `BlzFrameSetVisible` on.
//
// Our console is not built out of those frames (ui/hud.ts is DOM hung in the sockets of
// `ConsoleUI.fdf`), so this file is the dictionary between the two: which of OUR widgets a stock
// frame name means, and — read off the frame model — where the script has put it and whether it
// is on screen. Pure: no DOM, no runtime, so it is testable in Node; ui/hud.ts and
// ui/consoleUi.ts apply what `stockLayout` returns.
//
// **The frame NAMES are Reforged's** (1.32 named the console's pieces so that scripts could find
// them); a 1.30.4 install has no such frames, which is exactly why this is a compat table and
// not something read from the install. They are quoted from the scripts that use them.
//
// **Visibility is read off OUTCOMES, not off the engine's hierarchy**, which nothing we may read
// states. `BlzHideOriginFrames(true)` takes the whole console away; a script then brings pieces
// back, and it does that in two ways — by showing the piece (`BlzFrameSetVisible(minimap, true)`)
// or by re-parenting it out from under what was hidden (`BlzFrameSetParent(CommandBarFrame,
// ConsoleUI)`, after which Gaias's command buttons are on screen without ever being shown by
// name; checked against a recording of the real client). So a piece hidden by that call is back
// once the script has TOUCHED it, or its container, in either way since. A parent's own
// visibility is deliberately not consulted for a stock piece: the same script parents the
// minimap to a `ConsoleUIBackdrop` it has just hidden, and the minimap shows. A parent that is one
// of the MAP's own frames is: Kobold Kingdom hangs the minimap on its skill bar, and it goes and
// comes with that bar.

import type { FrameModel, FrameObj } from "./frames";
import { firstProp, numProp } from "../ui/fdf/library";

/** Every piece of our console a script can reach. */
export type StockWidget =
  | "minimap" | "minimapButtons" | "portrait" | "hpText" | "manaText" | "heroBar"
  | "commandBar" | `command${number}` | "inventoryBar" | `item${number}` | "inventoryCover"
  | "infoPanel" | "name" | "class" | "attack" | "armor" | "heroIcon" | "heroStats" | "xpBar"
  | "progress" | "buffBar" | "buffLabel" | "systemButtons" | "questsButton"
  | "consoleTop" | "consoleBottom" | "leaderboard" | "leaderboardBackdrop" | "leaderboardTitle";

/** `originframetype` indices (ConvertOriginFrameType, src/compat/prelude.ts + preludeLater.ts). */
export const ORIGIN = {
  COMMAND_BUTTON: 1, HERO_BAR: 2, ITEM_BUTTON: 7, MINIMAP: 8, MINIMAP_BUTTON: 9, SYSTEM_BUTTON: 10,
  PORTRAIT: 16, PORTRAIT_HP_TEXT: 19, PORTRAIT_MANA_TEXT: 20, UNIT_PANEL_BUFF_BAR: 21,
  UNIT_PANEL_BUFF_BAR_LABEL: 22,
} as const;

/** The NAME an origin frame also answers to — the same frame, reached two ways: Gaias sets a
 *  tooltip on `BlzGetOriginFrame(ORIGIN_FRAME_COMMAND_BUTTON, 3)` and moves
 *  `BlzGetFrameByName("CommandButton_3", 0)`. Undefined for a type with no named twin. */
export function originFrameName(type: number, index: number): string | undefined {
  if (type === ORIGIN.COMMAND_BUTTON) return `CommandButton_${index}`;
  if (type === ORIGIN.ITEM_BUTTON) return `InventoryButton_${index}`;
  // Kobold Kingdom hides the console and brings the minimap back by this name.
  if (type === ORIGIN.MINIMAP && index === 0) return "MiniMapFrame";
  return undefined;
}

/** The name `BlzFrameGetParent` answers with for a stock frame whose parent has no name of its
 *  own — ours, so a script can hold it, show it and move it (Gaias does all three to the info
 *  panel's parent). */
export const parentFrameName = (name: string): string => `${name}.parent`;
/** Stock frames whose unnamed parent a script may ask for. */
export const HAS_STOCK_PARENT = new Set(["SimpleInfoPanelUnitDetail"]);

const key = (name: string, ctx = 0): string => `${ctx}:${name}`;
const origin = (type: number, index = 0): string => key(`OriginFrame${type}_${index}`, index);

/** The info panel's containers: moving or hiding either carries every piece that the script has
 *  not placed for itself. */
const INFO = [key("SimpleInfoPanelUnitDetail"), key(parentFrameName("SimpleInfoPanelUnitDetail"))];

/**
 * widget → the frames that speak for it, its OWN first and then its containers, each as
 * `createContext:name`. The info panel's icon rows are one template stamped per context
 * (0 damage … 2 armour … 6 the hero's attributes), which is why two widgets share a name.
 */
const FRAMES: Record<string, string[]> = {
  minimap: [key("MiniMapFrame")],
  minimapButtons: [key("MinimapFrame"), origin(ORIGIN.MINIMAP_BUTTON)],
  portrait: [origin(ORIGIN.PORTRAIT)],
  hpText: [origin(ORIGIN.PORTRAIT_HP_TEXT)],
  manaText: [origin(ORIGIN.PORTRAIT_MANA_TEXT)],
  heroBar: [origin(ORIGIN.HERO_BAR)],
  commandBar: [key("CommandBarFrame")],
  inventoryBar: [key("SimpleInventoryBar")],
  inventoryCover: [key("SimpleInventoryCover")],
  infoPanel: INFO,
  name: [key("SimpleNameValue"), ...INFO],
  class: [key("SimpleClassValue"), ...INFO],
  attack: [key("InfoPanelIconBackdrop", 0), ...INFO],
  armor: [key("InfoPanelIconBackdrop", 2), ...INFO],
  heroIcon: [key("InfoPanelIconHeroIcon", 6), ...INFO],
  heroStats: [key("InfoPanelIconHeroStrengthLabel", 6), ...INFO],
  xpBar: [key("SimpleHeroLevelBar"), ...INFO],
  progress: [key("SimpleProgressIndicator"), ...INFO],
  buffBar: [origin(ORIGIN.UNIT_PANEL_BUFF_BAR), ...INFO],
  buffLabel: [origin(ORIGIN.UNIT_PANEL_BUFF_BAR_LABEL), ...INFO],
  systemButtons: [key("UpperButtonBarFrame"), origin(ORIGIN.SYSTEM_BUTTON)],
  questsButton: [key("UpperButtonBarQuestsButton")],
  consoleTop: [key("ConsoleTopBar")],
  consoleBottom: [key("ConsoleBottomBar")],
  leaderboard: [key("Leaderboard")],
  leaderboardBackdrop: [key("LeaderboardBackdrop")],
  leaderboardTitle: [key("LeaderboardTitle")],
};
for (let i = 0; i < 12; i++) FRAMES[`command${i}`] = [key(`CommandButton_${i}`), key("CommandBarFrame")];
for (let i = 0; i < 6; i++) FRAMES[`item${i}`] = [key(`InventoryButton_${i}`), key("SimpleInventoryBar")];

/** frame → the widget it is the OWN frame of (the first entry of each list above). */
const OWNER: Record<string, StockWidget> = {};
for (const [widget, frames] of Object.entries(FRAMES)) OWNER[frames[0]] ??= widget as StockWidget;

/** What `BlzHideOriginFrames(true)` leaves alone: the leaderboard. The console's ART goes with the
 *  rest: the author's screenshot of a screen after the call shows the world and one black box
 *  (`ConsoleUIBackdrop`, which a script hides by name), with no stone and no resource bar (Tasyen,
 *  "UI: OriginFrames", hiveworkshop 316034). It is only 2.0's new console that the call misses,
 *  which is why a map written since also hides "ConsoleTopBar" and "ConsoleBottomBar" by name
 *  ("Reforged 2.0 origin frames bug", hiveworkshop 356596; Gaias Retaliation). */
const NOT_ORIGIN_HIDDEN = new Set<string>(["leaderboard", "leaderboardBackdrop", "leaderboardTitle"]);

/** The info panel's pieces — off screen with the panel unless the script placed them itself. */
const INFO_PIECES = new Set<string>(["name", "class", "attack", "armor", "heroIcon", "heroStats", "xpBar", "progress", "buffBar", "buffLabel"]);

/** The stock frame a live TEXT is read back from (`BlzFrameGetText`): Gaias draws its own health
 *  bar by parsing the portrait's "657 / 657". */
export type StockText = "hp" | "mana" | "name" | "class";
const TEXTS: Record<string, StockText> = {
  [origin(ORIGIN.PORTRAIT_HP_TEXT)]: "hp",
  [origin(ORIGIN.PORTRAIT_MANA_TEXT)]: "mana",
  [key("SimpleNameValue")]: "name",
  [key("SimpleClassValue")]: "class",
};
export const stockTextOf = (f: FrameObj): StockText | undefined => (f.origin ? TEXTS[key(f.name, f.createContext)] : undefined);

/** Where a script has put one widget. Lengths are the frame API's: the 0.8 × 0.6 box centred on
 *  the screen, `y` counted UP from its bottom edge. Only the edges the script pinned are set. */
export interface StockPlacement {
  shown: boolean;
  /** 0…1 (`BlzFrameSetAlpha`). */
  alpha: number;
  /** `BlzFrameSetScale`. */
  scale: number;
  /** True once the script has given the frame an absolute point. */
  moved: boolean;
  left?: number; right?: number; cx?: number;
  top?: number; bottom?: number; cy?: number;
  /** A size the script set (`BlzFrameSetSize`), unscaled. */
  width?: number; height?: number;
  /** The script blanked or replaced the frame's text. */
  text?: string;
  /** Every anchor is on one of the MAP's frames: the piece is laid over a frame the script
   *  drew for itself (Gaias pins the name onto a text of its own that it fills with that same
   *  name), so there is nothing of ours to draw there. */
  worn?: boolean;
  /** An anchor on another STOCK piece — "the class line hangs under the name". */
  under?: { widget: StockWidget; point: number; relativePoint: number; x: number; y: number };
}

/** Where one of the map's own frames is on screen, in the same units (`StockPlacement`). */
export interface FrameBox { left: number; right: number; top: number; bottom: number }

export interface StockLayout {
  /** True when a script has changed anything about the stock console at all. */
  active: boolean;
  /** `BlzHideOriginFrames(true)` is in force. */
  originHidden: boolean;
  /** At least one piece it hid is back on screen. */
  anyShown: boolean;
  of(widget: StockWidget): StockPlacement;
  /** The four system buttons, when the map has taken them out of the top bar (`SystemColumn`). */
  system: SystemColumn | null;
}

/**
 * The Quests / Menu / Allies / Log buttons as a map re-hung them.
 *
 * The four are frames of `UpperButtonBar.fdf`, and a map changes them in two moves: its own TOC
 * loads a file that defines `UpperButtonBarFrame` again — new button size, each button chained
 * under the one before, an inline `Texture` for the face — and its script then pins the FIRST
 * button somewhere (Gaias Retaliation: under a round button of its own) and paints the four
 * textures by name. So the size and the pitch are the map's FDF's, the corner is the script's
 * anchor, and the faces are the script's textures.
 */
export interface SystemColumn {
  /** Centre line and top edge of the first button, in the 0.8 × 0.6 box (y up). */
  cx: number;
  top: number;
  width: number;
  height: number;
  /** Top of one button to the top of the next, downward. */
  pitch: number;
  /** quests, menu, allies, chat — a texture path, or "" where the script set none. */
  faces: [string, string, string, string];
}

const SYSTEM_BUTTONS = ["UpperButtonBarQuestsButton", "UpperButtonBarMenuButton", "UpperButtonBarAlliesButton", "UpperButtonBarChatButton"] as const;
const SYSTEM_FACES = ["QuestsButtonTexture", "MenuButtonTexture", "AlliesButtonTexture", "ChatButtonTexture"] as const;

function systemColumn(model: FrameModel, byKey: Map<string, FrameObj>, first: StockPlacement): SystemColumn | null {
  // Only a column: the first button pinned by its top edge, as the map's FDF chains the rest.
  if (!first.moved || first.cx === undefined || first.top === undefined) return null;
  const bar = model.lib.resolveRoot("UpperButtonBarFrame");
  const button = bar?.children.find((c) => c.name === SYSTEM_BUTTONS[1]);
  if (!bar || !button) return null;
  const width = numProp(button, "Width") ?? 0;
  const height = numProp(button, "Height") ?? 0;
  if (!(width > 0) || !(height > 0)) return null;
  // `SetPoint TOP, "<the button before>", BOTTOM, 0, -gap`
  const gap = -(firstProp(button, "SetPoint")?.args[4]?.n ?? 0);
  const faces = SYSTEM_FACES.map((n) => {
    const f = byKey.get(key(n, 0));
    return f?.textureSet ? f.texture : "";
  }) as SystemColumn["faces"];
  return { cx: first.cx, top: first.top, width, height, pitch: height + gap, faces };
}

const UNTOUCHED: StockPlacement = { shown: true, alpha: 1, scale: 1, moved: false };

/** FRAMEPOINT_* → which edges an absolute point pins (common.j's order, 0…8). */
function pin(out: StockPlacement, point: number, x: number, y: number): void {
  const col = point % 3; // 0 left, 1 centre, 2 right
  const row = Math.floor(point / 3); // 0 top, 1 middle, 2 bottom
  if (col === 0) out.left = x;
  else if (col === 1) out.cx = x;
  else out.right = x;
  if (row === 0) out.top = y;
  else if (row === 1) out.cy = y;
  else out.bottom = y;
}

/**
 * Read the stock console's state out of the frame model. Cheap — one pass over the frames — and
 * called only when the model's revision moves.
 */
export function stockLayout(model: FrameModel, measure?: (handle: number) => FrameBox | null): StockLayout {
  const byKey = new Map<string, FrameObj>();
  for (const f of model.frames.values()) if (f.origin) byKey.set(key(f.name, f.createContext), f);
  const widgetOf = (f: FrameObj): StockWidget | undefined => OWNER[key(f.name, f.createContext)];
  const hidden = !!model.originHidden;
  const since = model.originHiddenAt ?? 0;
  /** Is a frame of the map's own that this piece was hung on, or one that one hangs on, hidden? */
  const hungOnHidden = (piece: FrameObj | undefined): boolean => {
    let f = piece && model.frames.get(piece.parent);
    for (let n = 0; f && !f.origin && n < 64; f = model.frames.get(f.parent), n++) if (!f.visible) return true;
    return false;
  };
  const cache = new Map<string, StockPlacement>();

  const read = (widget: string): StockPlacement => {
    const hit = cache.get(widget);
    if (hit) return hit;
    const chain = (FRAMES[widget] ?? []).map((k) => byKey.get(k)).filter((f): f is FrameObj => !!f);
    const own = byKey.get(FRAMES[widget]?.[0] ?? "");
    let out: StockPlacement;
    if (!chain.length && !(hidden && !NOT_ORIGIN_HIDDEN.has(widget))) {
      out = UNTOUCHED;
    } else {
      const back = chain.some((f) => (f.touchedAt ?? 0) > since);
      out = {
        shown: chain.every((f) => f.visible) && !hungOnHidden(own) && (!hidden || NOT_ORIGIN_HIDDEN.has(widget) || back),
        alpha: own ? Math.max(0, Math.min(255, own.alpha)) / 255 : 1,
        scale: own?.scale || 1,
        moved: false,
      };
      if (own) {
        let onMap = 0;
        for (const p of own.points) {
          if (p.relative === 0) {
            pin(out, p.point, p.x, p.y);
            out.moved = true;
            continue;
          }
          const rel = model.frames.get(p.relative);
          if (!rel) continue;
          if (rel.origin) {
            const to = widgetOf(rel);
            if (to) out.under = { widget: to, point: p.point, relativePoint: p.relativePoint, x: p.x, y: p.y };
            continue;
          }
          // On one of the map's own frames: wherever the drawing has put that frame.
          onMap++;
          const box = measure?.(rel.handleId);
          if (!box) continue;
          const col = p.relativePoint % 3;
          const row = Math.floor(p.relativePoint / 3);
          pin(out, p.point,
            (col === 0 ? box.left : col === 1 ? (box.left + box.right) / 2 : box.right) + p.x,
            (row === 0 ? box.top : row === 1 ? (box.top + box.bottom) / 2 : box.bottom) + p.y);
          out.moved = true;
        }
        if (onMap >= 2) out.worn = true;
        if (own.sized) {
          out.width = own.width;
          out.height = own.height;
        }
        if (own.textSet) out.text = own.text;
      }
    }
    // A piece of the info panel rides with the panel: a script that throws the panel off the
    // screen and then pins three of its icons means the rest to go with it (Gaias centres the
    // panel's parent at y = -0.111).
    if (INFO_PIECES.has(widget) && !out.moved) {
      const panel = read("infoPanel");
      if (panel.moved || !panel.shown) out = { ...out, shown: false };
    }
    cache.set(widget, out);
    return out;
  };

  let active = hidden;
  let anyShown = false;
  for (const widget of Object.keys(FRAMES)) {
    const p = read(widget);
    if (p !== UNTOUCHED) active = true;
    if (hidden && !NOT_ORIGIN_HIDDEN.has(widget) && p.shown) anyShown = true;
  }
  const system = systemColumn(model, byKey, read("questsButton"));
  if (system) active = true;
  return { active, originHidden: hidden, anyShown, of: (w) => read(w), system };
}

// --- the resource bar ----------------------------------------------------------------------
// Its four numbers are frames of `UI\FrameDef\UI\ResourceBar.fdf`, the same file and the same
// names in 1.30.4 and in Reforged, so a script finds them by name. W3Champions' Risk Europe has no
// lumber, no food and no upkeep and makes a clock of them: the lumber number is blanked, the supply
// is the TURN, and the upkeep line is moved beside the (reskinned) lumber icon and counts the
// seconds.

export const RESOURCE_KINDS = ["gold", "lumber", "supply", "upkeep"] as const;
export type ResourceReadoutKind = (typeof RESOURCE_KINDS)[number];
const RESOURCE_TEXT: Record<ResourceReadoutKind, string> = {
  gold: "ResourceBarGoldText", lumber: "ResourceBarLumberText",
  supply: "ResourceBarSupplyText", upkeep: "ResourceBarUpkeepText",
};
/** What `BlzFrameGetChild(ResourceBarFrame, 0…3)` answers: the areas that raise the four tooltips.
 *  Risk Europe hides 1, 2 and 3, the three readouts it gives another meaning. The names are ours
 *  (the engine's have none) and so is the order, which is the file's own. */
export const RESOURCE_HOVER: readonly string[] = RESOURCE_KINDS.map((k) => `ResourceBarFrame.hover.${k}`);

/** One readout as the script left it. */
export interface ResourceReadout {
  /** The words the script wrote, or undefined while the number is the engine's own. */
  text?: string;
  shown: boolean;
  /** Its tooltip still answers the mouse. */
  hover: boolean;
  /** Where the script pinned it (`StockPlacement`'s edges), when it did. */
  at?: Pick<StockPlacement, "left" | "right" | "cx" | "top" | "bottom" | "cy">;
  /** The engine wrote this readout again: its words are on screen until the script's next. */
  engineWrote(text: string): void;
}
export type ResourceReadouts = Partial<Record<ResourceReadoutKind, ResourceReadout>>;

/** The resource bar as the map's script has changed it; null while it has not. Read when the frame
 *  model's revision moves; a readout's `text` is live after that. */
export function resourceReadouts(model: FrameModel): ResourceReadouts | null {
  const named = new Map<string, FrameObj>();
  for (const f of model.frames.values()) if (f.origin && f.createContext === 0 && f.name.startsWith("ResourceBar")) named.set(f.name, f);
  if (!named.size) return null;
  const out: ResourceReadouts = {};
  let any = false;
  RESOURCE_KINDS.forEach((kind, i) => {
    const f = named.get(RESOURCE_TEXT[kind]);
    const hover = named.get(RESOURCE_HOVER[i])?.visible ?? true;
    if (!f && hover) return;
    any = true;
    const at: StockPlacement = { shown: true, alpha: 1, scale: 1, moved: false };
    for (const p of f?.points ?? []) {
      if (p.relative !== 0) continue;
      pin(at, p.point, p.x, p.y);
      at.moved = true;
    }
    out[kind] = {
      get text() { return f?.textSet ? f.text : undefined; },
      shown: f?.visible ?? true,
      hover,
      at: at.moved ? at : undefined,
      engineWrote(text) {
        if (!f) return;
        f.text = text;
        f.textSet = false;
      },
    };
  });
  return any ? out : null;
}

/** A placement as a box, given the size the widget has when the script names none. `x` from the
 *  left of the 4:3 box, `y` its BOTTOM edge up from the screen's — the shape ui/hud.ts places. */
export function stockRect(p: StockPlacement, defW: number, defH: number): { x: number; y: number; w: number; h: number } {
  const w = p.left !== undefined && p.right !== undefined ? p.right - p.left : (p.width ?? defW) * p.scale;
  const h = p.top !== undefined && p.bottom !== undefined ? p.top - p.bottom : (p.height ?? defH) * p.scale;
  const x = p.left ?? (p.right !== undefined ? p.right - w : (p.cx ?? 0) - w / 2);
  const y = p.bottom ?? (p.top !== undefined ? p.top - h : (p.cy ?? 0) - h / 2);
  return { x, y, w: Math.abs(w), h: Math.abs(h) };
}

// --- the quest log -------------------------------------------------------------------------

/**
 * The size a script gave `QuestItemListContainer`, the requirement list's box in
 * `UI\FrameDef\UI\QuestDialog.fdf`; null while it is the file's own. The description is anchored
 * under that box, so a map whose quests are pages of text and no requirements (Risk Europe's
 * "How to Play") shrinks it to nothing and the text takes the whole panel.
 */
export function questItemsBox(model: FrameModel): { width: number; height: number } | null {
  for (const f of model.frames.values()) {
    if (f.origin && f.createContext === 0 && f.name === "QuestItemListContainer" && f.sized) return { width: f.width, height: f.height };
  }
  return null;
}
