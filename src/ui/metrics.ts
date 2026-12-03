// Discrete on-screen performance metrics plus a sound mute toggle — the bottom corner strip.
//
// Two dresses, decided once at build time:
//
//   · A DEV build (`pnpm dev`) prints the whole developer's readout — fps, frame time, the
//     sim's unit census, the ping — and carries the mute button, because the person reading it
//     is debugging.
//   · A PRODUCTION build — what the desktop app packages and what a release serves — prints
//     what a PLAYER reads: the fps, and in a multiplayer match the ping. Nothing else, and no
//     mute button (the Sound panel owns volume). Single player shows the fps alone: there is
//     no wire to measure, so a ping label there would only ever say "—".
//
// The ping is the slowest link this machine is on (game/matchLink.ts PingMessage): `undefined`
// means "no match link" (single player), `null` "linked, no echo home yet".
//
// Each of the player's three readouts is switched by its CHAT COMMAND, as in the original:
// typing `/fps`, `/ping` or `/apm` on the chat line toggles that number and is never sent as
// chat (MapViewerScene.chatCommand). The fps and the ping start ON — they were always shown
// here — and the APM starts off. The choice is remembered across matches and launches
// (`STORE_KEY`): a player who turned the fps off does not want it back every game. The APM is
// the LOCAL player's, by the observer HUD's rule (game/apm.ts, `RtsController.localApm`). In a
// dev build the fps switch carries the frame time and the unit census with it.

import { setGameTip } from "./gameTip";

const UPDATE_PERIOD = 500; // ms between DOM updates (readable, not flickery)

/** The full readout is the developer's; a shipped build shows the player's two numbers. */
const DEV_READOUT = import.meta.env.DEV;

/** The three readouts a chat command switches. */
export type MetricKey = "fps" | "ping" | "apm";

/** localStorage key for which readouts are on (ours). */
const STORE_KEY = "openwar3.metrics";
const DEFAULT_SHOWN: Record<MetricKey, boolean> = { fps: true, ping: true, apm: false };

function loadShown(): Record<MetricKey, boolean> {
  const shown = { ...DEFAULT_SHOWN };
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as Partial<Record<MetricKey, unknown>>;
    for (const k of Object.keys(shown) as MetricKey[]) if (typeof raw[k] === "boolean") shown[k] = raw[k];
  } catch { /* a missing or garbled store is the defaults */ }
  return shown;
}

/** The chat command for a readout, or null: the whole line, any case, as a cheat is typed. */
export function metricCommand(text: string): MetricKey | null {
  const code = text.trim().toLowerCase();
  return code === "/fps" ? "fps" : code === "/ping" ? "ping" : code === "/apm" ? "apm" : null;
}

export class MetricsOverlay {
  private el: HTMLDivElement;
  private text: HTMLSpanElement;
  private muteBtn: HTMLButtonElement;
  private muted = false;
  private frames = 0;
  private accMs = 0;
  private shown = loadShown();
  /** Every readout is switched off: the strip is not drawn. */
  private blank = false;
  /** A toggle is waiting to be drawn: redraw on the next frame, not half a second on. */
  private dirty = false;

  /** Toggled when the mute button is clicked (new muted state). Host wires audio. */
  onToggleMute: ((muted: boolean) => void) | null = null;

  constructor() {
    this.el = document.createElement("div");
    this.el.className = "metrics";
    this.el.hidden = true;
    this.text = document.createElement("span");
    this.muteBtn = document.createElement("button");
    this.muteBtn.className = "metrics-mute";
    this.muteBtn.textContent = "🔊";
    setGameTip(this.muteBtn, "Mute all sound");
    this.muteBtn.onclick = () => {
      this.muted = !this.muted;
      this.muteBtn.textContent = this.muted ? "🔇" : "🔊";
      setGameTip(this.muteBtn, this.muted ? "Unmute sound" : "Mute all sound");
      this.onToggleMute?.(this.muted);
    };
    this.muteBtn.hidden = !DEV_READOUT; // a player's strip carries no debug control
    this.el.append(this.text, this.muteBtn);
    document.body.appendChild(this.el);
  }

  /** Call once per rendered frame with the frame delta in ms. `ping` as `RtsController.pingMs`
   *  answers it: a number, null (linked, nothing measured yet) or undefined (single player). */
  frame(dtMs: number, units: number, ping: number | null | undefined, apm: () => number): void {
    // Everything switched off leaves no strip at all — except a dev build's, which still
    // carries the mute button.
    this.el.hidden = this.blank && !DEV_READOUT;
    this.frames++;
    this.accMs += dtMs;
    if (this.accMs < UPDATE_PERIOD && !this.dirty) return;
    const avg = this.accMs / this.frames;
    const parts: string[] = [];
    if (this.shown.fps) {
      parts.push(`${Math.round(1000 / avg)} fps`);
      if (DEV_READOUT) parts.push(`${avg.toFixed(1)} ms`, `${units} units`);
    }
    if (this.shown.ping && ping !== undefined) parts.push(`ping ${ping === null ? "—" : `${Math.round(ping)} ms`}`);
    if (this.shown.apm) parts.push(`${apm()} APM`);
    this.text.textContent = parts.join(" · ");
    this.blank = parts.length === 0;
    this.el.hidden = this.blank && !DEV_READOUT;
    this.dirty = false;
    this.frames = 0;
    this.accMs = 0;
  }

  /** A readout's chat command was typed: flip it, remember it, and show the change at once.
   *  Returns the readout's new state. */
  toggle(key: MetricKey): boolean {
    this.shown[key] = !this.shown[key];
    try { localStorage.setItem(STORE_KEY, JSON.stringify(this.shown)); } catch { /* best-effort */ }
    this.dirty = true;
    return this.shown[key];
  }

  hide(): void {
    this.el.hidden = true;
  }

  dispose(): void {
    this.el.remove();
  }
}
