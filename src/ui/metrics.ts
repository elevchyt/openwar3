// Discrete on-screen performance metrics — the bottom corner strip.
//
// Two dresses, decided once at build time:
//
//   · A DEV build (`pnpm dev`) prints the whole developer's readout — fps, frame time, the
//     sim's unit census, the ping — because the person reading it is debugging.
//   · A PRODUCTION build — what the desktop app packages and what a release serves — prints
//     what a PLAYER reads: the fps, and in a multiplayer match the ping. Nothing else (the
//     Sound panel owns volume). Single player shows the fps alone: there is
//     no wire to measure, so a ping label there would only ever say "—".
//
// The ping is the slowest link this machine is on (game/matchLink.ts PingMessage): `undefined`
// means "no match link" (single player), `null` "linked, no echo home yet".
//
// Each of the player's three readouts is switched by its CHAT COMMAND, as in the original:
// typing `/fps`, `/ping` or `/apm` on the chat line toggles that number and is never sent as
// chat (MapViewerScene.sendChat). The fps and the ping start ON — they were always shown
// here — and the APM starts off. The choice is remembered across matches and launches
// (`STORE_KEY`): a player who turned the fps off does not want it back every game. The APM is
// the LOCAL player's, by the observer HUD's rule (game/apm.ts, `RtsController.localApm`). In a
// dev build the fps switch carries the frame time and the unit census with it.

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
  private frames = 0;
  private accMs = 0;
  private shown = loadShown();
  /** Every readout is switched off: the strip is not drawn. */
  private blank = false;
  /** A toggle is waiting to be drawn: redraw on the next frame, not half a second on. */
  private dirty = false;

  constructor() {
    this.el = document.createElement("div");
    this.el.className = "metrics";
    this.el.hidden = true;
    this.text = document.createElement("span");
    this.el.append(this.text);
    document.body.appendChild(this.el);
  }

  /** Call once per rendered frame with the frame delta in ms. `ping` as `RtsController.pingMs`
   *  answers it: a number, null (linked, nothing measured yet) or undefined (single player). */
  frame(dtMs: number, units: number, ping: number | null | undefined, apm: () => number): void {
    // Everything switched off leaves no strip at all.
    this.el.hidden = this.blank;
    this.frames++;
    this.accMs += dtMs;
    if (this.accMs < UPDATE_PERIOD && !this.dirty) return;
    const avg = this.accMs / this.frames;
    const parts: string[] = [];
    if (this.shown.fps) {
      parts.push(`${Math.round(1000 / avg)} fps`);
      if (DEV_READOUT) parts.push(`${Math.round(avg)} ms`, `${units} units`);
    }
    if (this.shown.ping && ping !== undefined) parts.push(`ping ${ping === null ? "—" : `${Math.round(ping)} ms`}`);
    if (this.shown.apm) parts.push(`${apm()} APM`);
    this.text.textContent = parts.join(" · ");
    this.blank = parts.length === 0;
    this.el.hidden = this.blank;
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
