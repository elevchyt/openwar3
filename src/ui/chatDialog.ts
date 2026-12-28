// The F12 "Chat & Log" panel, built from the game's own `UI\FrameDef\UI\ChatDialog.fdf`.
//
// In WC3 this is the Messaging dialog: four radio buttons for who the entry line talks to, the
// chat history, and a line about /squelch — while the Message Log is a different panel that a
// campaign chapter alone has. Both are worth reading in any other match, so (the developer's
// call) ours is the two logs in one panel: the map's messages over the chat. The radio buttons
// and the /squelch line go (`src/overrides/ui/ChatDialog.fdf`): the audience is picked where a
// line is typed (Ctrl+Enter, Shift+Enter, Tab — see `openChatByKey` in ui/hud.ts), and a player
// is muted from the Allies dialog.
//
// A campaign keeps the game's own Message Log (ui/logDialog.ts): there is nobody to talk to.

import type { DataSource } from "../vfs/types";
import { mountFdfScreen, playFdfClick, type FdfScreen } from "./fdf/render";
import { CHAT_LOG_OVERRIDE, ESC_TEMPLATES_OVERRIDE, OW3_STRINGS } from "../overrides";

const CHAT_FDF = "UI\\FrameDef\\UI\\ChatDialog.fdf";

/** The panel's two text areas: ours on top, the game's own below. */
const LOG_AREA = "LogArea";
const CHAT_AREA = "ChatHistoryDisplay";

export interface ChatDialogModel {
  /** Every message the map has shown this player, oldest first, as WC3 markup. */
  log(): readonly string[];
  /** Every line this player has heard, already rendered as WC3 markup. */
  history(): readonly string[];
}

export class ChatDialogOverlay {
  private screen: FdfScreen | null = null;
  private scrim: HTMLElement | null = null;
  private shown = false;
  private mounting = false;
  private onEscape: (e: KeyboardEvent) => void;

  constructor(
    private container: HTMLElement,
    private vfs: DataSource,
    private skin: string,
    private model: ChatDialogModel,
  ) {
    this.onEscape = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || !this.shown) return;
      e.preventDefault();
      e.stopPropagation();
      playFdfClick(); // the same click the OK button makes — see ui/fdf/render.ts
      this.hide();
    };
  }

  get visible(): boolean {
    return this.shown;
  }

  show(): void {
    if (this.shown) return;
    this.shown = true;
    window.addEventListener("keydown", this.onEscape, true);
    void this.build();
  }

  hide(): void {
    if (!this.shown) return;
    this.shown = false;
    window.removeEventListener("keydown", this.onEscape, true);
    this.teardown();
  }

  /** A line was heard while the panel is up: show it. */
  refresh(): void {
    if (this.screen) this.fill(this.screen);
  }

  toggle(): boolean {
    if (this.shown) this.hide();
    else this.show();
    return this.shown;
  }

  dispose(): void {
    this.hide();
    this.teardown();
  }

  private teardown(): void {
    this.screen?.dispose();
    this.screen = null;
    this.scrim?.remove();
    this.scrim = null;
  }

  private async build(): Promise<void> {
    if (this.mounting) return;
    this.mounting = true;
    try {
      // The SCRIM first, and the panel mounted INSIDE it — see EscMenu.build: `modalOver`
      // (ui/modal.ts) asks whether a scrim CONTAINS the screen, so a panel that is its own
      // scrim's SIBLING reads as having a modal over itself and stands its own accelerators
      // down (issue #147). Modal as in the game: the world behind must not take the click that
      // missed a button, and the scrim is invisible.
      if (!this.scrim) {
        this.scrim = document.createElement("div");
        this.scrim.className = "fdf-dialog-scrim";
        this.container.appendChild(this.scrim);
      }
      const prev = this.screen;
      const screen = await mountFdfScreen({
        container: this.scrim,
        vfs: this.vfs,
        fdfPath: CHAT_FDF,
        rootFrame: "ChatDialog",
        overlayClass: "fdf-ingame fdf-dialog",
        skin: this.skin,
        centerRoot: true,
        overrides: [OW3_STRINGS, ESC_TEMPLATES_OVERRIDE, CHAT_LOG_OVERRIDE],
        handlers: {
          ChatAcceptButton: () => this.hide(),
        },
        onBuild: (built) => this.fill(built),
      });
      // Closed while we were mounting (an FDF mount is async — it decodes the panel's BLPs):
      // throw the finished screen away rather than strand it on screen. See EscMenu.build.
      if (!this.shown) {
        screen.dispose();
        return;
      }
      prev?.dispose();
      this.screen = screen;
      // …and only NOW scroll both to their ends. `fill` asked for it too, but it ran
      // while the panel was still detached, where a scroll box has no height to scroll — the
      // write to `scrollTop` was silently clamped to 0 and the log opened at its oldest line.
      // Layout exists once the element is in the document, so the request is repeated here.
      for (const name of [LOG_AREA, CHAT_AREA]) screen.textArea(name)?.scrollToBottom();
    } catch (err) {
      console.warn("[chat] could not mount the FDF panel:", err);
      this.screen = null;
    } finally {
      this.mounting = false;
    }
  }

  /** Newest last and scrolled to it — a log you have to scroll to read the end of is a log you
   *  will not read. Runs on every build, resize included. */
  private fill(screen: FdfScreen): void {
    for (const [name, lines] of [[LOG_AREA, this.model.log()], [CHAT_AREA, this.model.history()]] as const) {
      const area = screen.textArea(name);
      area?.setLines([...lines]);
      area?.scrollToBottom();
    }
  }
}
