# Creep Level Lab

One question, for REFORGED: may a map's script aim Entangling Roots, Finger of Death, Parasite and the rest at a creep of
level 6 and up? 1.30.4 let it, ours refused, and Reforged agreed with 1.30.4, so ours lets it now. A two-minute map on the
[scene labs' engine](../scene-lab/README.md): 22 spells, each really cast on eight kinds of body, and then a scene for the
player's own hand, since what a CLICK may do is something no script can ask.

## Run it

1. Put [`CreepLevelLab.w3x`](CreepLevelLab.w3x) in Reforged's `Documents\Warcraft III\Maps` and start it from
   Single Player → Custom Games. It plays by itself for about a minute.
2. Then the camera goes to four Blood Mages with one spell each. Optional: try each on the ogre (level 5) and on the
   furbolg (level 7), and note what the game says when it refuses. The scene ends by itself after 75 seconds.
3. "Creep Level Lab is finished" means the log is written: `Documents\Warcraft III\CustomMapData\CreepLevelLab_*.txt`.

```
node tools/creep-level-lab/table.mjs <CustomMapData> [<another run> ...]     # a row a spell, a letter a run
node tools/scene-lab/read-log.mjs levels <CustomMapData> --jobs tools/creep-level-lab/CreepLevelLab.jobs.json
node tools/scene-lab/make-map.mjs levels                                     # to build the map again
```

## What 1.30.4 and Reforged 3.0.1 showed (December 2026)

The two gave the same answer in every cell but two, and those two are Reforged's own table: patch 1.36.2 took `nonhero` off the
Sorceress's Polymorph and put it on the creeps' Sleep, so Resistant Skin lets the one through there and stops the other.

- **`nonhero` alone is no level cap.** The creeps' Ensnare and Entangling Roots, Parasite, Finger of Death and
  Finger of Pain all went off on creeps of level 6, 7 and 8, a hostile one's or an enemy player's.
- **A player's click gets the same answer**: Ensnare, Roots, Parasite and Finger of Pain clicked on the level 7 furbolg in
  Reforged were all taken (the last just as the scene ended, so it is not in the log).
- **What refuses a strong creep is the row's own "Maximum Creep Level"**: Charm, Doom, Transmute, Devour, Polymorph and
  Possession, at level 6 and up. The creeps' Charm (`ACch`), whose column says 6, takes a level 6.
- **Resistant Skin does refuse every `nonhero` spell.**
- Finger of Death and Finger of Pain go off on a magic-immune body and do it no damage; the creeps' Charm does not, and the
  Dark Ranger's does.

Ours follows all of it: `targsKindError` (`src/sim/targeting.ts`) no longer asks a creep's level, `creepLevel`
(`src/sim/targetRules.ts`) does, and `MAGIC_IMMUNE_EXEMPT` / `IMMUNE_STOPS_ROW` (`src/sim/world.ts`) hold the immunity.
The computers keep Finger of Death off an immune body (`wastedOnImmune`, `src/ai/casting.ts`).

Reforged closed itself twice in its menus while the map had no minimap picture and none of the World Editor's empty lists; with
them in (`tools/lab-map.mjs`) it played the map through. Nothing else was tried apart, so which of it mattered is not known.
