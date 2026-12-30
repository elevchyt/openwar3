import { ArrowDownToLine, FolderOpen, GripVertical, Link, Trash2, createElement as lucideIcon, type IconNode } from "lucide";
import { MODS_DIALOG_OVERRIDE, OW3_STRINGS } from "../overrides";
import { MOD_ARCHIVES, modNameFrom, readModLink } from "../mods/links";
import { ModList, sizeText, type Mod } from "../mods/mock";
import type { DataSource } from "../vfs/types";
import { openContextMenu } from "./contextMenu";
import { cloneNamespaced, type FdfLibrary } from "./fdf/library";
import type { FdfFrame } from "./fdf/parser";
import { mountFdfScreen, type FdfScreen, type FdfScreenHandlers } from "./fdf/render";
import { setGameTip } from "./gameTip";
import { showGlueDialog } from "./glueDialog";
import { findFrame, num, setProp } from "./mapBrowser";
import { showPatchDialog } from "./patchDialog";
import { widescreen } from "./widescreen";

// Options → Mods. A MOCK-UP: three layouts over one model, for the developer to pick from. The
// list, the order, the switches, Delete and Import all answer, but nothing is read, fetched,
// unpacked or mounted (src/mods/mock.ts), and the list is back to its samples on the next launch.
//
//   A  one list in the settings frame, every control on the row
//   B  a short list in the settings frame, buttons that act on the picked mod, its details below
//   C  a window over the Options screen: numbered rows that can also be dragged, details beside them
//
// `?modsui=a|b|c` picks one (A without it). The frames are ours, `src/overrides/ui/ModsPanel.fdf`.
//
// The one rule every layout says out loud: the HIGHER mod wins a file that two of them have.

export type ModsLayout = "a" | "b" | "c";

export function modsLayout(): ModsLayout {
  const want = new URLSearchParams(location.search).get("modsui")?.toLowerCase();
  return want === "b" || want === "c" ? want : "a";
}

const HINT = "Mods higher on the list win when two of them change the same file.";
const DIALOG_FDF = "UI\\FrameDef\\Glue\\DialogWar3.fdf";
/** What a disk import takes: an archive, or a mod handed out as loose model and texture files (Classic HD). */
const ACCEPT = [...MOD_ARCHIVES, ".mdx", ".blp", ".dds"].join(",");
/** The size a made-up download runs at, since nothing here asks a server. */
const MOCK_MB = 413;

/** Row pitch, and the bar's room taken off the list's own width in ModsPanel.fdf. */
const ROW: Record<ModsLayout, { frame: string; list: string; pitch: number }> = {
  a: { frame: "ModsRowA", list: "ModsListA", pitch: 0.047 },
  b: { frame: "ModsRowB", list: "ModsListB", pitch: 0.032 },
  c: { frame: "ModsRowC", list: "ModsListC", pitch: 0.047 },
};
/** Frames as wide as the settings frame, which is 0.1 narrower at 4:3 (OptionsMenu.fdf `GameplayPanelBox43`). */
const NARROWS = new Set([
  "ModsPanelA", "ModsPanelAHint", "ModsListABackdrop", "ModsListA", "ModsRowA", "ModsRowAName", "ModsRowAMeta", "ModsCountA",
  "ModsPanelB", "ModsPanelBHint", "ModsListBBackdrop", "ModsListB", "ModsRowB", "ModsRowBName",
  "ModsInfoBBackdrop", "ModsInfoBName", "ModsInfoBMeta", "ModsInfoBAbout", "ModsInfoBClash",
]);
/** What the Options screen widens (`buttonWidthScale`) and this panel, sized to its frame, does not want widened. */
const WIDENED = new Set(["GLUETEXTBUTTON", "BUTTON"]);

const list = new ModList();
const str = (v: string) => ({ s: v, n: null, str: true });

function widthOf(f: FdfFrame): number | null {
  return f.props.find((p) => p.key === "Width")?.args[0]?.n ?? null;
}

/** Fit the authored 16:9 widths to this screen, and undo the widening the screen will apply. */
function fitWidths(f: FdfFrame, buttonScale: number): void {
  const w = widthOf(f);
  if (w !== null) {
    if (NARROWS.has(f.name)) setProp(f, "Width", [num(w - widescreen(0, 0.1))]);
    else if (WIDENED.has(f.type)) setProp(f, "Width", [num(w / buttonScale)]);
  }
  for (const c of f.children) fitWidths(c, buttonScale);
}

function icon(node: IconNode, cls: string): SVGElement {
  const svg = lucideIcon(node, { "stroke-width": 2.25, "aria-hidden": "true" });
  svg.classList.add(cls);
  return svg;
}

/** A Lucide icon in front of a button's words, as the Download Maps dialog's buttons wear theirs. */
function labelIcon(s: FdfScreen, button: string, node: IconNode): void {
  const span = s.frame(`${button}Text`)?.querySelector("span");
  if (!span) return;
  span.prepend(icon(node, "ow3-sites-icon"));
  span.classList.add("ow3-sites-iconlabel");
}

const metaOf = (m: Mod): string =>
  [m.author ? `by ${m.author}` : m.from && `from ${m.from}`, m.version, sizeText(m.mb), m.files ? `${m.files.toLocaleString("en-US")} files` : ""].filter(Boolean).join("  ·  ");

/** "Wins 34 files over X" / "Loses 7 files to Y", in the green and red the game's own text uses. */
function clashText(m: Mod): string {
  if (!m.enabled) return "Switched off.";
  const { wins, loses } = list.conflicts(m);
  if (!wins.length && !loses.length) return "Shares no files with your other mods.";
  const lines = [
    ...wins.map((c) => `|cff7fd46aOverrides ${c.files} files|r of ${c.mod.name}`),
    ...loses.map((c) => `|cffff8080${c.files} files overridden|r by ${c.mod.name}`),
  ];
  // The pane holds three.
  return (lines.length > 3 ? [...lines.slice(0, 2), `and ${lines.length - 2} more`] : lines).join("|n");
}

/** What a mounted panel needs of the screen it stands in. */
export interface ModsHost {
  container: HTMLElement;
  vfs: DataSource;
  /** The screen's own tables, read again on every build. */
  handlers: FdfScreenHandlers;
  texts: Record<string, string>;
  relayout(): void;
  /** How much the screen widens its buttons (`buttonWidthScale` at this aspect). */
  buttonScale(): number;
}

export class ModsPanel {
  private picked: string | null = list.mods[0]?.id ?? null;
  private s: FdfScreen | null = null;

  constructor(readonly layout: ModsLayout, private readonly host: ModsHost) {
    const { handlers, texts } = host;
    for (const p of ["ModsPanelA", "ModsPanelB", "ModsWindow"]) {
      texts[`${p}Title`] = "Mods";
      texts[`${p}Hint`] = HINT;
    }
    Object.assign(texts, {
      ModsImportAText: "Import...",
      ModsUpBText: "Move Up", ModsDownBText: "Move Down", ModsDeleteBText: "Delete",
      ModsDiskBText: "Import File...", ModsLinkBText: "Import Link...",
      ModsDeleteCText: "Delete", ModsGetCText: "Download", ModsDiskCText: "Import File...", ModsDoneCText: "Done",
      ModsLinkNoteC: "Nexus Mods, Mod DB, Hive Workshop, Google Drive or a direct link. You can also drop a file here.",
    });
    handlers.ModsImportA = () => void this.openImport(true);
    handlers.ModsLinkB = () => void this.openImport(false);
    handlers.ModsDiskB = handlers.ModsDiskC = () => this.pickFiles();
    handlers.ModsUpB = () => this.shift(this.picked, -1);
    handlers.ModsDownB = () => this.shift(this.picked, 1);
    handlers.ModsDeleteB = handlers.ModsDeleteC = () => this.askDelete(list.get(this.picked));
    handlers.ModsGetC = () => this.getTyped("ModsLinkC", "ModsLinkNoteC");
  }

  /** The panel's frames for this build, a row stamped per mod. */
  build(lib: FdfLibrary): FdfFrame {
    const { layout, host } = this;
    const name = layout === "a" ? "ModsPanelA" : layout === "b" ? "ModsPanelB" : "ModsWindow";
    const root = lib.resolveRoot(name);
    const row = lib.resolveRoot(ROW[layout].frame);
    const box = root && findFrame(root, ROW[layout].list);
    if (!root || !row || !box) throw new Error(`ModsPanel.fdf: ${name} is incomplete`);
    fitWidths(root, host.buttonScale());
    fitWidths(row, host.buttonScale());
    const R = ROW[layout].frame;
    list.mods.forEach((m, i) => {
      const r = cloneNamespaced(row, `_m${i}`);
      r.props.push({ key: "SetPoint", args: [str("TOPLEFT"), str(box.name), str("TOPLEFT"), num(0), num(-i * ROW[layout].pitch)] });
      box.children.push(r);
      host.texts[`${R}Name_m${i}`] = m.name;
      host.texts[`${R}Meta_m${i}`] = metaOf(m);
      host.texts[`${R}Rank_m${i}`] = String(i + 1);
      host.handlers[`${R}Up_m${i}`] = () => this.shift(m.id, -1);
      host.handlers[`${R}Down_m${i}`] = () => this.shift(m.id, 1);
    });
    // The bar draws only while the rows overrun the box (ui/fdf/widgets.ts buildScrollFrame).
    const bar = lib.resolveRoot("StandardScrollBarTemplate");
    if (bar) {
      bar.name = `${box.name}ScrollBar`;
      box.children.push(bar);
    }
    const on = list.mods.filter((m) => m.enabled).length;
    host.texts.ModsCountA = list.mods.length ? `${on} of ${list.mods.length} on` : "No mods yet.";
    const m = list.get(this.picked);
    for (const p of ["ModsInfoB", "ModsInfoC"]) {
      host.texts[`${p}Name`] = m?.name ?? "";
      host.texts[`${p}Meta`] = m ? metaOf(m) : "";
      host.texts[`${p}About`] = m?.about ?? (list.mods.length ? "" : "No mods yet. Import one from disk or by link.");
      host.texts[`${p}Clash`] = m ? clashText(m) : "";
    }
    return root;
  }

  /** Fill a finished build: what the FDF cannot say. */
  fill(s: FdfScreen): void {
    this.s = s;
    const R = ROW[this.layout].frame;
    const last = list.mods.length - 1;
    list.mods.forEach((m, i) => {
      const el = s.frame(`${R}_m${i}`);
      if (!el) return;
      el.classList.add("ow3-mods-row");
      el.classList.toggle("off", !m.enabled);
      el.classList.toggle("picked", this.layout !== "a" && m.id === this.picked);
      const box = s.checkBox(`${R}Check_m${i}`);
      if (box) {
        box.checked = m.enabled;
        box.onChange = (v) => { m.enabled = v; this.host.relayout(); };
      }
      this.arrow(s, `${R}Up_m${i}`, i > 0, "Move up");
      this.arrow(s, `${R}Down_m${i}`, i < last, "Move down");
      if (this.layout !== "a") el.addEventListener("click", () => this.pick(m.id));
      el.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        openContextMenu(e.clientX, e.clientY, { title: m.name, items: [
          { label: "Move to top", disabled: i === 0, onPick: () => { list.move(m.id, 0); this.host.relayout(); } },
          { label: "Delete", danger: true, onPick: () => this.askDelete(m) },
        ] });
      });
      const bin = s.frame(`${R}Delete_m${i}`);
      if (bin) this.iconButton(bin, Trash2, `Delete ${m.name}`, () => this.askDelete(m));
      const grip = s.frame(`${R}Grip_m${i}`);
      if (grip) {
        grip.classList.add("ow3-mods-grip");
        grip.append(icon(GripVertical, "ow3-mods-icon"));
        setGameTip(grip, "Drag to reorder");
        grip.addEventListener("pointerdown", (e) => this.drag(e, grip, m, i));
      }
    });
    const at = this.picked ? list.index(this.picked) : -1;
    s.setEnabled("ModsUpB", at > 0);
    s.setEnabled("ModsDownB", at >= 0 && at < last);
    s.setEnabled("ModsDeleteB", at >= 0);
    s.setEnabled("ModsDeleteC", at >= 0);
    labelIcon(s, "ModsDeleteC", Trash2);
    labelIcon(s, "ModsGetC", ArrowDownToLine);
    labelIcon(s, "ModsDiskC", FolderOpen);
    if (this.layout === "c") this.linkField(s, "ModsLinkC", "ModsLinkNoteC", "ModsGetC", this.host.texts.ModsLinkNoteC);
  }

  private arrow(s: FdfScreen, name: string, live: boolean, tip: string): void {
    const el = s.frame(name);
    if (!el) return;
    s.setEnabled(name, live);
    el.classList.add("ow3-mods-arrow");
    setGameTip(el, tip);
  }

  private iconButton(el: HTMLElement, node: IconNode, tip: string, onClick: () => void): void {
    el.classList.add("ow3-mods-bin");
    el.append(icon(node, "ow3-mods-icon"));
    setGameTip(el, tip);
    el.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
  }

  // --- the list ---

  private pick(id: string): void {
    if (id === this.picked) return;
    this.picked = id;
    this.host.relayout();
  }

  private shift(id: string | null, by: number): void {
    if (!id) return;
    list.move(id, list.index(id) + by);
    this.picked = id;
    this.host.relayout();
  }

  /** Drag a row by its grip: a gold line says where it would land. */
  private drag(down: PointerEvent, grip: HTMLElement, m: Mod, from: number): void {
    down.preventDefault();
    const rows = list.mods.map((_, i) => this.s!.frame(`${ROW[this.layout].frame}_m${i}`)!);
    let to = from;
    grip.setPointerCapture(down.pointerId);
    rows[from].classList.add("dragged");
    const move = (e: PointerEvent): void => {
      const others = rows.filter((_, i) => i !== from);
      to = others.filter((r) => { const b = r.getBoundingClientRect(); return e.clientY > b.top + b.height / 2; }).length;
      rows.forEach((r) => r.classList.remove("drop-above", "drop-below"));
      if (to === from) return;
      if (to < others.length) others[to].classList.add("drop-above");
      else others[others.length - 1]?.classList.add("drop-below");
    };
    const end = (e: PointerEvent): void => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", end);
      grip.removeEventListener("pointercancel", end);
      if (e.type === "pointerup") list.move(m.id, to);
      this.picked = m.id;
      this.host.relayout();
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
  }

  /** The menus' own Yes/No, as a map, a replay and a saved game are asked about. */
  private askDelete(m: Mod | undefined): void {
    if (!m) return;
    void showGlueDialog({
      container: this.host.container, vfs: this.host.vfs, buttons: "yesno", dimmed: true,
      text: `Are you sure you want to delete the mod '${m.name}'?|n|n|cff808080${metaOf(m)}|r`,
      onConfirm: () => {
        const at = list.index(m.id);
        list.remove(m.id);
        if (this.picked === m.id) this.picked = (list.mods[at] ?? list.mods[at - 1])?.id ?? null;
        this.host.relayout();
      },
    });
  }

  // --- bringing one in ---

  /** A link field: the note under it says what was understood of the address as it is typed. */
  linkField(s: FdfScreen, field: string, note: string, button: string, idle: string): void {
    const box = s.editBox(field);
    const input = s.frame(field)?.querySelector("input");
    if (!box || !input) return;
    input.placeholder = "Paste a link to a mod";
    input.spellcheck = false;
    input.classList.add("ow3-mods-link");
    const read = (): void => {
      const link = readModLink(box.value);
      s.setEnabled(button, !!link);
      s.setText(note, !box.value.trim() ? idle
        : !link ? "|cffff8080That is not a web address.|r"
        : link.kind === "file" ? `|cff7fd46a${link.site}|r: ${link.name}, a direct download.`
        : `|cff7fd46a${link.site}|r: its page opens so you can pick the file there.`);
    };
    box.onChange = read;
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") return;
      e.stopPropagation(); // the screen's accelerators are not this field's letters
      if (e.key === "Enter") { e.preventDefault(); this.getTyped(field, note); }
    });
    read();
  }

  private getTyped(field: string, note: string): boolean {
    const link = readModLink(this.s?.editBox(field)?.value ?? "");
    if (!link) {
      this.s?.setText(note, "|cffff8080Paste a link to a mod first.|r");
      return false;
    }
    void this.install({ name: link.name, from: link.site, mb: MOCK_MB, download: true });
    return true;
  }

  pickFiles(then?: () => void): void {
    const input = Object.assign(document.createElement("input"), { type: "file", accept: ACCEPT, multiple: true });
    input.addEventListener("change", () => {
      const files = [...(input.files ?? [])];
      if (!files.length) return;
      then?.();
      void this.takeFiles(files);
    });
    input.click();
  }

  /** Several files may be one mod in parts (Classic HD is 17 downloads) or several mods: ask. */
  async takeFiles(files: File[]): Promise<void> {
    const one = (fs: File[]) => ({
      name: modNameFrom(fs[0].name) || fs[0].name, from: "disk", download: false,
      mb: fs.reduce((n, f) => n + f.size, 0) / (1024 * 1024),
    });
    if (files.length === 1) return this.install(one(files));
    await showGlueDialog({
      container: this.host.container, vfs: this.host.vfs, buttons: "yesno", dimmed: true,
      text: `Add these ${files.length} files as one mod?|n|n|cff808080No adds each of them as a mod of its own.|r`,
      onConfirm: () => void this.install(one(files)),
      onCancel: () => void (async () => { for (const f of files) await this.install(one([f])); })(),
    });
  }

  /** The game's own patch box, as a map and Voice Control's model come down in. Pretend work. */
  private async install(src: { name: string; from: string; mb: number; download: boolean }): Promise<void> {
    let running = true;
    let closed: () => void = () => {};
    const gone = new Promise<void>((r) => (closed = r));
    const box = await showPatchDialog({
      container: this.host.container, vfs: this.host.vfs, className: "mod-download",
      title: src.download ? "Downloading Mod" : "Installing Mod", info: src.name,
      onClose: () => { running = false; closed(); },
    });
    const run = (ms: number, line: (f: number) => string): Promise<void> => new Promise((done) => {
      const began = performance.now();
      const tick = (): void => {
        if (!running) return done();
        const f = Math.min(1, (performance.now() - began) / ms);
        box.setProgress(f);
        box.setInfo(line(f));
        if (f < 1) requestAnimationFrame(tick);
        else done();
      };
      tick();
    });
    if (src.download) await run(6000, (f) => `${src.name}: ${Math.round(f * src.mb)} of ${sizeText(src.mb)}`);
    if (running) await run(2500, () => `Extracting ${src.name}...`);
    if (running) {
      this.picked = list.add(src.name, src.from, src.mb).id;
      this.host.relayout();
      box.finish("Mod Installed", `${src.name} is at the top of your list.`);
    }
    await gone;
  }

  private async openImport(disk: boolean): Promise<void> {
    await showImport(this.host, this, disk);
  }

  /** The dialog's field stands in ITS screen, so the link is read there. */
  fromLink(s: FdfScreen, field: string, note: string): boolean {
    const mine = this.s;
    this.s = s;
    const ok = this.getTyped(field, note);
    this.s = mine;
    return ok;
  }
}

/** True while `scrim` is the topmost modal: a question over it answers Escape first. */
function onTop(scrim: HTMLElement): boolean {
  const all = document.querySelectorAll(".glue-dialog-scrim");
  return all[all.length - 1] === scrim;
}

interface Modal { scrim: HTMLElement; close(): void }

function modal(container: HTMLElement): Modal & { screen: FdfScreen | null } {
  const scrim = document.createElement("div");
  scrim.className = "glue-dialog-scrim dimmed ow3-mods";
  container.appendChild(scrim);
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== "Escape" || !onTop(scrim)) return;
    e.preventDefault();
    e.stopPropagation();
    m.close();
  };
  window.addEventListener("keydown", onKey, true);
  const m = {
    scrim,
    screen: null as FdfScreen | null,
    close(): void {
      window.removeEventListener("keydown", onKey, true);
      m.screen?.dispose();
      scrim.remove();
    },
  };
  return m;
}

/** "Import Mod": a file from disk or a pasted link (layout A), or the link alone (layout B). */
async function showImport(host: ModsHost, panel: ModsPanel, disk: boolean): Promise<void> {
  const m = modal(host.container);
  const get = (): void => {
    if (m.screen && panel.fromLink(m.screen, "ModsImportLink", "ModsImportNote")) m.close();
  };
  const texts: Record<string, string> = {
    ModsImportTitle: disk ? "Import Mod" : "Import Mod From Link",
    ModsImportDiskText: "From Disk...",
    ModsImportDiskNote: "A .zip, .7z or .rar, or a mod's own model and texture files.",
    ModsImportLinkLabel: disk ? "Or from a link:" : "Link:",
    ModsImportGetText: "Download",
    ModsImportNote: "Nexus Mods, Mod DB, Hive Workshop, Google Drive, or a direct link to the archive.",
    ModsImportCloseText: "Cancel",
  };
  try {
    m.screen = await mountFdfScreen({
      container: m.scrim, vfs: host.vfs, fdfPath: DIALOG_FDF, rootFrame: "ModsImportDialog",
      overrides: [OW3_STRINGS, MODS_DIALOG_OVERRIDE], centerRoot: true, noShortcutKeys: true,
      textOverrides: texts,
      buildRoot: (lib) => {
        const root = lib.resolveRoot("ModsImportDialog");
        if (!root) throw new Error("ModsPanel.fdf: no ModsImportDialog frame");
        if (!disk) {
          root.children = root.children.filter((c) => !c.name.startsWith("ModsImportDisk"));
          setProp(root, "Height", [num(0.25)]);
          const label = findFrame(root, "ModsImportLinkLabel");
          setProp(label, "SetPoint", [str("TOPLEFT"), str("ModsImportDialog"), str("TOPLEFT"), num(0.05), num(-0.058)]);
        }
        return root;
      },
      handlers: {
        ModsImportDisk: () => panel.pickFiles(() => m.close()),
        ModsImportGet: get,
        ModsImportClose: () => m.close(),
      },
      onBuild: (s) => {
        labelIcon(s, "ModsImportDisk", FolderOpen);
        labelIcon(s, "ModsImportGet", ArrowDownToLine);
        labelIcon(s, "ModsImportLinkLabel", Link);
        panel.linkField(s, "ModsImportLink", "ModsImportNote", "ModsImportGet", texts.ModsImportNote);
        s.editBox("ModsImportLink")?.focus();
        // Enter in the field is this dialog's own Download.
        s.frame("ModsImportLink")?.addEventListener("keydown", (e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          e.stopPropagation();
          get();
        }, true);
      },
    });
  } catch (err) {
    m.close();
    throw err;
  }
}

/** Layout C: the whole panel as a window over the Options screen. */
export async function showModsWindow(container: HTMLElement, vfs: DataSource): Promise<void> {
  const m = modal(container);
  const handlers: FdfScreenHandlers = { ModsDoneC: () => m.close() };
  const texts: Record<string, string> = {};
  let typed = "";
  const panel = new ModsPanel("c", {
    container, vfs, handlers, texts, buttonScale: () => 1,
    relayout: () => { typed = m.screen?.editBox("ModsLinkC")?.value ?? ""; m.screen?.relayout(); },
  });
  m.scrim.addEventListener("dragover", (e) => { e.preventDefault(); m.scrim.classList.add("dropping"); });
  m.scrim.addEventListener("dragleave", (e) => { if (e.target === m.scrim) m.scrim.classList.remove("dropping"); });
  m.scrim.addEventListener("drop", (e) => {
    e.preventDefault();
    m.scrim.classList.remove("dropping");
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length) void panel.takeFiles(files);
  });
  try {
    m.screen = await mountFdfScreen({
      container: m.scrim, vfs, fdfPath: DIALOG_FDF, rootFrame: "ModsWindow",
      overrides: [OW3_STRINGS, MODS_DIALOG_OVERRIDE], centerRoot: true, noShortcutKeys: true,
      textOverrides: texts, handlers,
      buildRoot: (lib) => panel.build(lib),
      onBuild: (s) => {
        const box = s.editBox("ModsLinkC");
        if (box) box.value = typed;
        panel.fill(s);
      },
    });
  } catch (err) {
    m.close();
    throw err;
  }
}
