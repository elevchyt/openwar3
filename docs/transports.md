# Transports — the Goblin Zeppelin and the ships (issue #128)

A transport is a **cargo hold that moves**. The hold itself is the mechanism the Orc Burrow and
the Entangled Gold Mine already use (`SimUnit.garrison` / `garrisonCap`, `issueGarrison`,
`tickGarrison`, `enterHost`); what a transport adds is that it goes to its passengers, has to
ask what is under it before it can put anybody down, and shows its hold in the info panel.

## The data (all of it, and where it lives)

| Row | What | Fields that matter |
|---|---|---|
| `Sch3` (code `Acar`) | Cargo Hold (Transport) — Goblin Zeppelin `nzep`, air barge `uarb` | `DataA1` = **8** seats, `Area1` = **250**, `Dur1` = **0.5** |
| `Sch5` (code `Acar`) | Cargo Hold (Ship) — `hbot` `obot` `nbot` `etrs` `ubot` | `DataA1` = **10**, `Area1` = 250, `Dur1` = 0.5 |
| `Aloa` / `Slo3` | **Load** — `BTNLoad`, Buttonpos 0,2, hotkey L, `Order=load`, targs `ground,friend` | "Loads a targeted friendly land unit." |
| `Adro` / `Sdro` | **Unload All** — `BTNUnLoad`, Buttonpos 1,2, hotkey U, `Order=unload` | "Unloads all carried units **at a target location**." — a POINT order |
| `Adri` | Unload Instant (Entangled Gold Mine only) | empties the hold here and now |
| `UnitData.cargoSize` | seats a passenger TAKES | Mortar Team, Demolisher, Kodo, Glaive Thrower, Meat Wagon, Sapper = **2**; Siege Engine, Mountain Giant = **4** |
| `war3skins` `CargoBackdrop` | `human-transport-slot.blp` — ONE 64×64 gold-framed pocket | drawn once per seat |
| `[Errors]` | `Canttransport` "Unable to load target.", `Noroom` "Cargo capacity unavailable.", **`Cantland` "Unable to land there."** | the three refusals |

The FDF (`SimpleInfoPanelCargoDetail`) carries only the name and description strings; the
pocket grid is the engine's own layout, as the training queue's slots are. Its shape is read off
the reference shot on the issue: 2×4 for the Zeppelin's eight.

## A transport shot down

`crashPassengers`, called by `kill`. A transport that dies drops its passengers where it was hit:

- **Each lands alive** if there is ground it can stand on within the hold's own `Area1` (250) of
  the wreck: at a random spot of that disc (off the match's own stream), else the nearest fit.
  They scatter because patch 1.10's notes have them "spill out" over a wider area.
- **With no such ground it dies** (deep water, a wood, a cliff, the map's edge), and leaves
  nothing: no corpse and no burst (`lostWithHold` → `explodedDeaths`). A hero dies too, and can be
  revived as usual.
- **`Achd` "Cargo Hold Death" is the dizziness, not the death.** It is worn by the Goblin Zeppelin
  `nzep` and the air barge `uarb` alone, and states `Dur1` 60 s, `HeroDur1` 30 s and `Chd1`/`Chd2` =
  10, Movement and Attack Update Frequency: Purge's own columns, whose Ubertip says what they do
  ("by a factor of", then "slowly regain"). So a survivor has a tenth of its movement and attack
  speed and gets a tenth back at each of ten steps (`dizzy`, `SimBuff.regain`), over
  `MinUnitSpeed` as ever. The buff is `[Bchd]`, "Dizziness", with `StasisTotemTarget` over the head.
  Achd's own BuffID column is empty, so the code asks for that row by id. Nothing dispels it.
- **A ship carries no `Achd`**: its passengers land by the same rule, clear-headed. That reading is
  OURS; no source was found for a ship sunk within reach of a shore.

A BUILDING's hold (the Orc Burrow, the Entangled Gold Mine) simply opens: its crew walk out on the
footprint it has just stopped occupying (`unloadBurrow`), wherever that is.

## How it plays

- **Boarding is a meeting** (`issueLoad` / `issueGarrison(…, meet)`, `tickLoad`). The Load
  button and a right-click on a unit with the transport selected are the transport's order:
  it sets off for the passenger (`chase`) while the passenger walks to it, and whichever gets
  within `inHostReach` first closes the gap — `tickGarrison` boards mid-stride and re-aims as
  the host moves. A right-click on the transport with units selected (`boardTransport`) is the
  same meeting from the other end, but only fetches an **idle** transport; one that is sailing
  somewhere keeps its order and the passenger walks the whole way. With the aimed passenger
  aboard, `tickLoad` goes on to the nearest other unit still walking to it, so a group is
  collected rather than made to finish the walk. A SHIP cannot go where its passenger stands,
  so it sails for its BERTH (`fetchPassenger` / `berthNear`): the water nearest the passenger
  in the ship's own body of water, re-taken a few times a second as the passenger walks.
  Chasing the passenger's own spot inland found no water route, and the ship sat at anchor
  while the passenger walked the whole way — which read as a follow, not a pick-up.
- **The hold has a Targets Allowed** (`issueGarrison`). `Sch3`/`Sch5` are
  `ground,friend,vuln,invu,nonsapper`, read through `targsKindError` like a spell's, so a Goblin
  Sapper (UnitBalance `type` "Sapper") is refused at the door — issue #362.
- **Land units only** (`SimWorld.mayRide`). The Load row's own words are "Loads a targeted
  friendly **land** unit", and the hold's `ground` flag does not say it: a SHIP is targeted as
  ground (Archers shoot Frigates), so the flag list alone let a Night Elf Frigate sail into a
  transport ship. A passenger is not a building, not a flier and not `waterborne` (movetype
  `float`); an amphibious Naga still rides. The right-click board, the right-click load and
  the Load button all ask the same question.
- **Seats, not heads** (`garrisonLoad`, `holdRoom`). A full hold refuses at the door; the card
  greys Load on `holdRoom <= 0` and the right-click sends only as many as fit. The Entangled
  Gold Mine HIDES its two instead (seen in the real 1.30.4 client under Wine): an empty mine
  shows `Slo2` Load Wisp at 0,2 alone, a partly crewed one Load Wisp and `Adri` Unload All at
  1,2, a full one Unload All alone. Its hold row `Aenc` carries an `Art`/`Unart` pair too, and
  the game never draws it — the hold is `Abun`/`Acar`'s twin, not a button.
- **Unloading asks the ground** (`dropSpot`). A transport may put a passenger down only on a
  cell the PASSENGER can stand on within the hold's `Area1` of its centre — a Zeppelin over the
  lake or the forest keeps its cargo, a ship at sea keeps its party, and a ship at the shore
  lands it on the beach. Every non-player way out (the host dying, `RemoveUnit`, Stand Down)
  keeps the old unbounded search, because a crew buried alive is worse than one standing a few
  cells off.
- **The slot click** (`unloadOne`, `unloadone` command) puts ONE passenger off where the hold
  stands; refused, it answers `Cantland` with the gold line and the error sound. A Burrow's peon
  let out this way goes back to work (`resumeGarrisonJob`), as Stand Down sends it.
- **Unload All is a point order** (`issueUnloadAt`, `tickUnload`, order `unload`). The transport
  goes there (a ship's goal snaps to the nearest water — `findPath` does that) and puts its cargo
  off one body per `Dur1`. Nowhere to land when it arrives: the order ends, the cargo stays, and
  the owner hears `Cantland` through `drainRefusals` — the one sim→HUD refusal channel, for an
  order the sim accepted and then had to give up on.
- **Life goes on inside.** A passenger is `inBurrow` and off the field (`isOffField`), so no
  UI can address it, but every clock that ages a unit still runs: a poison keeps ticking, and a
  passenger that reaches zero dies aboard and leaves the roster (`kill`).
- **…but a passenger does nothing from inside.** Its turn is skipped in `tickUnit` (an `idle` unit
  acquires, so an archer used to shoot out of the Zeppelin), `castLocked` refuses it every order,
  a script's included, and its burning auras are off. A Burrow's arrows are the burrow's weapon.
- **A netted transport puts nobody off** (Web, Ensnare: `pinned`). The click is refused and an
  Unload already under way waits. Shooting it down still lets them out.

## The panel

`SelectionInfo.cargo` (owner's side only — an enemy's hold shows nothing) lists the passengers
in boarding order with the seats each takes; `renderCargo` in `ui/hud.ts` lays them into
`cargoSlots` pockets, 4 to a row (5 for a ship's ten). A wide unit spans its `size` pockets: the
icon and health bar in the first, the same icon **dimmed** (same size, same bar) in the rest, so it reads
"this one takes two seats" rather than "there are two of these". The panel replaces the stat
lines while anybody is aboard and the stats come back the moment the last one steps off.

## Over the unit

- **The hold's bar**, straight under the health bar, is one black frame with a gold cell per SEAT
  taken (`worldOverlays.ts`, `.unit-hpbar-garrison`), so a Mortar Team lights two. The cells are
  told apart by a 2 px rule inside that frame, as in the original, never by gaps of world.
- **Damage fires.** Every transport's row names the building fires (`Xfhs`/`Xfhm`/`Xfhl`) on
  `sprite,first` and up, and `collectBuildingFire` lays them on any MECHANICAL unit whose model has
  those points: transports, warships, Siege Engines, Flying Machines. A model without them
  (the Clockwerk Goblins, the Shredder) burns nowhere.

## The sound

Every body that boards or steps off plays the hold's own `Effectsound` once — `LoadUnload`
(`[Acar]`, `[Sch3]`, `[Sch5]` and the Burrow's `[Abun]` in `Units\NeutralAbilityFunc.txt`), which
`UI\SoundInfo\AbilitySounds.slk` resolves to `Abilities\Spells\Other\LoadUnload\Loading.wav`.
The Entangled Gold Mine's `[Aenc]` names none, so a wisp going to work is silent. Only the
hold's OWNER hears it. `playCargoSounds` in `render/mapViewer.ts` reads it off the garrison
rosters frame to frame rather than off a sim event, so a LAN client (snapshot rosters, no sim)
hears what the host does; only a LIVING passenger counts, so a transport shot down with its
cargo, or a razed burrow turning its crew out, plays nothing.

## Checks

`tools/tests/sim-transport-test.cjs` (in `pnpm sim:test`) pins the meeting, the idle-only nudge, the
legal drop, the point unload and its half-second beat, the ship landing on the shore, a
passenger dying aboard, seat counting, the silence of a passenger, the crash over land and over sea,
and the net.
