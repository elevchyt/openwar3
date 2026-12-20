# Campaigns (issue #101)

The TFT campaign screen and what it takes to actually start a chapter. Read this before
touching `src/data/campaigns.ts`, `src/ui/fdfCampaign.ts`, or the campaign half of
`src/main.ts` — most of what follows is *not* guessable from the file formats.

## Where the campaign lives

One text file describes the whole thing: **`UI\CampaignStrings_exp.txt`** (War3x, overridden
by War3xLocal for the localized strings). It documents itself in its own header comment, and
that comment decides several things this codebase would otherwise have had to invent:

| Key | Meaning |
| --- | --- |
| `[Index] CampaignList` | the campaign SECTIONS, in the order they appear on screen ("The order of these values is significant"). TFT's list has empty slots where the RoC campaigns were — skip them. |
| `Header` / `Name` | the two lines of a campaign row: "Sentinels Campaign" / "Terror of the Tides". |
| `DefaultOpen=1` | selectable by a new player. TFT opens the Sentinels and Bonus campaigns; Alliance and Scourge unlock behind them. |
| `Background` | a **war3skins.txt KEY**, "processed using the expansion naming convention" — `NightElfBackdrop` + `_V1` → `UI\Glues\SinglePlayer\NightElf_Exp\NightElf_Exp.mdl`. |
| `BackgroundFog*` | the screen's fog: style, `A,R,G,B` in 0–255, density, start, end. |
| `Cursor` | "Human = 0, Orc = 1, Undead = 2, Night Elf = 3" — the screen wears that race's cursor. |
| `AmbientSound` | an `AmbienceSounds.slk` row; the loop under the screen, replacing the main menu's wind. |
| `MissionN="Header","Name","File"` | one chapter. Up to 128; "more than 15 will make a scrollbar appear". |
| `IntroCinematic` / `OpenCinematic` / `EndCinematic` | same shape; they bracket the chapters in the list. |

Reign of Chaos's same-named `UI\CampaignStrings.txt` is an **older format** (no `CampaignList`;
parallel `TitleN`/`MissionN`/`FileN` keys; the campaigns are hardcoded frames in RoC's
`CampaignMenu.fdf`). We parse the TFT file only — RoC is a content profile for later.

### Three traps in that file, all verified against the archives

1. **A quoted field can contain a comma.** `Mission8="Chapter Seven, Part One",…` — split on
   commas naively and every field after it shifts by one.
2. **A row can have a FOURTH field.** The Bonus campaign's chapter two
   (`…OrcX02.w3x",1`) — read and ignored rather than guessed at.
3. **Not every `MissionN` is a map.** Legacy of the Damned's finale, "A Long Time Coming",
   names `Doodads\Cinematic\ArthasIllidanFight\ArthasIllidanFight.mdl` — a MODEL, played
   in-engine. That single row is why `CampaignEntry.playable` exists.

`.mdl` → `.mdx`: the data spells models the World Editor's way and the archives ship the
compiled form. That applies to the backdrops too (`loadCampaigns` does the swap).

`pnpm campaign:test` checks all of the above against the real archives.

## The screen

Built from the game's own `UI\FrameDef\Glue\CampaignMenu.fdf` (`src/ui/fdfCampaign.ts`).

**It is the one glue screen with no panel chrome.** The sprite-layer panel models carry a
`<Screen> Birth/Stand/Death` triple for every other screen in the game — MainMenu,
SinglePlayer, SinglePlayerSkirmish, Options, the whole Battle.net set — and **none for this
one**, because the reference hides the screen edges and lets the campaign's 3D scene fill the
frame. So `GlueScreenDef` grew a `backdrop` field: a screen with one skips the chrome clips
entirely, and `MenuScene.showBackdrop` swaps the 3D model, applies the campaign's fog, and
zeroes both sprite-layer viewports.

**A Birth plays only on a real switch.** The Campaign screen navigates to ITSELF constantly —
Back from a chapter list, picking the campaign you are already on, every re-mount of the two
modes over one FDF — and `showBackdrop` returns immediately when asked for the backdrop that is
already standing. Without that, each of those lurched the whole 3D scene and re-assembled it
behind a screen the player never left. A Birth is how a scene *arrives*; if it is already
there, it has arrived. Only a different campaign's model tears the old one down and births the
new one.

**The Birth is a camera move, and the camera is the model's.** A glue model's camera carries
`KCTR`/`KTTR`/`KCRL` tracks — NightElf_Exp sweeps its eye and rolls it across its
`Birth [6633..9933]` while Maiev turns to meet it — so `frameCameras` samples the camera at the
instance's current frame every frame rather than reading the static pose. The static pose is
where the camera ENDS; reading only that threw the whole shot away and made a model with a
Birth look as though it had none.

Two traps sit under that, and both produce the same "there is no animation" symptom:

* **Nothing in a glue scene is ever culled** (`neverCull`, `render/menuScene.ts`), and a campaign
  backdrop is why. mdx-m3-viewer only STEPS an instance it can see — `Scene.update` skips a grid
  cell outside the frustum, and `ModelInstance.update` is `if (rendered && isVisible(camera)) {
  render; updateAnimations }` — so an instance out of frame does not merely go undrawn, its CLIP
  STOPS. Here that is a DEADLOCK: the backdrop's own animation is what MOVES the camera, so the
  moment a sweep puts the set out of frame the clip stops and can never bring it back. The
  Scourge of Lordaeron is where it showed — its Birth tilts the eye up into Lordaeron's gate, and
  1.7 s into a 2.7 s sweep the BROAD phase dropped it (`testCell` reads the frustum planes at
  z=0, so a camera pitched up enough turns one of them nearly horizontal and every corner of the
  cell is "behind" it however big the cell is). The campaign then came up frozen on the black
  inside the arch with the chapter list printed over it. Both gates are opened once, for all four
  scenes: the cells are always visible and every instance gets a bounding sphere nothing can be
  outside of.
* **A stalled frame must not fast-forward the clip.** Building the screen blocks the main
  thread, and the first frame afterwards carries the whole stall as its `dt`. Fed straight to
  the animation clock, a 3.3 s hitch advanced the 3.3 s Birth in ONE step. The scene's step is
  clamped (`MAX_STEP_MS`).
* **The hand-off to `Stand` is watched, not timed.** With the step clamped, the clip runs behind
  wall time by however long the stall was, so a `setTimeout(birthLength)` cut the arrival short.
  `settleBackdrop` switches on the frame the Birth's last keyframe is reached.

**A change of scene crosses through black**, in either direction: onto a campaign screen from
the menu's own Icecrown, from one campaign's set to another, and back off a backdrop to the
menu, which is the same cut in reverse (`FADE_MS` in `ui/glue.ts`). Every other glue transition
is carried by the panel chrome sliding off and back on with the 3D background untouched behind
it; a campaign screen has no chrome, so a change there is one whole world cutting to another
with nothing covering the join. Re-entering the SAME backdrop is not a change and must not blink.

The black comes down **only once the old screen has gone** — after the chrome's Death clip and
the fade of its buttons, which are the game's own animation and belong in view. Fading first
made clicking Campaign look like an instant cut. It lifts again the moment the new scene
exists, so the backdrop's Birth plays in view rather than behind the cover.

A backdrop's camera is used **as authored**, with one correction: it frames a 4:3 screen
exactly (Maiev's ruins have nothing painted past their edges), so a wider viewport keeps the
authored HORIZONTAL extent and gives up height for it. Feed that vertical FOV to 16:9 unchanged
and you see scene that was never built — a black void down one side.

### Tuning a backdrop's camera and fog (issue #105)

The main menu's scene has had on-screen sliders since issue #54, and the campaign backdrops
share them: boot with **`?menudebug`** (e.g. `http://localhost:5173/?dev&menudebug`) and the
panel in the top-left drives whichever 3D scene is up. On the campaign screen its title reads
"Campaign backdrop — NightElf_Exp" and it carries **camera + fog only**, because that screen
has no sprite-layer chrome to frame anything against. "Log values" prints every backdrop
touched this session, one line per model path.

The edition is reachable without clicking through the menu: **`?dev&edition=roc`**
(`src/dev/devBoot.ts`), set before the install door because the switch re-points every object
table (`docs/editions.md`). A LOCKED campaign's backdrop still cannot be reached from a fresh
profile — its scene is only up once that campaign has been selected — so seeing one means
playing far enough to open it, or setting its progress by hand
(`openwar3.campaigns.<profile>` in localStorage, `data/campaignProgress.ts`). Unlocking them
all behind the debug flag was tried and taken back out: the tuning flag has no business
deciding what a profile has finished.

The camera sliders are dolly, pan X/Y, FOV × and — since pan and zoom cannot produce them —
three **orbit** angles in the game's own vocabulary (`docs/camera.md`): **rotation** (yaw about
world Z), **angle of attack** (pitch about the camera's right axis, positive raises the eye) and
**roll** (the up vector turned about the view direction, so the image spins without the framing
moving). They turn the eye about the MODEL's own camera target, which is the same thing a WC3
camera setup describes — an angle about a target, not a free-flying eye. The main menu's block
carries the identical three.

**Nothing is baked any more, and the sliders are for looking only.** A backdrop renders the model's own
camera at 0.6 × its field, its campaign's `BackgroundFog*` exactly and the model's own lights, which
is what a Direct3D trace of the real client showed it does (`docs/lighting.md`). The per-model table of
fitted cameras, fogs and colour grades this section used to describe is gone: fog looked as though it
buried the set only because the lighting underneath it was wrong. One block per backdrop MODEL remains
(`BackdropTuning`), so switching campaigns re-binds the sliders and each keeps what you left on it.

### The corner logo — currently OFF

**It is suppressed by request** (`SCENE_SPRITES` in `src/ui/fdfCampaign.ts` lists the frame among
the ones this screen does not draw). The reference does wear it, so this is a deliberate
departure and not a gap; what it takes to bring it back is below. The code that drew it is gone
from `src/`, so the constants in the block are a record of the values it used, not names to look
up: drop `WarCraftIIILogo` from that list, give the mount a `sprites` mapping again, and apply the size
and anchor in `buildCampaignRoot`:

```
const LOGO_W = 0.2235, LOGO_H = 0.1115;  // the CampaignLogo model's own extent, a 2:1 box
const LOGO_INSET = -0.012;               // TOPRIGHT of CampaignMenu, both axes
const LOGO_ART_TFT = "ReplaceableTextures\\WorldEditUI\\WarcraftIIIFTLogo.blp";
const LOGO_ART_ROC = "UI\\Glues\\SinglePlayer\\CampaignWarCraftIIILogo\\WarcraftIII-logo-alpha.blp";
```

`CampaignMenu.fdf` declares `WarCraftIIILogo` as a SPRITE with neither art nor size — the engine
hands it a MODEL, `war3skins.txt`'s `CampaignLogo`. Two traps live in that one frame:

1. **`CampaignLogo` is the one skin key with no `_V1` twin**, so the expansion naming convention
   that resolves the backdrops has nothing to resolve and the table only offers the RoC-era model,
   whose texture is the Reign of Chaos logo. The Frozen Throne art ships under the *main menu's*
   key instead: `MainMenuLogo_V1` → `WarCraftIIILogo_exp.mdx` → `ReplaceableTextures\WorldEditUI\
   WarcraftIIIFTLogo.blp`. TFT's campaign screen wears the expansion logo, so that texture is
   what we use when the install has it.
2. **The FDF's `SetPoint TOPRIGHT … 0.08, 0.04` belongs to the model, not to the art.** A glue
   model is a scene with its art somewhere inside a much larger authored extent, and those
   offsets push the extent off the corner so the art lands on it. We draw a flat texture that
   fills its whole box, so honouring them pushes the LOGO off-screen — it must be anchored
   inside the corner instead (the `LOGO_INSET` value above).

**Where the rows come from.** TFT's `CampaignMenu.fdf` declares no rows at all: it dropped
RoC's fourteen hand-authored `MissionNFrame`s for a runtime list (`CampaignListBox.fdf`, whose
entire contents are a scrollbar) so a custom campaign can carry 128 missions. The stock TFT
campaigns top out at 14, so nothing scrolls, and the geometry we build rows with is **RoC's
own**, out of the same file one edition earlier: a small header line, the name in grey under
it, and a `CampaignArrowButtonTemplate` (or `CampaignCameraButtonTemplate` for a row that
isn't a playable map) hanging off its left — the stack chained row to row. Chaining, not
computed offsets: a row's height is its text's, and only a chain knows it without measuring.

**But the list is CENTRED and the chain runs from its middle**, which is a correction to the file
rather than a copy of it. RoC anchors its BOTTOM row above the Back button and hangs every row
above off the one below — exactly right for a list that is always fourteen rows long, and wrong
for ours since the unreached rows stopped being drawn (above): what changes as a profile plays is
the list's LENGTH, and an end-anchored list walks up or down the screen as it does. Pinning the
MIDDLE is the only anchor that stands still — a fresh profile's two campaigns and the Scourge's
fifteen chapters are the same column centred the same way, and the rows a finished chapter adds
arrive half above and half below instead of shunting the lot. Both lists share it, so stepping
into a campaign does not make the column jump.

**The height it is centred on is arithmetic, not a measurement**, and that is what lets this stay
declarative. A one-line TEXT frame is exactly its own font size tall with no leading (the engine's
shrink-wrap — `ui/fdf/layout.ts` proves it off OptionsMenu.fdf's two parallel chains), so a row is
`headerFont + nameFont` and the step from one row's top to the next is `headerFont + pitch`, the
chain's own link. `listSpan()` is those two, and the first row is anchored half of it above
`LIST_CENTRE`. Checked against the running screen at 1600×900: fifteen chapters measure 92→808 px
and four campaigns 296→604, both centred on 450 to the pixel, and the longest clears the Back
button's top (825) by 17.

**And a row's height is its TYPE SIZE, which is why the rows carry their own.** The chain adds a
fixed pitch to whatever height each line asks for, so the font is what decides whether a campaign
fits the screen at all. Legacy of the Damned settles it — 14 chapters plus 2 cinematics, 16 rows,
the longest in the game — and at the templates' own sizes (`StandardSmallTextTemplate` 0.011 over
the header, `StandardTitleTextTemplate` 0.015 over the name) its top three ran off the top edge.
The rows are set one size down instead (0.0095 / 0.0125 for chapters, 0.0105 / 0.0135 for the
four campaign rows, which never crowd). The reference never meets this problem because it
*scrolls*: `CampaignListBox.fdf`, and the index says exactly when it kicks in — "putting more
than 15 will make a scrollbar appear to see the rest". Until that list box is real, the type is
what makes the room, and any campaign past 16 rows will need the scrollbar rather than a smaller
font.

**The bottom-centre title must be handed over at BUILD time.** `MissionName` and
`MissionNameHeader` declare no `Width` — the engine auto-sizes a TEXT frame to its string — so
the layout measures whatever text it can see, and what the FDF gives it is `EMPTY_STRING`.
Written in afterwards with `setText`, "Legacy of the Damned" landed in a box measured for nothing
and rendered as a column of single letters. It goes through `textOverrides` on the mount, which
is the input the measure pass actually reads.

Two modes over one FDF, as the reference has it: the campaign list, then that campaign's
chapters. Both `CampaignSelectFrame` and `MissionSelectFrame` stay mounted (RoC's glue script
hides the individual rows, never the two containers), so the logo, the difficulty box and the
bottom-centre title belong to the screen in either mode.

## Progress and difficulty

WC3 keeps campaign progress in the PROFILE ("Each profile will hold information for your
campaign progress" — GlobalStrings `PROFILE_MESSAGE`), and so do we (issue #80): both keys in
`src/data/campaignProgress.ts` are suffixed with the profile in play by `profileKey`
(`src/data/profiles.ts`), and deleting that profile takes them with it. Within a profile the
rules are the game's: chapter N+1 opens when N is completed, and a campaign opens when the one
before it in list order is finished.

"Completed" is the map's own word for it: `RemovePlayer(p, PLAYER_GAME_RESULT_VICTORY)`, which
`CustomVictoryBJ` calls before it shows anything — surfaced as `MapViewerScene.onLocalVictory`.

**What is locked is not on the screen at all.** A campaign this profile has not opened and a
chapter it has not reached are not greyed rows — they are not built, and the screen has no
placeholder for them: a fresh Frozen Throne profile's campaign list is the Sentinels and the
Bonus campaign, a fresh Reign of Chaos one is the Prologue and the Human campaign, and each
chapter list is the chapters played plus the next one. That is what the reference does, and it
is also the point of holding a campaign back — a locked row that still read "Legacy of the
Damned" would name what the screen is keeping. The two lists the screen is built from are
`openCampaigns` and `openRows` (`src/data/campaignProgress.ts`); **a row index is therefore a
place on the SCREEN, not a place in `campaigns` or in `campaignRows`**, so each row carries what
it stands for (`CampaignRow.mission`, −1 for a cinematic) rather than being counted back out of
the list. `tools/tests/campaign-progress-test.cjs` pins both, the unlock chain and the growing chapter
list, against a stub profile store.

The campaign's own cinematics are not chapters and are not gated like them: the Intro and Open
ones bracket the campaign from the front and are listed from the first visit (you may watch
"The Awakening" before playing chapter one, or not), while the End one is its last word and
appears with the last chapter done. A cinematic row PLAYS its film (see *Cinematics* below) on an
install and browser that can, and is listed and dead where they cannot.

## Cinematics

A cinematic row's third field names a MOVIE (`OpenCinematic="Cinematic","The Awakening","IntroX"`),
and 1.30.4 ships three files for it, all named after that field:

| File | What it is |
|---|---|
| `Movies\<name>.avi` | **VP9** video in a RIFF AVI, 800×368 at 24 fps, **no sound** (ffprobe: one stream, `VP90`) |
| `Movies\Audio\<name>.mp3` | the whole soundtrack — score, voices and effects |
| `Movies\Captions\<name>.srt` | the words, shown when Options → Sound → **Subtitles** is on |

`src/video/avi.ts` demuxes the AVI (just the first video stream's frame chunks; an EMPTY chunk is a
dropped frame that still takes its tick) and reads the SRT; `src/ui/moviePlayer.ts` hands the frames
to the browser's own VP9 decoder (WebCodecs `VideoDecoder`), draws each on a canvas when the
SOUNDTRACK's clock reaches it (the mp3 is the master clock, as a film's sound is), and puts the
captions in the game's own `UI\FrameDef\Glue\MovieScreen.fdf` "Caption" frame. Nothing is shipped.
`tools/tests/video-avi-test.cjs` pins the container and captions against the install's IntroX.

- **Software decoding, asked for.** Chrome's default path handed the film to the GPU's VP9 decoder,
  which gave up ~25 frames in ("EncodingError: Decoding error.") on a machine where libvpx plays it
  end to end; `hardwareAcceleration: "prefer-software"` — an 800×368 film is nothing for a CPU.
- **Through black, both ways** (ours, the developer's call): the screen under the film fades out on
  the edition switch's `WORLD_FADE_MS` before the first frame, and a skip or the film's end fades
  picture and soundtrack down together before the black lifts off the chapter list. The menu theme
  and the campaign's ambience stop under the film and come back after it.
- **Skipping** is Escape, Space or a left click (the developer's three). The keys are swallowed
  until the black has lifted, so the screen underneath never hears Escape as Back.
- **Volume** is the Sound slider's (ours): a film is dialogue and effects as much as score.
- **Where it cannot play**, the row stays dead: an MPQ-era install keeps its movies as
  `Movies\<name>.mpq` — AVIs of MPEG-4 Part 2 under Blizzard's `BLZ0` fourcc, which no browser
  decodes — and a browser without WebCodecs has no decoder. `movieAvailable` asks only the file's
  NAME and the browser's codec support once, because the films are tens of megabytes each and the
  question is asked of a whole campaign list. Legacy of the Damned's "A Long Time Coming" names a
  MODEL, not a movie, and stays dead.

The screen also REMEMBERS its campaign across a trip into a chapter, and the profile underneath
it can change while it does (the Single Player screen switches profiles). `openCampaignScreen`
re-checks the remembered campaign against the profile in play and falls back to the first, which
is always open.

**Difficulty is not cosmetic.** The screen's dropdown reaches the map through
`MeleeConfig.difficulty` → `GetGameDifficulty` (common.j: EASY 0 / NORMAL 1 / HARD 2 /
INSANE 3). Terror of the Tides gates three of its waves on it directly, and blizzard.j's
"Reduce Difficulty" writes it back through `SetGameDifficulty`.

## Starting a chapter

Campaign maps live **inside the archives** (`Maps\FrozenThrone\Campaign\*.w3x` in
War3x/War3xLocal), not in the install's `Maps\` folder the Custom Game screen browses — so the
bytes come from the VFS, and `startGame` takes `File | Uint8Array`. From there it is the
ordinary custom-map path: the map is not melee-flagged, so its own triggers set the mission up.

`.w3n` campaign archives (a custom campaign packaged as one file) are a separate thing and are
**not** implemented — the stock campaigns ship as loose maps inside the MPQs, and the only
`.w3n` in an MPQ-era install is War3x's `DemoCampaign.w3n`.

For DRIVING one — a chapter cannot be reached through the dev boot's `?map=`, whose manifest
lists the install's `Maps\` folder and not the archives — there is `?dev&chapter=NightElfX01`
(`&difficulty=easy|normal|hard`). It resolves the name against the campaign index and starts the
chapter on `campaignConfig`, exactly as the campaign screen would. See `src/dev/devBoot.ts`.

**ESC skips the opening cinematic**, as it does in the game — the engine raises
`EVENT_PLAYER_END_CINEMATIC` for the local player while the interface is hidden, and the chapter's
own `Intro Skipped` trigger does the rest. It is the map that decides when a cinematic is
skippable at all (`gg_trg_Intro_Skipped` is created disabled), so this is one line of engine and
a lot of map. See [`docs/triggers.md`](triggers.md) §7.24.

**…and the screen goes out before it lands.** What a skip DOES is violent: Reign of Chaos's first
human chapter teleports Arthas and four footmen to their end positions, removes the villagers,
resets the sky and cuts the camera, all in one action — and, unlike TFT's night elf chapter, with
no fade of its own (`Trig_Intro_Cancel_Actions` against `Trig_Intro_Skipped_Actions`). Landed on a
live frame that is a hard cut to a different scene, so ESC now fades the screen to black first,
fires the event at FULL BLACK, and fades up from there (`MapViewerScene.beginCinematicSkip`).

Three things about it are worth keeping:

* **The cover is not a cine filter.** The map's fade is the script's (`DisplayCineFilter`, drawn
  over the world and under the interface because the map turned the interface off itself); this
  one is the engine's and covers the interface too, because the skip lands at black and that is
  where the console comes BACK — anything left uncovered pops in at full brightness over a dark
  screen. They also have to be able to run at once: a chapter that fades on a skip starts its
  fade from the press, i.e. underneath this one, and ours coming off then reveals its black
  rather than a flash of the world.
* **A press the map will not answer is not covered.** `Interpreter.playerEventAnswered` asks
  whether any ENABLED trigger is registered for the event first — a chapter enables its skip
  trigger only for the length of a cinematic — or ESC would black the screen for a second and a
  quarter and change nothing.
* **The timings are ours** (0.5 s out, a 0.25 s beat at black, 0.5 s back). Nothing in the install
  describes an engine-side skip fade; 0.5 s is what every campaign chapter's own skip trigger
  fades in (`CinematicFadeBJ(…, 0.50, …)`), so the two read as one move when a chapter does both.

### Two engine bugs the first chapter found

Both were invisible until a campaign map was actually started, and both are the kind that make
a map look broken rather than throw:

1. **The doodad object table has two layouts.** `war3map.w3d`'s modifications carry an optional
   level/data-pointer pair; mdx-m3-viewer hardcodes "yes" for w3d/w3a/w3q. That holds for w3a
   (43/43 of the bundled maps) and w3q (15/15), but of 44 `w3d` files only 12 carry it — the
   Bonus campaign's, the last maps Blizzard authored. The other 32 threw "unknown variable
   type" and took the whole map load down. Now detected per file
   (`patches/mdx-m3-viewer@5.12.0.patch`).
2. **Waits inside the trigger QUEUE were dropped.** blizzard.j's `QueuedTriggerAttemptExec`
   runs the queue by calling `TriggerExecuteBJ(...)` from inside an `if` — an expression, which
   JavaScript cannot suspend. Every queued trigger therefore died at its first
   `TriggerSleepAction`. Campaign cinematics ARE queued triggers: chapter one faded to black,
   queued its continuation, and sat black forever. The interpreter now adopts the rest of such a
   callback as its own thread (`runSync`); conditions and filters keep the strict behaviour,
   because WC3 forbids a wait there too.

## Destructibles are widgets, not scenery

The first chapter shuts its opening path with an Elven Gate, and there was no way to attack
it — a destructible was map geometry, a pathing footprint and a JASS handle, with no life to
spend, no body to stand beside and no identity a weapon could match. It is a sim UNIT now
(`RtsController.addDestructible`), which is how WC3 has it too: a destructable and a unit meet
one class up, at `CWidget`. Three things make it a destructible rather than a unit —
`neutralPassive` (so nothing ever AUTO-acquires a crate), `targetKey` (its `targType`, matched
against a weapon's Targets Allowed), and no body of its own (the doodad pass already drew it).

The data decides which ones, and it is unambiguous:

| `DestructableData` | what it means here |
| --- | --- |
| `selectable` | can a click pick it up at all — 0 on the invisible platforms a map lays down by the hundred. **0 on all 129 rows of Reign of Chaos's tables**, gates and all, so a RoC match asks `Custom_V1`'s row of the same id instead (issue #226: Exodus of the Horde's gates) |
| `targType` | the weapon-target class. `debris` (77 types) and `wall` (15) are attackable; **every** melee unit's Targets Allowed reads `ground,structure,debris,item,ward`. `bridge` (100) and `decoration` (28) are in nobody's list |
| `HP` / `radius` | life and the collider a unit stands off from |
| `armor` | the MATERIAL struck (Wood/Stone/Flesh) — the impact SOUND, not a damage class. There is no destructable row in the damage table, so a blow lands undivided |
| `portraitmodel` | the bust the selection panel shows; the doodad's own model is a piece of terrain |

Rise of the Naga seeds 17 of its 2698 destructibles this way (the rest are 2502 trees, which
have their own harvest path, and scenery).

**Life crosses the bridge in both directions.** The sim drives the record's `life` down as the
gate is hit, and the script's own `SetDestructableLife` / `DestructableRestoreLife` /
`KillDestructable` drive the sim unit's hp — this chapter opens by knocking its gate to a fifth
(`SetDestructableLife(gg_dest_LTe1_1140, 0.20 * life)`), and without that the player would face
all 500. Death routes back out through the same `killDestructible` a trigger goes through, so a
gate broken by an axe opens exactly as one opened by `ModifyGateBJ`: death clip held on its last
frame, collider down to the posts `pathTexDeath` keeps.

Two traps, both found by doing it:

1. **Seed AFTER `setPlacedOrder`.** That call reserves sim ids 1..N for the `.doo`'s own units
   and resets the counter above them. Seeding first handed the destructibles ids 1–14 and the
   placed units then took those same ids back — a gate quietly became a Watcher.
2. **Attach the body LATE.** The sim units are created as soon as the pathing is known; the
   viewer builds its 3905 doodad instances after that. Seeding with a null body left every gate
   orderable but un-*clickable*, because picking walks the Entry list and an Entry is exactly
   what a body buys. It is retried per frame, the same late-attach a script-spawned unit gets.

`pnpm sim:test` pins the rules (`tools/tests/sim-destructible-test.cjs`).

## A chapter is not a skirmish

Four things the campaign path had inherited from the Custom Game screen and should not have,
all in `campaignConfig` / `beginMatch`:

**It starts BLACK.** `fog: "explored"` is the lobby's convenience default; no campaign map has
ever handed you its terrain. It matters beyond looks — the chapter's own script is what parts
the mask, and Rise of the Naga's intro even wipes the map back to `FOG_OF_WAR_MASKED` when the
cinematic is skipped, which only makes sense against a map that was never explored.

**The sides have NAMES.** A campaign map names every player it fields in its w3i player records
— "Watchers", "Illidan's Naga", "Illidan's Servitors", "Ferocious Beasts", "Wild Mur'guls",
"Night Elf Villagers", "Prisoners", "Illidan" — and that is what WC3 prints under a hovered
enemy. They are TRIGSTR keys into the map's own `war3map.wts`, resolved in `parseMapInfo` and
carried on `PlayerSlot.name` → `SlotConfig.name` → the hover tooltip. Only a slot the map left
unnamed falls back to "Computer (Normal)".

**…including the sides no lobby seats.** The w3i player TYPE is 1 user / 2 computer / **3 neutral
/ 4 rescuable**, and `parseMapInfo` kept only the first two — everything downstream of it is a
question about lobby ROWS, and neutral players have none (the real client shows no row for
"Prisoners" either). But they are players: they own units, they hold a colour, they sit in one of
the map's forces, and the map names them. Rise of the Naga fields three — the Watchers' trackers
(1), the Night Elf Villagers (2) and the Prisoners (9) — so the villagers you are sent to save
and the caged prisoners you are sent to free all hovered as a bare "Player 3" / "Player 10" while
every hostile side across the map read its own name. They now ride beside the slots as
`MapInfo.neutralPlayers` and are appended to the match's `MeleeConfig.slots` with the controller
the MAP gave them, which also keeps `applyLobby` from writing MAP_CONTROL_USER over the
`SetPlayerController(p, MAP_CONTROL_NEUTRAL)` the chapter's own `config()` just ran.

**And the player's colour is the MAP's.** Chapter one recolours Maiev's slot 0 to
`PLAYER_COLOR_BLUE`; the HUD portrait was passing the owner's SLOT to `setTeamColor` and so
showed a red bust over blue units. Everything that tints team-coloured art asks
`RtsController.playerColor(owner)` — the units did, the bust and the build ghosts did not.

**It is titled by the CAMPAIGN, not by the map.** The quest log's header read `NightElfX01`,
and that is not a bug in the resolution: the map's own w3i name is `TRIGSTR_003`, and string 3
of its `war3map.wts` is the literal text "NightElfX01". A chapter is named by the campaign index
("Chapter One" / "Rise of the Naga"), so the campaign start states it (`MeleeConfig.mapName`).

## A team is not an alliance, and an alliance is not shared sight

Every side allied to you lit its own corner of the first chapter from the opening frame: the
Watchers' trackers, the Night Elf Villagers and the Prisoners each sat in a pool of explored
ground with their dots on the minimap, across a map the player had not walked. Two separate
causes, and the same mistaken step in both — treating a TEAM as a vision-sharing group.

**A force's flags say what it grants**, and the World Editor proves the mapping by compiling
them into `InitCustomTeams`. Read per force across the campaign maps: flags `1` emits
`SetPlayerAllianceStateAllyBJ` alone (NightElfX01, OrcX01, NightElfX05); `8` emits
`SetPlayerAllianceStateVisionBJ` alone (NightElfX07's third force); `9` emits both; `57`/`59`
add `…ControlBJ` and allied victory; `0` emits nothing at all (NightElfX06's first force — five
members and no pact between them). So `0x01` allied, `0x02` allied victory, `0x08` shared vision,
`0x10`/`0x20` shared (advanced) control. Chapter one's two forces are **1**: allied, and you
still have to go and look. The seeding takes those grants now (`MapInfo.ForceGrants` →
`MeleeConfig.forces` → `AllianceTable.seedFromTeams`); a melee lobby declares no forces and keeps
its own promise, allies allied and sharing sight.

**And a viewpoint's own units are the ones it OWNS.** `revealsFor` short-circuited on
`u.team === this.team`, which is indistinguishable from correct in a melee game — allies there
share vision anyway — and wrong the moment a map allies you without it. Same for `fogHides`,
`fogBlocksClick` and the minimap's dots. Your own units always reveal, are always drawn, and are
always on the minimap; anybody else's need `ALLIANCE_SHARED_VISION` or a pair of your own eyes.
(A team-ONLY viewpoint — `player: -1`, minted for the creep team — still means team, because it
has no slot to own anything.)

## Green is what you own

`UI\MiscData.txt`'s `[SelectionCircle]` block defines exactly three colours and there is no
fourth:

```
ColorFriend=255,0,255,0     // green
ColorNeutral=255,255,255,0  // yellow
ColorEnemy=255,255,0,0      // red
```

An ally is not you: their units and buildings ring the neutral **yellow**, the same as a shop, a
critter or a gold mine, and the same as every player the map plays as neutral. Ours read
`owner === local || team === teamOf(local)` and painted a whole allied force green — which in
this chapter is most of what is on screen. The colour is picked where the alliance table is
(`RtsController.ringAllegiance`) and the renderer just spends it.

**A placed AI unit holds its ground.** `Units\MiscGame.txt` states the rule for a *unit*, not
for a creep: "After a unit has strayed 'GuardDistance' from where it started, that unit begins
thinking about heading back to its start position" (600, with `MaxGuardDistance` 1000 and
`GuardReturnTime` 5 s). Without it an auto-acquired chase RATCHETS — kill something 600 out,
re-acquire from the new spot, repeat — and a placed unit walks off across the map. So a computer
player's units carry the LEASH half of the guard behaviour (`SimUnit.guarding`) and nothing else:
no sleep, no camp cohesion, no bounty — those are Neutral Hostile's own. The post is fixed in one
sweep when `holdWorld(false)` releases the world, because a map has several ways to put a unit
down (the `.doo` adoption, `CreateUnit` inside `CreateAllUnits`, a `CreateNUnitsAtLoc` in its
init) and "where it was standing when the map finished setting up" covers all of them. Anything
that COMMANDS the unit clears the post, and an ORDERED attack is never leashed — a scripted
attack wave means it.

**A gate is clicked by its `selcircsize`.** `radius` is the "Elevation Sample Radius"
(WorldEditStrings `WESTRING_BEVAL_BRAD`), 50 on every gate in the game; `selcircsize` is
"Selection Size - Game" (`WESTRING_BEVAL_BGSC`) and reads **512** for all 45 of them, 128 for a
tree, 60 for a crate. Sizing the selection off `radius` made a 640-unit Elven Gate clickable only
within a stride of its centre.

## A gate written with a life of 0 is not an open gate

The `.doo`'s `life` byte is a PERCENT of the type's HP, and 0 usually means "placed dead" — the
felled trees and rubble the maps scatter by the hundred. It does **not** mean that on a gate, and
`DestructableData` says which types those are: `canPlaceDead` ("Editor - Can Place Dead") is 1 on
all 27 tree types and 0 on all 15 walls, all 100 bridges and **every gate in the game**.

Across the 97 bundled maps, life-0 records on a `canPlaceDead=0` type are eighteen, and every one
of them is a gate or a door. NightElfX07 settles what they mean: its cage gate `gg_dest_DTg3_0739`
is written with life 0 and the map OPENS it later —

```
call SetDestructableLife( gg_dest_DTg3_0739, 0.00 )   // "Player Kills Paladin Guards"
```

— which it could not do if the gate had started open. Read as dead, Rise of the Naga's vertical
Elven Gate at (384, -4352) lost its life bar and all but the two posts its `pathTexDeath` keeps,
while the doodad pass went on drawing a closed gate across the path: a gate you could see, could
not attack, and could walk through. So a type that cannot be placed dead never is, and stands at
full life. (`pnpm sim:test` pins it.)

A type that CAN be placed dead is drawn dead, too, and that is the renderer's job rather than the
sim's: the viewer's doodad pass ignores the life byte and builds every doodad standing.
`MapViewerScene.poseDeadPlaced` puts each such record's model on the last frame of its `death`
clip — the stump, since a tree model has no "dead" clip of its own — once its model and its canopy
override have streamed in, matched at its exact spot. (4)LostTemple has 36 of them by the bases.

## A ship is a place to stand, and the sea is a place to sail

Chapter one ends its harbour cinematic by putting Illidan on a boat:

```
call IssueTargetOrderBJ( udg_Illidan, "board", gg_unit_e000_0034 )
...
call TriggerRegisterUnitEvent( gg_trg_Ships_Sails, gg_unit_Eevi_0030, EVENT_UNIT_LOADED )
```

Three things had to exist for that to play, and none of them did.

**The cargo hold is one mechanism with two members.** We had the Orc Burrow's (`Abun`, workers
only, four of them) and nothing else. `AbilityData.slk` keeps both under the `code` column we
dispatch on everywhere: `Abun` is "Cargo Hold (Burrow)", `Acar` is the transport's — alias `Sch5`
"Cargo Hold (Ship)" with `Dataa1` = 10 on every transport ship (hbot/obot/nbot/etrs/ubot) and
`Sch3` = 8 on the Goblin Zeppelin and the air barge. The other rows named "Cargo Hold" are NOT
this and are deliberately excluded: `Advc` is Devour, `Sch2`/`Amtc` the Meat Wagon's corpse bin,
`Aenc` a Gold Mine's crew. A burrow still takes only workers; a transport takes any ground unit
that is not a building or a flier (`Acar` targs: `ground,friend,vuln,invu`). Passengers ride with
the carrier — a ship that sailed off without them would put them ashore at the dock they boarded
from.

**"board" is an order, and it was falling through to `follow`.** The order strings are the game's
own: `Slo3`/`Sloa` carry `Order=load` and `Sdro`/`Adro` `Order=unload` (NeutralAbilityFunc.txt) —
those sit on the CARRIER — while **`board`** is the passenger's and appears in no ability row.
Unhandled, it hit the generic target-order rule ("not hostile → follow") and Illidan walked
circles round the boat forever. `Authority.cargoOrder` takes all three now, and takes them
*before* `castOrder`, or a ship told to "load" would be asked to cast its own `Slo3`.

**A transport paths the WATER.** `movetype=float` is the flag, and the pathing map already
carries the other half of the answer: `war3map.wpm`'s `0x40` bit is "no water". Counted over this
chapter's own wpm (384×512): 67,768 cells are a bare `0x40` (open land), 46,304 are `0x0a` —
Unwalkable + Unbuildable with `0x40` CLEAR, which is the ocean — and 40,328 `0xce` / 12,516
`0xca` are Unwalkable *with* `0x40` set: cliffs, which are not water and which no boat sails
over. So a ground unit asks "is Unwalkable clear?" and a floating one asks "is NoWater clear?",
over one grid, and the shallows (`0x00`) answer yes to both exactly as WC3 has it. That is
`PathDomain` in `src/sim/pathing.ts`, threaded through `findPath`/`smoothPath` and every
walkability test a mover makes. It also fixes the spawn: `createScriptUnit` displaces a unit
created on a blocked cell to the nearest fit, and asked the ground question, every one of the
harbour's `CreateUnit(p, 'etrs', …)` ships was displaced onto the nearest beach.

**And a passenger is not there to collide with.** Cargo rides at its carrier's exact position, so
the separation pass read the two as one unit standing inside another and shoved the ship off
course a few hundred units into the voyage. `resolveCollisions` now skips anything `isOffField`
says is not on the field — which a mining peon and a devoured sheep were only ever saved from by
sitting inside a building's footprint.

`EVENT_UNIT_LOADED` (88, and its player twin 51) is raised by the sim, matched on the PASSENGER —
that is what the map's own registration settles, since it registers on Illidan and not on the
boat — and answers `GetLoadedUnit` / `GetTransportUnit`. `pnpm sim:test` pins the whole path
(`tools/tests/sim-transport-test.cjs`).

## A creep with no "Attack" was swinging its War Stomp

`Owlbear.mdx` — the Wildkin, the Enraged Wildkin and the **Berserk Wildkin** (`nowb`/`nowe`/
`nowk`), which chapter one stages swinging at a Watcher in its own side-quest cinematic —
authors its attack clips in this order:

```
"Attack Spell Slam" | "Attack Slam" | "Attack Slam -2"
```

There is no plain `"Attack"`, and the picker's last-resort rule was "the first sequence whose
name CONTAINS attack" — the War Stomp. So the Berserk Wildkin played a two-armed ground pound
at every blow and never once used either of its two real slams.

102 of the 835 unit models author no plain attack clip, and the fix is scoped by what
the tokens MEAN: a `spell` clip is a cast, and casts are picked by the cast-tag matcher off
`seqNames`, not by the swing picker — the same reason `defend` (a stance), `swim` (a state we
never enter) and `gold`/`lumber` (carry poses) are already excluded from the carry-attack list.
Run over every unit model, that changes the swing for exactly six model families — the Owlbear,
the sasquatches, the furbolgs and the jungle bear — each from `Attack Spell Slam` to
`Attack Slam`, and leaves every other unit's choice untouched. A caster whose ONLY attack clip
is a spell (a Priest's `"Spell Attack"`, 12 models) still falls through to it, because there it
IS the attack. `pnpm sim:test` pins all three cases against the models' own sequence lists.

## …and a blank is not one of them

The rule below has one exception it must respect, and the cinematic panel is where it bites.
`CinematicPortraitCover` — the frame drawn OVER the 3D bust — names `EscMenuBlankBackground` as
its background, which resolves to that same `blank-background.blp`: an all-zero alpha, and (this
is what separates it) a single flat colour end to end. Forced opaque it becomes a black plate over
the portrait, and every transmission in every cinematic plays to an empty frame. So the rule reads
the picture as well as the alpha: painted art (the button faces are 32–50+ distinct colours) is
drawn opaque, a texture of one flat colour is left exactly as it is — nothing.

## Four button faces with a dead alpha channel

Under the night elf (and undead) skin, every in-game button — the F10 menu's, the quest log's
"Done" — came up as a bare gold border with the world showing through it.

The art is there and the skin table points at it: `[NightElf] EscMenuButtonBackground =
UI\Widgets\EscMenu\NightElf\nightelf-options-button-background.blp`, a painted 256×256 with 50+
distinct colours. Its **alpha channel is all zeros**. Six BLPs in the whole install decode that
way, and four of them are these button faces (night elf + undead, normal and pushed); the other
two are `ShadowBuildingNull.blp` and `blank-background.blp`, both of which are *meant* to be
invisible and are used as a shadow and as a "this row does not highlight" marker respectively.

Human and orc point the same key at art with a live alpha (191 flat — the translucent slate the
reference screenshot shows), so the channel is honoured wherever it says anything. This is the
case where it says nothing at all, and the game plainly draws it. So a UI texture whose alpha
is entirely zero is drawn opaque — the `reviveDeadAlpha` option of the BLP decoder
(`src/render/blputil.ts`), which the FDF renderer asks for (`src/ui/fdf/render.ts`). It works at
DECODE time, because a canvas premultiplies and the colour is gone by the time a backdrop is
composed. A texture that is one flat colour end to end is left alone, so the blank highlight
stays invisible, and the null shadow never asks for it.

## Finishing a chapter: Continue plays the next one

WC3 has no "next chapter" screen and no engine-side chapter list at play time. A chapter ends
with its own trigger naming its successor and then declaring victory — Human01's `Next Level Run`
is the whole of it:

```
call SetNextLevelBJ( "Maps\\Campaign\\Human02.w3m" )
call CustomVictoryBJ( udg_AAAP_Arthas, true, true )
```

`SetNextLevelBJ` only writes a `Scripts\Blizzard.j` global (`bj_changeLevelMapName`), and
`CustomVictoryBJ` puts up the victory dialog. **The branch that matters is inside the Continue
button**, and it is the same three lines in `CustomVictoryOkBJ` (the button) and
`CustomVictorySkipBJ` (a chapter that asked for no dialog):

```
if (bj_changeLevelMapName == null) then
    call EndGame( bj_changeLevelShowScores )
else
    call ChangeLevel( bj_changeLevelMapName, bj_changeLevelShowScores )
endif
```

So a MELEE map, which never calls `SetNextLevelBJ`, leaves through `EndGame` and a CAMPAIGN
chapter leaves through `ChangeLevel` — two different natives behind one button, and `ChangeLevel`
was a no-op here. That is why Continue appeared to do nothing: the dialog closed and the player
was left standing in the chapter they had just won.

It is also why the dialog's two buttons are worded differently in a campaign. The melee screen
(`MeleeVictoryDialogBJ`) says **Continue Game** / **Quit Game**; the campaign one
(`CustomVictoryDialogBJ`) says **Continue** / **Quit Campaign** — `GAMEOVER_CONTINUE` and
`GAMEOVER_QUIT_MISSION`, different `GlobalStrings.fdf` keys, read rather than retyped. (The
second of those is one of the file's small traps: the KEY says mission and the STRING says
"Quit Campaign".)

`ChangeLevel` arrives as `MapViewerScene.onChangeLevel` and is answered in `src/main.ts`
(`changeLevel`): the match is taken down exactly as End Game takes it down (`endMatch`), the
named map is read out of the archives, and the ordinary chapter path starts it. The path is
looked up in the campaign index first, and that lookup does three things at once — it gives the
loading screen its "Chapter Two / Blackrock & Roll" (a campaign map's own w3i name is the
file's), it moves the campaign screen the player will eventually quit to onto the new chapter's
list, and it credits the NEXT chapter's victory to the next chapter. A map the index does not
name still plays, under its own file name, finishing nothing.

Progress is not touched here: a chapter is completed by `RemovePlayer(p, PLAYER_GAME_RESULT_VICTORY)`,
which `CustomVictoryBJ` raises before it shows anything, and that is already what opens the next
chapter on the campaign screen (`data/campaignProgress.ts`). Continue and Quit Mission both leave
the chapter behind them recorded; only what comes next differs.

## The hero carries over: game caches

A campaign chapter is a separate map with a separate world, so the only thing that can travel
between two of them is what the script writes down. WC3's mechanism is the **game cache**, and
`Scripts\common.j` says where one lives in the comment over the native that makes it:

```
// Creates a new or reads in an existing game cache file stored
// in the current campaign profile dir
native  InitGameCache    takes string campaignFile returns gamecache
```

So a cache is a FILE and it belongs to a **profile**. Both halves are real here
([`src/data/gameCache.ts`](../src/data/gameCache.ts)): the store is `openwar3.gamecache` under
`profileKey`, listed in profiles.ts's `PROFILE_OWNED`, so two players on one install have two
campaigns with their own heroes, levels, experience and belts — and deleting a profile takes its
caches with it, which is what `PROFILE_MESSAGE` promises on the Single Player screen. **The file
name is the whole of the separation between the two editions** and it is the game's own: RoC's
chapters all say `InitGameCacheBJ("Campaigns.w3v")`, TFT's all say `"Campaigns.w3x"`.

A chapter ends by filing its hero under the chapter that will want it…

```
call InitGameCacheBJ( "Campaigns.w3v" )                                   // Human01, Next Level Prep
call StoreUnitBJ( udg_Arthas, "Arthas", "Human02", GetLastCreatedGameCacheBJ() )
call SaveGameCacheBJ( GetLastCreatedGameCacheBJ() )
```

…and the next one opens by asking for it back, with a hand-written fallback if it is not there:

```
call RestoreUnitLocFacingAngleBJ( "Arthas", "Human02", GetLastCreatedGameCacheBJ(), … )  // Human02
set udg_Arthas = GetLastRestoredUnitBJ()
if ( udg_Arthas != null ) then
    return
endif
// If the hero data wasn't found, create a default hero
call CreateNUnitsAtLoc( 1, 'Hart', Player(1), GetRectCenter(gg_rct_ArthasStart), 90.00 )
call SetHeroLevel( udg_Arthas, 2, false )
call SelectHeroSkill( udg_Arthas, 'AHhb' )
```

**A miss is a supported answer, not a failure** — "If the label is not found, no unit will be
created, and 'Last Restored Unit' will have the value 'No Unit'" (UI\TriggerStrings.txt) — which
is why a fresh profile simply plays chapter two with the default hero, exactly as the reference
does, and why nothing on this path throws.

### What a stored unit is made of

Nothing in the install states the field list, so it is settled by what the campaign DOES with
it (`SimWorld.storeUnitState`):

| carried | why |
| --- | --- |
| hero level, experience, unspent skill points, the RANK of every ability | it is the point of the mechanism: Human02's own fallback hand-writes `SetHeroLevel(…, 2, false)` plus two `SelectHeroSkill` calls, i.e. a copy of what the player would have arrived with |
| the INVENTORY, slot for slot, with charges | proved by the TFT campaign's shared **stash**: `OrcX02` creates a throwaway `Obla`, moves the stash building's items into it, `StoreUnit`s *that*, and restores it on the next chapter. The dummy has no level, no experience and no abilities — an inventory is the only thing it carries, so without this the whole Rexxar stash is a no-op |
| permanent TOME gains, as a DELTA over the unit type's own numbers | what the player earned travels; what the chapter says the hero is (its own `war3map.w3u`) stays the chapter's |
| the hero's given name | it is rolled at spawn, and Arthas must not be re-rolled into somebody else |

and two that deliberately do not:

* **hit points and mana.** A restored unit arrives whole. Not one chapter in the game tops a
  restored hero up afterwards, which a wounded arrival would have forced them all to do — and
  the fallback branch beside it creates a fresh, full-health hero, so the two arrivals would
  otherwise differ in a way no mission designer accounted for.
* **the level-up nova.** `applyStoredUnit` writes the level down rather than levelling the hero
  up to it: `setHeroLevel` walks a hero one rank at a time and each rank fires the nova and an
  `EVENT_PLAYER_HERO_LEVEL`, which on a chapter's opening frame — into a map whose triggers are
  already registered — is five of each. A restore is not a promotion. The attributes still come
  out right because `recomputeStats` DERIVES them from the level
  (`baseStr + strPerLevel × (level − 1)`) rather than accumulating them per level-up.

`RestoreUnit` is a **create** with that state put on top of it, through the ordinary door
(`RtsController.restoreScriptUnit` → `createScriptUnit`), so a restored Arthas is an ordinary
unit of his type the moment he exists and nothing downstream has to know where he came from.
`tools/tests/sim-game-cache-test.cjs` pins every row of the table above.

## Losing: Restart, and the difficulty that comes back up

The defeat dialog is the victory one's twin and is also plain JASS (`CustomDefeatDialogBJ`),
with four buttons in single player: **Restart**, **Reduce Difficulty** (unless you are already on
Easy), **Load**, **Quit Campaign**. The first two are one mechanism:

```
function CustomDefeatRestartBJ takes nothing returns nothing
    call PauseGame( false )
    call RestartGame( true )
endfunction
```

and Reduce Difficulty is that with one `SetGameDifficulty` a rung lower in front of it. So
`RestartGame` has to carry the **live** difficulty rather than the one the match began on — that
is the entire difference between the two buttons. It re-runs the same map from the top on the
same lobby, with a fresh seed (a restart is a new game of the map, not a rewind), and it leaves
the campaign alone: same chapter, same progress, and a player who then quits still lands on the
right chapter list. `src/main.ts` `restartMatch`.

`GetDefaultDifficulty` is the other half of it and is easy to miss. It answers the CAMPAIGN
SCREEN's own dropdown, and blizzard.j uses it to put the live difficulty back on the way out of a
chapter ("Bump the difficulty back **up** to the default", in both `CustomVictoryOkBJ` and
`CustomDefeatQuitBJ`). Unimplemented it returned the typed default for a `gamedifficulty`, i.e.
index 0 — **MAP_DIFFICULTY_EASY** — so every Continue quietly dropped the rest of the campaign to
Easy.

That "up to" is what keeps it a separate number from the one the match is running at
(`MeleeConfig.defaultDifficulty` beside `difficulty`). The two come apart at exactly one place —
a Reduce Difficulty restart — and if the restart let the concession become the default, the rung
the player actually chose would be gone for the rest of the campaign.

## Custom campaigns: a `.w3n` is one archive (issue #457)

A custom campaign is ONE MPQ the Campaign Editor writes, and the install keeps them in
`Campaigns\` beside `Maps\` — 1.29.2 ships one, `DemoCampaign.w3n` (the demo's "Exodus of the
Horde"); 1.30.4 no longer has the folder. What is inside, read off that file:

| entry | what it is |
|---|---|
| `war3campaign.w3f` | the INFO: name, difficulty line, author, blurb, flags, the screen, minimap and ambience it is shown with, fog, race, and the chapter list |
| `war3campaign.wts` | the TRIGSTRs the w3f and the object data name |
| `war3campaign.w3u` / `.w3t` (`.w3a`/`.w3h`/`.w3q` when used) | object data EVERY chapter starts from — Demo's murlocs wear other models and stats here |
| `war3campaign.imp` + `war3campImported\…` | imports: the chapters' AI scripts (`d03_blue.ai`), their loading-screen models (`DemoLoad03.mdx`) |
| `Demo03.w3m`, `Demo04.w3m`, `Demo05.w3m` | the chapters, under the names the chapter list gives |

`src/data/customCampaigns.ts` reads it. Five things it took:

- **The w3f's layout** is written out over `parseW3f`. Its three INDICES — the backdrop, the
  minimap, the ambience — are rows of the World Editor's own preset tables in
  `UI\WorldEditData.txt` (`[CampaignScreens]`, `[CampaignImages]`, `[AmbientSounds]`), so they are
  read from the install. A preset screen is also TAGGED with the Blizzard campaign it belongs to
  (`[CampaignScreenTags]`, `00=0,Tutorial`), and a w3f that asks for no fog (Demo's) is drawn in
  that campaign's `BackgroundFog*`; an untagged one is drawn clear.
- **A chapter's visible flag is a BOOL in a 32-bit slot** with stack garbage above it — Demo's
  three rows read `0x0012F8E5`/`E4`/`E4`. Bit 0 is the flag.
- **Which chapters show is not progress.** The w3f says which buttons are visible at the start
  (Demo: chapter one), and the campaign's own scripts show the rest — Demo03 ends
  `ShowCustomCampaignButton(true, 2)` → `SetCustomCampaignButtonVisible(1, true)`. The game keeps
  that in the profile, and so does `campaignProgress.ts` (`openwar3.customCampaignButtons`, in
  `PROFILE_OWNED`); the native writes it through `EngineHooks.customCampaignButton` while a
  custom campaign's chapter is playing.
- **A chapter names the campaign's files as its own.** `StartCampaignAI(Player(1),
  "war3campImported\\d03_blue.ai")` and `SetNextLevelBJ("Demo04.w3m")` both mean the `.w3n`
  around the map. So the archive is laid UNDER the map (`MpqDataSource.fallback`, set in
  `MapViewerScene.loadMap` from `activeCampaign()`), under the loading screen's map layer, and
  `ChangeLevel` reads the next chapter out of it first (`chapterBytes` in `main.ts`).
- **The campaign's object data goes in under the chapter's**, in both places that hold it: the
  sim's registries (`loadCampaignObjectData`, before the map's `war3map.*`) and the viewer's
  placed-unit table (`layCampaignObjects`, before the viewer lays the map's `.w3u`, so a placed
  `nmsc` draws the Murloc the campaign gave it). The chapter's own rows then lie OVER the
  campaign's rather than over the install's (`ObjectLayer.over`): Demo03's `war3map.w3u` retunes
  `nmsc`'s abilities and nothing else, and applied from the stock row it threw the campaign's
  "Murloc Seacultist" away and drew the install's Mur'gul Shadowcaster.
- **The campaign screen reads through the campaign too.** Its backdrop may be a model the `.w3n`
  ships ("TROLL CAMPAIGN"'s `Campaign Screen 16.mdx`, WCtB's `war3campImported\MainMenu3d.mdx`),
  and a stock backdrop may wear the campaign's textures (DwarfCampaign's `Banner_orc2.blp` over
  the main menu's scene), so `MenuScene.showBackdrop` takes the archive (`campaignArchive` in
  `main.ts`) and keys the model by archive AND path. Read from the install alone, both screens
  were black.
- **A campaign can hold more maps than chapters.** The w3f keeps two lists — the chapters its
  screen shows and every map it carries — and a SUB-MAP is only in the second: "TROLL CAMPAIGN"'s
  Chapter 3 walks into `Ch3Sub1.w3x` with `SaveAndChangeLevelBJ("Ch3Main.w3z", "Ch3Sub1.w3x")`
  and comes back with `SaveAndLoadGameBJ("Ch3Sub1.w3z", "Ch3Main.w3z")`. Three things make that
  round trip work, and each one alone left the chapter stuck: `changeLevel` keeps the campaign
  (and the chapter that led there) for a map the `.w3n` holds and the chapter list does not name;
  a `ChangeLevel` right behind a `SaveGame` waits until the save is CAPTURED
  (`pendingScriptLevel`), or the match is gone before it is written; and a loaded game has
  `MAP_RELOADED` set (`applySave`), which is what the main map's `EVENT_GAME_LOADED` trigger tests
  before it restores the heroes the side map stored in the game cache.
- **A campaign re-voices stock units by importing files at STOCK paths** (TROLL CAMPAIGN imports
  135 clips under `Units\…`, WCtB 429). The sound board reads through the map, and through it
  the campaign, first — and its decoded clips are cached by path, so `SoundBoard.mountMap` drops
  every cached clip either the outgoing or the incoming map holds. Without it the voice decoded
  in an earlier match answered in the campaign, and the campaign's in the next melee game.
- **A second user slot is EMPTY, never a computer.** A chapter is played alone, so a user slot
  nobody sits in answers `GetPlayerSlotState` with EMPTY (`campaignConfig` leaves it out of the
  seats; its preplaced units are adopted anyway, like every unseated owner's). None of
  Blizzard's 37 chapters has one, but a co-op campaign does and branches on it: DwarfCampaign-v7's
  Chapter 3 hands slot 1's units and gold to player 0 when it is not PLAYING, and otherwise makes
  every member of `udg_PlayersInGame` vote on the difficulty. Seated as a computer, slot 1 never
  voted and the chapter sat on a black screen.
- **A cinematic cast can belong to players the w3i never lists.** TROLL CAMPAIGN's opening
  cinematic seats only player 0 and builds its whole cast for players 12, 20, 22 and 23; the
  24-player table is chosen off the script's `CreateUnitsForPlayerN` and any literal
  `Player(16…23)` too (`scriptOwners`, src/compat/mapFormat.ts), or those units wear the
  neutrals' black.

The screen is `ui/fdfCustomCampaign.ts` (the list by file name, the w3f's details and minimap,
Play Campaign) and Play opens the chapter list on the ordinary Campaign screen, on the backdrop the
campaign chose; Back goes to the Custom Campaign screen again, and so does a chapter that calls
`ForceCampaignSelectScreen`. A save made in a custom chapter reopens its `.w3n` by the campaign
key (`w3n:<file name>`). The install doors list `Campaigns\*.w3n` in the same map list under that
prefix, and `mountInstall` splits them off. `tools/tests/campaign-custom-test.cjs` pins the reader
against a hand-written w3f, and against the real `DemoCampaign.w3n` when `OPENWAR3_W3N` (or the
1.29.2 version archive) is there.

## Not done yet

- An MPQ-era install's campaign **movies** (`Movies\*.mpq`, `BLZ0` MPEG-4 Part 2) do not play, and
  "A Long Time Coming" (a model played in-engine) is not staged. 1.30+ films play (*Cinematics*).
- A custom campaign's IMPORTED ambience (`ambient = -1`, a file in the `.w3n`) and a custom
  backdrop path are read but the first does not play: the Campaign screen plays ambience by its
  AmbienceSounds.slk LABEL. The Custom Campaign screen's Blizzard badge (`AuthIcon`) is never
  shown — the w3f carries nothing that says who made the campaign but the author line.
- Saved games are done (docs/save-games.md), and the defeat dialog's **Load** button
  (`CustomDefeatLoadBJ` → `DisplayLoadDialog`) opens the Load Game screen.
