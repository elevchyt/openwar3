# Gamepad support

Issue #162. Warcraft III has no controller support at all, so **the mapping is the developer's,
not the game's**. What each button *does* is still the game's, because a pad press is turned into
the input the mouse or keyboard would have given and goes through the same doors.
[`src/ui/gamepad.ts`](../src/ui/gamepad.ts) is the whole subsystem. It is started once from
`main.ts` and polls for the life of the page, because a pad can be paired from any screen.

## The mapping (standard layout, PlayStation names)

| button | does | how |
| --- | --- | --- |
| left stick | moves the cursor | a drawn virtual cursor + synthetic pointer events (below) |
| left stick press | centre on the selection, on RELEASE | `GamepadMatchHost.jumpToSelection` |
| right stick | pans the camera, 360° | `gamepadPan()`, read by `updateCamera` beside the arrow keys, at `PAD_PAN_SCALE` (¾) of their speed |
| right stick press | centre on the last notification, on RELEASE | the **Space** key, tapped |
| both stick presses | open the chat line (with the keyboard over it), or close it unsent | `GamepadMatchHost.toggleChat` → `GameHud.padToggleChat` |
| X | left click (or presses the card selector's button) | pointer/mouse events at the cursor |
| R1 | right click | pointer/mouse events, button 2 |
| O | cancel | the **Escape** key |
| Square | attack-move at the cursor, no reticle | `padAttackMove`: the card's own Attack, armed and aimed in one step |
| Triangle | the next subgroup of the selection | the **Tab** key |
| D-pad | moves the command-card selector | `GameHud.padCardMove` |
| L1 | select the next idle worker | the **F8** key |
| L2 | cycle through your buildings | `RtsController.cycleBuilding` |
| R2 | select the whole army | the **"-"** key (so double-tap and hold-to-follow come with it) |
| Start | F10 menu (pairs an unpaired pad); skips a cinematic | the **F10** key — **Escape** while a cinematic is up (`inCinematic`) |
| Select | Quest Log | the **F9** key |

**Typing.** X on a text field (a profile name, a LAN game name, the chat line) clicks into it
and puts up an on-screen keyboard beside it ([`src/ui/padKeyboard.ts`](../src/ui/padKeyboard.ts)).
While it is up the D-pad walks its keys and X types one, Square is Delete, Triangle a space, Start
Enter (the edit box's submit, the chat line's send — it is dispatched as a real key, the letters
are not) and O puts it away with the text kept. The left stick takes X back for the cursor, and a
click on a key types it, mouse or pad. Text goes in at the caret with `setRangeText` plus an
`input` event, which is what every edit box listens to, and the field's own `maxLength` holds. It
wears the tooltip slab's dress (`dressAsGameTip`) — nothing in WC3 is a keyboard — and closes
itself when the field loses the focus or leaves the page.

A button that has a key IS that key. It is dispatched as a real `KeyboardEvent` at the focused
element, held for as long as the pad button is held, so it inherits every gate the key handlers
already have: a cinematic, a stopped match, a modal, a chat line being typed into. Only the
actions no key performs go through the `GamepadMatchHost` that `MapViewerScene.installGamepad`
installs, and each of those asks `canAct()` first. That is `GameHud.acceptsInput()`, the same
gates `onKey` asks, plus `hardPaused`.

## The virtual cursor

A page cannot move the OS pointer, so the cursor is drawn. Two things keep it from becoming a
second input system:

- **It is the mouse, event for event.** `pointermove`/`mousemove` go to the element under the
  point, the boundary events (`over`/`enter`/`leave`/`out`) fire on the ancestor chain as a real
  pointer's would, and a press is `pointerdown`/`mousedown` → `pointerup`/`mouseup` → `click`/
  `contextmenu`. A held X keeps sending moves to the element it went down on, which is the
  implicit capture a real press has, so a held X drags the selection box. The events carry
  `pointerId: 1` because Chromium treats the mouse's id as always active. Any other id makes
  the canvas's `setPointerCapture(e.pointerId)` throw.
- **It wears the cursor the page asks for.** Every 100 ms it reads the computed `cursor:` of the
  element under it and draws the first image in the list at that image's own hotspot. So the
  race gauntlet, the armed reticle and the tinted hover hand come from the rules that already
  exist (`applyRaceCursor`, `ui/cursor.ts`), and `cursor: none` hides it exactly where the
  edge-scroll chevron and the carried item replace the mouse's cursor.

**The OS pointer is hidden by a VEIL.** A page cannot move or remove the OS pointer, so while the
pad drives, a transparent full-page layer (`#gamepad-veil`, `cursor: none !important` under an ID
that beats every other cursor rule) sits between it and the page. A global `cursor: none` rule
would not work: the drawn cursor reads its image from the page's own `cursor:` values, and every
element would then report "none". The pad's events hit-test past the veil (`hit`, via
`elementsFromPoint`), so they still reach what is underneath. Raising the veil under a still mouse
makes the browser send real `pointerleave`/`mouseout` events from whatever the OS pointer was
over, and that is usually the element the pad has just entered. So those events are stopped at the
window while the veil is up, or the pad's hover tooltip comes straight back down. A real mouse
move, press or wheel notch takes the veil away. The press or notch that does it is spent on that.

`:hover` cannot see a synthetic pointer. The places that ask the DOM whether something is still
hovered call `isHovered(el)` instead (the command tooltip, the stat slabs, `gameTip`), and the
stylesheet's hover glows have `.pad-hover` twins. If you add a `:hover` rule that matters, give it
a `.pad-hover` twin as well. A trusted mouse move puts the virtual cursor away.

## The locked mouse (a fullscreen match in the desktop app)

The same drawn cursor is what the MOUSE drives during a fullscreen match in the desktop app
([`src/ui/mouseConfine.ts`](../src/ui/mouseConfine.ts)). Warcraft III confines the pointer to its
screen while it is fullscreen, which is what makes a flick at the edge stop in the edge-scroll
band. A page cannot confine the OS pointer, so it LOCKS it (Pointer Lock) and draws the cursor
here, moved by the movement deltas and clamped to the window. Every trusted mouse event is stopped
at the window in the capture phase and replayed through `virtualMouse` at the drawn point, with its
modifiers and click count. Those replays are untrusted, so they run inside `relayingMouse`
(`ui/inputSource.ts`) and the replay's input track still says "click", not "gamepad".

Three things are particular to the lock:

- **Pointer capture is refused under a lock** (the Pointer Events spec throws InvalidStateError),
  so `setPointerCapture`/`releasePointerCapture` do nothing while locked. The drawn cursor's own
  capture (`captureEl`, the first button down until all are up) does that job.
- **Escape.** Electron sends every key to Chromium's exclusive-access manager first. There an
  Escape under a lock releases the lock and is consumed, so the game never sees its keydown. The
  keyup does arrive. An Escape keyup with no keydown before it, less than 1.5 s after a lock we did
  not release ourselves, gets its keydown replayed.
- **Only when asked for:** Options → Gameplay → "Confine Mouse" (beside "Disable Mouse Scroll"
  on both panels; on the narrow F10 panel the pair is one centred row), off by default. A cursor the page draws moves only when the game draws a frame, so it trails the
  mouse, which on a 144 Hz display read as the whole game running slower. The row's tooltip
  says so.
- **When:** only in the desktop app, while the window fills the screen, from the moment the
  loading screen lifts until the match is disposed. The lock is requested then and again on every
  trusted pointer release, which is how it comes back after an Alt+Tab. `?dev&confine` forces it
  in a browser tab on the dev server for testing over CDP.

## Pairing

The Gamepad API only exposes a pad after one of its buttons has been pressed with the page
focused. Seeing a pad is not the same as pairing it:

- If a pad is seen and none is paired, the notification stack says "press START to pair". The
  stack sits above the fps strip and is lifted by the strip's height while the strip is up.
- **Start** on an unpaired pad pairs it. That press is used up by the pairing, so it does not
  also open F10.
- Options → Gameplay → **Detect Gamepad**, on the main menu's Options only (the F10 panel gave
  its room to "Maximum Zoom:"; Start still pairs a pad mid-match), listens for
  ten seconds. The first button pressed on any pad pairs that pad. The button greys out and
  counts down on its own label (`bindGamepadButton`).
- While a pad is paired, that same button reads **Unpair Gamepad**. Pressing it releases
  everything the pad holds and takes away its cursor, the veil and the command-card frame, which
  puts the game back on the mouse and keyboard. The pad stays connected, and the "press START to
  pair" line is not raised for it again (`quiet`). START, or Detect Gamepad, pairs it again.
- A pad turned on **mid-session** needs no special handling. Chromium watches udev and brings the
  device in as soon as it connects, and the game polls `getGamepads()` every frame on every
  screen. This was measured with an 8BitDo SN30 Pro+ over Bluetooth: turned off, the game said
  "Gamepad disconnected.", and turned back on, "press START to pair". The page only sees the pad
  after one of its buttons goes down, though, and the snapshot that first carries the pad shows
  no button pressed. So that first press can never be read as Start. While Detect Gamepad is
  listening, the pad's appearance is therefore counted as its press, and it pairs.
- One pad is paired at a time. When it disconnects, every held button is released first, so a
  pad that goes away mid-drag cannot leave a stuck marquee or a camera riding the army.

## The command-card selector

The D-pad moves a gold frame over the 4×3 card, and while it is in charge X presses the button
under it and its tooltip is shown. Moving the left stick hands X back to the cursor. Pressing a
button that arms something (an order, a building on the cursor) also hands X back, so the next
X aims it in the world. The frame starts over when the selection or the card page changes:

- on a unit's card it starts at the **bottom-left** slot (a worker's Build, a soldier's Hold);
- on a building's card it starts at the **top-left** slot, and the same goes for shops and
  taverns;
- a submenu (the build list, the skill page) also starts at the **top-left**.

## Menus

Every menu can be walked with the D-pad alone. A gold box (`.gamepad-focus`) sits on one control
at a time: a button, a dropdown, a checkbox, a slider, a list row or an edit box. The D-pad moves
it to the nearest control in that direction, and X presses it (`focusStep` / `neighbour`). What
counts as a control is read off the PAGE (`FOCUSABLE`): it must be visible, enabled and on top at
its own centre. That last test scopes the walk with no list of screens. A dialog's scrim covers
the screen behind it, and a panel fading out cannot be hit, so nothing on either can be chosen. A
list row is judged by its LIST instead, so a row scrolled out of view is still reachable and is
scrolled in when the box gets there. On a slider, left/right turn it five steps at a time,
through the slider's own arrow keys; up/down leave it.

The box and the cursor are one pointer in two forms:

- a **D-pad press** shows the box and puts the cursor away. The first press only shows it, on
  the control nearest where the cursor was;
- the **left stick** puts the box away and brings the cursor back where the box was;
- a **real mouse move** puts both away.

While the box is up, the pad's pointer events land on the box's centre. So X is a click on the
control, R1 is a right-click, and the control's own hover glow and tooltip come up with it. When
the control goes away (the screen swapped, a dialog closed), the box moves to the nearest control
on what replaced it.

**A pressed BUTTON puts the box away at once** (`focusPressed`). A menu button usually sends its
whole screen away, and the box standing on a dead button while the panel slides off reads as the
pad still pointing at it. So it goes on the frame X goes down, and comes back either on the SAME
button, if that is still live `FOCUS_SETTLE_MS` (250 ms) after X came up, or on the nearest
control of the next screen once it has landed and can be pressed (the arriving screen is
`fdf-screen-inert` until then). Measured: hidden 7 ms after X on Single Player, back 50 ms after
the profile screen landed. A dead SCREEN (`fdf-screen-disabled`/`-inert` on the overlay) also
puts the box away between the 200 ms full checks, so backing out with O does not leave it behind
either.

**The stick-press chord.** L3 and R3 fire on their RELEASE, not their press, because pressing
both is a third button: the chat line. A release that was part of the chord fires nothing, so
opening chat neither jumps the camera nor centres on a notification. Either stick may go first.

**Which one the D-pad drives:** an open dropdown comes first. After that it walks the menu on
every glue screen, and in a match while the F10 panel or a dialog is up (`menuNavigation`).
Otherwise, in a match, it drives the command card.

## Dropdowns

An open dropdown list is an `.fdf-popup-menu` (`ui/fdf/widgets.ts buildPopup`), and only one is
ever open. So the pad finds it from the page and the widget knows nothing about the pad. Every
pulldown gets the same treatment: the lobby's race, team, colour and handicap menus, the Options
rows, and a script's dialog. While a pad is paired, an open list wears the command card's gold
frame (`.pad-sel`) on the option already chosen. Then:

- the **D-pad** walks the frame up and down, and holding it repeats, so a long list scrolls;
- **X** picks the framed option with that option's own click;
- **O** shuts the list without choosing. It does not act as Escape here, which would also back
  out of the panel the dropdown is on.

The left stick hands X back to the cursor, as it does for the card.

## The building cycle (L2)

It visits the hall, then the altar, then the unit producers tier by tier, then the upgrade
buildings, then the towers, then the shops, then every other building (farms, Moon Wells,
Ziggurats, burrows), one building per press. Within a group the order is tier, then the order the
buildings went up in. Every group is read off the data (`RtsController.buildingRank`):

- **hall:** the `TownHall` classification;
- **altar:** `Revive`;
- **producers:** `Trains`;
- **upgrade buildings:** `Researches`;
- **towers:** an attack (`weapsOn`), or an `Upgrade` list of buildings with one (the Scout
  Tower) — but not the Orc Burrow (its `Abun` hold) nor the Ziggurat (it makes food);
- **shops:** `Makeitems`/`Sellitems` (asked before the attack: the Ancient of Wonders has one);
- **the rest:** everything else.

The tier comes from `Requires`, through the hall chain and the `TWN2`/`TWN3` pseudo-techs.

## Notifications (R3 / Space)

The Space ring (`noteSpacebarPoint`, eight points, newest first) already held minimap pings,
which include every raid on your base, and the script's `SetCameraQuickPosition`. Issue #162
adds your **completions**: a building up, a unit trained, a research or a structure upgrade
finished (`noteCompletion`). The right-stick press is Space, so the keyboard walks the same ring.

## Testing without a pad

Stub the API before the page loads (CDP `Page.addScriptToEvaluateOnNewDocument`): define
`Navigator.prototype.getGamepads` to return one `{ index: 0, connected: true, mapping:
"standard", axes: [0,0,0,0], buttons: [{ pressed }, …] }` object, then flip its fields from the
test. That drives the real poll, pairing, cursor and every mapping. A trusted CDP
`Input.dispatchMouseEvent` followed by a small stick nudge puts the virtual cursor exactly where
you want it.
