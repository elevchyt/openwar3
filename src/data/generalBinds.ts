// The keys that belong to no card, made the player's: heroes, control groups, the camera, the
// pockets, the panels, and what Shift, Ctrl and Alt do (the hotkey editor's General tab).
//
// 1.30.4 fixes every one of them: no field of CustomKeys.txt reaches them (CustomKeyInfo.txt), so
// they are OURS, kept in a store of our own and never written into the player's file. They hold on
// the Custom rung alone, like that file. The stock key of each is `UI\HelpStrings.txt`'s, plus
// `UI\MiscUI.txt` [Hotkeys] (the Alt- and Ctrl- letters) and Tip50 (the keypad).
//
// A binding is a CHORD: "F10", "Ctrl+KeyC", the key by its place (`KeyboardEvent.code`). Nothing in
// the match is told about it. ui/generalKeyInput.ts turns a press of the player's chord INTO the
// stock one before any handler sees it, so each key still has one place that answers it.

import { hotkeyMode, onHotkeyModeChange } from "./hotkeys";

export type Mod = "Shift" | "Ctrl" | "Alt";
export const MODS: readonly Mod[] = ["Shift", "Ctrl", "Alt"];

/** Where a modifier is held: over an order, over a selection, over a control group's key. */
export type ModContext = "orders" | "select" | "groups";

export interface GeneralBind {
  id: string;
  /** The game's own: a chord, a modifier's name, or `Mouse1` (`button` 1, the middle one). */
  stock: string;
  /** What it does, for a message and for a row the Help page has no line for. */
  label: string;
  kind: "key" | "mod" | "pan";
  /** `mod`: which of the three jobs it is. */
  context?: ModContext;
  /** `key`: the modifiers held over it that change what it does, rather than being another key. */
  over?: ModContext | "reverse";
  /** `key`: answers with Shift down too, which goes on meaning what it does (the scroll keys). */
  shifted?: boolean;
  /** `key`: answers over an open panel too (a panel's key closes it). */
  panel?: boolean;
}

const key = (id: string, stock: string, label: string, more: Partial<GeneralBind> = {}): GeneralBind => ({ id, stock, label, kind: "key", ...more });
const mod = (id: string, stock: Mod, context: ModContext, label: string): GeneralBind => ({ id, stock, label, kind: "mod", context });

/** The keypad digit of each pocket, top left to bottom right (Tip50). */
export const POCKET_DIGITS = [7, 8, 4, 5, 1, 2] as const;
const POCKET = ["top left", "top right", "middle left", "middle right", "bottom left", "bottom right"];

export const GENERAL_BINDS: readonly GeneralBind[] = [
  key("cancel", "Escape", "Cancel", { panel: true }),
  mod("queue", "Shift", "orders", "Queue an order"),
  mod("bars", "Alt", "orders", "Show or hide the status bars"),
  mod("subgroup", "Ctrl", "orders", "Order the active subgroup only"),
  key("tab", "Tab", "Next subgroup", { over: "reverse" }),
  ...[1, 2, 3, 4, 5].map((n) => key(`hero${n}`, `F${n}`, `Hero ${n}`, { over: "select" })),
  key("idle", "F8", "Idle worker"),
  key("idle2", "Backquote", "Idle worker"),
  key("hall", "Backspace", "Town centers"),
  key("army", "Minus", "Whole army"),
  mod("add", "Shift", "select", "Add to the selection"),
  mod("type", "Ctrl", "select", "Select every unit of a type"),
  mod("ping", "Alt", "select", "Signal your allies"),
  mod("assign", "Ctrl", "groups", "Assign a control group"),
  mod("append", "Shift", "groups", "Add to a control group"),
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => key(`group${n}`, `Digit${n}`, `Control group ${n}`, { over: "groups" })),
  // A camera is moved in the middle of queueing orders, so a scroll key is one whatever Shift does.
  key("up", "ArrowUp", "Scroll up", { shifted: true }), key("down", "ArrowDown", "Scroll down", { shifted: true }),
  key("left", "ArrowLeft", "Scroll left", { shifted: true }), key("right", "ArrowRight", "Scroll right", { shifted: true }),
  { id: "pan", stock: "Mouse1", label: "Scroll with the mouse", kind: "pan" },
  key("zoomIn", "PageUp", "Zoom in"), key("zoomOut", "PageDown", "Zoom out"),
  key("turnLeft", "Insert", "Rotate the camera left"), key("turnRight", "Delete", "Rotate the camera right"),
  key("alert", "Space", "Last notification"),
  key("centre", "Ctrl+KeyC", "Center on the unit"), key("centre2", "Alt+KeyC", "Center on the unit"),
  ...POCKET_DIGITS.map((n, i) => key(`pocket${i}`, `Numpad${n}`, `Item slot, ${POCKET[i]}`)),
  key("quests", "F9", "Quest Log", { panel: true }), key("menu", "F10", "Game menu", { panel: true }),
  key("allies", "F11", "Allies menu", { panel: true }), key("log", "F12", "Chat menu", { panel: true }),
  key("quickSave", "F6", "Quick Save"),
  key("endGame", "Alt+KeyQ", "End Game menu"), key("options", "Alt+KeyO", "Options menu"),
  key("save", "Alt+KeyS", "Save menu"), key("load", "Alt+KeyL", "Load menu"), key("help", "Alt+KeyH", "Help menu"),
  key("music", "Ctrl+KeyM", "Music on/off"), key("sfx", "Ctrl+KeyS", "Sound effects on/off"),
  key("chat", "Enter", "Message"), key("chatAll", "Shift+Enter", "Message to all"), key("chatAllies", "Ctrl+Enter", "Message to allies"),
  key("signal", "Alt+KeyG", "Minimap Signal"), key("terrain", "Alt+KeyT", "Minimap terrain"),
  key("colors", "Alt+KeyA", "Ally Color Mode"), key("camps", "Alt+KeyR", "Minimap creep camps"),
];

const BY_ID = new Map(GENERAL_BINDS.map((b) => [b.id, b]));
export const generalBind = (id: string): GeneralBind => BY_ID.get(id)!;

export interface Chord { mods: Mod[]; code: string }
export function parseChord(s: string): Chord {
  const parts = s.split("+");
  return { mods: parts.slice(0, -1) as Mod[], code: parts[parts.length - 1] };
}
/** "Ctrl+Alt+KeyC", with the modifiers in one order, so two chords compare as strings. */
export const chordOf = (mods: Iterable<Mod>, code: string): string => {
  const held = new Set(mods);
  return [...(["Ctrl", "Alt", "Shift"] as const).filter((m) => held.has(m)), code].join("+");
};

const STOCK_CHORDS = new Set(GENERAL_BINDS.map((b) => b.stock).filter((s) => /^(Ctrl|Alt)\+Key/.test(s)));

/** Is this press one of the game's own Alt- or Ctrl- letters (`UI\MiscUI.txt` [Hotkeys])? Those come
 *  before a command button with the same letter: Alt+S is the Save menu, never the card's S. */
export const isStockChord = (e: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; code: string }): boolean =>
  !e.shiftKey && STOCK_CHORDS.has(chordOf([...(e.ctrlKey ? ["Ctrl" as const] : []), ...(e.altKey ? ["Alt" as const] : [])], e.code));

/** The key a press is, by place. The keypad's arrows with Num Lock off are the arrows, its Enter
 *  and minus the main ones, and the two keys the game knows by what they PRINT ("-" and "~") are
 *  those wherever a layout has them. */
export function codeOf(e: { key: string; code: string }): string {
  if (e.key === "-") return "Minus";
  if (e.key === "`" || e.key === "~") return "Backquote";
  if (e.key === "Enter") return "Enter";
  if (/^Numpad[0-9.]|^NumpadDecimal/.test(e.code) && e.key.length > 1) return e.key;
  return e.code || e.key;
}

/** Keys no binding may take: ours, which are held to talk (game/voice.ts, src/voice/control.ts). */
const VOICE_KEYS: Record<string, string> = { Slash: "voice chat", Period: "Voice Control", Comma: "Voice Control" };

export type SetResult = { ok: true; swapped?: string } | { ok: false; why: string };

/** One set of bindings: the live one, or the editor's working copy of it. */
export class GeneralBindings {
  private own = new Map<string, string>();

  constructor(saved: Record<string, unknown> = {}) {
    // A stored set that is not one (two actions on a key, a word that is no key) is dropped whole.
    for (const [id, chord] of Object.entries(saved)) {
      const b = BY_ID.get(id);
      if (b && typeof chord === "string" && this.fits(b, chord) && chord !== b.stock) this.own.set(id, chord);
    }
    const seen = GENERAL_BINDS.map((b) => `${b.context ?? ""}|${this.get(b.id)}`);
    if (new Set(seen).size !== seen.length) this.own.clear();
  }

  get(id: string): string {
    return this.own.get(id) ?? generalBind(id).stock;
  }

  get changed(): boolean {
    return this.own.size > 0;
  }

  toJSON(): Record<string, string> {
    return Object.fromEntries([...this.own].sort(([a], [b]) => (a < b ? -1 : 1)));
  }

  same(o: GeneralBindings): boolean {
    return JSON.stringify(this) === JSON.stringify(o);
  }

  /** May this action wear this chord at all? */
  private fits(b: GeneralBind, chord: string): boolean {
    if (b.kind === "mod") return (MODS as readonly string[]).includes(chord);
    const { mods, code } = parseChord(chord);
    if (!code || (MODS as readonly string[]).includes(code) || mods.some((m) => !MODS.includes(m))) return false;
    if (/^Mouse/.test(code)) return b.kind === "pan" && !mods.length && /^Mouse[134]$/.test(code);
    // A group's key is pressed UNDER Ctrl and Shift, a hero's and Tab's under Shift: a chord of
    // their own would leave no way to say the second thing.
    return !(b.over && mods.length);
  }

  /** Bind it. Whatever wore that chord takes this one's old key, so nothing is ever without one. */
  set(id: string, chord: string): SetResult {
    const b = generalBind(id);
    const { mods, code } = parseChord(chord);
    if (!mods.length && VOICE_KEYS[code]) return { ok: false, why: `${chordLabel(chord)} is held for ${VOICE_KEYS[code]}.` };
    if (!this.fits(b, chord)) return { ok: false, why: b.kind === "mod" ? "Press Shift, Ctrl or Alt." : `${b.label} takes one key by itself.` };
    const was = this.get(id);
    if (was === chord) return { ok: true };
    const other = GENERAL_BINDS.find((o) => o !== b && o.context === b.context && this.get(o.id) === chord);
    if (other && !this.fits(other, was)) return { ok: false, why: `${chordLabel(chord)} is ${other.label}. Give that another key first.` };
    this.put(id, chord);
    if (other) this.put(other.id, was);
    return { ok: true, swapped: other?.id };
  }

  private put(id: string, chord: string): void {
    if (chord === generalBind(id).stock) this.own.delete(id);
    else this.own.set(id, chord);
  }

  resetAll(): void {
    this.own.clear();
  }

  /** The action whose key this letter is, pressed by itself: a command button may not have it too. */
  letterOwner(letter: string): GeneralBind | null {
    return GENERAL_BINDS.find((b) => b.kind !== "mod" && this.own.has(b.id) && chordLabel(this.get(b.id)) === letter.toUpperCase()) ?? null;
  }
}

// --- how a key is printed ------------------------------------------------------------------------

const CAP: Record<string, string> = {
  Escape: "Esc", Space: "Space", Backspace: "Bksp", Delete: "Del", Insert: "Ins", PageUp: "PgUp", PageDown: "PgDn",
  ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Backquote: "~", Minus: "-", Equal: "=",
  BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'", IntlBackslash: "<", CapsLock: "Caps",
  NumpadAdd: "Num +", NumpadSubtract: "Num -", NumpadMultiply: "Num *", NumpadDivide: "Num /", NumpadDecimal: "Num .",
  Mouse1: "Middle Mouse", Mouse3: "Mouse 4", Mouse4: "Mouse 5",
};

/** What each letter key prints on this keyboard, where the browser will say. */
let layout: { get(code: string): string | undefined } | null = null;
if (typeof navigator !== "undefined") {
  const kb = (navigator as { keyboard?: { getLayoutMap?(): Promise<{ get(code: string): string | undefined }> } }).keyboard;
  void kb?.getLayoutMap?.().then((m) => { layout = m; }, () => undefined);
}

function codeLabel(code: string): string {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) {
    const shown = layout?.get(code)?.toUpperCase();
    return shown && /^[A-Z]$/.test(shown) ? shown : letter[1];
  }
  return CAP[code] ?? code.replace(/^Digit/, "").replace(/^Numpad(?=\d)/, "Num ");
}

/** "Ctrl+KeyC" → "Ctrl+C". */
export function chordLabel(chord: string): string {
  const { mods, code } = parseChord(chord);
  return [...mods, codeLabel(code)].join("+");
}

// --- the live set --------------------------------------------------------------------------------

const STORE = "openwar3.generalKeys";
const listeners = new Set<() => void>();
let live = load();

function load(): GeneralBindings {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORE) : null;
    return new GeneralBindings(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
  } catch {
    return new GeneralBindings();
  }
}

/** The bindings in force, or null while every key is the game's own. */
export function generalBindings(): GeneralBindings | null {
  return hotkeyMode() === "custom" && live.changed ? live : null;
}

/** What the editor starts from, whatever rung the row is on. */
export const savedGeneralBindings = (): GeneralBindings => new GeneralBindings(live.toJSON());

export function saveGeneralBindings(b: GeneralBindings): void {
  live = new GeneralBindings(b.toJSON());
  try {
    if (live.changed) localStorage.setItem(STORE, JSON.stringify(live));
    else localStorage.removeItem(STORE);
  } catch {
    /* storage disabled: they last until the game is closed */
  }
  for (const fn of listeners) fn();
}

/** The printed keys changed: an edit saved, or the "Hotkeys:" row moved on or off Custom. */
export function onGeneralKeysChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
onHotkeyModeChange(() => { for (const fn of listeners) fn(); });

/** The key as the game prints it in its own strings → the action it is. */
const PRINTED: Record<string, string> = {
  F9: "quests", F10: "menu", F11: "allies", F12: "log",
  "Alt-G": "signal", "Alt-T": "terrain", "Alt-A": "colors", "Alt-R": "camps",
  ...Object.fromEntries(POCKET_DIGITS.map((n, i) => [`NumPad ${n}`, `pocket${i}`])),
};

/** One of the game's strings with the player's key where it prints its own: "Menu (|Cfffed312F10|R)". */
export function rekeyed(text: string): string {
  const b = generalBindings();
  if (!b) return text;
  return text.replace(/(\|c[0-9a-f]{8})([^|]+)(?=\|r)/gi, (all, colour: string, word: string) => {
    const id = PRINTED[word];
    return id && b.get(id) !== generalBind(id).stock ? colour + chordLabel(b.get(id)).replace(/\+(?=.)/g, "-") : all;
  });
}
