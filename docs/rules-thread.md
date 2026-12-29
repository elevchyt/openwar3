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
| `src/rules/rulesThread.ts` | the page's end: starts the worker, is the wire, `ask`s it |
| `src/rules/rules.worker.ts`, `hosted.ts` | the thread's end: mounts the install, hosts the match |
| `src/rules/noPage.ts` | the little of a page (`window`, `document`, timers) the engine asks for there |
| `src/rules/messages.ts` | everything that crosses |
| `src/rules/screenRelay.ts` | what a map's script does to the screen, written down there and done here |
| `main.ts` `rulesStayBecause` | which matches do |

## When it is used

One person playing alone, on any melee or custom map (JASS or Lua), with at least 4 cores, 8 GB and
a 64-bit browser engine, not on a phone. Everything else (LAN, campaign chapters, observed matches,
replays, a loaded game, a `?dev` boot) keeps its rules on the page, as before. `?rules=page` and
`?rules=thread` say so outright; `thread` does not move a campaign or an observed match.
If the thread cannot start, the match is played on the page.

## A custom map's screen

Both ends run the map's `config()` and `main()` with the same seed, so both start with the same
effects, music, boards, frames and handles. After that only the thread's script is pumped, and three
things carry what it does to a screen it does not have:

- **Hooks.** A script reaches the engine through one table (`EngineHooks`, jass/runtime.ts).
  `SCREEN_HOOKS` names the ones that draw, sound or move the camera: each call is written down on the
  thread (`ScreenRecorder`) and made again on the page (`ScreenPlayer`), in order, beside the snapshot
  of the same step. `RULES_HOOKS` names the ones that write the world, which the snapshots bring.
  A NEW HOOK THAT ACTS GOES IN ONE OF THE TWO, or `tools/tests/rules-relay-test.cjs` fails.
- **Tables** the script writes without a hook (floating text, quests, trackables, the resources it
  shows) travel whole, when they change.
- **Boards, frames and dialogs** go the way they go to a LAN player (docs/multiplayer.md "The map's
  screen"). A dialog the script takes down again is a message of its own (`DialogMessage.gone`).

What the player does to a script goes the other way through `rulesAsked`: keys, arrows, trackables,
the selection, the camera and the size of the window. The traps, each of them met:

- **The two ends number what they make apart.** An effect made after `main()` has one id there and
  another here, so the page keeps a table (`idOf`). Destructibles take the thread's ids.
- **A unit out of sight has no body here.** Its look (scale, tint, height) is kept and put on again
  when it comes back; a clip waits for the body and is played once.
- **The camera has two hands on it.** What the page says of its camera counts only once it has
  carried out the script's last move of it (`ScreenRecorder.newer`), or the two chase each other.
- **What the sim HEARS and SHOWS needs a lane.** The page's own sim does not step, so an event
  queue the page drained off it is empty for ever: hits, gunshots, chops, a tree's wobble, a rune's
  glow, Mirror Image's missiles and late refusals were all lost that way, here and for a LAN client.
  The rules' side drains every `sim.drain*` queue (`takeNoises`, `drainSimFx`) into `FxSnapshot`, and
  the page plays what arrives (`playNoises`, `drainFx*`). A new queue needs a lane there
  (`emptyFx`/`addFx`, and the fog filter in `matchLink.ts`), or nobody at the screen gets it.
  What only its OWNER is told (an alert, "Job's done.", research, a structure's upgrade, a unit's
  "ready" voice) goes in the other lane, `WireNotices` (`drainNoticesForWire` → `receiveNotices`).
  A notice may not be read off a record that changed: "upgrade complete" was read off `drainMorphs`
  and "ready" off `drainTrained`, both empty on the page, so neither was ever heard.
- **What the page predicts, an older payload undoes.** The page runs a click on its own records at
  once, and a payload built before the thread heard it is still on its way: written as it came, it
  took the change back and the next one made it again (a rally flag jumped, a unit in training
  blinked, a learned skill unlearned). [`src/game/predictions.ts`](../src/game/predictions.ts) watches
  every command, and a payload that has not counted it (`WorldSnapshot.ack`) is amended with what it
  changed BEFORE it is written. Its two tables sort every field a payload carries: `held` (the
  player's own choice, kept) or `rules` (a body, a wound: never guessed at, so the page's guess is
  taken back at once). A new field does not compile until it is sorted, and
  `sim-predictions-test.cjs` reads the command list out of the source. A LAN client is the same.
- **A script waits on sounds.** The thread's board is deaf but keeps time, off the files' own
  headers (`src/audio/soundLength.ts`).
- **The thread decodes no picture nobody sees.** Legion TD's load was 26 s longer for one minimap image.

Not carried: a frame's size and text where the script changes one of the game's OWN frames. A map
whose `main()` depends on something other than the seed would part the two ends.

## The check

`tools/tests/page-reach-test.cjs` (`pnpm test page-reach`, four seconds, no game files) asks the
TypeScript compiler what the page is missing, so that a gap fails a test instead of waiting to be
noticed in play. It fails on:

- a **unit field** the screen reads that no payload writes, directly or through a question put to the
  sim (`weaponVs`, `itemsLockedFor`), and the same for the records a unit carries;
- a **queue** of the sim's (`drain…`) with no route, or a payload lane one end never fills or the
  other never empties;
- a **sound or a picture** made in code a client never reaches (below `if (frozenClient) return`).

Each is answered by sending it, or by a row in the test's tables saying why the page has it anyway:
its TYPE says it, it crosses under another name, only the rules ask, or the page is merely too willing
and the rules refuse with the same line. A row that is no longer needed fails too. A field nobody on
the page reads needs no row. What it cannot see is whether a value that crosses is RIGHT:
`sim-snapshot-test`, `sim-wire-test` and `sim-apply-test` hold that.

What it found when it was written, all told now: wards planted in silence; no burst for a tome used
up; a stunned or silenced hero's buttons and pockets looking live; no timer bar for a script's
`UnitApplyTimedLife`; an emptied Haunted or Entangled Gold Mine vanishing where it should collapse,
and a mine a script removed collapsing where it should vanish; an orb's air attack, and the blow at a
netted flyer, refused at the click (**an order the page refuses is never sent**, so a wrong field
there stops the player and does not only misdraw); a script's Locust and `UnitAddType`; a
spellbook's spells on the card itself; "Coming soon" on a shelf not yet stocked; a burrowed Fiend's
Move button; and the dev drawer's Show Pathing.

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

Bleach vs One Piece with insane computers (about 160 units, dev build, one run each) gained much
less: 267 → 293 frames a second, the slowest 5 % 10.1 → 6.1 ms, the slowest 1 % no better.

The figures are of separate runs and swing by a third, so read the gap and not the digits. A quiet
match gains nothing: there was nothing in the way.
