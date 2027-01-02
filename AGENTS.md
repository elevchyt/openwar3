# AGENTS.md — working guide for OpenWar3

OpenWar3 is a browser-first, asset-compatible re-creation of the **Warcraft III (TFT 1.30.4)** engine in TypeScript.
See [`README.md`](./README.md) and [`OpenWar3_PLAN.md`](./OpenWar3_PLAN.md) for scope; this file is the standing
guidance for how to build here.

## Prime directive: match the original game, and use our sources to do it

Everything we build should be **as close to the original Warcraft III as possible** — behaviour, timings, layout,
naming, and feel. Do not guess at WC3 mechanics or invent values. Before implementing or adjusting any gameplay, UI,
data, or asset behaviour, **consult our sources** and cite what you used.

**Our sources (read these, in this order for a given question):**

1. **The real game data in `Warcraft III/`** — the ground truth. When a reference and the game data disagree, the game
   data wins (this is a hard-won rule; see the cliff-ramp story in `docs/REFERENCES.md`). Read `.slk`/`.txt`/`.w3*`
   data, model `.mdx`, and asset paths straight from the install. `pnpm data:extract` unpacks the readable ones to
   `Warcraft III/ExtractedData/` so you can grep them.
   - **[`docs/wc3-data-formats.md`](docs/wc3-data-formats.md)** — where each piece of data lives (archives, file
     formats, and the exact tables/fields for target flags, tooltips, names, hotkeys, icons, sounds, maps).
   - **[`docs/casc.md`](docs/casc.md)** — read this before touching `src/vfs/`, the install picker, or the extractor.
     1.30.4 is a **CASC** content store, not MPQs: nothing in it is addressed by name, a campaign map is no longer a
     file, and six `common.j`/`Blizzard.j` constants became natives the engine has to answer.
   - **Every measured classic build from 1.17 up is accepted and NORMALIZED; any other is REFUSED** (read [`docs/versions.md`](docs/versions.md)
     before touching `src/vfs/mpqEra.ts`, `src/vfs/normalize.ts`, `src/vfs/version.ts` or
     `src/patches/normalize/`). 1.30.4 is still the build the engine is WRITTEN against and the
     one `Warcraft III/` holds, but it is no longer required: an MPQ-era install (1.17a … 1.29.2) or a 1.30.1 store
     has its object tables turned INTO 1.30.4's at the mount and the patch chain laid over
     those, so every player reads one set of numbers. We RECOMMEND Warcraft III 1.29 — the
     "Warcraft III (Legacy)" install Battle.net ships beside Reforged. A build's edits are MADE
     and PROVED by `tools/version-survey.mjs` + `tools/patch-extract.mjs --normalize` (zero
     cells of difference, or it fails) — never hand-written; `pnpm versions:test` re-proves it
     through the engine's own mount. Reforged is the REFERENCE the chain's end is checked
     against (`patch-extract.mjs --install <Reforged> --verify`), never mounted. Three traps: an
     MPQ's listfile is a courtesy (1.21a's `War3Patch.mpq` overrides `Units\AbilityData.slk`
     without listing it), the archives win over a `.build.info` (Legacy has both), and a data
     set a build files only partly STARTS as its live table. Art a later patch added is
     DERIVED from the install's own (the 24-player team colours, the wide console's side
     panels — `src/vfs/derivedArt.ts`), never shipped; a REMAKE of our own is a PNG dropped
     into `src/fallback/art/` at the game's path ([`src/fallback/README.md`](src/fallback/README.md)),
     served by `src/vfs/fallbackArt.ts` only to an install with no file there, and found before
     anything is derived. Never put a file exported from an install in that folder.
   - **1.31.1 is accepted and DOWNGRADED** (docs/casc.md "1.31.1"). Its `War3.w3mod` tree is renamed back to 1.30's
     archive names as the root is read (`legacyRootName`), and its object tables are put back to
     1.30.4's values under the patch chain (`src/vfs/normalize.ts`); wording, art and scripts
     stay 1.31's, since restoring them would mean shipping Blizzard's bytes.
   - **OpenWar3 never supplies the game.** A one-click "Download game files" (a shared zip of an
     install, then an Internet Archive copy) was REMOVED, because handing a player an unlicensed
     copy is the one thing that would undo the legal boundary below. Never add a built-in source of
     game files back: no default link, no example link, no list of places to look.
   - **Text is UTF-8** (`decodeGameText`, `src/vfs/gameText.ts`), a German or Russian install's too;
     never a bare `TextDecoder` on a game file. Read as one byte per character, umlauts were
     mojibake and a BOM swallowed a file's first section — both invisible on an English install.
   - **Archive split** (`ARCHIVE_ORDER` in `src/vfs/casc.ts`, later wins): `Deprecated.mpq` = art old custom maps
     still reference; `War3.mpq` = everything shared; `<locale>-War3Local.mpq` = localized text, unit voices and the
     campaign maps. 1.30 kept the MPQ *names* after dropping the format. A legacy MPQ-era install is still
     mountable and layers `war3 < war3x < war3xlocal < war3patch` (`src/vfs/profiles.ts`), but 1.30.4 is what we
     target and what the developer runs.
   - **Tileset overlay** (`src/vfs/tileset.ts`; docs/casc.md): a tileset is an ARCHIVE, not a suffix. Every
     tileset's cliff faces, water frames, ubersplats and re-tinted creep skins sit at the SAME logical path
     (`ReplaceableTextures\Cliff\Cliff0.blp`) and are told apart by the nested archive they live in, reachable
     in the mount as `Z.mpq:<path>`. `L` has none because the UNPREFIXED default is Lordaeron Summer's — which
     is why Echo Isles, the canonical test map, was the one map that looked right while every other tileset drew
     Lordaeron cliffs. The `<letter>_Cliff0.blp` names in `Deprecated.mpq` are an older, different copy missing
     for all five tilesets TFT added.
   - **TFT audio (Huffman+ADPCM):** WC3 stores every WAV as **Huffman(+ADPCM)**. Stock `mdx-m3-viewer` threw
     `compression type 'huffman' not supported`, muting every expansion sound. Fixed in
     `patches/mdx-m3-viewer@5.12.0.patch` (Storm-Huffman port in `huffman.js` + `file.js` wiring + an `adpcm.js`
     signedness fix). This is an MPQ-sector codec, so on 1.30.4 it applies to the map archives rather than the store.
2. **[`docs/REFERENCES.md`](docs/REFERENCES.md)** — the curated index of reference projects and research threads, with
   per-source gotchas. Start here to find the right reference for a topic.
3. **[`docs/reverse-engineering/`](docs/reverse-engineering/)** — locally archived engine internals:
   - [`tinkerworx-repos.md`](docs/reverse-engineering/tinkerworx-repos.md) — RE'd **engine class layouts** (`CAgent`→
     `CWidget`→`CSelectable`→`CUnit`, the per-order **ability objects** `attackAbility`/`moveAbility`/`heroAbility`/
     `buildAbility`/`inventoryAbility`, `AbilityLevelData` fields). Use these to shape our unit/ability/order model.
   - [`game-dll-thread.md`](docs/reverse-engineering/game-dll-thread.md) — the `Game.dll` string dump: real class/file
     names (`CGameUI`, the `frame`/`framedef`/`fdfile` FDF UI system, the `glue` menus) and the data-file/asset names
     the engine reads. Use it to **name and organise our subsystems to mirror the original**.
4. **Hive Workshop threads & the official [classic WC3 basics pages](https://classic.battle.net/war3/basics/)** for
   mechanics that live in no file format (turn rate, acquisition, upkeep, rally, etc.). hiveworkshop 403s plain
   fetchers — fetch with a browser `User-Agent` (see `docs/REFERENCES.md`).

**Rules when using sources:**
- **Verify, don't trust blindly.** References are hypotheses — confirm format/behaviour against the real game
  data or observed game behaviour before building on them.
- **Cite the source next to the code.** When a constant or behaviour comes from a thread/repo/data file, name it in a
  comment right there (the codebase already does this — match that style).
- **Prefer the real asset.** If WC3 has a model/texture/icon/sound for something, use its real path from the install
  (asset-resolver philosophy: authentic when present, placeholder otherwise). Example: the learn-skill button uses
  `ReplaceableTextures\CommandButtons\BTNSkillz.blp` (the `CommandButtonsDisabled\DIS*` twin of any icon is the
  "unavailable" art — never reach for it for a live button, and never fake it with a CSS filter either: the twin is
  desaturated **and drawn without the gold button frame**, and losing the frame is most of what reads as "you can't
  press this". `DIS` + the basename, for `BTN*` and a passive's `PASBTN*` alike); spell AoE circles are
  `ReplaceableTextures\Selection\SpellAreaOfEffect*.blp`.
- **Legal boundary:** OpenWar3 ships **zero Blizzard assets or code**. The RE material is *documentation of behaviour
  and naming only* — never lift Blizzard binaries, decompiled code, or GPL reference code (Warsmash: study, don't lift).
  Assets are read only from the user's own local install at runtime.

## Practical

- **Git workflow:** commit and push directly to `main` — do **not** create a branch or open a PR unless the developer
  explicitly asks for one. Still commit only when the change is done and verified (`pnpm typecheck` / in-browser as needed).
  **No AI co-authors:** never add a `Co-authored-by: Claude …` trailer or a "Generated with Claude Code" footer to a
  commit or PR. `.husky/commit-msg` strips it (`tools/strip-ai-attribution.mjs`), and the `Attribution` workflow fails a PR whose commits still carry it.
- **Build / check:** `pnpm dev` (localhost:5173), `pnpm build` (typecheck + build), `pnpm typecheck`. Run `pnpm typecheck`
  before considering a change done. `pnpm data:verify` re-checks `src/data/gameplayConstants.ts` against the unpacked
  data — run it after touching that file (needs `pnpm data:extract` first). `pnpm casc:test` checks the CASC mount
  itself against the local install. `docs/abilities-audit.md` is GENERATED and kept current by the husky
  **pre-commit hook** (`.husky/pre-commit` → `pnpm data:audit`, only when a commit touches a file the audit scans and
  the unpacked data exists) — never hand-edit it; if a new dispatch shape reads as `todo`, teach
  `tools/audit-abilities.mjs` to see it. A NEW TEST goes in [`tools/tests/`](tools/tests/) and in the manifest
  [`tools/tests.mjs`](tools/tests.mjs) (never a package.json `&&` chain), with `data: true` if
  it reads `Warcraft III/`: CI runs `pnpm test` with no install, i.e. every test NOT so marked
  (issue #394), and `tools/run-tests.mjs` keeps going past a failure and summarises.
- **Show your work with screenshots — often.** Anything visual (rendering, HUD, camera, effects, terrain, shadows, fog,
  UI) must be previewed in the REAL running game and the screenshots **sent to the developer** so they can see how it
  looks as you go — don't just describe it or keep the shots to yourself. Drive the app live per the `live-browser-testing`
  memory (temp `?dev=` auto-mount + `agent-browser` screenshot; `(2)EchoIsles.w3x` is the canonical test map), and use
  `SendUserFile` to deliver the images. Send **multiple** shots — a framed overview plus tight close-ups (crop/upscale
  with ffmpeg), before/after when you change a value, and a fresh shot after each meaningful tweak — rather than one
  final image. Keep the developer in the loop visually throughout the task, not only at the end.
- **Performance:** `pnpm dev:log` records every match to `.logs/` (gitignored; plain `pnpm dev`
  records nothing) — frame times, where in the frame they went, and a census of everything a
  match can grow. Read
  [`docs/perf-logging.md`](docs/perf-logging.md) before investigating "it gets slower the longer
  you play", and start from `pnpm perf:report` rather than from a profiler: the report already
  separates *a phase got more expensive* from *something is accumulating* from *the cost is
  outside our loop*. The recorder is dev-server-only in both halves (`apply: "serve"` +
  `import.meta.env.DEV`), and phases must PARTITION the frame — nesting two `perfLog.begin`
  spans makes the report's `(unaccounted)` row meaningless.
  A hot predicate that takes a DATA ROW as an argument is the standing trap there: an ability's
  Targets Allowed is a CONSTANT (normalised at the SLK boundary, and a map edit REPLACES the
  array), yet `targetAllowed` and `targsKindError` each rebuilt `new Set(normalizeTargetFlags(…))`
  per call — ~24% of a 287-unit frame, more than the whole renderer cost by then. `targetFlagSet`
  (data/abilities.ts) normalises once per array and keeps it in a WeakMap: **−23% in Low
  Performance Mode and −26% at full quality**, exact, with `TargetFlagCache.enabled` to re-measure.
- **Rules thread:** read [`docs/rules-thread.md`](docs/rules-thread.md) before touching
  [`src/rules/`](src/rules/), `MapViewerScene.rules`/`rulesHere` or anything only single player may
  do. A match played alone, custom maps included, runs its rules in a Web Worker as a LAN HOST with
  nobody sitting at it, and the page is its one client; a new `EngineHooks` hook that ACTS goes in one
  of the two lists in `src/rules/screenRelay.ts`, or a custom map's player never sees it. So a new single-player power (a cheat, a dev tool, a
  dialog) must be ASKED for through `rulesAsked`, or it changes a world that is only a picture. And the page's
  sim never steps, so whatever the sim QUEUES for a sound or a picture (`drain*`) needs a lane in
  `FxSnapshot`, or nobody hears it: that is how every hit went silent once. `pnpm test page-reach`
  FAILS on a new queue with no route, a unit field the screen reads that no payload writes, and a
  sound or effect played below a `frozenClient` return: send it, or sort it there with the reason.
  And what a click changes on the page is held through the payloads that had not heard it, in ONE
  place (`src/game/predictions.ts`): never patch a single field back by hand.
- **Replays:** read [`docs/replays.md`](docs/replays.md) before touching
  [`src/game/replay.ts`](src/game/replay.ts), `Authority.onCommand`, `Interpreter.inputTap`, a
  `spawnUnit` call site or anything that makes the sim wait on the renderer. A replay (`.o3r`) is
  the match's INPUTS — every command at `Authority.execute` (the AIs' included, which is why the
  race AIs and Computer+ never think on playback), chat, pings, what the script hears from a
  player, cheats — stamped with the step AND the phase of the step, and re-simulated; a state hash
  every ten game seconds says whether it is still the same match (`?dev&replaycheck=10` and the
  dev build's `DUMP` section name the unit that parted). Two rules keep it exact and both were
  found by it: the world does not STEP until the loading screen lifts (held from the moment `loadMap` makes it), and
  NOTHING in the sim may come into existence when a MODEL arrives — a foundation, a summon, a mine
  is made on its step (`spawnUnitNow`) and its body streams in behind, and no fact of the sim's
  comes off a model (a summon acts from the step it exists on). A map's own `.ai` script
  is part of the map and RUNS on playback. A seek BACK loads the nearest KEYFRAME the replay took
of itself (a saved game every thirty game seconds, `src/game/replayKeyframes.ts`) and races
the rest — taken only at a step's END and never with a path search in flight, or the keyframe
would change the match it is a picture of — and loads it IN PLACE, over the match being watched,
with no loading screen (`loadKeyframeInPlace`: the picture of the later match is reconciled, trees
and mines stand again, the GRID is never stamped — it is the save's); a seek FORWARD over ground
already played jumps to a keyframe the same way, and only one seek runs at a time. In a LAN game only the HOST records, and it hands every
  peer the file when the game ends (`replaypart`, docs/replays.md) — which is why a closing
  direct link DRAINS before it tears down (`DirectChannel.close`).
- **Step rate:** read [`src/game/simRate.ts`](src/game/simRate.ts) before touching `advanceSim`, a
  clock the sim counts down or anything drawn at a unit's position. The rules run 20 times a second
  (`MATCH_HZ`; a LAN client, which runs none, steps 60) and bodies are drawn BETWEEN steps, so three
  rules hold: never write a step's length as a literal, only as `dt`; a repeating clock CARRIES what
  it overran by into its next round (`overrun`), or a 0.65 s weapon loses 7 % of its blows; and
  whatever is drawn on or beside a body (shadow, effect, bar, camera) asks `rts.drawnX/drawnY`, never
  `u.x`. A building's RISE is drawn between steps too (`glideRise`), and so is a cooldown's sweep (`SweepClock`, `src/ui/cooldownSweep.ts`). A replay plays at its own `simHz` (none = 60). `?dev&simhz=60` compares two rates, and
  `tools/tests/sim-step-rate-test.cjs` holds fights, chops and walks equal at both.
- **Sim kernel:** read [`docs/sim-kernel.md`](docs/sim-kernel.md) before touching
  [`src/sim/kernel.ts`](src/sim/kernel.ts), `crates/sim-kernel/`, `src/sim/pathfind.ts`, a write to
  one of `PathingGrid`'s layers or `SimWorld.clearanceBlocker`/`approachRing`. The pathfinder's
  inner loop runs in WebAssembly compiled from Rust (issue #499): a search is about twice as fast
  and a 400-unit fight costs a third less sim time. It is a PORT and `pathfind.ts` is the
  reference, so a change to anything a route depends on is made in BOTH and
  `tools/tests/sim-kernel-path-test.cjs` compares them cell for cell. The kernel reads COPIES of
  the grid's layers that every writer in `PathingGrid` mirrors (`OW3_KERNEL=verify` throws on a
  writer that forgot), its bytes are checked in (`pnpm kernel:build`; CI rebuilds and compares),
  and a machine without it runs the TypeScript and plays the same match.
  An attack-move's RESUME toward its destination is capped and backed off behind a fight
  (`AttackMoveResume`, ours; both halves switchable): do not undo it without re-measuring the
  700-unit fight in docs/sim-kernel.md.
- **Saved games:** read [`docs/save-games.md`](docs/save-games.md) before touching
  [`src/game/save/`](src/game/save/), the interpreter's `Trace`/`captureThreads`, a class that holds
  match state, or `MapViewerScene.captureSave`/`applySave`. A save (`.o3s`, `saves/` beside
  `replays/`) is the match's MEMORY, not its inputs: the object GRAPH under three roots (the
  SimWorld, the RtsController, the map's JASS VM) written by identity, with the object tables'
  rows written as KEYS and functions as markers. A load lays the map out as its own start does
  (placed units adopted, script parsed, `config`/`main` NOT run, the computers re-seated from
  `aiSeatLog`) and writes the save INTO those objects, so they keep their wiring. Three rules keep
  it exact, and the round-trip tests enforce them: STATE MAY NOT LIVE IN A CLOSURE (the random
  streams are fields — `SimWorld.rngState`, `Mulberry32`, `sim/streams.ts`; a stream behind
  `() => number` comes back rewound), every class that can hold state is REGISTERED in
  `game/save/classes.ts` / `gameClasses.ts` (a minified build renames `constructor.name`), and a
  field that is a cache, a scratch buffer or the picture is listed TRANSIENT there — anything not
  listed is saved, which is the safe way round. A sleeping JASS thread is saved as its TRACE
  (`TraceRec`): every generator records where it is, and a load restarts the same generators on
  it. A Lua map cannot be saved (`saveRefusal`). The dev build's `devStateHash` compares two
  matches field by field; `?dev&loadsave=<name>` loads one. A save from ANOTHER OpenWar3 build
  loads with no check and no warning (the developer's call — "if it breaks it breaks"); only the
  game files (1.30.4) and the edition are checked.
- **Data folder:** read [`electron/dataDir.mjs`](electron/dataDir.mjs) before adding a file the
  desktop app keeps. OpenWar3's data folder (`%APPDATA%\openwar3`, `~/.config/openwar3`) holds
  OUR files at the top — `settings.json`, `.logs/`, `replays/`, `saves/` — and the browser engine's in
  `Chromium/` under it: Electron's `userData` is pointed there before `ready`, so a new file of
  ours goes in `DATA_DIR` (main.mjs), never `app.getPath("userData")`, and a new top-level name
  joins `OURS` there, or the first launch after an update moves it into `Chromium/`. An install
  made before this layout is moved on its first launch, all or nothing.
- **Mods:** read [`docs/mods.md`](docs/mods.md) before touching Options → Mods
  ([`src/ui/modsPanel.ts`](src/ui/modsPanel.ts)), [`src/mods/`](src/mods/), [`src/vfs/mods.ts`](src/vfs/mods.ts)
  or [`src/vfs/gameMod.ts`](src/vfs/gameMod.ts). Imported mods live in `mods/` in the data folder, never in
  the player's install; a program inside one is deleted, never run, and no mod gets a built-in download
  link. The highest enabled mod with a file wins it, and what no mod has, down to a table's row or key, is
  the game's. A whole-GAME mod (its own `common.j`, more than four races) is not laid over the others: the
  main menu's edition button becomes a list and ONE is played (`playedGame()`). There Computer+ and
  Multiplayer are off (`plusAllowed()`), and the mod's own AI scripts play.
- **One game at a time:** a launch CLOSES the copy already open
  ([`electron/singleInstance.mjs`](electron/singleInstance.mjs)), then waits for port 8787: the
  page's localStorage (profiles, options, campaign progress) is filed under its ORIGIN, port
  included, so a copy that lands on 8788 looks like a wiped install. The headless test tool is
  exempt, and so is a copy with its own data folder (`XDG_CONFIG_HOME`, `--user-data-dir`), which
  is how to run two on one machine.
- **Cheat codes:** the original's are typed as chat lines (`src/data/cheats.ts`) and all land in
  `RtsController.cheat`, which asks the rules thread, records the replay and refuses an online
  match. A new switch joins `MIRRORED_CHEATS`, or the page answers wrongly whether it is on.
  The code has to be the WHOLE line ("warpten now" is chat), and its answer takes the line's place in
  the typist's own chat: nobody is told it, and the map's script never hears it.
  To test fast: `greedisgood 9999`, `warpten` (units, buildings AND research; typed again it is off), `whoisjohngalt`, `synergy`, `pointbreak`.
- **Match logs:** read [`docs/match-log.md`](docs/match-log.md) before touching
  [`src/game/matchLog.ts`](src/game/matchLog.ts), [`electron/logStore.mjs`](electron/logStore.mjs)
  or the Sim Speed cheat. EVERY match — release build included — writes a readable
  `[mm:ss] P<n> …` record to `.logs/` (the repo's under `pnpm dev`, `<userData>/.logs/` in the
  desktop app; a plain web build writes nothing): births, buildings, upgrades, hero levels and
  deaths with the killer, research, Computer+ mode/target/build changes, chat, results, STATUS
  blocks every 30 game s (with a COMBAT line per player: blows dealt by kind — melee, missile,
  splash, each spell by name — and taken) and the score screen at the close. It is cheap by
  construction — it DIFFS the world once a game-second, and its two sim hooks are
  `SimWorld.deathObserver` and `SimWorld.damageObserver` (read-only; a blow's kind is the sim's
  `blowKind`, set by the attack paths around themselves) — and the
  ONE writer (logStore) caps a file at ~1 MB (rolling into `.partN.log`) and sweeps everything in
  `.logs/` older than three days. To test Computer+ at scale, boot an observed AI match and set
  the dev drawer's Cheats → **Sim Speed** pace (100–10 000 %, `setSpeedBoost`); a boosted frame
  never steps for more than `BOOST_FRAME_MS`, then read the newest `.log`. For many matches at
  once, use the headless test tool (next).
- **Headless tests:** read [`docs/headless-tests.md`](docs/headless-tests.md) before touching
  [`tools/headless-test-tool/`](tools/headless-test-tool/README.md), `src/headlessBoot.ts`,
  `src/headless/` or the scene's `setHeadless`. `--test-lab` (on Windows, "OpenWar3 Headless
  Tests.exe" in the install folder, `packaging/headless-tests-launcher.nsi`; no Start Menu entry)
  opens a tool that runs many REAL matches at once in hidden windows of the game page,
  nothing drawn, in ROUNDS (Matches at once, Repeat more rounds, a seed per match typed in a
  round-by-match grid or left empty for a random one), Computer+ by default, at a Sim Speed, and writes each one's replay, match log, per-blow
  `.combat.log` and script report into a folder the user picks; `--headless-batch batch.json
  --out dir` is the same with no window (exit 0/1/2). The runner is plain Node and tested without
  Electron. Same-seed runs with computer players are identical and replay clean, because of two
  rules that hold everywhere: the world is HELD from the moment `loadMap` makes it (a frame in
  the setup gap used to step it once, so step zero and every acquire scan's phase came out one
  step late), and the unit table is sorted by id when the hold lifts (`sortUnitsById`). 64-bit only, about 1.4 GB per match.
- **Direct links:** read [`docs/multiplayer.md`](docs/multiplayer.md) "Direct links (WebRTC)"
  before touching [`src/net/directLink.ts`](src/net/directLink.ts) or `matchLinkFrom`. In a match
  each client opens ONE ordered, reliable `RTCDataChannel` to the host and the relay is left
  signaling and catching what cannot go direct — no server change, no protocol bump. The cutover
  is ORDERED (a `cut` marker over the relay; direct traffic is held until it lands), because a
  direct message overtakes a relayed one and the host counts commands. Do not make the lane
  unreliable while a snapshot still carries one-shot EVENTS (fx, notices, felled trees).
- **Testing multiplayer alone:** `pnpm app:lan [ping ms]` (after `pnpm build`) opens two small windows
  of the desktop app side by side with simulated ping, LAN only, each with a memory limit and a data
  folder of its own ([`docs/multiplayer.md`](docs/multiplayer.md) "Two windows on one machine").
  Leave a match running past two minutes: what accumulates does not show in the first one.
- **Online event log:** read [`docs/multiplayer.md`](docs/multiplayer.md) "The event log" before
  touching `server/eventLog.mjs`, a relay `this.log(...)` line or `LanLobby.report`. The deployed
  relays write every room, join, drop, crash and client report as one JSON line to stdout
  (Railway's log explorer, `@event:…`) AND into the project's private `logs` bucket, kept 30
  days (each relay sweeps its own prefix daily, `LOGS_RETENTION_DAYS`); clients report map downloads, match start/end, lost connections and uncaught errors
  during online play, but only to a relay whose `hello` says `reports: true`. Never log an
  address; a player is the name they typed and the anonymous install id.
- **Word filter:** read [`docs/multiplayer.md`](docs/multiplayer.md) "The word filter" before
  touching [`src/net/wordFilter.ts`](src/net/wordFilter.ts), `src/net/words/*.txt`, or a new door a
  player's name or a typed line comes in by. A bad name is replaced whole ("WarmTheory"), a bad
  word in a message by `@#%!`; the map's script, the AIs and a replay always hear the RAW line.
- **The map's screen:** read [`docs/multiplayer.md`](docs/multiplayer.md) "The map's screen" before
  touching [`src/jass/seatScreens.ts`](src/jass/seatScreens.ts),
  [`src/game/mapScreen.ts`](src/game/mapScreen.ts), [`src/compat/frameWire.ts`](src/compat/frameWire.ts)
  or a multiboard, leaderboard, timer-dialog, frame or text native. Only the host pumps a map's script, so it keeps each other player's copy of the
  boards and custom frames, sends them the picture and takes their clicks back. A new setter writes
  through `rt.screens.writes`, never onto the handle's object directly, or the other players never
  see it. Its camera, letterbox, fade, sound and selection calls are SENT, off one list: a new hook that is
  one player's own view or ears gets a `seat` in `SCREEN_HOOKS` (`src/rules/screenRelay.ts`), or a joined
  player is stuck with what `main()` left them. Every other row of that list (effects, lightning, a unit's
  tint) goes too, with the floating texts and the quests (`src/game/mapPicture.ts`), to whoever it was drawn
  for. Their arrow keys come back (`scrkey`); Esc on a cinematic is the HOST's alone. A LUA map runs once, as the host: what it draws because of who is watching
  (`src/compat/lua/localFlow.ts`) is withheld, since another player's panel is worse than none.
- **Start locations:** a melee map DEALS its starts out, allies next to each other (its own w3i ally
  priorities, `src/world/startPlaces.ts`), once, by whoever builds the match (Custom Game screen or
  LAN host), into the match's config (`placed`). A `?dev` boot, a headless match and a campaign
  keep the map's own, so never read a player's start off its slot number.
- **Dropped players:** read [`docs/multiplayer.md`](docs/multiplayer.md) "A player who drops"
  before touching `peer-drop`/`drop`/`seat`/`abandon`, `LanLobby.onLost` or `waitingFor` in
  `mapViewer.ts`. A CHOSEN exit (Quit, Exit Program, closing the window or tab) is a `leave` and
  is immediate; the HOST gone, quit or crashed or gone silent, is a win for who stays
  (`LanLobby.hostIsGone`, `watchHost`); a lost CONNECTION pauses everybody 10 s behind WC3's own SuspendDialog (no Drop
  button). At zero a player with no side still playing has LEFT (a 1v1 ends), while a team
  player's seat is HELD for the relay's 120 s with "X has lost connection (Time to reconnect
  87s...)", and the main menu offers "Reconnect?" off the session the client keeps. Holding and
  offering are for MELEE maps (ATR included) and Blizzard's own custom ones alone
  (`supportsReconnect`, `src/world/reconnect.ts`); elsewhere the menu says it is not supported.
- **Fog rebuild:** the per-seat vision rebuild (`sim.fog`) is the largest sub-phase of the sim
  after the world step in a team game, and `SightStamps` in [`src/sim/vision.ts`](src/sim/vision.ts)
  is why it is no longer. A sight's footprint is a fact about the TERRAIN, not about who is
  looking — every viewpoint gets the same height field and every felled tree — so the ray cast is
  cast ONCE and replayed into each viewpoint's own three layers, keyed on the UNIT (one entry per
  unit; a position key would mint a new one every 64 world units a unit walks) — and, behind that,
  on (cell, sight) in a least-recently-used layer CAPPED by cells held, because in a fight two
  thirds of all casts repeat a footprint another unit cast moments before. Invalidated by the
  tree that comes down and by the sight radius changing (day/night is a different `R`, so it
  re-keys itself). It must stay EXACT — fog gates what an AI knows and what a client may see, so a
  footprint that is even slightly wrong is a desync and a cheat at once; `tools/tests/sim-vision-cache-test.cjs`
  compares cached and uncast grids cell for cell, including across a felling, and `SightStamps.enabled`
  turns it off so the claim can be measured in a real match rather than only in a benchmark.
- **A refusal is information:** read [`docs/multiplayer.md`](docs/multiplayer.md) "What a refusal
  gives away" before refusing an order over ground or a body at a distance. While the unit is away
  it is refused only what its OWNER knows (`SimWorld.knownTo`, `siteFits(…, player)`); the truth is
  asked when it arrives. "Unable to build there." from across the map over a base in the fog was a
  free scout. So is a ROUTE bent round one: a unit's searches run over the ground its owner knows
  (`SimWorld.groundFor`, a `GroundView`), its steps over the true grid, and it is planned again when
  the building is seen. A body out of sight is not in the way either, and a tree or building that
  came down unseen still is. A new search takes `groundFor(u)`, blocker and all, never `this.grid`,
  and a body takes its cells through `SimWorld.hold`/`letGo`.
- **Terrain culling:** read [`docs/terrain-culling.md`](docs/terrain-culling.md) before touching
  [`src/render/terrainCull.ts`](src/render/terrainCull.ts) or the `ow3Runs`/`ow3DrawCells` hunks in
  the viewer patch. mdx-m3-viewer drew EVERY terrain cell every frame whatever the camera was
  looking at (12 288 instances on Echo Isles, of which **704 are visible**); the per-cell buffers
  are row-major, so the whole cull is an OFFSET into the attribute pointers and a list of
  `(first, count)` runs, one per visible cell row. It is deliberately CONSERVATIVE and tested in
  PIXELS against a control — two culled frames already differ (rain, idle clips, the fps readout),
  so the bar is "culled vs unculled differs no more than culled vs culled", and `TerrainCull.enabled`
  exists to take that measurement. On a modern GPU it is worth ~1 %: the frame is CPU-bound
  elsewhere, and this is a change for the machine with no headroom — do not quote a number off the
  dev box as though it were the point. `holdRuns` freezes the runs so you can fly out and SEE the
  cull. The fog overlay and the baked shadow layer take the same runs (the shadow mesh is
  compacted to shadowed cells, so it finds a run through its `cellStart` prefix table); the
  cliffs need per-instance bounds instead.
- **Video options:** read [`docs/video-options.md`](docs/video-options.md) before touching the Video
  panel, [`src/render/videoQuality.ts`](src/render/videoQuality.ts) or anything that wants to be
  cheaper on a weak machine. The panel is the game's own, so its shape is not ours: the labels are
  named PER ROW (there is no generic `LOW`/`HIGH` in GlobalStrings), `COLON_SHADOWS` is **"Unit
  Shadows"** and so leaves the baked `war3map.shd` layer alone, and the shipped FDF has the Spell
  Detail row commented out. Exactly ONE number in the file is the game's — particles at High run at
  0.9 × the rate an MDX author wrote, traced off the real client (`OW3_PARTICLE2_RATE`) — and every
  other rung is OURS and says so. **Model Detail** is OUR OWN levels of detail: an MDX has no LOD
  twin, so `render/modelLod.ts` simplifies each model as it loads (meshoptimizer, extra INDEX lists
  into the same vertices) and the patch picks one by instance depth. It is worth a few % of triangles,
  not draw calls, and it may never open a HOLE: a cut-out texture's coordinates go into the simplifier
  and a level keeps 90 % of its surface (five guards, docs/video-options.md). **Occlusion** is the GAME's, `UI\MiscData.txt` [Occlusion]: a prop between the
  camera and a visible unit fades to half alpha over 300 ms (`render/occlusion.ts`, the patch's
  `ow3Fade`, never the vertex colour that the fog pass rewrites); it is drawn LAST and as one
  pane, `ow3RenderFadedProps`, or its insides show). It is ON by default and forced on
  once for old stores (`occlusionOn`). Two traps: a terrain tileset is an ATLAS, so
  dropping its mips bleeds across the cells and draws a seam around every tile; and Animation
  Quality must not stride the SKELETONS, because the sim moves a unit by writing onto its instance
  and a skipped instance stops moving. **RESOLUTION is the one rung that changes how many PIXELS
  are drawn**, and so the one a weak GPU cares most about: it sizes the world's drawing buffer,
  which CSS then scales into the stage, so the camera sees the same world at every rung and the
  DOM HUD stays sharp (`GAME_WIDTH`/`GAME_HEIGHT` remain the LOGICAL frame). Every rung is NAMED
  at 16:9 and fixes the HEIGHT: the stage follows the window from 4:3 up (PAST 16:9 too, unlike
  1.30.4 — a 21:9 screen is filled and sees more map, PR #326, no option), and the buffer takes the stage's aspect or the world stretches. Measured on a fill-bound frame it halves it (6.8 → 3.1 ms at 800×450); on a
  CPU-bound one it does almost nothing, which is the whole point of who it is for. **VERTICAL SYNC** (the
  last row, ours, on by default) is a Chromium LAUNCH switch in the desktop app, so the SHELL's
  `settings.json` owns it and OK offers to RELAUNCH the game to apply it (nothing in Electron
  changes it on a running window); with it off the page caps itself
  at 300 fps (`src/render/frameCap.ts`), and in a browser tab the box is greyed.
  **RENDERER** (ours, the row ABOVE Resolution) is the same kind of launch switch: WebGL
  (default), Software (`disable-gpu` + `enable-unsafe-swiftshader` — SwiftShader FORCED) and
  Experimental (`ignore-gpu-blocklist` — the GPU Chromium refuses, e.g. a GM45 on Mesa crocus),
  kept by the shell as `"renderer"` in `settings.json`, written there by name so a player can fix
  it by hand. An Experimental launch is on TRIAL until the main menu is up (`ow3:renderer-ok`);
  one that never got there sends the next launch back to WebGL, and a failed probe under it gets
  the no-WebGL screen's Software button — the game can always be got running without the file.
  **GRAPHICS CARD** (ours, under it; `electron/graphicsCard.mjs`) is a launch switch too: which of a
  laptop's two cards draws, greyed with one. On Linux the dedicated card means drawing through
  VULKAN (the usual PRIME variables leave Chromium with no WebGL), and a card that does not reach the
  menu undoes itself. Vulkan honours GLSL precision: a vertex shader's sampler with no `highp` rounds
  bones to 16 bits and bodies jitter.
  **GAMMA** is a filter on the ROOT element (style.css), the one element CSS exempts from the
  fixed-containing-block trap, so it brightens the menus and the HUD as the hardware ramp did —
  on `#map` alone the slider looked dead on the Options screen.
  **ANTIALIASING** (ours, on by default, the third box on that row) is a WebGL CONTEXT attribute,
  so `loadMap` makes the world's context itself before the viewer asks (whose `{ alpha: false }`
  left WebGL's default — multisampled — on every machine); it lands on the next match. The
  Resolution rung is a CEILING: never more lines than the stage has device pixels. A machine on
  integrated or software graphics is asked ONCE at the main menu — remembered per CHIP NAME,
  never the raw renderer string, which carries the driver version — whether to set every video
  option to its lowest at 1280×720 (`src/ui/weakGpu.ts`) — found on an Intel HD 520 laptop that
  drew 1080p multisampled and shrank it onto a 768-line panel.
  **4:3 MENUS** (ours, off by default, sharing the Vertical Sync row) boxes the GLUE screens, the
  loading screen and the score screen to 4:3 on black, which is what 1.30.4 itself does for its
  menus on a wide screen (checked under Wine at 1920×1080); the match is untouched. `windowAspect()` reads the box, so every `widescreen()`
  correction drops to its 4:3 value by itself.
  **THERE IS NO LOW PERFORMANCE MODE** any more (issue #161): it was a checkbox that FORCED
  the costly rows at apply time, and once its one unique trick moved onto a row of its own it was
  a switch over values the rows could simply hold. What replaced it is a PRESET of ordinary
  values — `LOWEST_VIDEO` / `withLowestVideo` in `src/data/options.ts` — written by the weak-GPU
  prompt's Yes, by the `?lowperf` launch flag, and ONCE by `loadOptions` over a store that still
  says `lowPerf: true` (resolution untouched, the key dropped). Gamma, Vertical Sync and 4:3 Menus
  are not in it. A future cheaper rendering path lands as a RUNG of its own row, not as a switch
  over the panel. That row's big trick is the **shared pose cache**
  (`VideoBridge.sharedPoses`, the cache at the top of the patch's `mdx/modelinstance.js`), which
  EVERY Animation Quality rung takes (`SHARED_POSES`); a rung picks only how often a pose is
  SAMPLED (`POSE_BUCKET_MS`: High 1/240 s — finer than any display draws, so it reads as exact,
  ≤0.001 world units off the old per-instance walk — Medium 1/60, Low 1/30). Its cost does NOT
  depend on that rate: the saving is the PATH (a pose composed in instance space, the instance's
  matrix applied in the shader, so a moving unit no longer recomposes its skeleton), not
  cross-instance sharing — 300 brawling units on Bleach vs One Piece were 14.5 ms of animation a
  frame on the old walk and 5.2–5.6 ms here at every bucket from 1/144 to 1/30 s. The cache is a
  BYTE BUDGET per viewer with least-recently-used eviction (`OW3_POSE_BUDGET`, 128 MB; a pose and
  its bone texture go together, never one asked for in the last 16 frames) — it was a count and a
  clear-everything that only ever cleared once, and leaked 2.4 GB and 138,669 textures in twenty
  minutes of Test of Balance. A CORPSE past its fall and a LOOPING effect model are STEADY clips
  (`steadyPose`, `ow3PoseMs`: 15 and 30 Hz on every rung, the frame snapped to the step so copies
  share it, the last frame exact). What makes LOW
  cheaper is a DISTANCE LOD: past 0.35 × the camera distance from its focus a unit refreshes its
  pose at 15 Hz of its own clock and wears the last one between (`POSE_LOD_MS`/`aimPoseLod`,
  `ow3LodSkip`) — possible only on this path, where the instance matrix in the shader carries the
  position; its world-acting nodes are still composed every frame, and it never goes on wearing a
  pose the cache let go (`pose.dead`). Originally:
  profiled, the MDX NODE WALK is ~41% of all CPU and the DRAWING is ~7%, so a second renderer is
  aimed at the wrong number — and 317 visible instances were found holding **60** distinct
  `(model, sequence, 1/30 s)` poses, so the pose is sampled once and replayed (SightStamps'
  lesson in a second place). What is shared is the LOCAL pose, never the bone matrices, which
  are WORLD space here. The trap that makes or breaks it: **`forced` means two different
  things** — a sequence change (rewrite every local) and a MOVE (recompose every world matrix,
  tracks untouched) — and since the units worth sharing are the ones that are moving, folding
  them into one flag means nothing ever shares (`ow3PoseReset` is the first kind). The SECOND
  half is the shared **SKELETON**, and it is where the big number is: a root bone's parent is
  the INSTANCE, so hanging it off an identity (`ow3LocalPose`) composes the pose in instance
  space, a whole bucket then shares ONE bone texture, and the vertex shader multiplies each
  body's own matrix back in (`u_instance`). **2.1× on a mixed human army, 3.1× where every model
  qualifies**, 259 units at 6× CPU throttle. Three things stay the instance's and are composed
  for it: the nodes that act on the WORLD (emitters, event objects, attached models — placed only
  when something reads them, the list kept against `ow3Hangs` because a buff model is PARENTED to a
  bone at runtime), the click ray's collision shapes (`src/render/modelCollision.ts`), and its own
  CROSS-FADE (`ow3FadeSkeleton`: the pose it fades into is the bucket's, only the mix is its own;
  a fade used to leave the path, one body in six in a fight, and keeping it on took a 500-unit
  fight from 36.7 to 54.6 fps). A
  BILLBOARDED node cannot be IN a shared pose — it faces the camera through the instance's own
  rotation, and putting it there drew a white halo around every Footman's shield — so those
  SUBTREES are redone per instance (`ow3RedoNodes`, in instance space like the rest: six of
  a Footman's 57 nodes, worth 16–29% of the frame against shutting those 21-of-69 models out).
  A node with its OWN CLOCK (a global-sequence TRS track, sampled on the instance's `counter`) is
  redone the same way — it used to shut its whole model out, which was the Knight's 214 nodes for
  three leaf attachments and 80% of all skeleton work in a 287-unit scene — and only
  `dontInherit*` still disqualifies a model. **Verify a change here NUMERICALLY,
  never in pixels** — two frames of a living match differ by 6% of their pixels on their own, and
  the bugs this path had were invisible in a screenshot: `render-pose-kernel-test.cjs` compares
  `instance.worldMatrix × local[i]` against the walk's `nodes[i].worldMatrix` through every clip
  and fade (they agree to ≤0.0002 world units). The standing trap is that a skeleton is in NODE
  order while `sortedNodes` is in HIERARCHY order. The `forced` insight looks like it should pay at FULL quality too —
  a moving unit re-samples every channel of every node, including the ones its clip is silent
  about — and that was built, proved EXACT (bit-for-bit across 19 models) and **taken back out**,
  because interleaved it is worth nothing and the sign flips between runs: a silent node's sample
  is a miss or a constant, and the instances a move forces are the UNITS, whose clips animate most
  of their skeleton. See docs/video-options.md before reaching for it again.
- **Drawing a crowd:** read [`docs/video-options.md`](docs/video-options.md) "Drawing a crowd"
  before touching `mdx/ow3crowd.js` (the viewer patch), `BatchGroup.render` or the draw order in
  `mapViewer.ts`. On a desktop every body in view goes out in one instanced draw per part of a
  model: all the skeletons in one float texture, matrix/colour/uv per instance. Two rules keep the
  picture: a layer blended over its own solid one (`ow3IsSkin`, the team colour under every unit)
  is drawn at the HEAD of the translucent pass, after the selection rings; and anything drawn alone
  still uses the crowd's program, because a layer over a layer passes on an EQUAL depth. A new
  per-instance look is a field of the record (`RECORD`), never a uniform.
  `ow3Flags.nocrowd` is the control; `render-crowd-test.cjs` compares every draw's inputs.
  A body in the middle of a clip sends no bones at all: its clip is a texture on the card, composed
  once (`mdx/ow3clips.js`, "Clips on the graphics card" there; `ow3Flags.noclips`). So
  `ow3SharedBones` is often null: ask an instance where a bone is with `ow3BonesAt(i)`.
  With more than 50 units on screen (`BLEND_CROWD`) only heroes blend from clip to clip.
- **No WebGL:** a GPU Chromium will not use leaves the page with NO WebGL at all since Chromium
  139 — no quiet SwiftShader fallback — so an old machine (the report was a ThinkPad T500's GM45)
  got a menu with no 3D and a black match. `probeWebgl` ([`src/render/webglSupport.ts`](src/render/webglSupport.ts))
  asks once at boot for what mdx-m3-viewer throws without (WebGL **1**, `OES_texture_float`,
  `ANGLE_instanced_arrays`, vertex texture fetch — WebGL 2 is not needed, a match was played
  with it off) and [`src/ui/noWebgl.ts`](src/ui/noWebgl.ts) replaces every boot when it fails:
  in the desktop app it writes a GPU report to `.logs/` and offers to relaunch on the shell's
  Software renderer (Options → Video → Renderer; `docs/video-options.md` "Renderer"). Reproduce
  with Chrome's `--disable-3d-apis`, or the desktop app headless with `--ozone-platform=headless
  --disable-gpu` and a scratch `XDG_CONFIG_HOME`.
- **Windows:** read [`docs/windows.md`](docs/windows.md) before touching the NSIS include
  ([`packaging/windows-installer.nsh`](packaging/windows-installer.nsh)), the `win`/`nsis` build
  blocks or [`electron/locate.mjs`](electron/locate.mjs). ONE installer carries the 64- and the
  32-bit app, which is why the Windows build is pinned to **Electron 43** (`-c.electronVersion`
  in `dist:win`/`release:win`) — 44 publishes no `win32-ia32`. The installer does NOT ask for
  Warcraft III (it installs into its own `Program Files\OpenWar3`; the app finds or asks for the
  game at first launch, so a player with no copy can still install and download one), and
  electron-builder's uninstaller is `RMDir /r $INSTDIR`, so the uninstaller refuses a folder that
  is a Warcraft III install (`customRemoveFiles`) — never remove that guard.
- **Android:** read [`docs/android.md`](docs/android.md) before touching [`android/`](android/),
  [`src/platform/android.ts`](src/platform/android.ts), [`src/ui/touchControls.ts`](src/ui/touchControls.ts)
  or `tools/release-android.mjs`. The Android app is a Capacitor WebView around the same `dist/`,
  and a SECOND implementation of `window.ow3native` — the install through the Storage Access
  Framework served at `https://localhost/_ow3install/…` (the desktop's two routes and `Range` reads),
  our files in the app's private storage, a GitHub-release APK updater. A bridge member with no
  Android meaning is LEFT OUT, never stubbed to lie. Touch gestures are MOUSE gestures replayed
  through the gamepad's drawn cursor, timed off the touches' own `timeStamp`s (a timer raced the
  lift and turned double taps into holds). Every APK must be signed by THE key, for ever — and
  that key exists only in the repository's Actions secrets, so **every release's APK is built by
  the `Android release` workflow** (`.github/workflows/android-release.yml`), never on a
  developer's machine: it fires when the release is PUBLISHED. Cutting a release is not finished
  until that run is green and `OpenWar3-<version>-android.apk` is on the release
  (`gh run list --workflow android-release.yml`; if it never started, `gh workflow run
  android-release.yml -f tag=vX.Y.Z`) — without it Android players never hear of the update.
- **macOS:** read [`docs/macos.md`](docs/macos.md) before touching the `mac` build block,
  [`packaging/entitlements.mac.plist`](packaging/entitlements.mac.plist),
  [`electron/macUpdates.mjs`](electron/macUpdates.mjs) or the macOS release workflow
  (`.github/workflows/macos-release.yml`). ONE universal DMG (Apple Silicon + Intel), signed AD
  HOC and not notarized — so it cannot update itself (Squirrel.Mac needs a stable signature):
  the shell reads the latest release off GitHub and the game's update question opens the DMG
  in the browser. The hardened runtime is on even ad hoc, so the microphone needs the
  `device.audio-input` entitlement or Voice Control and voice chat fail without a prompt. The
  Mac gets an app + Edit menu (Cmd+Q, copy/paste) where the other platforms get none, and
  closing the window QUITS, as everywhere, so a host's relay goes with it. The DMG is built by
  the workflow when a release is PUBLISHED; check it landed (`gh run list --workflow
  macos-release.yml`), as for the APK.
- **Linux and Wayland:** read [`docs/linux.md`](docs/linux.md) "A Wayland session plays through
  X11" before touching [`electron/linuxDisplay.mjs`](electron/linuxDisplay.mjs). A launch that
  Chromium put on Wayland starts itself again with `--ozone-platform=x11`, or the screen's edges
  do not scroll reliably (Hyprland). It must be a real argument: `appendSwitch` is too late.
  `"displayBackend": "wayland"` in `settings.json` opts out.
- **Linux 32-bit:** read [`docs/linux.md`](docs/linux.md) before touching `electron/legacy/`,
  `tools/build-legacy-main.mjs` or the `linux32` scripts. Electron stopped publishing
  `linux-ia32` after **18.3.15**, so the i386 AppImage is that Electron (Chromium 100, Node 16)
  running the SAME shell: `electron/legacy/compat.mjs` fills the gaps in front of `main.mjs`
  (`protocol.handle`, `Response`, `Readable.toWeb`, `crypto`) and both are bundled to a CommonJS
  `electron/main-legacy.cjs`, because an ES-module main script needs Electron 28. The updater
  needs nothing: a 32-bit process asks for `latest-linux-ia32.yml`, which is what electron-builder
  writes for that build. One trap is NOT an API: Chromium 100 leaves 1–1.6 GB of Oilpan garbage
  through the menu load, which a 32-bit process dies of, so the legacy shell requests a collection
  on growth (`HeapProfiler.collectGarbage` over `webContents.debugger`).
- **Layout:** sim in `src/sim/` (world, pathing, `spells.ts`), game glue in `src/game/rts.ts`, rendering + command card
  in `src/render/mapViewer.ts`, HUD DOM in `src/ui/hud.ts`, data tables in `src/data/` (units, techtree, `abilities.ts`),
  audio in `src/audio/`, styles in `src/style.css`.
- **Changelog:** the main menu's version line opens [`src/ui/changelogDialog.ts`](src/ui/changelogDialog.ts), which draws
  GitHub's own release notes (`src/data/releaseNotes.ts`), so what a release says there is what a player reads: keep to
  headings, bullets, bold and links, the markdown it knows. "Star on GitHub" is there whatever else failed. Its
  frames are ours (`src/overrides/ui/Changelog.fdf`), on the Battle.net dialogue box.
- **Flyers over trees:** a flyer rises by the tree's own `flyH` as it comes up to it
  ([`src/render/flyOver.ts`](src/render/flyOver.ts)). It is the PICTURE's height alone, so whatever is drawn at a flyer
  (bar, ring, missile, bolt) asks for the same rise.
- **UI kit:** [`packages/ui`](packages/ui/README.md) (`@openwar3/ui`) is the glue-screen look drawn from scratch
  (glue button, Human panel, tooltip, heading, loading bar) that BOTH the landing page (`web/`, React binding) and the
  game's load gate (`src/ui/gate.ts`, DOM binding) are built from, because that screen runs before any FrameDef can be
  read. Classes are `ow3-*` and it sets no `cursor`. `web/` takes it as a hard-linked `file:` dependency: after ADDING
  a file to the kit, run `pnpm install` in `web/`.
- **4:3 screens:** read [`src/ui/widescreen.ts`](src/ui/widescreen.ts) before tuning any glue
  chrome, button width or `nudgeX` by eye. Every glue FDF and its 3D chrome is AUTHORED at 4:3,
  and the corrections that fill a wider screen (`panelStretchX`/`leftStretchX`/`logoStretchX`,
  `buttonWidthScale`, the map-info nudges) were measured at 16:9 — a 4:3 screen has none of that
  extra width, so each is stated at 16:9 and blended back to the file's own value through
  `widescreen()`. Applied flat, the right-hand chrome ran over the left-hand panel (issue #151).
  The match stage (`ui/stage.ts`) likewise takes the window's aspect from 4:3 up (an ultrawide one is filled), and a
  window narrower than 4:3 boxes the menus as well as the match.
- **Editions:** read [`docs/editions.md`](docs/editions.md) before touching
  [`src/data/edition.ts`](src/data/edition.ts), [`src/vfs/edition.ts`](src/vfs/edition.ts), a
  `_V0`/`_V1` war3skins key, or a constant the two games disagree on. The main menu's
  `EditionButton` (beside Single Player, wearing the emblem of the edition it goes TO) switches
  Reign of Chaos ↔ The Frozen Throne through black. Nearly all of RoC is DATA already in the
  install: its object tables are a data set at `Melee_V0\<same path>`, laid over the live paths
  by `EditionDataSource` at the install door and asked at EVERY lookup (so a cache that outlives
  a switch must drop itself on `onEditionChange`). **The data set is a 2×2, not a pair**
  (`dataSetFolder()`): the version is the edition and the WORD is the MAP KIND, so a melee map
  reads the live tables or `Melee_V0\` and everything else — a campaign chapter, a scenario, a
  custom map — reads `Custom_V1\` or `Custom_V0\`. Melee carries the balance patches 1.29+
  made and custom is frozen where each game shipped, which is the whole of why a Grunt has
  **680** hit points in Scourge of Lordaeron and 700 in a melee game (70 units differ in hit
  points between the expansion's two sets alone). The kind is the w3i melee flag, set by
  `startGame` before a table is parsed and put back to melee by `exitToMenu`; its glue art, music and campaign file are the
  `_V0` twins of versioned war3skins keys (`skinVersionSuffix()`, never a literal `_V1`); and
  `VersionGet()` answers the switch so Blizzard.j picks 750/200 and a three-hero roll itself.
  Two things are NOT data and are restated: the `MiscGame.txt` rows (`MISC_GAME_V0` for Reign
  of Chaos's copy, `MISC_GAME_CUSTOM` for a CUSTOM map's — the same 2×2, for the one file a
  compiled-in literal puts out of the overlay's reach; both checked by `pnpm data:verify`, which
  also asserts that no row it leaves out quietly differs. Read them through
  `damageTable()`/`miscGame()`, never `MISC_GAME` directly) and the engine's food ceiling (90).
  **How much the switch moves is why it is tested:** 232 of the 468 units the two games share
  change ARMOUR CLASS (a Footman is Medium on RoC and Heavy on TFT, a Raider Light/0 against
  Medium/1), and the damage table they are graded by changes with them — read the wrong set and
  nothing breaks, every fight is just balanced for the other game
  (`tools/tests/sim-edition-data-test.cjs` pins the overlay, the rows and the multipliers together).
  A RoC client lists only `.w3m` maps and only RoC LAN rooms (`RoomInfo.edition`), and both
  melee AIs drop rows the edition's tech tree lacks rather than naming TFT ids. The CLASSIC
  computer on RoC plays RoC's OWN `Melee_V0\Scripts\*.ai` (a different strategy
  — food pools, supply-gated tech, waves that wait for heroes; docs/melee-ai.md "RoC's own
  scripts"), never the expansion's files with the missing units taken out.
- **Patches after 1.30.4:** read [`docs/patches.md`](docs/patches.md) before touching
  [`src/patches/`](src/patches/README.md), [`src/vfs/patch.ts`](src/vfs/patch.ts) or
  `tools/patch-*`. Every balance release Blizzard shipped after our 1.30.4 data (1.31.0 → 2.0.4)
  is one JSON file of OUR OWN in `src/patches/data/`, in the game's terms (file, row id, column,
  value), and `PatchDataSource` rewrites those tables UNDER the edition overlay — so only The
  Frozen Throne's LIVE MELEE tables move (Blizzard never rebalanced a custom set or RoC after
  1.30) and every reader gets the patched game without knowing. `MISC_GAME` is compiled in, so
  `miscGame()` asks the chain for its rows. The game is ALWAYS on the latest release;
  `setPatchLevel()` (`?dev&patch=1.32.10`) rolls back for developers only. No Blizzard text in a
  patch — a tooltip number is fixed with a `{"replace": …}` made in the player's own file, and a
  new object's words are ours; our own icons for new objects live in `src/patches/art/`
  (`node tools/patch-art.mjs`). **The Forsaken Paladin (3.0.0) does not exist** (`DENIED_IDS`).
  `pnpm patches:check` proves a release applies; `node tools/patch-audit.mjs` proves every
  release's VALUES against real builds' tables — Blizzard's CDN keeps only the live build (every
  1.30–2.0.4 config is a 404), so the intermediate CHECKPOINTS are community copies pinned by
  commit in `tools/patch-checkpoints.mjs` (1.31.1 … 2.0.4; none exists for 1.35/1.36). Where the
  notes and the tables disagree, the tables win.
- **Icons:** read [`docs/icons.md`](docs/icons.md) before touching
  [`src/vfs/derivedArt.ts`](src/vfs/derivedArt.ts), `blpIcon` or an ability's `Art`. An icon is
  the install's, then our own drawn art (`src/patches/art/`), then DERIVED at mount — a missing
  `PASBTN<X>` is `BTN<X>` with its 4-pixel bevel blacked and the next eight rings shaded (a
  measured curve; 3/255 from the real ones), a missing `DISPASBTN<X>` IS `DISBTN<X>` — and last
  a flat fuchsia square, (255, 0, 255), drawn rather than an empty slot. An `Art` may list one icon per LEVEL
  (`iconAt`), which `rlev` upgrade effects advance.
- **Shop cards:** of two buttons that want one cell, the one that was there FIRST keeps it — a shop's
  own ability before any ware, a script's wares in the order it stocked them; the loser takes the
  next free cell AFTER the one it asked for (`freeSlotFrom`, units and items alike). A script's
  stock count is capped at its max and restocks at the ware's own interval
  ([`src/data/shopSlots.ts`](src/data/shopSlots.ts), read off the real client).
- **Minimap markers:** a MELEE match (the w3i flag, or a script that runs the whole melee init)
  wears our own house letters, gold ball and camp discs
  ([`src/ui/minimapMarkers.ts`](src/ui/minimapMarkers.ts), the developer's pick); any other map
  keeps the game's art, and on a melee one the MAP's still wins: its file at the stock path, or
  its script's icon on the spot. SVG source, rasterised once per size, on a layer of its own
  that repaints only when a marker changes.
- **Camera:** read [`docs/camera.md`](docs/camera.md) before touching `GAME_FOV`, the zoom constants, or a map's
  camera. The FOV *field* the data carries (70) is **not** the angle the game renders with (**45°**, measured off
  the real client) — conflate them and every distance changes meaning and every map camera breaks.
- **Spell FX:** read [`docs/spell-fx.md`](docs/spell-fx.md) before adding or debugging a spell's art. WC3 has
  FIVE presentation mechanisms (effect models, buff art, **lightning ribbons**, ubersplats, sound), and two of
  them play no model at all — a Chain Lightning or a Drain has no `Targetart` to find, and a buff's art lives on
  the BUFF row rather than on the ability. Reaching for the wrong one is the standard "this spell has no art" bug.
  A CARRIER (Cyclone's `[Bcyc]`, Impale's `[BUim]`, the Tornado's `[Btsp]`: an `Effectart` with a `sprite,first` attach) is buff art the other way round —
  it stands on the ground and the holder's MODEL rides its `Sprite First Ref`, while the unit, its pathing and
  its click volumes stay put (`RtsController.setRide`); its landing is timed to the buff's clock
  (`CARRIER_CLIPS`: Cyclone pre-rolls its Death clip, Impale plays its one Birth clip at the rate of Air Time).
- **Lighting & shadows:** read [`docs/lighting.md`](docs/lighting.md) before adding anything light- or
  shadow-shaped. **The real client is Direct3D FIXED-FUNCTION** and Wine can log it: per-vertex
  light, 1/(1+0.0005·d²), no base ambient, linear fog, additive drawn unfogged. Every glue screen is on
  that path (`scene.ffp`), and a campaign's fog is its own `BackgroundFog*` exactly; a match is not on it
  yet. Before fitting any look by eye, TRACE the screen instead (the recipe is in that doc). WC3 has **no real-time shadows** — a shadow is a blob decal, a baked `war3map.shd` mask
  (16 bytes per terrain CELL, 0-or-255, no header), or nothing — and the glue screens are lit by the
  models' OWN `LITE` omni lights, sized for a diorama the camera sits 340 units from. It also has the
  trap that costs an hour: after editing the mdx-m3-viewer patch, restart the dev server and delete
  `node_modules/.vite`, or Vite keeps serving the pre-patch bundle and your shader change does nothing.
  A CLIFF or RAMP tile has no ground, so it belongs to the cliff shader alone: the fog veil and the
  `war3map.shd` layer skip it (their ground-grid plane sliced the rock — the dark ramp rectangles
  and black cliff wedges), the ground lights from the RAW ground height (never the cliff layers),
  and a cliff vertex where the mesh meets the grass takes the grass's normal.
- **Water, shoreline and the fog's fade:** read the last two sections of [`docs/lighting.md`](docs/lighting.md)
  before touching `render/shoreline.ts`, `advanceWater` or `FogOverlay.fade`. One water frame covers
  `Water.slk`'s `cells` (2) terrain cells, the coast's foam is particle-only models the engine lays
  itself (no map places them), and the fog is drawn EASED toward a vision map that stays hard.
- **Night elf:** read [`docs/night-elf.md`](docs/night-elf.md) before touching the Wisp, the
  Ancients, the Entangled Gold Mine or the Moon Well. The whole race plays a different economic
  game and almost none of it is a tuning value: a Wisp is CONSUMED by an Ancient (UnitBalance
  `type` = "Ancient") and released by a Moon Well, its lumber is credited in the tree with no
  round trip at all, gold is a crew of five sitting inside a building rather than a queue, and
  an Ancient is the one building in the game that picks up its own stamped footprint and walks.
- **Undead:** read [`docs/undead.md`](docs/undead.md) before touching blight, the Acolyte, the
  Haunted Gold Mine or any undead structure's placement. Blight is TERRAIN — one grid the
  buildings paint (`Abgs`/`Abgl` grow, `Abds`/`Abdl` on every OTHER race's buildings scrub, all
  four the same row shape with one `Creates Blight` boolean between them) — and it OUTLIVES what
  grew it. `UnitBalance.requirePlace` = "blighted" is the whole placement rule and names exactly
  the eleven structures that need it. An Acolyte summons and WALKS AWAY (the building keeps its
  own clock), never carries gold, and kneels in a `Abgm` 200-unit ring around a Haunted Gold
  Mine — whose crew of five is paid where the gold is dug.
- **Measured footage:** [`docs/everything-about.md`](docs/everything-about.md) indexes the 29
  "Everything about …" videos (the live client, one mechanic each, results on boards) and lists the
  rules of ours they replaced and what they leave open. Read it before changing a rule whose comment
  cites one.
- **Illusions:** read [`docs/illusions.md`](docs/illusions.md) before touching Mirror Image (`AOmi`), the Wand of
  Illusion (`AIil`), or anything that copies a unit. An illusion's whole point is that the ENEMY can't tell it from
  the original, so every tell (blue wash, summon timer, portrait) is gated on the LOCAL viewpoint, and its
  no-damage rule is enforced at the blow — not by editing what it shows.
- **Items:** read [`docs/items.md`](docs/items.md) before touching an item, an item ability, or
  anything in `useItem`/`applyPowerup`/`itemBonuses`. An item's behaviour is NOT in the item —
  it is an ability id in `abilList`, and that row has the same fields a hero spell's does, so it
  is dispatched on its base `code` like one. Three doors (pressed, picked up, carried) share ONE
  dispatcher, because the game ships the same ability both ways round: `AIha` is the Scroll of
  Healing AND the three Runes of Healing. Who an effect reaches comes off its own `Area1` — a
  Scroll of Regeneration is an AREA, a Healing Salve is a UNIT and a Clarity Potion is the
  drinker, all three under one code — while the AIMING is not in the tables at all and has to be
  read out of the item's Ubertip. And a CARRIED ability is an ability: the Talisman of Evasion's
  row IS the Demon Hunter's Evasion, so the inventory has to be visible to `passiveLevelData`
  and to `applyAuras` or fourteen aura items broadcast to nobody. The COOLDOWN is two fields and
  neither is a number of seconds: `cooldownID` names the GROUP that goes down together (a NAME,
  not an ability — four of the stock groups match no ability row, so the duration is always the
  pressed ability's own `Cool1`), and `ignoreCD` says the press costs no cooldown at all. The
  clock belongs to the HERO and outlives the bottle (`SimUnit.itemCooldowns`), which is what
  makes a potion bought mid-cooldown arrive on cooldown and one handed to another hero ready.
  A PRESS IS A CAST (`pressItem`): it raises the `SPELL_*` events, costs the row's mana and HOLDS a
  channel — a custom map's items are triggers on SPELL_EFFECT and nothing else.
  An **UNDROPPABLE** item ("cannot be removed from a Hero's inventory once it has been picked
  up" — `UI\TriggerStrings.txt`'s own words beside `SetItemDroppableBJ`) is refused at all FOUR
  doors and not only the drop button: dropping it, handing it over, selling it, and a NON-hero
  carrier dying with it. It is a per-ITEM flag (`SetItemDroppable`, keyed on the entity id) laid
  over the type's own `droppable` column, which exactly one stock item — `soul` — has clear.
  To settle what an item does, MEASURE it: [`tools/items-lab/`](tools/items-lab/README.md) builds a
  map that plays every item on the original client and in ours and compares the two; its "What it
  showed" is the list of rules read there (the Amulet of Spell Shield is a clock on the HERO, the
  LOWEST orb slot wins, a pouring potion ends at any attack but only at a spell of 20 or more).
  An ABILITY has the same: [`tools/abilities-lab/`](tools/abilities-lab/README.md), 2039 scenes on the
  engine both share ([`tools/scene-lab/`](tools/scene-lab/README.md)). Read its "What it showed" before
  changing a cast's order of events, whom a spell takes, what ends a channel or what a summon is.
- **Who an ability may be aimed at** has ONE door: `SimWorld.targetError`. It reads the row's
  `targs1` (`src/sim/targeting.ts`: kind + allegiance) and then
  [`TARGET_RULES`](src/sim/targetRules.ts) — the rules no flag list can state (a mana pool, an
  Undead classification, summon or not, a creep level cap), keyed on the base `code`, each with
  the game's own [Errors] line. A spell button, an item, an autocast, a computer and a script's
  order all pass through it, so a new refusal is a RULE there, never an `if (code === …)` in one
  caller (that is how Control Magic's "summons only" held for the Gloves and not the Spell
  Breaker). A row that names no KIND word restricts no kind: `[Aste] targs1 = notself` admits a
  building, and what keeps the Wand of Mana Stealing off an Arcane Vault is its mana rule — a
  Moon Well, which has a pool, stays legal.
  What a bounce, a wave, a ring or an aura REACHES is the same kind test (`targsKindError`), and a
  WARD is a kind of its own there: only a row that says `ward` (or names no kind, like Blizzard)
  touches one, so Chain Lightning leaps over it (`tools/tests/sim-ward-targets-test.cjs`).
- **An order given while a spell is being cast is KEPT** (`SimWorld.keepCast` for a spell or an item,
  `keepOrder` for every other command; the developer's request, and NOT the original's rule, where any
  order ends a wind-up unpaid). A PLAYER's order given in a wind-up (Cast Point + the row's Casting
  Time, where that column is one), or while the caster is in range and only turning, waits as a `held`
  queue entry and starts when the caster is free: the instant a one-shot spell goes off, or at a
  channel's END. Spells keep their place; of the other orders the newest wins. **Stop** alone calls the
  cast off and forgets the lot. A caster still WALKING into range is re-tasked at once, and one whose
  target gets away lets the spell go for the order that waits. It comes before auto-acquire (a map may
  stop the channel itself between ticks). SHIFT queues every press behind the orders before it, a
  no-target spell's and an item's too (`castNoTarget(code, queued)`, `useitem`'s `queued`): a new kind of
  press takes the flag from its click and its key. Once a channel is RUNNING an order still breaks it; a
  computer's order is refused in a wind-up and a script's breaks it, as before. A new kind of order
  goes through `keepOrder` in `Authority.applyOrder` (`tools/tests/sim-cast-hold-test.cjs`).
- **Orb effects:** read [`docs/orbs.md`](docs/orbs.md) before touching any ATTACK MODIFIER — the orb items, the
  arrow abilities (Searing/Cold/Black/Incinerate), Slow Poison, Envenomed Spears, Feedback, Frost Attack or the
  Mask of Death. They are ONE family under one rule — only **one** orb effect may ride a blow, by a fixed priority
  ladder — so adding one in isolation is always wrong. Two things it does NOT gate: the flat damage bonus (a
  carried stat, it stacks) and the air attack (`DataE` = "Enabled Attack Index", waking the hero's dormant second
  weapon). And an orb's `Targetart` is not a hit effect: it is the LOOPING model worn on the carrier's weapon bone.
- **Turning:** read [`docs/turning.md`](docs/turning.md) before touching a facing, `turnRate`,
  `propWin` or `SetUnitFacing`. A unit has TWO facings: `facing` is where it is AIMED (turn rate,
  no ceiling; walks, swings and casts wait on it) and `bodyFacing` is what is DRAWN and what
  `GetUnitFacing` answers (the `orientInterp` curves in [`src/sim/orient.ts`](src/sim/orient.ts),
  measured frame by frame off the real client). Never gate a rule on the body. A walker also LEANS with its slope
  (`render/slopeLean.ts`, the row's `maxPitch`/`maxRoll`), so read a facing off a model with `quatToZ` alone. That doc also has
  the recipe for running the real 1.30.4 client silently to measure anything a trigger can log.
- **Surrounds & body-blocking:** read [`docs/surrounds.md`](docs/surrounds.md) before touching
  `issueFollow`/`tickFollow`, `bodyBlocks` or a Stop. A Move on a unit is a FOLLOW that stops within
  `FollowRange` (300); every press walks it further in for `FOLLOW_PUSH`, so SPAMMING Move is what
  packs a ring (four in a + hold a unit, an X does not), and a body planted in a walker's way
  HOLDS it for `BODY_BLOCK_TIME` — your own as much as an enemy's, never ask the owner. Those two times are read off footage, not game data.
- **Artillery:** read [`docs/artillery.md`](docs/artillery.md) before touching a siege weapon,
  `applyAreaSplash`, `minRange` or anything that sets a missile's height. A shell flies at the
  GROUND and can be walked out from under; its height is the weapon's `Missilearc` (a FRACTION of
  the distance thrown — 0.35 on a Mortar Team, 0.05 on the Glaive Thrower — computed in ONE place,
  `src/sim/missile.ts`, for every missile the sim flies — attacks off the unit's slot, spells
  off the ABILITY row's own `Missilearc` — and for a client's display copy). The
  burst's `splashTargs` is also its ALLEGIANCE, and the siege rows name none, so a shell hits the
  thrower's own army ("Mortar Teams will damage your own units", Liquipedia); what it kills
  SPLATTERS (no corpse). `minRange` is a dead zone, never a retreat: ORDERED at a target inside it,
  a gun walks AT it, shells whoever else it can hit on the way, and lets the order go where the
  ground ends; only a ranged slot has one. Attack Ground (`attackground`, [CmdAttackGround] 3,1/G) fires at a spot
  until the order is replaced.
- **Campaigns:** read [`docs/campaigns.md`](docs/campaigns.md) before touching the campaign screen, its data, or the
  chapter-start path. The whole campaign is ONE text file (`UI\CampaignStrings_exp.txt`) that documents itself, and
  three of its rows break the obvious parse (a comma inside quotes, a fourth field, a "mission" that is a `.mdl`).
  The screen is also the one glue screen with **no panel chrome** — the campaign's 3D backdrop is the screen.
  A chapter ENDS through a different native from a melee match: `CustomVictoryOkBJ` (the Continue
  button) branches on `bj_changeLevelMapName`, so a melee map leaves through `EndGame` and a
  chapter through **`ChangeLevel`**, whose whole job is to play the map the chapter's own
  `SetNextLevelBJ` named. Answering it with a no-op is why Continue did nothing.
  What a hero CARRIES between chapters is the GAME CACHE (`StoreUnit`/`RestoreUnit`), and a
  cache belongs to a PROFILE — common.j's own words, "stored in the current campaign profile
  dir" — so two players on one install have two campaigns with their own levels and belts
  ([`src/data/gameCache.ts`](src/data/gameCache.ts), one blob per profile so profiles.ts's
  exact-key sweeps keep working). Nothing states which fields travel, so the list is read off
  what the campaign DOES: hero progress, the inventory slot for slot (proved by the TFT stash —
  a throwaway body stored for nothing BUT its items) and the tome gains as a DELTA; NOT hit
  points (a restored unit arrives whole) and NOT the level-up nova (`applyStoredUnit` writes the
  level down rather than levelling up to it — attributes are DERIVED from the level anyway).
  A miss is a supported answer: every chapter has a "create a default hero" branch behind it.
  A CUSTOM campaign (`Campaigns\*.w3n`, [`src/data/customCampaigns.ts`](src/data/customCampaigns.ts))
  is ONE archive holding its chapters, its imports and campaign-wide object data: it is laid
  UNDER the running chapter (`MpqDataSource.fallback`, `activeCampaign()`), because a chapter
  names `war3campImported\…` and its next level as its own files, and which chapters show is the
  w3f's flag plus `SetCustomCampaignButtonVisible`, kept per profile — never progress.
  Losing has its own pair: **`RestartGame`** replays the same map carrying the LIVE difficulty
  (Reduce Difficulty is that button with one `SetGameDifficulty` in front of it), and
  **`GetDefaultDifficulty`** is the one the match STARTED on — left unimplemented it answered
  index 0, so every Continue quietly dropped the campaign to Easy.
- **Loading screens:** read [`docs/loading-screens.md`](docs/loading-screens.md) before touching `Loading.fdf`, the
  `[LoadingScreens]` table, or the start-of-match path. The w3i field that picks a map's screen is the one the
  parsers call **`campaignBackground`** (the int AFTER the subtitle is not a screen at all), the art is flat 2D in
  the FDF's own 0.8×0.6 box rather than a 3D scene, and the load bar **fills itself** — its clip animates empty→full
  and progress is just where you park the playhead. It is also the one screen laid out **stretched** rather than
  height-scaled (it is a picture with things printed on it) and the one that must live OUTSIDE `#ui`, which a match
  re-boxes to the 16:9 game frame while the bar is still moving.
- **Hotkeys:** read [`docs/hotkeys.md`](docs/hotkeys.md) before touching
  [`src/data/hotkeys.ts`](src/data/hotkeys.ts), [`src/data/customKeys.ts`](src/data/customKeys.ts)
  or the HUD's key handler. Options → Gameplay → "Hotkeys:" has THREE rungs and only two of them
  are implementations: **Grid** is a KEYBOARD scheme (the key is the button's PLACE on the 4×3
  card — QWER/ASDF/ZXCV, with the pockets on T/Y·G/H·B/N — so it is read off `e.code`, never
  `.key`), while **Custom** is a DATA overlay (the player's `CustomKeys.txt` rewrites the
  `Hotkey`/`Tip`/`Buttonpos` columns at the SLK boundary and the card then finds the letter
  exactly as Legacy does — which is why `gridHotkeys()` answers FALSE for it and the key handler
  never mentions it). `CustomKeys.txt` documents itself in the install (`CustomKeyInfo.txt`,
  `CustomKeysSample.txt`) and may set **eleven** fields and no others — it may rebind and
  re-word, never change the game. It is a LOOSE file beside the exe, so it rides on
  `PickedInstall.customKeys` and is handed over by `loadProfile`, the one function all three
  install doors pass through. Three silent traps: mdx-m3-viewer's `IniFile` splits on `\r\n`
  ALONE and this is the one game file a player writes; the two sides never agree on CASE
  (`[cmdrally]` against `CmdRally`), so the overlay walks the TARGET's rows and a row is
  overridden, never invented; and `Hotkey=` is sometimes a NUMBER (`[CmdCancel] Hotkey=27` is
  VK_ESCAPE, "2" if you read it as a letter). The engine's own buttons have no object row, so
  theirs land in `Units\CommandStrings.txt` — which is why the letters are no longer retyped at
  `cmdSection`'s call sites. The Custom rung has an EDITOR (issue #156, the icon button beside the
  pulldown): its cards are READ out of the tables (`data/hotkeyCatalog.ts`), it edits the player's
  file IN PLACE and takes a value set back to the game's own out of it (`data/customKeysDoc.ts` —
  never regenerate the file); its General tab's keys (heroes, camera, pockets, panels, what Shift/Ctrl/Alt
  do) are ours (`data/generalBinds.ts`), and `ui/generalKeyInput.ts` rewrites a press of one into the
  game's own key before any handler, so a handler only ever knows the stock key. Tooltips are not editable and re-gild themselves, and Save goes back
  through the install door's own writer (`PickedInstall.saveCustomKeys`). An AUTOCAST button's left
  click and key always CAST (only a stance, `isStance`, toggles on them); the switch is the right
  click alone, as in the original (a double tap of the hotkey was tried and taken back out).
- **Range indicators:** the optional green circle round a caster (Options → Gameplay, off by default,
  [`docs/hotkeys.md`](docs/hotkeys.md) "Showing how far a button reaches") takes every distance from
  [`src/game/rangeIndicator.ts`](src/game/rangeIndicator.ts). A new ability whose reach is not its
  `Rng1`/`Area1` gets its rule there, and a global one never has a circle.
- **The mouse in the window:** read [`docs/pause.md`](docs/pause.md) "The mouse, on a desk with two
  monitors" before touching [`electron/mouseConfine.mjs`](electron/mouseConfine.mjs) or
  `MapViewerScene.playingNow`. The desktop app holds the mouse in its window while a match is PLAYED
  and nowhere else: every menu, dialog, pause and loading screen frees it. Windows and X11 only, off
  with `"confineMouse": false` in `settings.json`.
- **Call to Arms is ONE hall's** (the developer's rule): the player's oldest main hall rings and takes
  militia back, and the next oldest inherits the bell when it falls (`SimWorld.isMusterHall`,
  `passBell`). Only Back to Work sends a Militia to his old job; one whose time runs out does what he
  was last told, or stands.
- **Control groups on the HUD:** the optional row of slots on the console's top edge (off by default,
  docs/hotkeys.md "Showing the control groups"). An empty group is a GAP, never a placeholder, a group of one shows no count, and
  whatever else rests on that edge takes `--groups-lift`. F10's Gameplay panel SCROLLS at the size of
  its siblings (`GameplayPanelBox`): a new row goes in, and the panel never grows.
- **Tooltips:** read [`docs/tooltips.md`](docs/tooltips.md) before touching the slab a command button raises, the
  world hover slab, or anything that composes a line into either. Do **not** go looking for its FrameDef — there
  isn't one, and `UI\MiscUI.txt` says why in as many words ("not created through the use of FrameDef files"). Its
  four authorities are that file's **[FontHeights]** (`ToolTipName`/`Desc`/`Cost`, all **0.011** — the name line is
  NOT drawn larger than the body), `war3skins.txt` **[Default]** (which is why every race hovers the *human* frame,
  and one of whose keys names a file 1.30.4 never shipped), `GlobalStrings.fdf` for the lines the engine composes,
  and `Units\CommandStrings.txt` for the engine's OWN buttons — whose Ubertips are much fuller than a paraphrase and
  whose Build verb is the RACE's ("Create Building", "Summon Building"). Read a string, never retype it:
  `REQUIRESTOOLTIP` bakes its colour into the string and it is **yellow**, and the two empty-shelf strings are two
  strings on purpose ("Out of stock" against a `stockStart` that has not come round yet, "Coming soon"). The border
  is a 128×16 strip whose tile is a 4-texel stroke in 16 transparent ones, so the visible rule is a QUARTER of the
  band — size the band off the type, not off the ink. The info panel's Damage / Armor / Hero Attributes hover
  slabs are the same slab, worded entirely out of `UI\FrameDef\InfoPanelStrings.fdf`, with range and speed printed
  as WORDS off `UI\MiscData.txt` [InfoPanel] and "Damage Reduction" computed off the UNROUNDED armour (a Death
  Knight's `realdef` 2.6 reads "3" on the panel and "13%" in the slab).
- **Selection & clicking:** read [`docs/selection.md`](docs/selection.md) before touching `pickAt`,
  the drag box, or [`src/render/modelCollision.ts`](src/render/modelCollision.ts). A click is a RAY
  against the model's own `COLLISIONSHAPE` nodes — 440 of the 530 models `UnitUI.slk` names carry
  them, a unit is typically two overlapping SPHERES (head and chest), and a BUILDING's box is a
  flat SLAB at its base rather than its silhouette (85 of 87 start at z=0; the Town Hall's is
  **26** units tall against a 643-unit model), so a spire is not a click target. This is a
  different system from `collisionSize`, which is PATHING and never asks the model anything. The
  89 shapeless models are nearly all buildings and fall back on their own footprint. A DRAG BOX
  is the other half: it hands you as many of your OWN units as it covers and never more than
  **one** of anybody else's — a group is a thing you have command of — which is also why a box
  over your army and an enemy's needs no rule to take only yours. With an order ARMED the pick prefers
  what that order may be aimed at (`aimPrefers`), so a caster never swallows his own click.
- **HUD Sidepanels / HUD Scale:** read [`docs/hud-layout.md`](docs/hud-layout.md) before touching
  [`src/ui/hudLayout.ts`](src/ui/hudLayout.ts), `ConsoleUi.placeBottom` or
  [`src/ui/consoleCaps.ts`](src/ui/consoleCaps.ts). Both rows are about the BOTTOM console alone.
  Its art is re-placed in pixels and its widgets take one CSS scale, so a size read in layout pixels
  (`clientWidth`) inside the console is multiplied by `hudScale()` before it is used outside, and an
  area that floats above it is placed with `overConsole`. The end caps are our own SVG outlines cut
  at runtime out of the player's own side panels: no art is shipped.
- **The match's cursor:** the armed reticle, the tinted hover hand and the `none` behind a DOM
  stand-in are worn by the ONE element under the pointer
  ([`src/ui/pointerCursor.ts`](src/ui/pointerCursor.ts)), never by a class on `<body>` with a
  `body.x *` rule: that restyled all 727 HUD elements, a 31–41 ms freeze every time an order was
  armed. Its pulse frames are baked behind the loading screen, and the hover is re-read every frame.
- **Unplayable area:** read [`docs/unplayable-area.md`](docs/unplayable-area.md) before touching the map border, the
  camera clamp, `GetCameraMargin`/`GetPlayableMapRect`, or anything that asks "is this point on the map". A map
  states its boundary FOUR times over (two w3e flags that mean the same thing, one wpm bit, `SetCameraBounds` in its
  own `main()`, and the w3i) and they agree exactly — so nothing here needs guessing. The bit is `0x04`
  **Unflyable**, one bit away from a cliff's `0xca`, and it is why the border is the one thing a flyer cannot cross —
  in the air it is also the ONLY thing `PathDomain`'s `"air"` asks about, and the only thing that makes an air unit
  path at all. The tint is `UI\MiscData.txt` **[FogOfWar]** `BoundaryTerrain` = 230,0,0,0, a FLOOR on fog rather than
  a colour, with an OBJECT twin (`BoundaryObject`, a black silhouette) that lives in the mdx SD shader. It does NOT
  block line of sight — that was tried and taken back out; see the doc's last section before reaching for it again.
  And the three rects (world bounds ⊃ playable area ⊃ camera bounds) are 512/256 apart and not interchangeable.
  The one thing it refuses NOTHING is a unit the script has turned pathing off on
  (`SetUnitPathing`, `PathDomain`'s **`ghost`**): that is how a campaign walks a body off the map,
  and it is a different flag from the sim's own `noCollision` because it survives the orders that
  clear that one and it takes the TERRAIN with it.
- **Walkable destructibles:** read [`docs/walkable-destructibles.md`](docs/walkable-destructibles.md)
  before touching [`src/render/walkableHeight.ts`](src/render/walkableHeight.ts) or
  `RtsController.groundOrDeck`. `DestructableData.slk`'s `walkable` column (106 of the 247 stock
  types: every bridge, the ramps, the invisible platforms) is a HEIGHT flag, not a pathing one —
  where a unit may walk is already the type's `pathTex`, and what this adds is that the DECK is the
  floor. Found by a ray cast straight DOWN at the model's own geometry, always MAXed with the
  ground (so stepping off a bridge needs no rule), and the `.doo`'s `z` is an ABSOLUTE world height.
  The geometry is parsed out of the archives because the viewer does not keep it: `setupGeosets`
  uploads each geoset to a GL buffer and keeps only byte offsets. The CLICK RAY marches the same
  floor (`groundHit`), or a right-click on a bridge lands in the river a few hundred units past
  it. A deck is **not high ground**: vision installs the CLIFF-LEVEL field and never asks about
  it — what looked like it was the fog pass lighting a thousand-unit bridge from the one vision
  cell under its ORIGIN, out in the middle of the water (`propFogRadius` now gives every prop
  the half-extent of its own pathing texture, as trees already had).
- **The pause:** read [`docs/pause.md`](docs/pause.md) before touching `paused` in
  `src/render/mapViewer.ts`, the F10 panel's Pause button or the Quest Log's Done button. The
  pause has THREE independent owners (a modal panel, the map's own `PauseGame`, a player) and
  folding them into one boolean makes them clobber each other. A stopped world is a
  STILL PICTURE — every clock that ages the world reads `wdt`, not the frame's `dt` — and the
  whole feature documents itself in `GlobalStrings.fdf`: `KEY_RESUME_GAME` sits next to
  `KEY_PAUSE_GAME` for one and the same button, and pauses are counted in TIMEOUTS, three per
  player, which anybody may lift. `deadPanels()` is the ONE answer to "which console buttons
  are dead now" that both the strip's greying and the F-keys ask, and no key ever swaps one
  modal for another — a panel's own key closes it, every other key does nothing.
- **Melee AI:** read [`docs/melee-ai.md`](docs/melee-ai.md) before touching anything in
  [`src/ai/`](src/ai/), `MeleeStartingAI`, or a computer player's behaviour. WC3's computer
  players are Blizzard's own JASS — `Scripts\human.ai` / `orc.ai` / `elf.ai` / `undead.ai` on
  the `common.ai` library — and they are RUN out of the player's own install
  ([`src/ai/scriptAi.ts`](src/ai/scriptAi.ts), a melee seat being `melee = true`). **No race
  script belongs in this repository**, as JASS or as TypeScript: they are read from the install
  like every other asset. What a melee seat ADDS is only what the
  engine did and no script line does (town defence, no guard posts, Entangle; the doc lists all).
  The BUILD ARRAY is the whole strategy layer and reads backwards until you know it:
  `SetBuildUnit(n, X)` means "have at least n of X" (counting queues and orders in flight, not
  just what is standing), the list is a PRIORITY LADDER whose running gold budget stops dead at
  the first row it cannot afford, and `TownCount` folds a Castle into "a Town Hall" — which is
  also why `SetBuildUnit(1, KEEP)` means *upgrade the hall* and never *found a Keep*. Every
  decision leaves through `RtsController.execute`, so a computer is gated exactly as your own
  click is and cannot cheat. A campaign chapter gets no melee AI: its computers are the
  mission's. A map may name an AI script of its OWN (`StartMeleeAI(p, "war3mapImported\\Murloc_AI.ai")`,
  (4)Monolith's creep players): that file is RUN, in a JASS VM of its own on common.j + common.ai,
  with `OneBuildLoop` and the captain natives answered by the same `AiPlayer` library
  ([`src/ai/scriptAi.ts`](src/ai/scriptAi.ts)) — never replaced by a race AI. A CAMPAIGN
  chapter's computers are the same runner (`StartCampaignAI(p, "o03_blue.ai")`, or `StartMeleeAI`
  with a chapter file in TFT): common.ai's campaign library on top of a DEFENSE captain, suicide
  waves (`SuicidePlayer` → the player's nearest building, then the next), and GUARD POSTS for
  every preplaced non-hero non-peon unit (the attack captain drafts them, `SetReplacementCount`
  refills them, the map's Ignore/Recycle Guard Position reach them). Two traps that each silenced
  every wave: in an AI VM a function called from an EXPRESSION may sleep (`Interpreter.evalG` —
  `if not PrepSuicideOnPlayer(…)`), and the native `OneBuildLoop` must still write `total_gold`,
  which the wave's own `BuildAttackers` thread prices itself against. A campaign NEVER gets
  Computer+: the whole seat decision is `src/game/aiSeating.ts` (`armAiSeats` clears the flag in
  a campaign, `pickAi` refuses it again at the seat), pinned guard by guard in
  `tools/tests/ai-seating-test.cjs`. **SPELLS are the part with no script**: the race scripts say
  what a hero LEARNS and nothing about using it, so [`casting.ts`](src/ai/casting.ts) is built on
  Boris_Spider's observation thread (hiveworkshop 193280) instead — every rule quotes its line,
  and it is keyed on the BASE ability code, which is the thread's own point. A WAVE's reach and
  width come out of `waveDistance`/`waveHalfWidth` there, shared with Computer+ — and the three
  wave meta groups do NOT number their columns alike: `Osh1..4`/`Ucs1..4` put the distance in
  `DataC` and a HALF-width in `Area1`, while `Uim1..4` (Impale) puts the distance in `DataA`,
  its DAMAGE in `DataC` and its WHOLE width in `Area1`. Read down the wrong column and Impale's
  reach is **75** — its damage — so nothing is ever inside it and the Crypt Lord never presses
  the button at all, in both casters at once.
- **Computer+:** read [`docs/computer-plus.md`](docs/computer-plus.md) before touching
  [`src/ai/plus/`](src/ai/plus/), the Advanced Options pane's Computer+ switch, or
  [`src/overrides/`](src/overrides/). It is a SECOND melee AI beside Blizzard's own, not a
  difficulty setting on it: the two objects share no state, a seat is in exactly one of them, and
  nothing in `src/ai/*.ts` may import from `src/ai/plus/`. The rule that makes it different is
  that it does **not cheat** — neither the insane computer's doubled harvest nor its fog bypass —
  so every difference between its three rungs is a number in `PlusProfile`, and **none of those
  numbers are the game's**: nothing in the install describes an improved AI, so unlike the race
  scripts a value there is OURS unless a comment cites something. Its army ceiling is enforced at
  PRODUCTION rather than at the wave, which is the whole of "must not mass"; and its concession
  leaves through `EVENT_PLAYER_LEAVE` so Blizzard's own `MeleeTriggerActionPlayerLeft` hands the
  units over instead of the AI demolishing its own base. SIEGE is a race row beside `antiAir`
  (`siegeUnit` / `siegeLine`): `PlusProfile.siegeUnits` of the race's artillery on top of the mix
  once tier 2 stands, and a gun shells buildings EVEN MID-FIGHT (`siegeNear`). A base is RAZED FROM
  THE OUTSIDE IN (`peelPass`/`razeCost`: distance from the army over a tower > production > rest
  rung — the hall a wave is aimed at is only what names the base), and a soldier leaves a
  building for an enemy body within `RAZE_CLOSE` — but never follows a defender that has fallen back
  BEHIND the building being razed (`assaultFrame`/`deepIn`, and `contactPass` leaves a base assault
  alone); and a missing Town Portal is bought at ANY shop a hero stands at, or
  detoured to while the party musters (`PlusItems.portalChance`). A race is a TABLE of named builds, one
  rolled per match, and **expanding belongs to the build order** (`PlusStrategy.expandAt`) rather
  than to the difficulty — a fast expand is a build, not a setting. A build names UNITS and its
  buildings are derived, with two clauses that go further and no third: `factories` (the second
  Arcane Sanctum / Ancient of Lore / Crypt a build is NAMED after — how many of a building the
  mix already implies, never which) and `thenAt3` (the build it GROWS INTO at tier 3, a clause of
  the rolled build rather than the mid-game switch we reject). SPELLCASTERS are a share and not
  an army (`UnitRow.caster`, `CASTER_SHARE` = half): the counter re-weighting cannot score a
  spell, so it only ever pushes the units AROUND the casters and a bad matchup quietly promotes
  them. The one row that buys a producer the build never asked for is `antiAir` — one building
  and four of the race's DEDICATED anti-air unit, on top of the mix, gated on the same
  seen/sample/difficulty switches as the rest of the countering and on counter.ts's own
  `AIR_HEAVY`. Countering reads the game's
  own `DAMAGE_TABLE` against what the AI has SCOUTED, so never add a hand-written counter chart.
  It is a MELEE player END TO END, which is why it does not play a CUSTOM map at all:
  `startMeleeAIFor` refuses a Computer+ seat on a map whose w3i melee flag is clear and hands it
  Blizzard's own AI instead — a build order, an expansion clock and a wave aimed at another
  player's town have nothing to mean where the map's own triggers own the seat. The one
  exception is an ALTERED MELEE map, whose script runs all eight `Melee*` init calls
  (`runsMeleeInit` — the all-random "ATR" maps): it plays those, and meets their random-hero
  altars with `settleHeroSlots` (a hero in no slot is ADOPTED; a slot whose hero no altar or
  Tavern can supply trains a random entry the altar still allows). The custom
  maps that DO have it are seated somewhere else entirely (`startCandyWarAI`,
  `startWarChasersAI`, `startGrandPrixAI`, `startBalanceAI`, `startMiniDotaAI`, `startLegionTdAI` — listed for the map
  details' "Computer+ Compatible" sash in `src/ai/plus/customMaps.ts`), and none goes through `StartMeleeAI`.
  CREEPING is PRICED, never measured in food ([`plus/power.ts`](src/ai/plus/power.ts)): a camp's
  combined level already says how hard it is on the game's own green/orange/red scale, and a
  party is priced by √Σ(dps × current hp) × a hero factor — FOOD is not what an army is worth,
  three Grunts are not three Archers. STARTING a fight and BREAKING OFF one are different bars,
  and the second is much lower (re-asking the first mid-fight aborts every run on the first
  scratch); the same rule serves creeps and players, and only "is the opposition still healthy"
  is measured differently. A THIRD bar is one SOLDIER's, not the army's: above Easy a unit under
  `pullOutHp` (25 %) and standing in a fight is walked `PULL_BACK_DIST` behind the line and back
  in later (`pullPass`), on a PER-UNIT cooldown — without that timer it see-saws in and out of
  the battle instead of fighting in it; on Insane alone a RANGED one rejoins the moment it arrives
  (`pullRejoin`), ANYTHING under 15 % — a ranged unit and a hero too — walks HOME and rejoins at
  22 % (`sendHomeHp`/`rejoinHp`), and a ranged unit shoots the most-wounded body already in its
  reach before the group's focus (`finishWounded`, counting the blows already promised to it so
  the line does not overkill) — and a withdrawn CAPTAIN stops anchoring cohesion, or one
  hurt hero drags the whole army home. The Scroll of Town Portal is spent leaving a PLAYER; against
  a CREEP CAMP it is a LAST RESORT at 8 % (`LAST_RESORT_HP`) and nothing above it, because the
  hero has two cheaper answers there — the same walk out of the fight every other unit gets, at
  the higher bar the scroll used to fire at (`pullBar`), and `fightLost` taking the party home.
  Its army also moves as ONE BODY anchored on the CAPTAIN — the first hero trained, then
  the second — and nothing leaves the muster point until four fifths of it is there, with a
  deadline, because a gate with no deadline locked the hero at home. A STRANDED unit is that
  same lesson three more times, and each is an ORDER of tests rather than a number: "it is LOST"
  is asked before "it is in a fight" (`cohesionCall`), because past `FOLLOW_RADIUS` there is no
  fight to be pulled out of — only the unit and whatever found it; the captain's BODY is what is
  WITH it and not the mean of the whole squad, or one soldier across the map freezes the hero
  every other soldier is mustering on; and a HOLD has a deadline that ends in a REGROUP, since
  standing still only gathers an army while the body is closing. The muster pass must be able to
  REACH a straggler too: it skipped anything carrying a move or an attack order WHEREVER it
  stood, which is precisely the units that had come apart from it, and a fight in the sim ends
  with the unit still holding its attack order.
  The FIRST SIX MINUTES are for keeping the army (`EARLY_PRESERVE`, `earlyLost`): against a player
  the enemy's TOWERS are counted into the other side (`oppositionPower` skips buildings, which is
  why a wave used to dive a base until its hero's scroll fired at 40 %), and an even fight that
  has started to cost us, a plainly lost one, a group under 55 % or a captain under 50 % takes the
  army home — every bar asking about the OTHER side too, so a stray Peasant is still picked off.
  CONTACT with an enemy army is measured against the whole COLUMN and never against the captain
  (`armyFrame`/`inContact`, shared by `contactPass` and `armyInReach` — a body one of them sees
  and the other does not is a column that stops walking without deciding anything): a march is
  walked under plain MOVE orders, which do not auto-acquire, so an enemy that met the tail while
  the hero was already past it was walked through under orders not to fight back. An objective it
  could not REACH is written off like a camp (`writeOff` → `Brain.avoid`, matched at a base's own
  width because the aim is whichever building was nearest us), and `pickTarget`'s LAST rung is a
  creep camp at ANY hero level — the level cap is a preference between a camp and an attack, and
  down there the alternative is an army standing in its base for the rest of the game. The first
  TEN MINUTES belong to the camps: below hero level 3 `waveReady` refuses, and because `creepNext`
  asks the same clock, a closed wave window is an OPEN creep window. An UNDEAD base is the one
  race-specific bar (`mayAssault`, 1.75 × `attackFood` ceilinged at the difficulty's own army cap,
  read off the target BUILDING's `race` rather than off the lobby). No worker is ever left idle
  (`AiPlayer.workIdleWorkers`, below `applyHarvest`: fill a mine short of its five, else the
  trees — the plan's catch-all last slice is the FOREST, which for the undead is nobody), and no
  crew stands about WITH an order either: a mine of ours that has held the same gold for
  `MINE_STALL` while we crew it has its crew re-issued (`kickStalledMines`, read off the MINE's
  own gold and never the bank), because a worker holding a harvest order is invisible to both
  passes above it. The human's Scout Towers BECOME something (`PlusRaceTable.towerUpgrades`: one
  Arcane Tower per town, Guard Towers for the rest, human.ai's own split), each row gated on its
  own `Requires` through `techMeets` — a row that cannot be legal still reserves its price off
  the running budget, so the Guard Tower's `Requires=hlum` taxed the ladder for nothing.
  A STRATEGY names the army a build wants to END UP with, so five of the twenty-one name nothing
  that exists at tier 1 — and `buildableMix` therefore falls back on the race's OPENING SOLDIER
  (derived, not named: the lowest-tier thing the barracks makes that NEEDS NOTHING ELSE
  STANDING, which is the Footman/Grunt/Archer/Ghoul). Without it the empty mix is a DEADLOCK
  rather than a slow opening, because every "don't tech with nothing on the field" gate is
  stated in ARMY FOOD: nothing trainable means no food means no buildings means nothing
  trainable. The undead looks exempt only because its Ghouls come out of the ECONOMY
  (`lumberUnits`) instead of the mix. The fallback yields the instant one row of the build
  order comes online, or every build quietly becomes "basic soldier, and tech".
  The BUILD LADDER's order is the strategy and seven positions in it were measured: the gold crew
  is first — LITERALLY first, with the hall rows and the undead's mine BELOW it, because it is
  also the dead-worker replacement and a raid is exactly when a building row above it halts the
  loop for ever (the shortfall would be cleared out of a mine nobody is standing in) — the FOREST
  crew is right behind it, the hero outranks the Barracks, the rest of the workers wait behind
  the hero, the SHOP goes with the opening, and UPGRADES sit with the tech buildings ABOVE the
  tier-up — below it they are simply never reached, which is the whole of "the AI never upgrades
  anything" — and at TIER 2 the SECOND HERO goes above all three of the Castle, the tech buildings
  and the upgrades (`tierTwoHero`), because a row does not have to be UNREACHED to be unaffordable:
  the loop spends a RUNNING budget, so with the hero merely above the expansion the rows over it
  took the gold before it was read, every pass, and ten of the twenty builds reached ten minutes
  at tier 2 with one hero. The forest crew and the shop are both the same lesson twice: a row is
  only "lower
  priority" if the ladder ever REACHES it, and `OneBuildLoop` returns at the first row it cannot
  afford. Lumberjacks below the hero DEADLOCK — five workers on the mine and one spare leaves ONE
  in the trees, the hero row wants 100 lumber, and the row that would hire a second lumberjack is
  underneath the row that is stuck (a night elf stood still from 0:30 to 4:45 with 2500 gold
  banked); and a shop below the army rows is never built at all, so nothing is ever bought.
  The CORE ARMY is the row directly above the tier-up and it therefore STOPS GROWING once that
  row is past its clock (`coreArmy`/`tierUpOverdue`, held at `TIER2_ARMY`) — an `army` row asks
  for one more soldier every pass for ever, so between the clock and the hall it is the same
  "there is always another soldier" leak seen from inside one row, and every race reached tier 2
  sooner for the hold with no smaller army at ten minutes. `TIER2_CLOCK` (180 s) is a DEFAULT and
  a race may want its second tier sooner: `PlusRaceTable.tier2Clock` is the HUMAN's 120, because
  the human's first power spike is entirely BEHIND the Keep (an Arcane Sanctum is `[hars]
  Requires=hkee`, so there is no cheap half to buy while it waits) and its opening is the
  dearest in the game. The Sanctum is a human SUPPORT row for the same reason — all five human
  builds name a Priest, a Sorceress or a Spell Breaker — while the Lumber Mill is a TIER-2
  support row, not the tier-1 one it was: nothing a human builds before a Castle needs it, and it
  was the only second tier-1 support row any race had, sitting above the tier-up. TIER 3 has
  no clock by default — the ordinary row is at the BOTTOM of the ladder, bought out of what the
  upgrades, siege, expansion and third hero leave — so a race whose plan IS tier 3 names one
  (`PlusRaceTable.tier3Clock`: the night elf's 510 s, for the bears; `tier3Delay` puts Normal
  three minutes later), and `tier3Due` then asks for the hall right under the tier-2 row. INSANE
  RUSHES IT for every race (`PlusProfile.tier3Rush`: the clock is zero), and while the third hall
  is unpaid (`tier3Rushing`) the core army asks for NOTHING past `TIER3_ARMY` — held at a number it
  still leaked, because each army row is one unit's SHARE — the smith's research waits, and the
  undead's forest takes two thirds of its Ghouls (`LUMBER_SHARE_RUSH`: the Black Citadel is 230
  lumber). What tier 3 is FOR is saved for there: Priest and Shaman Training are UNLOCK rows
  (rank 2 is Inner Fire / Bloodlust), and every orc and undead tier-2 build grows into Taurens /
  Abominations (`thenAt3`) — the orc's being Taurens, BERSERKERS and Shamans: the mix names the
  Head Hunter, and after `Robk` withdraws it `AiPlayer.replacedBy` trains the Berserker and
  `setBuildNext` counts it (a plain count read four Berserkers as none and never trained a fifth).
  Insane also MATCHES enemy air (`antiAirMatch`): four flyers seen are enough whatever their share,
  the anti-air row grows with the flyers (up to 3× the race's count), and it sits ABOVE the tier
  rows so a rushed tier 3 cannot starve it. Its
  bears were also why an Insane night elf never attacked a MAIN: the power spike sat behind a
  tier 3 that came after `SPIKE_LATEST`, which is why an army of `SPIKE_ARMY_FOOD` now meets the
  spike by itself. Two ID TRAPS that each cost a whole subsystem and are invisible from the call site:
  the undead altar is **`uaod`** (Altar of Darkness), NOT `utod` (Temple of the Damned, which is
  the CASTER building) — naming the wrong one left the undead with no hero and, because a hero row
  halts the build loop, no army either; and a BURROW is asked for by its hold's ability code
  **`Abun`**, never by "has a `garrisonCap`", because the Entangled Gold Mine (`Aenc`) has one too
  and standing its crew down every pass is most of the night elf's income.
  **Aiming is ONE ladder** ([`targeting.ts`](src/ai/plus/targeting.ts)) shared by its casters and
  its army — a hero who stuns the Tauren while every Footman beside him swings at the Shaman is
  two decisions that undo each other — and a difficulty grades the READ, not only the reaction:
  Easy aims by bulk (which is why its Storm Bolt lands on your Tauren), Insane prices what the
  spell is FOR. It also **does not chase heroes**: a healthy hero is worth barely more than a
  soldier and the army will not walk after one it cannot finish. And a single-target NUKE is
  never spent on a WORKER it cannot finish (`nukeWorthIt`) — Frost Nova's share to the unit it
  hits is 100 at every rank and no worker in the game has that little life — priced off the same
  data columns the sim's own handlers read, and enforced at LEGALITY so the misclick cannot land
  there either. Insane spends its DISPELS on enemy SUMMONS before anything else (`dispelSummons`,
  `PlusCaster.dispelSummon`) — Abolish Magic is an AUTOCAST the ladder never presses, and its smart
  autocast leaves summons alone by design. MANA BURN is the one press aimed at a BAR rather than at a body (`manaBurnValue`):
  it is worth what it TAKES, `min(DataA, mana)`, so it goes on whoever has been SAVING their bar
  and never on the wounded — a HERO at 4× anybody else, its premium deliberately NOT scaled by
  `heroFocus` (that dial is the anti-chase rule, and a 300-range press at whoever is already in
  front of the Demon Hunter is not a chase), with the floor under it read off the TARGET's own
  cheapest `Cost1`: burn while it can still afford one of its own buttons. Its old `debuff`
  grading is why it never fired at all — `rolesFor` gives `debuff` to Insane alone, exactly as it
  once silenced Impale. A WAND OF ILLUSION is spent as a VANGUARD: the doubles are thrown a few seconds
  out from an ORANGE or RED creep camp, the body is STOPPED where it stands, and only the copies
  walk in — exempt from cohesion, because being in front is the whole job. The trap beside it is
  that an illusion is a PICTURE of the army and belongs in NONE of the readings the squad is
  judged by (`isCopy`): it deals no damage, arrives as hurt as the original is, costs no food and is MEANT to
  die, so counting it prices the party for a camp it cannot take and makes the vanguard popping
  read as the army breaking. It DOES shop and drink
  ([`plus/items.ts`](src/ai/plus/items.ts)). A race's OPENING buy (`RACE_FIRST` — the orc's two
  Healing Salves, the human's two Scrolls of Regeneration, the undead's Rod of Necromancy, whose
  `AIrd` keeps its OWN code while carrying Raise Dead's whole `Rai1..Rai4` group) is bought out
  of the purse rather than out of the surplus above `itemReserve`, because a Normal computer's gold is almost never 300
  above anything and a 100-gold salve it can never reach is a Voodoo Lounge built for nothing. The
  same is true of the REPLACEMENT Town Portal (a replacement is not shopping) and of the race's
  MANA row (`RACE_MANA`) — which is not the same item for all four, because `[pclr]` needs a Tree
  of Eternity, only `[plcl]` is ungated, and the Tomb of Relics stocks NEITHER: the undead's mana
  is `pman`, whose `Requires = TWN2` is the tier-2 unlock the shop enforces by itself. An
  AREA heal is spent on three questions and not on a head-count (`armyHeal`): `CLUSTER` bodies in
  the circle, more than HALF the army inside it, and the party's POOLED health under `ARMY_HURT` —
  and the circle is the item's own `Area1`, never `LOOK`; with one clause beside it for the
  HERO alone (`selfRegenWorthIt`, the pouring kind only), since a hurt hero beside a whole army
  fails all three. A CLARITY POTION IS NOT A POTION OF MANA and they are two rungs: `AIrg` pours,
  so it is drunk only with nothing hostile in sight (any attack, or a spell of 20 or more, strips `ITEM_REGEN_GROUP`) and
  EAGERLY — `MANA_TOPUP` 75 %, with `manaRoom` so the pour is not wasted — while `AIma` restores
  at the press and asks nothing about the fight at all. One rung for both meant the eager one was
  gated on the exact state that throws it away. The trap beside all this is the one that
  broke almost the whole belt once: what a press is FOR is keyed on the ability's base **`code`**, never on
  `AbilityData.slk`'s `alias` — `AIh1` is `AIhe`, `AIm1` is `AIma`, and the Salve, both Clarity
  Potions, the Scroll of Regeneration and the Replenishment family are all one code `AIrg`, told
  apart by their own `Area1`/`Rng1` exactly as the sim tells them apart (docs/items.md).
  In a TEAM game it also TALKS ([`src/ai/plus/teamchat.ts`](src/ai/plus/teamchat.ts)) and shares
  what it has scouted. Every line goes out on the ordinary chat path on the **allies** channel —
  there is no second channel for computers — and everything it HEARS arrives the same way, gated
  on the recipient list `deliverChat` already computed and on the alliance matrix, so it can no
  more read chat it was not addressed than see through the fog. Two traps: the file's own
  vocabulary is read by its own parser, so a decline that parses as a request makes two computers
  answer each other for the rest of the match (`readAllyCall` tests the ANSWERS and then the
  declines FIRST, and `tools/tests/ai-plus-teamchat-test.cjs` pins it); and nothing is acted on inside
  `heard`, which is called from the middle of chat delivery. It asks for HELP on two conditions —
  two opponents in its towns, or ONE that is overrunning it, which is a `powerOf` comparison
  rather than a count — and it announces WHO IT IS HITTING ("im going to hit the undead")
  whenever the wave sets off at a player, naming them by their RACE (`playerNames`, off
  `PlusHost.playerRace`), which is what a person says and what a teammate can act on without
  looking anything up. A POSITION is added only when another player shares that race ("the undead
  at the top", "the human in the middle") and is measured against THOSE PLAYERS rather than
  against the map's halves, so the words mean the same thing to speaker and listener; both ends
  run `playerNames` over the same seats with the SPEAKER LEFT OUT, which is what makes an undead
  computer's "the undead" the other one. The COLOUR is the fallback for a seat with no known race
  and for two starts in one quarter, which name NEITHER — an ambiguous name is worse than a
  swatch (`COLOUR_NAMES` is `UI\TriggerData.txt`'s own `playercolor` enum, asked of
  `PlusHost.playerColor` because `SetPlayerColor` can move one). An ally answers that with "im
  coming with you" and then actually comes; one that is not interested says NOTHING, because
  nobody types "no" every time a teammate attacks. NAMING SOMEBODY is also what keeps the
  announcement out of the help reading — a request for help names nobody — and both `namedRace`
  and `namedColour` match LONGEST FIRST, or a call to hit the undead in the top left is heard as
  a call on the undead at the top, exactly as light blue is heard as blue. Scouting intel
  is NOT chat — a sighting is written
  into every allied Computer+ player's `EnemyMemory` at the moment it is made — and it is not a
  fog bypass, because what travels is what somebody's own eyes saw.
  **A ROW THAT HALTS THE LOOP STOPS EVERYTHING UNDER IT**, and almost every "the AI just stands
  there" report is one row halting for a reason it should not. Four rules keep it moving and each
  cost a subsystem: a tier-up is priced off a STANDING source (`upgradeSources`, busy or not) —
  priced off the idle-only scan, a hall training a worker made a Stronghold read as 700/375
  instead of 315/190 and the ladder stopped there for most of the opening; the hall that a row
  means to upgrade takes NO WORKER that pass (`holdForUpgrades`), or the worker rows above the
  tier row keep its queue full and the upgrade can never start; the FOREST is never left empty
  (`LUMBER_DRY`), because a lumber shortfall with no lumber income never shrinks and the row that
  would hire a lumberjack is underneath the row it stopped on; and a halt that has stopped getting
  NEARER its price lets one pass through (`releaseStall`). Two rows whose price is a RACE's rather
  than the Human's: the SUPPLY row keeps one supply BUILDING's worth of food in hand and not a
  flat six (a Moon Well is 180/40, fifty seconds and ten food against a Farm's 80/20, thirty-five
  and six — six food of warning is a third of a well's build time, which is the night elf food
  block), and it counts that supply with **`townCountDone`, never `countDone`**: `startUnit`
  compares a row against the FOLDED count, and the undead's Ziggurat upgrades into its own TOWER
  (a Spirit Tower still makes ten food), so the plain-Ziggurat reading left a raided undead unable
  to build supply ever again. The UNDEAD's expansion is the HAUNTED GOLD MINE (`expand` founds it with
  `table.mineBuilding`, undead.ai's own `basicExpansion(…, UNDEAD_MINE)`), whose 210 lumber is the
  most of any undead building — so `mineBuildings` sits ABOVE the hall rows, where the loop's own
  halt protects the saving, or the 225-gold no-lumber Necropolis is bought first every pass and
  the mine never is — and a mine ANYBODY ELSE is on is not an expansion (`AiPlayer.mineTaken`:
  wrapped, a depot on it, or somebody else's workers in it, asked of every other seat and not
  only of an enemy, because the row that saves for a rock a TEAMMATE took halts everything under
  it for ever). The bulk of the army is the LAST row,
  so anything that reserves gold above it — a second hero, an expansion, a tier — is production
  stopped: the floor that keeps an army on the field while it saves is `CORE_ARMY_FOOD`, and it
  grows with the tier for that reason. A second production building is bought with the BANK; the
  old `armyFood >= 40` gate was above two of the three difficulties' own army ceilings and could
  never fire. `tools/tests/ai-plus-ladder-test.cjs` runs ten headless minutes of the ladder per build.
  HEROES after the opener are the developer's PAIRINGS (`PlusRaceTable.combos`: Paladin → Blood
  Mage with Siphon Mana first, Blademaster → Shadow Hunter, Death Knight → Lich…, at every
  difficulty), several of them TAVERN heroes, hired by walking a worker to the Tavern's door
  (`AiPlayer.hireAtTavern`) and only once the hero is LEGAL (`heroLegal` — every melee hero's
  `Requires1` is the tier-2 hall, which also made the old tier-1 second-hero row a dead 425-gold
  reservation). One Insane-only build REPLACES a rolled build by its opener (`replaces`): the
  undead fast expand behind a Crypt Lord or Dreadlord, holding its tier-up to its own
  `tier2Clock`. The ORC is a grid of four builds — a Blademaster or a Far Seer opening, by two
  Beastiaries of Raiders or the standard Beastiary + Spirit Lodge — all growing into Berserkers,
  Shamans and Taurens (the Taurens `waitFor` the Berserker Upgrade); the Far Seer ones play around
  the Tauren Chieftain as their `carry` (captain, first at the shop and the drop). Every HUMAN
  tier-2 build grows into Knights, Priests, three Flying Machines (`lead`) and Gryphons after six
  Knights, and the human holds a hero and four soldiers while saving for its 2:00 Keep
  (`tier2Army`). The NIGHT ELF's tier 3 is bears first (eight in the lead row, Chimaeras only
  after five — `waitFor` counts a druid in Bear Form), Insane never rolls its `talons`/`dryads`
  builds (`notInsane`), and a Priestess opening's rolled second hero — Demon Hunter or Brewmaster
  — is the carry (`HeroCombo.carry`). On Insane the night elf and the human buy the race's STAFF
  (Preservation / Sanctuary) and any hero holding one sends a unit under 15 % home, heroes first
  (`staffPass`); a Preservation unit is held from the moment it lands (`sentHomeHeld`, at the one
  `issue()` door) and walked to a Moon Well to 95 %. The AI's seed goes through `mixSeed` first, or a small dev
  `?seed=` rolls the first build in every table. Insane also ROAMS (`PlusProfile.roam`): it
  masses out on its half of the map, never idle at home. The caster's `NEVER` holds the HARVEST
  codes — a Ghoul is not `isPeon`, so `roleOf` derived its `Ahrl` as a spell and threw it at the
  creep it was swinging at, cancelling the swing every pass (the "Ghouls don't hit creeps" bug).
  On INSANE a MINED-OUT map (no mine with gold anywhere, `noteMinedOut`) ends in ONE FINAL FIGHT:
  every wave gate is lifted (each waits for something to be BOUGHT), nothing breaks off, and the
  outcome concedes (`finalLost`). A unit has ONE autocast slot, as the game's toggle does: the
  HEAL holds it (`autocastSlot`) and every other autocast is pressed by hand off the ladder —
  arming both flipped a Priest's Heal off every other pass. And a MOVE that reaches the crowd at
  its goal ENDS as a stop (sim `CROWD_ARRIVE`): parked on it, the muster's outer ring neither
  auto-acquired nor autocast.
  **AMAI is GPL** — it was studied for the shape of the strategy table and nothing else; never
  lift its code or its numbers.
- **A bare `\r` is a JASS line terminator.** JASS is LINE-ORIENTED — a statement ends at the end
  of its line — so the terminator is a TOKEN and not whitespace, and all three conventions must
  yield exactly one of it. The third is not hypothetical: a map PROTECTOR re-emits the script it
  rewrites and at least one writes old-Mac endings, so four of the eleven maps in the install's
  own `Maps\Download` are like that (DotA v6.71b AI has **93 138 carriage returns and not one
  line feed**). Skipping `\r` as whitespace made such a file ONE logical line and the parse then
  "succeeded" with ZERO functions — no error anywhere, `config`/`main` "unknown function", and a
  match on an empty world. Four maps went from 0 functions to 4022 / 13 531 / 1285 / 961 when
  the lexer learned it, Extreme Candy War among them — which means its whole AI subsystem, seated
  by reading that script's globals, had never been seated. See [`docs/triggers.md`](docs/triggers.md).
- **A map's custom abilities are translated, never hand-coded.** A w3a object keeps its base
  `code` (so the base ability's behaviour runs) and every column the map changed is routed through
  `Units\AbilityMetaData.slk` onto the same `AbilityDef` field the SLK loader fills
  (`applyAbilityMods` in [`src/data/objectData.ts`](src/data/objectData.ts)). A field the loader
  reads and the applier does not is a map edit thrown away — "Summon Void Walker" summoned a Water
  Elemental because `UnitID` was not routed — and the meta `field` column is matched
  CASE-INSENSITIVELY, because the meta file and the SLKs spell columns differently (`EffectArt` /
  `Effectart`). Targets Allowed has TWO vocabularies (`UI\UnitEditorData.txt` [targetList]: a map
  writes `enemies`/`vulnerable`, the SLK `enemy`/`vuln`), folded by `normalizeTargetFlags`; a PAIR
  (`hero,nonhero`, `ancient,nonancient`) restricts nothing; and an AREA helper asks the row's
  ALLEGIANCE as well as its kinds (`World.allegianceAdmits`) — that is what makes a map's
  `self`-only Scroll of Speed haste its carrier alone. Two more traps on the same path: a HOTKEY is
  a string field and the World Editor stores it as a `TRIGSTR_` key like any tip (resolve before
  taking the letter, or every such button answers to "T"); and five ability CLASSES carry no
  `Order=` in any Func row (`ANfd` Finger of Death, `AHdr`, `AHca`, `ANdp`, `ANrc`), so a script's
  order by name has nothing to match and falls through to "smart" — a FOLLOW. Their strings come
  from `UI\TriggerData.txt`, joining `HeroSkill<Name>`'s code to `UnitOrder<Name>`'s string
  (`fillIntrinsicOrders`); that is what keeps Extreme Candy War's Candy Mages at their posts.
- **Later-format maps:** read [`docs/map-compatibility.md`](docs/map-compatibility.md) before
  touching [`src/compat/`](src/compat/README.md), a map-file parser, or a parser hunk in the
  viewer patch. A map downloaded from Hive or EpicWar today was saved by a 1.31–Reforged 2.0
  editor, and four of its entries have grown fields since 2018: `war3map.w3i` **v32/v33** (two
  camera distances, then a third), the object files **v3** (each object's modifications wrapped
  in SETS — `setCount`, then `setFlags`+`modCount` per set), `war3map.w3e` **v12** (the ground
  texture widened to 6 bits for more than 16 tilesets, so a corner is **8** bytes and the flags
  moved up with it), and the `.doo` skin id (already wired — it only ever wanted the w3i's build
  version). **The w3i gates all of it**: its throw is why such a map never even appears in the
  Custom Game list, and the same throw hides five PROTECTED v25 maps in the install's own
  `Maps\Download` (Extreme Candy War, DotA, Angel Arena), whose w3i is TRUNCATED — so the reader
  wants tolerance as much as version-awareness, and EVERY reader of that file has to be the
  tolerant one: there are FOUR, and the one inside `loadMap` (`stampMapPathing`) is the one
  whose throw is a BLACK SCREEN rather than a missing row, because it fires after the loading
  screen has handed over. `grep parsers/w3x/w3i` finds them. The trap directly behind that fix is
  `solverParams.reforged`, which the viewer sets from `buildVersion > 131` and which switches
  texture lookups to `.dds` and the team-colour table to 28: an ASSET FLAVOUR keyed on a FILE
  LAYOUT, and we draw SD out of an SD install, so it stays false. This is a **compatibility
  layer and must stay one** — every branch is `if (version >= N) … else <what it does today>`,
  the format is asked ONCE at the map door into a `MapFormatProfile`, and nothing outside
  `src/compat/` imports from it (the `src/ai/plus/` rule, for the same reason). The newer
  `Blz*` natives are a DEGRADATION surface, not a blocker — an unknown native and an undefined
  global are each logged once and stepped over, so such a map runs before any of them exist —
  and their constants must come from a prelude of OUR OWN, never Blizzard's newer `common.j`.
  The `war3mapSkin.w3u/.w3a/.w3t/…` files are NOT an HD extra to skip: they hold every object's
  art and NAME, applied over the main files, and a map's triggers can find abilities by name.
  And a map's imported art is found through `render/assetSolver.ts` (map archive first) for
  every unit a SCRIPT makes — without it a sold hero has no body and an empty command card.
  A map's script may also be **LUA** (`war3map.lua`), and the reason that is a front end rather
  than a second engine is that the LANGUAGE is different and the API is not: every name such a
  script calls is an engine native, a BJ out of the install's own `blizzard.j` (Test of Faith
  Reborn calls `IsUnitAliveBJ` 381 times) or a common.j constant. So `src/compat/lua/` is one
  Lua state whose `_G` resolves into the running JASS runtime — a JASS global read LIVE and
  never cached (blizzard.j rewrites `bj_lastCreatedUnit` constantly), a handle as interned
  LIGHT USERDATA so Lua `==` is handle identity, a Lua function registered by name in
  `Runtime.hostFunctions` so a `code` value is unchanged downstream, and a WAIT as a coroutine
  yield, which nests exactly because the interpreter's thread protocol already yields SECONDS.
  Two things a Lua map needs that JASS does not: `__jarray` (an array is a table reading its
  type's default) and **`FourCC`** (JASS writes `'hfoo'` and Lua cannot) — the latter in JS, so
  its sign matches the lexer's. The sandbox is CLOSED (`io`, `package`, `require`, `debug`, `dofile`,
  `loadfile`, `collectgarbage` removed — Reforged's own list): a map is untrusted content; `load`
  takes TEXT chunks only and `os` keeps `clock`/`date`/`difftime`/`time` on the GAME clock
  (`src/compat/lua/osLib.ts`), so a replay or a LAN peer reads the same time. It is a DYNAMIC IMPORT, so a player who never opens a Lua map never
  downloads a Lua interpreter, and `preloadScriptHost` fetches it one await before the script
  runs because `loadMapScript` must stay synchronous.
- **Extreme Candy War:** read [`docs/candy-war-ai.md`](docs/candy-war-ai.md) before touching
  [`src/ai/plus/extreme-candy-war/`](src/ai/plus/extreme-candy-war/). It is Computer+ as a HERO player for Blizzard's lane
  map, seated by `startCustom` when the script has the map's four triggers (never by file name), on
  hero seats 0–4/6–10 only — 5 and 11 are the map's own army computers. It PICKS through the map's
  `Pick_Heroes` by selecting a costume twice (`RtsController.selectForAi`), is presented to the
  SCRIPT as a `MAP_CONTROL_USER` seat (so the map's own init gives it the gold, food cap and
  leaderboard row it gives a person — nothing is granted by the engine), and its objective is the candy
  monster (a hero within 600 pushes it; creeps never do), not the creeps. Three traps: a cast
  command is matched on the BASE code, and the map rebuilt its spells on unrelated bases, so
  everything is keyed on the map's ability ids and cast with that ability's own `code`; a dead hero
  is a ghost that must WALK to its corpse or the Spirit Healer and press a revive; and the item slot
  rules are triggers that destroy and refund, so the AI enforces them itself (`mayCarry`).
- **WarChasers:** read [`docs/warchasers-ai.md`](docs/warchasers-ai.md) before touching
  [`src/ai/plus/warchasers/`](src/ai/plus/warchasers/). It is Computer+ as a PARTY MEMBER on
  Blizzard's co-op dungeon map, seated by `startCustom` on hero seats 0/1/5/6 when the script has the
  map's triggers (seat 11 is the dungeon's). It does not play the dungeon — it FOLLOWS a person (the
  leader: whoever last said "follow me", else the first person seated), fights beside them, and OBEYS
  the party's chat ("wait", "back", "lets go", "follow me", "attack", typos and all — `readCommand`),
  and an order overrides its own decision to rest. Only a PERSON is obeyed, never another computer.
  Four traps: the eight pedestal triggers fire for whatever walks into them (and are not named for
  the hero they make), so the wisp walks up the AISLE before it turns; a hero that dies without an
  `ankh`/`IC17` is gone for good (`Game_Over`), so it buys an Ankh before anything else and saves for
  one; KEYS open a door only in the carrier's hands, so a computer never picks one up; and while a
  player drives a `hC25` steam tank, the tank is the body. Spells and potions are the melee
  Computer+'s own (`PlusCaster`, `PlusItems.beltPass`) EXCEPT the party's HEALS
  (`warchasers/heal.ts`): an allied hero below 65 % is healed before any unit, a person who asks
  ("heal me", "hael") is promised the heal and its mana if it can land within 10 s, and the melee
  caster is kept off both (`CasterView.refuses`, `CastCtx.holds`); a summoner KITES behind its
  summons (`kitePass`), and sends them on AHEAD of the party whenever they are not fighting
  (`summonPass`, along the front's own route, never onto a spawner hut nobody went for). "go ahead",
  "tank", "take the lead" hands the lead to ONE computer, strength or agility before intelligence,
  for 12–20 s (`leadPass`); "help" is an attack order. Loot and shopping value an item for ITS hero
  (an intelligence hero drops Strength items first).
- **Azeroth Grand Prix:** read [`docs/grand-prix-ai.md`](docs/grand-prix-ai.md) before touching
  [`src/ai/plus/azeroth-grand-prix/`](src/ai/plus/azeroth-grand-prix/). It is Computer+ as a RACER on Blizzard's kart
  map, seated by `startCustom` on racer seats 0–7 when the script has the map's triggers, and — as on
  Extreme Candy War — presented to the SCRIPT as a `MAP_CONTROL_USER` seat, because every loop in
  that script counts nobody else as a racer. It drives with the four ARROW KEYS and nothing else:
  the same `EVENT_PLAYER_ARROW_*` a keyboard raises (`GrandPrixPort.arrow`, the scene's, since the
  interpreter is the scene's), so the map's own 0.05 s loop moves a computer's cart exactly as it
  moves a person's; the picker, the four power-up slots and the gun are the cart's buttons through
  `execute`, cast by ABILITY ID (every one is a Channel dummy, so the base code names nothing).
  Four traps: a cart turns 49° a second WHATEVER its speed, so flat out its turning circle is wider
  than the track and the speed plan (`route.ts`: an A* racing line through the script's 34 check
  points over cliff-level-4 walkable ground, a corner limit per sample, a backward braking pass) is
  the whole of the driving; a STOPPED cart cannot turn (`CalcTurnSpeed`), so a wall is left in
  reverse with the wheel the other way; the held keys are read back from the script
  (`udg_Accelerating`/`udg_Turning`), never remembered, because `Accelerate` ignores a press while
  the other pedal is down; and eight carts on one line shove each other to a third of their speed
  (the script reads a shove as a slide), so each seat keeps a lane. The route search's costs are
  Float64 on purpose — a float32 that rounded up re-pushed equal-cost paths without end.
  `tools/tests/ai-plus-grandprix-test.cjs` races eight seats through the REAL `war3map.j` headless
  (`tools/grandprix-harness.cjs`) and bounds every finish against the lap's own length and the
  cart's top speed. The mine-cart crossing shortcut and the pit stop are not used.
- **Test of Balance:** read [`docs/test-of-balance-ai.md`](docs/test-of-balance-ai.md) before touching
  [`src/ai/plus/test-of-balance/`](src/ai/plus/test-of-balance/). It is Computer+ as a HERO on a community hero-survival
  map (hold the Sacred Pillar against a wave a day), seated by `startCustom` on the hero seats when the
  script has the map's five triggers, presented to the SCRIPT as a `MAP_CONTROL_USER` seat, and — the
  developer's rule — **every difficulty plays the same**. It must serve every version of the map, so it
  READS WORDS, NOT IDS: a reward is the text on its dialog button (rewards.ts), an item is what its
  tooltip says (items.ts), the pillar is the unit the script names as the draft's building. It picks
  its hero AFTER the people (14 s at most — the script's own timer picks at 30), rolls one of four
  builds so a party of computers differs, and ranks staying alive beside the pillar: retreat, kite,
  the roast and the vial. WHO the monsters are on decides a retreat, not the life alone (`stanceOf`,
  `test-of-balance/front.ts`), and its summons and illusions follow it when it is quiet and go in first
  (`minionPass`, `lead`).
  A wave from SEVERAL sides is fought at the pillar, never out on one side of it (`holdPass`).
  A reward that raises the difficulty is NEVER taken, and an ability is not always the pick (rewards.ts). Three traps: the detection markers must be SCALAR globals (an array global is
  in `globalArrays`); a unit SOLD by a player-owned shop belongs to its BUYER (`completeTrain` — the
  pillar is Player(0)'s, and every hero used to be born Red's); and a script sound named the Reforged
  way (`Sound/Interface/Warning.flac`) is found as the install's `.wav` (`SoundBoard.scriptSoundPath`).
  THE WALL is enforced, not drawn — `Trig_Walls` takes 5 % of a USER unit's life every half second
  past 2500 from the pillar — so while the pillar stands every move is clamped inside it
  (`insideWall`); the ENDING removes the pillar, and the end boss is `udg_end_boss`, its void traps
  read off what they ARE (an unhittable burning aura, `hazardOf`), never their ids.
  A MAGE (`standsBack`) keeps out of the front unless it has the most life in the party, and kites on
  its weapon's clock; a flight is REMEMBERED (`steer.ts`), never re-guessed each pass, or the hero
  runs back and forth; a spell is not spent on a nearly dead or weak monster (`spells.ts`, through the
  caster's optional `worth`/`refuses`/`uncounted`, which melee leaves unset); and an active item is
  pressed by its words (`activeOf`), because the shared belt's guess wants a PLAYER to fight.
- **Mini Dota:** read [`docs/mini-dota-ai.md`](docs/mini-dota-ai.md) before touching
  [`src/ai/plus/mini-dota/`](src/ai/plus/mini-dota/). It is Computer+ as a LANE hero on the map
  W3Champions hosts, seated by `startCustom` on hero seats 0–4/6–10 when the script has the map's eight
  trigger functions, and it must serve every copy of the lineage (0.49 … Reforged 1.4.3), so units,
  items and shops are known by what they DO, never by id. The bounty goes to whoever lands the kill:
  it last hits, and denies its own creeps under 25 %. A drink is broken by any hit, so it is drunk out
  of reach. An item must SUIT its hero's attribute (`items.ts` `suits`). The difficulties are a ladder
  (`profile.ts`), none of it the game's. Above Easy a side shares ONE board (`team.ts`): it bursts one enemy hero at a
  called moment, takes jungle camps in a party and uses the jungle's neutral shops, saying so on the allies
  channel; a neutral body's `owner` is −1 (ask `isCreep`), never slot 12. The "Computer+ Compatible" sash on a map's details
  (`src/ui/plusBadge.ts`) is for CUSTOM maps only, off `src/ai/plus/customMaps.ts`: a new map AI goes
  in that list.
- **Legion TD:** read [`docs/legion-td-ai.md`](docs/legion-td-ai.md) before touching
  [`src/ai/plus/legion-td/`](src/ai/plus/legion-td/). It is Computer+ as a BUILDER on the 4v4
  lane-defence map (written against 11.5-beta5 Team OZE), seated by `startCustom` on builder seats
  0–7 (8–15 are the map's own "Legion" computers, which own every fighter) and presented to the
  script as a `MAP_CONTROL_USER` seat. The script is obfuscated Lua, so it is the one map told by
  its w3i NAME (`isLegionTdName`, outside `customMapForPlus`'s per-script cache), and the AI plays
  off what the script PRINTS (`heardScript`: "You have 42 seconds to prepare for LEVEL 2: 100
  Murlocs (170 hp, …)") and what `canMake` answers — a tower `Requires` the "Round In Progress"
  token, so a non-empty hand IS the prep. Gold goes on towers to the guide's lane value and on
  wisps/lumber upgrades ("hold first"); lumber on sends on the side's send levels ("send for 3, 5,
  7") and on the King. A wave is a hundred creeps, so a tower is priced by what it adds to the
  LANE's Lanchester strength, (Σ kills a second) × (Σ effective life) (`lane.ts`, kills with
  overkill rounded in), never by its own damage × life — two Steamrollers lost to the Crabs that
  four Wandigoos and three Protons killed for the same gold; a step-by-step fight simulation ranked
  the observed lanes no better than chance and was taken out.
  The side's computers share one board and TALK on the allies channel; a person's "send for 5",
  "save", "up king", "eco?" and "+?" are read (`readCall`, declines first). Never send in
  single-team mode: the map turns a send back onto its buyer.
- **Context menus (right click):** read [`docs/context-menu.md`](docs/context-menu.md) before adding
  one. There is ONE, [`src/ui/contextMenu.ts`](src/ui/contextMenu.ts): call `openContextMenu(x, y,
  { title, items })`, never draw or restyle another. Its look (the glue pulldown's blue list) is the
  developer's pick. A row that cannot work on this platform is LEFT OUT, and a Delete asks first on
  `showGlueDialog({ buttons: "yesno", dimmed: true })` — the dark backdrop our own modals stand on.
  On an FDF list it is `ListControl.onContext`. Maps, replays and saved games have one (Open file location,
  Delete); the page only names a file, and the shell (`mapOnDisk`, `electron/install.mjs`) decides
  whether it may be touched.
- **Download Maps:** read the headers of [`src/ui/mapSites.ts`](src/ui/mapSites.ts) and
  [`electron/mapSitesView.mjs`](electron/mapSitesView.mjs) before touching the map list's
  download glyph (right end of the search box) or its dialog. EpicWar is READ — searched and
  downloaded in place, through the desktop shell or the dev server under ONE allow-list
  (`electron/mapSites.mjs`; a hosted web build cannot reach it). Hive Workshop and wc3maps sit
  behind Cloudflare and refuse framing, so they are never fetched: the desktop app lays a real
  web view over the dialog's tab (one per site, `persist:mapsites`), and a `.w3x`/`.w3m` it
  downloads lands in `Maps\Download\` and on the list by itself; on the web the tab opens the
  site in a new tab and Import takes the file back. The view is a separate SURFACE — the page
  reports its viewport rect and must hide it when the tab or dialog goes.
- **Transports:** read [`docs/transports.md`](docs/transports.md) before touching the Goblin
  Zeppelin, a transport ship, a cargo hold, or the cargo panel. A transport is the BURROW's
  hold on a body that moves (`Acar` beside `Abun`/`Aenc`, one `garrison` roster), and three
  things are its own: boarding is a MEETING (the transport goes to the passenger while the
  passenger walks to it — `issueLoad`/`tickLoad`, and a right-click fetches an idle one), a hold
  is measured in SEATS (`UnitData.cargoSize` — a Mortar Team is two, a Siege Engine four), and
  unloading ASKS THE GROUND (`dropSpot`: a cell the passenger can stand on within the hold's
  `Area1` of 250, in the passenger's domain, so a Zeppelin over the lake keeps its cargo and a
  ship lands on the beach). Unload All (`Adro`/`Sdro`) is a POINT order, "at a target location",
  one body per `Dur1` = 0.5 s; a refused unload says `Cantland` "Unable to land there." — at the
  click for a slot, and through `drainRefusals` when the transport only finds out on arrival.
  A transport SHOT DOWN drops its passengers alive within that 250, DIZZY for `Achd`'s 60 s (30 for a hero, no dispel); only
  with no ground there do they die, and then with no body. A passenger does nothing from inside.
- **Creeps:** read [`docs/creeps.md`](docs/creeps.md) before touching `tickCreep`, `threatTier` /
  `creepScore`, the creep caster ([`src/ai/creeps.ts`](src/ai/creeps.ts)) or creep seeding in
  `trySeed`. A camp is a handful of measured RULES rather than numbers: **Camp (200)** is the
  editor's acquisition setting and why most camps are "passive"; the threat ladder puts a SUMMON
  first and then whatever is ATTACKING the camp (which is the retargeting trick every guide
  teaches), and a level-7+ creep ignores it for the lowest hit points in reach; the AGGRO-DROP trick is
  REMEMBERED (`SimUnit.aggroDropped`) because its second step is CANCELLING the order, and a
  camp in a fight only ever moves UP a rung — a re-pick that re-decided on the full score put
  the camp back on the unit it had just been pulled off, since that unit is the nearest thing
  to it; a poisoner
  spreads itself around before fighting; a resting camp ignores a flyer under a plain move;
  Ensnare goes on what ENTERS its reach after the fight starts; an Ancient ON ITS FEET takes the
  whole camp while a planted one is run past (`uprootedAncient`, "AoW creeping", issue #480). A creep casts only while its
  camp is fighting — Heal excepted. Three wiring traps cost every creep ability at once:
  map-placed creeps must be seeded WITH their card (`trySeed`), the `auto` column names the BASE
  CODE on a creep (`autoArmed`), and a creep copy's `Requires` is not asked (`checkDep` 0,
  `AbilityDef.checkDep`; a racial row has 1 and is asked of a neutral unit too, `unitMeets`). A
  creep row with a code of ITS OWN twinning something we have is the standing bug in this area
  (`ACtb` Hurl Boulder = Storm Bolt, `ACtc` Slam = Thunder Clap, `ACdv` Devour, `ACrn`
  Reincarnation, `ANin` Inferno) — the effect exists and the id never reaches it. Also there:
  Inferno's meteor is in the air for `Uin3` "Impact Delay" before its damage AND its stun land,
  Reincarnation holds the body off the field for `Ore1` "Reincarnation Delay" with
  `ReincarnationTarget` standing over it (the `"hold"` EffectAnim: Birth, Stand, Death), and
  **Hide takes itself** — a unit standing with no order melds at night after the row's own 1.5 s
  Fade Duration — and a hiding creep GETS UP when its camp is attacked, since a meld breaks on
  what the melded unit DOES and being ambushed is not something it did (`unhideCreep`, which
  also takes back the Hold the meld parked it on). ENSNARE's net is picked per TARGET: the AIR
  or the GROUND buff row (`Bena`/`Beng`, told apart by nothing but their `EditorSuffix`, with
  the air one listed FIRST) and the Birth/Stand/Death set matching the SIZE of the body it
  landed on (`bodySize` → `BuffFx.anim` → `sizedSeq`). And a friendly autocast buff — Bloodlust,
  Frost Armor, Inner Fire — goes on the ally IN THE FIGHT and never on the caster while there
  is anybody else: the Ogre Magi buffs the Ogres and takes its own last. A camp acts as ONE
  unit, and every creep in its fight speaks for it (`campFightAnchor`) — a HELPER too, measured
  against the post of the call it answered, which is what keeps the call from hopping camps;
  skipping helpers is what left "one creep fighting, the rest standing there" the moment the
  creep that pulled the camp stopped. A creep's meld takes its Hold with it however the meld
  ends (`breakInvisibility`) — a Hold that outlived one at dawn froze the Nightcrawler at its
  post for the rest of the game.
  To settle what a creep casts, MEASURE it: [`tools/creep-lab/`](tools/creep-lab/README.md) builds a
  map that runs on the original client and logs every cast.
- **Score screen:** read [`docs/score-screen.md`](docs/score-screen.md) before touching
  [`src/sim/matchStats.ts`](src/sim/matchStats.ts), [`src/ui/scoreScreen.ts`](src/ui/scoreScreen.ts)
  or `MapViewerScene.leave`. EVERY quit shows it, mid-match too (the stats so far) — except a
  quit button whose `doScoreScreen` is false and Exit Program — and NOTHING is counted once the
  match is decided, Continue Game or not (`MatchStats.freeze`; the clock stops there too). No file
  says what a column counts, so the rules are warcraft3.info 394's, and the one that proves them
  is that the four starting Unit Scores (1005/965/945/825) come out of `UnitBalance.slk` EXACTLY.
  Only the authority counts; a LAN client is handed the table inside the dialog that ends its
  game, or ASKS for it (`scorereq`) when it quits mid-match — never in a snapshot. Two traps in the art: the sort highlight is an
  ADD texture on opaque black (`addedLight`), and the FDF's SCROLLBAR turns the panel into a
  scroll frame unless it is removed.
- **Auto Camera (observers):** read [`docs/auto-camera.md`](docs/auto-camera.md) before touching
  [`src/game/autoCamera.ts`](src/game/autoCamera.ts) or the observer's checkbox. The CONTROL is the
  game's (`ObserverPanel.fdf` `ObserverCameraCheckBox`, label `REPLAY_CAMERA` = "Auto Camera");
  what it DOES is ours (issue #167) and every number says so. The two rules that make it usable:
  it HOLDS `MIN_HOLD` seconds after a pan whatever starts elsewhere, and it notices the observer's
  own hand by the focus not being where it left it (`confirm` runs after the map clamp, or the edge
  of the map reads as a hand). A MELEE opening is a timed TOUR of every base (at 0:00 nothing
  weighs anything, so it used to fix on whichever base trained the first hero), and a target past
  `SNAP_DISTANCE` is CUT to rather than panned. `?dev&map=…&observe` boots straight into an
  observed match.
- **Observer HUD:** read [`docs/observer-hud.md`](docs/observer-hud.md) before touching
  [`src/ui/observerHud.ts`](src/ui/observerHud.ts), [`src/game/observerView.ts`](src/game/observerView.ts)
  or `WorldSnapshot.watched`. A watcher gets no console: production/army/upgrades top left, a
  scoreboard either side of the medallion, minimap + a four-column hero panel + a minimal
  selection along the bottom (issue #168; the LAYOUT is the developer's pick, the parts are the
  game's). Every panel is the tooltip frame drawn the command tooltip's way (fill = element,
  stroke pulled `--tt-bg-inset` OUTSIDE it); clipping the fill to the border box leaves a ring of
  map between them. A player's payload carries only its OWN bank, research and dead heroes, so a
  LAN watcher reads everyone's from its own lane (`watched`, built for bench seats alone). APM is
  counted at `Authority.execute` per GESTURE (a group order is one action; a selection is the
  stateless `select` command) and is ours (a one-minute window).
- **Gamepad:** read [`docs/gamepad.md`](docs/gamepad.md) before touching
  [`src/ui/gamepad.ts`](src/ui/gamepad.ts) or a `:hover` rule. WC3 has no controller support,
  so the MAPPING is the developer's (issue #162), but what a button does is the game's: a
  button with a key IS that key (O Escape, Triangle Space, L1 "-", R2 F8, Start F10 — Escape
  during a cinematic, which skips it — Select F9), and the stick and X/R1 are a drawn cursor dispatching real pointer events with
  `pointerId: 1`, so every existing gate applies unchanged. `:hover` cannot see that cursor:
  ask `isHovered(el)`, and give a hover glow a `.pad-hover` twin. The OS pointer is hidden by
  a transparent `#gamepad-veil` over the page, never by a global `cursor: none`: the drawn cursor
  READS the page's `cursor:` values, so a global rule would hide it too. The D-pad walks every
  MENU with a gold box (`FOCUSABLE`, read off the page: visible, enabled, on top at its centre —
  a new kind of clickable control needs adding there) and drives the command card only in a
  match with no menu or dialog up.
- **Voice Control:** read [`docs/voice-control.md`](docs/voice-control.md) before touching
  [`src/voice/`](src/voice/) or `game/voiceActions.ts`. Hold "." and speak; it is OURS end to end
  and has NO language model in the loop: Whisper (small.en only — a base.en "Fast"
  pulldown was tried and removed — fetched by the Options row's download, int8 ONNX in a
  transformers.js worker) transcribes,
  PRIMED with the names on screen, and a deterministic parser maps the text — tolerating sound-
  alike spellings — onto the click/hotkey paths, so it cannot cheat. The ONNX runtime is bundled,
  never fetched from a CDN, and only runs multithreaded on a cross-origin-ISOLATED page (the dev
  server and `electron/server.mjs` send COOP/COEP): one thread is 4.7 s a command, eight 1.4 s.
  "Here" is the middle of the SCREEN (the mouse only when said). While it is on, our units wear
  NAME TAGS ("Fiend 4", a number per unit for life, shown only with two or more of a kind) so a
  body can be said, and "," toggles a hint box; an order spoken to an army rides the camera on
  its first hero. "Gather" asks the sim's worker profile, never "is it a worker" (the Ghoul).
- **Never edit the install's UI files.** `UI\FrameDef\` is the player's. A control OpenWar3 needs
  that the 2003 UI has no frame for goes in [`src/overrides/`](src/overrides/) — our own FrameDef
  files, layered onto the screen at mount through `mountFdfScreen`'s `overrides` option — and its
  README is the contract.
- **Gameplay constants live in one place.** Every number the game itself keeps in `Units\MiscGame.txt` /
  `Units\MiscData.txt` / `Scripts\Blizzard.j` belongs in [`src/data/gameplayConstants.ts`](src/data/gameplayConstants.ts),
  under its **exact file key** (`MISC_GAME.GuardDistance`, `MELEE.MELEE_STARTING_GOLD_V1`). Never re-type such a value as a
  literal at its use site, and never hand-transcribe something the game derives — the damage table and the XP curves are
  computed from the raw `DamageBonus*` lists and `f(x) = A·f(x-1) + B·x + C` formulas so they cannot drift.
- **Closed SLK domains are enums**, not strings — `AttackType`, `ArmorType`, `WeaponType`, `MoveType`,
  `PrimaryAttribute`, `PlayerSlot` in [`src/data/enums.ts`](src/data/enums.ts). Parse once at the SLK boundary
  (`toAttackType(...)`), then let the compiler carry it. A stringly-typed `atkType1` silently degrades to a 1.0 multiplier.
- Match the surrounding code's comment density and idiom — this codebase documents *why* (and its WC3 source) inline.
