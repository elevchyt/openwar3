// The hotkey editor's General tab: the keys that belong to no unit.
//
// A CustomKeys.txt reaches exactly two kinds of section (CustomKeyInfo.txt): an object's, and the
// engine's own `[Cmd*]` buttons. The second kind is the GLOBAL half of the file, since `[CmdMove]
// Hotkey=` moves the key on every card that has a Move button, so those buttons are listed here,
// grouped and EDITABLE, rather than found again on every unit.
//
// Everything else a player presses without a card (heroes, control groups, the camera, the
// pockets, the menus) is fixed in 1.30.4: no field in any file rebinds it. OpenWar3 lets the player
// move those too, in a store of its own (data/generalBinds.ts), and lists them here in the game's own
// words, from the page the in-game Help panel shows:
//
//   UI\HelpStrings.txt: one page of markup, a gilded key (`|Cfffed312F8 / ~|r`) followed by a
//   "- what it does" line and maybe some `|Cffa1acff--` sub-bullets. It is split into entries
//   here, each entry is sorted into a group by its key, and its key into the CAPS that are edited
//   (`HELP_CAPS`). A localized page names its keys in its own language, so an action no line was
//   found for is listed under our own words (`GeneralBind.label`): none is ever out of reach.
//
// Two of the page's keys are the system's and not listed: Alt+F4 closes the window before a page
// hears of it, and Print Scrn takes the picture.
//
// Three groups have keys the page does not list. Their words come from where the game prints
// them instead: the minimap column's tooltips (GlobalStrings.fdf `MINIMAP*TOOLTIP`, each with its
// `Alt-` key in parentheses), Tip50 for the pockets (UI\TipStrings.txt: 7/8, 4/5, 1/2 "on the
// number keypad"), and the two bindings that are OURS: "-" for the whole army
// (issue #131) and a double tap of an autocast ability's own hotkey.

import type { CatalogButton } from "./hotkeyCatalog";
import { GENERAL_BINDS, POCKET_DIGITS, type GeneralBind } from "./generalBinds";

export type GeneralGroup = "orders" | "selection" | "groups" | "camera" | "inventory" | "interface";

export const GENERAL_GROUPS: readonly GeneralGroup[] = ["orders", "selection", "groups", "camera", "inventory", "interface"];

export const GENERAL_GROUP_LABEL: Record<GeneralGroup, string> = {
  orders: "Unit Orders",
  selection: "Selection",
  groups: "Control Groups",
  camera: "Camera",
  inventory: "Inventory",
  interface: "Interface",
};

/** One piece of a row's key: a cap that is edited (a `GENERAL_BINDS` id), or words between two. */
export type CapPart = { bind: string } | { word: string };

/** One row of the General tab: a `[Cmd*]` button of the file's, or the caps of our own bindings. */
export interface GeneralKey {
  group: GeneralGroup;
  /** The key as the game prints it ("F8 / ~", "Ctrl + <#>"). Empty for an editable one, whose
   *  key is read live off the document. */
  keys: string;
  /** What it does, with the game's markup left in. */
  text: string;
  /** What follows the key on its line ("(when held issuing a command)"). */
  note?: string;
  caps?: CapPart[];
  /** For a `[Cmd*]`: the button the editor edits. */
  button?: CatalogButton;
}

/**
 * The keys no button may take, by `KeyboardEvent.key` → the name the editor refuses it by. Each
 * already means something on every screen of a match, so a command bound to one would either
 * never fire or take the game's own meaning away: Esc cancels (and is `[CmdCancel]`'s own key, so
 * the editor takes it for that button alone),
 * Shift QUEUES an order (TipStrings Tip53, "Holding down the Shift key while issuing commands
 * will queue up orders") and adds to a selection or a group, Tab walks the subgroups (Tip18),
 * Alt and Ctrl change how an order is given (HelpStrings: "when held issuing a command"), and
 * every function key is a menu or a hero (HelpStrings: F1–F5 heroes, F8 idle worker, F9–F12 the
 * four panels, F6 Quick Save; ui/hud.ts and mapViewer.ts answer them before the card is asked).
 */
export const RESERVED_KEYS: ReadonlyMap<string, string> = new Map([
  ["Escape", "Esc"], ["Shift", "Shift"], ["Tab", "Tab"], ["Alt", "Alt"], ["Control", "Ctrl"],
  ...Array.from({ length: 12 }, (_, i): [string, string] => [`F${i + 1}`, `F${i + 1}`]),
]);

/**
 * Whether a key press may become a hotkey — the name it is refused by, or null. The RESERVED_KEYS,
 * and the NUMBER ROW: 1–0 are the ten control groups (HelpStrings "<#>"), which ui/hud.ts reads
 * off `e.code` above the card, so a button bound to one could never be pressed. A digit typed on
 * the NUMPAD writes the very same `Hotkey=7` into the file, so it is the same refusal — and the
 * keypad's own 7/8/4/5/1/2 are the pockets (Tip50) besides.
 */
export function reservedKey(key: string, code: string): string | null {
  const named = RESERVED_KEYS.get(key);
  if (named) return named;
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^[0-9]$/.test(key)) return /^Numpad/.test(code) ? `Num ${key}` : key;
  return null;
}

/** The `[Cmd*]` sections that are on more than one kind of card, in the order the card has them.
 *  Move … Attack Ground share one card; Rally (a trainer's), Hero Abilities (a hero's) and Cancel
 *  (every sub-card's) all sit at 3,1 / 3,2 on cards of their own. */
export const ORDER_SECTIONS = ["CmdMove", "CmdStop", "CmdHoldPos", "CmdAttack", "CmdPatrol", "CmdAttackGround"] as const;
export const OTHER_COMMAND_SECTIONS = ["CmdRally", "CmdSelectSkill", "CmdCancel"] as const;

/** A HelpStrings key → its group and the caps it lights. First match wins, in file order of
 *  specificity. The MENU COMMANDS half is all `interface` (its Esc is "Return to previous menu"). */
const PLACE: { test: RegExp; group: GeneralGroup }[] = [
  { test: /^Esc$/i, group: "orders" },
  { test: /^Alt$/i, group: "orders" },
  { test: /^Ctrl$/i, group: "orders" },
  { test: /^Tab$/i, group: "selection" },
  { test: /^F1\b/i, group: "selection" },
  { test: /^F8\b/i, group: "selection" },
  { test: /^Backspace$/i, group: "selection" },
  { test: /Select Unit/i, group: "selection" },
  { test: /<#>/, group: "groups" },
  { test: /^Arrow/i, group: "camera" },
  { test: /Page Up/i, group: "camera" },
  { test: /Page Down/i, group: "camera" },
  { test: /^Insert$/i, group: "camera" },
  { test: /^Delete$/i, group: "camera" },
  { test: /^Spacebar$/i, group: "camera" },
  { test: /Ctrl - C/i, group: "camera" },
  { test: /^Middle Mouse/i, group: "camera" },
  { test: /Enter/i, group: "interface" },
];

const cap = (id: string): CapPart => ({ bind: id });
const word = (w: string): CapPart => ({ word: w });
const OR = word("/"), AND = word("+");

/** The Help page's key, as the caps it is made of. */
const HELP_CAPS: Record<string, CapPart[]> = {
  "Esc": [cap("cancel")], "Tab": [cap("tab")], "Alt": [cap("bars")], "Ctrl": [cap("subgroup")],
  "F9": [cap("quests")], "F10": [cap("menu")], "F11": [cap("allies")], "F12": [cap("log")], "F6": [cap("quickSave")],
  "Alt - Q": [cap("endGame")], "Alt - O": [cap("options")], "Alt - S": [cap("save")], "Alt - L": [cap("load")], "Alt - H": [cap("help")],
  "Ctrl - M": [cap("music")], "Ctrl - S": [cap("sfx")],
  "Enter": [cap("chat")], "Shift + Enter": [cap("chatAll")], "Ctrl + Enter": [cap("chatAllies")],
  "Arrow Keys": [cap("up"), cap("down"), cap("left"), cap("right")],
  "Ctrl + <#>": [cap("assign"), AND, word("group key")], "Shift + <#>": [cap("append"), AND, word("group key")],
  "<#>": [1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => cap(`group${n}`)),
  "F1 - F5": [1, 2, 3, 4, 5].map((n) => cap(`hero${n}`)),
  "F8 / ~": [cap("idle"), OR, cap("idle2")], "Backspace": [cap("hall")], "Spacebar": [cap("alert")],
  "Ctrl - C / Alt - C": [cap("centre"), OR, cap("centre2")],
  "Shift + Select Unit": [cap("add"), AND, word("Click")], "Ctrl + Select Unit / Double-Click Unit": [cap("type"), AND, word("Click")],
  "Middle Mouse Button": [cap("pan")],
  "Mouse Wheel Up / Page Up": [word("Wheel Up"), OR, cap("zoomIn")], "Mouse Wheel Down / Page Down": [word("Wheel Down"), OR, cap("zoomOut")],
  "Insert": [cap("turnLeft")], "Delete": [cap("turnRight")],
};

/** What a row says here, where the page's own line is not what this engine does with the key. */
const HELP_TEXT: Record<string, string> = {
  // The page: "Override formation movement during an action." Ours always walks as a body; Alt is the
  // other thing the game does with it.
  "Alt": "Show or hide every status bar while it is held.",
  "Ctrl + Select Unit / Double-Click Unit": "Select all units of that type in the game view. A double click does the same.",
};

/** Split `UI\HelpStrings.txt` into its key entries. Mouse buttons other than the middle one are
 *  left out: they are the whole game rather than a key, and their sub-bullets run to a page. */
export function parseHelpKeys(lines: readonly string[]): GeneralKey[] {
  const out: GeneralKey[] = [];
  let menuHalf = true;
  let current: GeneralKey | null = null;
  for (const raw of lines) {
    const line = raw.replace(/\r/g, "");
    if (/^\|Cffc5ff26/i.test(line)) { menuHalf = /MENU/i.test(line); current = null; continue; }
    const head = /^\|Cfffed312(.*?)\|r(.*)$/i.exec(line);
    if (head) {
      const keys = head[1].trim();
      current = null;
      if (/^(Left|Right) Mouse/i.test(keys)) continue;
      const place = menuHalf ? null : PLACE.find((p) => p.test.test(keys));
      current = {
        group: place?.group ?? "interface",
        keys,
        text: "",
        ...(head[2].trim() ? { note: head[2].trim() } : {}),
      };
      out.push(current);
      continue;
    }
    if (current && /^-\s/.test(line) && !current.text) current.text = line.replace(/^-\s*/, "").trim();
  }
  return out.filter((e) => e.text && HELP_CAPS[e.keys]).map((e) => ({
    ...e, caps: HELP_CAPS[e.keys], text: HELP_TEXT[e.keys] ?? e.text, ...(HELP_TEXT[e.keys] ? { note: undefined } : {}),
  }));
}

/** "Toggle Minimap Terrain (|Cfffed312Alt-T|R)" → the minimap column's key and what it does. */
function tooltipKey(tip: string, group: GeneralGroup, id: string): GeneralKey | null {
  const m = /^(.*?)\s*\(\|C[0-9a-f]{8}(.*?)\|R\)\s*$/i.exec(tip);
  if (!m) return null;
  return { group, keys: m[2].replace(/-/, " - "), text: m[1], caps: [cap(id)] };
}

export interface GeneralSources {
  /** `UI\HelpStrings.txt`, split into lines (data/uiStrings.ts `loadHelpText`). */
  help: readonly string[];
  /** A GlobalStrings.fdf lookup (the FDF library's `string`). */
  str: (key: string) => string;
  /** The editable `[Cmd*]` buttons, built by the catalog. */
  orders: CatalogButton[];
  others: CatalogButton[];
}

/** The group of an action no line of the game's words was found for. */
function groupOf(b: GeneralBind): GeneralGroup {
  if (b.context) return b.context === "select" ? "selection" : b.context;
  if (/^group/.test(b.id)) return "groups";
  if (/^(tab|hero\d|idle2?|hall|army)$/.test(b.id)) return "selection";
  if (/^(up|down|left|right|pan|zoom|turn|alert|centre)/.test(b.id)) return "camera";
  return b.id === "cancel" ? "orders" : /^pocket/.test(b.id) ? "inventory" : "interface";
}

export function generalKeys(src: GeneralSources): GeneralKey[] {
  const out: GeneralKey[] = [];
  for (const b of [...src.orders, ...src.others]) out.push({ group: "orders", keys: "", text: b.name, button: b });
  out.push(...parseHelpKeys(src.help));
  // The Help page names Alt and Ctrl held over an order but not Shift, which the game teaches in
  // a loading-screen tip instead (Tip53, quoted at RESERVED_KEYS).
  out.push({ group: "orders", keys: "Shift", caps: [cap("queue")], note: "(when held issuing a command)", text: "Queue the order after the unit's current ones." });
  // Ours (issue #131): "-" is a control group the game keeps for you — every unit that fights.
  out.push({ group: "selection", keys: "-", caps: [cap("army")], text: "Select your whole army. Two rapid presses center view on it." });
  // Tip50: "The top two item slots correspond to 7 and 8; the middle two slots, to 4 and 5; and
  // the bottom two slots, to 1 and 2." — with Num Lock on.
  GENERAL_BINDS.filter((b) => b.id.startsWith("pocket")).forEach((b, i) =>
    out.push({ group: "inventory", keys: `Num ${POCKET_DIGITS[i]}`, caps: [cap(b.id)], text: `${b.label}.` }));
  const column = [["SIGNAL", "signal"], ["TERRAIN", "terrain"], ["ALLYCOLOR", "colors"], ["CREEPCOLOR", "camps"]] as const;
  for (const [key, id] of column) {
    const k = tooltipKey(src.str(`MINIMAP${key}TOOLTIP`), "interface", id);
    if (k) out.push(k);
  }
  const listed = new Set(out.flatMap((k) => (k.caps ?? []).map((c) => ("bind" in c ? c.bind : ""))));
  for (const b of GENERAL_BINDS) if (!listed.has(b.id)) out.push({ group: groupOf(b), keys: b.stock, caps: [cap(b.id)], text: `${b.label}.` });
  return out;
}
