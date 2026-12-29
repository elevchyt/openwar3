# The rules on a thread of their own

In a match played alone the rules (the sim, the map's script, the computers, fog, path searches)
can run on a thread beside the page, which then only draws and listens. A step of a large battle
takes many milliseconds, and on the page's own thread every one of them is a frame that comes late.

**It is a LAN game with yourself.** The thread runs the real `MapViewerScene`, headless, as the
HOST, with nobody playing on it: its own seat is the observers' (`observerBase`). The page is that
host's one CLIENT, over `postMessage` in place of a socket. So nothing about commands, snapshots,
fog or smoothing is new here, and what a LAN client may not know, the page does not either.
`docs/multiplayer.md` is the reference for all of that; this file is only what differs.

| File | What it is |
|---|---|
| `src/rules/eligible.ts` | which maps may (`plainMeleeScript`) |
| `src/rules/rulesThread.ts` | the page's end: starts the worker, is the wire, `ask`s it |
| `src/rules/rules.worker.ts`, `hosted.ts` | the thread's end: mounts the install, hosts the match |
| `src/rules/noPage.ts` | the little of a page (`window`, `document`, timers) the engine asks for there |
| `src/rules/messages.ts` | everything that crosses |
| `main.ts` `rulesStayBecause` | which matches do |

## When it is used

One person against computers, on a plain melee map, with at least 4 cores, 8 GB and a 64-bit
browser engine, not on a phone. Everything else (LAN, campaigns, custom maps, observed matches,
replays, a loaded game, a `?dev` boot) keeps its rules on the page, as before. `?rules=thread` and
`?rules=page` say so outright; an ineligible map stays on the page even when told `thread`.
If the thread cannot start, the match is played on the page.

A **plain** map is one whose script does no more than a melee map's: the melee library and the
World Editor's own item drops. What a script puts on a screen has to be carried across, and what the
player does to a script has to be carried back. The melee library's dialogs, lines, timers and pings
are. A cinematic, a sound, a trackable or a key the map listens for are not, and such a map would
quietly lose them. That is the rule to widen, one kind of thing at a time.

## What differs from a LAN game

`RtsController.alone` is true on both ends, and `MapViewerScene.rules` (the page) or `rulesHere`
(the thread) says which end this is.

- **What only one player may do is asked for.** Cheats, game speed, the dev panel's units, alliances,
  resources and dialog answers go through `RulesPort.ask` to `rulesAsked`. A cheat that is a switch is thrown
  on the page too, since the panel wants its state back at once; its effect is the thread's alone.
- **A pause is a stop.** The page tells the thread to hold whenever it is paused or cannot be seen
  (`syncRules`), as single player always has.
- **Several steps in one frame** (Sim Speed) send one snapshot, the last (`MatchLink.hold`).
- **The end of the match does not close the wire**, so Continue Game goes on with the real match.
- **Replays** are recorded on the thread, as though by the player's own machine, and handed over
  when the match closes (`endOnThread`, `keepThreadReplay`). Playback is in the page, and its state
  checks are what prove that the thread plays the same match as the page would.
- **Saved games** are written on the thread with the controller posing as the player's
  (`RtsController.asPlayer`), and the page adds what only its screen knows: camera, music, mixer.
  A loaded game is played in the page.
- **The match log** is kept on the thread and written through the page, which has the door to the disk.
- **The thread draws nothing**, so its camera looks at nothing (`updateCamera`): culled bodies work
  out no skeletons. Nothing in the rules may read a skeleton.
- **A thread that dies** says nothing. The page asks it something every second, and after
  `RULES_SILENCE` (15) unanswered ones ends the match with the game's own "disconnected" dialog.

## What it costs

A second copy of the world and of the parsed tables: about 450 MB. The archives are not copied (a
`File` or an `ow3-install://` address travels, not its bytes), and pictures are left out
(`CascFiles.leaveOut`). What the player sees is drawn from snapshots, as on a LAN client:
about 70 ms behind the rules, except that a unit of one's own sets off at once.

## Measured

450 units fighting on Echo Isles at 1920×1080, dev build, same machine, separate runs:

| | frames a second | slowest 5 % | slowest 1 % |
|---|---|---|---|
| rules on the page | 43–61 | 38–48 ms | 52–61 ms |
| rules on the thread | 93–109 | 17–20 ms | 29–43 ms |

The figures are of separate runs and swing by a third, so read the gap and not the digits. A quiet
match gains nothing: there was nothing in the way.
