import type { CatalogButton } from "../data/hotkeyCatalog";
import { GENERAL_GROUP_LABEL, type GeneralGroup, type GeneralKey } from "../data/generalKeys";
import { escapeHtml, wc3ToHtml } from "./wc3Text";

// The hotkey editor's General tab (ui/hotkeyEditor.ts): the keys that belong to no unit
// (data/generalKeys.ts). The unit list on the left lists the GROUPS while the tab is up, and the
// chosen group is drawn beside it: the orders as the card they are on, the pockets as the 2×3
// grid they are, everything else as the key and what it does.
//
// Every cap is pressed, then a key: the same capture the unit card's key box runs. The `[Cmd*]`
// orders are the file's (`pick`); the rest are our own bindings (`pickBind`, data/generalBinds.ts).
// The words between two caps ("Wheel Up", "Click") are the mouse's, and stay.

export interface GeneralView {
  keys: GeneralKey[];
  /** The group shown. */
  group: GeneralGroup;
  /** The live key of an editable button ("M", "Escape"). */
  keyOf: (b: CatalogButton) => string;
  /** The button whose key is being captured, if any. */
  capturing: CatalogButton | null;
  iconUrl: (path: string) => string | null;
  /** Start capturing a new key for an editable button. */
  pick: (b: CatalogButton) => void;
  /** The same for one of our own bindings: its key, which is being captured, and the press. */
  bindKey: (id: string) => string;
  capturingBind: string | null;
  pickBind: (id: string) => void;
}

/** A key as a cap prints it. */
const CAP: Record<string, string> = { Escape: "Esc", " ": "Space", Backspace: "Bksp", Delete: "Del" };
const capText = (k: string): string => CAP[k] ?? k;

/** One of our own bindings, as the cap that edits it. */
function bindCap(view: GeneralView, id: string, label = view.bindKey(id)): HTMLElement {
  const on = view.capturingBind === id;
  const el = document.createElement("span");
  el.className = "hk-cap hk-cap-edit";
  el.textContent = on ? "…" : label;
  el.classList.toggle("capturing", on);
  el.addEventListener("pointerdown", (e) => { if (e.button === 0) { e.preventDefault(); view.pickBind(id); } });
  return el;
}

function editableCap(view: GeneralView, b: CatalogButton): HTMLElement {
  const cap = document.createElement("span");
  cap.className = "hk-cap hk-cap-edit";
  const k = view.keyOf(b);
  cap.textContent = view.capturing === b ? "…" : capText(k) || "—";
  cap.classList.toggle("capturing", view.capturing === b);
  cap.addEventListener("pointerdown", (e) => { if (e.button === 0) { e.preventDefault(); view.pick(b); } });
  return cap;
}

/** One row: the key caps, then what it does. */
function row(view: GeneralView, k: GeneralKey): HTMLElement {
  const el = document.createElement("div");
  el.className = "hk-row";
  const keys = document.createElement("div");
  keys.className = "hk-row-keys";
  const text = document.createElement("div");
  text.className = "hk-row-text";
  if (k.button) {
    el.classList.add("editable");
    const url = view.iconUrl(k.button.icon);
    if (url) {
      const icon = document.createElement("span");
      icon.className = "hk-row-icon";
      icon.style.backgroundImage = `url(${url})`;
      text.appendChild(icon);
    }
    keys.appendChild(editableCap(view, k.button));
    text.append(k.text);
  } else {
    // The ten group keys and the five heroes' take a line of their own.
    if ((k.caps?.length ?? 0) > 4) el.classList.add("wide");
    for (const c of k.caps ?? []) {
      if ("bind" in c) keys.append(bindCap(view, c.bind));
      else keys.append(Object.assign(document.createElement("span"), { className: "hk-join", textContent: c.word }));
    }
    text.innerHTML = wc3ToHtml(k.text) + (k.note ? ` <span class="hk-note">${escapeHtml(k.note.replace(/^\(|\)$/g, ""))}</span>` : "");
  }
  el.append(keys, text);
  return el;
}

const inGroup = (view: GeneralView, g: GeneralGroup): GeneralKey[] => view.keys.filter((k) => k.group === g);

/** The six orders as the card has them, with their badges. Clicking one captures its key. */
function ordersCard(view: GeneralView, buttons: CatalogButton[], pos: (b: CatalogButton) => [number, number] | null): HTMLElement {
  const grid = document.createElement("div");
  grid.className = "hk-card hk-card-inline";
  const at = new Map<number, CatalogButton>();
  for (const b of buttons) { const p = pos(b); if (p) at.set(p[1] * 4 + p[0], b); }
  for (let i = 0; i < 12; i++) {
    const cell = document.createElement("div");
    cell.className = "hk-slot";
    const b = at.get(i);
    if (b) {
      const btn = document.createElement("div");
      btn.className = "hk-btn";
      const url = view.iconUrl(b.icon);
      if (url) btn.style.backgroundImage = `url(${url})`;
      btn.classList.toggle("selected", view.capturing === b);
      const k = view.keyOf(b);
      const badge = document.createElement("span");
      badge.className = "hud-count-badge hud-hotkey-badge";
      const letter = document.createElement("span");
      letter.textContent = view.capturing === b ? "…" : capText(k);
      badge.appendChild(letter);
      badge.classList.toggle("long", capText(k).length > 1);
      btn.appendChild(badge);
      btn.addEventListener("pointerdown", (e) => { if (e.button === 0) view.pick(b); });
      cell.appendChild(btn);
    }
    grid.appendChild(cell);
  }
  return grid;
}

function drawList(host: HTMLElement, view: GeneralView, pos: (b: CatalogButton) => [number, number] | null): void {
  const pane = document.createElement("div");
  pane.className = "hk-general hk-general-list";
  const title = document.createElement("div");
  title.className = "hk-heading";
  title.textContent = GENERAL_GROUP_LABEL[view.group];
  pane.appendChild(title);
  const keys = inGroup(view, view.group);
  if (view.group === "orders") {
    const top = document.createElement("div");
    top.className = "hk-orders";
    const cardButtons = keys.filter((k) => k.button && /^cmd(move|stop|holdpos|attack|patrol|attackground)$/i.test(k.button.section)).map((k) => k.button!);
    top.appendChild(ordersCard(view, cardButtons, pos));
    const side = document.createElement("div");
    side.className = "hk-rows";
    for (const k of keys) if (k.button && !cardButtons.includes(k.button)) side.appendChild(row(view, k));
    top.appendChild(side);
    pane.appendChild(top);
    const hint = document.createElement("div");
    hint.className = "hk-hint";
    hint.textContent = "These are the same on every unit's card. Click a key, then press its new one.";
    pane.appendChild(hint);
    const rest = document.createElement("div");
    rest.className = "hk-rows";
    for (const k of keys) if (!k.button) rest.appendChild(row(view, k));
    pane.appendChild(rest);
  } else if (view.group === "inventory") {
    pane.appendChild(pockets(view, keys));
    const hint = document.createElement("div");
    hint.className = "hk-hint";
    hint.innerHTML = "A digit is the number keypad's, with <span class=\"hk-gold\">Num Lock</span> on. Click a slot, then press its new key.";
    pane.appendChild(hint);
  } else {
    const rows = document.createElement("div");
    rows.className = "hk-rows";
    for (const k of keys) rows.appendChild(row(view, k));
    pane.appendChild(rows);
  }
  pane.appendChild(groupNote(view.group));
  host.appendChild(pane);
}

/** The six pockets as the console's 2×3 grid, each wearing its keypad key in the corner badge. */
function pockets(view: GeneralView, keys: GeneralKey[]): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "hk-card hk-card-inline hk-pockets";
  for (const k of keys) {
    const cell = document.createElement("div");
    cell.className = "hk-slot";
    const id = k.caps?.find((c) => "bind" in c)?.bind ?? "";
    const btn = document.createElement("div");
    btn.className = "hk-btn";
    const on = view.capturingBind === id;
    btn.classList.toggle("selected", on);
    const label = on ? "…" : view.bindKey(id).replace(/^Num (?=\d)/, "");
    const badge = document.createElement("span");
    badge.className = "hud-count-badge hud-hotkey-badge";
    badge.appendChild(document.createElement("span")).textContent = label;
    badge.classList.toggle("long", label.length > 1);
    btn.append(badge);
    btn.addEventListener("pointerdown", (e) => { if (e.button === 0) { e.preventDefault(); view.pickBind(id); } });
    cell.append(btn);
    wrap.appendChild(cell);
  }
  return wrap;
}

function groupNote(g: GeneralGroup): HTMLElement {
  const el = document.createElement("div");
  el.className = "hk-fixed-note";
  el.textContent = g === "orders"
    ? "A command button takes a letter. Any other key here takes any key, with Ctrl, Alt or Shift too."
    : "Click a key, then press its new one. Backspace puts the game's own back.";
  return el;
}

/** Draw the General tab into `host` (the FDF's `HotkeyGeneralSide`). */
export function drawGeneral(host: HTMLElement, view: GeneralView, pos: (b: CatalogButton) => [number, number] | null): void {
  host.textContent = "";
  drawList(host, view, pos);
}
