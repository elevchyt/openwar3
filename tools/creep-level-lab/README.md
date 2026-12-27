# Creep Level Lab

One question, for REFORGED: may a map's script aim Entangling Roots, Finger of Death, Parasite and the rest at a creep of
level 6 and up? 1.30.4 lets it, ours refuses. A two-minute map on the [scene labs' engine](../scene-lab/README.md): 22
spells, each really cast on eight kinds of body, and then a scene for the player's own hand, since what a CLICK may do is
something no script can ask.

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

## What 1.30.4 showed (December 2026)

- **`nonhero` alone is no level cap for a script.** The creeps' Ensnare and Entangling Roots, Parasite, Finger of Death and
  Finger of Pain all went off on creeps of level 6, 7 and 8, a hostile one's or an enemy player's.
- **What refuses a strong creep is the row's own "Maximum Creep Level"**: Charm, Doom, Transmute, Devour, Polymorph and
  Possession, at level 6 and up. The creeps' Charm (`ACch`), whose column says 6, takes a level 6.
- **Resistant Skin does refuse every `nonhero` spell.**
- Finger of Death and Finger of Pain go off on a magic-immune body; the creeps' Charm does not, and the Dark Ranger's does.

Ours refuses every `nonhero` spell at a level 6 creep (`targsKindError`, `src/sim/targeting.ts`), Finger of Death at a
magic-immune body, and lets the creeps' Charm take one. Reforged has not been asked yet; its answer decides.
