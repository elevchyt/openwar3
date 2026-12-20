# Recording a `.w3ga` hands-off — the computer-use workflow

This is the runbook for an agent that has **computer use** (it can see the desktop and click)
to turn a `.w3g` into a `.w3ga` with nobody at the keyboard. What a `.w3ga` is, and the tools
named here, are in [`docs/w3ga.md`](w3ga.md). Read that first.

**Status: driven end to end by an agent on 2026-12-20** with
[computer-use-linux](https://github.com/agent-sh/computer-use-linux), several replays one after
the other in one game session. The positions below are in the GAME WINDOW's own pixels (1920×1080,
`relative: true` on the window), read off its screenshots; still take a screenshot before each
click, since a menu that is sliding in is not yet where it will stop.

## Why it needs the screen at all

Everything except the playback is a command. The playback is not, for one reason: Reforged only
arrives SIGNED IN when the Battle.net app launches it. Started by its exe — hidden or not — it
stops at its own Battle.net sign-in (see "Doing it in a hidden display" below). So the game has
to be opened by a click on the app's **Play**, on the developer's real desktop, and the replay
started from its menu. It cannot run in the background: computer use drives the visible screen,
and the game takes it over for the length of the replay. Run this when the developer is not
using the machine.

## Rules

- **Never type a password, an email or an authenticator code.** If the game or the app shows a
  sign-in, stop and tell the developer. That is theirs to do.
- Click only in the Battle.net app and in Warcraft III. Nothing else on the desktop is part of
  this.
- Nothing of the game's is changed: no map is swapped and the replay is copied as it is. The
  only file written into the game's folders is the copy, `Replays\w3ga\current.w3g`, which the
  watcher removes when it is done.
- If the game crashes, its crash dialog has **Send to Blizzard** ticked: untick it, then
  **Close**, and relaunch with **Play**.

## Paths on this machine

| | |
|---|---|
| game documents (`$DOCS`) | `/home/owner/Games/battlenet/pfx/drive_c/users/steamuser/Documents/Warcraft III` |
| Battle.net app | already running under Proton (`~/Games/battlenet/run.sh`); if it is not, ask the developer to start it and sign in |
| the replay as the game sees it | Replay list → folder `w3ga` → `current` |

## The steps

1. **Build the tools** (once per checkout).

   ```bash
   npx tsc -p tools/tsconfig.w3g.json
   ```

2. **Prepare.** Copies the replay to `Replays\w3ga\current.w3g`, unchanged.

   ```bash
   node tools/replay-converter/record.cjs prepare <replay.w3g> --docs "$DOCS"
   ```

   The replay's map must be where the replay says (for a W3Champions replay,
   `Maps\W3Champions\…`), exactly as it was when the game was played.

3. **Start the watcher in the background.** It needs the game RUNNING (the API's section is the
   game's), turns the API on, waits for a fresh start of this replay's map, samples it to its end,
   and writes `<replay>.w3ga` beside the replay. It is the only thing that knows the replay is over
   — do not judge that from the screen.

   ```bash
   node tools/replay-converter/record.cjs watch <replay.w3g> --docs "$DOCS"
   ```

   If it says there is no Observer API section, the game is not running yet: do step 4 first.

4. **Open the game — or keep the one that is open.** It does not need a restart between replays.
   If Warcraft III is not running, in the Battle.net app: the Warcraft III tab → **Play** (the
   blue button bottom left), and wait for the main menu (about 20–45 s). A sign-in here means stop
   (Rules). If it IS running and still in the last replay, leave it first (step 7's way out).

5. **Open the replay**, from the main menu: **REPLAY** (the third button of the right-hand panel,
   about (1548, 661) once the panel has settled — it slides in, and a click during the slide does
   nothing) → open the folder **w3ga** (two clicks on its row, about (138, 362), 0.1 s apart; one
   click only selects it) → the row `current.w3g` is selected and the right panel shows the
   replay's map, players and length — check they are the replay's → **WATCH** (bottom right, about
   (1647, 846)). The row's red bin icon deletes the replay: never click near the right end of a
   row. The list remembers the folder within a session, so the next time it opens inside `w3ga`.

   Do NOT pass the replay as the app's "additional command line arguments" (`-loadfile …`): with
   it saved, the game came up at its sign-in. The game's settings in the app must have none.

6. **Set the speed to 4X.** A replay starts at **1X**. The replay panel is bottom right ("Replay
   Vision", the elapsed time and the speed, then four buttons: pause, faster, slower, restart).
   Click **faster** (the double up arrow, about (1740, 776)) **twice**, 0.4 s apart, until the
   panel reads **4X Speed**. The speed IS the detail: the API refreshes every 200 ms of WALL time,
   so a sample lands every 0.2 game seconds × the speed — 0.8 s at 4X (a 25-minute game takes
   about 6½ minutes), 1.6 s at 8X, 12.8 s at 64X. Nothing is lost between samples that is a total
   (gold mined, damage dealt, kills), only the moment it changed. Then leave the screen alone: no
   pause, no seeking (a seek back ends the recording as INCOMPLETE).

7. **Wait for the watcher, then leave the replay.** The watcher prints `the replay has ended` and
   a summary. Only then: **F10** → **End Game** (about (960, 573)) → **Quit Mission** (about
   (960, 306); NOT Exit Game, which closes Warcraft III) → the Match Results screen → **BACK**
   (bottom left, (115, 1041)) → the main menu, ready for the next replay at step 2. The game's
   in-match menu takes the FIRST click on a button as a hover: click each button twice, 0.8 s apart.

8. **Check the result.** The summary must say `complete` and a length within a second or two of
   the replay's. The players' `mined` gold and lumber can be compared with the match's own page
   (W3Champions shows them) — they are the game's own counters and should agree.

9. **Convert it.** With the `.w3ga` beside the `.w3g`:

   ```bash
   node tools/replay-converter/convert.mjs <replay.w3g>
   ```

   writes `<replay>.o3r`, the OpenWar3 replay, steered to the `.w3ga` and checked by playing it
   back ([`tools/replay-converter/README.md`](../tools/replay-converter/README.md)).

## What was learned

- The game can stay open between replays; `prepare` → Replay → `w3ga` → `current` → Watch is
  the whole loop.
- A `-loadfile` argument saved in the app's game settings brings the game up at the sign-in;
  without it Play is signed in.
- Launching the game from a shell after the app has launched it once — or relaunching it
  quickly — comes up at the sign-in. Launch it by the click.
- Quitting a replay crashed the game once (after many replays in one session). The crash dialog
  is the game's; relaunching with Play came up signed in.

## Doing it in a hidden display — tried, does not work (2026-12-20)

The game was launched by its exe into a nested X display (a Xephyr at 1920×1080, shown as a window
so the developer could reach it; the game draws 1920×1080 and a smaller display cuts the sign-in
form off). Input into that display alone works (XTest on `:77`, never `:0`): Options and Back
answered. But:

- The developer signed in there, and the game then sat on its lion-door screen (Options and Exit
  Game only) and never reached the main menu. Options → Back did not move it on.
- A fresh launch into the same display came straight back to the sign-in form, with
  "Keep me logged in" ticked. The game's own sign-in does not survive a relaunch outside the app.

So the Battle.net app's **Play** on the real desktop stays the only signed-in launch. Driving it
needs a desktop-control tool on Linux; [agent-sh/computer-use-linux](https://github.com/agent-sh/computer-use-linux)
(MIT, X11 Cinnamon supported) is the one installed here: the Claude Code plugin
(`claude plugin marketplace add agent-sh/computer-use-linux`, then
`claude plugin install computer-use-linux@computer-use-linux`), whose launcher fetches its pinned
release binary and checks its sha256. On X11 it sends input through **`xdotool`**
(`sudo apt install xdotool`); its readiness check is `computer-use-linux doctor`.
