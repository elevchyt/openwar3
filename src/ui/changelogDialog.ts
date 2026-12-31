import { Star, createElement as lucideIcon } from "lucide";
import type { DataSource } from "../vfs/types";
import { mountFdfScreen, type FdfScreen } from "./fdf/render";
import { BLURB_SCROLLBAR_FDF } from "./mapBrowser";
import { CHANGELOG_OVERRIDE } from "../overrides";
import { setGameTip } from "./gameTip";
import { REPO_URL, loadedReleases, loadMoreReleases, noteLines, olderReleases } from "../data/releaseNotes";

// What changed, version by version: the window the main menu's version line opens
// (ui/fdfMainMenu.ts). It opens on the newest release; the two arrows, top left, step to older ones
// and back; the button at the bottom left opens the project's page, whatever the window is showing,
// a failure to reach GitHub included. The frames are ours, in the game's language and art
// (src/overrides/ui/Changelog.fdf), and the notes are GitHub's (data/releaseNotes.ts).
//
// A MODAL like every glue dialog (`glue-dialog-scrim`). Left and Right are the arrows, Up, Down and
// the page keys scroll, Escape closes.

declare const __OW3_VERSION__: string;

const STONE_FDF = "UI\\FrameDef\\UI\\EscMenuMainPanel.fdf"; // `EscMenuBackdrop`

export async function showChangelog(opts: { container: HTMLElement; vfs: DataSource }): Promise<void> {
  const scrim = document.createElement("div");
  scrim.className = "glue-dialog-scrim dimmed changelog-dialog";
  opts.container.appendChild(scrim);
  let screen: FdfScreen | null = null;
  /** Which release is up, in `loadedReleases`. */
  let at = 0;
  let status = "Loading...";
  let open = true;

  const close = (): void => {
    if (!open) return;
    open = false;
    window.removeEventListener("keydown", onKey, true);
    screen?.dispose();
    scrim.remove();
  };

  const notesEl = (): HTMLElement | null => screen?.frame("ChangelogNotes")?.querySelector(".fdf-textarea-lines") ?? null;

  const paint = (): void => {
    const s = screen;
    if (!s || !open) return;
    const all = loadedReleases();
    const r = all[at];
    const mine = r?.version === __OW3_VERSION__;
    s.setText("ChangelogTitle", r ? `OpenWar3 ${r.version}` : "OpenWar3");
    const date = r?.date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
    s.setText("ChangelogDate", r ? mine ? `Your version - ${date}` : date! : "");

    const lines = r && !status ? noteLines(r.notes) : [];
    s.textArea("ChangelogNotes")?.setLines(lines.length ? lines.map((l) => (l.kind === "item" ? `• ${l.text}` : l.text)) : [status || "No notes were written for this version."]);
    const box = notesEl();
    lines.forEach((l, i) => box?.children[i]?.classList.add(`cl-${l.kind}`, `cl-depth-${l.depth}`));
    if (box) box.onscroll = () => {
      // The line at an edge fades there instead of being cut through its letters.
      box.classList.toggle("cl-above", box.scrollTop > 1);
      box.classList.toggle("cl-below", box.scrollTop + box.clientHeight < box.scrollHeight - 1);
    };
    box?.dispatchEvent(new Event("scroll")); // the lines have their real heights only now: fit the bar

    const older = at + 1 < all.length || (all.length > 0 && olderReleases());
    s.setEnabled("ChangelogOlder", older);
    s.setEnabled("ChangelogNewer", at > 0);
  };

  /** Show the release `n` places back from the newest, reading older ones when it is past them. */
  const show = async (n: number): Promise<void> => {
    if (n < 0) return;
    try {
      while (n >= loadedReleases().length && olderReleases()) {
        if (!loadedReleases().length) paint();
        await loadMoreReleases();
      }
      status = "";
    } catch (err) {
      console.warn("[changelog]", err);
      if (loadedReleases().length) return; // the one on screen stays
      status = "The release notes could not be loaded. Check your internet connection.";
    }
    at = Math.max(0, Math.min(n, loadedReleases().length - 1));
    paint();
  };

  const onKey = (e: KeyboardEvent): void => {
    const box = notesEl();
    const page = (box?.clientHeight ?? 0) * 0.85;
    const did: Record<string, () => void> = {
      Escape: close,
      ArrowLeft: () => void show(at + 1),
      ArrowRight: () => void show(at - 1),
      ArrowUp: () => box?.scrollBy(0, -40),
      ArrowDown: () => box?.scrollBy(0, 40),
      PageUp: () => box?.scrollBy(0, -page),
      PageDown: () => box?.scrollBy(0, page),
    };
    if (!did[e.key]) return;
    e.preventDefault();
    e.stopPropagation();
    did[e.key]();
  };
  window.addEventListener("keydown", onKey, true);

  try {
    screen = await mountFdfScreen({
      container: scrim,
      vfs: opts.vfs,
      fdfPath: STONE_FDF,
      includeFdf: [BLURB_SCROLLBAR_FDF],
      rootFrame: "ChangelogDialog",
      overrides: [CHANGELOG_OVERRIDE],
      centerRoot: true,
      noShortcutKeys: true,
      textOverrides: { ChangelogStarText: "Star on GitHub", ChangelogCloseText: "Close" },
      handlers: {
        ChangelogOlder: () => void show(at + 1),
        ChangelogNewer: () => void show(at - 1),
        // A new window is the system's browser in the desktop app (electron/main.mjs).
        ChangelogStar: () => void window.open(REPO_URL, "_blank", "noopener"),
        ChangelogClose: close,
      },
      onBuild: (s) => {
        screen = s;
        const older = s.frame("ChangelogOlder"), newer = s.frame("ChangelogNewer"), star = s.frame("ChangelogStar");
        if (older) setGameTip(older, "Previous version");
        if (newer) setGameTip(newer, "Next version");
        if (star) setGameTip(star, REPO_URL);
        const caption = s.frame("ChangelogStarText")?.querySelector("span");
        caption?.prepend(lucideIcon(Star, { class: "changelog-star", fill: "currentColor", "aria-hidden": "true" }));
        paint();
      },
    });
  } catch (err) {
    close();
    throw err;
  }
  if (!open) return void screen.dispose();
  await show(0);
}
