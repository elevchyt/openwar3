# "Everything about …" — measured footage of the live game

FunnyWarcraft3's playlist: 29 videos, no commentary, each putting ONE mechanic through every case in
the real client and printing the results on boards. It is the best source we have for what lives in
no data file: what refuses a spell and with which line, what a copy keeps, what a disable does not
stop. A comment that cites `"Everything about X", m:ss` means that video at that second.

The client in them is a current one, so their **numbers** are that patch's. Rules were taken from the
footage; every value still comes out of the player's own tables.

| Video | Where it went |
|---|---|
| Negative Damage, Misses, AoE: Max Damage / Max Targets / Damage Split | `dealDamage`, `noteMiss`, `applyAreaSplash`; `sim-miss-aoe-test` |
| Movement Speed, Hero HP / Mana Regeneration, Experience | `recomputeStats`, the XP share |
| Mana Flare, Storm Hammers | `spells.ts` and the Mana Flare answer |
| Unstable Concoction | `tickDive`, `Auco` in `spells.ts`; `sim-batrider-test` |
| Resistant Skin, …and Spell Immunity, Sleep, Doom, Spells beyond Visibility | `targetRules.ts`, `targetError` |
| Charm, Control Magic, Transmute, Pillage, Ensnare, Locust Swarm | a taken unit's researches and food; the net |
| Wand of Illusion, summoning Items, Dispelling Summons, Engineering Upgrade | `docs/illusions.md`; `sim-illusion-rules-test`, `sim-summons-test` |
| Staff of Teleportation, Melee Units Attack Range, Underwater Placement | `sim-staff-rules-test`, `sim-cliff-reach-test` |
| Forsaken Paladin | nothing: the hero does not exist here (AGENTS.md) |

## Where it replaced a rule we had

- A Batrider's Unstable Concoction is a **dive**, not a cast at contact: from its 400 range he has no
  health bar and no shadow and flies at 320 + 280 = **600**, past the ordinary 522. The blast is the
  model's own "Death Spell" clip, sound included. Anything that ends the cast on the way (a dead, banished
  or invulnerable target; a stun, a net, an order) gives him back whole. Armour cuts the blast and spell
  immunity does not; that an Anti-magic Shell soaks it is Liquipedia's, no board shows it.
- A hexed or polymorphed body walks at its **critter's** speed plus its boots and auras, not a flat 100.
- A flyer netted over ground it cannot lie on comes down on the **thrower's** own spot.
- A net already in the air **lands** on a unit made invulnerable under it. Every other missile is
  still disjointed.
- A charmed, possessed or controlled unit **eats its new owner's food**.
- A disable on the **target** of a Staff of Teleportation does not stop it; one on the caster does
  (that half is ours, no footage shows it).
- A melee unit whose weapon truly reaches 128 **hits across a cliff**. Everything shorter cannot.
- A Mirror Image still levels with its hero, but at most ONE level a kill: a kill worth two leaves it
  one behind. It used to jump the whole way with him.

## Settled by the developer, off the real game

- No missile follows a unit that teleports: not one in the air (`missileDisjointed`), nor a spell's
  still in the hand as it goes (`tickCast`).
- A Blink or a teleport also shakes off whoever was ATTACKING the unit, ordered or not and even in plain
  sight (`shakeAttackers`; hive thread 241834, "units will no longer target you"): they have to pick it
  up again.
- A Potion of Invulnerability drunk while a Staff of Teleportation runs works and ENDS the teleport; a
  Divine Shield does not. We take it for every pressed item, as items break any other channel.

## Not settled by the footage

- Why a Siege Engine fails uphill against a building where a Mountain Giant does not.
- Whether a Mirror Image copies the hero's CURRENT hit points. We assume so, as the Wand does.
- The reach over which Stone Form looks for land (128) and how far a Lava Spawn throws its split
  (128) are OURS, by eye.
