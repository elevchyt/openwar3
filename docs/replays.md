# Replays

Issue #158. Every match that runs on this machine's sim is recorded, and a recording can be
watched again, as an observer, on the observer HUD, with a replay panel to pause, change speed
and go **back** in time — which the original never could.

| | |
|---|---|
| [`src/game/replay.ts`](../src/game/replay.ts) | the file format, the recorder, the player |
| [`src/game/replayHash.ts`](../src/game/replayHash.ts) | the state check, and (dev) the state dump behind it |
| [`src/game/replaySink.ts`](../src/game/replaySink.ts) | where the files go — the desktop shell or the dev server |
| [`electron/replayStore.mjs`](../electron/replayStore.mjs) | the one writer: `replays/` in the data folder, or the repo's `.replays/` under `pnpm dev` |
| [`src/game/replayUpload.ts`](../src/game/replayUpload.ts) | the uploader (to the collection service) |
| [`replays-server/server.mjs`](../replays-server/server.mjs) | the collection's door: checks the file, files it in the Railway bucket |
| [`src/game/replayState.ts`](../src/game/replayState.ts) | the state track: the match once a game second |
| [`src/ui/replayPanel.ts`](../src/ui/replayPanel.ts) | the replay panel in the observer HUD |
| [`src/ui/fdfViewReplay.ts`](../src/ui/fdfViewReplay.ts) | the View Replay screen |
| [`src/ui/saveReplayDialog.ts`](../src/ui/saveReplayDialog.ts) | the score screen's Save Replay panel |
| [`electron/dataDir.mjs`](../electron/dataDir.mjs) | the data folder the replays live in |
| `MapViewerScene.beginReplay` / `replayApply` / `replayStepDone` / `closeReplay` | the scene's half |

## A replay is the inputs, not the picture

A Warcraft III replay stores no video. It stores how the match was set up and every input the
players gave it, and watching it is re-simulating the match. Ours is the same, and the engine was
built for it (docs/multiplayer.md Phase A): the sim advances in whole steps, 20 a second (`simTick`, `src/game/simRate.ts`),
every roll comes off one seeded stream, ids come from the map rather than from load order, and
every action any seat takes passes through ONE door, `Authority.execute`.

An INPUT is anything that changes the match and does not come out of the match:

| kind | recorded at | replayed through |
|---|---|---|
| `cmd` | `Authority.execute` (`onCommand`), every seat — **the AIs included** | `RtsController.executeReplay` |
| `chat` | `deliverChat`, the authority's routing | `deliverChat` (the map hears it again; the watcher reads it) |
| `ping` | `deliverSignal` | `showSignal` (a watcher sees everybody's) |
| `sel` | the script's selection pump (`pumpMapScript`) | the same pump, from the file |
| `dlg` / `frame` / `pev` | `Interpreter.inputTap` — a dialog button, a frame event, a player event | the interpreter's own `fire*` |
| `cheat` / `cheatsel` | `RtsController.onCheat` / `onCheatSelected` | `cheat(kind, player)` / `cheatSelected(kind, ids)` |
| `lock` | older recordings only: a summon's Birth clip once held it, read off its MODEL | ignored — a summon acts at once |
| `ally` / `give` | the F11 Allies menu — it writes onto the match directly, never through `execute` | `setPlayerAlliance` / `transferResources` |
| `settle` | `captureSave`, when taking a save landed a path search early (`SimWorld.settleForSave`) | `settleForSave` at the same step and phase |
| `file` | the FIRST `Preloader` read of each path, with what it found (`PreloadDisk`, game/preloadFiles.ts) — a map's save code is on the player's disk, not in the map | read up front: playback's `Preloader` answers from these and never the disk, and its `PreloadGenEnd` writes nothing (the game rewrites the files on a replay; that would put an old match's codes over the player's newer ones) |

A `cmd` the authority REFUSED is recorded too, marked `no` (replayed, it is refused again). Two
kinds are NOTES rather than inputs and do nothing on playback, where the pace is the watcher's:
`pause` (who paused or resumed) and `speed` (Game Speed, and the dev tools' Sim Speed).

What is NOT an input replays itself: the map's triggers, timers and orders (they go through the
authority's own methods, never `execute`), the creeps, and a map's own AI SCRIPT (a campaign's
`.ai`, Monolith's creep players), which orders through the same engine hooks the triggers do and
therefore RUNS on playback — what it passes through `execute` is not recorded (`inScriptAi`).

The computers of the race AIs and Computer+ are SEATED on playback but never think
(`RtsController.replayAiInputs`): their decisions are in the file, handed back at the point of the
step they were made. A change to an AI therefore never breaks an old replay.

### When: the step and the PHASE

Every input carries the step it landed in (`t`, counted from the match's own start, not the
scene's) and the phase of that step (`Phase`): between frames, at the start of a step, inside the
controller's AI block, after it. Order inside one step is part of the match — a computer decides
after the inputs that arrived between frames and before the world steps — so playback hands each
one back at the same point (`replayInject`).

## What had to change for it to be exact

Two things in the engine depended on how fast THIS machine was, and each made every replay part
from its recording within seconds:

1. **The world stepped during the loading screen.** Setup is seconds of the map's art streaming
   in, and the frame loop kept stepping through it — a critter's wander clock, set on its first
   step, was different every time. The world is now held from the moment `loadMap` makes it (the
   hold that already existed for "press any key", taken earlier): built and adopted while held,
   begun on the release. It was first taken in `beginMatch`, and that left a gap: the setup
   between `loadMap` and `beginMatch` is awaits, and a frame there stepped the world ONCE. Step
   zero then came a step late and the world's clock (`elapsed`) a step ahead, which shifted every
   unit's acquire scan (`acquireRearm`). A playback that did not take the same stray step parted
   at the first fight against creeps (found by the headless test tool, docs/headless-tests.md).
2. **A unit came into existence when its MODEL arrived.** A building's foundation, a summon, an
   entangled or haunted mine were made in `spawnUnit`'s `.then` — a browser fetch, which with
   several steps to a frame (a boosted sim, a slow frame) landed a few steps later. They are now
   made on the step (`spawnUnitNow`: the record, its pathing stamp, its decal) and the body streams
   in behind, as trained units and script units already were; a script-created building's stamp
   goes down on the step too.
   Nothing about a summon comes from its model any more: it acts from the step it exists on.

## The state check

Every `CHECK_EVERY` steps (ten game seconds) the recorder hashes the world (`stateHash`: the
roll count, every unit's type, owner, position, life, mana and order, every bank), and playback
compares at the same step. A mismatch is logged once (`[replay] the match has parted…`) and the
panel's timeline turns red. In a DEV build the recording also keeps the state BEHIND each check
(`DUMP` section, `stateDump`), and a parted playback prints the first units that differ
(`diffDumps`) — that is how both of the fixes above were found. `?dev&replaycheck=10` checks every
ten steps instead, to find the very step a playback parts at (both runs must use it).

Verified: two Insane Computer+ players on Echo Isles, 16:51 of game time (4 669 inputs), recorded
at 100× Sim Speed and played back with all 100 checks passing; and the first 94 s checked every
ten steps (565 checks) at 40×.

## The file

`.o3r`. A magic (`OW3R`), a format number (`REPLAY_FORMAT`, bumped only when an old reader could
not read the new file), then tagged sections `[tag:4][length:u32][gzip'd JSON]`: `HEAD`, `EVTS`,
`CHKS`, `INPT` (the input tracks, below), `STAT` (the state track, below), `ENDS` (the result),
and in a dev build `DUMP`. A reader skips a tag it does not know, so a new section is not a new
format. Measured, two Insane Computer+ players on Echo Isles for ten minutes: 186 KB in a dev
build — `STAT` 138 KB, `EVTS` 21 KB (2 065 inputs), `DUMP` 25 KB, the rest under 2 KB.

The header holds the OpenWar3 version, its commit and its SIM FINGERPRINT (below), which game
files were mounted (`casc-1.30.4…`, `…-downgraded`, `mpq-1.29.2-normalized`), the map (its install path, name and a hash of its bytes —
the same name is not the same map), the lobby's config RESOLVED (the seed it rolled with, every
Random race already rolled), every seat as `human` or `computer` (and which AI, at what
difficulty), whom the recorder was (`GetLocalPlayer` answers with it on playback), the edition and
the patch level.

## The input track

What a person did with their hands and eyes, which the commands do not say (`game/inputTrack.ts`,
`ui/inputSource.ts`): the camera (target, zoom, rotation, six times a second), the cursor (ten),
every selection change and HOW it was made (click, box, double-click, group, Tab…), control
groups, and where each command came from (hotkey, card, smart click, minimap, voice, gamepad),
with the keyboard scheme. One track per person, taken on their own machine; a LAN client sends
its own to the host in batches (MatchLink `inputs`), checked sample by sample there. Taken in
MULTIPLAYER matches only, and always there (the developer's call — it retired the "Share Replays"
option that used to gate it): the track starts when the match link attaches
(`MapViewerScene.attachMatchLink` → `beginInputTrack`), which is also when the host writes its
anonymous install id onto its own seat. Every other person's id rides their input-track batches
(MatchLink `inputs`, an optional `id` — no protocol bump) and the host writes it onto the seat the
batch came from (`takeInputs`), so every PERSON in an uploaded replay carries one. A
single-player match records no input track and no id.

## The collection

Every MULTIPLAYER match's replay goes to the collection, and no single-player one does: the host,
the one machine that records the match, offers it to the uploader as the match closes
(`replayNetworked`, set when the host's match link attaches) — the same file it hands every peer.
There is no switch; the "Share Replays" option that once asked is gone. A client never uploads:
the host's copy is the match's.

The replay is POSTed to `https://openwar3-replays-production.up.railway.app/replays` — the
`openwar3-replays` service in the same Railway project as the three relays, deployed from
`/replays-server` (its own watch path, so a change to it never redeploys a relay and drops a
lobby). It goes live with a RELEASE and not with a push to `main`: Railway follows the branch
`replays-release`, which only `.github/workflows/servers-release.yml` moves, to the folder as it
stands at the published tag. Never push to that branch by hand; to deploy or go back to a given
release, `gh workflow run servers-release.yml -f tag=vX.Y.Z -f service=replays`. It files the replay in that project's private bucket `replays` (Amsterdam) as
`replays/<day it arrived>/<install id>_<version>_<random>.o3r`, reaching it over the S3 API with
the bucket's own variables referenced onto the service. The door is anonymous (there is no
account to sign), so it checks the FILE instead: the `OW3R` magic, a format number that matches
the `x-ow3-replay-format` header, gzip'd sections that tile the file exactly with `HEAD` first,
a UUID install id, at most 8 MB — and at most 60 stored replays per address an hour. Its status
tells the uploader what to do with the file: a 4xx other than 408/429 is FINAL and the file is
dropped (the queue drains in order, so a file refused for ever would otherwise jam it), and
anything else keeps it queued for the next launch. A dev build (`pnpm dev`) sends nothing unless
`VITE_REPLAY_UPLOAD_URL` names a door, so test matches stay out of the collection; run the door
locally with `node replays-server/server.mjs` (without the bucket variables it answers 503 after
the checks). Railway bills the bucket by storage alone ($0.015/GB-month; S3 calls and bucket
egress are free); the service's upload traffic to the bucket is ordinary service egress.

### Getting them back: Download Replays

The same door hands the collection back out, to the View Replay screen's globe button (beside
the title — the glue's tiny socket and an iconic button, built as the Options screen's hotkey
editor button is, `src/overrides/ui/ViewReplayScreen.fdf`) and the **Download Replays** dialog it
opens ([`src/ui/replayBrowser.ts`](../src/ui/replayBrowser.ts), `ReplayBrowserDialog.fdf`): a
table with a filter over each thing a replay is found by — map, player, race, OpenWar3 version —
nine rows a page, prev/next. One click on a row downloads the replay into the replay folder's top
level (`ReplaySink.add`, never over a file already there; named `<map> <date> <time>`) and the
View Replay list goes to it.

- `GET /replays?map=&player=&race=&version=&page=&size=` → `{ rows, total, versions }`, newest
  first. A row is what the replay's own `HEAD` says (map, each seat's name, race, team, colour,
  the version) plus the length off `ENDS`. `race` is one of the four or `random` — a seat whose
  lobby said Random, which the recorder keeps as `config.slots[].random` beside the rolled race —
  and beside `player` it is about THAT player's seat. The dialog shows a rolled race as its symbol
  with a die in front ("Random — rolled Orc").
- `GET /replays/<id>` → the file.

The list is an INDEX held in memory and saved to the bucket as one object (`index/v1.json`): a
restart reads that and then only the replays it has not seen. The bucket itself stays private,
and two things never leave through the door: the bucket KEY (it carries the uploader's install
id; a row's `id` is a hash of it) and the per-seat anonymous ids, which are taken out of the
`HEAD` of every copy handed out (`forDownload`). Everything else in a replay — the names the
players typed, their chat — is what a replay is. A dev build reads the real collection (browsing
adds nothing to it); `VITE_REPLAY_BROWSE_URL` names another door, and
`LOCAL_DIR=<folder> node replays-server/server.mjs` stands a folder in for the bucket, which is
how both directions are tested without it.

## The state track

A replay is exact without it, but reading a thousand matches by re-simulating each to find out
where the army was is the slow way round, and a much later OpenWar3 may not re-simulate an old
replay exactly. So once a game second (`STATE_SECONDS`, ours) the recorder also writes what the
match LOOKED like (`StateTracker`): per unit `[id, type, owner, x, y, facing°, hp, mana, order,
target, hero level, seenBy, items]`, per player `[gold, lumber, food used, {upgrade: level}]`,
every death `[victim, type, owner, x, y, killer, killer type, killer owner]` and each Computer+
player's `[build, mode, target, squad food, creeping, final]`. `seenBy` is one bit per player —
who had eyes on the unit — so a reader can learn from what a player KNEW rather than what was
true. It is a
DELTA track — a sample holds the rows that CHANGED since the last one and the ids that are gone,
rounded to whole numbers so a unit drifting a hair is not news — and `expandStates` turns it back
into full pictures. It is the bulk of the file (above): about 14 KB a game minute in a one-on-one.

## Where it goes

The desktop app keeps them in `replays/` in OpenWar3's own data folder (`%APPDATA%\openwar3`,
`~/.config/openwar3`), beside `settings.json` and the match logs, and never in Warcraft III's (the
developer's call). That folder holds only OpenWar3's own files; the browser engine's — including
the Local Storage the options and profiles live in — are in `Chromium/` under it
(electron/dataDir.mjs, which moves an older install's files there on its first launch). Every
match that recorded leaves `LastReplay.o3r` (WC3's `LastReplay.w3g`), overwritten by the
next. A campaign chapter is not recorded.

**A LAN game** is recorded by the HOST alone — the one machine that simulates the match whole —
and every other player gets the host's file when the game ENDS, and only then (the developer's
call; nobody can ask for it mid-match). When the match is decided, the host stamps the "over"
dialog it relays with `replay` and then sends the file (MatchLink `replaypart`, 48 KiB pieces,
addressed so it rides each peer's direct lane); the client keeps its wire up until it has
arrived (`awaitPeerReplay`, at most 30 s) and keeps it as its OWN `LastReplay` — and in
`Autosaved/` under its own option — so its score screen's Save Replay saves it. A host that
leaves mid-match ends the game for everybody, so it sends the file then, as it stands. A client
that quits mid-match gets none. Only the host's copy is offered to the uploader.

Getting it there found a bug in the direct links: `RTCPeerConnection.close()` throws away what
its data channels still have queued, so the last messages before a hang-up were lost whenever the
lane was direct. `DirectChannel.close` now waits for the lanes to drain (`DRAIN_MS`, then
`CLOSE_GRACE_MS`) before it tears them down.

Verified live with two headless clients on Echo Isles: three decided matches out of three handed
the replay over (it failed two in three before the drain fix), and a host quitting at 2:31 left
both machines the same 8 537-byte file, which played back with 15 of 15 checks passing. The
recordings hold both seats' commands and chat. Custom maps: six minutes of DotA v6.77b AI (its
computer heroes are the map's own triggers, so one recorded input) passed 36 of 36 checks, and
six minutes of WarChasers with a Computer+ party passed 37 of 37. Under `pnpm dev` the folder is the repo's `.replays/` (gitignored); `?dev&replay` (or
`&replay=<name>`) watches one, mounting its map.

Two of the game's own screens keep and find them:

- **Save Replay** on the score screen opens the game's `SaveReplayPanel` (ScoreScreen.fdf): the
  replays already saved, a name box, Save / Delete / Cancel, asking before it overwrites or
  deletes (`OVERWRITE_REPLAY_MESSAGE`, `DELETE_REPLAY_MESSAGE`). It copies the match's
  `LastReplay` under the name, after waiting for that file to be written; the button then reads
  "Replay Saved". It is shown only when the match was recorded. The name offered is the map's
  and when it was played (`Bandit Ridge 2026-11-13 03-37-19`), so a second save off the same map
  does not land on the first.
- **View Replay** (Single Player) lists the folder — `LastReplay`, the saved ones, and the
  game's `Autosaved` folder as a folder row — and shows the highlighted replay's map and player
  count in the summary pane. A map is named by its PATH in the install (`startGame`'s `mapPath`)
  and found again under any folder by its file name; 0.3.84 recorded a skirmish map's DISPLAY
  name instead ("Bandit Ridge"), which `replayMapPath` still matches by its words. A replay whose
  map is not installed shows the recorded name and, as the game does, keeps View Replay live and
  answers it with `NETERROR_CANTFINDREPLAYMAP` naming the file.
  One recorded by another OpenWar3 asks first, in the game's own words (`REPLAY_CONFIRM_DESC`,
  the recorded and the running build).
  Under "Number of Players" the replay's PLAYERS are listed out of its header (ours — the 2003
  screen has no frame for it; `src/overrides/ui/ViewReplayScreen.fdf` adds the box): grouped by
  team as the loading screen groups them (`TEAM_FORMAT`, no heading on a one-team match), each
  with its colour and the race symbol the Allies dialog wears, then the watchers under
  "Observers". More than fit scroll under the glue's own `StandardScrollBarTemplate` (the FRAME is
  handed a SCROLLBAR, `buildScrollFrame`). The HIGHLIGHTED row carries a trash can at its far
  right (Lucide's `trash`, the list's row action) that deletes the file from this machine after
  the game's own `DELETE_REPLAY_MESSAGE` — the question the score screen's Save Replay asks. A
  RIGHT CLICK on any replay raises the same Delete beside "Open file location"
  ([`context-menu.md`](context-menu.md)), without picking the row.

## Watching one

The observer HUD (docs/observer-hud.md), with the REPLAY PANEL where Auto Camera stood
(`src/ui/replayPanel.ts`, one panel above the selection, its width — the developer's pick of three
layouts): pause, the game's own speed buttons (`ReplaySpeedUpIcon` /
`ReplaySpeedDownIcon`, keys `+`/`-`, ¼× to 16×), restart, fifteen-second skips both ways, a
timeline to click or drag, and the game's `ReplayFogCheckBox` beside Auto Camera — on, the match
as its players saw it (a watcher's viewpoint counts every player's sight, `Viewpoint.revealsForOwner`),
off, the whole map. Every recorded chat line and ping is shown. The replay stops at the end of the
recording: past it nobody's inputs exist.

A seek FORWARD races (`advanceSim`: the steps owed to the target, a frame's budget at a time,
silent). A seek BACK lays the match out again and races from a SAVE POINT the replay took of
itself on the way (below), carrying the camera, speed, fog, pause and Auto Camera across
(`MeleeConfig.replayResume`). A PAUSED replay keeps running the entry sync (`settleHeld`) so the
bars, the hover and the fog follow the camera as the watcher pans.

### Going back: keyframes (issue #454)

A match only runs forward, so going back means laying it out again — and it used to be laid out
from its START and raced the whole way (6:00 → 3:00 took 11.6 s). Now, as a replay plays or
races, it takes a KEYFRAME every thirty game seconds ([`src/game/replayKeyframes.ts`](../src/game/replayKeyframes.ts),
`MapViewerScene.replayKeyframe`): the match as a saved game writes it (docs/save-games.md), the
world, the controller and the map's JASS VM with its sleeping threads. A seek back loads the
nearest one at or before the target and races only the rest — and it loads it IN PLACE
(`MapViewerScene.loadKeyframeInPlace`): written over the very match being watched, with the map,
its models, the sounds and the music left standing, so there is no loading screen at all. Only
where that cannot be done does the replay lay the map out again (`main.ts` `rewindReplay`) and
load the keyframe on top the way Load Game loads a save, or race from the start with none.

A seek FORWARD into ground the replay has played or raced before does the same: it jumps to the
last keyframe before the target that is at least `KEYFRAME_JUMP_MIN` (5 game seconds) ahead, and
races only the rest — 0:50 → 5:33 in 0.46 s against a 19.4 s race. Into ground never played there
is no keyframe yet, and it races (taking them as it goes). And there is ONE seek at a time:
`seekReplay` refuses another while a race is under way, and the replay panel veils its transport
row and stops the timeline taking clicks for as long (`.rp.seeking`), still showing the progress.

- **The step and the phase.** A keyframe is taken at the END of a step (`replayStepDone`, after
  the step's last input and its state check), which is exactly where one step's inputs stop and
  the next's begin. On the load the step count starts there (`replayTick0`) and so do the inputs
  (`ReplayPlayer.seek`), so every input lands in the same step and phase it was stamped with.
- **Never on a busy step.** A save LANDS a sliced path search early (`settleForSave`), which
  would change the match being watched, so a keyframe due on a step with one in flight
  (`SimWorld.pathSearchInFlight`) waits for the next quiet step.
- **Nothing the recording did not do.** `EVENT_GAME_LOADED` is not raised on a keyframe load,
  and the keyframe's own camera and Fog of War box are replaced by the watcher's. The fog VEIL
  snaps to the loaded sight (`FogOverlay.snap`): it eases on the world's clock, so a PAUSED
  replay seeked back kept the map start's black veil over ground its watcher could see.
- **Memory.** Each is kept as the JSON it encodes to (a string the live match cannot alias):
  ~9 MB for a one-on-one at 2:00, ~13 MB at 4:40. Past 256 MB (`KEYFRAME_BUDGET`) the spacing
  doubles and the keyframes it no longer needs are dropped, so a long match still has them all
  the way back, further apart. They live in `main.ts` (a rewind rebuilds the scene) for as long
  as the replay is watched. Both numbers are ours.
- **Not on a Lua map**, or while the script holds a thread that cannot be written down
  (`saveRefusal`'s reasons): such a replay rewinds from its start as before.
- **In place is the same load.** `applySave` has one body for both; what differs is what it
  diffs against (the later match instead of the map's start) and three things a fresh layout
  never has. The PICTURE of the later match — its ground items, missiles, a script's effects,
  splats, images and bolts, its corpses — is taken down and re-made from the keyframe
  (`clearPictureForLoad`); a unit's body is KEPT where its unit is in both, with the clips it was
  holding let go (`RtsController.releaseClips`). Trees and mines go BOTH ways: one felled or mined
  out after the keyframe stands again, from what the map laid out (`layoutNodes`,
  `standTreeModel`, `standMineAgain`). And a model still STREAMING for the later match is
  dropped on arrival (`loadEpoch`) rather than attached to the loaded one.
- **Nothing writes the grid.** The pathing grid is the save's, written whole, with every felled
  tree and mined-out mine already out of it; the picture's bookkeeping (`nodeFootprints`) is put
  back to match it and never stamped. (The fresh-layout load used to stamp a script-raised mine
  a second time and release a mined-out one twice; it no longer does.)
- **Caches of the later match are forgotten**: the sight footprints (`VisionSet.forgetFootprints`,
  cast over a forest the load has changed) and the region pump's positions
  (`Interpreter.forgetRegionCaches`). Both loads do it.
- **Refused in place** (`inPlaceRefusal`) — laid out again instead — when the load would have to
  UNDO something it cannot: a script's own destructibles, a terrain edit made since the keyframe,
  a match already decided, a Lua map.
- **Cost.** Taking one is encoding the match, ~0.2 s at 4:40 on a niced headless run — a hitch
  every thirty game seconds while watching, the price of a save.

Verified: `tools/tests/replay-keyframes-test.cjs` (in `pnpm sim:test`) loads every keyframe of a
recorded headless match into an empty world and plays on with every check passing, and parts
when the player is seeked wrong. Live, a 5:15 two-Insane-Computer+ Echo Isles replay watched with
`?dev&replaycheck=10` (a check every ten steps): raced to 4:40, back to 2:15 and to 1:58 (each
from its keyframe), forward again — not one check failed. Headless under SwiftShader, every
rewind spent ~6.5 s laying the map out (the old path too); after that the keyframe rewind to 2:15
raced 15 game seconds in ~1.7 s, where the from-start rewind raced 135 in ~10.4 s.

IN PLACE, on a 6:35 two-Insane-Computer+ Echo Isles replay with `?dev&replaycheck=10`: the load
itself is 100–130 ms (parse and decode a 9–13 MB keyframe, reconcile the picture), so 6:33 → 2:30
took 0.1 s and 6:33 → 3:25 (a 26-second race from the 3:00 keyframe) 1.7 s, against ~10 s for
the same seek laid out again — and no check failed across four seeks back and the plays forward
over them. The state at 5:33 reached by a plain race from the start, by a forward jump and by a
race after a seek back is the same `devStateHash` all three ways. The whole match state (`devStateHash`, every root, every field) at step 12345 reached
in place is IDENTICAL to the one reached by laying the map out and loading the same keyframe; after
each load every unit has exactly one body, the corpses drawn are the sim's, and the felled trees
stand again and come down again. `tools/tests/replay-keyframes-test.cjs` also loads each keyframe over
the headless match's last step and plays it to the same end.

## Versions

A replay plays back exactly only on a build that simulates the same way. `tools/sim-fingerprint.mjs`
hashes every source file that can change a match (deliberately wide: sim, data, jass, patches, ai,
game, compat, world, vfs, the scene) into the header; View Replay plays a replay natively when
the version OR the fingerprint matches, so a release that only touched menus needs nothing.

Otherwise the desktop app watches it IN the recording version (`electron/replayBundles.mjs`):

- every release publishes `replay-bundle-<version>.zip` (the built page without the voice
  runtime, ~9 MB) and a manifest with its SHA-512 (`tools/replay-bundle.mjs`, run by `pnpm release`);
- the shell downloads it from OpenWar3's own releases, refuses a hash mismatch, and unpacks it
  into `<tmp>/openwar3-replay-<version>-<random>` with a marker file;
- it is served on its own localhost port and opened in a window with an in-memory session and
  the `ow3replay` bridge alone (`electron/replayPreload.cjs`: the replay's bytes, exit, nothing
  else); the player's options are written into that window's throwaway storage before its first
  script runs; the page boots straight into the replay (`src/replayBoot.ts`), no menus;
- the replay is handed over with the MAP PATH the running build found written into its header
  (`withMapPath`, electron/replayBundles.mjs): the window's page is the recording version's and
  finds a map only the way that version did, so a 0.3.84 replay — which named a skirmish map by
  its display name — was a black window in 0.3.84's own page until the shell did the finding;
- closing the window deletes the sandbox, and every launch sweeps leftovers (only folders with
  our prefix AND marker, never one whose owner process is alive);
- the bridge has a contract number; a bundle needing a newer one answers "update OpenWar3".

With no bundle to be had (the web build, a version that published none, offline) it is the
game's own "Incompatible Replay" question and the replay plays on this build. A replay from the
other edition says so and is not played.

Verified in the real shell against a local mirror: found, downloaded with progress, checked,
sandboxed, played with 10 of 10 checks, window closed, sandbox gone, main window back.
`pnpm app:test` covers the bundle, the name checks and the sweep; `pnpm sim:test` has the
record → file → replay round trip (`tools/tests/replay-roundtrip-test.cjs`).

## Not done yet

- A seek back that `inPlaceRefusal` turns down still lays the map out again (a custom map whose
  script made destructibles or edited the terrain, or a match already decided).
- A refused command records that it was refused, not why: the authority answers a boolean.
- The web build has no versioned paths: there is no shell to download another version's bundle
  into, so a replay from another build is the "Incompatible Replay" question.

## The web build

A plain web build has no disk, so its replays live in the page's own IndexedDB
(`browserReplays`, game/replaySink.ts — database `openwar3-replays`), keyed by the name the shell
would give the FILE and kept by the same rules electron/replayStore.mjs keeps them by: every
recorded match overwrites `LastReplay.o3r`, Options → "Automatically Save Replays" adds a copy
under `Autosaved/`, Save Replay keeps a copy under a name, the collection's Keep never overwrites
(" (2)", " (3)"…), and nothing is swept. It used to record nothing at all — View Replay was an
empty list and the score screen had no Save Replay button.

## The rate it was recorded at

A match runs its rules 20 times a second and a replay is played at the rate it was RECORDED at: the
header's `simHz`. A file without the field was made when every match ran at 60, and is played at 60
— its commands are stamped with step numbers, and step 3 000 is another moment at another rate.
Everything counted in steps is therefore derived from the replay's own rate, never from the
build's: a state check each `CHECK_SECONDS` (10), a developer's state each `STATE_SECONDS`, a
keyframe each `KEYFRAME_SECONDS` (30), the panel's clock and its seek. The replay service reads
`simHz` for a file's length too. Verified live on Echo Isles, two Insane computers, 8:20 at 20 Hz:
all 50 state checks pass, and seeks to 35 %, 80 % and 10 % land on the same match.

## Not on a phone

A single-player match in the Android app is not recorded: each step of its sim is sliced
over several frames, and an input landing between two slices has no place in a step that a playback
could put it back at ([`android.md`](android.md), "Performance on a phone").
