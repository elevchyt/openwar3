# The pause

Everything about stopping a Warcraft III match: what "stopped" means, who is allowed to say
so, and what a stopped game looks like. Read this before touching `paused` in
`src/render/mapViewer.ts`, the F10 panel's Pause button, or the Quest Log's Done button.

## The game's own vocabulary

Nothing here needed guessing — `UI\FrameDef\GlobalStrings.fdf` documents the whole feature:

```
KEY_PAUSE_GAME                  "Pause Ga|Cffffffffm|Re",
KEY_PAUSE_GAME_SHORTCUT         "m",
KEY_RESUME_GAME                 "Resume Ga|Cffffffffm|Re",
KEY_RESUME_GAME_SHORTCUT        "m",
PAUSE_GAME_NOTIFY               "%s paused the game. <%u timeouts remaining>",
PAUSE_GAME_NOTIFY_NO_TIMEOUT    "%s paused the game.",
RESUME_GAME_NOTIFY              "%s has resumed the game.",
OUT_OF_TIMEOUTS                 "Out of pause timeouts",
```

Four things fall out of that block, and all four are implemented:

1. **One slot, two buttons.** `EscMenuMainPanel.fdf` declares exactly one `PauseButton`,
   with `Text "KEY_PAUSE_GAME"` and `ControlShortcutKey "KEY_PAUSE_GAME_SHORTCUT"`, and
   `KEY_RESUME_GAME` carries the SAME accelerator letter, so the two share a place on the panel.
   They do NOT share a function. While a player's pause is on, `resumeButton` (escMenu.ts) turns
   the frame into a `ResumeButton` with a handler of its own: Pause Game only ever stops the match
   and Resume Game only ever starts it. As one toggle, two players pressing Resume at nearly the
   same moment stopped the match again: the first press had started it, so the second toggled it
   back. A press the match has already answered is ignored, here and by the host. If another
   player stops or starts the match while the menu is open, the button is replaced where it stands
   (`EscMenu.syncPause`) and the new one is dead for a second (`PAUSE_SWAP_GUARD_MS`), so a click
   aimed at the old one cannot land on its opposite.
2. **Pauses are counted, and they are called TIMEOUTS.** Three per player per match. Only
   pausing spends one; resuming is free.
3. **Anybody may resume.** `RESUME_GAME_NOTIFY` names a player, and it is not necessarily the
   one who paused — which is also the only safe rule: a player who pauses and then drops must
   not be able to hold the match hostage.
4. **A solo game has no tally.** That is what the second notify line is for; the timeout ledger
   is only consulted when there is somebody else waiting on you.
5. **A solo game has no Pause button at all** (the developer's rule: a player's pause is a
   MULTIPLAYER feature). In single player (`bj_isSinglePlayer`, one human seat — a campaign,
   a skirmish, a custom game) `EscMenuActions.canPause` is false and `rootFrame` builds
   MainPanel without `PauseButton`: Save Game takes its anchor, the panel loses the height that
   moved (`dropPause` — the layout is ours), and the voice "pause" route refuses too. Opening
   the menu already stops a single-player world, which is all a solo player needs.

## Three sources, not one boolean

`MapViewerScene` keeps the pause in three independent fields because it has three independent
owners, and folding them into one flag makes them clobber each other:

| field          | written by                                                              |
|----------------|-------------------------------------------------------------------------|
| `panelPaused`  | something MODAL is open, in single-player: any of the four console panels, or a script's dialog |
| `scriptPaused` | the map's own `PauseGame` native (CustomVictoryDialogBJ uses it)          |
| `playerPaused` | a PLAYER — the Pause Game button, and over the wire in a LAN match        |

`paused` is any of them, and it is what stops the world and raises the veil. `hardPaused` is
all of them EXCEPT `panelPaused` — the state where the mouse stops issuing orders, the camera
stops moving and the HUD's own hotkeys stand down (`body.game-paused`).

A fourth owner arrived with dropped players: `waitPaused` — the match is WAITING for somebody
whose connection went (`waitingFor`, the host's "Waiting for players..." countdown) or this
machine's own wire is down (`linkDownAt`). It counts toward both `paused` and `hardPaused`, it is
ruled by the HOST over the wire (`suspend`) exactly as a player's pause is, and it spends nobody's
timeouts. See [multiplayer.md "A player who drops"](multiplayer.md#a-player-who-drops).

There used to be a different fourth, `matchPaused`, for a match that ended out from under us (the host
left). It is gone: that ending is now the ordinary victory screen (`showMatchOver`), and
`MeleeVictoryDialogBJ` never calls `PauseGame` — Continue Game leaves the player in the world.
A player's pause is dropped at the same moment, because nobody is left to rule its resume. Panel pause is left out
of that one because a panel already covers the screen with its own `.fdf-dialog-scrim`, which
swallows the same input by itself.

The bug this split exists to prevent, twice over: `syncPanelPause` recomputes from what is
actually on screen, so with one flag it wiped out a player's own pause the moment any panel
closed — and closing the Quest Log un-paused a game the MAP had stopped.

## One modal at a time, and whatever is in front of you is what answers

`deadPanels()` is the single answer to "which of the four console buttons are dead right now",
and BOTH halves of the interface ask it: the strip greys itself from it (`ConsoleUi
.refreshEnabled`, applied in place — a rebuild would decode the strip's textures again for two
CSS classes) and `togglePanel` refuses the F-key from it. One answer, so a grey button and a
dead key can never disagree. Three reasons put a panel on the list:

- **a CAMPAIGN chapter** — no allies, nobody to chat with, all mission long;
- **something MODAL is up** — one of the four panels, a script's own `DialogDisplay`, the
  match-over screen. All four go grey, the open one included: its button sits behind that
  panel's scrim and cannot be clicked at all, so drawing it live would be a lie. (This one is
  NOT gated on single-player: a modal covers the console whoever else is playing.);
- **the match is STOPPED** — everything on the strip is a thing you do while a game runs. The
  Game Menu survives this reason alone, because `KEY_RESUME_GAME` lives inside it.

**Enter still opens the chat line in a stopped match.** Talking is not a command, players chat
through a pause, and a map may be WAITING for it: Warhammer: Eternal Strife calls
`PauseGame(true)` at 0.01 s and lifts it only when every player has typed the race they want.
While the HUD's key handler returned at `game-paused`, that map could not be started at all
(`GameHud.mayTalk`, asked by Enter and by the gamepad's button).

**And over a dialog** (the developer's request): the F10 menu, Allies, Chat, the Quest Log, a
script's own dialog, "Victory!". While the line is open it answers Enter, Escape and Tab ahead of the
dialog, so Escape puts the line away and leaves the panel up. Only a GLUE box over the match (the
hotkey editor, the save-replay prompt, an update) keeps Enter for itself.

**A dialog empties the hand.** Whatever the mouse was doing in the world is called off while one is
up: an item being carried, an aimed spell or order, a building on the cursor, a selection box
(`MapViewerScene.emptyHand`, asked each frame of `anyModalOpen`). Nothing is ordered by it.

A panel's own key still CLOSES it — `togglePanel` tests that before consulting the list, and a
panel that is up must never become unclosable — but **no key swaps one modal for another**.
Pressing F11 over an open Quest Log does nothing at all; it does not close the log, and it does
not open the Allies dialog. Same for every F-key while a trigger dialog is on screen.

And a screen's two doors SOUND the same. WC3 does not tell them apart, so F9 opens the Quest Log
with exactly the click the Quests button makes and Escape shuts it with the click of Done —
`UISounds.slk` gives the in-game row (`MenuButtonClick`) and the menus' (`GlueScreenClick`) the
same `Sound\Interface\BigButtonClick.wav`. The keyboard routes call `playFdfClick`, the one hook
the buttons themselves already play through, so the two can never drift apart. A key the list
above REFUSED stays silent: nothing was pressed and nothing moved. `togglePanel` returns whether
it acted, which is how the F-keys know; the buttons need no such test, because a click that
reaches a live button always did something.

**Every door out of a panel has to say so.** The Quest Log has two the host never hears about
otherwise (its own Done button and Escape), which is the whole of the "Done leaves the game
frozen" bug: `QuestDialogOverlay.hide` now calls `QuestModel.onClose`, and the host recomputes.

## What stops for a PANEL, and why only in single player

`CustomVictoryDialogBJ` writes both halves of this rule out in six lines:

```jass
if (GetLocalPlayer() == whichPlayer) then
    call EnableUserControl( true )
    if bj_isSinglePlayer then
        call PauseGame( true )
    endif
    call EnableUserUI(false)
endif
call DialogDisplay( whichPlayer, d, true )
```

- **`DialogDisplay` does not pause by itself** — if it did, the `PauseGame` above it would be
  redundant. WC3's convention is that the script asks at each site, and most maps never write
  the guard.
- **The guard is `bj_isSinglePlayer`**, and that is the gate taken here. In a LAN game one
  player reading their Quest Log must not stop everybody else's match — the F10 panel's Pause
  Game button, with its counted timeouts, is what exists for that instead.

**How WIDE the rule is drawn is a departure, and a deliberate one.** WC3 stops the world only
where a script asks it to, and the Allies and Chat dialogs in particular are things you DO while
a match runs — the real client keeps playing behind them. Here EVERY modal screen stops a
single-player world: the four console panels and a script's dialog alike. `panelPaused` is
therefore just `singlePlayer && modalUp`, off the same predicate `deadPanels` greys the console
from, so "something is in front of you" means one thing to the whole interface instead of a list
of exceptions to remember.

`bj_isSinglePlayer` is HUMAN SEATS, not the wire and not the slot count. Blizzard.j computes it
once at init as `userControlledPlayers == 1`, counting slots that are both `MAP_CONTROL_USER`
and `PLAYER_SLOT_STATE_PLAYING` — so a skirmish against three computers is single-player.
`MapViewerScene.singlePlayer` is that same count.

**A script's waits outlive its own pause.** jassbot's `TriggerSleepAction` notes say a wait
keeps counting while the game is paused with `PauseGame` — unlike a timer, which holds — and does
NOT count while a PLAYER has paused. So while `scriptPaused` is the ONLY thing holding the world
(no panel or dialog up, no player timeout, no dropped link, not a paused replay), `advanceSim`
feeds `Interpreter.advanceWaitsOnly` in whole-step quanta: parked threads come nearer their
wake time, `rt.gameTime` and every timer stay put. Before it, "pause, wait 5 s, unpause" — World
of Angel Arena's whole `-ar` — was a pause nothing could ever lift. Quanta rather than the frame's
`dt`, so a thread wakes after the same count on every machine and in a replay.

**One caveat** is left: a stopped world does not pump the rest of the script (timers, events), so
a dialog that no click can dismiss and that a TIMER was meant to take down would never come down
— and a script dialog is a panel, which stops the waits too. Every dialog we put up is dismissed
by ANY click (the engine's own rule), so the click path is safe; a purely timed one is the shape
to watch for.

## A stopped world is a still picture

`advanceSim` has always returned early while paused. That stopped the SIM and nothing else:
units held their ground while their Stand clips played on, the water rolled, the weather blew,
and a Death animation ran itself out over a corpse frozen mid-fall.

So the frame loop computes `wdt` (`paused ? 0 : dt`) and every clock that ages the WORLD reads
that instead of the frame's own delta: `baseUpdate` (all model animation, nodes and particle
emitters), the effects, decals, lightning, projectiles, tree wobble, spell splats, the
day/night medallion and the weather. `map.update()` is skipped outright — all it does is roll
the water texture and hand a finished Stand clip its next one.

**The portrait is never paused** (the developer's rule). The bust in the console is interface, not
world: it has a rAF loop and a viewer of its own, and no pause of any kind touches it, so whatever
is selected goes on playing its portrait clips over a stopped match. It used to be stopped with
the rest.

Nothing RESETS at zero, which is the point: unpausing carries on from the exact frame it
stopped. `dt` itself still reaches the interface (the HUD's own animation, the metrics counter)
and the debug overlays — freezing those would only make a paused game look broken.

At `wdt = 0` the scene is still WALKED. That pass is what collects the frame's visible
instances for the renderer; skip it and the screen goes black.

## The veil

`.pause-veil` is a single element prepended to `#ui` (`mountHud`). `#ui` is the layer above
both the map canvas and the world overlays (z-index 3 vs 0 and 2), so one element parked at the
bottom of it darkens terrain, units, floating health bars and combat text together, while every
piece of interface built into `#ui` after it paints over it untouched. It carries no z-index of
its own on purpose — DOM order is what keeps it under the console, the panels and their scrims —
and no pointer events, because the panels' own scrims are what make a pause modal.

It is INSTANT in both directions (`display`, not an opacity transition). A pause is a hard edge
— the world stops between one frame and the next — and a fade made stopping and starting feel
like something the interface was thinking about.

Note this is a deliberate departure: WC3 does **not** dim the map under the Esc menu (see the
comment on `EscMenu`'s invisible scrim). The dim is tied to the world being STOPPED, not to a
panel being up.

## The mouse, on a desk with two monitors

While a match is being PLAYED the desktop app keeps the mouse in its window, because the edge the
camera scrolls at is otherwise a door to the next screen (a player's request; the original has nothing
like it). `MapViewerScene.playingNow` is the whole rule, asked every frame: a match that has begun, no
panel or dialog up, nobody's pause. So the mouse is free in the main menu and every menu behind it, on
the loading and score screens, under F9 to F12 and under a pause, and whenever another window has the
focus. A new modal joins it by being one (`deadPanels`), not by a line of its own.

A world can start again with the mouse on the other monitor: Resume by key, or another player's. The
shell then puts it down just inside the nearest edge, far enough in that the camera does not scroll
off at once, and only if the game has the focus. Which systems can do it: [linux.md](linux.md),
[windows.md](windows.md), [macos.md](macos.md).

## Over the wire

Two messages, in `src/game/matchLink.ts`, and the split is the same one chat and commands make:

- `pausereq` — client → host, `{ on }` and nothing else. No sender field: a client controls
  every byte it sends, so the host stamps the asker from the relay's `deliver.from`.
- `pause` — host → the whole room, `{ on, by, left, denied? }`. Broadcast, because a pause is
  the one thing everybody is inside of at once.

**Authoritative, never optimistic.** A client that stopped its own world a round trip before
the host stopped its would spend that round trip diverging from a world it is no longer being
sent — and a REFUSED pause would leave it frozen alone. So `askPause` only sends; what stops
the game is `takePauseRuling`. A refusal (`denied`) is addressed to the asker alone and carries
the state unchanged, so it reads as news rather than as an instruction.

Since the host's `advanceSim` is what drives `MatchLink.tickHost`, a paused host emits no
snapshots at all — and every client is paused too, so there is nothing to be behind.

Covered by `pnpm loopback:test` ("the pause is asked for by a client and RULED by the host").
