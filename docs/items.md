# Items and item abilities

An item's *behaviour* is not in the item. `Units\ItemData.slk` says what a Scroll of
Regeneration costs, how many charges it has and which model lies on the ground; what it **does**
is an ability id in its `abilList`, and that ability is an ordinary row in
`Units\AbilityData.slk` with the same fields a hero spell has — `targs1`, `Area1`, `Rng1`,
`Dur1`, `Cool1`, `DataA…DataI`, `BuffID1`, `UnitID1`.

> **An item ability is an ability.** Treat it like one, dispatch it like one, and read its
> numbers off its own row like one.

That is the whole design rule here, and getting it wrong is the shape of nearly every item bug
we have had: a Scroll of Regeneration that regenerated only its holder, three shop scrolls that
did nothing at all when pressed, a Talisman of Evasion that dodged nothing, fourteen aura items
that broadcast to nobody.

Implementation:
[`src/data/items.ts`](../src/data/items.ts) (the item table — pure data),
`applyItemAbility` / `itemAreaTargets` / `itemAbility` / `auraSources` / `itemBonuses` in
[`src/sim/world.ts`](../src/sim/world.ts),
the `ITEM abilities` section of `SPELL_HANDLERS` in [`src/sim/spells.ts`](../src/sim/spells.ts),
`KNOWN_ABILITIES` + `ALIAS_TARGETS` in [`src/data/abilities.ts`](../src/data/abilities.ts).
Checked by `tools/tests/sim-item-test.cjs` and `tools/tests/sim-item-regen-test.cjs` (`pnpm sim:test`).

Related: [`orbs.md`](./orbs.md) for the attack-modifier items (they are a family with a rule of
their own and are **not** covered here), [`illusions.md`](./illusions.md) for the Wand of
Illusion, [`spell-fx.md`](./spell-fx.md) for where an item's art lives.

## The three doors into one dispatcher

There are three ways an item's ability reaches the sim, and only one place that decides what it
does — `SimWorld.applyItemAbility`:

| door | reached by | example |
|---|---|---|
| **pressed** | `useItem` — the inventory button, its numpad key, `UnitUseItem*` | Potion of Healing |
| **picked up** | `applyPowerup` — walking over a `powerup` item | Rune of Healing, Tome of Strength |
| **carried** | `recomputeStats` / `applyAuras` / the passive derivations | Claws of Attack, Warsong Battle Drums |

The first two share `applyItemAbility` because **the game ships the same ability both ways
round**: `AIha` is the Scroll of Healing *and* the three Runes of Healing; `AIsa` is the Scroll
of Speed *and* the Rune of Speed; `AIdi` is the Wand of Negation *and* the Rune of Dispel Magic.
Writing a switch per door is what left the scroll half of each pair silently doing nothing.

All three doors ask ONE item which abilities it carries — `SimWorld.itemAbilitiesOf(held)`, never
the type's `abilList` directly — because a script may edit one item's list
(`BlzItemAddAbility` / `BlzItemRemoveAbility`, `editItemAbility`). The type's list is what every
item is born with; the first edit gives that item a copy of its own, which travels with it and
reaches a carrier at once (its stats are re-derived; the aura and passive passes read the list
the next time they run).

A carried item's abilities are its CARRIER's, as they are in WC3 (the game adds them to the unit
that picks the item up): `GetUnitAbilityLevel`, `SetUnitAbilityLevel` and `BlzGetUnitAbility` on
the hero reach the ability a carried item puts on it when the hero has none of that id itself
(`SimWorld.carriedAbilityItem`). Such an ability has a LEVEL of its own (`itemAbilityLevels`, 1
unless a script moved it), and `itemAbilityDefOf` serves the row AT that level, so every reader
of `levelData[0]` follows without knowing. Test of Balance writes its Demonic Blade's bonus
through the hero ten times a second and drops the blade to level 2 for a second when the hero is
hit. The level travels with the item, as its field writes do; what the original does to it across
a drop nothing we have records, so that part is ours.

A LAN client never runs the map's script, so all three — an item's edited list, its abilities'
levels and its own rows — reach it in the snapshot (`UnitSnapshot.heldAbilities`,
`SimWorld.heldAbilityState` on the host, `adoptHeldAbilityState` on the client), sent only for
an item a script touched. A row crosses as the script WRITES that made it
(`AbilityDef.scriptWrites`, the last per field and level), replayed over the type's row through
the same `writeAbilityField` — exact for every field, text and art included, and a unit's own
ability rows cross the same way (`UnitSnapshot.abilityWrites`). Its inventory cooldown sweep, its aiming, the aura check and its local
prediction of a press read them; every EFFECT is still the host's.

`applyItemAbility` returns three answers, and the distinction matters:

* `"unhandled"` — no case and no `SPELL_HANDLERS` entry knows this code, so the caller tries the
  item's **next** ability. This is how a Helm of Battlethirst (`AIxk,AIa4,AIs4`) finds Berserk
  past two stat rows.
* `false` — understood, but there was nothing to do. **No charge is spent.** This is what
  refuses a Potion of Healing at full health and a Rod of Necromancy waved over bare ground.
  An AREA regeneration (`AIrg` with an `Area1` — the Scroll of Regeneration) is NOT refused on
  full bars: the real client reads it with the whole party at full health and buffs everybody
  in the circle, so only the single-body rows (salve, Clarity Potion) refuse.
* `true` — it fired; spend the charge and start the cooldown.

## Where it is pressed from

An aimed item has a REACH, and it is the row's own `Rng1`, exactly as a spell's is. Aimed out
of it, the user WALKS into it and presses the item on arrival (`useItem` →
`issueUseItemWalk` for a unit, `issueUseItemWalkTo` for a spot, both driven by the
`getitem` order); nothing is refused for distance and nothing is thrown from where the user
stands. A point item's reach is a real number on every row: 100 for the Goblin Land Mine
(planted at the hero's feet — issue #185), 500 for a Wand of Negation or a Monster Lure, 900
for the Inferno Stone, and 99999 on the Flare Gun, the Crystal Ball and the Scroll of Town
Portal, which is how the table says "anywhere".

The eight "Tiny" buildings (`code = AIbl` — the Ivory Tower, the Tiny Great Hall, the Tiny
Castle and the campaign five) are not pressed at a spot at all: they are BUILT there, through
the worker's whole flow (issue #190). The inventory press puts the structure's ghost and
footprint grid on the cursor exactly as a Build button does, the click orders the item's use
at the snapped spot, and `useItem` hands the hero a worker's `buildPending`
(`SimWorld.issueItemBuild`) — walk to the edge of the site, same site checks, same raise in
`tickPendingBuild`. Two things are the item's own: the build is paid with its CHARGE at the
raise (`payItemBuild`, so an order abandoned on the way costs nothing), and the foundation
raises ITSELF over the row's `Dur1` — 4 s for the Ivory Tower, 20 for the Tiny Great Hall,
30 for the Tiny Castle — with the hero let go at once, the Acolyte's branch of `assignBuilder`.

## Who an aimed item may be pressed at

A unit-aimed item is asked exactly what a spell is asked, through the same door:
`itemUseError` (the click, the AI) and `useItem` (the authority, a trigger's
`UnitUseItemTarget`) both end in `SimWorld.targetError`, which reads the row's `targs1` and then
[`TARGET_RULES`](../src/sim/targetRules.ts) — the rules no flag list can state, keyed on the
base `code`, so an item and the spell it IS never disagree. Never add an `if (ad.code === …)`
refusal to the item path: add a rule there, and the spell button gets it too.

The Wand of Mana Stealing is the case that made this one door. Its row is `[Aste] targs1 =
notself` and nothing else — no kind word — so the flags admit a BUILDING, and what refuses an
Arcane Vault is that it has no mana pool (`Targetmanauser`, "Must target a unit with mana.").
A Moon Well has one (`emow` mana0 100 / manaN 300) and is a legal target in the real client.

## Who an effect lands on

`itemAreaTargets` is the one answer to "who does this item reach", and it is read off the
ability's own row:

```
Area1 > 0   →  every unit inside it that targs1 admits, the user included
Area1 = 0   →  the user alone
```

Three rows in one family show why this cannot be assumed. All three are `code = AIrg`:

| alias | item | row | reaches | its own Ubertip |
|---|---|---|---|---|
| `AIsl` | Scroll of Regeneration | `Area1` 600 | the **area** | "all friendly non-mechanical units in an area around your Hero" |
| `AIrl` | Healing Salve | `Rng1` 500 | a **unit** | "a **target unit's** hit points" |
| `AIpr` | Clarity Potion | neither | the **user** | "the **Hero's** mana" |

Reading a cast range as an area, or an area as "the drinker", turns one of these into another.

**Aiming is not in the tables.** `Rng1` and `Area1` cannot tell a point-target item from a
self-cast one — the Scroll of Healing (`Area1` 600, `Rng1` 250) is *"around the Hero"* while the
Wand of Negation (`Area1` 200, `Rng1` 500) is *"in a target area"*, and nothing but the words
says which. So every aim in `KNOWN_ABILITIES` was read out of the **item's Ubertip**, exactly as
[`abilities-audit.md`](./abilities-audit.md) requires for spells.

`AIrg` is also the one case in the game that forces `ALIAS_TARGETS`, the per-row aiming override:
keying the aim on the base code alone would make the Clarity Potion demand a target, or the
Healing Salve fire on the drinker.

**But once the aim is known, `Area1` is what makes it an AREA aim.** An item aimed at a point is
aimed like the spell it is, and its row says how big the circle is in the same column a unit's
does — so the Staff of Negation (`AIds`, `Area1` 200), the Staff of Silence (`AIse`, 225), the
Wand of Negation (`AIdi`, 200), the Rune of Dispel Magic (`APdi`, 800), the Amulet of Recall and
the Diamond of Summoning (`AIrt`/`AUds`, 700) all arm with WC3's `SpellAreaOfEffect` circle under
the cursor and green-tint the units they would catch, exactly as Dispel Magic does. One function
answers it for a spell and an item alike — `aoeCursorRadius` in
[`src/data/abilities.ts`](../src/data/abilities.ts) — and `RtsController.armedAoe` is the one
place the splat, the tint and the tree highlight ask. Before that they read `armedCast` directly
and every one of those items aimed with a **bare cursor**.

The exclusions are a LIST, not a rule, and `NO_AOE_CURSOR` holds them: a directional wave's
`Area` is its width at the caster, Far Sight's (and every other reveal's) is a radius of revealed map, and the Scroll of
Town Portal's `Area1` = 1100 is *"the Hero and any of its **nearby** troops"* — an escort
measured around the caster while the click lands anywhere on the map (`Rng1` = 99999). `targs1`
cannot stand in for the list: Blizzard (`AHbz`), the spell the circle exists for, carries
`targs1` = `_` exactly as Far Sight does.

## A non-combat consumable is cancelled by an attack, or by a spell of 20 points

The ten `AIrg` rows — Healing Salve, both Clarity Potions, the Scroll of Regeneration, and the
six Potions/Scrolls of Rejuvenation and Replenishment — are one family, and the game names it
itself: every one of their Ubertips opens `|cff87ceebNon-Combat Consumable|r`. That label is the
behaviour. Blizzard's classic site: "canceled if the units using the potion are attacked or are
hit by a spell which does damage"
([heroitemscharged.shtml](https://classic.battle.net/war3/basics/heroitemscharged.shtml)).

How hard, the [Items Lab](../tools/items-lab/README.md) asked the 1.30.4 client:

* an **attack** ends it at ANY size — a Footman's or a Ghoul's blow, one single point;
* a **spell** ends it from **20 points** up (`REGEN_BREAK_SPELL`), counted BEFORE armour and
  resistances: 19 leaves it pouring and 20 ends it, on a footman the spell lands on doubled and on
  a hero it lands on halved alike.

(The 20 was once applied to everything here, attacks included, and was taken out for that; then no
threshold was applied to anything. Each was half of it.) No **dispel** ends it, and neither does
becoming invulnerable, though a blow struck at the invulnerable drinker does. The rows carry two
booleans of their own (`DataD1`/`DataE1`); nothing is gated on either.

It is enforced on every path that removes hit points, each passing its own raw figure:

| path | what counts |
|---|---|
| `landDamage` | attacks and spell damage alike, before the mana shield — being hit is being hit even when a shield eats the blow |
| `tickBuffs` (a `dot`) | each bite is a spell of its own size — except a **poison** (`nonLethal`: Slow Poison, Envenomed Spears, the creeps' `ACvs`, Poison Sting/Arrows, Orb of Venom), whose tick never cancels it; the attack that delivered the poison still does |
| `spiritLinkSplit` | reported to Blizzard and [dismissed as not-a-bug](https://us.forums.blizzard.com/en/warcraft3/t/critical-strike-cancels-non-combat-healing-via-spirit-link/36256) — a crit on the linked hero ends the linked Spirit Walker's salve |
| `tickLightningShields` | the shield's bite |
| `tickDevour` | being digested |

`breakItemRegen` is the one implementation of it. Both halves of a Rejuvenation go together —
that is what the single `ITEM_REGEN_GROUP` prefix is for — and the mana half is a stat bonus, so
the break recomputes stats rather than waiting for the next tick to notice.

This is also load-bearing for Computer+, whose two regeneration rungs are gated on there being
no fight at all (`healArea` in [`plus/items.ts`](../src/ai/plus/items.ts)): a salve poured on a
unit that is being swung at is a charge thrown away on the next blow.

## A carried ability is an ability

`passiveLevelData(u, code)` used to look only at `u.abilities`. Every passive item in the game
carries an ability that some derivation elsewhere in the sim was already implementing, and none
of them ever asked the inventory:

| item | its ability | is | derivation it feeds |
|---|---|---|---|
| Talisman of Evasion | `AIev` | `AEev` — the Demon Hunter's Evasion | `tryEvade` |
| Searing Blade | `AIcs` | `AOcr` — the Blademaster's Critical Strike | `rollCriticalStrike` |
| Rusty Mining Pick | `AIbx` | `AHbh` — the Mountain King's Bash | `rollBash` / `applyBash` |
| Necklace of Spell Immunity | `AImx` | `Amim` — Magic Immunity | `u.magicImmune` |
| Goblin Night Scope | `AIuv` | `Ault` — Ultravision | `u.sightNight` |
| Gem of True Seeing | `Adt1` | `Adet` — Detect | `u.detectRadius` |

`Adet` is the Sentry Ward's row (`[oeye] abilList` = `Adt1,Aeth`) as well as the Gem's. The audit
called it dead for years and `KNOWN_ABILITIES` left it out, which is why no Sentry Ward detected
anything until the Items Lab placed one.

The attribute items are two codes, not one: `AIab`, and `Aamk` — Attribute Bonus, the hero skill,
the same three columns — which a map may put on an item (Test of Balance's Helm of Valor and Blood
Key). An item whose stats do nothing is usually a base code with no `case` in `itemBonuses`.

One rule to keep: **items do not stack a passive with itself.** `itemAbility` returns the first
match in slot order, which is why two Talismans of Evasion are one Talisman of Evasion. (The
carried *stats* — `+damage`, `+armour`, `+max mana` — do stack, and are summed in `itemBonuses`.
That split is the same one the orbs make; see [`orbs.md`](./orbs.md).)

The same fix applies to **auras**: `auraSources` yields a unit's learned aura abilities *and* its
carried ones. Fourteen items are auras (Warsong Battle Drums, the Ancient Janggo of Endurance,
the Legion Doom-Horn, Scourge Bone Chimes, Alleria's Flute of Accuracy, the Lion Horn of
Stormwind, Bladebane Armor, Khadgar's Pipe of Insight, the Ring of the Archmagi, the Mindstaff,
the Thunderlizard Diamond, the Sacred Relic, the Ancestral Staff, the Shield of Honor and the
Scepter of Healing), every one of them says *"and friendly nearby units"* in its own tooltip, and
scanning only `abilities` made all of them do nothing whatever — **including for their bearer**,
since `self` is in the aura's `targs1` rather than being a special case.

## Where each behaviour lives

Three homes, chosen by what the effect needs to see:

1. **`SPELL_HANDLERS`** (`src/sim/spells.ts`) — anything expressible over `SpellApi`. Most of
   them. An item whose code is a real spell needs no entry at all: the Wand of the Wind is
   Cyclone, the Scroll of the Beast is Roar, the Potion of Divinity is Divine Shield, the Crown
   of the Deathlord is Finger of Death — `useItem`'s fall-through dispatches them with the
   **item's** numbers on the **spell's** handler.
2. **`applyItemAbility`'s own cases** (`src/sim/world.ts`) — the world-level ones: the Moonstone
   (the day clock), the Scroll of Town Portal and the Amulet of Recall (mass teleport), the
   Sacrificial Skull (blight), the "Tiny" buildings (the summon queue), the Tome of Power and
   the Tome of Retraining (hero progression), the glyphs (the tech graph), the Soul Gem.
3. **A derivation** — the carried passives above, plus `itemBonuses` for the flat stats and
   `tickCarriedItems` for the two that need a clock (Cloak of Flames, Amulet of Spell Shield).
   The Cloak of Flames is also WORN: its buff row `[BIcf]` carries Immolation's own
   `Targetart = …\NightElf\Immolation\ImmolationTarget.mdl`, so the carrier holds a timeless
   `BIcf` mark (group `cloakOfFlames`) while the cloak burns — off when it leaves the belt, and
   off while Immolation is lit, which already wears the same fire.

Two `SpellApi` methods exist only because items need them:
`revealArea` (the Crystal Ball, the Flare Gun, the Potion of Omniscience, the Wand of
Shadowsight — and, borrowing it, Far Sight and the Reveal of the Arcane Tower and the Goblin
Laboratory: the only effects in the game that touch vision without putting a unit on the map)
and `createIllusion` (the Wand of Illusion copies its **target**, where Mirror Image copies the
caster).

## Reveals, and the Dust that is not one

The **reveals** — `REVEAL_CODES` in [`src/data/abilities.ts`](../src/data/abilities.ts): Far
Sight, the Crystal Ball (and the Arcane Tower's Reveal, `AHta`, which is its code), the Goblin
Laboratory's Reveal (`Andt`) and the two flares (the Mortar Team's `Afla`, the Flare Gun's
`AIfa`) — look at a PLACE. So they aim with a **bare
reticle** (no `SpellAreaOfEffect` splat: nothing on the ground is caught) and they may be aimed
**on the minimap** (`RtsController.minimapReveal`). All of them **detect**: invisible units
inside the circle are uncovered for the reveal's whole `Dur1` (the flares' `Fla1` "Detection
Type" is the `[detectionType]` enum — 1 is *invisible*, so the Flare Gun detects as well). Each
non-flare plants
`AItbTarget.mdx` at its centre, its Stand looped for the reveal's length and seen by **every**
player whatever their fog (`SimSpellEffect.global`) — the developer's reading of the original,
taken over the tables' `EfctID1 = Xbdt` → `Andt.mdl` — and it is HEARD: the model's own
`SNDxANDT` event (AnimLookups → "RevealMap" → `RevealMap.wav`), played once as it lands rather
than on every lap of its Stand. The Crystal Ball's own row adds
`Casterart = CrystalBallCaster.mdl`, `Casterattach = overhead`: Birth, Stand for `Dur1`, Death,
over the user's head (the "hold" effect).

A **flare** is the other shape. The gun fires `Casterart = FlareCaster.mdl` at the shooter, and
`Fla2` "Effect Delay" (0.8 s) later `[Xfla] Effectart = FlareTarget.mdl` comes down out of the sky
onto the target — its one 4-second Birth — and only then does the ground light (the reveal's
`delay`; `Dur1` counts from the landing). Its sound is FOUR events parked in that Birth,
`SNDXAFL1..4` → FlareTarget1..4.wav at 33 / 1100 / 2467 / 3467 ms, each fired at its own frame
on the world's clock (`SimSpellEffect.events`, `MapViewerScene.fxSoundTracks`).

The Goblin Laboratory is Neutral Passive, so its Reveal is pressed by a player who does not own
it: the `neutralcast` command, one of the player's units inside the lab's `Ane2` radius, and
`Ndt1` = 50 gold charged to the player (`SimWorld.neutralCast`). The building casts; the
reveal is the BUYER's side's (`CastContext.onBehalfOf`).

**Dust of Appearance lights no fog.** It marks the hidden enemies in `Area1` = 1000 round the
user with `Bdet` (the `dusted` buff, `value` = the duster's team), and a marked unit is detected
by that side wherever it walks for `Dur1` = 20 s (`SimWorld.teamDetects`, which takes the UNIT
for exactly this). Its art is `[AItb] Casterart = AItbTarget.mdl` on the user, the Stand played
once, with the same RevealMap.wav. The mark is worn bare: `Bdet` is filed twice, and the second copy (CommonAbilityFunc.txt)
carries a Magic Lariat's Aerial Shackles model that key-by-key merging would otherwise put on
every dusted unit. `tools/tests/sim-reveal-test.cjs` pins all of this.

## The one item that is not instant

Every item in the game fires on the press — except the **Scroll of Town Portal**. `AItp` is the
only `AI*` row in the install with a cast time (`Cast1 = 5`; every other item ability is 0), and
Blizzard's own page spells out what those five seconds are
([classic.battle.net](http://classic.battle.net/war3/basics/townportalscrolls.shtml)):

> When a Hero activates a Town Portal scroll they become invulnerable. During the channeling, the
> Hero cannot do any action (such as move, attack, use any other item nor his spell). Any nearby
> units are not invulnerable so they can still be destroyed. After a short casting period (5 sec.
> cast time) the Hero will then transport with the surviving units.

**Where it lands** is the spot it was aimed at. The same page: "You can aim where you appear when you
Teleport into a town. Just click around the Town Hall where you want to land." How far round is in no
data column, so it was measured on the 1.30.4 client (`tools/items-lab` K): a spot 1000 from the middle
of a friendly hall is taken and one at 1001 is refused (`TOWN_PORTAL_AIM`), for a Town Hall, a Castle and
a Tree of Life alike, an ally's included. The hero stands exactly on the spot and his men round him. A
double-click, the minimap and the computers name the HALL instead, and land by it. A spot with no ground
near it lands them by the hall too.

Four things follow from the wait, and an instant teleport gets all four wrong:

* **The hero is invulnerable** for the whole channel — folded into `invulnerable` by
  `recomputeStats`, beside `vanished` and `insideBuild`. It is still *on the field* and visible;
  it simply cannot be hurt. That is the whole reason a scroll is an escape rather than a gamble.
* **It cannot act.** `castLocked` gains `portalLeft > 0`, which closes every order path at once,
  and `recomputeStats` zeroes the speed — the same two clauses an Ancient mid-root uses.
* **It cannot be aborted.** "Under no circumstances", so the charge is spent on the press: there
  is no state in which the scroll is half-used and refundable.
* **It takes "the surviving units".** The party is gathered when the clock runs out, not when the
  scroll is pressed — an army wiped out during the channel is an army the scroll does not save,
  and the units standing around the hero are *not* covered by its invulnerability.

It is **not** routed through `pendingCast`: an item ability is not in `SimUnit.abilities` at all
(see above), so the spell pipeline has nothing to hang it on. `SimUnit.portalLeft` is its own
small clock, in the shape of `morphT` — the same kind of thing, a committed transition that takes
no orders and does not move.

**Where it goes** is `nearestHall(owner, x, y)` — the hall nearest the *clicked* point, of the
user's own. So the two ways of using it fall out of one rule: click a spot and you go to the hall
nearest that spot; **double-click the item (or press its hotkey twice) and the click is on
yourself**, which is your own nearest hall. That second form is `RtsController.useInventorySlot`'s
re-press branch, and it is what Computer+ uses (`plus/items.ts`) — the only aim that cannot go out
of date while the hero runs.

`Cast1` is data like any other: a map that edits it to 0 gets the instant scroll back, and
`itemTownPortal` still has that path.

### Who comes along, and why `targs1` is the wrong question

**`targs1` on this row describes the DESTINATION, not the party.** `[AItp] targs1 =
structure,vuln,invu` is the *town hall the scroll answers to*; the Archmage's `[AHmt] targs1 =
ground,structure,vuln,invu,player,neutral,ally` is the *"friendly ground unit or structure"* its
Ubertip names — and Mass Teleport really can be aimed at any friendly or allied unit, not only a
hall. Run the party through it (`targetAllowed`) and `targsKindError` reads a structure-only row
as **"must target a building"**, so every Footman in the circle is refused and the hero travels
alone. That was issue #138: an escape that saved nobody, and no way to see why from the call site.

The party rule is the **tooltips'** instead — *"the Hero and any of its nearby troops"* (`[stwp]`
Ubertip) and *"<AHmt,DataA1> of the player's nearby units, including the Archmage"* (`[AHmt]`
Ubertip). So `teleportParty` takes the caster's **own** living units inside `Area1` (1100 on the
scroll, 800 on Mass Teleport), nearest first, up to `DataA` (90 / 24), caster always first. Not
troops, and so not taken: buildings, anything `isOffField` (a Peasant down a mine, a Peon inside
the wall it is building, a Burrow's garrison) — and **a worker at work**. A base is very often
inside 1100 units of the hero pressing the scroll, and scooping up the mining crew answers the
emergency by wrecking the economy that pays for the next army, so `atWork` (harvesting, hauling
home, building, repairing, or knelt in a Haunted Gold Mine's ring) stays put. It is keyed on the
ORDER, never on the unit type: a Ghoul on lumber is a worker and needs no case of its own.

The **Amulet of Recall** keeps the targs-filtered gatherer, and that is not an inconsistency: it
is aimed at a bare point and has no destination unit, so its `targs1 = ground,air,player,vuln,
invu,nonancient` genuinely does describe the units it picks up.

### The art, at both ends

Both rows name the same three models in the same three roles, and both write a comment beside
them saying what is *not* wanted (*"Shouldn't show art at targeted coordinate, so don't use
Effectart"*; `[AHmt]` adds *"The targeted unit shouldn't show an effect, so there is no
Targetart"*):

| field | model | where |
| --- | --- | --- |
| `Areaeffectart` | `MassTeleportTo.mdl` | on the **caster** and on the **destination**, for as long as the wait lasts |
| `Casterart` | `MassTeleportCaster.mdl` | left where the **caster** was standing |
| `Specialart` | `MassTeleportTarget.mdl` | left where each **other traveller** was standing |

The `To` swirl is the renderer's, on the persistent-FX pool (`collectTeleportFx`) rather than the
one-shot queue: it is a three-act model whose middle act has to stretch to fit the wait — Birth as
the cast begins, Stand looping for five seconds (three for Mass Teleport, whatever a map has
re-authored), Death the frame everybody leaves. A one-shot cannot hold, which is why the sim
publishes a live view (`activeTeleports`) instead of queueing an effect.

The other two are marks **left behind**, so each is emitted from the position read *before*
`teleportUnit` moves the unit — emitting after put all of them at the destination, stacked on the
town hall. And `MassTeleportCaster.mdx` is authored as a **Stand**, not a Birth: it has to be
asked for by name (`EffectAnim`), because the renderer's default of "open on Birth" shows nothing
at all for it.

### Mass Teleport is the same mechanism

`AHmt` hands straight over to `SimWorld.massTeleport` rather than keeping a second copy of any of
this. Two things differ, and only two:

* **The wait.** The scroll's is `Cast1` = 5. Mass Teleport's `Cast1` is 0 and its delay is its own
  column — `DataB` = **3**, which AbilityMetaData.slk keys as `Hmt2` (`"AHmt,AImt"`, an `unreal`
  bounded 0.001–300, i.e. seconds) and which the World Editor exposes as Mass Teleport's *Casting
  Delay* real level field.
* **The ward.** *"When a Hero activates a Town Portal scroll they become invulnerable"* is said of
  the scroll and of nothing else. The Archmage shares the channel, the lock and the art but not
  the protection — his three seconds are three seconds he can be killed in.

The destination is a **unit** there rather than a point, so it is remembered by id
(`portalDestId`) and needs no re-resolution; the scroll's is 0 and re-asks `nearestHall` every
frame, because its hall may be knocked down inside the five seconds. **Going on to the nearest hall
left is OURS, and deliberate** (the developer's call, 2027-01-01): on the 1.30.4 client the cast ends
the moment that hall falls and the scroll is kept, even with another hall near (`tools/items-lab` K).

## Charges, cooldowns and refusals

* A charge is spent **only** on `true`, and `USE_ITEM` is raised *after* it — so
  `GetItemCharges` inside a use trigger reports what is left, which the classic
  `SetItemCharges(GetManipulatedItem(), n+1)` idiom relies on.
* `cooldownid` is a GROUP — see below.
* Refusals are answered **before** the click is spent, in `itemReadyError` (is it usable at all,
  is it cooling down) and `itemUseError` (may it be aimed at that). Every string is the game's
  own `[Errors]` key — `Notownportalhalls` = *"There are no friendly Town Halls to Town Portal
  to."* was written for the Scroll of Town Portal, and `Needsummoned` for Control Magic.

### The cooldown belongs to the HERO, and `cooldownid` says who shares it

`ItemData.slk` states an item's cooldown in two fields, and neither of them is a number of
seconds.

**`cooldownID` is the GROUP** — *"all items in Cooldown Group X will go on cooldown when you use
ANY item from that group"* (hiveworkshop 323800). It is what stops a hero with a Potion of
Healing, a Greater one and a Scroll of Healing drinking all three in a second. The field's
editor type is `abilCode` and the ids look like ability codes, but it is only a **name**: four
of the groups the stock items use — `AIhe` (the healing potions), `AIma` (the mana ones), `AIrg`
(the regeneration family) and `Aami` — match no row in `AbilityData.slk` at all. So the group
never says how LONG: the duration is the `Cool1` of the ability that was actually pressed
(hiveworkshop 201233, *"the cooldown is getting from the spell's cooldown"*). Press the Potion of
Healing and its Greater twin takes **20** seconds, not its own 40.

**A script may start the clock itself.** An item's abilities are ON its carrier, so
`BlzStartUnitAbilityCooldown(hero, <the item's ability>, 35)` puts the ITEM down, and the matching
read and end reach it too (`startCarriedCooldown`). Test of Balance's items keep their own cooldown
on a blank Channel this way. It runs on the item's one clock, is remembered on the hero under the
ability's id, and carries the whole it was started for (`HeldItem.cooldownTotal`), since no row says.

**A pressed restore shows itself.** A Potion of Healing's flash is its row's `Targetart`
(`[AIhe]`, `[AIh1]`), a Potion of Mana's is its `Casterart` on `[AIm1]` and its `Targetart` on
`[AIma]`: `itemRestore` plays whichever is filled over everybody it reached, as a rune does. The
sound is the press's own.

**One Berserk at a time.** `Absk` pressed while another buff's Berserk is running spends its
cooldown and changes nothing: the running one keeps its buff, its numbers and its clock (Test of
Balance's Helm of Battlethirst under its Sundering Blade, 1.30.4). A row with an emptied buff list
wears the engine's `Bbsk`.

Every usable item in the game names a group. The 39 that leave the field blank are campaign
props and the four faction flags, none of which can be pressed.

**The clock is the unit's, not the bottle's.** An item's active is an ability the hero is granted
while carrying it, and a cooldown here is a fact about a unit's ability object
(`docs/reverse-engineering/tinkerworx-repos.md`), so `SimUnit.itemCooldowns` holds one clock per
group and it outlives whatever started it. Three things fall out of that which a per-item timer
gets wrong, and all three are melee-relevant:

* a fresh potion **bought or picked up** while the group is running arrives on cooldown — buying
  a second one is not a way round the first;
* **dropping** an item and picking it straight back up does not clear it;
* **handing** it to another hero does, because the clock was never the item's.

`HeldItem.cooldownLeft` is still what the console draws and what `useItem` gates on; it is that
map's value, stamped onto each item of the group as it is spent and onto any that arrives while
it runs (`itemCooldownOn`).

**`ignoreCD` is the opt-out**: *"Even though the ability has a cooldown, it will be set to 0 when
this is True. Almost 100% of the time, it's False"* (hiveworkshop 98895). Exactly one stock item
sets it — the Wand of Negation — and `[AIdi]`'s own `Cool1` is 0 anyway, so nothing in the melee
game turns on it; it is honoured for the maps that do use it, and such an item neither waits nor
makes its group wait.

Pinned by `tools/tests/sim-item-cooldown-test.cjs`, which also pins the case that named this section:
the Potion of Invulnerability and the **Lesser** one share group `AIvu` and go down together,
while the Potion of Divinity — group `AHds` — does not.

Not settled: whether a POWERUP walked over (a Rune of Healing is in `AIha`, the Scroll of
Healing's group) starts that group's clock. It has no item left to put on cooldown, so the only
way to see it is on the other items in the bag, and nothing in the install says. We do not.

### A stunned or sleeping unit has no pockets

Every door in — use, drop, give, sell, pick up, rearrange — is shut while the carrier is
**stunned** (a Storm Bolt, a War Stomp, a Bash; and the Dreadlord's Sleep, which
`recomputeStats` folds into the same `stunned` flag) or **asleep** for the night (a creep's
`asleep`), or dead. One predicate, `SimWorld.itemsLocked`, sits in the sim rather than in the
card, because the authority calls the sim's doors directly and a command off the wire never
sees a card. The card only READS it: `itemReadyError` answers the same silent refusal a
stunned caster's spell gets, and `inventorySlots` marks the row `disabled` so the six buttons
wear their `DIS*` twins — the same texture swap the command card makes, never a tint.

A SCRIPT's `UnitUseItem*` is the exception: on a stunned or sleeping hero it answers true and the
item is used the instant he can act again, while a hexed or a paused one's is refused and forgotten
(`holdItemWhileStunned`; the 1.30.4 client, `tools/items-lab` I 984–995 and 1024).

## Whose shop it is

A shop serves **its owner, its owner's allies, and — when nobody owns it — everybody**. It never
serves an enemy. The building itself says which case it is, in the interact ability it carries
(`Units\UnitAbilities.slk`; the three rows are in `SimWorld.shopInteract`):

| ability | comment in the SLK | who carries it | who may trade |
| --- | --- | --- | --- |
| `Aneu` / `Ane2` | "Neutral Building" / "…(any unit)" | Goblin Merchant, Marketplace, Tavern, Mercenary Camps, Dragon Roosts | anybody — they are Neutral Passive |
| `Aall` | "Allied Building" | the four race shops: Arcane Vault `hvlt`, Voodoo Lounge `ovln`, Ancient of Wonders `eden`, Tomb of Relics `utom` | the owner and their allies — this is WC3's shop sharing |

`SimWorld.canUseShop(shopId, player)` is that rule, and every shop path goes through it: the
command card, the patron list, Select User, the adoption pass that plants the overhead arrow,
the purchase, hiring a unit, and pawning (which asks `shopServes` — the allegiance half alone —
because `canPawnAt` deliberately reads the `Apit` ability rather than the ware list, so a
Marketplace with empty shelves still buys). Allegiance comes from the alliance matrix, so a
script's `SetPlayerAlliance` opens and closes the shelf on the same tick it opens and closes a
fight, and a revoked alliance takes the patron arrow with it.

**A customer is taken only when the shop looks round** (`pollShops`, `NeutralBuildingPollPeriod`),
and a script can shut the counter: `UnitRemoveAbility(shop, 'Ane2')` sends the customer away on the
spot (`SimUnit.counterShut`), and after the ability is given back the wares lie greyed until the next
look. That is the part of a second Test of Balance's new wares are dead for. A screen that runs no
rules is told who the customer is (`WorldSnapshot.shopBuyers`) and never finds one for itself.

**Refusing the click is only half of it.** The command card is built *only* for a shop you may
trade at, because selecting an enemy's Arcane Vault otherwise laid their stock counts, their
restock clocks and their tech gates out in front of you — reconnaissance for one click. A
foreign shop's card and a foreign shop's purchase are the same question asked twice, which is
why they ask it of the same function.

## Undroppable: an item that cannot leave the inventory

`SetItemDroppable(item, false)` is a per-ITEM flag, and the install says what it means beside
the GUI action that sets it (`UI\TriggerStrings.txt`):

```
SetItemDroppableBJ="Make Undroppable"
SetItemDroppableBJHint="An undroppable item cannot be removed from a Hero's inventory
                        once it has been picked up."
```

**"Removed from the inventory" is broader than the drop button**, and that is the whole of the
rule: dropping it, handing it to another hero and selling it back to a shop are all refused, and
a non-hero inventory holder that dies goes down with it rather than scattering it (a HERO never
scattered anything anyway — it keeps its inventory through death and revival). Moving it between
SLOTS is not a removal and is left alone. All four doors ask one predicate,
`SimWorld.mayLeaveInventory`.

Two sources for the flag, in that order:

* the **item instance**, if a script has spoken about it (`SimWorld.setItemDroppable`, keyed on
  the ENTITY id — a `SimItem`/`HeldItem` id, which is what a JASS `item` handle stands for);
* otherwise the **type's own `ItemData.slk` `droppable` column**. Exactly ONE stock item has it
  clear — `soul`, "Soul" — so in practice every undroppable item in the game got that way from
  a trigger.

The case that reported it is the human campaign's first chapter. `ledg`, Gerard's Lost Ledger,
is shipped as a perfectly ordinary droppable item; Human01's own `Ledger Is Picked Up` trigger
is what pins it to Arthas:

```
call CreateItemLoc( 'ledg', GetRectCenter(gg_rct_Menag) )
call SetItemInvulnerableBJ( udg_Ledger, true )
…
call SetItemDroppableBJ( udg_Ledger, false )     // Ledger Is Picked Up
```

The flag used to live on the JASS handle alone, with the rest of the per-instance item flags
that "only the script observes" (`SetItemVisible`, `SetItemInvulnerable`) — honest for those,
because a ground item here is neither hideable nor destructible, and wrong for this one, because
this one is a rule the player runs into.

## Dropped When Carrier Dies: what a dead hero lets go of

A dying NON-hero carrier scatters everything it holds. A HERO keeps its whole inventory through
death and revival, except the items whose `ItemData.slk` **`drop`** column is 1 ("Dropped When
Carrier Dies", object-editor code **`idrp`** — not to be confused with **`idro`**, which is
`droppable`). Exactly five stock items set it: the capture-the-flag flags `flag`, `nflg`, `oflg`,
`uflg`, and `btst`. `SetItemDropOnDeath(item, flag)` overrides it per ITEM, the same way
`SetItemDroppable` does (`SimWorld.setItemDropOnDeath`, keyed on the entity id). Two things
still keep an item in the body (`SimWorld.dropInventory`, issue #231): an undroppable item stays,
by the hint above, and an ILLUSION drops nothing, because its inventory is a picture of the
original's items by id.

## A stat ability on a unit

An item's stat ability works the same when the UNIT has it, because that is where an item puts it. A
map lists one in a unit's `abilList` (Test of Balance's Felguards are slowed by an `AIas` of -0.4) or
adds it by script, and 1.57 of that map gives every extra charge of a stackable as one, the number
written into the hero's own row (`TobStackRecalc`). `SimWorld.itemBonuses` adds the unit's own
(`UNIT_STAT_CODES`, at the rank it holds, off `abilityDefOf`) and then the bag's, through one
`addStatRow`. Left out on purpose: `AIdd`, which on a unit is Elune's Grace and is read by itself, and
the ORBS' carried damage, whose family stock units hold as attacks of their own. They are in
`KNOWN_ABILITIES` so a unit is born with one, and draw no button (item-flagged). Not reproduced: the
old trick that raises a unit's life for GOOD by adding `AIml`, changing its level and removing it.

## Stackable items (1.31)

A BOUGHT item is also ACQUIRED: `purchaseItem` raises the buyer's `EVENT_(PLAYER_)UNIT_PICKUP_ITEM`
right after the shop's `SELL_ITEM`, a powerup included — "Acquires an item" is the event a map's
"what did they buy?" trigger listens on. With only the sale raised, Test of Balance's Repair Pillar
(a powerup whose whole effect is the map's `Tob_Items` pickup trigger) was paid for and did nothing.
Sell before pickup is OURS.

The SALE is the SHOP's event ("Sells an item (from shop)", `UI\WorldEditStrings.txt`): it is filed
under the shop's owner and `GetTriggerUnit` is the shop, as `GetSellingUnit` is; the hero is
`GetBuyingUnit` alone. Founders of the North's Great Chest removes `GetTriggerUnit()` once its one
item is taken, and while that answered the buyer it removed the player's hero.

`ItemData.slk` grew a `stackMax` column in 1.31 — "Stats - Max Stacks", `ista` in a map's object
data. It is 0 on every stock row through 2.0.4, so only a MAP turns it on (Test of Balance sets
it on 68 items). Above zero, an item a unit ACQUIRES pours its charges into one of the same
type it already carries, first slot first, up to the cap (`SimWorld.stackOnto`); with every
charge poured the arrival is ABSORBED and takes no slot, which is also why a full bag still
takes it (`itemFits` is the one "is the inventory full" for a carried item). It is done at all
three doors — picked up or added by a script (`pickUpItem`), bought (`purchaseItem`), handed
over (`transferItem`) — and not for a script that names a SLOT. Only an item with charges
stacks. The script hears `EVENT_(PLAYER_)UNIT_STACK_ITEM` (319/318) with
`BlzGetStackingItemSource`/`Target`/`TargetPreviousCharges`, and a pickup that was absorbed
answers `BlzGetAbsorbingItem`. `GetManipulatedItem` of that pickup is the PILE, with its new
total, and not the arrival, which no longer exists: Test of Balance's `Item_Stack` is a pickup
trigger that writes `n * GetItemCharges(GetManipulatedItem())` into the item's own ability row, so
handed the arrival it wrote onto nothing and a second copy added nothing (inferred from that map;
no file states it). The other responses' meaning is common.j's own (2.0.4); which stack is
filled first and the order of the pickup and stack events are OURS. Not done: dragging one
stack onto another in the inventory, and splitting a stack.

## Loot does not stack

A NEW ground item comes to rest on its snapped cell unless another item already lies within 48
units of it, and then on the nearest walkable cell, ring by ring out to four, that has nothing
that close (`SimWorld.freeItemSpot`, both numbers ours). That is the one place it is done
because a map's loot reaches the ground through `CreateItem` at the dying unit's `GetUnitX/Y`
(the editor's generated `ItemTable…_DropItems`, Blizzard.j's `UnitDropItem`), so three tomes
off one creep used to be one model. A dead carrier's inventory and the sim's own drop table
fan out around the corpse already, and now also step clear of each other. With nowhere free
in reach the item lies where it was asked to; `SetItemPosition` never moves — a script that
PLACES an item gets it exactly there.

## An item on the ground can be broken

An item is a WIDGET (common.j: `item extends widget`, beside `unit` and `destructable`), and
`ItemData.slk` gives every stock row an `HP` of **75** (issue #186). Lying on the ground it can
be attacked and broken; carried, it cannot be struck at all.

- **Only the Attack command strikes it** — A, then a click on the item (`attackitem`,
  `SimWorld.issueAttackItem`; `RtsController.attackItemAt`). A right-click on an item still
  PICKS IT UP, and nothing auto-acquires one.
- **Who may** is the weapon slot's own Targets Allowed: a slot naming `item` (571 of
  UnitWeapons.slk's 837 rows — the Footman, Rifleman, Archer, Mortar Team …). All four
  deliveries reach it: a melee blow and a hitscan land at the fire frame, a missile flies to the
  item's spot (`spawnItemMissile`), a shell bursts on it (`SimProjectile.itemId`).
- **No damage table.** The `armor` column is a SOUND (`Wood` on all 273 rows), as a tree's is,
  so the roll lands whole (`damageItem`). At 0 the item plays its Death clip where it lay.
- It is full again whenever it is set down, `SetItemInvulnerable` refuses every strike, and
  `GetWidgetLife`/`SetWidgetLife` read and write it (`ItemSnapshot.life`, `setItemLife`).

## A hero outranks a carrier at the counter

A shop's default buyer is the first unit with an inventory to come into its reach, and it is
sticky (`tickShopBuyers`). One exception: a NON-hero carrier the shop adopted by itself yields to
a hero of the same player who walks up. A carrier the player PICKED (Select Hero / Select Unit)
is remembered as a pick (`shopBuyerPicked`) and is never displaced. Angel Arena Allstars is the
map that needs it — each player's "Item Stock" barrel (`h01B`, an `AInv` inventory) stands inside
six base shops' reach all game and took delivery of everything the hero bought there. The rule is
observed behaviour, not a data field. `unitSalePatron` prefers a hero the same way.

## A spell aimed at an ITEM

A unit-target ability whose Targets Allowed names `item` may be aimed at an item: one on the
ground, or one in the caster's OWN pockets (the targeting cursor put down on an inventory button).
The command carries `itemId` beside `targetId` (item ids are their own id space), the cast is
then walked and timed like a point cast at where the item is (`SimWorld.castItemTarget`), and the
spell events answer `GetSpellTargetItem`. A row that names `item` and no other kind refuses a
unit or bare ground with [Errors] `Targetitem`, "Must target an item." Allstars' "Send Item"
(`A0AQ`/`A05A`, Channel with `targs1 = item`) is the spell this exists for; its trigger moves
what `GetSpellTargetItem` names.

## What the Items Lab settled

The [Items Lab](../tools/items-lab/README.md) plays every item on the real 1.30.4 client and in
OpenWar3 and compares the two. Its "What it showed" is the list of rules read there; the ones that
decide where code goes:

* **The Amulet of Spell Shield is a clock on the HERO** (`SimUnit.spellShieldCooldown`), not a buff
  and not the item's; the Rune of Shielding is a buff. `consumeSpellShield` is asked where a spell
  LANDS, by `applySpellEffect` for an aimed one and by the handler, body by body, for a chain or a
  splash (`SpellApi.shielded`).
* **True Sight wakes** half a second after it arrives (`DETECT_WAKE`) and reaches whoever is lent the
  carrier's sight.
* **Summons stand on a spiral** round one point, 200 ahead of the caster or where he aimed
  (`MapViewerScene.summonSpot`). There is no fan.
* **A use that empties an item** raises USE and then DROP; a powerup raises PICKUP and then DROP.
* **A dispel aimed by the Wand of Neutralization** needs something to take (`targetRules.ts`,
  `dispellable`).

## Three rows that needed reading closely

**`AIrb` Rune of Rebirth.** Its row carries nothing at all — no duration, no data, one buff
(`BIrb`) — and its Ubertip, *"Places the monster that held this rune under your control"*, reads
as though the creep were still alive. It is not: the rune drops when the monster dies, so it is
the monster's BODY that gets up. A rune that lands is matched to the death beside it
(`SimWorld.tagRebirth` — a short reach and a couple of seconds, OURS, catching both a drop table
and a map's death trigger), and picking it up stands that monster back up where it fell, whole
and the picker's, in `[BIrb] Effectart` (`SimWorld.itemRebirth`).

**`Amec` Mechanical Critter.** Its row names no unit — `UnitID1` is empty, and no unit type
called "Mechanical Critter" exists anywhere in the install — so the critter is one the MAP
already has (`SimWorld.itemMechanicalCritter`). What the data does say is which critters belong
on which map: every critter row carries a `UnitBalance.slk` `tilesets` list (the Sheep
`L,F,W,Y,X,V,Q,J`, the Penguin `I,N`, the Rat `D,G`), so the pool is the walking critters
(`UnitData` race `critters`, `movetp` foot) listed for the map's tileset, one picked off the
sim's rng, permanent and the player's. **Which one the engine picks is ours** — no file says.
A custom map that fills `UnitID1` in gets exactly the critter it named.

**`Aspb` Spell Book.** `DataA "Spell List"` = `AEer,Adis,Aroa`, `DataC/DataD "Minimum/Maximum
Spells"` = 3, `DataE "Base Order ID"` = `spellbook`. It is not an effect but a **sub-command
card**: the button opens a second page holding the listed abilities, which the unit owns while
it has the book (`AbilityDef.bookSpells`) and which show on that page alone.

Also flagged rather than guessed at: **`Aste` Wand of Mana Stealing** reuses Death Pact's
metadata block (`Udp1..5`, "Life Converted to Mana", "Mana Conversion As Percent"), which
describes a different ability. `DataA` = 50 is read as a flat 50 mana, following the item's own
Ubertip; whether the engine treats it as a percentage wants a measurement.

And one deliberate simplification, noted at its handler:

* **Cyclone** (`AIcy`) holds its victim with a stun plus an invulnerability rather than by
  changing what the unit *is*. A real cyclone can still be shot by AIR units; ours cannot be
  shot at all. Flipping `flying` would re-settle the unit's pathing for the duration.

**Cloud** (`AIfg`, the Dragonhawk Rider's `Aclf` code) used to be the second, a certain `miss`;
it is exact now: its `DataA` is the Silence family's "Attacks Prevented" bit field, and 2 is
ranged attacks alone, so a clouded tower still casts, trains and researches (the `Aclf` handler).
All four columns are read, on Cloud, Silence and Drunken Haze alike (`silenceStates`,
sim/spells.ts): a map's Cloud is a different spell by its numbers alone. Test of Balance's Smoke
Bomb (`A0NW`) clears DataA and sets a miss chance of 1 and a movement modifier of −0.4. Mind the
sign: a NEGATIVE modifier slows on a Cloud row and a POSITIVE one on a Drunken Haze row.

## See also

- [`abilities-audit.md`](./abilities-audit.md) — the generated coverage table (`pnpm data:audit`)
- [`wc3-data-formats.md`](./wc3-data-formats.md) — where `ItemData.slk` / `ItemFunc.txt` /
  `ItemStrings.txt` / `ItemAbilityFunc.txt` live
- [`computer-plus.md`](./computer-plus.md) § "Items: buying them, and pressing them" — the AI half:
  which button Computer+ presses and when, and what it buys

## A pressed item is a CAST

`SimWorld.pressItem` is the one door, and everything the engine does around an effect is there:

- **The `SPELL_*` events.** CHANNEL, CAST, EFFECT, FINISH and ENDCAST are raised for a press as for
  an ability off the card, with the ITEM's ability as `GetSpellAbilityId`. A custom map's items are
  triggers on EFFECT and nothing else (all of DotA's are), so without them every one spends its
  charge on nothing.
- **An ability with no effect of ours is still cast** — charge, cooldown and events. And a restore
  row that restores NOTHING (DotA's Smoke of Deceit, `AImr` with DataA empty) is a map's blank, not
  a restore with nothing to do: it is never refused for a full bar.
- **Mana.** A press costs its row's `Cost1` (`itemReadyError` says "Not enough mana.").
- **A channel is held** (`holdItemChannel`): a row whose code is in `CHANNELED` puts the user on the
  cast order for the row's length, and an order, a stun or a `PauseUnit` breaks it and raises
  ENDCAST. DotA's Scroll of Town Portal is `ANto` (Tornado) for exactly that; stock has the Horn of
  the Clouds ("Allows the Hero to channel the Cloud ability").
- **Aimed at a tree** (`aimsAtTree`): the click picks the trunk, flashes it as a harvest click does,
  and reaches it at its block rather than its centre.

## An inventory button is a target, and a script hears the cast before the effect

Two engine rules a map's item can lean on, both found on DotA's Scroll of Town Portal (`A137`, a
Channel whose Targets Allowed are `allies,…,item,…,structure`).

**A click on an inventory button while an item is being aimed names that ITEM** — for an item
whose ability may be aimed at items at all (`SimWorld.aimsAtItems`, its row's own `targs1`). The
armed item's own button included, which is what a double-click is. The cast then carries an item
target (`GetSpellTargetItem`; the `useitem` command's `itemId`). It is the idiom maps build a
"double-click to self-cast" on: DotA 6.83's Force Staff and Lotus Orb read
`if GetSpellTargetItem() != null then set target = GetTriggerUnit()`. A stock item names no
`item`, so a stock Scroll of Town Portal keeps the engine's own double-click (the nearest hall).

**`SPELL_CAST` is delivered before the effect, for a press whose effect is the script's own**
(`SimWorld.castNoted`, `pressItem`), and a script's own `UnitUseItem*` fires its SPELL events from
inside the call (`NativeCtx.flushSpellEvents`). The scroll's design needs both: on SPELL_CAST with
an item target it stops the hero and uses the scroll AGAIN on the fountain, then raises a flag;
on SPELL_EFFECT with the flag up it lowers it and hands back one `Cost1`. So the second use must
find the scroll unspent, its EFFECT must run before the flag goes up, and the first press's EFFECT
must still be raised afterwards (charging its mana, taking no second charge). With every event
of the press queued behind an effect that had already spent the scroll, none of that could hold.

**A null item, asked from inside the unit's own item cast, is the item being cast**
(`SimWorld.unitUseItem`, `itemInCast`). INFERRED, and from one case: DotA v6.71b AI's trigger
looks the scroll up with `YZ4(u, D94)` — the item table's INDEX (181) — where every other call in
the script passes `BV[D94]`, the item TYPE. The lookup returns null on any engine, so what the
script actually runs is `UnitUseItemTarget(u, null, fountain)`. In the original client, on this
very file, the double-click still sends the hero to his fountain (the developer's observation),
and that second use is the only thing in the script that can — so the game takes it to mean the
scroll in his hand. Outside an item cast a null item is nothing, as before. On the untouched map
the hero now lands 120 units from the fountain for one charge and one `Cost1`, from any pocket.
What this does NOT settle is which pocket the real game would pick if it is not the one being
cast (it may be the first slot); a scroll double-clicked from the third slot behind another item
is the test.
