// The page's end of the RULES THREAD (docs/rules-thread.md): starts the worker, hands it the
// install and the map, and is the wire of the match it hosts.

import type { PickedInstall } from "../assets/opfs";
import { chosenGame, edition } from "../data/edition";
import { mapDataSink } from "../game/mapDataSink";
import { matchLogSink } from "../game/matchLogSink";
import { saveSink } from "../game/save/saveSink";
import { patchLevel } from "../patches";
import type { MatchChannel, MatchLinkSetup, RulesPort } from "../game/matchLink";
import type { MeleeConfig } from "../ui/lobby";
import { PAGE_PEER, RULES_PEER, type FromRules, type InstallShare, type RulesStart, type ToRules } from "./messages";

/** The install in a form the worker can open for itself, or null when it cannot be (a reader only
 *  this thread can read through, an archive the Android app reads on demand). */
function share(p: PickedInstall): InstallShare | null {
  const files: Array<[string, File]> = [];
  for (const [path, f] of p.files) {
    if (!/\.mpq$/i.test(path)) continue; // the maps stay: the one played travels as bytes
    if (!(f instanceof File) || "lazy" in f) return null;
    files.push([path, f]);
  }
  if (!p.casc) return { files, casc: null, customKeys: p.customKeys, mods: p.mods };
  const data: NonNullable<InstallShare["casc"]>["data"] = [];
  for (const [n, r] of p.casc.data) {
    if (!r.source) return null;
    data.push([n, { size: r.size, source: r.source }]);
  }
  return { files, casc: { buildInfo: p.casc.buildInfo, config: p.casc.config, idx: p.casc.idx, data }, customKeys: p.customKeys, mods: p.mods };
}

/** How long a thread that was told to stop may take over its last answer. */
const STOP_MS = 20_000;

export class RulesThread implements RulesPort {
  private asked = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private nextAsk = 1;
  private readonly early: unknown[] = [];
  private hears: ((from: number, data: unknown) => void) | null = null;
  /** Settles when the match stands over there: false when it could not be laid out. */
  readonly ready: Promise<boolean>;
  /** What the thread told us before the match's scene was there to hear it. */
  private readonly untold: Array<[string, unknown[]]> = [];
  private told: ((what: string, args: unknown[]) => void) | null = null;
  set onTold(hear: (what: string, args: unknown[]) => void) {
    this.told = hear;
    for (const [what, args] of this.untold.splice(0)) hear(what, args);
  }
  onProgress: (at: number) => void = () => {};
  /** The thread died with a match on it. */
  onLost: (why: string) => void = (why) => console.error("[rules] lost:", why);

  private constructor(private readonly worker: Worker) {
    let settle: (ok: boolean) => void = () => {};
    this.ready = new Promise((r) => (settle = r));
    const fail = (why: string): void => {
      console.warn("[rules] the thread failed:", why);
      settle(false);
      for (const a of this.asked.values()) a.reject(new Error(why));
      this.asked.clear();
      this.onLost(why);
    };
    worker.onmessage = (e: MessageEvent<FromRules>) => {
      const m = e.data;
      if (m.k === "wire") this.hears ? this.hears(RULES_PEER, m.data) : this.early.push(m.data);
      else if (m.k === "tell") this.told ? this.told(m.what, m.args) : this.untold.push([m.what, m.args]);
      else if (m.k === "log") this.log(m);
      else if (m.k === "progress") this.onProgress(m.at);
      else if (m.k === "ready") settle(true);
      else if (m.k === "failed") fail(m.why);
      else if (m.k === "answer") {
        const a = this.asked.get(m.id);
        this.asked.delete(m.id);
        if (m.error !== undefined) a?.reject(new Error(m.error));
        else a?.resolve(m.value);
        if (this.stopping && !this.asked.size) this.worker.terminate();
      }
    };
    // One uncaught error over there is what one is here: a line in the console, and the match goes
    // on. Only a thread that never got as far as a match has failed.
    let up = false;
    void this.ready.then((ok) => (up = ok));
    worker.onerror = (e) => (up ? console.error("[rules]", e.message) : fail(e.message || "the worker could not be loaded"));
  }

  static start(install: PickedInstall, map: Uint8Array, mapPath: string, config: MeleeConfig, file: RulesStart["file"], canvasHeight: number): RulesThread | null {
    const shared = share(install);
    if (!shared) return null;
    const t = new RulesThread(new Worker(new URL("./rules.worker.ts", import.meta.url), { type: "module", name: "rules" }));
    t.post({
      k: "start", install: shared, map, mapPath, config, file, edition: edition(), game: chosenGame(), patch: patchLevel(),
      storage: Object.fromEntries(Object.entries(localStorage)), search: location.search,
      window: [innerWidth, innerHeight, canvasHeight || innerHeight],
    });
    void Promise.all([mapDataSink().all().catch(() => []), saveSink().list().catch(() => [])])
      .then(([preload, saves]) => t.post({ k: "files", preload, saves: saves.map((f) => f.name.toLowerCase()) }));
    return t;
  }

  private post(m: ToRules): void {
    this.worker.postMessage(m);
  }

  /** The match's wire, for `MapViewerScene.attachMatchLink`: the page is a client of its own. */
  link(config: MeleeConfig): MatchLinkSetup {
    const channel: MatchChannel = {
      send: (data) => this.post({ k: "wire", data }),
      onPeerData: () => {}, onPeerRejoin: () => {}, onPeerLeave: () => {}, onRoomClosed: () => {},
    };
    const me = config.localPlayer ?? config.slots.find((s) => s.controller === "user")?.id ?? 0;
    this.hears = (from, data) => channel.onPeerData(from, data);
    return { channel, isHost: false, hostPeer: RULES_PEER, localPlayer: me, seats: config.slots.map((s) => ({ id: s.id, peer: s.id === me ? PAGE_PEER : undefined })), rules: this };
  }

  /** The page is up: begin. */
  go(): void {
    for (const d of this.early.splice(0)) this.hears?.(RULES_PEER, d);
    this.post({ k: "go" });
  }

  /** Ask the match for something only it can do (`MapViewerScene.rulesAsked`). */
  ask<T>(what: string, ...args: unknown[]): Promise<T> {
    const id = this.nextAsk++;
    return new Promise<T>((resolve, reject) => {
      this.asked.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.post({ k: "ask", id, what, args });
    });
  }

  /** The match's log, on its way through this page to where it is kept. */
  private log(m: Extract<FromRules, { k: "log" }>): void {
    const sink = matchLogSink();
    if (!sink) return;
    if ("map" in m) this.logId = sink.begin(m.map);
    else void this.logId.then((id) => (id === null ? undefined : "text" in m ? sink.append(id, m.text) : sink.end(id)));
  }
  private logId: Promise<string | null> = Promise.resolve(null);

  /** The page is done with it, once it has what it still asked for (the replay, chiefly). */
  stop(): void {
    this.onLost = this.onTold = () => {};
    this.hears = () => {};
    this.stopping = true;
    if (this.asked.size) setTimeout(() => this.worker.terminate(), STOP_MS);
    else this.worker.terminate();
  }
  private stopping = false;
}
