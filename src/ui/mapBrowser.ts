import type { DataSource } from "../vfs/types";
import { onEditionChange } from "../data/edition";
import { blpToCanvas, tgaToCanvas } from "../render/blputil";
import { mapSizeLabel } from "../data/gameplayConstants";
import type { MapInfo } from "../world/mapInfo";
import { decodeMinimap, readMapInfoOf, readMapPreviewOf, type Pixels } from "../world/mapRead";
import { unsupportedReason } from "../compat/mapFormat";
import { readMapPreview, type MapPreview } from "../world/mapPreview";
import type { MapMaker } from "../world/mapSignature";
import { loadUnitRegistry, type UnitRegistry } from "../data/units";
import { MAPS_PREFIX } from "../assets/opfs";
import { SEAT_COLORS } from "./hud";
import type { FdfFrame } from "./fdf/parser";
import type { FdfLibrary } from "./fdf/library";
import { uiFont, type FdfScreen } from "./fdf/render";
import { rankMatches } from "./mapSearch";
import { MapFind, findSkinVars } from "./mapFind";
import { MapSitesEntry } from "./mapSitesPanel";
import type { ArrivedMap } from "./mapSites";
import { gameFontsReady, onGameFontsReady } from "./gameFont";
import type { ListItem } from "./fdf/widgets";
import { mountWorking } from "./workingIndicator";
import { modalOver } from "./modal";
import { closeContextMenu, openContextMenu, type ContextMenuItem } from "./contextMenu";
import { showGlueDialog } from "./glueDialog";
import { mapFileOps, shellErrorText } from "../assets/mapFiles";
import { stripMarkup } from "../game/chat";
import { clearPlusBadge, markPlusMap } from "./plusBadge";

// The map browser: the folder-browsing map list (MapListBox.fdf) and the map summary pane
// (MapInfoPane.fdf), which are the SAME two widgets on every screen that picks a map.
//
// This started life inside ui/fdfSkirmish.ts and was lifted out when the LAN create screen
// (ui/fdfLanCreate.ts, UI\FrameDef\Glue\LocalMultiplayerCreate.fdf) turned out to be the
// Custom Game screen's left column and right column with the player rows taken out — the
// engine composes both from the same two files, so we compose them from the same code.
//
// The one thing that is NOT shared is the pane's GEOMETRY. Each screen's FDF sizes its own
// MapInfoPaneContainer and they disagree — Skirmish 0.234×0.2875, LocalMultiplayerCreate
// 0.271×0.323, LocalMultiplayerJoin 0.271×0.223 (a compact summary, too short for a map's
// description at all). So `layoutInfoPane` takes the box it is laying out into rather than
// baking Skirmish's numbers in, and takes the list of stat rows that box has room for.

/** Tileset letter → name, as the World Editor lists them (WorldEditStrings tileset names). */
const TILESETS: Record<string, string> = {
  A: "Ashenvale", B: "Barrens", C: "Felwood", D: "Dungeon", F: "Lordaeron Fall",
  G: "Underground", I: "Icecrown", J: "Dalaran Ruins", K: "Black Citadel",
  L: "Lordaeron Summer", N: "Northrend", O: "Outland", Q: "Village Fall",
  V: "Village", W: "Lordaeron Winter", X: "Dalaran", Y: "Cityscape", Z: "Sunken Ruins",
};

// The list's row icons — the game's own (MapInfoPane.fdf names icon-file-melee for the
// player-count badge; the folder/UMS icons sit beside it in UI\Widgets\Glues).
const ICON_FOLDER = "UI\\Widgets\\Glues\\icon-folder.blp";
const ICON_FOLDER_UP = "UI\\Widgets\\Glues\\icon-folder-up.blp";
const ICON_MELEE = "UI\\Widgets\\Glues\\icon-file-melee.blp";
const ICON_UMS = "UI\\Widgets\\Glues\\icon-file-ums.blp";

/** Every map we have read, path → info. Module-level, so coming back to a map-picking
 *  screen doesn't re-read and re-parse the whole install's Maps folder a second time. */
const mapCache = new Map<string, MapInfo>();
/** …and the minimap markers of the maps that were actually picked. */
const previewCache = new Map<string, MapPreview | null>();
/** The install's unit table, loaded on the first map picked (it says which neutral buildings
 *  earn a minimap glyph). Module-level for the same reason as the map cache. */
let registry: UnitRegistry | null = null;
// …and it is the EDITION's unit table (src/vfs/edition.ts), so a switch drops it.
onEditionChange(() => { registry = null; });

/**
 * The last map the player STARTED or HOSTED, remembered across sessions so that the next visit to
 * Custom Game or Create Game opens on it: its folder walked into and the map picked, as though
 * they had clicked their way back there. ONE value for both screens (the developer's call):
 * a game made from either is "the map I play", and a host does not want to walk to the same
 * folder again in two places. Written when a game actually starts (`rememberHostedMap`), never
 * when a map is merely clicked: browsing is not a choice.
 */
const LAST_HOSTED_KEY = "openwar3.lastHostedMap";

/** Remember `path` (a key into the maps table) as the map to open on next time. */
export function rememberHostedMap(path: string): void {
  try { localStorage.setItem(LAST_HOSTED_KEY, path); } catch { /* no storage: no memory */ }
}

function lastHostedMap(): string | null {
  try { return localStorage.getItem(LAST_HOSTED_KEY); } catch { return null; }
}

/** A map the player has settled on: the file, and what is inside it. */
export interface ChosenMap {
  path: string;
  file: File;
  info: MapInfo;
}

/** Read a map's w3i (cached across screens and across visits to a screen). */
export async function readMapInfo(maps: Map<string, File>, path: string): Promise<MapInfo | null> {
  const cached = mapCache.get(path);
  if (cached) return cached;
  const file = maps.get(path);
  if (!file) return null;
  const info = await readMapInfoOf(file, baseName(path)); // in a worker: the menu keeps drawing
  mapCache.set(path, info);
  return info;
}

/**
 * A map's preview MARKERS — its gold mines, its shops and its start locations, for stamping
 * onto the minimap picture (`fillMapInfo`). Reading them unpacks the map's terrain header and
 * its placed units, so it happens for the ONE map being shown and is cached across screens.
 *
 * Module-level because the game LOBBY (ui/fdfLanLobby.ts) shows a map it did not browse to:
 * the host picked it on the create screen and a joiner never saw it at all, so neither has a
 * `MapBrowser` to have read it for them.
 */
export async function readMapPreviewFor(
  vfs: DataSource,
  maps: Map<string, File>,
  path: string,
): Promise<MapPreview | null> {
  const cached = previewCache.get(path);
  if (cached !== undefined) return cached;
  const file = maps.get(path);
  if (!file) return null;
  const read = await readMapPreviewOf(file, minimapIcons(vfs));
  previewCache.set(path, read);
  return read;
}

/** The same read from BYTES already in hand — the loading screen's case: it is handed the map
 *  it is about to play, not a path to browse for (ui/loadingScreen.ts). Which neutral buildings
 *  earn a glyph is the unit table's `nbmmIcon`, so the registry is loaded once and kept. */
export function readMapPreviewBytes(vfs: DataSource, bytes: Uint8Array): MapPreview | null {
  return readMapPreview(bytes, minimapIcons(vfs));
}

/** Which neutral buildings earn a glyph. The unit table behind it is loaded on the first question,
 *  and only a map without a `war3map.mmp` ever asks one: loaded for every map picked, it was
 *  ~120 ms of the Custom Game screen's opening for an answer nobody wanted. */
const minimapIcons = (vfs: DataSource) => (id: string): boolean =>
  (registry ??= loadUnitRegistry(vfs)).get(id)?.minimapIcon ?? false;

/** A minimap's decoded pixels, by the map it is of — see `readMinimapPixels`. */
const minimapPixels = new WeakMap<MapInfo, Pixels>();

/** Decode a map's minimap ahead of showing it, off the page's thread. Whoever shows a map without
 *  asking first still gets the picture; it is then decoded on the spot (`minimapPicture`). */
async function readMinimapPixels(info: MapInfo): Promise<void> {
  if (!info.minimap || info.previewImage || minimapPixels.has(info)) return;
  const pixels = await decodeMinimap(info.minimap);
  if (pixels) minimapPixels.set(info, pixels);
}

/**
 * The folder-browsing map list and the summary pane beside it, as one piece of state.
 *
 * A screen owns one of these, points `onChange` at its own re-fill, and calls `fill(screen)`
 * from `onBuild` — the FDF screen rebuilds its DOM on every resize, so this object, not the
 * DOM, is where "which folder, which map" lives.
 */
export class MapBrowser {
  /** Every map on the list — re-derived when one arrives from a map site (`addMap`). */
  private entries: MapEntry[];
  private readonly icons: Icons;
  private readonly minimapIcons: MinimapIcons;
  /** The folder the list is showing. */
  cwd: string;
  /** The map the player picked, or null while none is. */
  selected: ChosenMap | null = null;
  private preview: MapPreview | null = null; // the selected map's minimap markers
  private listScroll = 0; // where the list stands, kept across the screen's rebuilds
  private alive = true; // cleared on dispose, so background reads stop
  /** The search box across the top of the list (ui/mapFind.ts). It took over from the
   *  type-ahead, so the screens' letter accelerators are theirs again. */
  private readonly finder: MapFind;
  /** The way to the map sites — the glyph in the search box and its dialog (ui/mapSitesPanel.ts). */
  private readonly sites: MapSitesEntry;
  /** What the search box has narrowed the list to: the maps shown INSTEAD of the open folder,
   *  best match first — null while it shows the folder. */
  private filter: string[] | null = null;
  /** A row the next fill must SCROLL to. A searched-for map is nowhere near the player's
   *  cursor, which is exactly the case `select` deliberately does not scroll for. */
  private revealPath: string | null = null;
  /** The row the arrow keys stand on. Usually the picked map, but a FOLDER row can be stood on
   *  too (it is only ever opened, never picked), and Enter then walks into it. */
  private cursor: string | null = null;
  /** The screen this browser last filled — the list only takes keys while it is up. */
  private screen: FdfScreen | null = null;
  /** The folders whose maps have all been read — the only ones the list may show. This browser's
   *  own and not the module's, because what a read fills in is `entries`: kept across screens, it
   *  called a folder read whose fresh entries still wore their file names. (The parse itself IS
   *  kept, in `mapCache`, so reading a folder again costs nothing.) */
  private readonly readFolders = new Set<string>();
  /** The read of every folder, while it is running — see `indexAll`. */
  private indexing: Promise<void> | null = null;
  /** The search box is working (ui/mapFind.ts): the list is EMPTY under its ring until the
   *  answer is all in, exactly as it is while a folder is read. */
  private searching = false;
  /** Whether the list last filled had its rows — a folder still being read has none. */
  private listReady = false;
  /** Counts the picks, so a map that takes longer to read than the one clicked after it does not
   *  come back over it. */
  private picks = 0;
  private strings: FdfLibrary | null = null; // for "(up one level)" — GlobalStrings
  private offFontReady: () => void = () => {}; // unsubscribe from the font-ready relayout (issue #82)

  /** A map was picked, or a folder finished reading: the screen should re-fill itself.
   *  A screen whose frames DEPEND on the map (the Custom Game screen's player rows) relayouts
   *  from here instead. */
  onChange: () => void = () => {};
  /** A map row was double-clicked — the screen's "play this one". (Enter no longer is: see
   *  `onNavKey`.) */
  onActivate: () => void = () => {};

  constructor(
    private readonly vfs: DataSource,
    private readonly maps: Map<string, File>,
    /** Where a message box over the screen goes — the screen's own container. */
    private readonly container: HTMLElement,
  ) {
    this.entries = mapEntries(maps);
    this.icons = loadIcons(vfs);
    this.minimapIcons = loadMinimapIcons(vfs);
    // WC3 opens on the expansion's own maps folder — that is where a Frozen Throne
    // install's melee maps live.
    this.cwd = this.entries.some((e) => e.folder.toLowerCase() === "frozenthrone") ? "FrozenThrone" : "";
    // A count badge is canvas-baked in the game font; if the browser is built before the
    // archives' face lands, its digits are the fallback's and won't self-heal. Redraw them
    // (and re-fill the list that shows them) when the real face arrives (issue #82). Only when
    // it isn't loaded yet — a browser built afterwards draws its badges in Friz to begin with.
    if (!gameFontsReady()) {
      this.offFontReady = onGameFontsReady(() => {
        if (!this.alive) return;
        this.icons.invalidateText();
        this.onChange();
      });
    }
    // On the WINDOW, because a map list is not a focusable control and the player has not
    // clicked into anything: the keystrokes have no other route here. In the CAPTURE phase so
    // the search is ahead of anything else listening on the window (ui/fdf/render.ts does, in
    // the bubble phase) rather than racing it.
    window.addEventListener("keydown", this.onKey, true);
    this.finder = new MapFind({
      results: (q) => this.search(q).map((e) => e.path),
      pick: async (path) => { const e = this.entries.find((x) => x.path === path); if (e) await this.jumpTo(e); },
      // Narrowing touches the LIST and nothing else, so it refills the list and nothing else:
      // `onChange` rebuilds the whole screen (the Custom Game screen's player rows hang off the
      // MAP), which was a half-second stall on every search for rows that had not changed.
      setFilter: (paths) => {
        this.filter = paths;
        this.revealPath = null;
        this.listScroll = 0;
        if (this.screen) this.fillList(this.screen);
        else this.onChange();
      },
      warm: () => this.indexAll(),
      // The ring goes up over an EMPTY list, and the answer comes down all at once: rows put up
      // while the search was still picking a map are rows that move under the player's cursor
      // (the developer's call — the same reason a folder is read before it is shown).
      busy: (on) => {
        if (this.searching === on) return;
        this.searching = on;
        if (this.screen) this.fillList(this.screen);
      },
    });
    this.finder.skin(findSkinVars((path) => {
      const bytes = vfs.rawBytes(path);
      return bytes ? blpToCanvas(bytes) : null;
    }));
    this.sites = new MapSitesEntry({ vfs, arrive: (m) => void this.addMap(m) });
  }

  /**
   * A map came in from a map site (ui/mapSites.ts) — Downloaded, Imported, or handed back by a
   * site shown in the desktop app's web view. It is in `Maps\Download\` now, so it joins the list there
   * and is picked, exactly as if the player had walked to it: a map they went and got is the map
   * they mean to look at. The SAME `maps` the screens share, so the next screen has it too.
   */
  async addMap(m: ArrivedMap): Promise<void> {
    if (!this.alive) return;
    this.maps.set(m.key, m.file);
    mapCache.delete(m.key); // a second download of the same name is a different map
    previewCache.delete(m.key);
    // Every OTHER entry is kept as it is: its name and player count were read out of its file
    // (`readFolder`), and a fresh entry is only its file name again.
    const known = new Map(this.entries.map((x) => [x.path, x]));
    this.entries = mapEntries(this.maps).map((x) => (x.path === m.key ? x : known.get(x.path) ?? x));
    const e = this.entries.find((x) => x.path === m.key);
    this.readFolders.delete(e?.folder ?? ""); // the new one is read on the way in, its neighbours are cached
    if (!e) return;
    // The folder was just struck off as read, and `jumpTo` only reads a folder it WALKS INTO —
    // so when the new map lands in the folder already open (Maps\Download, the usual case), the
    // list sat on its "working" ring for ever, waiting for a read nothing would start. Read it
    // here: its old maps are cached, so this is the one new file.
    if (e.folder === this.cwd) {
      this.onChange(); // the ring, while the new map is read
    }
    await this.readFolder(e.folder);
    if (!this.alive) return;
    // A list the search box has narrowed was narrowed before this map existed: ask it again, so
    // the map the player went and got for that search is among its answers — now that it has been
    // read, and answers by its own name.
    if (this.filter && this.finder.query) this.filter = this.search(this.finder.query).map((x) => x.path);
    await this.jumpTo(e);
  }

  /** Hand over the screen's FDF library, for the strings the list shows. */
  useStrings(lib: FdfLibrary): void {
    this.strings = lib;
  }

  /** Pick a map: its w3i, its minimap and the markers on it are all read before it is shown, so
   *  the screen is rebuilt ONCE for it, with everything in place. */
  async choose(path: string): Promise<void> {
    const file = this.maps.get(path);
    const pick = ++this.picks;
    this.cursor = path; // now, or an arrow key held down steps from the row before
    const info = await readMapInfo(this.maps, path);
    if (!file || !info) return;
    const [preview] = await Promise.all([
      readMapPreviewFor(this.vfs, this.maps, path).catch(() => null), // a map whose terrain will not read still plays
      readMinimapPixels(info),
    ]);
    if (!this.alive || pick !== this.picks || !this.maps.has(path)) return;
    this.selected = { path, file, info };
    this.preview = preview;
    this.onChange();
  }

  /** A double-click PLAYS the map under it, and its first click's read may still be going: wait
   *  for that map, or the one picked before it would be the one started. */
  private async activate(path: string): Promise<void> {
    if (this.selected?.path !== path) await this.choose(path);
    if (this.alive && this.selected?.path === path) this.onActivate();
  }

  /**
   * Open the screen's list: on the last map the player started or hosted (`rememberHostedMap`)
   * when it is still in the install and playable, its folder walked into and the row scrolled
   * to, as `jumpTo` does for a search; otherwise on the folder WC3 opens on.
   */
  async openInitial(): Promise<void> {
    const last = lastHostedMap();
    const e = last ? this.entries.find((x) => x.path === last) : undefined;
    if (!e) { await this.openFolder(this.cwd); return; }
    await this.openFolder(e.folder);
    if (!this.alive || this.cwd !== e.folder) return; // the player moved on
    // The folder's read says whether the map still reads and plays here (an edition switch, a
    // format this engine cannot play): such a row is not one to start the screen on.
    const read = this.entries.find((x) => x.path === e.path);
    if (!read || read.invalid || read.unsupported || this.selected) return;
    this.revealPath = e.path;
    await this.choose(e.path);
  }

  /**
   * Walk into a folder (or back out of one): the list is a directory browser.
   *
   * A folder is READ BEFORE it is shown. Every row's name, icon and player count live inside
   * the map file, and the maps are what the folder is sorted BY — so posting the rows first
   * and refreshing them as the reads landed meant the player watched "(4)LostTemple" become
   * "Lost Temple" and jump up the list under their cursor. The list goes quiet (empty, and
   * answering nothing) until its folder is in, and then it is right the first time.
   */
  async openFolder(folder: string): Promise<void> {
    this.cwd = folder;
    this.cursor = null;
    this.listScroll = 0; // a new folder starts at its top
    this.onChange(); // empty + disabled: this folder has not been read yet
    await this.readFolder(folder);
    if (!this.alive || this.cwd !== folder) return; // the player left, or moved on
    this.onChange();
  }

  /** Fill the map list and the summary pane on `s`. Call from the screen's `onBuild`. */
  fill(s: FdfScreen): void {
    this.screen = s;
    // The search box FIRST: it takes room off the list's rows, and `fillList` scrolls a found
    // map into view — into the room that is left, not under the box.
    this.finder.place(s.element, s.frame("MapListBox"));
    this.fillList(s);
    this.sites.place(s.frame("MapListBox"), this.finder.row);
    if (this.selected) this.fillInfo(s);
    else clearMapInfo(s);
  }

  /** Put the current folder's rows in the list box, where the player left it, and wire it.
   *  A folder whose maps are still being read shows nothing and takes no clicks. */
  private fillList(s: FdfScreen): void {
    const list = s.list("MapListBox");
    if (!list) return;
    // The search box's matches stand in for the folder, and come from every folder — so they
    // are ready whatever the open one is doing, once the search itself has answered.
    const filtered = this.filtered();
    const ready = !this.searching && (!!filtered || this.readFolders.has(this.cwd));
    const upOneLevel = this.strings?.string("UP_ONE_LEVEL") ?? "(up one level)";
    const rows = !ready ? [] : filtered ?? folderRows(this.entries, this.cwd);
    list.setItems(rows.map((r) => toListItem(r, this.icons, upOneLevel)));
    list.setEnabled(ready);
    // …and while it is empty because its folder is still being read (or the search box is still
    // answering), it SAYS so: an empty, dead list reads as "no maps here" for exactly as long as
    // the reads take.
    this.listReady = ready;
    this.paintWorking();
    // A folder row the arrow keys are standing on keeps its band across a rebuild; otherwise
    // the band is the picked map's.
    if (ready && this.cursor?.startsWith("folder:")) list.select(this.cursor);
    else if (this.selected) list.select(this.selected.path);
    list.scrollTop = this.listScroll;
    // A row the search landed on is brought into view — and then it IS where the list
    // stands, or the next rebuild would scroll back to where the player last clicked.
    if (ready && this.revealPath) {
      list.reveal(this.revealPath);
      this.listScroll = list.scrollTop;
      this.revealPath = null;
    }
    // A single click only ever SELECTS a row. Opening one takes a second click: a folder
    // is walked into on a double-click, a map is played on one.
    list.onChange = (value) => {
      if (value.startsWith("folder:")) { this.cursor = value; return; }
      // The whole screen may be rebuilt from onChange (the Custom Game screen's rows are
      // frames, and there are now a different number of them), which throws the list's DOM
      // away with it. Remember where it stood so it comes back exactly there.
      this.listScroll = s.list("MapListBox")?.scrollTop ?? 0;
      void this.choose(value);
    };
    list.onActivate = (value) => {
      if (value.startsWith("folder:")) void this.openFolder(value.slice("folder:".length));
      else void this.activate(value);
    };
    list.onContext = (value, x, y) => {
      const e = this.entries.find((m) => m.path === value);
      if (e) this.mapMenu(e, x, y);
    };
  }

  /** Right click on a map: where its file is, and Delete. Each row is there only where the way the
   *  install was opened can do it (assets/mapFiles.ts), and with neither there is no menu. */
  private mapMenu(e: MapEntry, x: number, y: number): void {
    const { reveal, remove } = mapFileOps();
    const items: ContextMenuItem[] = [];
    if (reveal) items.push({ label: this.str("OPEN_FILE_LOCATION", "Open file location"), onPick: () => void reveal(e.path).catch((err) => this.say(err)) });
    if (remove) items.push({ label: this.str("DELETE", "Delete"), danger: true, onPick: () => this.askDelete(e, remove) });
    if (items.length) openContextMenu(x, y, { title: stripMarkup(e.label), items });
  }

  /** The menus' own Yes/No box, as a replay and a profile are asked about. Under the question, the
   *  FILE: two versions of one map carry the same name and only their files tell them apart. */
  private askDelete(e: MapEntry, remove: (path: string) => Promise<void>): void {
    void showGlueDialog({
      container: this.container,
      vfs: this.vfs,
      buttons: "yesno",
      dimmed: true,
      text: `${this.str("DELETE_MAP_MESSAGE", "Are you sure you want to delete the map '%s'?").replace("%s", () => stripMarkup(e.label))}|n|n|cff808080${fileName(e.path)}|r`,
      onConfirm: () => void remove(e.path).then(() => this.dropMap(e.path), (err) => this.say(err)),
    });
  }

  private say(err: unknown): void {
    void showGlueDialog({ container: this.container, vfs: this.vfs, buttons: "ok", dimmed: true, text: shellErrorText(err) });
  }

  /** A map's file is gone: off the list, out of the `maps` the other screens share, and out of the
   *  summary pane if it was the one picked. */
  private dropMap(path: string): void {
    this.maps.delete(path);
    mapCache.delete(path);
    previewCache.delete(path);
    if (lastHostedMap() === path) {
      try { localStorage.removeItem(LAST_HOSTED_KEY); } catch { /* no storage: no memory */ }
    }
    if (!this.alive) return;
    this.entries = this.entries.filter((x) => x.path !== path);
    if (this.filter) this.filter = this.filter.filter((p) => p !== path);
    if (this.cursor === path) this.cursor = null;
    this.listScroll = this.screen?.list("MapListBox")?.scrollTop ?? this.listScroll;
    if (this.selected?.path === path) {
      this.selected = null;
      this.preview = null;
      this.onChange();
    } else if (this.screen) this.fillList(this.screen); // the picked map, and the seats set up on it, stand
  }

  /** A string out of the screen's library, or its English when it has none. */
  private str(key: string, fallback: string): string {
    const v = this.strings?.string(key);
    return v && v !== key ? v : fallback;
  }

  /** The list's working ring: up while its folder is being read or the search box is answering
   *  (both of which leave the list empty — `fillList`'s `ready`). */
  private paintWorking(): void {
    const host = this.screen?.frame("MapListBox");
    if (!host) return;
    host.querySelector(":scope > .ow3-working")?.remove();
    if (!this.listReady) mountWorking(host);
  }

  /** Paint the chosen map into the summary pane. */
  private fillInfo(s: FdfScreen): void {
    if (this.selected) fillMapInfo(s, this.selected.info, this.preview, this.minimapIcons);
  }

  /**
   * Read every map in `folder`: a row shows the map's OWN name ("Booty Bay", not
   * "(2)BootyBay"), its player count and whether it is melee or custom, and all four live
   * INSIDE the map file. Each map is read once — the caches are module-level, so a folder
   * visited twice is instant the second time.
   */
  private async readFolder(folder: string): Promise<void> {
    for (const e of this.entries.filter((x) => x.folder === folder)) {
      if (!this.alive) return; // the player left; stop reading files for a screen that is gone
      // An INVALID map is hidden, the way the game leaves out of its list a file it cannot open
      // as a map: one whose w3i will not parse (five of the install's Download maps are saved in
      // a later editor's format, and `parseMapInfo` runs out of bytes in them), one with no w3i
      // at all, and one that declares no slot anybody could be seated in. Each was a row that
      // did nothing when picked — `choose` never gets an info to show.
      try {
        const info = await readMapInfo(this.maps, e.path);
        if (!info || info.slots.length === 0) { e.invalid = true; continue; }
        e.label = info.name || e.label;
        e.melee = info.isMelee;
        if (info.maxPlayers) e.players = info.maxPlayers;
        // A map this engine cannot PLAY is still a map, and still the player's: it keeps its
        // name, its badge and its row, and says why when hovered (src/compat/mapFormat.ts).
        e.unsupported = unsupportedReason(info.format) ?? undefined;
      } catch (err) {
        e.invalid = true;
        console.warn(`[OpenWar3] couldn't read ${e.path}:`, err);
      }
    }
    if (this.alive) this.readFolders.add(folder);
  }

  // --- the keyboard -------------------------------------------------------------------
  //
  // The list's own movement keys, and Ctrl+F for the search box (ui/mapFind.ts). Letters are
  // NOT the list's: they are the screen's button accelerators, as they are on every other glue
  // screen. They used to be a type-ahead search's (issue #137), which is why both screens once
  // mounted with `noShortcutKeys`; the search now lives in a box the player gives the keyboard.

  /** A key pressed while the list is up. */
  private readonly onKey = (e: KeyboardEvent): void => {
    if (!this.alive) return;
    // Ctrl+F (⌘F on a Mac) puts the keyboard in the search box — and is kept from the browser,
    // whose own find bar would search the page's TEXT, which is not where the maps are.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f") {
      if (!this.listening(e.target, true)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.finder.focus();
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (!this.listening(e.target)) return;
    if (this.navigable(e) && this.onNavKey(e.key)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  /**
   * The list's own movement keys: Up/Down step a row, Page Up/Down a boxful, Home/End to either
   * end, and Enter walks into the folder row the cursor is on. Stepping onto a map PICKS it, as a
   * click does, so the summary pane follows the cursor; a folder row is only stood on.
   * Unplayable rows are stepped over, as a click on one does nothing. Returns whether the key was
   * the list's.
   *
   * Enter does NOT play a map. It once did — while the type-ahead owned the letters it was the
   * only way to Start or Create Game from the keyboard — but with the buttons' accelerators back
   * that is their job ("S", "C"), and an Enter meant for a folder that started a game instead
   * was the developer's complaint. A double-click on a map still plays it.
   */
  private onNavKey(key: string): boolean {
    // A list the search box has narrowed is walked as it shows: its matches, best first.
    const filtered = this.filtered();
    if (!filtered && !this.readFolders.has(this.cwd)) return false; // still reading: the list takes nothing
    const values = (filtered ?? folderRows(this.entries, this.cwd))
      .filter((r) => isFolder(r) || !r.unsupported)
      .map((r) => (isFolder(r) ? folderValue(r) : r.path));
    if (!values.length) return false;
    const at = values.indexOf(this.cursor ?? this.selected?.path ?? "");
    if (key === "Enter") {
      const value = at < 0 ? null : values[at];
      if (!value?.startsWith("folder:")) return false;
      void this.openFolder(value.slice("folder:".length));
      return true;
    }
    const list = this.screen?.list("MapListBox");
    // A page is the box's height in rows, less one so the row stepped from stays in view.
    const box = this.screen?.frame("MapListBox")?.querySelector<HTMLElement>(".fdf-list-rows");
    const rowH = box?.querySelector<HTMLElement>(".fdf-list-row")?.offsetHeight ?? 0;
    const page = rowH && box ? Math.max(1, Math.floor(box.clientHeight / rowH) - 1) : 10;
    const step: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page };
    let to: number;
    if (key === "Home") to = 0;
    else if (key === "End") to = values.length - 1;
    else if (key in step) to = at < 0 ? 0 : Math.max(0, Math.min(values.length - 1, at + step[key]));
    else return false;
    if (to === at) return true;
    const value = values[to];
    this.cursor = value;
    this.revealPath = value;
    if (value.startsWith("folder:")) {
      // Nothing to pick, so nothing re-fills the screen: band and scroll the row here.
      list?.select(value);
      list?.reveal(value);
      this.listScroll = list?.scrollTop ?? this.listScroll;
      this.revealPath = null;
    } else {
      void this.choose(value);
    }
    return true;
  }

  /** Whether a movement key is the list's rather than the focused control's: Enter on a
   *  focused button presses THAT button (ui/fdf/render.ts), and a focused slider takes the
   *  arrows as its own (ui/fdf/widgets.ts). With nothing focused every one is the list's. */
  private navigable(e: KeyboardEvent): boolean {
    const to = e.target as HTMLElement | null;
    if (!to || to === document.body || !to.closest) return true;
    if (e.key === "Enter") return !to.closest("[role=button], button, a");
    return !to.closest(".fdf-slider");
  }

  /** Whether a keystroke is the list's to read: its screen is up, live and not typed into.
   *  `typing` lets a field's keystroke through — Ctrl+F means the same in the Game Name box. */
  private listening(target: EventTarget | null, typing = false): boolean {
    const el = this.screen?.element;
    if (!el?.isConnected) return false;
    if (getComputedStyle(el).display === "none") return false; // mounted but hidden
    if (el.classList.contains("fdf-screen-disabled")) return false; // leaving
    if (el.classList.contains("fdf-screen-inert")) return false; // not landed yet
    const to = target as HTMLElement | null;
    if (!typing && to && (to.tagName === "INPUT" || to.tagName === "TEXTAREA" || to.isContentEditable)) return false;
    // A dialog over the screen owns the keyboard (ui/modal.ts) — Enter there is ITS button.
    if (modalOver(el)) return false;
    return !!this.screen?.list("MapListBox");
  }

  /** The maps the search box narrowed the list to, or null while it shows the folder. */
  private filtered(): MapEntry[] | null {
    return this.filter && this.filter
      .map((p) => this.entries.find((e) => e.path === p))
      .filter((e): e is MapEntry => !!e);
  }

  /** Every playable map `q` fits, across every folder, best first — ui/mapSearch.ts ranks. */
  private search(q: string): MapEntry[] {
    return rankMatches(this.entries.filter((e) => !e.invalid && !e.unsupported), q, this.cwd);
  }

  /** Go to a map the search found — walking into its folder first when it is in another.
   *  Resolves once it is in the summary pane, preview markers and all. */
  private async jumpTo(e: MapEntry): Promise<void> {
    this.revealPath = e.path;
    if (e.folder === this.cwd && this.selected?.path === e.path) {
      this.onChange(); // already picked: just show it
      return;
    }
    if (e.folder !== this.cwd) {
      await this.openFolder(e.folder);
      if (!this.alive || this.cwd !== e.folder) return; // the player moved on
    }
    await this.choose(e.path);
  }

  /**
   * Read every folder's maps, once the player has gone to the search box.
   *
   * A map's OWN name ("Turtle Rock"), its colours, its player count and whether it is melee all
   * live inside the file; until its folder has been read a search has only the file name
   * ("(4)TurtleRock") to match and to show. So focusing the box starts the read, and the search
   * WAITS for it (ui/mapFind.ts): the answer goes up once, whole, and never re-sorts itself under
   * the player. Measured on an install of 303 maps (1.1 GB): about six seconds, once — what is
   * read is kept for the session (`mapCache`), so the next screen's is instant.
   */
  private indexAll(): Promise<void> {
    return (this.indexing ??= (async () => {
      for (const folder of new Set(this.entries.map((e) => e.folder))) {
        if (this.readFolders.has(folder)) continue;
        await this.readFolder(folder);
        if (!this.alive) return;
      }
    })().finally(() => { this.indexing = null; }));
  }

  dispose(): void {
    this.alive = false;
    closeContextMenu();
    this.offFontReady();
    this.finder.dispose();
    this.sites.dispose();
    window.removeEventListener("keydown", this.onKey, true);
  }
}

// --- the map summary pane -----------------------------------------------------------

/** The frames of the pane that are a MAP's: the name row over the minimap (player-count
 *  badge, name) and the value half of each stat row. Until one is picked the
 *  pane is only its frame and its labels. */
const NAME_ROW = ["MaxPlayersIcon", "MapNameValue"];

/** The FDF's author badge — MapInfoPane's `AuthIcon`, the scroll beside the map's name. */
const AUTHOR_BADGE = "AuthIcon";
/** What the scroll is drawn with, by who made the map (world/mapSignature.ts). The FDF names
 *  `bnet-blizzard.blp`, the bare lettering, and the engine swaps it: 1.30.4's exe names a family
 *  of `Icon-Map-*` scrolls beside the frame. The real client shows the Blizzard one on its own
 *  maps and the plain one ("Authenticated") on a player's. */
const AUTHOR_BADGE_ART: Record<MapMaker, string> = {
  blizzard: "ui\\widgets\\glues\\Icon-Map-Blizzard.blp",
  community: "ui\\widgets\\glues\\Icon-Map-Blizzard-Community.blp",
  player: "ui\\widgets\\glues\\Icon-Map-Authenticated.blp",
};
const VALUES = ["SuggestedPlayersValue", "MapSizeValue", "MapTilesetValue"];

/** Write the blurb. On a pane that made it scrollable (`makeBlurbScrollable`) it is a TEXTAREA
 *  and takes LINES, not `setText` — one line, being one paragraph that wraps. A pane that did
 *  not is still a plain TEXT frame, and takes the text. */
function setDescription(s: FdfScreen, text: string): void {
  const area = s.textArea("MapDescValue");
  if (area) area.setLines(text ? [text] : []);
  else s.setText("MapDescValue", text);
}

/** No map picked: an empty minimap box under bare labels — nothing of a map is on show, so
 *  the badges that describe one are not either (they are frames, not text, so they are
 *  hidden rather than emptied). */
export function clearMapInfo(s: FdfScreen): void {
  for (const name of [...NAME_ROW, AUTHOR_BADGE]) {
    const el = s.frame(name);
    if (el) el.style.display = "none";
  }
  for (const name of VALUES) s.setText(name, "");
  setDescription(s, "");
  const minimap = s.frame("MinimapImage");
  if (minimap) {
    minimap.querySelector(":scope > .ow3-minimap")?.remove();
    clearPlusBadge(minimap);
    minimap.style.background = "none"; // the cover frame's empty box, not a black one
  }
}

/** Fill the map-info pane: the badge, minimap, the three stat rows and the blurb. */
export function fillMapInfo(
  s: FdfScreen,
  info: MapInfo,
  preview: MapPreview | null,
  icons: MinimapIcons,
  /** The colour a slot's start location is painted — the LAN lobby's picks; absent, the
   *  slot's own default. */
  colorOf?: (slotId: number) => string,
): void {
  for (const name of NAME_ROW) {
    const el = s.frame(name);
    if (el) el.style.display = ""; // back from the empty state — and before centreNameRow measures them
  }
  const author = s.frame(AUTHOR_BADGE);
  const scroll = icons.makers[info.maker];
  if (author) {
    author.style.display = scroll ? "" : "none";
    author.replaceChildren(...(scroll ? [scroll] : []));
  }
  s.setText("MaxPlayersValue", String(info.maxPlayers));
  s.setText("MapNameValue", info.name);
  s.setText("SuggestedPlayersValue", info.recommendedPlayers || `${info.maxPlayers} players`);
  // "Map Size" is a WORD, not a measurement: the game buckets a map by its player count
  // (UI\MiscData.txt [BattleNetCustomFilter]), which is how a 1v1 reads "Small".
  s.setText("MapSizeValue", mapSizeLabel(info.maxPlayers));
  s.setText("MapTilesetValue", TILESETS[info.tileset] ?? info.tileset ?? "—");
  setDescription(s, info.description || "");
  centreNameRow(s);

  // The minimap comes out of the MAP's own archive, not the install's, so it can't go
  // through the renderer's VFS-path sprite table — paint it straight onto the SPRITE frame.
  const el = s.frame("MinimapImage");
  if (!el) return;
  el.querySelector(":scope > .ow3-minimap")?.remove();
  const picture = minimapPicture(info, preview, icons, colorOf);
  if (picture) el.prepend(picture); // a rebuild's fresh frame takes it from the old one
  el.style.background = picture ? "none" : "#000";
  markPlusMap(el, info);
}

/**
 * The summary's minimap picture, markers stamped on — drawn ONCE per map, preview and set of
 * start colours, and put up AS the canvas it was drawn on (`.ow3-minimap`, style.css). A screen
 * re-fills this pane on every rebuild, and decoding the BLP, stamping it and encoding it to a
 * PNG for a CSS background each time was the largest single cost of picking a map — twice per
 * pick (once for the w3i, once when the markers land), and so twice per answer of the search
 * box, which is the stall it was fixed for. Nothing is encoded at all now.
 */
const minimapPictures = new WeakMap<MapInfo, {
  preview: MapPreview | null; icons: MinimapIcons; colors: string; canvas: HTMLCanvasElement | null;
}>();
function minimapPicture(
  info: MapInfo,
  preview: MapPreview | null,
  icons: MinimapIcons,
  colorOf?: (slotId: number) => string,
): HTMLCanvasElement | null {
  // The lobby paints a start in its seat's PICKED colour, so the colours are part of the key.
  const colors = colorOf ? info.slots.map((slot) => colorOf(slot.id)).join() : "";
  const hit = minimapPictures.get(info);
  if (hit && hit.preview === preview && hit.icons === icons && hit.colors === colors) return hit.canvas;
  // The map's own PREVIEW picture (`war3mapPreview.tga`) wins over its minimap here exactly as
  // on the loading screen: a poster, so no markers go on it.
  const poster = info.previewImage ? tgaToCanvas(info.previewImage) : null;
  const canvas = poster ?? pixelsToCanvas(minimapPixels.get(info)) ?? (info.minimap ? blpToCanvas(info.minimap) : null);
  if (canvas && !poster && preview) drawPreviewMarkers(canvas, info, preview, icons, colorOf);
  canvas?.classList.add("ow3-minimap");
  minimapPictures.set(info, { preview, icons, colors, canvas });
  return canvas;
}

/** A fresh canvas every time: the markers are drawn onto it. */
function pixelsToCanvas(p: Pixels | undefined): HTMLCanvasElement | null {
  if (!p) return null;
  const canvas = Object.assign(document.createElement("canvas"), { width: p.width, height: p.height });
  canvas.getContext("2d")!.putImageData(new ImageData(p.data as Uint8ClampedArray<ArrayBuffer>, p.width, p.height), 0, 0);
  return canvas;
}

/**
 * Centre the name row — the player-count badge, the map's name and the author scroll
 * (`AUTHOR_BADGE`) — as one group over the pane. The engine sizes a TEXT frame to its TEXT and
 * then anchors it, so the three sit shoulder to shoulder whatever the name's length; our layout
 * solver gives a text frame a fixed box instead, so the row has to be measured once the name is in.
 *
 * A name too long for the pane WRAPS ("Funny Bunny's Egg Hunt" wants two lines) and the row
 * grows UPWARDS to hold it — its bottom stays where it was, so the minimap below never moves.
 * (Clipping the overflow, which is what a fixed box does, hid half the name.)
 *
 * It grows by TWO lines at most: past that it would climb out of the pane into the chrome, so a
 * name that still does not fit (a custom map's "DotA v6.77b AI 1.1.7 Fun 2.7c" with a version
 * string per author) SHRINKS its type until it does — and the fit is checked against what the
 * box actually holds (`scrollHeight`), because the frame clips: a box sized one line short of
 * its text cut the first line's top and the last line's bottom off.
 */
function centreNameRow(s: FdfScreen): void {
  const badge = s.frame("MaxPlayersIcon");
  const name = s.frame("MapNameValue");
  const pane = s.frame("MapInfoPane");
  const span = name?.querySelector("span");
  if (!badge || !name || !pane || !span) return;

  // The box the FDF gave the name, kept aside: every fill starts from it, or a two-line name
  // would leave the row taller for the one-line name after it. Its type likewise: a shrunk
  // name must not leave the next, shorter one small.
  const baseTop = parseFloat(name.dataset.baseTop ?? (name.dataset.baseTop = name.style.top));
  const baseH = parseFloat(name.dataset.baseH ?? (name.dataset.baseH = name.style.height));
  const baseFont = parseFloat(name.dataset.baseFont ?? (name.dataset.baseFont = name.style.fontSize));
  // A name measured in the fallback face is the wrong width once Friz Quadrata lands (issue
  // #82) — fit it again then, whichever screen filled it.
  if (!gameFontsReady() && !name.dataset.refit) {
    name.dataset.refit = "1";
    onGameFontsReady(() => { if (name.isConnected) centreNameRow(s); });
  }

  const gap = badge.offsetWidth * 0.13; // the FDF's 0.0025 against the badge's own 0.01875
  const emblem = s.frame(AUTHOR_BADGE);
  const author = emblem && emblem.style.display !== "none" ? emblem : null;
  const room = Math.floor(pane.clientWidth - 2 * (badge.offsetWidth + gap));
  // Two lines of the FDF's own type (paintText's line-height 1.2), plus the 2 px of slack below.
  const maxH = Math.max(baseH, Math.ceil(2 * 1.2 * baseFont) + 2);

  // Layout sizes (offset*/scroll*), never getBoundingClientRect: a client rect is scaled by any
  // transform above the pane, and is then not the box the text is laid out in.
  let width = room;
  let height = baseH;
  for (let scale = 1; ; scale -= 0.04) {
    const size = Math.max(8, baseFont * scale);
    name.style.fontSize = `${size}px`;
    // Measure the name as ONE line… `pre`, not `nowrap`: the frame lays text out `pre-wrap`,
    // and `nowrap` collapses the double space a map name often carries ("Uther Party  Ultima-X"),
    // measuring it a space short — so it then wrapped in a box made for exactly one line.
    span.style.whiteSpace = "pre";
    const natural = Math.ceil(span.offsetWidth) + 1;
    span.style.whiteSpace = "";
    width = Math.min(natural, room); // …and give it that, or the room it has
    name.style.width = `${width}px`;
    name.style.height = "auto"; // let it say how tall it wants to be…
    height = Math.max(baseH, Math.ceil(span.offsetHeight) + 2);
    if (height <= maxH || scale <= 0.6 || size <= 8) break; // …and shrink until that fits
  }
  height = Math.max(height, name.scrollHeight); // whatever the floor left, never clip it
  name.style.height = `${height}px`;
  name.style.top = `${baseTop + baseH - height}px`; // grow up: the row's BOTTOM is the anchor

  const authorW = author ? gap + author.offsetWidth : 0;
  const left = Math.round((pane.clientWidth - (badge.offsetWidth + gap + width + authorW)) / 2);
  badge.style.left = `${left}px`;
  name.style.left = `${left + badge.offsetWidth + gap}px`;
  if (author) author.style.left = `${left + badge.offsetWidth + gap + width + gap}px`;
  // The badge sits on the middle of the name's TEXT, however many lines it runs to — not of
  // its frame: the frame keeps a little slack under the line for the descenders, so its middle
  // is below the text's and a badge centred on it read low beside the name.
  const top = baseTop + baseH - height;
  const middle = top + span.offsetTop + span.offsetHeight / 2;
  badge.style.top = `${middle - badge.offsetHeight / 2}px`;
  if (author) author.style.top = `${middle - author.offsetHeight / 2}px`;
}

/** Stamp the lobby's markers onto a copy of the map's own minimap picture. */
export function drawPreviewMarkers(
  canvas: HTMLCanvasElement,
  info: MapInfo,
  preview: MapPreview,
  icons: MinimapIcons,
  colorOf: (slotId: number) => string = (id) => SEAT_COLORS[id % SEAT_COLORS.length],
): void {
  const g = canvas.getContext("2d");
  if (!g) return;
  // The picture covers the whole terrain rect, so world → picture is a straight remap
  // (north is up: the minimap's +v runs the other way from the world's +y).
  const stamp = (art: HTMLCanvasElement | null, x: number, y: number, size: number, tint?: string): void => {
    if (!art) return;
    const px = ((x - preview.minX) / preview.width) * canvas.width;
    const py = (1 - (y - preview.minY) / preview.height) * canvas.height;
    if (px < 0 || py < 0 || px > canvas.width || py > canvas.height) return;
    g.drawImage(tint ? tinted(art, tint) : art, px - size / 2, py - size / 2, size, size);
  };
  const s = canvas.width * 0.05; // the reference's glyphs are ~1/20th of the picture across
  for (const m of preview.markers) {
    stamp(m.kind === "gold" ? icons.gold : icons.building, m.x, m.y, s);
  }
  // Start locations last and larger — the one thing on this map you are looking for.
  for (const slot of info.slots) {
    stamp(icons.start, slot.startX, slot.startY, s * 1.2, colorOf(slot.id));
  }
}

/** A white glyph (MinimapIconStartLoc is a mask) painted in a player's colour. */
function tinted(art: HTMLCanvasElement, colour: string): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = art.width;
  out.height = art.height;
  const g = out.getContext("2d");
  if (!g) return out;
  g.drawImage(art, 0, 0);
  g.globalCompositeOperation = "source-in"; // keep the mask's alpha, replace its colour
  g.fillStyle = colour;
  g.fillRect(0, 0, out.width, out.height);
  return out;
}

/** The lobby preview's glyphs — the RoC icon set the engine keeps for this screen — and the
 *  scroll beside the map's name, one per kind of author. */
export interface MinimapIcons {
  gold: HTMLCanvasElement | null;
  building: HTMLCanvasElement | null;
  start: HTMLCanvasElement | null;
  makers: Record<MapMaker, HTMLCanvasElement | null>;
}

export function loadMinimapIcons(vfs: DataSource): MinimapIcons {
  const icon = (path: string): HTMLCanvasElement | null => {
    const bytes = vfs.rawBytes(path);
    return bytes ? blpToCanvas(bytes) : null;
  };
  const scroll = (maker: MapMaker): HTMLCanvasElement | null => {
    const canvas = icon(AUTHOR_BADGE_ART[maker]);
    canvas?.classList.add("ow3-map-maker");
    return canvas;
  };
  return {
    makers: { blizzard: scroll("blizzard"), community: scroll("community"), player: scroll("player") },
    gold: icon("UI\\MiniMap\\MiniMapIcon\\MinimapIconGold.blp"),
    building: icon("UI\\MiniMap\\MiniMapIcon\\MinimapIconNeutralBuilding.blp"),
    start: icon("UI\\MiniMap\\MiniMapIcon\\MinimapIconStartLoc.blp"),
  };
}

// --- the map list ------------------------------------------------------------------
//
// The reference's list is a FOLDER BROWSER, not a flat index: it shows one directory at a
// time — "(up one level)", then the sub-folders, then that folder's maps — and the maps are
// ordered by how many players they take (the 2-player maps, then the 4s, then the 6s), with
// the count printed inside the row's own melee badge.

interface MapEntry {
  path: string; // key into the maps table ("Maps\\FrozenThrone\\(2)EchoIsles.w3x")
  folder: string; // "" for the top level
  label: string; // the file's stem to begin with, replaced by the map's own name
  /** Max players. Blizzard's maps carry it in the file name — "(2)EchoIsles" — which is what
   *  the list can sort on before a single map has been read; the map's own w3i replaces it. */
  players: number;
  melee: boolean; // drives the row icon; only known once the map has been read
  /** The map could not be read as a map — see `readFolder`. Such a row is never listed. */
  invalid?: boolean;
  /**
   * The map READS, and this engine cannot play it — a Lua script, say. The row is LISTED,
   * greyed, and hovers its own reason (src/compat/mapFormat.ts `unsupportedReason`).
   *
   * This is the difference between "your download is not here" and "your download is here and
   * here is what is missing". The 2003 client has no such row because it has nothing to say;
   * we do, and a map that silently vanishes is the single least actionable thing the Custom
   * Game screen can do to a player.
   */
  unsupported?: string;
}

/** Every playable map in the install, with the folder it lives in. */
function mapEntries(maps: Map<string, File>): MapEntry[] {
  const all: MapEntry[] = [...maps.keys()].map((path) => {
    const parts = path.slice(MAPS_PREFIX.length).split("\\");
    const label = baseName(path);
    return {
      path,
      folder: parts.slice(0, -1).join("\\"),
      label,
      players: parseInt(/^\((\d+)\)/.exec(label)?.[1] ?? "0", 10),
      melee: true,
    };
  });
  // Campaign maps aren't skirmish maps — the Campaign screen is a different menu.
  return all.filter((e) => !/(^|\\)campaign(\\|$)/i.test(e.folder));
}

/** The rows for one folder: (up one level), the sub-folders, then the maps. */
function folderRows(all: MapEntry[], cwd: string): Array<MapEntry | FolderRow> {
  // An invalid map is not a row — and a folder holding nothing else is not a row either.
  const entries = all.filter((e) => !e.invalid);
  const inCwd = entries.filter((e) => e.folder === cwd);
  const prefix = cwd ? `${cwd}\\` : "";
  const subFolders = [...new Set(
    entries
      .filter((e) => e.folder.startsWith(prefix) && e.folder !== cwd)
      .map((e) => e.folder.slice(prefix.length).split("\\")[0]),
  )].sort();

  const rows: Array<MapEntry | FolderRow> = [];
  if (cwd) rows.push({ folder: parentOf(cwd), up: true });
  for (const name of subFolders) rows.push({ folder: prefix + name, up: false });
  // Ascending by player count, then by name — the reference's order.
  rows.push(...inCwd.sort((a, b) => a.players - b.players || a.label.localeCompare(b.label)));
  return rows;
}

/** A folder row in the list: either a sub-folder, or the "(up one level)" row. */
interface FolderRow {
  folder: string;
  up: boolean;
}

const isFolder = (r: MapEntry | FolderRow): r is FolderRow => (r as FolderRow).up !== undefined;

/** A folder row's value — what the list hands back when it is clicked. */
const folderValue = (r: FolderRow): string => `folder:${r.folder}`;

function parentOf(folder: string): string {
  const parts = folder.split("\\");
  return parts.slice(0, -1).join("\\");
}

function toListItem(r: MapEntry | FolderRow, icons: Icons, upOneLevel: string): ListItem {
  if (isFolder(r)) {
    return {
      value: folderValue(r),
      label: r.up ? upOneLevel : (r.folder.split("\\").pop() ?? r.folder),
      icon: r.up ? icons.up : icons.folder,
    };
  }
  return {
    value: r.path,
    label: r.label,
    icon: icons.map(r.melee, r.players),
    disabled: !!r.unsupported,
    title: r.unsupported,
  };
}

interface Icons {
  folder: HTMLCanvasElement | null;
  up: HTMLCanvasElement | null;
  /** A map's badge with its player count printed in it (as MapInfoPane's own MaxPlayersIcon
   *  does — the same art, the same number over it). Melee maps wear the crossed-swords icon
   *  and custom ones the cog, but BOTH carry the count: a custom map takes players too. */
  map(melee: boolean, players: number): HTMLCanvasElement | null;
  /** Drop the badges baked so far. Their count is drawn to a CANVAS in the game font, so a
   *  badge minted before the archives' face loaded carries the fallback digits forever (issue
   *  #82) — clear them on font-ready so the next `map()` redraws in Friz Quadrata. */
  invalidateText(): void;
}

function loadIcons(vfs: DataSource): Icons {
  const icon = (path: string): HTMLCanvasElement | null => {
    const bytes = vfs.rawBytes(path);
    return bytes ? blpToCanvas(bytes) : null;
  };
  const art = { melee: icon(ICON_MELEE), ums: icon(ICON_UMS) };
  const badges = new Map<string, HTMLCanvasElement | null>();
  return {
    folder: icon(ICON_FOLDER),
    up: icon(ICON_FOLDER_UP),
    map(melee: boolean, players: number): HTMLCanvasElement | null {
      const key = `${melee ? "m" : "u"}${players}`;
      if (!badges.has(key)) {
        const base = melee ? art.melee : art.ums;
        badges.set(key, base ? countBadge(base, players) : null);
      }
      return badges.get(key) ?? null;
    },
    invalidateText(): void {
      badges.clear();
    },
  };
}

/** The count in a badge is the FDF's own label gold (FontColor 0.99 0.827 0.0705), the
 *  colour every label on these screens is written in — not white. */
const BADGE_GOLD = "#fcd312";

/** The melee badge with `players` stamped in the middle of it. */
function countBadge(art: HTMLCanvasElement, players: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = art.width;
  canvas.height = art.height;
  const g = canvas.getContext("2d");
  if (!g) return canvas;
  g.drawImage(art, 0, 0);
  if (players > 0) {
    g.font = `bold ${Math.round(canvas.height * 0.5)}px ${uiFont()}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineWidth = 4;
    g.strokeStyle = "rgba(0, 0, 0, 0.9)";
    g.strokeText(String(players), canvas.width / 2, canvas.height * 0.53);
    g.fillStyle = BADGE_GOLD;
    g.fillText(String(players), canvas.width / 2, canvas.height * 0.53);
  }
  return canvas;
}

/** A map's file name, its folders dropped. */
function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** …and without its extension. */
export function baseName(path: string): string {
  const file = path.split("\\").pop() ?? path;
  return file.replace(/\.(w3m|w3x)$/i, "");
}

// --- laying out the summary pane ----------------------------------------------------

/** The stat rows a pane can carry, in order, with the gap above each. A pane too short for
 *  the blurb (LocalMultiplayerJoin's compact summary) asks for the first three. */
export const INFO_ROWS: Array<[string, number]> = [
  ["SuggestedPlayersLabel", 0],
  ["MapSizeLabel", 0.001],
  ["MapTilesetLabel", 0.001],
  ["MapDescLabel", 0.006],
];

/** The pane frames a screen must hide when its pane carries only some of INFO_ROWS — pass
 *  these to `mountFdfScreen`'s `hidden`, alongside the same `rows` given to layoutInfoPane. */
export function paneRowsToHide(rows: Array<[string, number]>): string[] {
  return INFO_ROWS
    .filter(([name]) => !rows.some(([kept]) => kept === name))
    .flatMap(([name]) => [name, name.replace(/Label$/, "Value")]);
}

/** The pane box `layoutInfoPane` is laying out into — its own screen's MapInfoPaneContainer. */
export interface PaneBox {
  /** The container's Width/Height, straight out of that screen's FDF. */
  w: number;
  h: number;
  /** Which of INFO_ROWS this pane has room for. Defaults to all four. */
  rows?: Array<[string, number]>;
  /** How far past the pane's own bottom the blurb may run, into whatever gap the screen
   *  leaves under it. Skirmish leaves a shade before the Advanced Options base. */
  descOverhang?: number;
  /** The screen's own FDF library, for the blurb's scrollbar — a pane whose `rows` carry the
   *  description needs it to resolve `EscMenuScrollBarTemplate` (see `makeBlurbScrollable`).
   *  Without one the blurb is still drawn, it just clips instead of scrolling. */
  lib?: FdfLibrary;
}

/**
 * Anchor the map-info pane's rows. MapInfoPane.fdf gives the badge, the minimap and the
 * label/value pairs, but only the pairs are anchored to EACH OTHER — where any of it sits
 * in the pane is decided by the engine, so we decide it here (matched to the reference:
 * name badge, minimap, three stat rows, then the blurb).
 *
 * The vertical geometry is FIXED, not scaled to the pane's height, even though the three
 * screens that mount this pane size their containers differently (see the file header). The
 * top block — name row, minimap, stat rows — is a stack of fixed-size art and one-line text
 * that means the same thing at any pane height, and it needs 0.162 + its rows whoever asks.
 * Only the DESCRIPTION is elastic, so a taller pane spends its extra height there and a pane
 * too short for a description does not ask for one (`box.rows`).
 *
 * Scaling it instead pulled the minimap up into the map's name on the short LAN pane.
 */
export function layoutInfoPane(pane: FdfFrame, box: PaneBox): FdfFrame {
  setProp(pane, "SetAllPoints", []);
  const rows = box.rows ?? INFO_ROWS;

  // NOTE: a row this pane has no room for must ALSO be named in the screen's `hidden` list —
  // see `paneRowsToHide`. MapInfoPane.fdf anchors only the label/value PAIRS to each other,
  // never to the pane, so an unplaced row lands at the pane's origin and prints itself over
  // the rows that ARE placed. (Sizing it to nothing is not enough: our text frames overflow a
  // zero box rather than clipping it, so the LAN summary wore Echo Isles' description across
  // its map name.)

  // The name row: the player-count badge, then the map's name, then the author badge
  // (AUTHOR_BADGE) — the FDF chains all three to each other, so only the badge needs placing,
  // and the row is re-centred on the name's real width once it is in (centreNameRow).
  // NAME_ROW_TOP sits it high enough that a descender clears the minimap's border.
  setProp(findFrame(pane, "MaxPlayersIcon"), "SetPoint", [arg("TOPLEFT"), str("MapInfoPane"), arg("TOPLEFT"), num(0.03), num(-NAME_ROW_TOP)]);
  size(findFrame(pane, "MapNameValue"), 0.14, 0.019);
  // The scroll is the MAP's (AUTHOR_BADGE_ART), so `fillMapInfo` puts it in: no art of its own.
  setProp(findFrame(pane, AUTHOR_BADGE), "BackdropBackground", [str("")]);
  // The count sits INSIDE its badge: the engine sizes the TEXT frame to its digit and then
  // centres it on the icon, which for a frame we size to the icon is the same as centring
  // the text in it. (Left as it comes off StandardSmallTextTemplate, the digit lands on the
  // badge's left rim.)
  const count = findFrame(pane, "MaxPlayersValue");
  size(count, 0.01875, 0.01875);
  setProp(count, "FontJustificationH", [arg("JUSTIFYCENTER")]);

  setProp(findFrame(pane, "MinimapImage"), "SetPoint", [arg("TOP"), str("MapInfoPane"), arg("TOP"), num(0), num(-MINIMAP_TOP)]);

  // The stat rows: label left, value right-justified over the same box (the value's own
  // `SetPoint TOPLEFT <label> TOPLEFT` + JUSTIFYRIGHT is the FDF's own idiom). The block is
  // narrower than the pane and centred in it, so the label and its value read as a pair
  // rather than being flung against the panel's two edges.
  const rowW = box.w - 2 * ROW_MARGIN;
  let prev = "";
  let bottom = ROWS_TOP;
  for (const [name, gap] of rows) {
    const row = findFrame(pane, name);
    if (!row) continue;
    size(row, rowW, ROW_H);
    if (prev) setProp(row, "SetPoint", [arg("TOPLEFT"), str(prev), arg("BOTTOMLEFT"), num(0), num(-gap)]);
    else setProp(row, "SetPoint", [arg("TOPLEFT"), str("MapInfoPane"), arg("TOPLEFT"), num(ROW_MARGIN), num(-ROWS_TOP)]);
    // The FDF sits these rows' text on the BOTTOM of their box (JUSTIFYBOTTOM), which is
    // where the tails of "Suggested Players:" kept meeting the clip. Both halves of a row
    // centre in it instead — they keep their common baseline, and the type keeps its tails.
    setProp(row, "FontJustificationV", [arg("JUSTIFYMIDDLE")]);
    // …the description's "value" is the blurb, though: it is a paragraph, not a value on the
    // end of a line. It keeps its own box (below) and its own JUSTIFYTOP — a paragraph starts
    // at the top of its box and grows down, it does not float in the middle of it.
    if (name !== "MapDescLabel") {
      const value = findFrame(pane, name.replace(/Label$/, "Value"));
      size(value, rowW, ROW_H);
      setProp(value, "FontJustificationV", [arg("JUSTIFYMIDDLE")]);
    }
    bottom += gap + ROW_H;
    prev = name;
  }

  // The blurb wraps under its label (the FDF anchors it there itself) and fills what is left
  // of the pane — no more. The pane ENDS where whatever sits under it begins, so a box any
  // deeper would spill the map's description over it (a long one, like Turtle Rock's, runs to
  // eight lines). What does not fit SCROLLS rather than being clipped away — see
  // `makeBlurbScrollable`; the size of the type is not up for negotiation.
  const desc = findFrame(pane, "MapDescValue");
  const room = box.h + (box.descOverhang ?? 0) - bottom - DESC_GAP;
  // The box takes a WHOLE number of lines of that room. Sized to the raw remainder it ends
  // mid-glyph, and a scrolled paragraph then shows a sliced half-line along its bottom edge;
  // the game's own text areas are a stack of `TextAreaLineHeight` rows and never do. The odd
  // fraction of a line goes back to the gap under the pane rather than being half-drawn.
  const lines = Math.max(1, Math.floor(room / DESC_LINE));
  size(desc, rowW, Math.max(0, Math.min(room, lines * DESC_LINE)));
  setProp(desc, "FrameFont", [str("MasterFont"), num(DESC_FONT), str("")]);
  if (box.lib && rows.some(([name]) => name === "MapDescLabel")) makeBlurbScrollable(desc, box.lib);
  return pane;
}

/**
 * Turn the blurb from a TEXT frame into a scrolling one — a TEXTAREA with the game's own
 * scrollbar down its right — so a description longer than the pane can be READ rather than
 * cut off at whatever word the box ends on.
 *
 * A TEXTAREA is what the engine itself uses for every paragraph it lets you scroll: a quest's
 * description, the chat history, the Help pages. And the bar is the same one those wear —
 * `EscMenuScrollBarTemplate`, a bare track and a round knob with no stepper buttons (its two
 * button blocks are commented out in the shipped file). That is the right bar here for the
 * reason the engine picked it there: the glue's `StandardScrollBarTemplate` spends 0.03 of its
 * length on two arrow buttons, and this box is barely 0.055 tall to begin with — they would eat
 * more than half of it. `DecoratedMapListBox.fdf` is the game making the same swap on a glue
 * screen.
 *
 * The bar goes away entirely when there is nothing to scroll, and the lines take its strip of
 * width back with it (ui/fdf/widgets.ts `buildScrollBar.sync`) — so a one-line description is
 * laid out exactly as it was before there was a bar at all.
 */
function makeBlurbScrollable(desc: FdfFrame | undefined, lib: FdfLibrary): void {
  if (!desc) return;
  const bar = lib.resolveRoot(BLURB_SCROLLBAR);
  if (!bar) return; // the template's file was not included — leave it a plain, clipping TEXT
  desc.type = "TEXTAREA";
  // A TEXTAREA's own metrics, and all three are OURS rather than the file's: MapDescValue is a
  // TEXT frame in MapInfoPane.fdf and declares none of them. The box is already the paragraph's
  // box (`layoutInfoPane` sized it to the room left in the pane), so it takes no inset; the
  // pitch is the type's own size, since one wrapped paragraph is a single "line" that grows;
  // and there is no gap between lines because there is only ever the one.
  setProp(desc, "TextAreaInset", [num(0)]);
  setProp(desc, "TextAreaLineHeight", [num(DESC_FONT)]);
  setProp(desc, "TextAreaLineGap", [num(0)]);
  bar.name = "MapDescScrollBar";
  desc.children.push(bar);
}

/** The blurb's scrollbar: the in-game bar (bare track, round knob). Its template lives in
 *  EscMenuTemplates.fdf, so a screen that shows a description must name that file in its
 *  `includeFdf` — the glue's own StandardTemplates.fdf does not carry this one. */
export const BLURB_SCROLLBAR = "EscMenuScrollBarTemplate";
export const BLURB_SCROLLBAR_FDF = "UI\\FrameDef\\UI\\EscMenuTemplates.fdf";

/** The minimap, and the stat rows under it — both a little higher than the FDF's own
 *  geometry puts them, to leave the blurb the room a Blizzard-length one needs. */
const MINIMAP_TOP = 0.026;
/** The name row's top, from the pane's. It was 0.004, which sat the name's baseline so low
 *  that the tail of a "g" or "y" ran into the minimap's top border (Footmen Frenzy's "y" lost
 *  its bottom to it); 0.005 higher clears it. Ours, measured on screen — not the FDF's. */
const NAME_ROW_TOP = -0.001;
const ROWS_TOP = 0.162; // where "Suggested Players:" starts, below the minimap
/** The stat block is all but the last hair of the pane's width, centred in it. */
const ROW_MARGIN = 0.0009375;
/** Tall enough for the type it holds — a row cropped to the FDF's 0.015 ate the descenders
 *  of "Suggested Players:" (our text frames clip; they do not spill). */
const ROW_H = 0.019;
const DESC_GAP = 0.002; // MapDescValue's own SetPoint TOP, MapDescLabel BOTTOM, 0, -0.002
/** The blurb's type size: the FDF's own, off `StandardSmallTextTemplate`.
 *
 *  It used to be 0.0085 — shrunk because our font sets wider than WC3's, so a Blizzard-length
 *  description did not fit the box the game gives it. Now that what does not fit scrolls
 *  (`makeBlurbScrollable`) there is nothing to buy with smaller type, and there was a price:
 *  the FDF's drop shadow is a flat 0.001 whatever the font, so undersized type wore a shadow
 *  nearly as thick as its own stroke and read as bold beside the labels above it. At the
 *  file's own size the shadow is back in the game's own proportion to it. */
const DESC_FONT = 0.011;
/** The pitch of one wrapped line of it — the type's size times the leading `.fdf-textarea-line`
 *  sets (style.css). The blurb's box is a whole number of these; see `layoutInfoPane`. */
const DESC_LINE = DESC_FONT * 1.15;

// --- small FdfFrame helpers ---------------------------------------------------------
//
// Shared by every screen that composes itself out of the game's own templates.

export const arg = (s: string) => ({ s, n: null, str: false });
export const str = (s: string) => ({ s, n: null, str: true });
export const num = (n: number) => ({ s: String(n), n, str: false });

export function findFrame(f: FdfFrame, name: string): FdfFrame | undefined {
  if (f.name === name) return f;
  for (const c of f.children) {
    const hit = findFrame(c, name);
    if (hit) return hit;
  }
  return undefined;
}

/** Set (replacing any existing) a property on a frame. */
export function setProp(f: FdfFrame | undefined, key: string, args: Array<{ s: string; n: number | null; str: boolean }>): void {
  if (!f) return;
  f.props = f.props.filter((p) => p.key !== key);
  f.props.push({ key, args });
}

export function size(f: FdfFrame | undefined, w: number, h: number): void {
  setProp(f, "Width", [num(w)]);
  setProp(f, "Height", [num(h)]);
}

/** Put `children` inside the named container frame. */
export function adopt(root: FdfFrame, container: string, children: FdfFrame[]): void {
  const target = findFrame(root, container);
  if (target) target.children.push(...children);
}

/**
 * Slide a frame along x (or y), keeping the anchor the FDF gave it.
 *
 * Every glue screen needs this for the same reason: the right-hand chrome is a 3D model
 * (render/menuScene.ts) stretched to frame a 16:9 screen, so its panels sit a little left of
 * where these 4:3-authored FDFs put their contents. That stretch shrinks back to nothing on a
 * 4:3 screen, so a nudge is stated at 16:9 and handed over through `widescreen` at every call
 * site (ui/widescreen.ts) — applied flat, it pushed the contents off the chrome at 4:3.
 */
export function nudgeX(f: FdfFrame | undefined, dx: number): void { nudge(f, 3, dx); }
export function nudgeY(f: FdfFrame | undefined, dy: number): void { nudge(f, 4, dy); }

function nudge(f: FdfFrame | undefined, index: number, by: number): void {
  const point = f?.props.find((p) => p.key === "SetPoint");
  if (!point || point.args.length < 5) return;
  point.args[index] = num((point.args[index].n ?? 0) + by);
}
