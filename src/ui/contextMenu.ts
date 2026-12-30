// The CONTEXT MENU — the one right-click menu OpenWar3 draws, on the glue screens and in a match.
//
// THE STANDARD (docs/context-menu.md): whatever wants a right-click menu calls `openContextMenu`
// with its rows. Nothing else in the repo draws one.
//
// Warcraft III has exactly one of its own: Battle.net's chat room raises it on a name
// (`UI\FrameDef\Glue\BattleNetChatActionMenu.fdf`, its type `BattleNetChatActionMenu=0.011` in
// `UI\MiscUI.txt` — "items in the right-click context menu in Battle.net"). A title line in the
// label gold and rows under it, with the menu's corner at the pointer. The ART is the glue
// pulldown's dropped list (`StandardPopupMenuMenuTemplate`), the developer's pick of five, with
// its MenuTextHighlightColor (0.99 0.827 0.0705) on the row under the pointer and the list box's
// blue band behind it.
//
// Everything else — a key hint, a tick, an icon, a submenu, a separator — is OURS.

import { playFdfClick } from "./fdf/render";
import { ninePatch } from "./ninePatch";

export interface ContextMenuItem {
  label: string;
  /** The key printed at the right edge. A hint AND a binding: it picks the row while the menu is up. */
  key?: string;
  /** A picture for the row: a URL the page can draw. */
  icon?: string;
  /** A tick in the margin. */
  checked?: boolean;
  disabled?: boolean;
  /** Something that cannot be taken back (Delete), drawn red. */
  danger?: boolean;
  /** A menu of its own, dropped beside the row. */
  items?: ContextMenuEntry[];
  onPick?: () => void;
}
export type ContextMenuEntry = ContextMenuItem | "-";
export interface ContextMenuSpec {
  title?: string;
  items: ContextMenuEntry[];
}

/** The pulldown's own list (`StandardPopupMenuMenuTemplate`), its numbers in the 0.6-tall UI
 *  space. `BAND` is the edge art's drawn width, `INSET` how far the fill stops short of it, `PAD`
 *  the rows' margin. The row is a little over the pulldown's 0.014: the menu is read, not scanned. */
const ART = {
  fill: "UI\\Widgets\\Glues\\GlueScreen-Button1-BackdropBackground.blp",
  edge: "UI\\Widgets\\Glues\\GlueScreen-Button1-BorderedBackdropBorder.blp",
  check: "UI\\Widgets\\EscMenu\\Human\\checkbox-check.blp",
};
const BAND = 0.016;
const INSET = 0.004;
const PAD = 0.009;
const ROW = 0.0165;
const FONT = 0.011; // MiscUI.txt [FontHeights] BattleNetChatActionMenu

const uiPx = (v: number): string => `calc(var(--stage-h) * ${v / 0.6})`;

let vars: Record<string, string> = {
  "--ctx-band": uiPx(BAND), "--ctx-inset": uiPx(INSET), "--ctx-pad": uiPx(PAD),
  "--ctx-row": uiPx(ROW), "--ctx-font": uiPx(FONT),
};

/** Dress the menu in the install's art — once, as the install mounts (main.ts `mountInstall`). */
export function setContextMenuSkin(blp: (path: string) => HTMLCanvasElement | null): void {
  const edge = ninePatch(blp(ART.edge));
  const fill = blp(ART.fill);
  const check = blp(ART.check);
  vars = {
    ...vars,
    ...(edge && { "--ctx-edge": `url(${edge.url})`, "--ctx-slice": String(edge.tile) }),
    ...(fill && { "--ctx-fill": `url(${fill.toDataURL()})` }),
    ...(check && { "--ctx-check": `url(${check.toDataURL()})` }),
  };
}

interface Level { el: HTMLElement; rows: Row[]; at: number; from: Row | null }
interface Row { el: HTMLElement; item: ContextMenuItem }

let levels: Level[] = [];

/** Take the menu away. Safe to call with none up — a screen's `dispose` does. */
export function closeContextMenu(): void {
  if (!levels.length) return;
  closeFrom(0);
  window.removeEventListener("pointerdown", onPress, true);
  window.removeEventListener("blur", closeContextMenu);
  window.removeEventListener("resize", closeContextMenu);
  window.removeEventListener("wheel", onPress, true);
}

/** Raise a menu with its corner at (x, y), in client pixels: the left one, or the right one for a
 *  menu that hangs under a button. One menu is ever up. */
export function openContextMenu(x: number, y: number, spec: ContextMenuSpec, corner: "left" | "right" = "left"): void {
  closeContextMenu();
  addLevel(spec, null, (w, h) => [
    corner === "right" || x + w > window.innerWidth ? Math.max(0, x - w) : x,
    y + h > window.innerHeight ? Math.max(0, y - h) : y,
  ]);
  window.addEventListener("pointerdown", onPress, true);
  window.addEventListener("blur", closeContextMenu);
  window.addEventListener("resize", closeContextMenu);
  window.addEventListener("wheel", onPress, true);
}

function addLevel(spec: ContextMenuSpec, from: Row | null, place: (w: number, h: number) => [number, number]): void {
  const el = document.createElement("div");
  el.className = "ctx-menu";
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
  if (spec.title) {
    const t = document.createElement("div");
    t.className = "ctx-title";
    t.textContent = spec.title;
    el.appendChild(t);
  }
  const level: Level = { el, rows: [], at: -1, from };
  const items = spec.items.filter((i): i is ContextMenuItem => i !== "-");
  el.classList.toggle("ctx-has-icons", items.some((i) => i.icon));
  el.classList.toggle("ctx-has-checks", items.some((i) => i.checked !== undefined));
  for (const item of spec.items) {
    const r = document.createElement("div");
    el.appendChild(r);
    if (item === "-") { r.className = "ctx-sep"; continue; }
    r.className = "ctx-row";
    r.classList.toggle("disabled", !!item.disabled);
    r.classList.toggle("danger", !!item.danger);
    const part = (cls: string, text = ""): HTMLElement => {
      const s = document.createElement("span");
      s.className = cls;
      s.textContent = text;
      r.appendChild(s);
      return s;
    };
    part("ctx-check").classList.toggle("on", !!item.checked);
    const icon = part("ctx-icon");
    if (item.icon) icon.style.backgroundImage = `url(${item.icon})`;
    part("ctx-label", item.label);
    part("ctx-key", item.key ?? "");
    part("ctx-arrow").classList.toggle("on", !!item.items);
    const row: Row = { el: r, item };
    const index = level.rows.push(row) - 1;
    r.addEventListener("pointerenter", () => { select(level, index); if (item.items) openSub(level, row); });
    r.addEventListener("click", () => pick(level, row));
  }
  document.body.appendChild(el);
  const [left, top] = place(el.offsetWidth, el.offsetHeight);
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  levels.push(level);
}

function openSub(level: Level, row: Row): void {
  const depth = levels.indexOf(level);
  if (levels[depth + 1]?.from === row) return;
  closeFrom(depth + 1);
  if (!row.item.items || row.item.disabled) return;
  const r = row.el.getBoundingClientRect();
  const m = level.el.getBoundingClientRect();
  addLevel({ items: row.item.items }, row, (w, h) => [
    m.right + w > window.innerWidth ? Math.max(0, m.left - w) : m.right,
    // Its first row level with the row it came from.
    Math.max(0, Math.min(r.top - parseFloat(getComputedStyle(level.el).paddingTop), window.innerHeight - h)),
  ]);
}

function closeFrom(depth: number): void {
  for (const l of levels.splice(depth)) l.el.remove();
}

function select(level: Level, index: number): void {
  closeFrom(levels.indexOf(level) + (levels[levels.indexOf(level) + 1]?.from === level.rows[index] ? 2 : 1));
  level.rows.forEach((r, i) => r.el.classList.toggle("on", i === index && !r.item.disabled));
  level.at = index;
}

function pick(level: Level, row: Row): void {
  if (row.item.disabled) return;
  if (row.item.items) return openSub(level, row);
  closeContextMenu();
  playFdfClick();
  row.item.onPick?.();
}

function onPress(e: Event): void {
  if (!levels.some((l) => l.el.contains(e.target as Node))) closeContextMenu();
}

// Listening from the moment the module loads rather than from the moment a menu opens: two capture
// listeners on the window run in the order they were added, and a map list's own (ui/mapBrowser.ts
// `onKey`) is added when its screen mounts — so one added later would see an arrow key only after
// the list underneath had already moved on it.
if (typeof window !== "undefined") window.addEventListener("keydown", onKey, true);

/** The menu holds the keyboard while it is up: nothing it hears reaches the screen beneath. */
function onKey(e: KeyboardEvent): void {
  if (!levels.length) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const level = levels[levels.length - 1];
  const step = (d: number): void => {
    const n = level.rows.length;
    for (let i = 1; i <= n; i++) {
      const at = (level.at < 0 && d < 0 ? n : level.at) + d * i;
      const k = ((at % n) + n) % n;
      if (!level.rows[k].item.disabled) return select(level, k);
    }
  };
  const here = level.rows[level.at];
  if (e.key === "Escape" || e.key === "ArrowLeft") {
    if (levels.length > 1) closeFrom(levels.length - 1);
    else if (e.key === "Escape") closeContextMenu();
  } else if (e.key === "ArrowDown") step(1);
  else if (e.key === "ArrowUp") step(-1);
  else if (e.key === "ArrowRight") { if (here?.item.items) openSub(level, here); }
  else if (e.key === "Enter") { if (here) pick(level, here); }
  else {
    const hit = level.rows.find((r) => r.item.key?.toLowerCase() === e.key.toLowerCase());
    if (hit) pick(level, hit);
  }
}
