import { pickInstall, requestPersistence, storedInstall, type PickedInstall } from "../assets/opfs";
import {
  canDownloadInstall, cancelNativeDownload, downloadNativeInstall, isDesktopApp, loadNativeInstall, pickNativeInstall,
  rememberedInstall, type DownloadProgress,
} from "../assets/nativeInstall";
import { loadProfile } from "../vfs/loader";
import { refusedFolderMessage, UnsupportedBuildError, wrongVersionMessage } from "../vfs/version";
import { DEFAULT_PROFILE } from "../vfs/profiles";
import type { DataSource } from "../vfs/types";
import { bindHotkeys, createGlueButton, createPanel, createProgressBar } from "@openwar3/ui/dom";
import { createField } from "@openwar3/ui/dom/forms";
// `art/openwar3-logo.png` cropped to the mark and scaled to 880×440, four times the size it is drawn
// at (`.load-gate-logo`), so it halves cleanly. LOSSLESS on purpose: lossy WebP keeps colour at half
// resolution, which smeared every yellow/red/black edge of it.
import logoUrl from "./openwar3-logo.webp";

// The load-files gate (issue #54). WC3's menus are constructed from the game's own
// UI\FrameDef\*.fdf files and textures, so the install must be mounted before the
// main menu can exist. We therefore prompt for the game folder first, up front —
// a single button in the centre of the screen — and hand the mounted VFS back so
// the caller can build the FDF main menu and continue automatically.
//
// The DESKTOP app asks once and then never again (src/assets/nativeInstall.ts): the folder is
// remembered by the shell, so a launch that already knows where it is puts up nothing to press
// and goes straight to the menu. That is a real difference in kind, not a saved click — a game
// you install does not ask you where it is every time you start it. What is left of this screen
// there is the FIRST run, and the day the folder moves.
//
// There are no FrameDef files to build THIS screen from — it is what reads them — so it is dressed
// in the shared UI kit instead (packages/ui, the same glue button, Human panel and loading bar the
// landing page wears), drawn from scratch with colours sampled off the install's own BLPs.

export interface GateLoad {
  vfs: DataSource;
  mounted: string[];
  missing: string[];
  fileCount: number;
  /** The install's `Maps\` folder — what the Custom Game screen lists (issue #61). */
  maps: Map<string, File>;
  /** Which game files this is, as a replay's header names it (vfs/loader.ts). */
  flavour: string;
}

/** The main button, on a first run, after a failure and after Cancel alike: it always picks a folder. */
const BUTTON_LABEL = "Choose Warcraft III Folder";

/** What the bar says while the install mounts. */
const LOADING = "Loading game data…";

/** How the mount's stages share the one bar (see `mount`). The index is read before anything has
 *  a size — the encoding and root files, a few tens of megabytes against the preload's ~291 —
 *  and the last sliver past LOADED_SHARE is the work after the preload (deriving icons) that the
 *  bar's own fill to 1 announces. Ours, not the game's: 1.30.4's own bar is the loading screen's. */
const INDEX_SHARE = 0.1;
const LOADED_SHARE = 0.97;
/** The index stage's creep: ~63 % of its share after this long, never all of it. */
const INDEX_CREEP_MS = 1500;

const gb = (bytes: number): string => `${(bytes / 1e9).toFixed(bytes < 1e8 ? 2 : 1)} GB`;

/** "about 12 min left", or nothing until there is a rate worth believing: a connection starts slow,
 *  and at four seconds the Internet Archive read "about 149 min left" of a half-hour download. */
function timeLeft(p: DownloadProgress, since: { at: number; received: number }): string {
  const seconds = (performance.now() - since.at) / 1000;
  const rate = (p.received - since.received) / seconds;
  if (seconds < 10 || rate <= 0) return "";
  const left = (p.total - p.received) / rate;
  return left < 60 ? ", less than a minute left" : `, about ${Math.round(left / 60)} min left`;
}

export interface LoadGate {
  dispose(): void;
}

export function mountLoadGate(root: HTMLElement, onLoaded: (r: GateLoad) => void): LoadGate {
  const native = isDesktopApp();
  const gate = document.createElement("div");
  gate.className = "load-gate";

  const panel = createPanel("div", "load-gate-panel");

  const title = document.createElement("h1");
  title.className = "ow3-heading load-gate-title load-gate-logo";
  const logo = document.createElement("img");
  logo.src = logoUrl;
  logo.alt = "OpenWar3";
  logo.width = 880;
  logo.height = 440;
  logo.draggable = false;
  title.append(logo);

  const sub = document.createElement("p");
  sub.className = "load-gate-sub";
  // Any classic Warcraft III will do (issue #319): the mount brings every build's game data to
  // the same patch (src/vfs/normalize.ts), so what is NAMED here is the one a player can still
  // get — the Legacy install Battle.net offers to everybody who owns the game.
  const say = (...lines: string[]): void => sub.replaceChildren(...lines.flatMap((l, i) => (i ? [document.createElement("br"), l] : [l])));

  const btn = createGlueButton({ label: BUTTON_LABEL, hotkey: "C", size: "lg", bordered: true });

  // The bar takes the button's place while the install mounts: there is nothing left to press,
  // and the mount is the one wait on this screen worth watching.
  const bar = createProgressBar({ scale: 1.5 });
  bar.root.classList.add("load-gate-progress");
  bar.root.hidden = true;

  // DOWNLOAD FROM A LINK (issue #496, desktop app only — electron/downloadInstall.mjs): for the
  // player whose copy of the game is in their cloud storage and not on this machine. The link is
  // THEIRS: this screen ships none, suggests none and names no site. A quiet text link under the
  // main button, because the folder pick is still the ordinary way in; pressing it turns the panel
  // into a form (`linkForm`) with the field and a Download button.
  const linkToggle = document.createElement("button");
  linkToggle.type = "button";
  linkToggle.className = "load-gate-link";
  const linkField = createField({ placeholder: "https://", onInput: () => linkField.setInvalid(false) });
  linkField.root.classList.add("load-gate-field");
  linkField.input.setAttribute("aria-label", "Link to your Warcraft III archive");
  const linkBtn = createGlueButton({ label: "Download", hotkey: "D", size: "lg", bordered: true });
  let linkForm = false;

  const action = document.createElement("div");
  action.className = "load-gate-action";
  action.append(btn.root, linkField.root, linkBtn.root, bar.root);

  // A live region: the errors ("wrong folder" and the like) are read out as they appear (issue #310).
  const status = document.createElement("p");
  status.className = "load-gate-status";
  status.setAttribute("role", "status");

  const cancelLink = document.createElement("button");
  cancelLink.type = "button";
  cancelLink.className = "load-gate-link load-gate-cancel";
  cancelLink.textContent = "Cancel";
  cancelLink.hidden = true;

  /** The bar takes the button's place, and the "Select your…" lines go with the button: they ask
   *  for a folder, and while one is loading there is nothing to select. Both come back together on
   *  a failure or a Cancel.
   *
   *  `cancelable` puts the Cancel link under the bar — a player watching "Loading game data…" may
   *  have realised it is the WRONG folder (or the desktop app went straight into the one it
   *  remembered), and the way out is back to this screen's choice, not a wait for a menu they did
   *  not want. */
  const showBar = (on: boolean, cancelable = false): void => {
    bar.root.hidden = !on;
    btn.root.hidden = on || linkForm;
    linkField.root.hidden = linkBtn.root.hidden = on || !linkForm;
    linkToggle.hidden = on || !canDownloadInstall();
    sub.hidden = on;
    cancelLink.hidden = !on || !cancelable;
  };

  /** Turn the panel to the link form, or back to the folder choice. */
  const showForm = (on: boolean): void => {
    linkForm = on;
    if (on) say("Paste a link to your own copy of Warcraft III, as an archive (.zip, .rar, .7z).");
    else say("Select your classic Warcraft III folder.", "We recommend Warcraft III (Legacy) from Battle.net.");
    linkToggle.textContent = on ? "Choose a folder instead" : "Download from a link";
    showBar(false);
  };
  showForm(false);

  const fail = (msg: string): void => {
    showBar(false);
    status.textContent = msg;
    status.classList.add("error");
    btn.setDisabled(false);
  };

  /** Mount whatever was picked and hand it on. Shared by both doors, because past the picking
   *  there is no difference between them: a `PickedInstall` is a `PickedInstall`. It is handed a
   *  LOADER rather than the install so that reading the folder fails INSIDE the try below: read
   *  first, a folder the shell could not list (an access-denied subfolder on Windows) threw past
   *  every handler and left the button greyed out for good — no message, no way to pick another. */
  const mount = async (read: () => Promise<PickedInstall>): Promise<void> => {
    // A mount cannot be stopped part-way (the CASC index is read in one go, vfs/casc.ts), so
    // Cancel ABANDONS it instead: every await below asks whether it is still the current one,
    // and one that is not hands nothing on — what it read is dropped with it.
    const gen = ++mountGen;
    const stale = (): boolean => gen !== mountGen;
    mounting = true;
    btn.setDisabled(true);
    status.textContent = "";
    status.classList.remove("error");
    bar.set(0);
    // One line for the whole wait. The mount narrates itself stage by stage (which archive,
    // the content index, a percentage) and that is a developer's reading, not a player's: what a
    // player needs from this screen is "it is loading", then "it loaded" — or, in red, why not.
    bar.setLabel(LOADING);
    showBar(true, true);
    try {
      // Browser only: the desktop app reads the folder off disk and has no quota to be evicted
      // from, which is the other half of why the export is native.
      if (!native) await requestPersistence();
      if (stale()) return;
      const install = await read();
      if (stale()) return;
      // ONE bar for the whole load, and it only ever moves forward. The mount is stages (vfs/casc.ts:
      // the content index, then the ~291 MB preload, then "Preparing icons…"), and only the
      // preload knows how far through it is — drawn stage by stage, the bar swept the hole while
      // the index was read, then dropped to empty and started again: a bar that went BACK, which
      // reads as "it started over". So the stages share it instead: the index takes the first
      // INDEX_SHARE, which it CREEPS toward on the clock (it has no number to report, and a bar
      // standing at zero reads as hung), the preload maps onto the rest, and the high-water mark
      // means a report that would move it backwards is simply not drawn.
      let shown = 0;
      const advance = (f: number): void => {
        if (stale() || f <= shown) return;
        shown = Math.min(1, f);
        bar.set(shown);
      };
      const crept = performance.now();
      const creep = window.setInterval(
        () => advance(INDEX_SHARE * (1 - Math.exp(-(performance.now() - crept) / INDEX_CREEP_MS))),
        100,
      );
      let load: Awaited<ReturnType<typeof loadProfile>>;
      try {
        load = await loadProfile(install, DEFAULT_PROFILE, (_msg, fraction) => {
          if (fraction == null) return;
          window.clearInterval(creep);
          advance(INDEX_SHARE + (LOADED_SHARE - INDEX_SHARE) * fraction);
        });
      } finally {
        window.clearInterval(creep);
      }
      if (stale()) return;
      // Past here it has loaded, and there is nothing left to cancel.
      mounting = false;
      cancelLink.hidden = true;
      bar.set(1);
      bar.setLabel("Data successfully loaded");
      // Let the full bar and that line reach the screen and be READ first: building the menu
      // holds the main thread, and whatever frame was painted last is what the player looks at
      // until it lets go — a confirmation shown for one frame is a confirmation nobody saw.
      await new Promise((r) => setTimeout(r, 600));
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
      if (stale()) return;
      onLoaded(load);
    } catch (err) {
      if (stale()) return;
      mounting = false;
      // An unsupported build is not a failure to read the folder, and its message already says
      // what to do instead.
      const unsupported = err instanceof UnsupportedBuildError;
      fail(unsupported ? err.message : `Couldn't load that folder: ${(err as Error).message}`);
    }
  };

  /** A download in flight; its Cancel is the shell's (the invoke then resolves to null). */
  let downloading = false;

  const download = async (): Promise<void> => {
    const link = linkField.value.trim();
    status.classList.remove("error");
    status.textContent = "";
    if (!link) {
      linkField.setInvalid(true);
      linkField.input.focus();
      return;
    }
    downloading = true;
    bar.set(0);
    bar.setLabel("Checking the link…");
    showBar(true, true);
    let since: { at: number; received: number } | null = null;
    try {
      const got = await downloadNativeInstall(link, (p) => {
        if (!downloading) return;
        bar.set(p.total ? Math.min(1, p.received / p.total) : null);
        if (p.stage === "unpack") return bar.setLabel(`Unpacking… ${gb(p.received)} of ${gb(p.total)}`);
        since ??= { at: performance.now(), received: p.received };
        const size = p.total ? `${gb(p.received)} of ${gb(p.total)}${timeLeft(p, since)}` : gb(p.received);
        bar.setLabel(`Downloading from ${p.host}… ${size}`);
      });
      downloading = false;
      if (got?.refused) return fail(refusedFolderMessage(got.refused));
      if (!got?.path) return showBar(false); // cancelled: the player chose it, so nothing to say
      showForm(false); // where a mount that fails or is cancelled comes back to
      return await mount(loadNativeInstall);
    } catch (err) {
      downloading = false;
      fail((err as Error).message);
      linkField.setInvalid(true);
    }
  };

  /** The mount in flight, if any, and its generation: Cancel bumps the number, which is how a
   *  mount still reading in the background learns it was abandoned. */
  let mounting = false;
  let mountGen = 0;

  const cancelled = (): void => {
    if (downloading) return cancelNativeDownload();
    if (!mounting) return;
    mountGen++;
    mounting = false;
    // Back to the choice this screen exists for.
    showBar(false);
    // The screen as it was before the load, with nothing to say about it: the player chose this.
    status.classList.remove("error");
    status.textContent = "";
    btn.setDisabled(false);
  };

  cancelLink.onclick = (): void => cancelled();

  linkToggle.onclick = (): void => {
    status.classList.remove("error");
    status.textContent = "";
    showForm(!linkForm);
    if (linkForm) linkField.input.focus();
  };
  linkBtn.button.onclick = (): void => void download();
  linkField.input.addEventListener("keydown", (e) => { if (e.key === "Enter") void download(); });

  btn.button.onclick = async (): Promise<void> => {
    status.classList.remove("error");
    if (native) {
      // The shell's own folder dialog, and it refuses a folder that is not an install before
      // anything is mounted — so "that is not it" arrives at the moment of choosing.
      const picked = await pickNativeInstall();
      if (picked?.refused) return fail(refusedFolderMessage(picked.refused));
      if (!picked?.path) { status.textContent = "No Warcraft III folder selected."; return; }
      return mount(loadNativeInstall);
    }
    const install = await pickInstall();
    if (!install) { status.textContent = "No folder selected."; return; }
    return mount(async () => install);
  };

  panel.append(title, sub, action, linkToggle, cancelLink, status);
  gate.appendChild(panel);
  root.appendChild(gate);
  const unbindHotkeys = bindHotkeys(gate);

  // The desktop app's ordinary launch: it already knows where the install is, so nothing here is
  // ever seen — this screen exists for the first run and for the day the folder moves.
  // The words wait for the answer too, or they would flash up in front of every such launch.
  if (native) {
    btn.setDisabled(true);
    sub.hidden = linkToggle.hidden = true;
    void rememberedInstall().catch(() => ({ path: null, valid: false, present: false, version: null })).then(({ path, valid, present, version }) => {
      if (valid) return mount(loadNativeInstall);
      // A remembered folder that cannot be used is NAMED, and named for the right reason:
      // "pick your folder again" with no explanation is the same screen as a first run, and a
      // folder that is still exactly where it was but has been PATCHED is not a folder that
      // moved. The game checks the version at every launch (src/vfs/version.ts), so this is the
      // screen a player who updated Warcraft III between sessions arrives at.
      btn.setDisabled(false);
      showBar(false);
      if (path && !present) fail(`Your Warcraft III folder is no longer at ${path}.`);
      else if (path) fail(wrongVersionMessage(version));
    });
  }

  // The browser's twin of that: a copy an older build's "Download game files" left in this
  // origin's storage is this browser's install, so it is mounted without asking (src/assets/opfs.ts).
  if (!native) {
    btn.setDisabled(true);
    sub.hidden = true;
    void storedInstall().catch(() => null).then((install) => {
      if (install) return mount(async () => install);
      btn.setDisabled(false);
      sub.hidden = false;
    });
  }

  return {
    dispose: () => {
      unbindHotkeys();
      gate.remove();
    },
  };
}
