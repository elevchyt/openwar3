import { ArrowDownToLine, Link, createElement as lucideIcon, type IconNode } from "lucide";
import { MODS_DIALOG_OVERRIDE, OW3_STRINGS } from "../overrides";
import { shellErrorText } from "../assets/mapFiles";
import { startedMods } from "../mods/files";
import { modNameFrom, plain, readModLink, type ModLink } from "../mods/links";
import { ModList, modFromRow, modsBridge, sizeText, type Mod, type ModsBridge } from "../mods/list";
import type { DataSource } from "../vfs/types";
import { openContextMenu } from "./contextMenu";
import { cloneNamespaced, type FdfLibrary } from "./fdf/library";
import type { FdfFrame } from "./fdf/parser";
import { mountFdfScreen, type FdfScreen, type FdfScreenHandlers } from "./fdf/render";
import { showGlueDialog } from "./glueDialog";
import { findFrame, num, setProp } from "./mapBrowser";
import { showPatchDialog } from "./patchDialog";
import { widescreen } from "./widescreen";

// Options → Mods: a list of mods to switch on and off and put in order, the buttons that act on the
// picked one, and its details below. The frames are ours, `src/overrides/ui/ModsPanel.fdf`.
// The rule the panel says out loud: the HIGHER mod wins a file that two of them have.
//
// Importing, the order, the switches and Delete are kept by the desktop shell (src/mods/list.ts,
// electron/modStore.mjs) as they are made. The GAME reads the mods once, as it mounts the install
// (src/vfs/mods.ts): art, sounds, fonts and words are all long since loaded by the time this panel
// opens. So leaving the options with a different set than it started with offers to restart it.

const HINT = "Mods higher on the list have priority when two of them change the same file.";
const DIALOG_FDF = "UI\\FrameDef\\Glue\\DialogWar3.fdf";
const ROW_PITCH = 0.032;
/** Frames as wide as the settings frame, which is 0.1 narrower at 4:3 (OptionsMenu.fdf `GameplayPanelBox43`). */
const NARROWS = new Set([
  "ModsPanel", "ModsListBackdrop", "ModsList", "ModsRow", "ModsRowName",
  "ModsInfoBackdrop", "ModsInfoName", "ModsInfoMeta", "ModsInfoText",
]);
/** What the Options screen widens (`buttonWidthScale`) and this panel, sized to its frame, does not want widened. */
const WIDENED = new Set(["GLUETEXTBUTTON"]);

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

/** A Lucide icon in front of a button's words, as the Download Maps dialog's buttons wear theirs. */
function labelIcon(s: FdfScreen, button: string, node: IconNode): void {
  const span = s.frame(`${button}Text`)?.querySelector("span");
  if (!span) return;
  const svg = lucideIcon(node, { "stroke-width": 2.25, "aria-hidden": "true" });
  svg.classList.add("ow3-sites-icon");
  span.prepend(svg);
  span.classList.add("ow3-sites-iconlabel");
}

const filesText = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "file" : "files"}`;

const metaOf = (m: Mod): string =>
  [m.from && `from ${m.from}`, sizeText(m.mb), filesText(m.files)].filter(Boolean).join("  ·  ");

const GAME_TEXT = "This mod is a game of its own. While it is switched on you can choose it on the main menu, with the button beside Single Player.";
const LOCKED_TEXT = "|cffff8080Its author has locked its files, so OpenWar3 cannot read them.|r";

/** "Overrides 34 files of X" / "7 files overridden by Y", in the green and red the game's own text uses. */
function clashText(m: Mod): string {
  if (m.locked) return LOCKED_TEXT;
  if (!m.enabled) return "|cff999999Switched off.|r";
  // Played by itself, over everything else on the list (vfs/gameMod.ts).
  if (m.game) return "";
  const { wins, loses } = list.conflicts(m);
  if (!wins.length && !loses.length) return "|cff999999Shares no files with your other mods.|r";
  return [
    ...wins.map((c) => `|cff7fd46aOverrides ${filesText(c.files)}|r of ${c.mod.name}`),
    ...loses.map((c) => `|cffff8080${filesText(c.files)} overridden|r by ${c.mod.name}`),
  ].join("|n");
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
  private picked: string | null = null;
  private readonly shell = modsBridge();
  private read = false;

  constructor(private readonly host: ModsHost) {
    const { handlers, texts } = host;
    Object.assign(texts, {
      ModsPanelTitle: "Mods", ModsPanelHint: HINT,
      ModsUpText: "Move Up", ModsDownText: "Move Down", ModsDeleteText: "Delete",
      ModsDiskText: "Import File...", ModsLinkText: "Import Link...",
    });
    handlers.ModsUp = () => this.shift(this.picked, -1);
    handlers.ModsDown = () => this.shift(this.picked, 1);
    handlers.ModsDelete = () => this.askDelete(list.get(this.picked));
    handlers.ModsDisk = () => void this.pickFiles();
    handlers.ModsLink = () => void showImportLink(host, this);
    this.picked = list.mods[0]?.id ?? null;
    void this.refresh();
  }

  /** Read the list off the disk again, with `pick` the row to stand on. */
  private async refresh(pick = this.picked): Promise<void> {
    try {
      if (this.shell) list.mods = (await this.shell.list()).map(modFromRow);
      else if (import.meta.env.DEV && !list.mods.length) list.mods = (await import("../mods/samples")).SAMPLE_MODS();
      else return;
    } catch (err) {
      console.warn("[mods] the list could not be read:", err);
      return;
    }
    this.read = true;
    this.picked = list.get(pick)?.id ?? list.mods[0]?.id ?? null;
    this.host.relayout();
  }

  /** The order and the switches, as they now stand. */
  private save(): void {
    this.host.relayout();
    void this.shell?.arrange(list.mods.map(({ id, enabled }) => ({ id, enabled })))
      .catch((err) => { this.say(shellErrorText(err)); return this.refresh(); });
  }

  /** Are the mods that are on, or their order, other than the game was started with? */
  get changed(): boolean {
    return !!this.shell?.started && this.read && list.mods.filter((m) => m.enabled).map((m) => m.id).join() !== startedMods().join();
  }

  private say(text: string): void {
    void showGlueDialog({ container: this.host.container, vfs: this.host.vfs, buttons: "ok", dimmed: true, text: plain(text) });
  }

  /** The panel's frames for this build, a row stamped per mod. */
  build(lib: FdfLibrary): FdfFrame {
    const { host } = this;
    const root = lib.resolveRoot("ModsPanel");
    const row = lib.resolveRoot("ModsRow");
    const box = root && findFrame(root, "ModsList");
    if (!root || !row || !box) throw new Error("ModsPanel.fdf is incomplete");
    fitWidths(root, host.buttonScale());
    fitWidths(row, host.buttonScale());
    list.mods.forEach((m, i) => {
      const r = cloneNamespaced(row, `_m${i}`);
      r.props.push({ key: "SetPoint", args: [str("TOPLEFT"), str(box.name), str("TOPLEFT"), num(0), num(-i * ROW_PITCH)] });
      box.children.push(r);
      host.texts[`ModsRowName_m${i}`] = m.name;
    });
    // The bar draws only while the rows overrun the box (ui/fdf/widgets.ts buildScrollFrame).
    const bar = lib.resolveRoot("StandardScrollBarTemplate");
    if (bar) {
      bar.name = `${box.name}ScrollBar`;
      box.children.push(bar);
    }
    const m = list.get(this.picked);
    host.texts.ModsInfoName = m?.name ?? "";
    host.texts.ModsInfoMeta = m ? metaOf(m) : "";
    host.texts.ModsInfoText = m
      ? [m.game ? GAME_TEXT : "", m.about.replace(/\n/g, "|n"), clashText(m)].filter(Boolean).join("|n|n")
      : this.shell ? "No mods yet. Import one from disk or by link." : "Mods need the OpenWar3 desktop app.";
    return root;
  }

  /** Fill a finished build: what the FDF cannot say. */
  fill(s: FdfScreen): void {
    const last = list.mods.length - 1;
    list.mods.forEach((m, i) => {
      const el = s.frame(`ModsRow_m${i}`);
      if (!el) return;
      el.classList.add("ow3-mods-row");
      el.classList.toggle("off", !m.enabled);
      el.classList.toggle("picked", m.id === this.picked);
      const box = s.checkBox(`ModsRowCheck_m${i}`);
      if (box) {
        box.checked = m.enabled;
        box.onChange = (v) => { m.enabled = v; this.save(); };
      }
      el.addEventListener("click", () => this.pick(m.id));
      el.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        openContextMenu(e.clientX, e.clientY, { title: m.name, items: [
          { label: "Move to top", disabled: i === 0, onPick: () => { list.move(m.id, 0); this.save(); } },
          ...(this.shell ? [{ label: "Open file location", onPick: () => void this.shell?.reveal(m.id) }] : []),
          { label: "Delete", danger: true, onPick: () => this.askDelete(m) },
        ] });
      });
    });
    const at = this.picked ? list.index(this.picked) : -1;
    s.setEnabled("ModsUp", at > 0);
    s.setEnabled("ModsDown", at >= 0 && at < last);
    s.setEnabled("ModsDelete", at >= 0);
    s.setEnabled("ModsDisk", !!this.shell);
    s.setEnabled("ModsLink", !!this.shell);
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
    this.save();
  }

  /** The menus' own Yes/No, as a map, a replay and a saved game are asked about. */
  private askDelete(m: Mod | undefined): void {
    if (!m) return;
    void showGlueDialog({
      container: this.host.container, vfs: this.host.vfs, buttons: "yesno", dimmed: true,
      text: `Are you sure you want to delete the mod '${m.name}'?|n|n|cff808080${metaOf(m)}|r`,
      onConfirm: () => {
        const at = list.index(m.id);
        const next = this.picked === m.id ? (list.mods[at + 1] ?? list.mods[at - 1])?.id ?? null : this.picked;
        void this.shell?.remove(m.id).catch((err) => this.say(shellErrorText(err))).then(() => this.refresh(next));
      },
    });
  }

  // --- bringing one in ---

  /** A link that was read (`readModLink`): fetched, or for a page opened so the player picks the file. */
  fromLink(link: ModLink): void {
    const browse = link.kind === "page";
    void this.install(link.name || link.site, browse ? `Choose the file to download on ${link.site}.` : `Asking ${link.site}...`, (shell) =>
      shell.importLink({ link: link.url, title: link.name, from: link.site, browse, cursor: getComputedStyle(document.body).cursor }));
  }

  private async pickFiles(): Promise<void> {
    const files = (await this.shell?.pick().catch((err) => { this.say(shellErrorText(err)); return []; })) ?? [];
    if (!files.length) return;
    const one = (which: number[]): Promise<void> => {
      const name = modNameFrom(files[which[0]]);
      return this.install(name || plain(files[which[0]]), "Reading the files...", (shell) => shell.importFiles(which, name));
    };
    const all = files.map((_, i) => i);
    if (files.length === 1) return one(all);
    // Several files may be one mod in parts (Classic HD is 17 downloads) or several mods: ask.
    await showGlueDialog({
      container: this.host.container, vfs: this.host.vfs, buttons: "yesno", dimmed: true,
      text: `Add these ${files.length} files as one mod?|n|n|cff808080No adds each of them as a mod of its own.|r`,
      onConfirm: () => void one(all),
      onCancel: () => void (async () => { for (const i of all) await one([i]); })(),
    });
  }

  /** An import behind the game's own patch box, as a map and Voice Control's model come down in. */
  private async install(name: string, first: string, run: (shell: ModsBridge) => Promise<string | null>): Promise<void> {
    const { shell } = this;
    if (!shell) return;
    let running = true;
    let closed: () => void = () => {};
    const gone = new Promise<void>((r) => (closed = r));
    const box = await showPatchDialog({
      container: this.host.container, vfs: this.host.vfs, className: "mod-download",
      title: "Importing Mod", info: first,
      onClose: () => { if (running) shell.cancel(); closed(); },
    });
    const stop = shell.onProgress((p) => {
      const mb = (n: number): string => sizeText(n / (1024 * 1024));
      box.setProgress(p.total ? p.received / p.total : 0);
      box.setInfo(p.stage === "unpack" ? `Extracting ${name}...` : p.total ? `${name}: ${mb(p.received)} of ${mb(p.total)}` : `${name}: ${mb(p.received)}`);
    });
    try {
      const id = await run(shell);
      running = false;
      if (!id) box.close();
      else {
        await this.refresh(id);
        box.setProgress(1);
        box.finish("Mod Imported", `${list.get(id)?.name ?? name} is at the top of your list.`);
      }
    } catch (err) {
      running = false;
      box.finish("Import Failed", plain(shellErrorText(err)), false);
    } finally {
      stop();
    }
    await gone;
  }
}

/** True while `scrim` is the topmost modal: a question over it answers Escape first. */
function onTop(scrim: HTMLElement): boolean {
  const all = document.querySelectorAll(".glue-dialog-scrim");
  return all[all.length - 1] === scrim;
}

/** "Import Mod From Link": one field, and under it what was understood of the address as it is typed. */
async function showImportLink(host: ModsHost, panel: ModsPanel): Promise<void> {
  const scrim = document.createElement("div");
  scrim.className = "glue-dialog-scrim dimmed";
  host.container.appendChild(scrim);
  let screen: FdfScreen | null = null;
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== "Escape" || !onTop(scrim)) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const close = (): void => {
    window.removeEventListener("keydown", onKey, true);
    screen?.dispose();
    scrim.remove();
  };
  window.addEventListener("keydown", onKey, true);

  const idle = "Google Drive, MEGA, MediaFire, Dropbox, Nexus Mods, Mod DB, Hive Workshop, or a direct link.";
  const typed = (): string => screen?.editBox("ModsImportLink")?.value ?? "";
  const get = (): void => {
    const link = readModLink(typed());
    if (!link) return void screen?.setText("ModsImportNote", "|cffff8080Paste a link to a mod first.|r");
    close();
    panel.fromLink(link);
  };
  try {
    screen = await mountFdfScreen({
      container: scrim, vfs: host.vfs, fdfPath: DIALOG_FDF, rootFrame: "ModsImportDialog",
      overrides: [OW3_STRINGS, MODS_DIALOG_OVERRIDE], centerRoot: true, noShortcutKeys: true,
      textOverrides: {
        ModsImportTitle: "Import Mod From Link",
        ModsImportLinkLabel: "Link:",
        ModsImportGetText: "Download",
        ModsImportNote: idle,
        ModsImportCloseText: "Cancel",
      },
      buildRoot: (lib) => {
        const root = lib.resolveRoot("ModsImportDialog");
        if (!root) throw new Error("ModsPanel.fdf: no ModsImportDialog frame");
        return root;
      },
      handlers: { ModsImportGet: get, ModsImportClose: () => close() },
      onBuild: (s) => {
        labelIcon(s, "ModsImportGet", ArrowDownToLine);
        labelIcon(s, "ModsImportLinkLabel", Link);
        const box = s.editBox("ModsImportLink");
        const input = s.frame("ModsImportLink")?.querySelector("input");
        if (!box || !input) return;
        input.placeholder = "Paste a link to a mod";
        input.spellcheck = false;
        input.classList.add("ow3-mods-link");
        const read = (): void => {
          const link = readModLink(box.value);
          s.setEnabled("ModsImportGet", !!link);
          s.setText("ModsImportNote", !box.value.trim() ? idle
            : !link ? "|cffff8080That is not a web address.|r"
            : link.kind === "file" ? `|cff7fd46a${link.site}|r: ${link.name || "a direct download"}.`
            : `|cff7fd46a${link.site}|r: its page opens so you can pick the file there.`);
        };
        box.onChange = read;
        input.addEventListener("keydown", (e) => {
          if (e.key === "Escape") return;
          e.stopPropagation(); // the screen's accelerators are not this field's letters
          if (e.key === "Enter") { e.preventDefault(); get(); }
        });
        read();
        box.focus();
      },
    });
  } catch (err) {
    close();
    throw err;
  }
}
