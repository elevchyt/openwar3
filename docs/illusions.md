# Illusions

An **illusion** is a copy of a unit that fights but cannot hurt anything. It is the shared
mechanic behind the Blademaster's **Mirror Image** (`AOmi`) and the **Wand of Illusion**
(`AIil`), and a custom map can hang it off either. Everything below is verified against the
real game data — see [`REFERENCES.md`](./REFERENCES.md) for the archive layout.

The point of an illusion is that **the enemy cannot tell it from the original**. Every rule
here follows from that: it is an exact copy of the unit (same type, same stats on the sheet,
same name, same mana), its tells are shown *only* to the side that owns it, and the things it
cannot do are enforced silently at the sim level rather than by editing what it looks like.

## The data

Both abilities carry the same three numbers, and `Units\AbilityMetaData.slk` names the
otherwise-unlabelled `DataA..I` columns (see the `ability-data-column-names` note in
`docs/wc3-data-formats.md`). **They are not in the same order** — read the metadata, never
assume the index:

| | `AOmi` Mirror Image | `AIil` Wand of Illusion |
|---|---|---|
| Number of Images | **DataA** = 1 / 2 / 3 by rank | — (the item makes one) |
| Damage Dealt | **DataB** = `0` | **DataA** = `0` |
| Damage Taken | **DataC** = `2` | **DataB** = `2` |
| Animation Delay | **DataD** = `0.5` | — |
| Duration | `Dur1` / `Herodur1` = 60 | `Dur1` / `Herodur1` = 60 |

*"Damage Dealt (%)" of `0` is the whole trick*: the illusion's sheet still reads 26–48 like
the real Blademaster's, and it swings, connects and clangs — it simply does nothing. The
number lives in the data precisely so the lie is only in the damage, never in the display.

Art, from the `*AbilityFunc.txt` rows (a buff row carries **three** different arts — see
[the buff-art rules](#see-also)):

| | `AOmi` | `AIil` |
|---|---|---|
| cast effect | `Specialart` = `MirrorImage\MirrorImageCaster.mdl` | `Targetart` = `Items\AIil\AIilTarget.mdl` @ `origin` |
| missile | `Missileart` = `MirrorImage\MirrorImageMissile.mdl`, `Missilespeed` 1000 | — |
| buff | `BOmi` | `BIil` |
| **death pop** | `[BOmi] Specialart` = `MirrorImage\MirrorImageDeathCaster.mdl` | `[BIil] Specialart` = *the same model* |

`MirrorImageDeathCaster.mdx` carries the event `SNDxAOMI`, which `AnimLookups` resolves to
`MirrorImageDeath.wav` — so **playing the model plays the sound**; never wire that WAV by hand.

### Two data traps

- **`[AOmi] Targetart` is `LevelupCaster.mdl`** — a model Mirror Image never shows. It carries
  `SND…AHER` → `Levelupcaster.wav`, so the default cast-sound order (target → caster → special)
  made every Mirror Image play the hero **level-up chime**. `SPELL_SOUND_ART` in
  `src/render/mapViewer.ts` names the art that actually carries a cast's sound.
- **A buff's `Specialart` is a proc, not a generic "death" slot.** It happens to be the death
  pop for `BOmi`/`BIil`, but Blizzard's own comment on `[BNlm]` says the Lava Spawn's "is used
  when the lava monster splits". Read it only where you know the ability.

## The rules

`SimUnit` carries `isIllusion`, `illusionDamageDealt` and `illusionDamageTaken`
(`src/sim/world.ts`). An illusion is *also* a summon (`isSummon`, `summonLeft`), which is what
gives it the timer, the no-corpse death and its vulnerability to Dispel Magic for free.

| rule | where | why there |
|---|---|---|
| deals no damage | `applyDamage` | the ATTACK path. The blow must still **land** — it records the hit so the weapon-on-armour clang fires, **and it is answered** (`noteAttacked` / `revealFoggedAttacker` / `provoke`, the same three `landDamage` runs) before it returns 0. Bailing out early leaves the copies swinging in silence at a camp that never wakes, which identifies them instantly — and lets images scout a camp for free. `landDamage` cannot do it for us: it returns on `amount <= 0` long before `provoke`. |
| takes 200% | `landDamage` | the true chokepoint. `spellDamage` skips `applyDamage` entirely, and Dispel Magic hitting a summon is exactly the case that must double. |
| cannot cast | `issueCast` | backstop for triggers/hotkeys/autocast. The command card shows its passives alone (`pushAbilityButtons`, *The card* below) — spells that silently refuse read as a bug. |
| cannot pick up items | `pickUpItem` | every route in (walk-over, right-click, a trigger's `UnitAddItem`) funnels through that one door. |
| is no shop patron | `isPatron` | a purchase does NOT go through `pickUpItem` — `purchaseItem` writes straight into the buyer's inventory — so the copy was a perfectly good shopper: the gold left the stash and the potion went into a body that cannot drink it and pops 60 seconds later. One predicate, because five callers ask it (the patron list, Select User and its re-validation, the adoption pass, the purchase) and a shop that offers a buyer it will then refuse is the same bug twice. |
| dies by popping | `kill` → `unsummon` | an illusion never plays a death clip: it is replaced by `unsummonArt` (the buff's `Specialart`). No corpse, no XP — it was only ever a picture. A script still hears EVENT_UNIT_DEATH for it, as for every unsummoned body (`tools/items-lab`). |
| expires at 60s | `summonLeft` → `unsummon` | same path as the pop. |

## The asymmetry (the important part)

The owner and their allies must be able to pick their images apart from the real unit. The
enemy must not. **Both tells key off the LOCAL viewpoint (`RtsController.readsSideOf`), never
off the unit:**

- **Blue wash** — `ILLUSION_TINT`, exported from `src/game/rts.ts`. It is folded into
  `applyFogTint`, which is the *single owner* of a unit's `vertexColor` and composes
  base × fog × AoE-highlight × ghost-fade. Writing the tint anywhere else gets silently
  clobbered the next time fog brightness changes.
- **"Summoned Unit (Ns)" timer** instead of the hero XP bar — `SelectionInfo.isSummon` is
  gated the same way, and `src/ui/hud.ts` lets the summon branch win over the hero branch.
- **The 3D portrait bust** wears the same wash (`ModelViewerScene.setTint`, driven by
  `SelectionInfo.isIllusion`). Set it on **every selection**, not once at load: one viewer is
  reused for every unit and an illusion shares the original's model, so selecting the real
  hero right after one of his images would otherwise inherit the blue.
- **The selection-grid icon** wears it too: `SelIcon.illusion` (same gate) swaps the slot's
  art for `washedIcon`, the unit's own icon multiplied pixel by pixel by `ILLUSION_TINT`
  and cached per path. (A body raised by Animate Dead goes the same way in dark red, for every
  viewer: `SelIcon.raised`, `RAISED_ICON_TINT`, measured off the 1.30.4 client.) A group of a Blademaster and his three images would otherwise be four
  identical faces, and the grid is where you pick one of them out.

  A REAL summon's clock follows the same rule (the developer's): an enemy who clicks a Water
  Elemental sees no bar at all, and `snapshotFor` sends them its clock as 0. What still crosses
  is that it IS a summon, because a client's own targeting asks that.
  A timed form's clock (a Militia's 40 seconds) and a Hex's or Polymorph's go by the same rule.

To an enemy, `isSummon`/`isIllusion` both report `false`, so the image reads as any enemy hero
does: no tint, no timer, and the plain "Level 5 Blademaster" line where its own side sees a bar
(an enemy's experience is never shown, `SelectionInfo.xpShown`) — an ordinary Blademaster.

An **observer** is told, and is told about BOTH sides. `readsSideOf` is `seesFor` plus the
watcher's own rule — its seat is outside the alliance matrix (`ui/lobby.ts OBSERVER_PLAYER`),
so team membership answers "no" for every player on the field and a watcher would read the
match with an opponent's eyes. There is no guess of theirs to spoil: a watcher plays against
nobody, which is the same reason `playersAreCoAllied` already makes it everyone's ally. The
tell is a viewpoint rule, so this is one predicate rather than three — the wash, the timer and
the portrait bust all follow it.

**The bar they see starts as the ORIGINAL's**, not an empty one under a copied level:
`IllusionInit.xp` carries the hero's experience in. Leave it at the spawn default and the
enemy's panel reads "Level 5 … 0 / 2300" on the copies while the real Blademaster's reads three
quarters full. From then on the two can part — see *Levelling*. (The owner never sees this bar
at all — they get the timer — which is exactly why it is easy to leave wrong.)

**…and an image is never a SHARER of a kill's experience.** `isHero` is true on a hero's copy (it
has to be, for the panel), so `awardKillXp` must skip `isIllusion` explicitly, and `gainXp` refuses
one as well. Counted as a sharer, a Blademaster standing with his three images split every kill four
ways and banked a quarter of it: Mirror Image made its own caster level *slower*. What an image is
paid it is paid on top of its hero's share, off his own gain (`imageXp`).

Nothing in the MPQs carries the tint (`AOmi` declares no colour field); like the ghosting on
invisible/ethereal units it is a hardcoded engine look.

## Copying the original exactly

An illusion is a copy of the unit **as it stands right now** — not of its unit type. Spawning
gives you the type's defaults, and every one of these would otherwise be a tell. `IllusionInit`
(`src/sim/world.ts`) is the payload; `initIllusion` applies it.

- **proper name** — heroes roll a random one at spawn, which would label four "identical"
  Blademasters with four different names.
- **level** — spawning starts every hero at the unit TYPE's level 1, so a level-5 Blademaster
  would conjure three level-1 copies.
- **experience** — the bar under that level (see *The asymmetry* and *Levelling*).
- **hit points** — the original's CURRENT ones: a Death Knight at 35 / 925 is copied at 35
  (FunnyWarcraft3, "Everything about Wand of Illusion", 2:47; 7:10, 12:05 and 17:00 agree). The
  footage is of the wand; Mirror Image is taken to be the same.
- **mana** — the original's pool *after* the cast is paid. (`AOmi`'s cost is spent up front at
  cast commit, so the value read when the sequence starts is already post-cast. Capture it
  **once** rather than at landing, or the images drift apart from each other via regen.)
- **base attributes + baseMaxHp** — tomes are PERMANENT and live here (`applyPowerup` bumps
  `baseStr`/`baseAgi`/`baseInt`/`baseMaxHp`), so a copy built from the unit type alone is
  missing every tome the hero ever drank.
- **inventory** — the copy is *seen* carrying the same six slots, and `itemBonuses` reads
  `held.itemId`, so it picks up the same +damage/+armour/+stats for free.

**Order matters** and is why `initIllusion` is one method rather than writes at the call site:
the level must land *before* `recomputeStats`, and hp/mana can only be set after it has run.
Set the level and stop, and the next tick's `recomputeStats` raises maxHp past hp — the copy
stands there looking wounded.

### The inventory is a picture

The items are **inert copies**: same `itemId`, but `id: 0`. An item in WC3 is ONE entity that
JASS handles track across ground↔inventory (see `HeldItem.id`), so handing four copies the
original's ids would have four units claiming to hold it. The copy therefore cannot:

- **use** one (`useItem`) — no potion drunk, no charge spent off a bottle nobody owns
- **drop or give** one (`doDropItem`, `transferItem`) — that would duplicate the original's gear
- **rearrange** them (`swapItems`), or pick anything up (`pickUpItem`)

It also drops nothing when it dies: `kill` routes an illusion to `unsummon` → `removeUnit`,
which never reaches `dropInventory` — otherwise three images popping would triple the hero's
Claws of Attack.

**A copy broadcasts no aura at all** — neither its original's Devotion Aura nor a carried
one's. `Units\MiscGame.txt` says so in as many words, `IllusionsBestowAuras=0`, and
`applyAuras` asks it of every source through `bestowsAuras` (issue #361) beside the file's five
other `*BestowAuras` switches (invisible, polymorphed, burrowed, animated, flying hero).

### Levelling

**A Mirror Image goes up a level WITH its hero, stats and all.** The two only part when one kill is
worth more than a level: it earns its own experience off its hero's kills (`imageXp`), the same amount, on
its own bar, with its own "+N", taking nothing from his — and at most ONE level a kill, what is
over being lost. A level-1 Blademaster who kills a level-10 creep (+800) is 3 and his image 2; the
next puts them at 5 and 3; after seven, 10 and 8 ("Everything about Wand of Illusion", 1:04-1:42).
`illusionOf` carries the link (matching on owner+typeId is a guess that breaks the moment a player
fields two of a type). It gets no skill point (it cannot learn or cast) and raises no `HERO_LEVEL`
event, which is the *player's* hero levelling. **A WAND's copy of a hero earns nothing at all**
(1:46-1:50), which is what `IllusionInit.sharesXp` tells apart. A SCRIPT that sets the hero's level
or experience sets his Mirror Images' with it (`mirrorXpToIllusions`, `levelUpIllusion`); no
footage shows one.

### What destroys one at a touch

Hex, Polymorph, Charm, Possession and Transmute may each be cast AT an illusion: the mana is paid,
the copy is gone, and nobody gets anything for it (`SpellApi.popIllusion`). Life Drain and Siphon
Mana do it about a second into the beam (`tickDrains`). Cripple, Cyclone and Doom do not, and a
dispel only deals its summon damage, doubled. Control Magic refuses a copy ("Must target summoned
units.") and the two Staffs have a line for it ("Unable to target illusions."). All of it is from
"Everything about Wand of Illusion" (0:11-0:45, 9:59-10:46, 12:44, 18:15).

### What of the original's still does nothing

A copy's Amulet of Spell Shield blocks nothing and its Runed Bracers cut nothing
(`IllusionsGetMagicResist` = 0); a Demolisher copy's Burning Oil burns and hurts nobody; a Lava
Spawn's copy never splits. But a copy's harmless blow does end a Healing Salve.

### The card

A copy's command card shows the original's PASSIVES and auras, at the ranks they had when it was
made (`SimUnit.cardRanks`), and nothing that would have to be pressed. The ranks on the copy's own
abilities stay 0, or its Critical Strike and Evasion would begin to work.

## Mirror Image's staging

Mirror Image is not "summon N copies"; it is a shuffle, and `startMirrorImage` /
`tickMirrorImage` (`src/sim/world.ts`) run it:

1. Dismiss any existing images (a re-cast replaces the pack — each pops).
2. Dispel the caster ("Dispels all magic from the Blademaster", straight off the Ubertip).
3. The caster **vanishes** (`SimUnit.vanished`: hidden, untargetable, takes no orders) and
   `MirrorImageCaster` plays in his place.
4. After **DataD "Animation Delay"**, throw one `MirrorImageMissile` per destination.
5. Each missile that lands places an image — **except one tile, drawn at random, where the
   real hero is set back down**. The tiles come off a random ring phase every cast, so
   neither the enemy nor the caster can read the answer off the pattern.

`AOmi` declares **no `Animnames`**, and the Blademaster's model has no `Spell` clip — so he
plays nothing and simply stands. (WC3 plays `Animnames`, else `Spell`, else nothing. Falling
back to the *attack* clip is not something the engine does.)

## Adding Wand of Illusion

`AIil` is far simpler than `AOmi` — no vanish, no missiles, no random placement:

1. Add `AIil: { target: "unit" }` to `KNOWN_ABILITIES` (`src/data/abilities.ts`). It currently
   loads as `passive`, which is the graceful default for anything unlisted.
2. On cast: play `def.targetArt` (`AIilTarget.mdx` @ `origin`) on the target, then spawn one
   illusion of **the target's** type beside it — `AOmi` copies the *caster*, `AIil` copies the
   *target*.
3. Build an `IllusionInit` off **the target**: `dealt` = `DataA`, `taken` = `DataB` (**note the
   shifted indices**), plus its name / level / experience / mana / base attributes / inventory. Set
   `unsummonArt` = `def.buffSpecialArt` and `summonLeft` = `Dur1`, and let `initIllusion` apply
   it — do not poke the fields yourself, the ordering matters (see above).
   **`illusionOf` is the TARGET, not the caster.** Mirror Image is the one ability where the two
   are the same unit, and passing the presser here is the trap: `levelUp` walks that link to
   level a hero's images with him, so a double of a Grunt made with a hero's wand would ding,
   flash and stand there as a level-6 Grunt.
4. Everything else — the blue wash, the timer, the no-damage rule, the pop and its sound —
   already follows from `isIllusion` + `isSummon` and needs no new code.

## See also

- `src/sim/world.ts` — `IllusionInit`, `initIllusion`, `startMirrorImage`, `tickMirrorImage`,
  `spawnIllusion`, `levelUpIllusion`, `unsummon`
- `src/game/rts.ts` — `ILLUSION_TINT`, `applyFogTint`, `SelectionInfo`
- [`computer-plus.md`](./computer-plus.md) § *The Wand of Illusion* — how the improved melee AI
  spends one (the doubles walk into an orange or red creep camp ahead of the party), and why an
  illusion has to be kept out of every reading the army is judged by: it deals no damage, it
  arrives as hurt as the original is, it costs no food, and it is meant to die
- [`wc3-data-formats.md`](./wc3-data-formats.md) — where each table lives
- [`REFERENCES.md`](./REFERENCES.md) — the reference index and its per-source gotchas
