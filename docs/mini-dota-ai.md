# Computer+ on Mini Dota

`src/ai/plus/minidota/` — Computer+ as a LANE hero on Mini Dota, the five-against-five map
W3Champions hosts: one lane, a wave of creeps a minute from each base, towers, and a main building
that ends the game when it falls. The map seats no AI of its own in a hero seat (its two computers
are the creeps), so in the real game a computer there is an empty chair.

Studied on six copies of one lineage — 0.49, 0.54, 5.33, es58, ref129 and Reforged 1.4.3. Roster, unit
types, shops, tower numbers and language all change between them, so the module is written **by what
things do, never by id or name**. (5v5)MiniDotA v1.55 is an unrelated map and is not seated.

## Seating

- `isMiniDotaScript` (map.ts) asks the script's FUNCTIONS for eight trigger actions every copy has.
- Hero seats 0–4 and 6–10; 5 and 11 are the map's armies. A seat is presented to the SCRIPT as
  `MAP_CONTROL_USER` (`runMapScript`'s `onBoot`): its income, kill and revive triggers ask for a person.
- A bot leaves through `execute` like a click does. The one thing that does not is 1.4.3's picker
  window, which is made of script frames: `MiniDotaPort` (mapViewer.ts `miniDotaPort`) clicks it.
- **The single-player Custom Game screen opens it three a side.** Picking the map, in any version,
  seats Computer+ (Normal) in the lowest free hero seats until each side has three, you included
  (`soloSeats`, `SOLO_TEAM`), and turns the Computer+ switch on; the switch goes back when another map
  is picked. Any row can be changed after. A LAN lobby is not touched: its open seats are for people.

## What it does

| | |
|---|---|
| **Pick** (`pickPass`) | Off the picker window (1.4.3) or a tavern (the rest). |
| **Stand** (`standPoint`) | Behind its wave at 60 % of its own range; never in an untanked tower's reach. |
| **Last hit, deny** (`creepWork`) | The bounty (`RewardKill`) goes to whoever lands the kill, so the blow is timed: the creep's life less what else is landing on it, over the walk, the cooldown, the wind-up and the missile. Own creeps are denied under 25 % with a rival near. One creep is one hero's (`claim`). |
| **Fight** (`chooseTarget`, `worthFighting`) | A kill it can add up, or a fight the odds favour — the hero an ally is on first. Spells are the shared `PlusCaster`, kept for heroes while one is about (`spellHeld`, `spellRefuses`). |
| **Drink** (`sipMove`) | Salve and clarity pour and STOP at the first hit, so it walks out of reach first, between waves when it can wait. |
| **Shop** (items.ts, `goalOf`) | `suits` refuses an attribute item that is not the hero's own; `worth` scores the rest by attribute. A full bag gives up its worst item for one worth 1.8× as much — sold, or dropped where no shop buys. |
| **Towers** (`siegeOn`, `walksOver`) | With two creeps to take the shots, in a called push, or alone once a tower's fire no longer matters to it. |

**Difficulty** is `profile.ts`, and every number in it is ours: Easy walks with the wave, hits what is
nearest and minds neither towers nor last hits; Normal does all of it at a person's pace; Insane looks
three times as often, misjudges nothing and kites. Over the matches played on it, Normal beat Easy
(main building down at 29:36) and so did Insane (down at about 31 minutes, 105 kills to none). Insane against
Normal was close to even when it was last measured, and is where tuning should start.

## The "Computer+ Compatible" sash

`src/ai/plus/customMaps.ts` answers it from the archive alone, with the same markers the seating uses,
for the map details' minimap (`src/ui/plusBadge.ts`): CUSTOM maps only, since Computer+ plays every
melee map. A map whose w3i melee flag is clear but whose script runs the whole Melee Initialization
(nearly every ladder map W3Champions hosts, and the ATR ones) is a melee map here. The sash fades out
under the pointer, so the corner it covers can be read. A new map AI is added to that list too.

## What the map asked of the engine

All general, none keyed on this map — [map-compatibility.md](map-compatibility.md) "Mini Dota".
