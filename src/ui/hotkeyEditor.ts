import type { DataSource } from "../vfs/types";
import { onEditionChange } from "../data/edition";
import { mountFdfScreen, type FdfScreen } from "./fdf/render";
import type { FdfFrame } from "./fdf/parser";
import type { FdfLibrary } from "./fdf/library";
import type { ListItem } from "./fdf/widgets";
import { adopt, setProp } from "./mapBrowser";
import { HOTKEY_EDITOR_OVERRIDE, OW3_STRINGS } from "../overrides";
import { blpToCanvas } from "../render/blputil";
import { showGlueDialog } from "./glueDialog";
import { setGameTip } from "./gameTip";
import { Settings, createElement as lucideIcon } from "lucide";
import { canSaveCustomKeys, customKeysText, saveCustomKeys } from "../data/customKeys";
import { CustomKeysDoc, splitList } from "../data/customKeysDoc";
import { HotkeyEdits } from "../data/hotkeyEdits";
import { encodeGameText } from "../vfs/gameText";
import { loadHelpText } from "../data/uiStrings";
import { GENERAL_GROUPS, GENERAL_GROUP_LABEL, ORDER_SECTIONS, OTHER_COMMAND_SECTIONS, generalKeys, reservedKey, type GeneralGroup, type GeneralKey } from "../data/generalKeys";
import { drawGeneral } from "./hotkeyGeneral";
import { chordLabel, generalBind, saveGeneralBindings, savedGeneralBindings } from "../data/generalBinds";
import { chordPressed, modPressed, suspendGeneralKeys } from "./generalKeyInput";
import {
  CATALOG_RACES, HotkeyCatalog, tipField,
  type CatalogButton, type CatalogCard, type CatalogRace, type CatalogUnit, type KeyVariant,
} from "../data/hotkeyCatalog";

// The hotkey editor (issue #156) — Options → Gameplay → "Hotkeys:" → Custom's own screen.
//
// It does what the community's hotkey generators do (the issue links jcfields'
// warcraft3-hotkey-editor), inside the game and against the player's real file:
//
//   · a race tab and a list of that race's heroes, units and buildings (data/hotkeyCatalog.ts
//     reads them out of the install);
//   · the chosen unit's COMMAND CARD, drawn as the game draws it — the button's own icon in its
//     `Buttonpos` slot and its key in the same framed corner badge the in-game card wears
//     (`hud-count-badge hud-hotkey-badge`, ui/hud.ts). A button is pressed to select it and
//     DRAGGED onto another slot to move it, swapping with whatever was there (`Buttonpos`);
//   · the selected button's key (click the box, press a key) — and for a toggle its active
//     state's key too. The TOOLTIP is not edited here: it is shown as the game will draw it, and
//     its gilded letter follows the key by itself (`retip`), which is what a player rebinding a
//     key wants from it and all they are asked to think about;
//   · Reset All, and Set All to Grid: every key to the letter of its cell, as a start to change
//     single keys from (data/hotkeyEdits.ts). Both throw the player's keys away, so both ask;
//   · Save, which writes the file (customKeys.ts `saveCustomKeys`), and Cancel, which does not.
//
// It is a MODAL like every other glue dialog: a dimmed `glue-dialog-scrim` over the Options
// screen, which is what `modalOver` gates that screen's accelerators on (ui/modal.ts), and it
// takes Escape itself.
//
// Everything it writes goes through `CustomKeysDoc`, which edits the player's file in place. A
// value set back to the install's own is taken OUT of the file rather than written, so a file
// saved from here only ever says what the player changed.

const DIALOG_FDF = "UI\\FrameDef\\Glue\\DialogWar3.fdf";
const LIST_FDF = "UI\\FrameDef\\Glue\\ListBoxWar3.fdf";
/** The box a command button's key is printed in (see countBadge in ui/hud.ts). */
const NUMBER_OVERLAY = "UI\\Widgets\\Console\\Human\\CommandButton\\human-button-lvls-overlay.blp";

const RACE_TAB: Record<CatalogRace, string> = {
  human: "HotkeyRaceHuman", orc: "HotkeyRaceOrc", nightelf: "HotkeyRaceNightElf", undead: "HotkeyRaceUndead", neutral: "HotkeyRaceNeutral",
};
/** The tab labels are the game's own race names (GlobalStrings.fdf). */
const RACE_STRING: Record<CatalogRace, string> = {
  human: "HUMAN", orc: "ORC", nightelf: "NIGHT_ELF", undead: "UNDEAD", neutral: "NEUTRAL",
};
const GROUP_LABEL: Record<CatalogUnit["group"], string> = {
  hero: "Heroes", unit: "Units", building: "Buildings", special: "Special",
};
const PAGE_LABEL: Record<CatalogCard["id"], string> = { main: "Commands", build: "Build", learn: "Learn" };

/** The gold the game gilds a hotkey letter in (every stock Tip: `|cffffcc00M|rove`). */
const GILD = "|cffffcc00";

export interface HotkeyEditorOptions {
  container: HTMLElement;
  vfs: DataSource;
  /** Fired after the editor takes itself away, saved or not. */
  onClosed?: () => void;
}

/**
 * Draw the editor's cog on the button that opens it, and name it on hover — an icon says nothing
 * by itself. Lucide's `settings` (lucide.dev, ISC). Both Options panels dress theirs through
 * here; `bare` is the F10 panel's, which has no button face under the cog. Once per build: a
 * rebuild makes a new button.
 */
export function dressHotkeyEditorButton(btn: HTMLElement, bare = false): void {
  setGameTip(btn, "Hotkey Editor");
  if (btn.querySelector(".ow3-hk-cog")) return;
  const cog = lucideIcon(Settings, { "stroke-width": 2.25, "aria-hidden": "true" });
  cog.classList.add("ow3-hk-cog");
  if (bare) cog.classList.add("ow3-hk-cog-bare");
  btn.append(cog);
}

/** The catalog is the same for the life of an install, and reading it is ~90 tables. */
let cachedCatalog: { vfs: DataSource; catalog: HotkeyCatalog } | null = null;
// …of an EDITION: Reign of Chaos reads a different set of tables (src/vfs/edition.ts).
onEditionChange(() => { cachedCatalog = null; });

export async function showHotkeyEditor(opts: HotkeyEditorOptions): Promise<void> {
  const catalog = cachedCatalog?.vfs === opts.vfs ? cachedCatalog.catalog : new HotkeyCatalog(opts.vfs);
  cachedCatalog = { vfs: opts.vfs, catalog };
  const doc = new CustomKeysDoc(customKeysText());
  const helpLines = await loadHelpText(opts.vfs);
  const engine = (sections: readonly string[]): CatalogButton[] =>
    sections.map((x) => catalog.engineButton(x)).filter((b): b is CatalogButton => !!b);
  const orderButtons = engine(ORDER_SECTIONS);
  const otherButtons = engine(OTHER_COMMAND_SECTIONS);
  let general: GeneralKey[] = [];
  /** The General tab's own bindings (heroes, camera, pockets…): a working copy, kept on Save. */
  const binds = savedGeneralBindings();
  const bindsWere = savedGeneralBindings();
  let capturingBind: string | null = null;
  const unsaved = (): boolean => doc.dirty || !binds.same(bindsWere);

  const scrim = document.createElement("div");
  scrim.className = "glue-dialog-scrim dimmed";
  opts.container.appendChild(scrim);

  let screen: FdfScreen | null = null;
  let lib: FdfLibrary | null = null;
  let race: CatalogRace = "human";
  /** The General tab is up (the keys that belong to no unit), rather than a race's. */
  let onGeneral = false;
  let generalGroup: GeneralGroup = "orders";
  let unit: CatalogUnit = catalog.units.find((u) => u.race === race) ?? catalog.units[0];
  let page: CatalogCard["id"] = "main";
  let selected: CatalogButton | null = null;
  /** Editing a toggle's ACTIVE state (`Un*`) rather than its normal one. */
  let editingUn = false;
  let capturing = false;
  let status = "";
  let closed = false;

  const icons = new Map<string, string | null>();
  const iconUrl = (path: string): string | null => {
    if (!path) return null;
    if (!icons.has(path)) {
      const bytes = opts.vfs.rawBytes(path.replace(/\.tga$/i, ".blp"));
      icons.set(path, bytes ? blpToCanvas(bytes)?.toDataURL() ?? null : null);
    }
    return icons.get(path) ?? null;
  };
  const iconCanvas = (path: string): HTMLCanvasElement | null => {
    const bytes = path ? opts.vfs.rawBytes(path) : null;
    return bytes ? blpToCanvas(bytes) : null;
  };

  // --- values -------------------------------------------------------------------------------

  const edits = new HotkeyEdits(doc, catalog);
  const value = (section: string, field: string): string => edits.value(section, field);
  const hasUn = (b: CatalogButton): boolean => edits.hasUn(b);
  const variantOf = (b: CatalogButton): KeyVariant => (editingUn && b === selected && hasUn(b) ? "un" : b.variant);
  const keyOf = (b: CatalogButton, v: KeyVariant = b.variant): string => edits.key(b.section, v);
  const posOf = (b: CatalogButton, v: KeyVariant = b.variant): [number, number] | null => edits.pos(b.section, v);

  // --- the card -----------------------------------------------------------------------------

  const card = (): CatalogCard => unit.cards.find((c) => c.id === page) ?? unit.cards[0];

  /** Buttons by slot, in card order. Where two claim one slot, both are kept — the game moves
   *  one of them somewhere free, and the editor shows the clash rather than guessing where. */
  const slots = (): CatalogButton[][] => {
    const out: CatalogButton[][] = Array.from({ length: 12 }, () => []);
    for (const b of card().buttons) {
      const p = posOf(b);
      if (p) out[p[1] * 4 + p[0]].push(b);
    }
    return out;
  };

  /** Whether one key really has two buttons to press. Two in one CELL are never up together (an
   *  Ancient's Stop, there while it walks, and what it trains once rooted), so they may share. */
  const contend = (a: CatalogButton, b: CatalogButton, v: KeyVariant = b.variant): boolean =>
    a !== b && !!keyOf(a) && keyOf(a) === keyOf(b, v) && posOf(a)?.join() !== posOf(b, v)?.join();

  const duplicateKeys = (): Set<string> =>
    new Set(card().buttons.filter((a) => card().buttons.some((b) => contend(a, b))).map((b) => keyOf(b)));

  const drawCard = (): void => {
    const host = screen?.frame("HotkeyCardContainer");
    if (!host) return;
    host.textContent = "";
    const grid = document.createElement("div");
    grid.className = "hk-card";
    const dupes = duplicateKeys();
    const bySlot = slots();
    bySlot.forEach((stack, i) => {
      const cell = document.createElement("div");
      cell.className = "hk-slot";
      cell.dataset.slot = String(i);
      const b = stack[stack.length - 1];
      if (b) {
        const btn = document.createElement("div");
        btn.className = "hk-btn";
        // The selected toggle wears its ACTIVE face while that state is the one being edited.
        const v = variantOf(b);
        const url = iconUrl(v === "un" ? b.unIcon ?? b.icon : b.icon);
        if (url) btn.style.backgroundImage = `url(${url})`;
        btn.classList.toggle("selected", b === selected);
        btn.classList.toggle("clash", stack.length > 1);
        const k = keyOf(b, v);
        const badge = document.createElement("span");
        badge.className = "hud-count-badge hud-hotkey-badge";
        const letter = document.createElement("span");
        letter.textContent = keyCap(k);
        badge.appendChild(letter);
        badge.hidden = !k;
        badge.classList.toggle("long", keyCap(k).length > 1);
        badge.classList.toggle("dupe", dupes.has(k));
        btn.appendChild(badge);
        btn.addEventListener("pointerdown", (e) => { if (e.button === 0) press(b, btn, e); });
        btn.addEventListener("dblclick", () => { if (b.opens) showPage(b.opens); });
        cell.appendChild(btn);
      }
      grid.appendChild(cell);
    });
    host.appendChild(grid);
  };

  /**
   * A press on a card button: select it, and if the pointer then travels, DRAG it.
   *
   * Pointer events and a picture of the icon under the cursor rather than HTML5 drag-and-drop:
   * a native drag puts the browser's own drag cursor and ghost image on screen, and the game
   * never shows anything but its own cursor (ui/cursor.ts). The press selects first, so a drag
   * is also a selection — the details column always speaks for the button in hand.
   */
  const press = (b: CatalogButton, btn: HTMLElement, down: PointerEvent): void => {
    const size = btn.getBoundingClientRect();
    select(b);
    let ghost: HTMLElement | null = null;
    let over: HTMLElement | null = null;
    const slotAt = (x: number, y: number): HTMLElement | null =>
      (document.elementsFromPoint(x, y).find((el) => el.classList.contains("hk-slot")) as HTMLElement | undefined) ?? null;
    const onMove = (e: PointerEvent): void => {
      if (!ghost) {
        if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return;
        ghost = document.createElement("div");
        ghost.className = "hk-ghost";
        ghost.style.width = `${size.width}px`;
        ghost.style.height = `${size.height}px`;
        const url = iconUrl(b.icon);
        if (url) ghost.style.backgroundImage = `url(${url})`;
        scrim.appendChild(ghost);
      }
      ghost.style.left = `${e.clientX - size.width / 2}px`;
      ghost.style.top = `${e.clientY - size.height / 2}px`;
      const slot = slotAt(e.clientX, e.clientY);
      if (slot !== over) { over?.classList.remove("drop"); slot?.classList.add("drop"); over = slot; }
    };
    const onUp = (e: PointerEvent): void => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      over?.classList.remove("drop");
      if (!ghost) return;
      ghost.remove();
      const slot = slotAt(e.clientX, e.clientY);
      if (slot?.dataset.slot) move(b, Number(slot.dataset.slot));
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
  };

  /** Put `b` in slot `to`, swapping whatever stood there into the slot `b` left. A toggle's
   *  active state moves with it when the two shared a slot, which is every stock toggle. */
  const move = (b: CatalogButton, to: number): void => {
    const from = posOf(b);
    const target: [number, number] = [to % 4, Math.floor(to / 4)];
    if (from && from[0] === target[0] && from[1] === target[1]) return;
    const other = slots()[to].filter((o) => o !== b);
    edits.place(b, target);
    if (from) for (const o of other) edits.place(o, from);
    status = "";
    paint();
  };

  // --- selection & details --------------------------------------------------------------------

  const select = (b: CatalogButton): void => {
    if (selected !== b) editingUn = false;
    selected = b;
    capturing = false;
    paint();
  };

  const showPage = (id: CatalogCard["id"]): void => {
    if (!unit.cards.some((c) => c.id === id)) return;
    page = id;
    selected = null;
    paint();
  };

  const paintDetails = (s: FdfScreen): void => {
    const b = selected;
    const show = (name: string, on: boolean): void => { const el = s.frame(name); if (el) el.hidden = !on; };
    for (const name of ["HotkeyKeyLabel", "HotkeyKeyEditBox", "HotkeyResetBackdrop"]) show(name, !!b);
    const un = !!b && hasUn(b);
    show("HotkeyUnCheckBox", un);
    show("HotkeyUnLabel", un);
    if (!b) {
      s.setText("HotkeyButtonName", "|cffa0a0a0Select a button on the card.|r");
      s.setText("HotkeyButtonInfo", "");
      return;
    }
    const v = variantOf(b);
    const tips = splitList(value(b.section, tipField(v)));
    s.setText("HotkeyButtonName", tips[0] || b.name);
    const keyBox = s.editBox("HotkeyKeyEditBox");
    if (keyBox) keyBox.value = capturing ? "…" : keyCap(keyOf(b, v));
    const unBox = s.checkBox("HotkeyUnCheckBox");
    if (unBox) unBox.checked = editingUn;

    const lines: string[] = [];
    const levels = catalog.levels(b.section, v);
    if (levels > 1) lines.push(`One key for all ${levels} levels.`);
    const k = keyOf(b, v);
    const clash = card().buttons.filter((o) => contend(o, b, v));
    if (clash.length) lines.push(`|cffff6060${keyCap(k)} is also ${clash.map((o) => o.name).join(", ")} on this card.|r`);
    const users = catalog.usedBy(b.section).filter((u) => u !== unit);
    if (users.length) {
      const names = [...new Set(users.map((u) => u.name))];
      lines.push(`Also on: ${names.slice(0, 6).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}.`);
    }
    if (edits.isCancel(b)) lines.push("Esc always cancels as well.");
    if (b.opens) lines.push(`Double-click to open its card.`);
    s.setText("HotkeyButtonInfo", lines.join("|n"));
  };

  // --- the whole screen ---------------------------------------------------------------------

  const unitItems = (): ListItem[] => {
    const items: ListItem[] = [];
    let group: CatalogUnit["group"] | null = null;
    for (const u of catalog.units) {
      if (u.race !== race) continue;
      if (u.group !== group) {
        group = u.group;
        items.push({ value: `#${group}`, label: `${GILD}${GROUP_LABEL[group]}|r` });
      }
      items.push({ value: u.id, label: u.name, icon: iconCanvas(u.icon) });
    }
    return items;
  };

  /** Every frame of the race view, which the General tab covers over. */
  const RACE_VIEW = [
    "HotkeyCardTitle", "HotkeyCardContainer", "HotkeyPageMain", "HotkeyPageSub", "HotkeyPageContainer", "HotkeyCardHint",
    "HotkeyButtonName", "HotkeyKeyLabel", "HotkeyKeyEditBox", "HotkeyUnCheckBox", "HotkeyUnLabel", "HotkeyButtonInfo",
    "HotkeyResetBackdrop",
  ];

  const paintGeneral = (s: FdfScreen): void => {
    for (const name of RACE_VIEW) { const el = s.frame(name); if (el) el.hidden = true; }
    const host = s.frame("HotkeyGeneralSide");
    if (host) {
      host.hidden = false;
      drawGeneral(host, {
        keys: general,
        group: generalGroup,
        keyOf: (b) => keyOf(b),
        capturing: capturing ? selected : null,
        iconUrl,
        pick: (b) => { selected = b; editingUn = false; capturing = true; capturingBind = null; status = ""; paint(); },
        bindKey: (id) => chordLabel(binds.get(id)),
        capturingBind,
        pickBind: (id) => { selected = null; capturing = false; capturingBind = id; status = ""; paint(); },
      }, (b) => posOf(b));
    }
    s.setText("HotkeyStatus", status || (unsaved() ? "|cffffcc00Unsaved changes|r" : ""));
  };

  const paint = (): void => {
    const s = screen;
    if (!s) return;
    s.setEnabled("HotkeyGeneral", !onGeneral);
    for (const r of CATALOG_RACES) s.setEnabled(RACE_TAB[r], onGeneral || r !== race);
    if (onGeneral) return paintGeneral(s);
    for (const name of ["HotkeyCardTitle", "HotkeyCardContainer", "HotkeyPageContainer", "HotkeyCardHint", "HotkeyButtonName", "HotkeyButtonInfo", "HotkeyUnitListContainer"]) {
      const el = s.frame(name);
      if (el) el.hidden = false;
    }
    const generalHost = s.frame("HotkeyGeneralSide");
    if (generalHost) generalHost.hidden = true;
    s.setText("HotkeyCardTitle", `${GILD}${unit.name}|r`);
    const sub = unit.cards.find((c) => c.id !== "main");
    const mainEl = s.frame("HotkeyPageMain");
    const subEl = s.frame("HotkeyPageSub");
    if (mainEl) mainEl.hidden = !sub;
    if (subEl) subEl.hidden = !sub;
    if (sub) {
      s.setText("HotkeyPageSubText", PAGE_LABEL[sub.id]);
      s.setEnabled("HotkeyPageMain", page !== "main");
      s.setEnabled("HotkeyPageSub", page !== sub.id);
    }
    s.setText(
      "HotkeyCardHint",
      "Click a button to change its key. Drag it onto another slot to move it.",
    );
    drawCard();
    paintDetails(s);
    const dirty = unsaved();
    s.setText("HotkeyStatus", status || (dirty ? "|cffffcc00Unsaved changes|r" : ""));
  };

  const groupItems = (): ListItem[] => GENERAL_GROUPS.map((g) => ({ value: `@${g}`, label: GENERAL_GROUP_LABEL[g] }));

  const pickGeneral = (): void => {
    onGeneral = true;
    capturing = false;
    capturingBind = null;
    status = ""; // a refusal speaks for the key box it came from, not the next tab
    selected = null;
    screen?.list("HotkeyUnitList")?.setItems(groupItems());
    screen?.list("HotkeyUnitList")?.select(`@${generalGroup}`);
    paint();
  };

  const pickRace = (r: CatalogRace): void => {
    onGeneral = false;
    capturing = false;
    capturingBind = null;
    status = ""; // a refusal speaks for the key box it came from, not the next tab
    race = r;
    const first = catalog.units.find((u) => u.race === r);
    if (first) unit = first;
    page = "main";
    selected = null;
    screen?.list("HotkeyUnitList")?.setItems(unitItems());
    screen?.list("HotkeyUnitList")?.select(unit.id);
    paint();
  };

  const pickUnit = (id: string): void => {
    if (onGeneral) {
      if (id.startsWith("@")) generalGroup = id.slice(1) as GeneralGroup;
      selected = null;
      capturing = false;
      capturingBind = null;
      status = "";
      paint();
      return;
    }
    const u = catalog.units.find((x) => x.id === id && x.race === race);
    const list = screen?.list("HotkeyUnitList");
    if (!u) { list?.select(unit.id); return; } // a group heading is not a unit
    unit = u;
    page = "main";
    selected = null;
    paint();
  };

  // --- keys, closing, saving ----------------------------------------------------------------

  const close = (): void => {
    if (closed) return;
    closed = true;
    window.removeEventListener("keydown", onKey, true);
    suspendGeneralKeys(false);
    for (const type of MOUSE_EVENTS) window.removeEventListener(type, onMouse, true);
    screen?.dispose();
    scrim.remove();
    opts.onClosed?.();
  };

  const cancel = (): void => {
    if (!unsaved()) return close();
    void showGlueDialog({
      container: scrim,
      vfs: opts.vfs,
      text: "Discard your changes to the hotkeys?",
      buttons: "yesno",
      dimmed: true,
      onConfirm: close,
    });
  };

  const save = async (): Promise<void> => {
    if (!unsaved()) return close();
    const text = doc.serialize();
    try {
      if (doc.dirty) await saveCustomKeys(text, encodeGameText(text)); // else the file is not touched
      saveGeneralBindings(binds);
      close();
    } catch (err) {
      status = `|cffff6060${(err as Error).message}|r`;
      paint();
    }
  };

  const resetAll = (): void => {
    void showGlueDialog({
      container: scrim,
      vfs: opts.vfs,
      text: "Reset every hotkey, button position and tooltip to the game's defaults?",
      buttons: "yesno",
      dimmed: true,
      onConfirm: () => {
        edits.resetAll();
        binds.resetAll();
        capturingBind = null;
        status = "";
        paint();
      },
    });
  };

  /** The Grid rung's keys, written into the file so that single ones can then be changed. It
   *  replaces every key the player has set, so it asks first, as Reset All does. */
  const gridAll = (): void => {
    void showGlueDialog({
      container: scrim,
      vfs: opts.vfs,
      text: "Set every hotkey to the grid layout (QWER, ASDF, ZXCV)?|n|nThis replaces all of your current hotkeys.",
      buttons: "yesno",
      dimmed: true,
      onConfirm: () => {
        edits.setAllToGrid();
        capturing = false;
        status = "";
        paint();
      },
    });
  };

  /** A new key for one of our own bindings. Whatever had it takes the old one, and the status line
   *  says so, as it says when the key is also a letter some command button answers. */
  const bindTo = (id: string, chord: string): void => {
    const set = binds.set(id, chord);
    if (!set.ok) {
      status = `|cffff6060${set.why}|r`;
      return paint(); // and keep listening
    }
    capturingBind = null;
    status = set.swapped
      ? `|cffffcc00${generalBind(set.swapped).label} is ${chordLabel(binds.get(set.swapped))} now.|r`
      : /^Key[A-Z]$/.test(chord) ? `|cffffcc00${chordLabel(chord)} no longer presses a command button.|r` : "";
    paint();
  };

  /** The drag-scroll may be on the middle or a side button. */
  const MOUSE_EVENTS = ["mousedown", "mouseup", "auxclick"] as const;
  const onMouse = (e: MouseEvent): void => {
    if (!capturingBind || generalBind(capturingBind).kind !== "pan" || ![1, 3, 4].includes(e.button)) return;
    e.preventDefault(); // a side button goes back a page
    e.stopPropagation();
    if (e.type === "mouseup") bindTo(capturingBind, `Mouse${e.button}`);
  };
  for (const type of MOUSE_EVENTS) window.addEventListener(type, onMouse, true);
  suspendGeneralKeys(true);

  const onKey = (e: KeyboardEvent): void => {
    // A dialog raised from this one (Discard? Reset?) takes its own keys.
    if ([...document.querySelectorAll(".glue-dialog-scrim")].some((el) => el !== scrim && scrim.contains(el))) return;
    const s = screen;
    if (capturingBind && s) {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const id = capturingBind;
      const bind = generalBind(id);
      if (e.key === "Escape" && id !== "cancel") {
        capturingBind = null;
        status = "";
        return paint();
      }
      if (e.key === "Backspace") return bindTo(id, bind.stock);
      const chord = bind.kind === "mod" ? modPressed(e) ?? "?" : e.metaKey ? null : chordPressed(e);
      if (chord) bindTo(id, chord);
      return;
    }
    if (capturing && selected && s) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        // Esc leaves the box as it was, except on Cancel, whose own key it is.
        if (edits.isCancel(selected)) edits.setKey(selected.section, variantOf(selected), "Escape");
        capturing = false;
        status = "";
        paint();
        return;
      }
      // Shift, Tab, Alt, Ctrl, the function keys and the number row already mean something on
      // every card (data/generalKeys.ts `reservedKey`). Say so and keep listening, rather than
      // ignore the press in silence.
      const reserved = reservedKey(e.key, e.code);
      if (reserved) {
        status = `|cffff6060${reserved} is reserved by the game.|r`;
        paint();
        return;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        edits.resetKey(selected.section, variantOf(selected));
      } else {
        // CustomKeyInfo.txt: "The entry for a custom key must be uppercase." A LETTER — what the
        // card's key handler can match a press against (the digits were refused above).
        const k = e.key.length === 1 ? e.key.toUpperCase() : "";
        if (!/^[A-Z]$/.test(k)) return;
        // …and one the General tab gave away is answered there, ahead of any card.
        const owner = binds.letterOwner(k);
        if (owner) {
          status = `|cffff6060${k} is ${owner.label} on the General tab.|r`;
          paint();
          return;
        }
        edits.setKey(selected.section, variantOf(selected), k);
      }
      capturing = false;
      status = "";
      (document.activeElement as HTMLElement | null)?.blur();
      paint();
      return;
    }
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
  };
  window.addEventListener("keydown", onKey, true);

  const buildRoot = (l: FdfLibrary): FdfFrame => {
    lib = l;
    const root = l.resolveRoot("HotkeyEditor");
    if (!root) throw new Error("HotkeyEditor.fdf: no HotkeyEditor frame");
    const listBox = l.resolveRoot("ListBoxWar3");
    if (listBox) {
      const list: FdfFrame = { ...listBox, name: "HotkeyUnitList" };
      setProp(list, "SetAllPoints", []);
      adopt(root, "HotkeyUnitListContainer", [list]);
    }
    return root;
  };

  const numberUrl = iconUrl(NUMBER_OVERLAY);
  if (numberUrl) scrim.style.setProperty("--hk-number-overlay", `url(${numberUrl})`);

  try {
    screen = await mountFdfScreen({
      container: scrim,
      vfs: opts.vfs,
      fdfPath: DIALOG_FDF,
      includeFdf: [LIST_FDF],
      rootFrame: "HotkeyEditor",
      overrides: [OW3_STRINGS, HOTKEY_EDITOR_OVERRIDE],
      buildRoot,
      centerRoot: true,
      noShortcutKeys: true, // the key box takes letters; no accelerator may fire under it
      textOverrides: {
        HotkeyEditorTitle: "Hotkey Editor",
        HotkeyKeyLabel: "Hotkey:",
        HotkeyUnLabel: "Active state",
        HotkeyResetButtonText: "Reset",
        HotkeyResetAllButtonText: "Reset All",
        HotkeyGridAllButtonText: "Set All to Grid",
        HotkeySaveButtonText: "Save",
        HotkeyCancelButtonText: "Cancel",
        HotkeyPageMainText: PAGE_LABEL.main,
      },
      handlers: {
        HotkeyGeneral: pickGeneral,
        HotkeyRaceHuman: () => pickRace("human"),
        HotkeyRaceOrc: () => pickRace("orc"),
        HotkeyRaceNightElf: () => pickRace("nightelf"),
        HotkeyRaceUndead: () => pickRace("undead"),
        HotkeyRaceNeutral: () => pickRace("neutral"),
        HotkeyPageMain: () => showPage("main"),
        HotkeyPageSub: () => { const sub = unit.cards.find((c) => c.id !== "main"); if (sub) showPage(sub.id); },
        HotkeyResetButton: () => { if (selected) { edits.resetButton(selected); paint(); } },
        HotkeyResetAllButton: resetAll,
        HotkeyGridAllButton: gridAll,
        HotkeySaveButton: () => void save(),
        HotkeyCancelButton: cancel,
      },
      onBuild: (s) => {
        screen = s;
        for (const r of CATALOG_RACES) s.setText(`${RACE_TAB[r]}Text`, lib?.string(RACE_STRING[r]) ?? r);
        s.setText("HotkeyGeneralText", "General");
        general = generalKeys({ help: helpLines, str: (k) => lib?.string(k) ?? "", orders: orderButtons, others: otherButtons });
        const list = s.list("HotkeyUnitList");
        if (list) {
          list.setItems(unitItems());
          list.select(unit.id);
          list.onChange = pickUnit;
        }
        const keyInput = s.frame("HotkeyKeyEditBox")?.querySelector("input");
        if (keyInput) {
          keyInput.readOnly = true;
          keyInput.addEventListener("focus", () => { if (selected) { capturing = true; paintDetails(s); } });
          keyInput.addEventListener("blur", () => { if (capturing) { capturing = false; paintDetails(s); } });
        }
        const un = s.checkBox("HotkeyUnCheckBox");
        if (un) un.onChange = (on) => { editingUn = on; paint(); };
        if (!canSaveCustomKeys()) status = "|cffa0a0a0Saved keys last until the game is closed: this browser cannot write to the folder.|r";
        paint();
      },
    });
  } catch (err) {
    close();
    throw err;
  }
}

/** A key as the in-game card prints it (ui/hud.ts `printedKey`'s keycaps). */
function keyCap(k: string): string {
  const caps: Record<string, string> = { Escape: "Esc", Backspace: "Bksp", Enter: "Ent", Delete: "Del", " ": "Spc" };
  return caps[k] ?? k;
}
