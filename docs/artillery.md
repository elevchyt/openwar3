# Artillery

The Mortar Team, the Demolisher, the Meat Wagon, the Glaive Thrower (and the creep catapults,
the Cannon Tower's first slot): every weapon slot whose `weapTp` is `artillery` or `aline`
(`isArtillery`, `src/sim/world.ts`). What makes them different from every other ranged unit is
almost entirely DATA in the install, plus four rules that Liquipedia states and no file does.

Sources, in the order they win:

- **UnitWeapons.slk** — `weapTp`, `minRange`, the three rings `Farea`/`Harea`/`Qarea`, their
  shares `Hfact`/`Qfact`, and `splashTargs`.
- **UnitFunc.txt** (`Units\*UnitFunc.txt`) — `Missilearc`, a per-slot list like `Missileart`.
- **Units\CommandFunc.txt / CommandStrings.txt [CmdAttackGround]** — the button: `Art=
  CommandAttackGround` (war3skins `[Default]` → `BTNAttackGround.blp`; the four race twins are
  commented out), `Buttonpos=3,1`, `Hotkey=G`, and the Ubertip that defines the order: "fire at
  the targeted area of ground until they are told to stop or are given another order."
- **Liquipedia**, read through its API (see REFERENCES.md): *Weapon Types* (Artillery), *Mortar
  Team*, *Demolisher*, *Meat Wagon*.

## The shell flies at the GROUND

A shot is thrown at the spot its target stood on at the loosing (`SimProjectile.area`) and
bursts there, so the target can walk out from under it: "Artillery attacks can be actively
dodged, as they do not target units, but areas." A homing arrow cannot be dodged that way; a
shell can, and a LAN client's copy is sent the spot rather than the unit (`snapshot.ts`).

## The lob — `Missilearc`

`src/sim/missile.ts` is the one place a missile's height is computed, for every missile the sim
flies (and for a client's display copy between payloads). The peak above the straight
launch→impact line is `arc × distance`, on a parabola that is 0 at both ends; the plane speed
is `Missilespeed` whatever the arc, so a high throw costs no time. The file states the number
and not the curve — the curve is the community's model (the Hive missile systems' `4·h·x·(d−x)/d²`),
so if the real client is ever measured, that file is where the answer goes.

| Unit | `Missilearc` |
|---|---|
| Mortar Team, Demolisher, Cannon Tower, creep catapults | 0.35 |
| Meat Wagon | 0.3 |
| every bow (Archer, Guard Tower's arrow slot, …) | 0.15 |
| Glaive Thrower | 0.05 — the one siege shot that is fired rather than lobbed |

It applies to EVERY attack missile, not just siege: the arrows arc too, because the data says
they do. The renderer tilts the model along the curve (`SimProjectile.pitch`,
`yawPitchQuat` in mapViewer).

SPELL missiles take their own row's `Missilearc` (`AbilityDef.missileArc`, `amac` for a map's
edit; the key is spelled `MissileArc` on five rows and read case-insensitively) — every
unit-target spell that flies one (`spawnSpellProjectile`) and the picture missiles
(`spawnVisualMissile`): Acid Bomb 0.4, Hurl Boulder 0.3, Drunken Haze 0.15, and the Blood Mage's
spheres 0.05 (the renderer's sphere throw reads the row now too). Storm Bolt and Death Coil state
none and fly straight. Healing Spray (0.4) and Cluster Rockets (0.2) are THROWN FIELDS
(`SpellFieldInit.thrown`, `spawnSpotMissile`): each wave's bottles or rockets are real missiles
from the caster to spots in the circle, and the wave heals or hurts when they land — its
distance over the row's `Missilespeed` after the throw — so a rocket wave can be walked out from
under. Healing Spray heals per wave (its Ubertip: "each wave heals <DataA> … to all friendly units
in an area"), with DataD as the spray's budget, a wave's share of it split past that. Two exceptions, both deliberate: a WAVE (Shock
Wave, Carrion Swarm) sweeps the ground and stays flat, and Mirror Image's renderer-only spread
keeps its small hand-drawn hop, because `[AOmi]` states no arc and a literal 0 would slide the art
along the floor.

## The burst catches BOTH sides

`splashTargs` is the burst's list, and it is also its ALLEGIANCE (`splashAdmits`). Every siege
row reads `ground,structure,debris,tree,wall` — no allegiance word — so the burst hits whatever
is in the rings, the thrower's own army included. Liquipedia's Mortar Team page: "Mortar Teams
will damage your own units so be careful to prevent them from killing your own army." The rows
that mean enemies say so (`enemy,neutral` on the Flame-Strike-shaped bursts, `enemy` on the
Gryphon's line). `notself` (the Cannon Tower) spares only the shooter.

The burst was enemies-only before this, which made every siege weapon safe to fire into a melee.

The list says who ELSE is caught, never whether the body the shell was AIMED at is. All of the siege
rows may aim at `ward` and `item` (`targs`), and no 1.30.4 splash list names either — 2.0.3 added
`ward` to the live melee ones — so reading it as a veto makes a weapon that shoots at a ward for ever
and never hurts it. The aimed body is struck if it is still in the rings (`burstRings` `aimedId`), by
the ring it is in; a ward merely standing NEARBY is still spared by a list that does not name it. This
is a reading of the data, not a measurement of the real client. It showed on Test of Balance, whose
Sacred Pillar is `targType` ward and whose Glaive Thrower's splash is `debris,ground,wall`: ten shells
at the pillar in one match, 0 damage.

`tree` in the list is trees: each trunk in the rings takes its ring's share (`shellTrees`).

A row with NO rings strikes the body its shell lands on and nobody else. No stock slot is one, but
a map turns a melee weapon into artillery by its type alone: Test of Balance's bosses are the
Felguard's blow (`Farea` blank) with `weapTp1 = aline`. The burst used to return early on them, so
its Grom Hellscream swung a whole fight for no damage. It is still a shell: walk out from under it
and it misses.

## A miss still BURSTS

Liquipedia's *Miss* page splits a miss by weapon: "Missed single target attacks deal no damage",
while "Missed splash attacks deal … reduced damage". So a cursed Mortar Team (or one aimed at a
Demon Hunter who evades) still drops its shell on the same ground; every ring just takes less.
The miss is the ATTACK's and is rolled ONCE, at the burst (`applyAreaSplash`): the shooter's
`miss` buffs (Curse, Drunken Haze) and the Evasion of the unit it was aimed at, if the burst
still catches it. A body in the rings is never rolled for on its own (`applyDamage`'s `splash`),
so nobody evades the ground under them.

How much a miss loses is `MissDamageReduction` = **0.5** in both `Units\MiscGame.txt` and
`Units\MiscData.txt`. Liquipedia says 75%; the game data wins. Before this, every body in the
rings rolled the shooter's Curse and its own Evasion separately and a miss took its share to 0,
so a 100% Curse made a siege weapon harmless.

HIGH GROUND is not one of its ways to miss (`shootsUphill` in `src/sim/world.ts`; issue #291). A
missile shot up a cliff level misses `ChanceToMiss` = **0.25** of the time, but a Mortar Team, a
Demolisher, a Glaive Thrower, a Meat Wagon and a Cannon Tower are each captioned "no miss" up a
cliff in FunnyWarcraft3's "Everything about Misses" (3:37, 3:58), where the Guard, Watch, Arcane,
Spirit and Nerubian Towers and the Ancient Protector (`msplash`, not artillery) do miss.

Every miss — an evade, a Curse, a cliff, a target that ran out from under a swing — floats the
game's red "miss" (`MISS` in GlobalStrings.fdf, styled by the `MissText*` row of `UI\MiscData.txt`
and `MissTextHeight`) over the unit that MISSED, on the frame its shot leaves: `CombatText` kind
`miss`, whose word the client fills in. A shell's is the exception in time, not in place: its roll is
the burst's.

## Artillery (Line)

`aline` is in the 1.30.4 tables (the Glaive Thrower) and nowhere else: the 1.31.0 patch made the
Glaive Thrower plain `artillery` (src/patches/data/1.31.0.json), and the game always runs the
latest patch. Liquipedia: "Artillery Line deals damage to units behind the target area instead of
dealing damage to an area around the target area". We still burst it in the rings and add the
`spill` corridor behind the struck unit once Vorpal Blades (`rasd` 200) opens it. The shape of
the line before that is not stated in any file or reference we have, so it is left alone; it only
matters on a rolled-back patch, a Reign of Chaos client or a custom table set.

## Missile (Splash) is NOT artillery — it homes, then bursts

`msplash` (the Chimaera's slot 2, the Frost Wyrm, the Phoenix, Metamorphosis, the Ancient
Protector's slot 2, Serpent Ward 4, the Destroyers, every dragon — 45 slots state rings, 26
more state none and are plain missiles) is the other weapon type that reads `Farea`/`Harea`/
`Qarea`, and the difference is the whole of it: the missile keeps its TARGET and homes, so it
cannot be walked out from under, and where it lands it bursts around the unit it struck
(`SimProjectile.splash`, `applyMissileSplash`). The struck unit takes the blow in full with
everything a homing hit carries (orb, Freezing Breath, Liquid Fire); everybody else in the rings
takes their ring's share through the same `burstRings` the shell uses.

The rings, the shares, `splashTargs` as kind AND allegiance, the trees and the once-per-attack
miss are all the shell's rules. Most of these rows DO name `enemy`, so a Frost Wyrm spares its
own Ghouls; the ones that name nobody (`[nadr]` = `ground`, the creep dragons) burn whoever is
there. Three things are NOT carried over: no splatter (that line is about the Artillery type),
no Attack Ground, and no dead zone. Keyed on `weapTp`, never on "has rings" — twelve plain
`missile` rows carry stray rings and do not splash.

## Missile (Bounce) — the glaive goes on

`mbounce` is two rows, the Huntress (`[esen]`) and Naisha (`[ensh]`), and four columns that mean
something else here than on a splashing slot (issue #279 — the glaive used to stop at one body):

| column | Huntress | reads as |
| --- | --- | --- |
| `targCount1` | 2 (Naisha 5) | bodies ONE attack strikes, the aimed one included |
| `Farea1` | 400 | how far a bounce may reach, from the body just struck |
| `damageLoss1` | 0.5 | what each hop sheds: 100 %, 50 %, 25 % |
| `splashTargs1` | `ground,structure,debris,enemy` | who a bounce may land on — kind AND allegiance |

Each hop is a missile of its own (`SimWorld.bounceOn`): it leaves from the struck body for the
NEAREST one it may still hit, homes as the first did, and never returns to a body this attack
has struck. Upgrade Moon Glaive (`Remg`) is the upgrade effect `ratc` "Attack Target Count",
base 1 — a third body — added to the slot's count in `recomputeStats` as Long Rifles adds to
range. The hop carries the damage only: no orb, no strike passive.

2.0.3 stops the glaive at buildings with a passive of its own, the Bouncing Missile Filter
(`Amgi`, `targs1 = structure`): a bounce goes neither TO nor FROM a kind it names
(`SimWorld.bounceFilter`, read off the unit TYPE's ability list — the row has no button).

## What it kills SPLATTERS

"Units killed by Artillery attacks splatter and do not leave corpses behind" (Weapon Types).
The same death `SetUnitExploded` asks for — Art - Special, no corpse — keyed on the unit the
burst is striking (`splatterId`), never on a building or a hero.

## One shell is one boom, and its fire outlives the gun

The noise is the missile model's own event, parked in the Death clip it plays where it comes down,
so it is ONE hit at the burst (`applyAreaSplash`) and not one per body caught. Burning Oil
(`Abof`, `burningOilField`) is laid as the shooter's even when he has died with the shell in the air,
burns in full to `HeroDur1`, in half to `Dur1`, and carries its flames and its fire loop to the last
wave. Test of Balance's Firehand Gauntlets are the case: a dummy on a 2-second life throws the rock.

## Minimum range — a dead zone, not a retreat

UnitWeapons `minRange` is 250 on the siege four: nothing nearer (hull to hull, like `range`) is
shot at. The Demolisher and Meat Wagon pages: they "cannot attack melee units or any units right
next to them. You will have to move them away." So the unit does not back off:

- `acquireTarget` / `bestCreepTarget` never PICK a target inside it;
- `engage` never swings at one — a fight the unit picked up itself is dropped so it looks for
  something it can hit;
- ORDERED at one, it walks AT it (`walkIntoDeadZone`), and fires at another enemy the moment one stands
  where it can hit it, its order still "attack". With nobody to fire at, the order ENDS where the
  ground does: 0.45 s after the click at a Footman 110 away, and after a walk round the Castle for a
  Mortar Team. Measured on 1.30.4 and on Reforged, which agree (tools/abilities-lab C 730, 731, 755,
  756, 759, 762, 793, 794);
- Attack Ground into the dead zone stands and does not fire.

So a PLAYER moves the gun away, and Computer+ does the same (plus/index.ts `siegeTooClose` /
`siegeBackOff`): a building inside the dead zone is never picked as a gun's aim when another in
reach is not, and a gun left with only that one walks straight away from it to `SIEGE_BACKOFF`
past its minimum range and fires from there. Reported: a Demolisher ordered at the building it
had walked up against stood beside it doing nothing for the rest of the fight.

A script may rewrite it for one unit (`BlzSetUnitRealField(u, UNIT_RF_MINIMUM_ATTACK_RANGE, 0)`):
Test of Balance does to every creep, and its Mortar Teams then fire at whatever is on top of them,
caught in their own burst or not.

It applies to RANGED slots only (`deadZone`): the Corrupted Ancient Protector (`ncap`) states
200 beside a 128-reach melee slot, and read against that slot the row would be a unit that can
never strike at all.

## Attack Ground

`issueAttackGround` / `tickAttackGround`: walk into range of the spot, face it, and fire on the
weapon's own cooldown until the order is replaced — it never acquires anything meanwhile. The
shot is `spawnGroundShell`: an artillery shell with no unit behind it (no orb, nothing to
disjoint). Who has the command is `groundWeapon`: the first enabled artillery slot with
`showUI`. The button is on MOBILE units only (the Cannon Tower's card has none, as the hotkey
catalogue already says).

Armed, it is aimed like an area spell: the player's race's `PlacementCursor` (war3skins.txt →
`SpellAreaOfEffect*.blp`) under the cursor, as wide as the slot's OUTERMOST ring (`Qarea`: 200 on
a Mortar Team, 150 on the other three in 1.30.4 — the ring Warsmash draws too), and everything the shell would
catch lit green. Who that is comes off the burst's own rule (`burstCatches`, through
`RtsController.armedAoe().shell`), so your own Footmen light up, a flyer does not, and trees do
where `splashTargs` names them.

The Attack command pointed at a TREE by a unit whose only tree-capable weapon is its artillery
(a Mortar Team's `targs1` names `tree`) becomes Attack Ground at the trunk, ending when the tree
does (`treeId`).

JASS: `IssuePointOrder(u, "attackground", x, y)` is the same order (and fails for a unit
without it); `GetUnitCurrentOrder` answers `attackground` (851984).

## Tests

`tools/tests/sim-artillery-test.cjs` pins the arc (a spell missile's too), the thrown fields, friendly fire, the `enemy` exception, a missed shell's burst, splatter,
dodging, Attack Ground (at a spot, from out of range, at a tree, and that its green preview is
exactly who the shell then hurts) and the dead zone.

`tools/tests/sim-bounce-test.cjs` pins the bounce: the count, the halving, `ratc`, the reach, the
allegiance and the 2.0.3 filter.
