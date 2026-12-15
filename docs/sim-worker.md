# The match's world in a worker

On a phone the page's one thread drew the frame AND stepped the world, and in a big fight the
world won: Mini RPG's sliced 20 Hz step on a Snapdragon 835 cost 25–45 ms, the frame rate fell
to 16–40. The world now runs in a Web Worker of its own, and the page only draws it.

On by default where `mobilePerf()` holds (the Android app); `?simworker` / `?simworker=0` in the
address force it either way, and a profiling build's `nosimworker` switch turns it off.

## Shape

The worker is a **LAN host whose one player sits at the page**, and the page is that host's
**LAN client** (docs/multiplayer.md: `RtsController.frozenClient`, snapshots, the command
funnel). Everything a LAN match already carries crosses the same way, over a `MessagePort`
(`simWorker/portChannel.ts` is the `MatchChannel`): snapshots every step, fx, deaths, notices,
refusals, commands, score tables. What a LAN client never needed, because its player was not the
host's own, rides beside it (`simWorker/protocol.ts`):

| | |
|---|---|
| `sw-after` | after every snapshot: the rest of the units' records (`fieldLane.ts`), the map script's presentation (`forward.ts`), the script's lists the scene draws from (`uiLane.ts`: floating texts, dialogs, quests, boards, leaderboard, countdowns), food |
| `sw-sel`, `sw-cam`, `sw-input` | page → worker: the selection, the camera (what `GetCameraField` reads), what the player does that a script listens for (dialog buttons, keys, chat, frames, trackables, Esc) |
| `sw-fold` | page → worker: a scoreboard's corner button (the worker's board update would undo a fold made on the page only) |
| `sw-pause`, `sw-speed`, `sw-boost`, `sw-cheat`, `sw-cheatsel` | the page's pause (and a hidden page), Game Speed, the dev tools' sim speed, cheats |
| `sw-save` | a saved game is the worker's match written down |
| `sw-lock` | a summon's Birth clip length, which only the page's model knows |

`RtsController.localLink` marks both ends: the wire is a page and its own worker, so the match is
single player in every rule (cheats allowed, pause and speed the player's, no "multiplayer game"
refusals), and the wire stays up after Victory (Continue Game).

## The worker

`simWorker/worker.ts` → `host.ts`. The worker runs the SAME scene (`MapViewerScene`) on a viewer
with no picture (`headlessViewer.ts`: the object tables and the map's facts, every model "not
there", so units are records with no body) and a stand-in DOM (`shims.ts`: `NOTHING` answers any
call). Its frame (`simWorkerRole === "host"`) is the step and the books; the camera, HUD, models,
ground, overlays and floating texts are skipped, and the queues the drawing empties are emptied.

It is laid out the way a saved game is loaded: the page captures its own match at the start
(`encodeMatch` + `captureScene`, docs/save-games.md) and the worker starts the map with that save
pending. So the worker never reads the install for the boot's art, and it is exactly the page's
match at the hand-over (same ids, same random streams).

The install: the page reads through `RecordingDataSource` (`memoryVfs.ts`) and hands over what a
host reads — every text table, script and pathing texture (`eagerFiles`), ~650 files, ~16 MB. A
worker cannot open the install itself (on Android the page reads it through a bridge only the
window has). A file asked for that was not handed over is reported (`missing`).

## The page

`simWorker/client.ts` `offloadSim`, from `main.ts` once the match is laid out and held at the
loading screen. The page's world becomes a record store; payloads write it, its poses glide at
60 Hz; commands are applied for the page's own picture (the card's next page, the gold) and sent,
as a LAN client does. The script's presentation hooks run on the page in the order they ran in
the worker, once the page has drawn the snapshot they came after.

A hand-over that fails (the worker does not come up in 60 s, a Lua map, a replay, a LAN match)
leaves the world on the page, as before.

## Limits, each known

- `TriggerWaitForSound` / `GetSoundIsPlaying`: the worker plays nothing, so no sound is ever
  pending or playing there (a sound's line does not hold a thread).
- `BlzGetUnitAnimationDuration` answers 0 (no body in the worker).
- A summon is held a second in the worker until the page reports its Birth clip.
- Frames (`BlzCreateFrame`) and trackables a script makes after the start are not mirrored yet.

## Measured

Test phone (Snapdragon 835), Mini RPG, a fight with ~500 units on the map: the page 52–56 fps
(32 with the world on the page), the worker 53–80 % of its thread at 20 steps a second.
