// The map sites, browsed INSIDE the game (src/ui/mapSitesPanel.ts, the Download Maps dialog).
//
// wc3maps cannot be READ by the game — it sits behind Cloudflare's bot check, which a plain fetch
// is refused by, and that check is not ours to get round — and it may not be put in an <iframe>
// (it sends `X-Frame-Options: SAMEORIGIN`). What the desktop app CAN do is
// show the real site in a web view of its own, laid exactly over the dialog's tab, so the player
// browses it as they would in a browser without leaving the game. A view is a separate page with
// its own compositor surface, so the page cannot draw over it: the dialog reports where its tab
// is (`ow3:mapsite-view-show` / `-bounds`) and the view is placed and taken away to match.
//
// One view per site, kept while the game runs, so going from EpicWar's tab to wc3maps and back
// finds wc3maps where the player left it. All of them share one persistent session
// (`persist:mapsites`): a login or a passed Cloudflare check survives from one visit to the next and never mixes with the
// game page's storage. A view is a plain web page — no preload, no node, no bridge back.
//
// What it DOWNLOADS is the point: a `.w3x`/`.w3m` that finishes is written into the install's
// `Maps\Download\` (electron/install.mjs `writeDownloadedMap`, the folder a LAN download goes to)
// and handed to the page, which adds it to the map list and picks it. Anything else (a .zip, a
// .rar) goes through Chromium's own save dialog — it is the player's file, not a map we can keep.
//
// A view that did not LOAD used to stay a black rectangle for as long as the game ran: a view is
// made once and kept, its first `loadURL` was the only one ever issued, and Electron draws no
// error page of its own — so one dropped connection, one renderer the system reaped while the
// tab was away, and the site was "not loading at all" until the game was restarted. (It is not
// Cloudflare: measured in this shell, wc3maps' check passes unattended in about four seconds,
// and at once on a session that has passed before. Nor is the user agent to be "cleaned" into
// plain Chrome's — tried, and THAT is what the check then never lets through.) So a load is now
// something the view looks after: a failed main-frame load is tried again (`RETRIES`, a little
// further apart each time), a renderer that went away is reloaded, a view that comes back on
// screen with nothing in it loads again, and when the tries run out the view is taken OFF the
// tab and the page is told why (`state.failed`), so the dialog can say so and offer Retry
// instead of sitting under a dead surface.
//
// Three things the page would otherwise lose while a view has the keyboard and the pointer:
// Escape (the dialog's close key — forwarded), the game's own cursor (the page hands over its CSS
// `cursor` and it is inserted into every page the view loads; AGENTS.md: never an OS cursor), and
// the focus, given back to the game when the view is taken away.

import * as electron from "electron";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFile, rm } from "node:fs/promises";
import { MAP_SITE_MAX_BYTES, OPENABLE_HOSTS, mapSiteOpenable } from "./mapSites.mjs";

const { session, shell } = electron;
const PARTITION = "persist:mapsites";

/** How often a failed load is tried again by itself before the dialog is told. Ours. */
const RETRIES = 2;
/** ms before the first retry; the next waits twice as long. Ours. */
const RETRY_MS = 900;
/** Chromium's `ERR_ABORTED`: a navigation that was REPLACED (a redirect, the player clicking on,
 *  a download taking the response) — not a page that failed. */
const ERR_ABORTED = -3;

/** `WebContentsView` (Electron 30+), or the legacy shell's `BrowserView` (Electron 18 —
 *  docs/linux.md), behind the four calls this file makes. */
function makeView() {
  const webPreferences = { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false };
  if (electron.WebContentsView) {
    const view = new electron.WebContentsView({ webPreferences });
    view.setBackgroundColor?.("#000000");
    return {
      webContents: view.webContents,
      attach: (win) => win.contentView.addChildView(view),
      detach: (win) => { try { win.contentView.removeChildView(view); } catch { /* not attached */ } },
      setBounds: (r) => view.setBounds(r),
    };
  }
  const view = new electron.BrowserView({ webPreferences });
  view.setBackgroundColor?.("#000000");
  return {
    webContents: view.webContents,
    attach: (win) => win.addBrowserView(view),
    detach: (win) => { try { win.removeBrowserView(view); } catch { /* not attached */ } },
    setBounds: (r) => view.setBounds(r),
  };
}

/** A downloaded file's name, kept only when it is a plain map file name. */
function mapName(name) {
  const last = String(name ?? "").split(/[\\/]/).pop() ?? "";
  const safe = last.replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/^\.+/, "").trim();
  return /\.(w3m|w3x)$/i.test(safe) && safe.length <= 200 ? safe : null;
}

/**
 * Is `url` on one of the map sites (or a subdomain of one — a site's CDN or its login page)?
 * The view is a dialog OF THE GAME for those sites, and everything it does without asking —
 * load a page in place, save a download into the install — is limited to them. A link anywhere
 * else is the player's own browsing and goes to their browser instead (`shell.openExternal`).
 */
function onMapSite(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    return OPENABLE_HOSTS.some((h) => {
      const bare = h.replace(/^www\./, "");
      return host === h || host === bare || host.endsWith(`.${bare}`);
    });
  } catch {
    return false;
  }
}

const bounds = (r) => ({
  x: Math.round(Number(r?.x) || 0),
  y: Math.round(Number(r?.y) || 0),
  width: Math.max(1, Math.round(Number(r?.width) || 1)),
  height: Math.max(1, Math.round(Number(r?.height) || 1)),
});

/**
 * Wire the views to `ipcMain`. `save(name, bytes)` keeps a map in the install (and throws when it
 * cannot — the page is told why, and still gets the map for this session).
 */
export function wireMapSiteViews(ipcMain, BrowserWindow, save) {
  /** site key → { view, game, home, attached, failed, retries, retryTimer, dead } */
  const views = new Map();
  let shown = null; // the key on screen
  let cursorCss = "";
  let downloadsWired = false;

  const gameOf = (event) => BrowserWindow.fromWebContents(event.sender);
  const tell = (game, channel, ...args) => { if (game && !game.isDestroyed()) game.webContents.send(channel, ...args); };

  const state = (key) => {
    const v = views.get(key);
    if (!v) return;
    const wc = v.view.webContents;
    const nav = wc.navigationHistory ?? wc; // Electron 32+ moved these; the legacy shell has the old ones
    tell(v.game, "ow3:mapsite-view-state", {
      key,
      url: wc.getURL(),
      title: wc.getTitle(),
      loading: wc.isLoading() || !!v.retryTimer,
      // Cloudflare's interstitial, by the one thing it reliably says about itself. The dialog
      // words its status line off this; nothing is DONE about it — it passes by itself.
      checking: /^just a moment/i.test(wc.getTitle()),
      failed: v.failed,
      canGoBack: nav.canGoBack(),
      canGoForward: nav.canGoForward(),
    });
  };

  const wireDownloads = () => {
    if (downloadsWired) return;
    downloadsWired = true;
    session.fromPartition(PARTITION).on("will-download", (_event, item, wc) => {
      const name = mapName(item.getFilename());
      if (!name) return; // not a map: Chromium's own save dialog
      // Saved without a prompt only when the page that started it IS a map site — and only a
      // file of a sane size, since it is read whole into memory and handed to the game. Anything
      // else is Chromium's own save dialog, the player's decision as in any browser.
      const from = wc && !wc.isDestroyed() ? wc.getURL() : "";
      if (!onMapSite(from) || item.getTotalBytes() > MAP_SITE_MAX_BYTES) return;
      const game = [...views.values()].find((v) => v.view.webContents === wc)?.game
        ?? [...views.values()][0]?.game;
      const tmp = join(tmpdir(), `ow3-map-${Date.now()}-${name}`);
      item.setSavePath(tmp);
      item.on("updated", () => {
        // A length the server did not state up front is held to the same ceiling as it arrives.
        if (item.getReceivedBytes() > MAP_SITE_MAX_BYTES) { item.cancel(); return; }
        tell(game, "ow3:mapsite-progress", { name, received: item.getReceivedBytes(), total: item.getTotalBytes() });
      });
      item.once("done", async (_e, result) => {
        try {
          if (result !== "completed") {
            tell(game, "ow3:mapsite-progress", { name, failed: result });
            return;
          }
          const bytes = new Uint8Array(await readFile(tmp));
          let saveError = null;
          let saved = name;
          // Never over a different map of the same name: the page chose that name, not the player.
          try { saved = (await save(name, bytes, { overwrite: false })) ?? name; } catch (err) { saveError = err instanceof Error ? err.message : String(err); }
          tell(game, "ow3:mapsite-downloaded", saved, bytes, saveError);
        } finally {
          void rm(tmp, { force: true });
        }
      });
    });
  };

  const insertCursor = (wc) => {
    if (cursorCss) void wc.insertCSS(`*, *::before, *::after { cursor: ${cursorCss} !important; }`).catch(() => {});
  };

  /** Put the view on the window (or take it off) — once, however often it is asked. */
  const attach = (v, on) => {
    if (!v.game || v.game.isDestroyed() || v.attached === on) return;
    v.attached = on;
    if (on) {
      v.view.attach(v.game);
      // A surface that was off the window while its page painted can come back showing nothing
      // until something makes it draw; asking costs one frame.
      try { v.view.webContents.invalidate(); } catch { /* gone */ }
    } else {
      v.view.detach(v.game);
    }
  };

  /** Load `url` (the site's front door by default) with a clean slate. */
  const load = (key, url) => {
    const v = views.get(key);
    if (!v || v.view.webContents.isDestroyed()) return;
    clearTimeout(v.retryTimer);
    v.retryTimer = null;
    v.failed = null;
    v.dead = false;
    if (shown === key) attach(v, true);
    void v.view.webContents.loadURL(url || v.home).catch(() => { /* `did-fail-load` has it */ });
    state(key);
  };

  const viewFor = (key, home, game) => {
    let v = views.get(key);
    if (v && !v.view.webContents.isDestroyed()) { v.game = game; return v; }
    const view = makeView();
    v = { view, game, home, attached: false, failed: null, retries: 0, retryTimer: null, dead: false };
    views.set(key, v);
    const wc = view.webContents;
    // A link that wants a new window stays in this view: the player is in a dialog, and a
    // second window would be outside the game again.
    // A link anywhere ELSE is the player's own browsing, and goes to their browser.
    wc.setWindowOpenHandler(({ url }) => {
      if (onMapSite(url)) void wc.loadURL(url);
      else if (/^https?:\/\//.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    // The same rule for a link followed in place: the view only ever SHOWS the map sites.
    wc.on("will-navigate", (event, url) => {
      if (onMapSite(url)) return;
      event.preventDefault();
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    });
    wc.on("dom-ready", () => insertCursor(wc));
    for (const ev of ["did-start-loading", "did-stop-loading", "did-navigate", "did-navigate-in-page", "page-title-updated"]) {
      wc.on(ev, () => state(key));
    }
    // A load that FAILED (see the head of this file). Only the main frame's: a site's own
    // advert or tracker failing is its business.
    wc.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === ERR_ABORTED) return;
      if (v.retries < RETRIES) {
        const wait = RETRY_MS * 2 ** v.retries++;
        clearTimeout(v.retryTimer);
        v.retryTimer = setTimeout(() => {
          v.retryTimer = null;
          if (!wc.isDestroyed()) void wc.loadURL(url || v.home).catch(() => {});
        }, wait);
        state(key);
        return;
      }
      v.failed = String(description || `error ${code}`);
      // Off the tab, so the dialog's own words are what the player sees there.
      if (shown === key) attach(v, false);
      state(key);
    });
    // A page that ANSWERED — any status, Cloudflare's 403 included — is a connection that works,
    // and the tries start over. Not `did-finish-load`: a failed load commits Chromium's own
    // (empty) error document and finishes too, which made the retries endless.
    wc.on("did-navigate", (_event, _url, httpResponseCode) => { if (httpResponseCode > 0) v.retries = 0; });
    // The renderer went away (a crash, or the system short of memory while the game runs). A
    // view on screen reloads now; one that is away reloads when it is next shown.
    wc.on("render-process-gone", () => {
      v.dead = true;
      if (shown === key && v.retries < RETRIES) { v.retries++; load(key, wc.getURL()); }
    });
    // Escape is the DIALOG's key, and the view has the keyboard while the player is in it.
    wc.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.key === "Escape") {
        event.preventDefault();
        tell(v.game, "ow3:mapsite-view-escape");
      }
    });
    void wc.loadURL(home);
    return v;
  };

  const hide = () => {
    if (shown === null) return;
    const v = views.get(shown);
    shown = null;
    if (v && v.game && !v.game.isDestroyed()) {
      attach(v, false);
      v.game.webContents.focus();
    }
  };

  ipcMain.handle("ow3:mapsite-view-show", (event, key, home, rect, cursor) => {
    key = String(key);
    home = String(home);
    if (!mapSiteOpenable(home)) throw new Error("Not a map site.");
    if (typeof cursor === "string" && cursor && cursor !== cursorCss) cursorCss = cursor;
    wireDownloads();
    const game = gameOf(event);
    if (!game) return;
    if (shown !== null && shown !== key) hide();
    const v = viewFor(key, home, game);
    v.view.setBounds(bounds(rect));
    if (shown !== key) {
      shown = key;
      const wc = v.view.webContents;
      // Back on screen with nothing to show — its renderer went while it was away, an earlier
      // load gave up, or it never got as far as an address: start again rather than present it.
      if (v.dead || v.failed || (!wc.getURL() && !wc.isLoading() && !v.retryTimer)) {
        v.retries = 0;
        load(key, wc.getURL());
      } else {
        attach(v, true);
      }
      insertCursor(wc);
    }
    state(key);
  });
  ipcMain.on("ow3:mapsite-view-bounds", (_event, rect) => {
    if (shown !== null) views.get(shown)?.view.setBounds(bounds(rect));
  });
  ipcMain.on("ow3:mapsite-view-hide", () => hide());
  ipcMain.on("ow3:mapsite-view-nav", (_event, what) => {
    const v = shown !== null ? views.get(shown) : null;
    if (!v) return;
    const wc = v.view.webContents;
    const nav = wc.navigationHistory ?? wc;
    if (what === "back" && nav.canGoBack()) nav.goBack();
    else if (what === "forward" && nav.canGoForward()) nav.goForward();
    // Both go through `load`: after a failure there is no page to `reload()`, and the view has
    // to come back onto the tab.
    else if (what === "reload") { v.retries = 0; load(shown, wc.getURL()); }
    else if (what === "home") { v.retries = 0; load(shown, v.home); }
    // The page the player is on, in their own browser — a site's login through a password
    // manager, say. Only an http(s) address is ever handed to the shell.
    else if (what === "external" && /^https?:\/\//.test(wc.getURL())) void shell.openExternal(wc.getURL());
  });
}
