// The player's own general keys (data/generalBinds.ts), turned into the game's before anything reads
// them. One listener, first on the window: a press of the chord an action was given is REWRITTEN in
// place into that action's stock key, and the stock key it no longer has goes dead. So ui/hud.ts and
// render/mapViewer.ts go on asking for F10 and Ctrl+C, and there is no second copy of any binding.
//
// Only a real press is translated (`isTrusted`): the gamepad and the touch controls dispatch the
// game's own keys, and mean them. Only in a match, and never while a text box or a dialog has the
// keyboard (a panel's own key excepted, which closes it).

import {
  GENERAL_BINDS, MODS, chordOf, codeOf, generalBind, generalBindings, parseChord,
  type GeneralBind, type GeneralBindings, type Mod, type ModContext,
} from "../data/generalBinds";
import { anyModalOpen, glueModalOpen } from "./modal";

export interface GeneralKeyHost {
  /** An order or a building is on the cursor, so a left click gives it rather than selects. */
  aiming(): boolean;
  /** A replay is playing: "-" is its speed key there. */
  replay(): boolean;
  /** The drag-scroll's key went down or up (it is a mouse button unless the player made it a key). */
  pan(on: boolean): void;
}

let host: GeneralKeyHost | null = null;
/** The match that is on screen; null when it is over. */
export function setGeneralKeyHost(h: GeneralKeyHost | null): void {
  host = h;
  down.clear();
}

/** The hotkey editor is up: it has to hear the key that was really pressed. */
let suspended = false;
export function suspendGeneralKeys(on: boolean): void {
  suspended = on;
  down.clear();
}

/** The stock key's own `key` value, which half the handlers read. */
function keyValue(code: string, e: KeyboardEvent): string {
  if (code === "Space") return " ";
  if (code === "Minus") return "-";
  if (code === "Backquote") return "`";
  const m = /^(?:Key|Digit|Numpad)(.)$/.exec(code);
  return m ? (e.shiftKey ? m[1] : m[1].toLowerCase()) : code;
}

type Held = { shiftKey: boolean; ctrlKey: boolean; altKey: boolean };
const heldMods = (e: Held): Mod[] => [...(e.shiftKey ? ["Shift" as const] : []), ...(e.ctrlKey ? ["Ctrl" as const] : []), ...(e.altKey ? ["Alt" as const] : [])];

/** What these held modifiers MEAN in a context, as the game's own. */
function meaning(b: GeneralBindings, context: ModContext, held: readonly Mod[]): Mod[] {
  const roles = GENERAL_BINDS.filter((x) => x.context === context);
  return held.flatMap((m) => {
    const role = roles.find((r) => b.get(r.id) === m);
    if (role) return [role.stock as Mod];
    return roles.some((r) => r.stock === m) ? [] : [m]; // its job went to another key
  });
}

/** Lay other values over an event's own, for every listener after this one. */
function lay(e: Event, over: Record<string, unknown>): void {
  for (const [k, value] of Object.entries(over)) Object.defineProperty(e, k, { value, configurable: true });
}
const layMods = (e: Event, mods: readonly Mod[]): void => lay(e, { shiftKey: mods.includes("Shift"), ctrlKey: mods.includes("Ctrl"), altKey: mods.includes("Alt") });

/** What a press comes to. `bind: null` is a key that no longer does anything. */
export type Meant = { bind: GeneralBind | null; mods: Mod[] };

/** The action a chord is, or null when it is none of ours (a card's letter, say). */
export function meant(b: GeneralBindings, held: readonly Mod[], code: string, may: (x: GeneralBind) => boolean = () => true): Meant | null {
  const chord = chordOf(held, code);
  const keys = GENERAL_BINDS.filter((x) => x.kind !== "mod" && may(x));
  const stockMods = (x: GeneralBind): Mod[] => (x.kind === "pan" ? [] : parseChord(x.stock).mods);
  const over = (x: GeneralBind): Mod[] | null => {
    if (!x.over && !x.shifted) return null;
    return !x.over || x.over === "reverse" ? (held.every((m) => m === "Shift") ? [...held] : null) : meaning(b, x.over, held);
  };
  // The keys the player chose come first: with Q for group 1 and Alt to assign, Alt+Q assigns,
  // whatever the game has on Alt+Q.
  const chosen = keys.filter((x) => b.get(x.id) !== x.stock);
  for (const some of [chosen, keys]) {
    for (const x of some) if (b.get(x.id) === chord) return { bind: x, mods: stockMods(x) };
    for (const x of some) if (b.get(x.id) === code) { const mods = over(x); if (mods) return { bind: x, mods }; }
  }
  for (const x of keys) if (x.stock === chord || ((x.over || x.shifted) && x.stock === code)) return { bind: null, mods: [] };
  return null;
}

/** What each key that is down was taken for, so that its repeats and its release are the same key
 *  whatever has been let go of since. */
const down = new Map<string, Meant | "own">();

function onKey(e: KeyboardEvent): void {
  const b = generalBindings();
  if (!b || !host || suspended || !e.isTrusted) return;
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
  const code = codeOf(e);
  const plain = /^(Shift|Control|Alt)(Left|Right)$/.exec(e.code);
  // The browser's own Ctrl + letter (Ctrl+R reloads, and loses the match) is refused by the HUD off
  // the event's Ctrl, which may be about to mean something else.
  if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && /^Key[A-Z]$/.test(e.code)) e.preventDefault();

  if (plain) {
    if (anyModalOpen()) return;
    // The key itself: held over an order. (A click carries its own state, `onPointer`.)
    const me = plain[1] === "Control" ? "Ctrl" : (plain[1] as Mod);
    const [as] = meaning(b, "orders", [me]);
    lay(e, { key: as === "Ctrl" ? "Control" : as, code: `${as === "Ctrl" ? "Control" : as}${plain[2]}` });
    layMods(e, meaning(b, "orders", heldMods(e)));
    return;
  }

  let what: Meant | "own" | undefined = down.get(e.code);
  if (e.type === "keydown" && !e.repeat) {
    if (glueModalOpen()) return;
    const modal = anyModalOpen();
    what = meant(b, heldMods(e), code, (x) => (!modal || !!x.panel) && !(x.id === "army" && host!.replay())) ?? "own";
    down.set(e.code, what);
  }
  if (e.type === "keyup") down.delete(e.code);
  if (!what) return;
  if (what === "own") return layMods(e, meaning(b, "orders", heldMods(e)));
  if (!what.bind || what.bind.kind === "pan") {
    if (what.bind && !e.repeat) host.pan(e.type === "keydown");
    e.preventDefault();
    lay(e, { key: "Unidentified", code: "" });
    return layMods(e, []);
  }
  const stock = parseChord(what.bind.stock).code;
  layMods(e, what.mods);
  lay(e, { key: keyValue(stock, e), code: stock });
}

/** What the press the pointer is in the middle of is: a selection, or an order. */
let gesture: ModContext = "orders";

function onPointer(e: MouseEvent): void {
  const b = generalBindings();
  if (!b || !host || suspended || !e.isTrusted) return;
  if (e.type === "pointerdown" || (e.type === "pointermove" && !e.buttons)) {
    // A right click, an aimed left click and a press on the command card give an order.
    const card = e.target instanceof Element && !!e.target.closest(".hud-command");
    gesture = e.button === 2 || card || host.aiming() ? "orders" : "select";
  }
  layMods(e, meaning(b, gesture, heldMods(e)));
  const pan = b.get("pan");
  if (pan === generalBind("pan").stock) return;
  const n = /^Mouse(\d)$/.exec(pan);
  const bit = n ? 1 << Number(n[1]) : 0; // `buttons`: 8 and 16 for the two side buttons
  const mine = n && e.button === Number(n[1]);
  const buttons = (e.buttons & ~4 & ~bit) | (bit && e.buttons & bit ? 4 : 0);
  // The middle button is nobody's now: a number no handler asks for.
  lay(e, { buttons, button: mine ? 1 : e.button === 1 ? 5 : e.button });
  if (mine) e.preventDefault(); // …and the side buttons go back a page in a browser
}

if (typeof window !== "undefined") {
  for (const type of ["keydown", "keyup"] as const) window.addEventListener(type, onKey, true);
  for (const type of ["pointerdown", "pointermove", "pointerup", "mousedown", "mouseup", "click", "auxclick"] as const) window.addEventListener(type, onPointer, true);
  window.addEventListener("blur", () => { if (down.size) { down.clear(); host?.pan(false); } });
}

/** The chord a press is, for the editor's capture: null while only modifiers are down. */
export function chordPressed(e: KeyboardEvent): string | null {
  if (/^(Shift|Control|Alt|Meta|OS)/.test(e.code) || /^(Shift|Control|Alt|Meta|AltGraph)$/.test(e.key)) return null;
  return chordOf(heldMods(e), codeOf(e));
}
/** …and the modifier a press is, for a row that takes one. */
export const modPressed = (e: KeyboardEvent): Mod | null => MODS.find((m) => e.key === (m === "Ctrl" ? "Control" : m)) ?? null;
