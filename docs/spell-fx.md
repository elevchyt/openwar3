# Spell FX — the five ways a spell shows itself

A spell's art is not one thing. WC3 has **five separate presentation mechanisms**, each with
its own data, its own lifetime and its own renderer path, and the commonest bug in this area
is reaching for the wrong one — looking for a model where there is only a ribbon, or hanging
the caster's art on the target. This page says which is which and where each one's data lives.

Everything here is verified against the real game data; see [`REFERENCES.md`](./REFERENCES.md)
for the archive layout and [`wc3-data-formats.md`](./wc3-data-formats.md) for the tables.

| | what it is | data | code |
|---|---|---|---|
| **Effect models** | a one-shot `.mdx` played at a point or on a unit | `*AbilityFunc.txt` `Targetart` / `Casterart` / `Specialart` / `Areaeffectart` / `Missileart` | `SpellApi.emitEffect` → `MapViewerScene.spawnEffect` |
| **Buff art** | the persistent model a unit WEARS while a buff lasts | the `[B….]` **buff** row's `Targetart` + `Targetattach` | `fx(def)` / `api.buffFxOf(buffId)` → `trackBuffFx` |
| **Lightning** | a textured ribbon strung between two moving points | `*AbilityFunc.txt` `LightningEffect` → `Splats\LightningData.slk` | `SpellApi.emitLightning` → `LightningOverlay` |
| **Ubersplats** | a temporary ground decal | `Splats\UberSplatData.slk` | `SpellApi.emitSplat` → `UberSplatOverlay` |
| **Sound** | the cast/impact WAV | the effect model's own embedded `SND` event, or `Effectsound` → `AbilitySounds.slk` | `SoundBoard.playSpellSound` |

The first rule for any "this spell has no art" bug: **check which mechanism it actually uses
before assuming the art field is empty.** Chain Lightning genuinely has no `Targetart` — it was
never supposed to.

## 1. Effect models

The ordinary case: Holy Light's burst, Thunder Clap's ring, Blizzard's shards. Four art
fields, and which one an ability uses is per-ability rather than by rule — read the row.

Attachment matters: an effect played on a unit rides the unit; one played at a point stands on
the ground where it was cast. `SpellApi.emitEffect(art, x, y, targetId)` — pass `targetId` for
the first, `0` for the second.

## 2. Buff art — it is on the BUFF, not on the ability

**Most buff-applying abilities have no `Targetart` at all.** Divine Shield, Slow, Bloodlust,
Inner Fire: the model a unit wears while the buff lasts lives on the buff's own `[B….]` row
(`buffid1`), with an attachment point beside it. `def.targetArt` is the one-shot CAST flash
and belongs in `emitEffect`. Reaching for it here renders nothing.

**An aura's ring is one per aura TYPE.** Two Brilliance Auras (a hero's `AHab`, a creep's `ACba`,
an item's `AIba`: one base `code`) put ONE ring under a unit; a Brilliance and a Devotion put two,
although both buff rows name the same `GeneralAuraTarget.mdl` at `origin`. Do not fold the rings
by model: it was done once, for the frame time, and taken back out.

A buff row carries **three** different arts and they are not interchangeable:

* `Targetart` — worn **while the buff lasts** (`AbilityDef.buffFx`).
* `Effectart` — played when the buff **ENDS** (`buffEffectArt`; a Feral Spirit wolf's
  unsummon poof is `[BOsf] Effectart`).
* `Specialart` — a **proc**, and what it means is per-ability (`buffSpecialArt`): Frost
  Armor's is the chill on an attacker, Mirror Image's is an illusion popping. Never treat it
  as a generic death slot.

### …and one model may hang on several points

`Targetattachcount` larger than the list of models hangs the FIRST model on the points that are
left: Test of Balance's Sundering Blade gives a buff based on `[Bbsk]` one model and keeps its two
hands, and both glow on the real client. (The model is 1.31's; `vfs/derivedArt.ts` makes it
for an older install out of its own Bloodlust glow.)

### The same row is what the info panel's Status line reads

A buff row is not only art. It also carries the three fields the **Status** line of the info
panel is built from, and they are the buff's — never the ability's:

* `Buffart` — the ICON, and the one art field on the row that is a `CommandButtons` **BLP**
  rather than a model.
* `Bufftip` — the name. Often not the ability's: Slow (`Aslo`) hangs `Bslo`, whose Bufftip is
  **"Slow"**; the generic frost debuff `Bfro` is **"Slowed"**. The row names the STATE the
  unit is in, which is what a status row is for.
* `Buffubertip` — the sentence the hover tooltip shows ("This unit has Bloodlust; its attack
  rate and movement speed are increased.").

`AbilityRegistry.buff(buffId)` returns all of it (`BuffDef`), and `SimBuff.buffId` is how a
live buff finds its row. Nothing has to pass it by hand: `World.applySpellEffect` records the
ability it is running, so every `api.applyBuff` a handler makes is stamped with that ability's
`buffid<rank>` unless the handler names a different row itself. Auras land here too:
`BHad`/`BOae`/`BUau` all carry a `Buffart`, so a unit inside a Devotion Aura shows the aura's
icon just as a Bloodlusted one shows Bloodlust's.

One WC3 buff is often several of ours (an Inner Fire is an armour buff *and* a damage buff, a
Slow Poison a dot *and* a slow), so the line de-dupes on the buff row — one state, one icon.

**A row with no `Buffart` is not shown, and that is the point.** 22 of the 188 buff rows carry
none, and the data explains itself: the drain's caster and target rows are written `//Buffart=`
under the comment *"This buff isn't ever visible on the info card"*. So there is no generic
placeholder to fall back to — a buff we cannot find art for is left off the line. Abilities that
define no buff at all (Avatar, Robo-Goblin) show nothing for the same reason: a morph is not a
buff. The one thing the fallback table `KIND_BUFF_ROW` is for is the states the ENGINE owns
rather than an ability: Storm Bolt, Firebolt and Bash carry no `BuffID`, yet a stunned unit
always shows "Stunned" — that is `BPSE`, whose `EditorSuffix= (Pause)` says what it is.

The same holds for the MODEL: whatever stuns a unit, it wears `[BPSE]`'s swirl over its head.
`SimWorld.applyBuffInternal` dresses every stun that arrives with no art of its own (Inferno's `[BNin]`
names no `Targetart`), so a handler never has to. A stun whose row has art keeps it (Impale's stars), and
the things that only HOLD a unit by the stun kind (`HOLD_GROUPS`: Cyclone, Possession, a drain…) get none.

Two traps when looking a row up:

* **`BuffID` is not always a `B….`** — Tranquility's `[AEtq] BuffID1 = AEtr`, an ability row.
  So the index has to cover every id the ability table points at, not just the `B` space.
* **The case does not always match.** `AbilityData.slk` says `BUhf` and `Bust`; the sections are
  `[Buhf]` and `[BUst]`. Two rows out of 194, and one of them is Unholy Frenzy — an exact-match
  lookup loses its icon. `AbilityRegistry.buff` folds case for this reason.

### An ability may list several buffs, and it picks between them off its own numbers

`BuffID1` is a LIST. `AbilityRegistry.buffFx(buffId)` (via `SpellApi.buffFxOf`) resolves any
one of them, and the ability's data says which:

* **Regeneration items** — `BIrg,BIrl,BIrm` is life-and-mana, life, mana. A Healing Salve
  with no DataB wears `BIrl` and shows only the green swirl.
* **The Drain** — nine rows, `Bdcb,Bdcl,Bdcm, Bdtb,Bdtl,Bdtm, Bdbb,Bdbl,Bdbm`: a **caster**
  trio, a **target** trio, then the info-card **icon** trio, each ordered both/life/mana. So
  the ROLE picks the trio and the FLAVOUR picks within it. `buffid1` alone is `Bdcb` — the
  caster's life-drain art — which put a green life-drain swirl on a mana drain's victim until
  this was read properly.
* **Ensnare and Web** — `Bena,Beng` and `Bwea,Bweb`: an AIR row and a GROUND row, one net for
  a body in the air (`ensnare_AirTarget.mdx`, attached `chest,mount`) and one for a body on
  the ground (`ensnareTarget.mdx`, at the origin). Nothing in AbilityData says which is which:
  the marker is the STRINGS file's `EditorSuffix`, " (Air)" / " (Ground)", which is what
  `AbilityRegistry.domainBuff` reads. **The air row is listed first in both**, so the ordinary
  `buffs[0]` reading dressed every ensnared Footman in the flyer's net. Web takes the GROUND
  row for a flying target, because Web's whole point is that the target is no longer flying.

### …and a model may ship one set of clips PER TARGET SIZE

`ensnareTarget.mdx` is not Birth/Stand/Death — it is Birth/Stand/Death, "Birth Medium"/"Stand
Medium"/"Death Medium" and "Birth Large"/"Stand Large"/"Death Large": one net drawn at three
sizes, because it goes over a Peasant and over a Kodo Beast. The plain, unqualified clips ARE
the small set. (`ensnare_AirTarget.mdx` is the same, down to a lower-case "Death medium" —
match case-insensitively.)

Which set a given cast wants is a fact about the body it landed on, so it is decided where
that is known (`SimWorld.bodySize`) and carried on the buff as `BuffFx.anim`; the renderer
spends it in `sizedSeq`, which falls back to the plain clips for every other model in the
game. The size CLASS is the unit's own UnitFunc `Attachmentanimprops` ("Art - Required
Animation Names - Attachments": `medium`, `large`, or nothing for the small set) — see
docs/creeps.md.

### …and a unit with no model wears nothing

A buff's model hangs from an attachment point of its holder's, so `spawnBuffFx` waits for the
holder's body to stream in, and goes on waiting if there is none to come. A map's dummy caster is
often such a unit (`umdl` = `none.mdl`). Art used to be stood on the ground after five seconds,
and an ally's Unholy Frenzy on the dummy behind Test of Balance's Smoke Bomb burned over bare snow.

### An EFFECT object is a buff row too, and a map may redraw it

`EfctID1` names an `[X….]` row (Sentinel's owl is `[XEsn]`), and a map's `war3map.w3h` edits those
beside the buffs. `AbilityDef.effectId` keeps the row an ability names, and `rebuffAbilities` reads the
art again once the map's edits are in. Founders of the North makes a woodcutter's axe out of
Sentinel, redraws the owl as a log (`Substitute.mdx`), and takes the log away with a dummy's Devour
Magic whose `targs1` names `tree`: an area dispel that lists trees takes an owl off its perch
(`SimWorld.dispelTrees`), sight and picture both.

### Carriers — the buff model the holder RIDES

Four buff rows turn the usual relationship round: the model stands on the ground at the
holder's feet, and the holder's **body** hangs from one of the model's own nodes. They are
exactly the rows whose `Effectart` comes with a `sprite,first` attach (`buffCarrierOf`,
`BuffDef.carrier`), and every one of them throws its holder into the air:

    [Bcyc]  Effectart = …\NightElf\Cyclone\CycloneTarget.mdl   Targetattach = sprite,first   Effectsoundlooped = CycloneLoop
    [Bcy2]  (the same model)                                   Effectattach = sprite,first
    [Btsp]  Effectart = …\Tornado\TornadoElementalSmall.mdl    Effectattach = sprite,first
    [BUim]  Effectart = …\Impale\ImpaleHitTarget.mdl           Effectattach = sprite,first

No unit model has a "Sprite First Ref"; the EFFECT does. That is what gives the shape away, and
why this `Effectart` is not the usual end-of-buff one (`buffEffectArt`, an unsummon).
**Cyclone**, **Impale** and the **Tornado**'s spin are wired to it (spells.ts `Acyc` / `AUim`,
SimWorld.tickTornado — each adds the carrier to a stun's `fx`).

`CycloneTarget.mdx`, parsed out of the install, is the whole of what a cycloned unit does on
screen: `Sprite First Ref` hangs off `dummy move` (the lift — 0 → 440 through Birth, bobbing
440–580 through Stand, down with a small bounce at the end of Death) under `dummy spin` (a whole
turn every 667 ms, on a global sequence), and itself swings ~75 units off the axis through
Stand. So the body is lifted to the top of the funnel, turns about itself **and** circles the
funnel's top. Nothing of that is a number of ours.

How it is drawn (`MapViewerScene.trackCarrier` / `updateRiders`, `RtsController.setRide`):

- The carrier is ordinary buff art pinned to the GROUND (`trackBuffFx(…, ground = true)`) and
  plays Birth → Stand → Death like any other.
- Every frame the renderer reads the node's world position against its rest position (the
  carrier's own location + the node's pivot) and its world rotation, and hands both to the
  controller, which draws the unit's model at its standing pose **plus** that offset and turned
  by that rotation over its own facing. It is pushed every frame, not only on sim steps, so the
  spin stays smooth at any frame rate; the node is read after the viewer last posed it, which is
  one frame behind and invisible.
- **The node is NOT always in world space** (`carrierNodeWorld`). Under the shared skeleton
  (docs/video-options.md, on at every Animation Quality rung) a carrier whose pose can be shared
  is composed in its INSTANCE's space, and one wearing a bucket another instance composed holds
  its matrices in `ow3SharedBones` and never touches its nodes. Read raw, `ImpaleHitTarget`'s
  node put the hurled body thousands of units off and under the ground; it is composed back as
  the vertex shader does (`instance.worldMatrix` × the local matrix), as `modelPickVolumes` does.
- **Only the picture moves.** The sim unit, its pathing, its selection circle, the drag box and
  the click volumes stay where it stands: `pickVolumes` reads the model's collision shapes where
  they are drawn and carries them back onto the standing pose (`rebaseVolumes`). The health bar
  rides up with the body.
- **The landing is timed to the buff.** Death is authored as ~4 s more of Stand's hovering with
  the descent at its end (on the ground at frame 18233 of [13467, 18467] — `CARRIER_CLIPS`),
  so the renderer starts it early, `(18233 − 13467) / 1000` s before the buff's clock runs out,
  and the body touches down on the frame it becomes free to act. Recast while it is coming down
  and the funnel goes back to Stand. Taken off EARLY (a dispel), there is no Death clip to ride:
  the carrier lets go, plays its Death alone, and the body falls under `CARRIER_FALL_G` (ours).
  Three endings were recorded side by side for issue #157 and this is the one the developer
  picked.
- Sound is the model's and the row's: `SNDXACYB` on Birth's first frame (→ CycloneBirth1.wav),
  `SNDXACYD` on Death's (→ CycloneDeath1.wav — so it sounds as the funnel starts to wind down,
  ~4.8 s before touchdown, exactly as the clip parks it), and `CycloneLoop` (→ CycloneLoop1.wav)
  held for as long as the carrier stands. The event names in this model are PADDED ("SNDXACYB ")
  — `resolveModelSounds` trims them, or the codes miss AnimLookups and the toss is silent.
- A fogged holder has no carrier either (`unitHidden`), and a body killed mid-air dies where it
  stands.

**Impale** is the same machinery with a one-clip carrier. `[BUim] Effectart =
ImpaleHitTarget.mdl`, `Effectattach = sprite,first` is the tendril that bursts up under a unit
the line catches (the line itself is `[AUim] Specialart = ImpaleMissTarget.mdl`, a `trail` of
one-shots). The model is ONE Birth clip [2233, 3600]: `dummy move` throws `Sprite First Ref` to
392.7 at 2700 and 439.6 at 2900, tumbling, and has it back on the ground at **3367**. So:

- The flight is its own short stun, group `impaleAir`, lasting `[AUim] DataD` "Air Time" (1 s),
  and it wears the carrier; the ordinary stun beside it wears the row's Targetart (the Storm Bolt
  stars) and runs its Dur1 2 s (HeroDur1 1 s) from the LANDING, which is also when the damage comes.
  In the air the unit cannot be touched, and a magic-immune one is never lifted
  (`tools/abilities-lab` A 55, 56).
- Nothing is pre-rolled — the throw is the whole clip — so the Birth clip is PLAYED AT A RATE:
  `timeScale = (3367 − 2233) / 1000 / airTime`, which lands the body on the buff's own clock.
- The height is the model's own (~440). 0.6× and 0.35× were recorded beside it and the developer
  kept the authored throw.
- Sound, the developer's mapping onto the game's rows: the tendril's own `SNDXAUIT` on Birth's
  first frame (→ ImpaleHit.wav); AnimSounds `Impale` (→ ImpaleLaunch1.wav) as the body leaves the
  ground and `ImpaleLand` (→ ImpaleLand.wav) as it touches down (`CARRIER_CLIPS` `launch` /
  `landSound`); and the CAST sounds `Units\Undead\HeroCryptLord\Impale.wav` — a file no SoundInfo
  row names — IN PLACE OF the Crypt Lord's `SNDxAUIM` (which is that same ImpaleLaunch1.wav, now
  each victim's): `CAST_SOUND_FILES`, ahead of every other rung of the cast-sound chain.

The **Tornado** (`ntor`, the Naga Sea Witch's `ANto`) is a UNIT that carries the third one: it walks
where its owner sends it (1.32.6 took `Atwa` Tornado Wander off it — src/patches/data/1.32.6.json),
has no weapon (`weapsOn` 0, so no Attack on its card), and its three passives are all it does —
`Atdg` batters enemy buildings (100/s within 125, 14/s out to 650), `Aasl` slows everything
hostile within 600, and `Atsp` tosses one random enemy ground unit inside 275 every 3 s (DataB),
the same unit at most once every 22 s (DataA, `SimUnit.spinCooldown`), for 12 s (heroes 6). The
toss is a Cyclone in every respect and rides `[Btsp] Effectart = TornadoElementalSmall.mdl`, a
half-size copy of the Cyclone's funnel (lift 220–290, landing at the same frame 18233). The
three rows are only SEATED because `KNOWN_ABILITIES` names them — without that the summon was a
harmless unit that walked about. Its howl is its summoning ability's timed-life buff (`[BNto]
Effectsoundlooped = TornadoLoop`, mapViewer `updateSummonLoops`), carried along as it moves
(`SoundBoard.movePathLoop`). It is INVULNERABLE, and no column says so: `[ntor]` has no `Avul`. The
ABILITY forces it on whatever it summons (hiveworkshop 340401, 207652), so it is `SimUnit.tornado`,
set on the summons and not on the type. The same flag makes it a `ghosting()` body: it walks through
units and they through it (its `collision` 32 says otherwise, the original game does not), while cliffs,
trees and buildings still turn it. See `tools/tests/sim-tornado-test.cjs`.

A trap that made Cyclone do nothing at all for a long time, and that is not art: becoming
invulnerable wipes a unit's buffs (`clearStatusForInvulnerable`, the Divine Shield rule), and
Cyclone's invulnerability and stun are one cast. The wipe now spares every buff of the
invulnerability's own GROUP; before, the stun went in the same breath and a cycloned unit walked
off untouchable (`tools/tests/sim-invulnerability-test.cjs`).

## 3. Lightning — a ribbon, not a model

Chain Lightning, Healing Wave, Finger of Death, Forked Lightning, Mana Burn, Spirit Link,
Aerial Shackles, Mana Flare, the Chimaera's lightning attack and the Drains draw **no model at
all**. They string a textured ribbon between a source and a target that follows both while it
lives. There is nothing in the ability's art fields to find, which is exactly why these spells
landed in silence before issue #97.

**Which bolt** is `LightningEffect=CLPB,CLSB` in `Units\*AbilityFunc.txt` — the profiles, not
the SLKs (the same hiding place as the tech-tree fields). The primary bolt is first
(caster → first target), the secondary second (target → target). Reachable as
`AbilityDef.lightning`.

**What it looks like** is a row of `Splats\LightningData.slk` (`src/data/lightning.ts`):

| column | meaning |
|---|---|
| `Dir` \ `file` | the texture — a **256×64 horizontal strip** with the zig-zag painted into it on black, authored for ADDITIVE blending and tiling along U |
| `AvgSegLen` | "the portion of the texture visible at any instant (50 is half, 100 is full)", and the average world length of a geometry segment |
| `Width` | ribbon width, world units |
| `R,G,B,A` | tint over the texture (every stock row is plain white) |
| `NoiseScale` | "how fuzzy the lightning will become over long distances" — jitter as a FRACTION of the bolt's length. `0.05` = the electric bolts, `0.0001` = the smooth heal beams |
| `TexCoordScale` | scroll speed *divisor* ("higher => very slow"). **Negative** on the drains, whose texture crawls back toward the caster |
| `Duration` | "how long it will take to naturally fade" — the FADE, not the lifetime |

(Field meanings from Hive Workshop threads 203171 and 220370, checked against the table.)

**How long it lives** comes from the ABILITY, and those columns are named too:

* Finger of Death — DataA "Graphic Delay" `0.25`, DataB "Graphic Duration" `1`.
* Mana Burn — DataB "Bolt Delay" `0.25`, DataC "Bolt Lifetime" `1`.
* Everything else falls back to the row's own `Duration`, and Chain Lightning / Healing Wave
  additionally stagger their bounces (0.15s — the one invented number here; their rows name
  no interval, so the engine hardcodes one).

**Where it attaches**: each end uses that unit's own `UnitWeapons.slk` `launchz` / `impactz`
— the heights a missile leaves and lands by — so a bolt leaves the caster's hands and lands
on the target's body without a new per-unit table. A flyer's altitude is added by the
renderer each frame, so a bolt strung to a gryphon rides it up.

**Rendering** (`src/render/lightningOverlay.ts`) is our own GL pass, after the world's
translucent instances and before the fog: additive, depth-TESTING (a cliff hides a bolt) but
writing no depth (the units it arcs between stay whole). Both ends are re-read from the units
every frame. A bolt is visible while EITHER end is on screen.

**Cutting one short**: a bolt may carry a `tag`, and the sim can ask for every bolt with that
tag to be cut (`drainLightningStops`). A Drain's tether is strung for the channel's whole
duration and tagged `drain:<casterId>`, because the channel can break — see below.

The beam also carries its HUM: the casting row's `Effectsoundlooped` (`DrainLoop`, `SiphonManaLoop`,
`AerialShacklesLoop`) rides on it as `SimLightning.loopSound`, and mapViewer `updateBeamLoops` loops it
for exactly as long as the beam is strung.

## 4. Ubersplats

A temporary ground decal painted under a spell (Thunder Clap's scorch, `THND`). An
`UberSplatData.slk` row gives the texture, its half-width `Scale`, and a BirthTime / PauseTime
/ Decay alpha envelope that IS the effect's whole life. See the `ubersplats` note in
[`wc3-data-formats.md`](./wc3-data-formats.md).

## 5. Sound

Most abilities carry no `Effectsound` and sound themselves off their effect model's embedded
`SND` event, which is why the sound is resolved from the model PATH rather than from a field.
`Effectsound` is a **label** into `UI\SoundInfo\AbilitySounds.slk`, never a path.
`Effectsoundlooped` (the drains carry `SiphonManaLoop`) is a bed that plays for a channel.

The cast plays ONE sound: the first of the row's models that has one. A spell with a second on
its buff's model has to ask for it. Slow is that: `SlowCaster.mdx` parks `SNDXASLC`
(SorceressCastAttack1.wav, the cast) and `[Bslo]`'s `slowtarget.mdx` parks `SNDXASLO`
(SlowTarget.wav, on the slowed unit), so its handler emits the worn model with `soundOnly`: heard
at the target, not drawn a second time (`soundWorn`, spells.ts). Howl of Terror is the other:
`[BNht]`'s `HowlTarget.mdx` parks Spirit Link's `SNDXASPL`, on every unit the howl reaches.

A bed is never the cast's sound too. The last guess for a cast sound is "whatever WAV lies in the
effect's folder", and Cloud's folder holds only `CloudOfFogLoop1.wav`, so it opened with a full
copy of its own bed over the bed (`playSpellSound`'s `bed`). Only a FIELD's bed is
held back that way: a drain names a loop too, and with no field to play it that WAV is its cast sound.

## A missile model that flies its own path, and a spell that is a herd

* **Cluster Rockets** (`ANcs`): TinkerRocketMissile.mdx has no Stand and TEN Births, a second each,
  every one bending the rocket's body out to one side of its line and back. The missile flies the
  straight lobbed line all the same; the fan is a different Birth per rocket, flown once
  (`missileSequence`). It has three Deaths, each its own crater. What the sim owns is the salvo: a
  rocket every tenth of a second, each at its own spot (`SimWorld.fireSalvo`), over an AREA that
  hurts by the interval and not by the rocket.
* **Stampede** (`ANst`) is a field whose every wave is a BEAST set running
  (`SpellFieldInit.herd`, `SimWorld.looseBeast`): along the hero's heading, from `Area1` behind him
  to `Area1` ahead, exploding on the first body it meets (`Specialart`) and fading out if it met
  none (`SimProjectile.fade`). Loose beasts outlive the channel; only the ones not yet loosed go
  with it.
* **Pocket Factory** (`ANsy`): the building is the missile. The factory stands up where it lands.

## Channels, and what a broken one has to take with it

A channelled spell's art is not fire-and-forget: when the channel breaks, everything it put
in the world has to go with it. There are two shapes, and they need different teardowns.

* **Field channels** — Blizzard, Rain of Fire, Starfall, Tranquility, Death and Decay,
  Stampede, Earthquake. The effect is a repeating `SpellField`; `tickSpellFields` drops the
  field the moment the caster is re-tasked away from `cast` with channel time left — and a
  stun or a PRESSED ITEM re-tasks it too ("If you use potions it will interrupt the
  Starfall", Liquipedia; `SimWorld.useItem`), which is why Computer+'s belt leaves a
  channelling hero alone. Whatever a channel GIVES has to live on the field for the same
  reason: Tranquility heals wave by wave (`SpellFieldInit.healPerWave`) — a heal-over-time
  handed out at the press kept healing through every interrupt. A model
  the field holds on its CASTER (`SpellFieldInit.casterArt` — Starfall's `[XEsf]`
  StarfallCaster, a Birth/Stand/Death model) is drawn off `activeSpellFields`, so it plays its
  Death the same frame. Not every field's effect-object art is a shard to scatter: Starfall's
  is that caster swirl, and its stars are the BUFF row's (`[AEsd]` StarfallTarget), played on
  each unit a wave hurts and riding it (`hitArt`).
  **When it rains** was read off 60 fps recordings of the real client (Blizzard and Rain of Fire,
  rank 1). The mana goes and the first wave is thrown at the caster's bare Cast Point (0.30 s for
  the Archmage, 0.75 s for the Pit Lord), and a wave follows every `Cast1` = 1 s: that column is
  the gap and is never waited out in front as well (`CAST_TIME_IS_NOT_A_WINDUP`). A wave's shards
  are thrown one after another, 0.05 s apart (`SHARD_GAP`), and each falls for its model's own
  0.77 s from about 1040 above the ground, so the first impact is ~0.8 s after the mana goes.
* **The Drain** (`AHdr` — Life Drain / Siphon Mana) — the effect is a pair of ordinary timed
  BUFFS, one on each end, and a buff does not know its caster walked away. `tickDrains` runs
  the same interrupt test and strips the drain buffs off **both** units, then cuts the beam by
  tag. It also snaps when the pair comes apart: the row's `Area1` (800, against a `Rng1` of
  600/500) is the LEASH, measured hull to hull like the cast range. A target that leaves the field
  (`vanished`: Mirror Image's shuffle) breaks it too. A drain transfers, and
  which way depends on the target: from an ENEMY, DataA "Hit Points Drained" / DataB "Mana
  Points Drained" flow to the caster (a dot paired with a hot; a *negative* mana-regen buff on
  the victim, positive on the caster); to an ALLY, DataD "Life Transferred Per Second" / DataE
  "Mana Transferred Per Second" flow out of the caster's own pools — Siphon Mana fills a
  friend's bar, it never drains it. The art stays with the role either way. Which of
  `DRAB,DRAL,DRAM` and which buff trio it wears follow from the same numbers.

* **Possession** (`Aps2`) — a hold first and a missile LAST. Measured on the 1.30.4 client
  (2026-12-14, a trigger log beside a recording): the Banshee channels for `Dur1` 4.5 s looping
  her "Spell - Wail" clip, with `PossessionTarget.mdl` over the body and `PossessionCaster.mdl`
  over her (one per unit: the target wears buff row 1, the caster row 2). The body is stunned and
  nothing can touch it until the soul has LANDED, or the moment she dies or is stopped; she takes ×1.66; a Stop, or her death, lets it go. Only when the hold is
  over does `PossessionMissile.mdl` fly, at `Missilespeed` 1500, and her body is gone as it leaves.
  The body changes hands where the missile LANDS, and the Banshee dies there with no killer, no
  clip and no corpse; a player who had her selected has the taken unit selected instead. Reign of
  Chaos's `Apos` is the same ending with no hold in front of it. `SimWorld.beginPossession`,
  `tools/tests/sim-possession-test.cjs`.

Not channelled, despite looking it: Flame Strike, Locust Swarm, Bladestorm (the
Blademaster keeps moving), Immolation, Cluster Rockets.

**Immolation is a toggle with two models on one buff row**, and nothing on the ability row at
all. `[AEim]` carries only its two icons and an order pair (`immolation`/`unimmolation`),
`Cast1` 0 and no `Animnames`, so the press is the whole cast (`IMMEDIATE` in world.ts): no
"Spell" clip, no cast point, no backswing, and the Demon Hunter keeps the order he was on.
`Cost1` = 25 lights it, once; the OFF press is free (`castCost`). The art is `[BEim]`'s:
`Targetart = ImmolationTarget.mdl` is the flames he wears for as long as it is lit (Birth →
Stand → Death through the ordinary buff-art lifecycle), and `Specialart =
ImmolationDamage.mdl` with `Specialattach = head` is the flare stamped on each unit it burns
— one Stand's worth (`life` 0, `anim` "stand"), parented to that unit's head bone. The
`Specialattach` of a BUFF row is `AbilityDef.buffSpecialAttach`; the ability row's own
`Specialattach` is a different field for a different model.

## See also

* [`wc3-data-formats.md`](./wc3-data-formats.md) — where every table lives
* [`illusions.md`](./illusions.md) — a whole spell whose rules are about what it SHOWS
* `src/data/lightning.ts`, `src/render/lightningOverlay.ts`, `src/sim/spells.ts`

## A script's effect is heard through its model

`AddSpecialEffect…` plays no sound of its own: what is heard is the model's `SND…` event objects as
its clips run over them (`MapViewerScene.soundSpecialFx`, on the effect's own clock). DotA's completed
recipe is `DestroyEffect(AddSpecialEffectTarget("…\AIem\AIemTarget.mdl", hero, "origin"))`, and the
tome chime is that model's `SNDXAITM` on its first frame. A map that wants the art silent imports a
copy with the event removed (DotA ships two `…_NoSound.mdx`).

## Spawned models (`SPNx<id>`)

An animation event named `SPNx<id>` puts another model in the world: the id is a row of
`Splats\SpawnData.slk`, the model plays its first clip once where the event's node stands, and goes
(`handlers/mdx/eventobjectspn.js` in the viewer patch). **A spawned model does not spawn in its
turn.** Of the install's spawn models only `ImpaleTargetDust.mdx` carries such an event, and it
names itself (`SPNxCLID`, 966 ms in): acted on by every copy, one Impale would raise dust for ever.
On a frame longer than those 966 ms all the copies were made inside that one frame, and the page
ran out of memory and went black — Kobold Kingdom v2.0, whose town plays the dust every few
seconds, on the slow frame that ends a dig (`tools/tests/render-spawn-event-test.cjs`). A finished
copy also LEAVES the scene; only hidden, every one ever made stayed in its grid cell for the match.
It leaves AFTER the frame's draw list is made (`Scene.update` lists the instances, then updates the
emitted objects), so the scene drops whatever has left it before it draws (`ow3DropDetached`):
0.4.73 drew it, read `scene.camera` off null, and froze the match for good on a blood puff that ran
out on screen. Test a change here with the DRAW calls, not `update` alone.
