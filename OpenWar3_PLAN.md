# OpenWar3 — Plan

A browser-first, asset-compatible re-creation of the **Warcraft III: The Frozen Throne** engine in
**TypeScript**. Players bring their own legally-owned game files; **OpenWar3 ships and hosts no
Blizzard assets**. The menus and HUD are the game's own, read from the player's install (§10).

This file is the overview: what OpenWar3 is, the decisions that shape it, and roughly where it
stands. The standing rules for working here are [`AGENTS.md`](AGENTS.md); each subsystem's detail
and its own progress tracker is its doc in [`docs/`](docs/README.md). The section numbers below are
kept stable because code comments cite them ("plan §2").

*Rewritten 2026-12-03. The day-by-day build log this file carried until July 2026 is in its git
history (`git log -p -- OpenWar3_PLAN.md`).*

---

## Where it stands

| Area | State | Read |
|---|---|---|
| **Install & data** | 1.30.4's CASC store is the reference build. Every measured classic build from 1.17a up is accepted and normalised to 1.30.4's tables; 1.31.1 is downgraded; the balance patches up to 2.0.4 are laid over the result. | [versions](docs/versions.md), [casc](docs/casc.md), [patches](docs/patches.md) |
| **Editions** | The Frozen Throne and Reign of Chaos, switched from the main menu. | [editions](docs/editions.md) |
| **Rendering** | mdx-m3-viewer 5.12.0, heavily patched: terrain culling, the shared pose cache, fixed-function lighting on the glue screens, the Video options — including our own model levels of detail and the game's occlusion fade. | [video-options](docs/video-options.md), [lighting](docs/lighting.md), [terrain-culling](docs/terrain-culling.md) |
| **Simulation** | Melee gameplay for all four races: combat, abilities, items, orb effects, transports, artillery, creeps, fog of war, the night elf and undead economies. | the per-topic docs (`items.md`, `orbs.md`, `creeps.md`, `night-elf.md`, `undead.md`, …) |
| **Computer players** | Blizzard's four race AIs, ported function for function; **Computer+**, our own non-cheating melee AI; map AI scripts and campaign AIs run as written; hero AIs for four custom maps. | [melee-ai](docs/melee-ai.md), [computer-plus](docs/computer-plus.md) |
| **Triggers** | A JASS interpreter running a map's own `war3map.j`, a Lua front end over it, the campaigns, and maps saved by editors up to Reforged 2.0. | [triggers](docs/triggers.md), [campaigns](docs/campaigns.md), [map-compatibility](docs/map-compatibility.md) |
| **UI** | Glue screens and the in-game HUD built from the install's FDF files; tooltips, hotkeys and a hotkey editor, the score screen, an observer HUD, gamepad and voice control. | [tooltips](docs/tooltips.md), [hotkeys](docs/hotkeys.md), [observer-hud](docs/observer-hud.md) |
| **Multiplayer** | LAN and online play with the host as the authority, a relay that introduces and relays, WebRTC direct links, reconnect, push-to-talk voice chat. | [multiplayer](docs/multiplayer.md), [voice-chat](docs/voice-chat.md) |
| **Records** | Replays, saved games, and a readable log of every match. | [replays](docs/replays.md), [save-games](docs/save-games.md), [match-log](docs/match-log.md) |
| **Desktop app** | Electron, self-updating: one Windows installer for 32- and 64-bit, and Linux AppImages including i386. | [windows](docs/windows.md), [linux](docs/linux.md) |

Open work is tracked in the GitHub issues and in each doc's own tracker (multiplayer's "Where we
are", triggers' native coverage), not here.

---

## 0. Scope & principles

### The target build
**1.30.4 (The Frozen Throne)** is the build the engine is written against and the one the developer
runs. It was chosen because its UI is built for widescreen — the console side panels and the top bar
stretch properly, which earlier patches' UI does not. It is no longer *required*: other classic
builds have their data turned into 1.30.4's at mount ([`docs/versions.md`](docs/versions.md)), and we
recommend **1.29**, the "Warcraft III (Legacy)" install Battle.net ships beside Reforged.

### One engine, two editions
Reign of Chaos is not a fork. Its object tables are already in the install as a data set laid over the
live paths, and the handful of things that are not data are restated
([`docs/editions.md`](docs/editions.md)). Campaign differences live in map data and JASS, not in the
engine.

### Match the original
Behaviour, timings, layout and naming come from the game's own data first and from documented
observation second — never from a guess. [`AGENTS.md`](AGENTS.md) lists the sources and the order to
read them in.

### Legal framing — the rule that keeps OpenWar3 alive
OpenWar3 follows the OpenMW / OpenRA / Warsmash model: **original code containing zero copyrighted
assets.**
- **Never bundle, upload, host or serve Blizzard's assets** — not on any server we control, and not
  behind an "ownership check". Owning the game does not grant *us* a licence to distribute it.
- **The game is never fetched for the player.** The only way in is pointing OpenWar3 at an install
  the player already has. A built-in download of the game files existed briefly and was removed for
  exactly this reason.
- **Art a later patch added is derived from the install's own files** at mount, never shipped; a
  remake we draw ourselves is our own art ([`src/fallback/README.md`](src/fallback/README.md)).
- Reverse-engineering material is documentation of behaviour and naming only. Warsmash and AMAI are
  studied, never lifted (GPL).

*(Not legal advice — but this is the well-trodden safe path.)*

---

## 1. The stack

| Concern | Choice |
|---|---|
| Language / build | **TypeScript**, **Vite**, **pnpm** |
| Rendering & asset parsing | **mdx-m3-viewer 5.12.0**, patched (`patches/mdx-m3-viewer@5.12.0.patch`) |
| Simulation, pathing, fog, AI, triggers | **Our own** (`src/sim/`, `src/ai/`, `src/jass/`) |
| Multiplayer transport | **`ws`** relay (`server/relay.mjs`) + **WebRTC** data channels to the host |
| Desktop | **Electron** (`electron/`) |
| Install persistence (browser) | **OPFS**, with `navigator.storage.persist()` |
| Background work | **Web Workers** (animation clock, the voice-control model) |
| Landing page | Next.js in [`web/`](web/README.md), sharing the UI kit in `packages/ui` |

### 1.1 Rendering
mdx-m3-viewer does the drawing, and the patch is where most renderer work lives: shaders, culling,
the shared pose cache, collision shapes, the detail levels (extra index lists over a model's own
vertices, made as it loads by `render/modelLod.ts`) and the occlusion fade (`ow3Fade`). After editing the patch, restart the dev server and delete
`node_modules/.vite`, or Vite keeps serving the old bundle.

### 1.2 Getting at the player's install
- **Browser:** the load gate's folder pick reads the install client-side and keeps a copy in OPFS, so
  later sessions do not re-pick.
- **Desktop:** the app finds or asks for the folder once and reads it natively through its own
  `ow3-install://` scheme (`src/assets/nativeInstall.ts`) — no quota, no copy.
- Either way the bytes never leave the player's machine.

### 1.3 Browser constraints
Load on demand rather than mounting everything up front. The page is **cross-origin isolated**
(COOP/COEP, sent by `vite.config.ts` and `electron/server.mjs`), which the voice-control model needs
for multithreading.

### 1.4 Determinism
Only one machine simulates a match, so cross-machine determinism is not needed for sync. It **is**
needed for replays, which re-simulate a match from its inputs and check a state hash as they go: a
fixed 60 Hz step, seeded random streams held as fields, and nothing in the sim that waits on the
renderer ([`docs/replays.md`](docs/replays.md)).

---

## 2. Fallback art

The original idea was a placeholder chain ending in a CC0 asset pack, so the engine could be played
with no install. That pack was never built: OpenWar3 needs a player's install to play. What remains
is a chain for art that is **missing from an install**:

> the install's file → our own remake (`src/fallback/art/`) → art derived from the install's own
> files → a flat fuchsia square

([`docs/icons.md`](docs/icons.md), [`src/fallback/README.md`](src/fallback/README.md)). With no
install at all, a map's terrain still draws as a placeholder mesh (`src/main.ts`).

---

## 3. Reference projects

[`docs/REFERENCES.md`](docs/REFERENCES.md) is the curated index, with per-source gotchas. The main
ones:

| Project | Role | Note |
|---|---|---|
| **mdx-m3-viewer** (flowtsohg) | Parsing + rendering foundation | Our dependency; patched |
| **Warsmash** (Retera) | Behavioural reference for sim, JASS and netcode | ≥1 GPL dependency — study, don't lift |
| **HiveWE** (stijnherfst) | Terrain, cliffs and ramps | |
| **StormLib / CascLib** (Zezula) | MPQ / CASC correctness | |

When a reference and the game data disagree, the game data wins.

---

## 4. File formats

| Concern | Format |
|---|---|
| Game data, 1.30+ | **CASC** — `Deprecated.mpq`, `War3.mpq`, `<locale>-War3Local.mpq`, plus a nested archive per tileset ([`docs/casc.md`](docs/casc.md)) |
| Game data, 1.17–1.29 | **MPQ** — `war3 < war3x < war3xlocal < war3patch` |
| Maps / campaigns | `.w3m` / `.w3x` / `.w3n` (MPQ), up to the Reforged 2.0 entry formats ([`docs/map-compatibility.md`](docs/map-compatibility.md)) |
| Models / textures | MDX v800, BLP1 (+TGA) |
| Audio | WAV — stored Huffman(+ADPCM) inside an MPQ — and MP3 |
| Object data | SLK + INI, with per-map `w3u/w3t/w3a/w3b/w3d/w3h/w3q` changes and the `war3mapSkin.*` files |
| Triggers | `war3map.j` (JASS2) or `war3map.lua` |

Where each table and field lives: [`docs/wc3-data-formats.md`](docs/wc3-data-formats.md).

---

## 5. Architecture

```
player's install ─▶ VFS (src/vfs/: CASC/MPQ mount → version normalise → edition overlay → patch chain)
                      │
                      ├─▶ data registries (src/data/: units, abilities, tech tree, constants)
                      │        │
                      │        ▼
                      │   SimWorld (src/sim/) ◀── commands ── RtsController.execute (src/game/)
                      │        ▲                                  ▲          ▲
                      │        │                          local input   computers (src/ai/)
                      │   JASS VM (src/jass/)                        and the network (src/net/)
                      │
                      └─▶ renderer (src/render/) + HUD / glue screens (src/ui/)
```

The interfaces to keep: the **VFS** (every reader sees normalised, edition-correct, patched data
without knowing it), the **command funnel** (`RtsController.execute` is the one door for a person, a
computer, a script and a replay alike), and the **sim/renderer split** (the sim runs headless, which
is what the tests, replays and the multiplayer authority rely on).

---

## 6. How it got here

The original phased roadmap, for the record. Every phase has landed; what is still moving is tracked
in the docs named above.

| Phase | What it was | Landed as |
|---|---|---|
| 0–1 | Setup, install import, VFS | The load gate; CASC and MPQ mounts |
| 2–3 | Textures, terrain, models, animation | mdx-m3-viewer + the patch; animation blending |
| 4 | Data layer | SLK/INI registries, per-map object data |
| 5–5.5 | Static map load; melee setup | Custom Game screen, lobby, melee init |
| 6 | Simulation & gameplay | `src/sim/`, all four races, the AIs |
| 7 | Triggers / JASS | `src/jass/`, Lua, campaigns ([`docs/triggers.md`](docs/triggers.md)) |
| 8 | Multiplayer | Host authority, relay, direct links ([`docs/multiplayer.md`](docs/multiplayer.md)) |
| 9 | Other versions, RoC, native app | Version normalisation, editions, Electron |

---

## 7. Netcode

The plan first put an authoritative sim on a paid cloud server. That was replaced: **the host's
machine is the authority**, clients send commands and render the snapshots they are sent, and the
cloud relay only introduces players and carries what cannot go direct. Two reasons — a free host
cannot run a match, and a cloud sim would need Blizzard's data tables on a server we control, which §0
forbids. What survived from the original sketch: delta snapshots filtered by what each player can see
(fog of war that doubles as anti-maphack), and no client-side prediction. The full design and its
tracker: [`docs/multiplayer.md`](docs/multiplayer.md).

---

## 8. Deployment & infrastructure

- **Desktop releases** — GitHub Releases, built with `pnpm release` / `release:win` /
  `release:linux32`; the app updates itself.
- **Android releases** — the APK on the same GitHub Release, built and uploaded by the
  `Android release` workflow when the release is published (the signing key lives only in the
  repository's secrets); the app updates itself.
- **Relays, the replay service and the event log** — Railway. They hold no game data: a relay never
  needs to know a unit's stats, because no server runs the sim.
- **Landing page** — `web/`, deployed to Vercel; its download links read the newest GitHub release.
- **No copyrighted assets on any server we control** (§0).

---

## 9. Risks

| Risk | Mitigation |
|---|---|
| Legal (asset distribution) — **critical** | Never host or fetch game files; read only the player's install (§0) |
| Weak machines | The Video options' rungs, the weak-GPU prompt, the Software renderer ([`docs/video-options.md`](docs/video-options.md)) |
| A match slowing down as it grows | `pnpm dev:log` + `pnpm perf:report` ([`docs/perf-logging.md`](docs/perf-logging.md)) |
| Maps from newer editors | The compatibility layer in `src/compat/` |
| Drifting from the real game | Values read from the install, `pnpm data:verify`, citations next to the code |

---

## 10. UI

WC3's UI is itself game data, so the authentic look comes from the install rather than being redrawn:
- **Layout** is the install's **FDF** files (`UI\FrameDef\`), parsed and mounted. Controls OpenWar3
  needs and the 2003 UI has no frame for are our own FDF files in [`src/overrides/`](src/overrides/);
  the install's UI files are never edited.
- **Visuals** are the install's BLP textures, and the main-menu background is the 3D model
  `UI\Glues\MainMenu\MainMenu3D_Exp\MainMenu3D_Exp.mdx`.
- The load gate runs before any FDF can be read, so it is drawn by our own UI kit
  ([`packages/ui`](packages/ui/README.md)).

### 10.1 Main menu
The Frozen Throne main menu: the icy spire background with the button panel on the right — Single
Player, **Online**, Local Area Network, Options, Credits, and Quit set apart below. The one deliberate
change: **"Battle.net" reads "Online"**, because multiplayer goes to our relay rather than Blizzard's
servers (and it avoids the trademark).

### 10.1b In-game HUD
- **Top bar:** Quests (F9), Menu (F10), Allies (F11), Chat (F12) on the left; the day/night clock in
  the centre; gold, lumber, food and upkeep on the right.
- **Console:** the race's own console art; minimap far left; portrait; selection info panel;
  inventory (2×3); command card (4×3) far right.
- **Font:** the original is Friz Quadrata. OpenWar3 bundles **Nowar Sans** (OFL 1.1,
  `public/fonts/NowarSans.ttf`) for wide language coverage and prefers a locally installed Friz
  Quadrata.

### 10.2 Getting a screen right
- Read the FDF and the art first; they are the ground truth.
- Drive the real game and take screenshots, rather than describing a screen
  ([`AGENTS.md`](AGENTS.md) "Show your work with screenshots").
- For what no file shows — animation timing, the real client's look — ask the developer for a
  screenshot or recording of the real game, labelled with its version, or trace the real client under
  Wine ([`docs/lighting.md`](docs/lighting.md)).
